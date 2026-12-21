import express from 'express';
import {
  createDeliverySchema,
  objectIdSchema,
  paginationQuerySchema,
  PERMISSIONS,
  updateDeliverySchema,
} from '@supplysense/contracts';
import { escapeRegExp } from '@supplysense/utils';
import { withTransaction } from '../../database/connection.js';
import {
  Delivery,
  Product,
  PurchaseOrder,
  Supplier,
} from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { queueAlertEmail } from '../../services/notification.service.js';
import { badRequest, notFound } from '../../utils/AppError.js';
import { assertAllExistInOrg } from '../../utils/tenantGuards.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse, resolveSort } from '../../utils/pagination.js';
import {
  recordDeliveryInSession,
  serializeDelivery,
  updateDeliveryInSession,
} from './deliveries.service.js';

const router = express.Router();
router.use(authenticate);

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
        .populate('revisionHistory.items.productId', 'sku canonicalName baseUnit')
        .populate('revisionHistory.recordedByUserId', 'name email')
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
      .populate('revisionHistory.items.productId', 'sku canonicalName baseUnit')
      .populate('revisionHistory.recordedByUserId', 'name email')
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
    await assertAllExistInOrg(
      Product,
      req.tenant.organizationId,
      req.body.deliveredItems.map((i) => i.productId),
      'product',
    );

    const result = await withTransaction((session) =>
      recordDeliveryInSession(
        {
          organizationId: req.tenant.organizationId,
          userId: req.user.id,
          correlationId: req.correlationId,
          ...req.body,
        },
        session,
      ),
    );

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

    if (req.body.deliveredItems?.length) {
      await assertAllExistInOrg(
        Product,
        req.tenant.organizationId,
        req.body.deliveredItems.map((i) => i.productId),
        'product',
      );
    }

    const result = await withTransaction((session) =>
      updateDeliveryInSession(
        {
          organizationId: req.tenant.organizationId,
          userId: req.user.id,
          correlationId: req.correlationId,
          deliveryId: req.params.id,
          ...req.body,
        },
        session,
      ),
    );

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
