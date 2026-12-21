import express from 'express';
import {
  createPurchaseOrderSchema,
  objectIdSchema,
  paginationQuerySchema,
  PERMISSIONS,
  updatePurchaseOrderStatusSchema,
} from '@supplysense/contracts';
import { escapeRegExp, normalizeDocumentIdentifier } from '@supplysense/utils';
import {
  Delivery,
  Invoice,
  Product,
  PurchaseOrder,
  Supplier,
  Warehouse,
} from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { badRequest, conflict, notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse, resolveSort } from '../../utils/pagination.js';
import { serializeDelivery } from './deliveries.service.js';
import { computeLineItemsTotals } from './procurement.service.js';

const router = express.Router();
router.use(authenticate);

const ALLOWED_PO_TRANSITIONS = Object.freeze({
  draft: ['sent', 'confirmed', 'cancelled'],
  sent: ['confirmed', 'cancelled'],
  confirmed: ['partially_received', 'received', 'cancelled'],
  partially_received: ['received', 'cancelled'],
  received: [],
  cancelled: [],
});

function deriveLineDeliveryStatus(line, poStatus) {
  const ordered = Number(line.quantity || 0);
  const received = Number(line.receivedQuantity || 0);
  if (ordered > 0 && received >= ordered - 1e-6) return 'received';
  if (poStatus === 'cancelled') return 'cancelled';
  if (received > 0) return 'partially_received';
  return 'pending';
}

router.get(
  '/',
  requirePermission(PERMISSIONS.PROCUREMENT_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, search, sortBy, sortOrder } = req.query;
    const filter = { organizationId: req.tenant.organizationId };

    if (req.query.archivedOnly === 'true') {
      filter.isArchived = true;
    } else if (req.query.includeArchived !== 'true') {
      filter.isArchived = { $ne: true };
    }

    if (req.query.status) {
      const statuses = String(req.query.status)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (statuses.length === 1) filter.status = statuses[0];
      else if (statuses.length > 1) filter.status = { $in: statuses };
    }

    if (req.query.supplierId) {
      if (!objectIdSchema.safeParse(req.query.supplierId).success) {
        throw badRequest('Invalid supplierId filter', 'INVALID_ID');
      }
      filter.supplierId = req.query.supplierId;
    }

    if (search) {
      const rx = new RegExp(escapeRegExp(search), 'i');
      const [matchingSuppliers, matchingWarehouses] = await Promise.all([
        Supplier.find({
          organizationId: req.tenant.organizationId,
          $or: [{ name: rx }, { code: rx }],
        })
          .select('_id')
          .lean(),
        Warehouse.find({
          organizationId: req.tenant.organizationId,
          $or: [{ name: rx }, { code: rx }],
        })
          .select('_id')
          .lean(),
      ]);
      filter.$or = [
        { orderNumber: rx },
        { notes: rx },
        { status: rx },
        ...(matchingSuppliers.length > 0
          ? [{ supplierId: { $in: matchingSuppliers.map((s) => s._id) } }]
          : []),
        ...(matchingWarehouses.length > 0
          ? [{ warehouseId: { $in: matchingWarehouses.map((w) => w._id) } }]
          : []),
      ];
    }

    const sort = resolveSort(
      sortBy,
      sortOrder,
      ['orderNumber', 'orderDate', 'promisedDeliveryDate', 'totalAmountMinor', 'status', 'createdAt'],
      { orderDate: -1, createdAt: -1 },
    );

    const [items, total] = await Promise.all([
      PurchaseOrder.find(filter)
        .populate('supplierId', 'name code')
        .populate('warehouseId', 'name code')
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      PurchaseOrder.countDocuments(filter),
    ]);

    const poIds = items.map((po) => po._id);
    const deliveries = poIds.length
      ? await Delivery.find({
          organizationId: req.tenant.organizationId,
          purchaseOrderId: { $in: poIds },
        })
          .select('_id purchaseOrderId deliveryStatus actualDeliveryDate isLate delayDays')
          .sort({ updatedAt: -1 })
          .lean()
      : [];

    const deliveryByPo = new Map();
    for (const del of deliveries) {
      const key = String(del.purchaseOrderId);
      if (!deliveryByPo.has(key)) deliveryByPo.set(key, del);
    }

    return res.json(
      buildPaginatedResponse({
        items: items.map((po) => {
          const orderedQty = (po.lineItems || []).reduce((sum, l) => sum + Number(l.quantity || 0), 0);
          const receivedQty = (po.lineItems || []).reduce((sum, l) => sum + Number(l.receivedQuantity || 0), 0);
          const del = deliveryByPo.get(String(po._id));
          return {
            ...po,
            id: String(po._id),
            isArchived: Boolean(po.isArchived),
            supplier: po.supplierId ? { ...po.supplierId, id: String(po.supplierId._id) } : null,
            warehouse: po.warehouseId ? { ...po.warehouseId, id: String(po.warehouseId._id) } : null,
            deliverySummary: {
              orderedQuantity: Number(orderedQty.toFixed(4)),
              receivedQuantity: Number(receivedQty.toFixed(4)),
              deliveryId: del ? String(del._id) : null,
              deliveryStatus: del?.deliveryStatus || null,
            },
          };
        }),
        total,
        page,
        limit,
      }),
    );
  }),
);

router.post(
  '/',
  requirePermission(PERMISSIONS.PROCUREMENT_WRITE),
  validate(createPurchaseOrderSchema),
  asyncHandler(async (req, res) => {
    const [supplier, warehouse] = await Promise.all([
      Supplier.findOne({ _id: req.body.supplierId, organizationId: req.tenant.organizationId }).lean(),
      Warehouse.findOne({ _id: req.body.warehouseId, organizationId: req.tenant.organizationId }).lean(),
    ]);
    if (!supplier) throw notFound('Supplier not found in organization');
    if (supplier.status === 'archived') {
      throw badRequest('Cannot create a purchase order for an archived supplier', 'SUPPLIER_ARCHIVED');
    }
    if (!warehouse) throw notFound('Warehouse not found in organization');
    if (warehouse.status === 'archived') {
      throw badRequest('Cannot create a purchase order for an archived warehouse', 'WAREHOUSE_ARCHIVED');
    }

    const productIds = req.body.lineItems.map((i) => i.productId).filter(Boolean);
    if (productIds.length > 0) {
      const uniqueIds = [...new Set(productIds)];
      const foundProducts = await Product.find({
        _id: { $in: uniqueIds },
        organizationId: req.tenant.organizationId,
      })
        .select('_id sku status')
        .lean();
      if (foundProducts.length !== uniqueIds.length) {
        throw badRequest('One or more line item products do not belong to your organization');
      }
      const archivedProd = foundProducts.find((p) => p.status === 'archived');
      if (archivedProd) {
        throw badRequest(`Cannot order archived product ${archivedProd.sku}`, 'PRODUCT_ARCHIVED');
      }
    }

    const totals = computeLineItemsTotals(req.body.lineItems);
    const po = await PurchaseOrder.create({
      organizationId: req.tenant.organizationId,
      supplierId: supplier._id,
      warehouseId: warehouse._id,
      orderNumber: req.body.orderNumber,
      normalizedOrderNumber: normalizeDocumentIdentifier(req.body.orderNumber),
      orderDate: req.body.orderDate ? new Date(req.body.orderDate) : new Date(),
      promisedDeliveryDate: new Date(req.body.promisedDeliveryDate),
      status: 'draft',
      currency: req.body.currency,
      lineItems: totals.lineItems,
      subtotalMinor: totals.subtotalMinor,
      taxMinor: totals.taxMinor,
      totalAmountMinor: totals.totalAmountMinor,
      notes: req.body.notes,
      createdByUserId: req.user.id,
    });

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'purchase_order',
      entityId: String(po._id),
      action: 'po_created',
      afterState: {
        orderNumber: po.orderNumber,
        supplier: supplier.name,
        warehouse: warehouse.code,
        status: po.status,
        currency: po.currency,
        promisedDeliveryDate: po.promisedDeliveryDate,
        lineItemCount: po.lineItems.length,
        subtotalMinor: po.subtotalMinor,
        taxMinor: po.taxMinor,
        totalAmountMinor: po.totalAmountMinor,
        notes: po.notes,
      },
      correlationId: req.correlationId,
    });

    return res.status(201).json({
      purchaseOrder: { ...po.toObject(), id: String(po._id), isArchived: Boolean(po.isArchived) },
    });
  }),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.PROCUREMENT_READ),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid PO ID');
    const po = await PurchaseOrder.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    })
      .populate('supplierId', 'name code contactName email phone address taxId paymentTerms defaultCurrency')
      .populate('warehouseId', 'name code location address')
      .populate('lineItems.productId', 'sku canonicalName baseUnit')
      .populate('createdByUserId', 'name email')
      .populate('archivedByUserId', 'name email')
      .lean();
    if (!po) throw notFound('Purchase order not found');

    const [delivery, invoices] = await Promise.all([
      Delivery.findOne({
        organizationId: req.tenant.organizationId,
        purchaseOrderId: po._id,
      })
        .populate('deliveredItems.productId', 'sku canonicalName baseUnit')
        .populate('revisionHistory.items.productId', 'sku canonicalName baseUnit')
        .populate('revisionHistory.recordedByUserId', 'name email')
        .populate('recordedByUserId', 'name email')
        .populate('updatedByUserId', 'name email')
        .sort({ updatedAt: -1 })
        .lean(),
      Invoice.find({
        organizationId: req.tenant.organizationId,
        purchaseOrderId: po._id,
      })
        .select('invoiceNumber invoiceDate totalAmountMinor currency approvalStatus')
        .sort({ invoiceDate: -1 })
        .lean(),
    ]);

    const enrichedLineItems = (po.lineItems || []).map((line) => ({
      ...line,
      remainingQuantity: Math.max(
        0,
        Number((Number(line.quantity || 0) - Number(line.receivedQuantity || 0)).toFixed(4)),
      ),
      deliveryStatus: deriveLineDeliveryStatus(line, po.status),
    }));

    return res.json({
      purchaseOrder: {
        ...po,
        id: String(po._id),
        isArchived: Boolean(po.isArchived),
        lineItems: enrichedLineItems,
        supplier: po.supplierId ? { ...po.supplierId, id: String(po.supplierId._id) } : null,
        warehouse: po.warehouseId ? { ...po.warehouseId, id: String(po.warehouseId._id) } : null,
        createdBy: po.createdByUserId
          ? { id: String(po.createdByUserId._id), name: po.createdByUserId.name, email: po.createdByUserId.email }
          : null,
        archivedBy: po.archivedByUserId
          ? { id: String(po.archivedByUserId._id), name: po.archivedByUserId.name, email: po.archivedByUserId.email }
          : null,
        delivery: delivery ? serializeDelivery(delivery) : null,
        invoices: invoices.map((inv) => ({ ...inv, id: String(inv._id) })),
      },
    });
  }),
);

router.patch(
  '/:id/status',
  requirePermission(PERMISSIONS.PROCUREMENT_WRITE),
  validate(updatePurchaseOrderStatusSchema),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid PO ID');
    const po = await PurchaseOrder.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    });
    if (!po) throw notFound('Purchase order not found');
    if (po.isArchived) {
      throw badRequest('Restore this archived purchase order before changing its status', 'PO_ARCHIVED');
    }

    const allowed = ALLOWED_PO_TRANSITIONS[po.status] || [];
    if (!allowed.includes(req.body.status)) {
      throw badRequest(
        `Invalid PO status transition from "${po.status}" to "${req.body.status}"`,
        'INVALID_TRANSITION',
      );
    }

    if (po.status === 'partially_received' && req.body.status === 'cancelled') {
      throw badRequest(
        'Cancel the linked partial delivery instead so received inventory stock is reversed atomically',
        'CANCEL_DELIVERY_REQUIRED',
      );
    }
    if (req.body.status === 'received') {
      const lines = po.lineItems || [];
      const linkedLines = lines.filter((l) => l.productId);
      const allReceived =
        linkedLines.length > 0
          ? linkedLines.every((l) => Number(l.receivedQuantity || 0) >= Number(l.quantity || 0) - 1e-6)
          : lines.length > 0 && lines.every((l) => Number(l.receivedQuantity || 0) >= Number(l.quantity || 0) - 1e-6);
      const finalizedDelivery = await Delivery.findOne({
        organizationId: req.tenant.organizationId,
        purchaseOrderId: po._id,
        deliveryStatus: { $in: ['on_time', 'late'] },
      })
        .select('_id')
        .lean();
      if (!allReceived && !finalizedDelivery) {
        throw badRequest(
          'Record a full delivery before marking this purchase order as received',
          'DELIVERY_REQUIRED',
        );
      }
    }
    if (req.body.status === 'partially_received') {
      const anyReceived = (po.lineItems || []).some((l) => Number(l.receivedQuantity || 0) > 0);
      if (!anyReceived) {
        throw badRequest(
          'Record a partial delivery before marking this purchase order as partially received',
          'DELIVERY_REQUIRED',
        );
      }
    }

    const beforeState = {
      orderNumber: po.orderNumber,
      status: po.status,
      notes: po.notes,
    };
    po.status = req.body.status;
    if (req.body.notes) po.notes = `${po.notes ? `${po.notes}\n` : ''}${req.body.notes}`;
    await po.save();

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'purchase_order',
      entityId: String(po._id),
      action: 'po_status_changed',
      beforeState,
      afterState: {
        orderNumber: po.orderNumber,
        status: po.status,
        notes: po.notes,
      },
      correlationId: req.correlationId,
    });

    return res.json({
      purchaseOrder: { ...po.toObject(), id: String(po._id), isArchived: Boolean(po.isArchived) },
    });
  }),
);

router.post(
  '/:id/archive',
  requirePermission(PERMISSIONS.PROCUREMENT_WRITE),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid PO ID');
    const po = await PurchaseOrder.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    });
    if (!po) throw notFound('Purchase order not found');
    if (po.isArchived) {
      throw conflict('Purchase order is already archived', 'ALREADY_ARCHIVED');
    }
    if (po.status !== 'received') {
      throw badRequest(
        `Only completed (received) purchase orders can be archived (current status: "${po.status}")`,
        'PO_NOT_ARCHIVABLE',
      );
    }

    const beforeState = {
      orderNumber: po.orderNumber,
      status: po.status,
      isArchived: false,
    };
    po.isArchived = true;
    po.archivedAt = new Date();
    po.archivedByUserId = req.user.id;
    await po.save();

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'purchase_order',
      entityId: String(po._id),
      action: 'po_archived',
      beforeState,
      afterState: {
        orderNumber: po.orderNumber,
        status: po.status,
        isArchived: true,
        archivedAt: po.archivedAt,
      },
      correlationId: req.correlationId,
    });

    return res.json({ purchaseOrder: { ...po.toObject(), id: String(po._id) } });
  }),
);

router.post(
  '/:id/restore',
  requirePermission(PERMISSIONS.PROCUREMENT_WRITE),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid PO ID');
    const po = await PurchaseOrder.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    });
    if (!po) throw notFound('Purchase order not found');
    if (!po.isArchived) {
      throw badRequest('Purchase order is not archived', 'PO_NOT_ARCHIVED');
    }

    const beforeState = {
      orderNumber: po.orderNumber,
      status: po.status,
      isArchived: true,
    };
    po.isArchived = false;
    po.archivedAt = null;
    po.archivedByUserId = null;
    await po.save();

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'purchase_order',
      entityId: String(po._id),
      action: 'po_restored',
      beforeState,
      afterState: {
        orderNumber: po.orderNumber,
        status: po.status,
        isArchived: false,
      },
      correlationId: req.correlationId,
    });

    return res.json({ purchaseOrder: { ...po.toObject(), id: String(po._id) } });
  }),
);

export default router;
