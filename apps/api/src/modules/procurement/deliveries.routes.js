import express from 'express';
import {
  createDeliverySchema,
  objectIdSchema,
  paginationQuerySchema,
  PERMISSIONS,
} from '@supplysense/contracts';
import { evaluateDeliveryTimeliness } from '@supplysense/utils';
import { withTransaction } from '../../database/connection.js';
import { Delivery, Organization, Product, PurchaseOrder } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { createNotificationWithMeta, queueAlertEmail } from '../../services/notification.service.js';
import { badRequest, notFound } from '../../utils/AppError.js';
import { assertAllExistInOrg } from '../../utils/tenantGuards.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse } from '../../utils/pagination.js';
import { applyStockMovementInSession } from '../inventory/inventory.service.js';
import { recomputeSupplierMetrics } from '../suppliers/suppliers.service.js';

const router = express.Router();
router.use(authenticate);

router.get(
  '/',
  requirePermission(PERMISSIONS.PROCUREMENT_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit } = req.query;
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.supplierId && objectIdSchema.safeParse(req.query.supplierId).success) {
      filter.supplierId = req.query.supplierId;
    }

    const [items, total] = await Promise.all([
      Delivery.find(filter)
        .populate('supplierId', 'name code')
        .populate('purchaseOrderId', 'orderNumber')
        .populate('warehouseId', 'name code')
        .sort({ actualDeliveryDate: -1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Delivery.countDocuments(filter),
    ]);

    return res.json(
      buildPaginatedResponse({
        items: items.map((d) => ({
          ...d,
          id: String(d._id),
          supplier: d.supplierId ? { ...d.supplierId, id: String(d.supplierId._id) } : null,
          purchaseOrder: d.purchaseOrderId
            ? { ...d.purchaseOrderId, id: String(d.purchaseOrderId._id) }
            : null,
          warehouse: d.warehouseId ? { ...d.warehouseId, id: String(d.warehouseId._id) } : null,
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
      if (!['confirmed', 'partially_received'].includes(po.status)) {
        throw badRequest(
          `Cannot record delivery for PO with status "${po.status}". Confirm the PO first.`,
          'PO_NOT_RECEIVABLE',
        );
      }

      const timeliness = evaluateDeliveryTimeliness(
        po.promisedDeliveryDate,
        req.body.actualDeliveryDate,
        graceDays,
      );

      // Update received quantities on matching PO line items
      for (const delivered of req.body.deliveredItems) {
        const line = po.lineItems.find(
          (l) => l.productId && String(l.productId) === delivered.productId,
        );
        if (line) {
          line.receivedQuantity = (line.receivedQuantity || 0) + delivered.quantityDelivered;
        }
      }

      const allReceived = po.lineItems
        .filter((l) => l.productId)
        .every((l) => (l.receivedQuantity || 0) >= l.quantity);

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

      const [delivery] = await Delivery.create(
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
            deliveredItems: req.body.deliveredItems,
            deliveryStatus,
            receivedIntoInventory: req.body.receiveIntoInventory && !req.body.isCancelled,
            notes: req.body.notes,
            recordedByUserId: req.user.id,
          },
        ],
        { session },
      );

      // Optionally post atomic inventory receipts in the same transaction
      const pendingAlerts = [];
      if (req.body.receiveIntoInventory && !req.body.isCancelled) {
        for (const item of req.body.deliveredItems) {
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
              idempotencyKey: `delivery-${delivery._id}-${item.productId}`,
              notes: `Received against PO ${po.orderNumber}`,
              createdByUserId: req.user.id,
              occurredAt: new Date(req.body.actualDeliveryDate),
              correlationId: req.correlationId,
            },
            session,
          );
          if (moveResult?.pendingEmailAlert) pendingAlerts.push(moveResult.pendingEmailAlert);
        }
      }

      const updatedMetrics = await recomputeSupplierMetrics(
        req.tenant.organizationId,
        po.supplierId,
        session,
      );

      if (delivery.isLate) {
        const lateAlertPayload = {
          organizationId: req.tenant.organizationId,
          type: 'supplier_risk',
          severity: delivery.delayDays >= 5 ? 'critical' : 'warning',
          title: `Late Delivery: ${po.orderNumber}`,
          message: `Delivery arrived ${delivery.delayDays} day(s) after promised date (grace period: ${graceDays}d).`,
          link: `/suppliers/${po.supplierId}`,
          dedupeKey: `late_delivery:${po._id}`,
        };
        const { created } = await createNotificationWithMeta(lateAlertPayload, session);
        if (created) pendingAlerts.push({ ...lateAlertPayload, correlationId: req.correlationId });
      }

      await recordAuditLog(
        {
          organizationId: req.tenant.organizationId,
          userId: req.user.id,
          entityType: 'delivery',
          entityId: String(delivery._id),
          action: 'delivery_recorded',
          afterState: {
            poNumber: po.orderNumber,
            deliveryStatus,
            isLate: delivery.isLate,
            delayDays: delivery.delayDays,
          },
          correlationId: req.correlationId,
        },
        session,
      );

      return { delivery, supplierMetrics: updatedMetrics, pendingAlerts };
    });

    // Queue alert emails strictly AFTER MongoDB transaction commits
    for (const alert of result.pendingAlerts) {
      await queueAlertEmail(alert);
    }

    return res.status(201).json({
      delivery: { ...result.delivery.toObject(), id: String(result.delivery._id) },
      supplierMetrics: result.supplierMetrics,
    });
  }),
);

export default router;
