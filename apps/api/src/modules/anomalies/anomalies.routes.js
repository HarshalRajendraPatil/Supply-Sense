import crypto from 'node:crypto';
import express from 'express';
import {
  objectIdSchema,
  PERMISSIONS,
  reviewAnomalySchema,
} from '@supplysense/contracts';
import { OUTBOX_EVENT_TYPES, QUEUES } from '@supplysense/queue';
import { PriceAnomaly } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { enqueueJobWithOutbox, isQueueConfigured } from '../../services/queue.service.js';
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
      phaseStatus: isQueueConfigured() ? 'pending_python_ai' : 'pending_bullmq_and_python_ai',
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
    const { job } = await enqueueJobWithOutbox({
      organizationId: req.tenant.organizationId,
      jobType: 'price_anomaly_scan',
      bullmqQueue: QUEUES.PRICE_ANOMALY_DETECTION,
      eventType: OUTBOX_EVENT_TYPES.ANOMALY_SCAN_REQUESTED,
      aggregateType: 'price_anomaly_scan',
      idempotencyKey: `anomaly-${req.tenant.organizationId}-${crypto.randomUUID().slice(0, 8)}`,
      correlationId: req.correlationId,
      requestedByUserId: req.user.id,
      safeMessage: isQueueConfigured()
        ? 'Queued via transactional outbox for BullMQ worker. IsolationForest scoring unlocks in Phase C Python AI.'
        : 'Anomaly scan recorded in outbox. IsolationForest scoring runs once Redis/BullMQ + Python AI services are connected.',
    });
    return res.status(202).json({
      phasePending: isQueueConfigured() ? 'python_ai' : 'bullmq_and_python_ai',
      dispatchMode: isQueueConfigured() ? 'outbox_bullmq' : 'outbox_pending_redis',
      message: isQueueConfigured()
        ? 'Scan request queued via outbox for BullMQ worker.'
        : 'Scan request queued in MongoDB outbox. Connect Redis + BullMQ worker and Python AI services to execute.',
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
    return res.json({
      anomaly: {
        ...anomaly,
        id: String(anomaly._id),
        product: anomaly.productId ? { ...anomaly.productId, id: String(anomaly.productId._id) } : null,
        supplier: anomaly.supplierId ? { ...anomaly.supplierId, id: String(anomaly.supplierId._id) } : null,
      },
    });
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

    const beforeState = {
      reviewStatus: anomaly.reviewStatus,
      reviewNotes: anomaly.reviewNotes || '',
      dismissReason: anomaly.dismissReason || '',
    };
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
      beforeState,
      afterState: {
        reviewStatus: anomaly.reviewStatus,
        reviewNotes: anomaly.reviewNotes || '',
        dismissReason: anomaly.dismissReason || '',
      },
      correlationId: req.correlationId,
    });

    return res.json({ anomaly: { ...anomaly.toObject(), id: String(anomaly._id) } });
  }),
);

export default router;
