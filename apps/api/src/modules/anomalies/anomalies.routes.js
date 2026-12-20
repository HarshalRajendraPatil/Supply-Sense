import crypto from 'node:crypto';
import express from 'express';
import {
  objectIdSchema,
  PERMISSIONS,
  reviewAnomalySchema,
} from '@supplysense/contracts';
import { PriceAnomaly, ProcessingJob } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { badRequest, notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';

const router = express.Router();
router.use(authenticate);

router.get(
  '/',
  requirePermission(PERMISSIONS.ANOMALIES_READ),
  asyncHandler(async (req, res) => {
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.reviewStatus) filter.reviewStatus = String(req.query.reviewStatus);
    const items = await PriceAnomaly.find(filter)
      .populate('productId', 'sku canonicalName')
      .populate('supplierId', 'name code')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return res.json({
      phaseStatus: 'pending_bullmq_and_python_ai',
      items: items.map((a) => ({
        ...a,
        id: String(a._id),
        product: a.productId ? { ...a.productId, id: String(a.productId._id) } : null,
        supplier: a.supplierId ? { ...a.supplierId, id: String(a.supplierId._id) } : null,
      })),
    });
  }),
);

router.post(
  '/scan',
  requirePermission(PERMISSIONS.ANOMALIES_REVIEW),
  asyncHandler(async (req, res) => {
    const job = await ProcessingJob.create({
      organizationId: req.tenant.organizationId,
      jobType: 'price_anomaly_scan',
      stage: 'pending_worker_setup',
      bullmqQueue: 'price-anomaly-detection',
      status: 'queued',
      idempotencyKey: `anomaly-${req.tenant.organizationId}-${crypto.randomUUID().slice(0, 8)}`,
      correlationId: req.correlationId,
      safeMessage:
        'Anomaly scan recorded. IsolationForest scoring runs once BullMQ + Python AI services are connected.',
      requestedByUserId: req.user.id,
    });
    return res.status(202).json({
      phasePending: 'bullmq_and_python_ai',
      message: 'Scan request queued in MongoDB. Connect BullMQ + Python AI services to execute.',
      job: { ...job.toObject(), id: String(job._id) },
    });
  }),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.ANOMALIES_READ),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid anomaly ID');
    const anomaly = await PriceAnomaly.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    })
      .populate('productId', 'sku canonicalName')
      .populate('supplierId', 'name code')
      .lean();
    if (!anomaly) throw notFound('Price anomaly not found');
    return res.json({ anomaly: { ...anomaly, id: String(anomaly._id) } });
  }),
);

router.patch(
  '/:id/review',
  requirePermission(PERMISSIONS.ANOMALIES_REVIEW),
  validate(reviewAnomalySchema),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid anomaly ID');
    const anomaly = await PriceAnomaly.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    });
    if (!anomaly) throw notFound('Price anomaly not found');

    const beforeStatus = anomaly.reviewStatus;
    anomaly.reviewStatus = req.body.reviewStatus;
    anomaly.reviewNotes = req.body.notes;
    anomaly.dismissReason = req.body.dismissReason || '';
    anomaly.reviewedByUserId = req.user.id;
    anomaly.reviewedAt = new Date();
    await anomaly.save();

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'price_anomaly',
      entityId: String(anomaly._id),
      action: `anomaly_${req.body.reviewStatus}`,
      beforeState: { reviewStatus: beforeStatus },
      afterState: { reviewStatus: anomaly.reviewStatus },
      correlationId: req.correlationId,
    });

    return res.json({ anomaly: { ...anomaly.toObject(), id: String(anomaly._id) } });
  }),
);

export default router;
