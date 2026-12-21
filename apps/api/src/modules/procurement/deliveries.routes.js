import express from 'express';
import {
  createDeliverySchema,
  objectIdSchema,
  paginationQuerySchema,
  PERMISSIONS,
  updateDeliverySchema,
} from '@supplysense/contracts';
import { escapeRegExp, evaluateDeliveryTimeliness } from '@supplysense/utils';
import { withTransaction } from '../../database/connection.js';
import {
  Delivery,
  Organization,
  Product,
  PurchaseOrder,
  Supplier,
} from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { recordAuditLog } from '../../services/audit.service.js';
import {
  createNotificationWithMeta,
  queueAlertEmail,
  resolveNotificationByKey,
} from '../../services/notification.service.js';
import { badRequest, notFound } from '../../utils/AppError.js';
import { assertAllExistInOrg } from '../../utils/tenantGuards.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse, resolveSort } from '../../utils/pagination.js';
import { applyStockMovementInSession } from '../inventory/inventory.service.js';
import { recomputeSupplierMetrics } from '../suppliers/suppliers.service.js';

const router = express.Router();
router.use(authenticate);

const EPS = 1e-6;

function roundQty(val) {
  return Number(Number(val || 0).toFixed(4));
}

function getOrderedQtyByProduct(po) {
  const orderedMap = new Map();
  for (const line of po.lineItems || []) {
    if (!line.productId) continue;
    const pid = String(line.productId._id || line.productId);
    orderedMap.set(pid, roundQty((orderedMap.get(pid) || 0) + Number(line.quantity || 0)));
  }
  return orderedMap;
}

function getCurrentReceivedByProduct(po) {
  const receivedMap = new Map();
  for (const line of po.lineItems || []) {
    if (!line.productId) continue;
    const pid = String(line.productId._id || line.productId);
    receivedMap.set(pid, roundQty((receivedMap.get(pid) || 0) + Number(line.receivedQuantity || 0)));
  }
  return receivedMap;
}

function allocateReceivedToPoLines(po, cumulativeByProduct) {
  const remainingToAllocate = new Map(cumulativeByProduct);
  for (const line of po.lineItems || []) {
    if (!line.productId) continue;
    const pid = String(line.productId._id || line.productId);
    const available = Number(remainingToAllocate.get(pid) || 0);
    const lineOrdered = Number(line.quantity || 0);
    const assigned = Math.min(lineOrdered, available);
    line.receivedQuantity = roundQty(assigned);
    remainingToAllocate.set(pid, roundQty(Math.max(0, available - assigned)));
  }
}

function validateAndNormalizeDeliveryItems({
  po,
  submittedItems,
  mode = 'create',
  existingDeliveryItemsMap = new Map(),
  existingPoReceivedMap = new Map(),
  isCancelled = false,
}) {
  const orderedMap = getOrderedQtyByProduct(po);
  if (orderedMap.size === 0) {
    throw badRequest(
      'Purchase order has no linked catalog products to receive',
      'NO_RECEIVABLE_ITEMS',
    );
  }

  const seenProductIds = new Set();
  for (const item of submittedItems) {
    const pid = String(item.productId);
    if (seenProductIds.has(pid)) {
      throw badRequest(
        `Duplicate product entry in delivery items (${pid})`,
        'DUPLICATE_DELIVERY_ITEM',
      );
    }
    seenProductIds.add(pid);

    if (!orderedMap.has(pid)) {
      throw badRequest(
        'One or more selected products were not ordered on this purchase order',
        'PRODUCT_NOT_ON_PO',
        { productId: pid },
      );
    }
  }

  const submittedMap = new Map(submittedItems.map((i) => [String(i.productId), i]));
  const nextCumulativeItems = [];
  let totalSubmitted = 0;

  for (const [pid, orderedQty] of orderedMap.entries()) {
    const existingItem = existingDeliveryItemsMap.get(pid);
    const prevCumulativeQty = roundQty(
      existingItem ? existingItem.quantityDelivered : existingPoReceivedMap.get(pid) || 0,
    );
    const submitted = submittedMap.get(pid);

    let nextQty = prevCumulativeQty;
    let qualityIssue = Boolean(existingItem?.qualityIssue);
    let notes = existingItem?.notes || '';

    if (submitted) {
      totalSubmitted += Number(submitted.quantityDelivered || 0);
      nextQty =
        mode === 'add'
          ? roundQty(prevCumulativeQty + Number(submitted.quantityDelivered || 0))
          : roundQty(Number(submitted.quantityDelivered || 0));
      qualityIssue =
        mode === 'add'
          ? Boolean(existingItem?.qualityIssue || submitted.qualityIssue)
          : Boolean(submitted.qualityIssue);
      notes =
        mode === 'add'
          ? submitted.notes
            ? [existingItem?.notes, submitted.notes].filter(Boolean).join('; ').slice(0, 300)
            : existingItem?.notes || ''
          : submitted.notes || '';
    } else if (mode === 'create') {
      nextQty = 0;
      qualityIssue = false;
      notes = '';
    }

    if (nextQty > orderedQty + EPS) {
      throw badRequest(
        `Delivered quantity (${nextQty}) exceeds ordered quantity (${orderedQty}) for product ${pid}`,
        'QUANTITY_EXCEEDS_ORDERED',
        { productId: pid, orderedQuantity: orderedQty, attemptedQuantity: nextQty },
      );
    }

    nextCumulativeItems.push({
      productId: pid,
      quantityDelivered: nextQty,
      qualityIssue,
      notes,
      prevQuantityDelivered: prevCumulativeQty,
      delta: roundQty(nextQty - prevCumulativeQty),
    });
  }

  if ((mode === 'create' || mode === 'replace') && !isCancelled && totalSubmitted <= 0) {
    throw badRequest(
      'Enter a delivered quantity greater than 0 for at least one ordered product',
      'EMPTY_DELIVERY',
    );
  }

  return nextCumulativeItems;
}

function buildDeliveryAuditSnapshot(po, delivery, skuMap = new Map()) {
  return {
    poNumber: po.orderNumber,
    deliveryStatus: delivery.deliveryStatus,
    actualDeliveryDate: delivery.actualDeliveryDate
      ? new Date(delivery.actualDeliveryDate).toISOString().slice(0, 10)
      : null,
    isLate: Boolean(delivery.isLate),
    delayDays: Number(delivery.delayDays || 0),
    receivedIntoInventory: Boolean(delivery.receivedIntoInventory),
    notes: delivery.notes || '',
    revision: delivery.revision || 1,
    deliveredItems: (delivery.deliveredItems || []).map((item) => {
      const pid = String(item.productId?._id || item.productId);
      const sku = skuMap.get(pid) || item.productId?.sku || pid;
      return {
        sku,
        quantityDelivered: roundQty(item.quantityDelivered),
        qualityIssue: Boolean(item.qualityIssue),
        ...(item.notes ? { notes: item.notes } : {}),
      };
    }),
  };
}

function serializeDelivery(d) {
  const poObj = d.purchaseOrderId && typeof d.purchaseOrderId === 'object' ? d.purchaseOrderId : null;
  const orderedTotal = (poObj?.lineItems || []).reduce((s, l) => s + Number(l.quantity || 0), 0);
  const deliveredTotal = (d.deliveredItems || []).reduce(
    (s, i) => s + Number(i.quantityDelivered || 0),
    0,
  );
  return {
    ...d,
    id: String(d._id),
    revision: d.revision || 1,
    orderedTotal: roundQty(orderedTotal),
    deliveredTotal: roundQty(deliveredTotal),
    supplier: d.supplierId && typeof d.supplierId === 'object'
      ? { ...d.supplierId, id: String(d.supplierId._id) }
      : null,
    purchaseOrder: poObj
      ? {
          id: String(poObj._id),
          orderNumber: poObj.orderNumber,
          status: poObj.status,
          isArchived: Boolean(poObj.isArchived),
          lineItems: poObj.lineItems || [],
        }
      : null,
    warehouse: d.warehouseId && typeof d.warehouseId === 'object'
      ? { ...d.warehouseId, id: String(d.warehouseId._id) }
      : null,
    deliveredItems: (d.deliveredItems || []).map((item) => {
      const prodObj = item.productId && typeof item.productId === 'object' ? item.productId : null;
      return {
        ...item,
        productId: prodObj ? String(prodObj._id) : String(item.productId),
        product: prodObj ? { ...prodObj, id: String(prodObj._id) } : null,
      };
    }),
    recordedBy:
      d.recordedByUserId && typeof d.recordedByUserId === 'object'
        ? { id: String(d.recordedByUserId._id), name: d.recordedByUserId.name, email: d.recordedByUserId.email }
        : null,
    updatedBy:
      d.updatedByUserId && typeof d.updatedByUserId === 'object'
        ? { id: String(d.updatedByUserId._id), name: d.updatedByUserId.name, email: d.updatedByUserId.email }
        : null,
  };
}

router.get(
  '/',
  requirePermission(PERMISSIONS.PROCUREMENT_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, search, sortBy, sortOrder } = req.query;
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.supplierId) {
      if (!objectIdSchema.safeParse(req.query.supplierId).success) {
        throw badRequest('Invalid supplierId filter', 'INVALID_ID');
      }
      filter.supplierId = req.query.supplierId;
    }
    if (req.query.purchaseOrderId) {
      if (!objectIdSchema.safeParse(req.query.purchaseOrderId).success) {
        throw badRequest('Invalid purchaseOrderId filter', 'INVALID_ID');
      }
      filter.purchaseOrderId = req.query.purchaseOrderId;
    }
    if (req.query.deliveryStatus) {
      filter.deliveryStatus = String(req.query.deliveryStatus);
    }

    if (search) {
      const rx = new RegExp(escapeRegExp(search), 'i');
      const [matchingPos, matchingSuppliers] = await Promise.all([
        PurchaseOrder.find({
          organizationId: req.tenant.organizationId,
          orderNumber: rx,
        })
          .select('_id')
          .lean(),
        Supplier.find({
          organizationId: req.tenant.organizationId,
          $or: [{ name: rx }, { code: rx }],
        })
          .select('_id')
          .lean(),
      ]);
      filter.$or = [
        { notes: rx },
        { deliveryStatus: rx },
        ...(matchingPos.length > 0 ? [{ purchaseOrderId: { $in: matchingPos.map((p) => p._id) } }] : []),
        ...(matchingSuppliers.length > 0 ? [{ supplierId: { $in: matchingSuppliers.map((s) => s._id) } }] : []),
      ];
    }

    const sort = resolveSort(
      sortBy,
      sortOrder,
      ['actualDeliveryDate', 'promisedDeliveryDate', 'delayDays', 'deliveryStatus', 'createdAt'],
      { actualDeliveryDate: -1, createdAt: -1 },
    );

    const [items, total] = await Promise.all([
      Delivery.find(filter)
        .populate('supplierId', 'name code')
        .populate('purchaseOrderId', 'orderNumber status isArchived lineItems')
        .populate('warehouseId', 'name code')
        .populate('deliveredItems.productId', 'sku canonicalName baseUnit')
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Delivery.countDocuments(filter),
    ]);

    return res.json(
      buildPaginatedResponse({
        items: items.map(serializeDelivery),
        total,
        page,
        limit,
      }),
    );
  }),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.PROCUREMENT_READ),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid delivery ID');
    const delivery = await Delivery.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    })
      .populate('supplierId', 'name code')
      .populate({
        path: 'purchaseOrderId',
        select: 'orderNumber status promisedDeliveryDate isArchived lineItems',
        populate: { path: 'lineItems.productId', select: 'sku canonicalName baseUnit' },
      })
      .populate('warehouseId', 'name code')
      .populate('deliveredItems.productId', 'sku canonicalName baseUnit')
      .populate('recordedByUserId', 'name email')
      .populate('updatedByUserId', 'name email')
      .lean();
    if (!delivery) throw notFound('Delivery not found');

    return res.json({ delivery: serializeDelivery(delivery) });
  }),
);

router.post(
  '/',
  requirePermission(PERMISSIONS.PROCUREMENT_WRITE),
  validate(createDeliverySchema),
  asyncHandler(async (req, res) => {
    const org = await Organization.findById(req.tenant.organizationId).lean();
    const graceDays = org?.settings?.lateDeliveryGraceDays ?? 0;

    await assertAllExistInOrg(
      Product,
      req.tenant.organizationId,
      req.body.deliveredItems.map((i) => i.productId),
      'product',
    );

    const result = await withTransaction(async (session) => {
      const po = await PurchaseOrder.findOne({
        _id: req.body.purchaseOrderId,
        organizationId: req.tenant.organizationId,
      }).session(session);
      if (!po) throw notFound('Purchase order not found in organization');
      if (po.isArchived) {
        throw badRequest('Cannot record delivery for an archived purchase order', 'PO_ARCHIVED');
      }
      if (!['confirmed', 'partially_received'].includes(po.status)) {
        throw badRequest(
          `Cannot record delivery for PO with status "${po.status}". Confirm the PO first.`,
          'PO_NOT_RECEIVABLE',
        );
      }

      const poProductIds = [...getOrderedQtyByProduct(po).keys()];
      const prodDocs = await Product.find({
        _id: { $in: poProductIds },
        organizationId: req.tenant.organizationId,
      })
        .select('sku')
        .session(session)
        .lean();
      const skuMap = new Map(prodDocs.map((p) => [String(p._id), p.sku]));

      // Single Delivery document per PO: update existing partial delivery instead of creating duplicates
      const existingDelivery = await Delivery.findOne({
        organizationId: req.tenant.organizationId,
        purchaseOrderId: po._id,
      })
        .sort({ createdAt: -1 })
        .session(session);

      if (existingDelivery && existingDelivery.deliveryStatus !== 'partial') {
        throw badRequest(
          `Delivery for PO ${po.orderNumber} is already finalized with status "${existingDelivery.deliveryStatus}".`,
          'DELIVERY_ALREADY_RECORDED',
        );
      }

      const isUpdate = Boolean(existingDelivery);
      const beforeSnapshot = isUpdate ? buildDeliveryAuditSnapshot(po, existingDelivery, skuMap) : null;
      const existingDeliveryItemsMap = new Map(
        (existingDelivery?.deliveredItems || []).map((i) => [String(i.productId), i]),
      );
      const existingPoReceivedMap = getCurrentReceivedByProduct(po);

      const submittedForValidation =
        isUpdate && req.body.isCancelled
          ? (existingDelivery.deliveredItems || []).map((i) => ({
              productId: String(i.productId),
              quantityDelivered: Number(i.quantityDelivered || 0),
              qualityIssue: Boolean(i.qualityIssue),
              notes: i.notes || '',
            }))
          : req.body.deliveredItems;

      const normalizedItems = validateAndNormalizeDeliveryItems({
        po,
        submittedItems: submittedForValidation,
        mode: isUpdate && req.body.isCancelled ? 'replace' : isUpdate ? 'add' : 'create',
        existingDeliveryItemsMap,
        existingPoReceivedMap,
        isCancelled: req.body.isCancelled,
      });

      const cumulativeByProduct = new Map(
        normalizedItems.map((i) => [i.productId, i.quantityDelivered]),
      );
      if (req.body.isCancelled) {
        for (const line of po.lineItems || []) {
          line.receivedQuantity = 0;
        }
      } else {
        allocateReceivedToPoLines(po, cumulativeByProduct);
      }

      const allReceived =
        po.lineItems.length > 0 &&
        po.lineItems.every((l) => Number(l.receivedQuantity || 0) >= Number(l.quantity || 0) - EPS);

      const timeliness = evaluateDeliveryTimeliness(
        po.promisedDeliveryDate,
        req.body.actualDeliveryDate,
        graceDays,
      );

      let deliveryStatus = 'on_time';
      if (req.body.isCancelled) {
        deliveryStatus = 'cancelled';
        po.status = 'cancelled';
      } else if (!allReceived) {
        deliveryStatus = 'partial';
        po.status = 'partially_received';
      } else if (timeliness.isLate) {
        deliveryStatus = 'late';
        po.status = 'received';
      } else {
        deliveryStatus = 'on_time';
        po.status = 'received';
      }
      await po.save({ session });

      const cleanDeliveredItems = normalizedItems.map((i) => ({
        productId: i.productId,
        quantityDelivered: i.quantityDelivered,
        qualityIssue: i.qualityIssue,
        notes: i.notes,
      }));

      let delivery = existingDelivery;
      const wasPosted = Boolean(existingDelivery?.receivedIntoInventory);
      const shouldPostInventory = !req.body.isCancelled && (wasPosted || Boolean(req.body.receiveIntoInventory));
      const nextRevision = isUpdate ? Number(existingDelivery.revision || 1) + 1 : 1;

      if (req.body.isCancelled && wasPosted) {
        for (const line of po.lineItems || []) {
          line.receivedQuantity = 0;
        }
        await po.save({ session });
      }

      if (isUpdate) {
        delivery.actualDeliveryDate = new Date(req.body.actualDeliveryDate);
        delivery.delayDays = timeliness.delayDays;
        delivery.graceDaysApplied = graceDays;
        delivery.isLate = !req.body.isCancelled && timeliness.isLate;
        delivery.deliveredItems = cleanDeliveredItems;
        delivery.deliveryStatus = deliveryStatus;
        delivery.receivedIntoInventory = wasPosted || (shouldPostInventory && !req.body.isCancelled);
        if (req.body.notes) {
          delivery.notes = delivery.notes
            ? `${delivery.notes}\n${req.body.notes}`.slice(0, 500)
            : req.body.notes;
        }
        delivery.revision = nextRevision;
        delivery.updatedByUserId = req.user.id;
        await delivery.save({ session });
      } else {
        const [created] = await Delivery.create(
          [
            {
              organizationId: req.tenant.organizationId,
              purchaseOrderId: po._id,
              supplierId: po.supplierId,
              warehouseId: po.warehouseId,
              promisedDeliveryDate: po.promisedDeliveryDate,
              actualDeliveryDate: new Date(req.body.actualDeliveryDate),
              delayDays: timeliness.delayDays,
              graceDaysApplied: graceDays,
              isLate: !req.body.isCancelled && timeliness.isLate,
              deliveredItems: cleanDeliveredItems,
              deliveryStatus,
              receivedIntoInventory: shouldPostInventory,
              notes: req.body.notes,
              revision: 1,
              recordedByUserId: req.user.id,
            },
          ],
          { session },
        );
        delivery = created;
      }

      const pendingAlerts = [];
      if (shouldPostInventory) {
        for (const item of normalizedItems) {
          const qtyToPost = wasPosted ? item.delta : item.quantityDelivered;
          if (qtyToPost <= 0) continue;
          const moveResult = await applyStockMovementInSession(
            {
              organizationId: req.tenant.organizationId,
              warehouseId: String(po.warehouseId),
              productId: item.productId,
              movementType: 'receipt',
              quantity: qtyToPost,
              referenceType: 'delivery',
              referenceId: String(delivery._id),
              idempotencyKey: `delivery-${delivery._id}-r${nextRevision}-${item.productId}`,
              notes: `Received against PO ${po.orderNumber}${isUpdate ? ` (rev ${nextRevision})` : ''}`,
              createdByUserId: req.user.id,
              occurredAt: new Date(req.body.actualDeliveryDate),
              correlationId: req.correlationId,
            },
            session,
          );
          if (moveResult?.pendingEmailAlert) pendingAlerts.push(moveResult.pendingEmailAlert);
        }
      } else if (wasPosted && req.body.isCancelled) {
        for (const item of normalizedItems) {
          if (item.prevQuantityDelivered <= 0) continue;
          await applyStockMovementInSession(
            {
              organizationId: req.tenant.organizationId,
              warehouseId: String(po.warehouseId),
              productId: item.productId,
              movementType: 'adjustment_out',
              quantity: item.prevQuantityDelivered,
              referenceType: 'delivery',
              referenceId: String(delivery._id),
              idempotencyKey: `delivery-${delivery._id}-r${nextRevision}-cancel-${item.productId}`,
              notes: `Reversed due to cancelled delivery for PO ${po.orderNumber}`,
              createdByUserId: req.user.id,
              occurredAt: new Date(req.body.actualDeliveryDate),
              correlationId: req.correlationId,
            },
            session,
          );
        }
        delivery.receivedIntoInventory = false;
        await delivery.save({ session });
      }

      const updatedMetrics = await recomputeSupplierMetrics(
        req.tenant.organizationId,
        po.supplierId,
        session,
      );

      const lateKey = `late_delivery:${po._id}`;
      if (delivery.isLate) {
        const lateAlertPayload = {
          organizationId: req.tenant.organizationId,
          type: 'supplier_risk',
          severity: delivery.delayDays >= 5 ? 'critical' : 'warning',
          title: `Late Delivery: ${po.orderNumber}`,
          message: `Delivery arrived ${delivery.delayDays} day(s) after promised date (grace period: ${graceDays}d).`,
          link: `/suppliers/${po.supplierId}`,
          dedupeKey: lateKey,
        };
        const { created } = await createNotificationWithMeta(lateAlertPayload, session);
        if (created) pendingAlerts.push({ ...lateAlertPayload, correlationId: req.correlationId });
      } else {
        await resolveNotificationByKey(req.tenant.organizationId, lateKey, session);
      }

      await recordAuditLog(
        {
          organizationId: req.tenant.organizationId,
          userId: req.user.id,
          entityType: 'delivery',
          entityId: String(delivery._id),
          action: isUpdate ? 'delivery_updated' : 'delivery_recorded',
          beforeState: beforeSnapshot,
          afterState: buildDeliveryAuditSnapshot(po, delivery, skuMap),
          correlationId: req.correlationId,
        },
        session,
      );

      return { delivery, supplierMetrics: updatedMetrics, pendingAlerts, updated: isUpdate };
    });

    for (const alert of result.pendingAlerts) {
      await queueAlertEmail(alert);
    }

    return res.status(result.updated ? 200 : 201).json({
      delivery: { ...result.delivery.toObject(), id: String(result.delivery._id) },
      supplierMetrics: result.supplierMetrics,
      updated: result.updated,
    });
  }),
);

router.patch(
  '/:id',
  requirePermission(PERMISSIONS.PROCUREMENT_WRITE),
  validate(updateDeliverySchema),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid delivery ID');
    const org = await Organization.findById(req.tenant.organizationId).lean();
    const graceDays = org?.settings?.lateDeliveryGraceDays ?? 0;

    if (req.body.deliveredItems?.length) {
      await assertAllExistInOrg(
        Product,
        req.tenant.organizationId,
        req.body.deliveredItems.map((i) => i.productId),
        'product',
      );
    }

    const result = await withTransaction(async (session) => {
      const delivery = await Delivery.findOne({
        _id: req.params.id,
        organizationId: req.tenant.organizationId,
      }).session(session);
      if (!delivery) throw notFound('Delivery not found in organization');
      if (delivery.deliveryStatus !== 'partial') {
        throw badRequest(
          `Only partial deliveries can be edited (current status: "${delivery.deliveryStatus}")`,
          'DELIVERY_NOT_EDITABLE',
        );
      }

      const po = await PurchaseOrder.findOne({
        _id: delivery.purchaseOrderId,
        organizationId: req.tenant.organizationId,
      }).session(session);
      if (!po) throw notFound('Associated purchase order not found');
      if (po.isArchived) {
        throw badRequest('Cannot edit delivery for an archived purchase order', 'PO_ARCHIVED');
      }
      if (!['confirmed', 'partially_received'].includes(po.status)) {
        throw badRequest(
          `Cannot edit delivery while PO status is "${po.status}"`,
          'PO_NOT_RECEIVABLE',
        );
      }

      const poProductIds = [...getOrderedQtyByProduct(po).keys()];
      const prodDocs = await Product.find({
        _id: { $in: poProductIds },
        organizationId: req.tenant.organizationId,
      })
        .select('sku')
        .session(session)
        .lean();
      const skuMap = new Map(prodDocs.map((p) => [String(p._id), p.sku]));

      const beforeSnapshot = buildDeliveryAuditSnapshot(po, delivery, skuMap);
      const existingDeliveryItemsMap = new Map(
        (delivery.deliveredItems || []).map((i) => [String(i.productId), i]),
      );
      const existingPoReceivedMap = getCurrentReceivedByProduct(po);

      const isCancelled = req.body.isCancelled === true;
      const submittedItems =
        req.body.deliveredItems ||
        (delivery.deliveredItems || []).map((i) => ({
          productId: String(i.productId),
          quantityDelivered: Number(i.quantityDelivered || 0),
          qualityIssue: Boolean(i.qualityIssue),
          notes: i.notes || '',
        }));

      const normalizedItems = validateAndNormalizeDeliveryItems({
        po,
        submittedItems,
        mode: 'replace',
        existingDeliveryItemsMap,
        existingPoReceivedMap,
        isCancelled,
      });

      const actualDate = req.body.actualDeliveryDate
        ? new Date(req.body.actualDeliveryDate)
        : delivery.actualDeliveryDate;
      const timeliness = evaluateDeliveryTimeliness(po.promisedDeliveryDate, actualDate, graceDays);

      const cumulativeByProduct = new Map(
        normalizedItems.map((i) => [i.productId, i.quantityDelivered]),
      );
      if (isCancelled) {
        for (const line of po.lineItems || []) {
          line.receivedQuantity = 0;
        }
      } else {
        allocateReceivedToPoLines(po, cumulativeByProduct);
      }

      const allReceived =
        po.lineItems.length > 0 &&
        po.lineItems.every((l) => Number(l.receivedQuantity || 0) >= Number(l.quantity || 0) - EPS);

      let deliveryStatus = 'on_time';
      if (isCancelled) {
        deliveryStatus = 'cancelled';
        po.status = 'cancelled';
      } else if (!allReceived) {
        deliveryStatus = 'partial';
        po.status = 'partially_received';
      } else if (timeliness.isLate) {
        deliveryStatus = 'late';
        po.status = 'received';
      } else {
        deliveryStatus = 'on_time';
        po.status = 'received';
      }
      await po.save({ session });

      const wasPosted = Boolean(delivery.receivedIntoInventory);
      const nextReceiveFlag =
        req.body.receiveIntoInventory !== undefined
          ? Boolean(req.body.receiveIntoInventory)
          : wasPosted;
      const nextRevision = Number(delivery.revision || 1) + 1;

      const pendingAlerts = [];
      if (isCancelled) {
        if (wasPosted) {
          for (const line of po.lineItems || []) {
            line.receivedQuantity = 0;
          }
          await po.save({ session });
          for (const item of normalizedItems) {
            if (item.prevQuantityDelivered <= 0) continue;
            await applyStockMovementInSession(
              {
                organizationId: req.tenant.organizationId,
                warehouseId: String(po.warehouseId),
                productId: item.productId,
                movementType: 'adjustment_out',
                quantity: item.prevQuantityDelivered,
                referenceType: 'delivery',
                referenceId: String(delivery._id),
                idempotencyKey: `delivery-${delivery._id}-r${nextRevision}-cancel-${item.productId}`,
                notes: `Reversed due to cancelled delivery for PO ${po.orderNumber}`,
                createdByUserId: req.user.id,
                occurredAt: actualDate,
                correlationId: req.correlationId,
              },
              session,
            );
          }
        }
        delivery.receivedIntoInventory = false;
      } else if (wasPosted) {
        for (const item of normalizedItems) {
          if (item.delta === 0) continue;
          const moveResult = await applyStockMovementInSession(
            {
              organizationId: req.tenant.organizationId,
              warehouseId: String(po.warehouseId),
              productId: item.productId,
              movementType: item.delta > 0 ? 'receipt' : 'adjustment_out',
              quantity: Math.abs(item.delta),
              referenceType: 'delivery',
              referenceId: String(delivery._id),
              idempotencyKey: `delivery-${delivery._id}-r${nextRevision}-${item.productId}`,
              notes: `Partial delivery edit for PO ${po.orderNumber} (rev ${nextRevision}: ${item.prevQuantityDelivered} → ${item.quantityDelivered})`,
              createdByUserId: req.user.id,
              occurredAt: actualDate,
              correlationId: req.correlationId,
            },
            session,
          );
          if (moveResult?.pendingEmailAlert) pendingAlerts.push(moveResult.pendingEmailAlert);
        }
        delivery.receivedIntoInventory = true;
      } else if (nextReceiveFlag) {
        for (const item of normalizedItems) {
          if (item.quantityDelivered <= 0) continue;
          const moveResult = await applyStockMovementInSession(
            {
              organizationId: req.tenant.organizationId,
              warehouseId: String(po.warehouseId),
              productId: item.productId,
              movementType: 'receipt',
              quantity: item.quantityDelivered,
              referenceType: 'delivery',
              referenceId: String(delivery._id),
              idempotencyKey: `delivery-${delivery._id}-r${nextRevision}-${item.productId}`,
              notes: `Posted inventory receipt for PO ${po.orderNumber} (rev ${nextRevision})`,
              createdByUserId: req.user.id,
              occurredAt: actualDate,
              correlationId: req.correlationId,
            },
            session,
          );
          if (moveResult?.pendingEmailAlert) pendingAlerts.push(moveResult.pendingEmailAlert);
        }
        delivery.receivedIntoInventory = true;
      }

      delivery.actualDeliveryDate = actualDate;
      delivery.delayDays = timeliness.delayDays;
      delivery.graceDaysApplied = graceDays;
      delivery.isLate = !isCancelled && timeliness.isLate;
      delivery.deliveredItems = normalizedItems.map((i) => ({
        productId: i.productId,
        quantityDelivered: i.quantityDelivered,
        qualityIssue: i.qualityIssue,
        notes: i.notes,
      }));
      delivery.deliveryStatus = deliveryStatus;
      if (req.body.notes !== undefined) delivery.notes = req.body.notes;
      delivery.revision = nextRevision;
      delivery.updatedByUserId = req.user.id;
      await delivery.save({ session });

      const updatedMetrics = await recomputeSupplierMetrics(
        req.tenant.organizationId,
        po.supplierId,
        session,
      );

      const lateKey = `late_delivery:${po._id}`;
      if (delivery.isLate) {
        const lateAlertPayload = {
          organizationId: req.tenant.organizationId,
          type: 'supplier_risk',
          severity: delivery.delayDays >= 5 ? 'critical' : 'warning',
          title: `Late Delivery: ${po.orderNumber}`,
          message: `Delivery arrived ${delivery.delayDays} day(s) after promised date (grace period: ${graceDays}d).`,
          link: `/suppliers/${po.supplierId}`,
          dedupeKey: lateKey,
        };
        const { created } = await createNotificationWithMeta(lateAlertPayload, session);
        if (created) pendingAlerts.push({ ...lateAlertPayload, correlationId: req.correlationId });
      } else {
        await resolveNotificationByKey(req.tenant.organizationId, lateKey, session);
      }

      await recordAuditLog(
        {
          organizationId: req.tenant.organizationId,
          userId: req.user.id,
          entityType: 'delivery',
          entityId: String(delivery._id),
          action: 'delivery_updated',
          beforeState: beforeSnapshot,
          afterState: buildDeliveryAuditSnapshot(po, delivery, skuMap),
          correlationId: req.correlationId,
        },
        session,
      );

      return { delivery, supplierMetrics: updatedMetrics, pendingAlerts };
    });

    for (const alert of result.pendingAlerts) {
      await queueAlertEmail(alert);
    }

    return res.json({
      delivery: { ...result.delivery.toObject(), id: String(result.delivery._id) },
      supplierMetrics: result.supplierMetrics,
    });
  }),
);

export default router;
