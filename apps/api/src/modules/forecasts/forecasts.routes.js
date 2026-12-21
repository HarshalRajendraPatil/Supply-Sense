import crypto from 'node:crypto';
import express from 'express';
import { PERMISSIONS, triggerForecastSchema } from '@supplysense/contracts';
import { OUTBOX_EVENT_TYPES, QUEUES } from '@supplysense/queue';
import { normalizeSku } from '@supplysense/utils';
import {
  DemandForecast,
  ModelPerformanceSnapshot,
  ModelVersion,
  Product,
  Warehouse,
} from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { enqueueJobWithOutbox, isQueueConfigured } from '../../services/queue.service.js';
import { notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { assertAllExistInOrg, findTenantEntityOrThrow } from '../../utils/tenantGuards.js';

const router = express.Router();
router.use(authenticate);

router.get(
  '/',
  requirePermission(PERMISSIONS.FORECASTS_READ),
  asyncHandler(async (req, res) => {
    const items = await DemandForecast.find({ organizationId: req.tenant.organizationId })
      .populate('productId', 'sku canonicalName baseUnit')
      .populate('warehouseId', 'name code')
      .sort({ generatedAt: -1 })
      .limit(100)
      .lean();
    return res.json({
      phaseStatus: isQueueConfigured() ? 'pending_python_ai' : 'pending_bullmq_and_python_ai',
      items: items.map((f) => ({ ...f, id: String(f._id) })),
    });
  }),
);

router.post(
  '/generate',
  requirePermission(PERMISSIONS.FORECASTS_TRIGGER),
  validate(triggerForecastSchema),
  asyncHandler(async (req, res) => {
    if (req.body.warehouseId) {
      await findTenantEntityOrThrow(Warehouse, req.tenant.organizationId, req.body.warehouseId, {
        label: 'Warehouse',
      });
    }
    if (Array.isArray(req.body.productIds) && req.body.productIds.length > 0) {
      await assertAllExistInOrg(Product, req.tenant.organizationId, req.body.productIds, 'product');
    }

    const { job } = await enqueueJobWithOutbox({
      organizationId: req.tenant.organizationId,
      jobType: 'demand_forecasting',
      bullmqQueue: QUEUES.FORECASTING,
      eventType: OUTBOX_EVENT_TYPES.FORECAST_GENERATE_REQUESTED,
      aggregateType: 'forecast_run',
      idempotencyKey: `forecast-${req.tenant.organizationId}-${crypto.randomUUID().slice(0, 8)}`,
      correlationId: req.correlationId,
      requestedByUserId: req.user.id,
      safeMessage: isQueueConfigured()
        ? 'Queued via transactional outbox for BullMQ worker. XGBoost quantile predictions unlock in Phase C Python AI.'
        : 'Forecast run recorded in outbox. XGBoost quantile regression executes once Redis/BullMQ workers and Python AI services are connected.',
      payload: {
        horizonDays: Number(req.body.horizonDays),
        productIds: req.body.productIds || [],
        warehouseId: req.body.warehouseId || null,
      },
    });
    return res.status(202).json({
      phasePending: isQueueConfigured() ? 'python_ai' : 'bullmq_and_python_ai',
      dispatchMode: isQueueConfigured() ? 'outbox_bullmq' : 'outbox_pending_redis',
      message: isQueueConfigured()
        ? 'Forecast request queued via outbox for BullMQ worker.'
        : 'Forecast request queued in MongoDB outbox. Connect Redis + BullMQ worker and Python AI services to execute predictions.',
      job: { ...job.toObject(), id: String(job._id) },
    });
  }),
);

export const forecastModelsRouter = express.Router();
forecastModelsRouter.use(authenticate);

forecastModelsRouter.get(
  '/metrics',
  requirePermission(PERMISSIONS.FORECASTS_READ),
  asyncHandler(async (_req, res) => {
    const models = await ModelVersion.find({ task: 'demand_forecasting' })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();
    return res.json({
      phaseStatus: isQueueConfigured() ? 'pending_python_ai' : 'pending_bullmq_and_python_ai',
      items: models,
    });
  }),
);

forecastModelsRouter.get(
  '/performance',
  requirePermission(PERMISSIONS.FORECASTS_READ),
  asyncHandler(async (req, res) => {
    const items = await ModelPerformanceSnapshot.find({
      $or: [{ organizationId: req.tenant.organizationId }, { organizationId: null }],
    })
      .sort({ periodEnd: -1 })
      .limit(50)
      .lean();
    return res.json({
      phaseStatus: isQueueConfigured() ? 'pending_python_ai' : 'pending_bullmq_and_python_ai',
      items,
    });
  }),
);

router.get(
  '/models/metrics',
  requirePermission(PERMISSIONS.FORECASTS_READ),
  asyncHandler(async (_req, res) => {
    const models = await ModelVersion.find({ task: 'demand_forecasting' })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();
    return res.json({
      phaseStatus: isQueueConfigured() ? 'pending_python_ai' : 'pending_bullmq_and_python_ai',
      items: models,
    });
  }),
);

router.get(
  '/models/performance',
  requirePermission(PERMISSIONS.FORECASTS_READ),
  asyncHandler(async (req, res) => {
    const items = await ModelPerformanceSnapshot.find({
      $or: [{ organizationId: req.tenant.organizationId }, { organizationId: null }],
    })
      .sort({ periodEnd: -1 })
      .limit(50)
      .lean();
    return res.json({
      phaseStatus: isQueueConfigured() ? 'pending_python_ai' : 'pending_bullmq_and_python_ai',
      items,
    });
  }),
);

router.get(
  '/:sku',
  requirePermission(PERMISSIONS.FORECASTS_READ),
  asyncHandler(async (req, res) => {
    const sku = normalizeSku(req.params.sku);
    const product = await Product.findOne({
      organizationId: req.tenant.organizationId,
      sku,
    }).lean();
    if (!product) throw notFound(`Product ${sku} not found`);

    const items = await DemandForecast.find({
      organizationId: req.tenant.organizationId,
      productId: product._id,
    })
      .sort({ forecastPeriodStart: 1 })
      .limit(60)
      .lean();

    return res.json({
      phaseStatus: isQueueConfigured() ? 'pending_python_ai' : 'pending_bullmq_and_python_ai',
      product: { ...product, id: String(product._id) },
      forecasts: items.map((f) => ({ ...f, id: String(f._id) })),
    });
  }),
);

router.get(
  '/:sku/history',
  requirePermission(PERMISSIONS.FORECASTS_READ),
  asyncHandler(async (req, res) => {
    const sku = normalizeSku(req.params.sku);
    const product = await Product.findOne({
      organizationId: req.tenant.organizationId,
      sku,
    }).lean();
    if (!product) throw notFound(`Product ${sku} not found`);

    const items = await DemandForecast.find({
      organizationId: req.tenant.organizationId,
      productId: product._id,
    })
      .sort({ generatedAt: -1 })
      .limit(100)
      .lean();

    return res.json({ items: items.map((f) => ({ ...f, id: String(f._id) })) });
  }),
);

export default router;
