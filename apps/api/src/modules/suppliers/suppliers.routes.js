import crypto from 'node:crypto';
import express from 'express';
import {
  createSupplierSchema,
  objectIdSchema,
  paginationQuerySchema,
  PERMISSIONS,
  updateSupplierSchema,
} from '@supplysense/contracts';
import { OUTBOX_EVENT_TYPES, QUEUES } from '@supplysense/queue';
import { escapeRegExp } from '@supplysense/utils';
import {
  Delivery,
  Organization,
  Product,
  PurchaseOrder,
  Supplier,
  SupplierMetric,
  SupplierProduct,
} from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { enqueueJobWithOutbox, isQueueConfigured } from '../../services/queue.service.js';
import { badRequest, notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse, resolveSort } from '../../utils/pagination.js';
import { getSupplierRiskSummary, recomputeSupplierMetrics } from './suppliers.service.js';

const router = express.Router();
router.use(authenticate);

router.get(
  '/',
  requirePermission(PERMISSIONS.SUPPLIERS_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, search, sortBy, sortOrder } = req.query;
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.status && ['active', 'inactive', 'archived'].includes(req.query.status)) {
      filter.status = req.query.status;
    } else if (req.query.includeArchived !== 'true') {
      filter.status = { $ne: 'archived' };
    }
    if (search) {
      const rx = new RegExp(escapeRegExp(search), 'i');
      filter.$or = [{ name: rx }, { code: rx }, { contactName: rx }, { email: rx }];
    }

    const sort = resolveSort(sortBy, sortOrder, ['name', 'code', 'quotedLeadTimeDays', 'status', 'createdAt'], {
      name: 1,
    });

    const [suppliers, total] = await Promise.all([
      Supplier.find(filter)
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Supplier.countDocuments(filter),
    ]);

    const supplierIds = suppliers.map((s) => s._id);
    const metrics = await SupplierMetric.find({
      organizationId: req.tenant.organizationId,
      supplierId: { $in: supplierIds },
      period: 'all_time',
    }).lean();
    const metricMap = new Map(metrics.map((m) => [String(m.supplierId), m]));

    const items = suppliers.map((s) => ({
      ...s,
      id: String(s._id),
      metrics: metricMap.get(String(s._id)) || null,
    }));

    return res.json(buildPaginatedResponse({ items, total, page, limit }));
  }),
);

router.get(
  '/compare',
  requirePermission(PERMISSIONS.SUPPLIERS_READ),
  asyncHandler(async (req, res) => {
    const productId = req.query.productId;
    if (!objectIdSchema.safeParse(productId).success) {
      throw badRequest('Valid productId query parameter is required');
    }
    const product = await Product.findOne({
      _id: productId,
      organizationId: req.tenant.organizationId,
    }).lean();
    if (!product) throw notFound('Product not found');

    const org = await Organization.findById(req.tenant.organizationId).lean();
    const offers = await SupplierProduct.find({
      organizationId: req.tenant.organizationId,
      productId: product._id,
    })
      .populate('supplierId', 'name code status quotedLeadTimeDays defaultCurrency paymentTerms')
      .lean();

    const rows = await Promise.all(
      offers.map(async (offer) => {
        const risk = offer.supplierId
          ? await getSupplierRiskSummary(
              req.tenant.organizationId,
              offer.supplierId._id,
              org?.settings?.riskThresholds,
            )
          : null;
        return {
          offerId: String(offer._id),
          supplier: offer.supplierId ? { ...offer.supplierId, id: String(offer.supplierId._id) } : null,
          supplierProductName: offer.supplierProductName,
          packQuantity: offer.packQuantity,
          quotedUnit: offer.quotedUnit,
          lastKnownPriceMinor: offer.lastKnownPriceMinor,
          normalizedUnitPriceMinor: offer.normalizedUnitPriceMinor,
          currency: offer.currency,
          moq: offer.moq,
          leadTimeDays: offer.leadTimeDays,
          isPreferred: offer.isPreferred,
          risk,
        };
      }),
    );

    rows.sort((a, b) => a.normalizedUnitPriceMinor - b.normalizedUnitPriceMinor);
    return res.json({ product: { ...product, id: String(product._id) }, comparison: rows });
  }),
);

router.post(
  '/',
  requirePermission(PERMISSIONS.SUPPLIERS_WRITE),
  validate(createSupplierSchema),
  asyncHandler(async (req, res) => {
    const supplier = await Supplier.create({
      ...req.body,
      organizationId: req.tenant.organizationId,
    });

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'supplier',
      entityId: String(supplier._id),
      action: 'supplier_created',
      afterState: { name: supplier.name, code: supplier.code },
      correlationId: req.correlationId,
    });

    return res.status(201).json({ supplier: { ...supplier.toObject(), id: String(supplier._id) } });
  }),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.SUPPLIERS_READ),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid supplier ID');
    const supplier = await Supplier.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    }).lean();
    if (!supplier) throw notFound('Supplier not found');

    const [org, productsSupplied, recentOrders, recentDeliveries] = await Promise.all([
      Organization.findById(req.tenant.organizationId).lean(),
      SupplierProduct.find({ organizationId: req.tenant.organizationId, supplierId: supplier._id })
        .populate('productId', 'sku canonicalName category baseUnit')
        .lean(),
      PurchaseOrder.find({ organizationId: req.tenant.organizationId, supplierId: supplier._id })
        .sort({ orderDate: -1 })
        .limit(10)
        .lean(),
      Delivery.find({ organizationId: req.tenant.organizationId, supplierId: supplier._id })
        .sort({ actualDeliveryDate: -1 })
        .limit(10)
        .lean(),
    ]);

    const risk = await getSupplierRiskSummary(
      req.tenant.organizationId,
      supplier._id,
      org?.settings?.riskThresholds,
    );

    return res.json({
      supplier: { ...supplier, id: String(supplier._id) },
      metrics: risk.metrics,
      risk,
      productsSupplied: productsSupplied.map((p) => ({
        ...p,
        id: String(p._id),
        product: p.productId ? { ...p.productId, id: String(p.productId._id) } : null,
      })),
      recentOrders: recentOrders.map((o) => ({ ...o, id: String(o._id) })),
      recentDeliveries: recentDeliveries.map((d) => ({ ...d, id: String(d._id) })),
    });
  }),
);

router.patch(
  '/:id',
  requirePermission(PERMISSIONS.SUPPLIERS_WRITE),
  validate(updateSupplierSchema),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid supplier ID');
    const supplier = await Supplier.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    });
    if (!supplier) throw notFound('Supplier not found');

    const pickSupplierAudit = (s) => ({
      name: s.name,
      code: s.code,
      taxId: s.taxId,
      contactName: s.contactName,
      email: s.email,
      phone: s.phone,
      address: s.address,
      paymentTerms: s.paymentTerms,
      defaultCurrency: s.defaultCurrency,
      quotedLeadTimeDays: s.quotedLeadTimeDays,
      status: s.status,
      notes: s.notes,
    });
    const beforeState = pickSupplierAudit(supplier);
    Object.assign(supplier, req.body);
    await supplier.save();

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'supplier',
      entityId: String(supplier._id),
      action: 'supplier_updated',
      beforeState,
      afterState: pickSupplierAudit(supplier),
      correlationId: req.correlationId,
    });

    return res.json({ supplier: { ...supplier.toObject(), id: String(supplier._id) } });
  }),
);

router.get(
  '/:id/metrics',
  requirePermission(PERMISSIONS.SUPPLIERS_READ),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid supplier ID');
    const supplier = await Supplier.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    }).lean();
    if (!supplier) throw notFound('Supplier not found');

    const metrics = await recomputeSupplierMetrics(req.tenant.organizationId, supplier._id);
    return res.json({ metrics });
  }),
);

router.post(
  '/:id/metrics/refresh',
  requirePermission(PERMISSIONS.SUPPLIERS_WRITE),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid supplier ID');
    const supplier = await Supplier.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    }).lean();
    if (!supplier) throw notFound('Supplier not found');

    const { job } = await enqueueJobWithOutbox({
      organizationId: req.tenant.organizationId,
      jobType: 'supplier_metrics_refresh',
      bullmqQueue: QUEUES.SUPPLIER_RISK,
      eventType: OUTBOX_EVENT_TYPES.SUPPLIER_METRICS_REQUESTED,
      aggregateType: 'supplier',
      aggregateId: supplier._id,
      entityType: 'supplier',
      entityId: supplier._id,
      idempotencyKey: `sup-risk-${supplier._id}-${crypto.randomUUID().slice(0, 8)}`,
      correlationId: req.correlationId,
      requestedByUserId: req.user.id,
      safeMessage: isQueueConfigured()
        ? 'Supplier metrics refresh queued via outbox for BullMQ worker.'
        : 'Supplier metrics refresh saved in outbox. Connect Redis + BullMQ worker to process asynchronously.',
      payload: { supplierId: String(supplier._id) },
    });

    return res.status(202).json({
      dispatchMode: isQueueConfigured() ? 'outbox_bullmq' : 'outbox_pending_redis',
      job: { ...job.toObject(), id: String(job._id) },
    });
  }),
);

router.get(
  '/:id/risk',
  requirePermission(PERMISSIONS.SUPPLIERS_READ),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid supplier ID');
    const supplier = await Supplier.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    }).lean();
    if (!supplier) throw notFound('Supplier not found');

    const org = await Organization.findById(req.tenant.organizationId).lean();
    const risk = await getSupplierRiskSummary(
      req.tenant.organizationId,
      supplier._id,
      org?.settings?.riskThresholds,
    );
    return res.json({ risk });
  }),
);

export default router;
