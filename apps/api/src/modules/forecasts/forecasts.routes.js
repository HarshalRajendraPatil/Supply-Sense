import crypto from 'node:crypto';
import express from 'express';
import { PERMISSIONS, triggerForecastSchema } from '@supplysense/contracts';
import { normalizeSku } from '@supplysense/utils';
import {
  DemandForecast,
  ModelPerformanceSnapshot,
  ModelVersion,
  ProcessingJob,
  Product,
} from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';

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
      phaseStatus: 'pending_bullmq_and_python_ai',
      items: items.map((f) => ({ ...f, id: String(f._id) })),
    });
  }),
);

router.post(
  '/generate',
  requirePermission(PERMISSIONS.FORECASTS_TRIGGER),
  validate(triggerForecastSchema),
  asyncHandler(async (req, res) => {
    const job = await ProcessingJob.create({
      organizationId: req.tenant.organizationId,
      jobType: 'demand_forecasting',
      stage: 'pending_worker_setup',
      bullmqQueue: 'forecasting',
      status: 'queued',
      idempotencyKey: `forecast-${req.tenant.organizationId}-${crypto.randomUUID().slice(0, 8)}`,
      correlationId: req.correlationId,
      safeMessage:
        'Forecast run recorded. XGBoost quantile regression executes once BullMQ workers and the Python AI service are connected.',
      requestedByUserId: req.user.id,
    });
    return res.status(202).json({
      phasePending: 'bullmq_and_python_ai',
      message:
        'Forecast request queued in MongoDB. Connect BullMQ + Python AI services to execute predictions.',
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
    return res.json({ phaseStatus: 'pending_bullmq_and_python_ai', items: models });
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
    return res.json({ phaseStatus: 'pending_bullmq_and_python_ai', items });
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
    return res.json({ phaseStatus: 'pending_bullmq_and_python_ai', items: models });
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
    return res.json({ phaseStatus: 'pending_bullmq_and_python_ai', items });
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
      phaseStatus: 'pending_bullmq_and_python_ai',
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
