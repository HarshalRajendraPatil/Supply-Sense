import express from 'express';
import {
  createPurchaseOrderSchema,
  objectIdSchema,
  paginationQuerySchema,
  PERMISSIONS,
  updatePurchaseOrderStatusSchema,
} from '@supplysense/contracts';
import { escapeRegExp, normalizeDocumentIdentifier } from '@supplysense/utils';
import { Product, PurchaseOrder, Supplier, Warehouse } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { badRequest, notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse } from '../../utils/pagination.js';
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

router.get(
  '/',
  requirePermission(PERMISSIONS.PROCUREMENT_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, search } = req.query;
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.status) filter.status = String(req.query.status);
    if (req.query.supplierId && objectIdSchema.safeParse(req.query.supplierId).success) {
      filter.supplierId = req.query.supplierId;
    }
    if (search) {
      filter.orderNumber = new RegExp(escapeRegExp(search), 'i');
    }

    const [items, total] = await Promise.all([
      PurchaseOrder.find(filter)
        .populate('supplierId', 'name code')
        .populate('warehouseId', 'name code')
        .sort({ orderDate: -1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      PurchaseOrder.countDocuments(filter),
    ]);

    return res.json(
      buildPaginatedResponse({
        items: items.map((po) => ({
          ...po,
          id: String(po._id),
          supplier: po.supplierId ? { ...po.supplierId, id: String(po.supplierId._id) } : null,
          warehouse: po.warehouseId ? { ...po.warehouseId, id: String(po.warehouseId._id) } : null,
        })),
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
    if (!warehouse) throw notFound('Warehouse not found in organization');

    const productIds = req.body.lineItems.map((i) => i.productId).filter(Boolean);
    if (productIds.length > 0) {
      const count = await Product.countDocuments({
        _id: { $in: productIds },
        organizationId: req.tenant.organizationId,
      });
      if (count !== new Set(productIds).size) {
        throw badRequest('One or more line item products do not belong to your organization');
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
      afterState: { orderNumber: po.orderNumber, totalAmountMinor: po.totalAmountMinor },
      correlationId: req.correlationId,
    });

    return res.status(201).json({ purchaseOrder: { ...po.toObject(), id: String(po._id) } });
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
      .populate('supplierId', 'name code email phone')
      .populate('warehouseId', 'name code location')
      .populate('lineItems.productId', 'sku canonicalName baseUnit')
      .lean();
    if (!po) throw notFound('Purchase order not found');

    return res.json({
      purchaseOrder: {
        ...po,
        id: String(po._id),
        supplier: po.supplierId ? { ...po.supplierId, id: String(po.supplierId._id) } : null,
        warehouse: po.warehouseId ? { ...po.warehouseId, id: String(po.warehouseId._id) } : null,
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

    const allowed = ALLOWED_PO_TRANSITIONS[po.status] || [];
    if (!allowed.includes(req.body.status)) {
      throw badRequest(
        `Invalid PO status transition from "${po.status}" to "${req.body.status}"`,
        'INVALID_TRANSITION',
      );
    }

    const beforeStatus = po.status;
    po.status = req.body.status;
    if (req.body.notes) po.notes = `${po.notes ? `${po.notes}\n` : ''}${req.body.notes}`;
    await po.save();

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'purchase_order',
      entityId: String(po._id),
      action: 'po_status_changed',
      beforeState: { status: beforeStatus },
      afterState: { status: po.status },
      correlationId: req.correlationId,
    });

    return res.json({ purchaseOrder: { ...po.toObject(), id: String(po._id) } });
  }),
);

export default router;
