import express from 'express';
import {
  listJobsQuerySchema,
  objectIdSchema,
  PERMISSIONS,
} from '@supplysense/contracts';
import { serializePublicJobEvent } from '@supplysense/queue';
import { withTransaction } from '../../database/connection.js';
import { ProcessingJob } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { emitJobEvent, subscribeToOrgJobs } from '../../services/jobStream.service.js';
import { enqueueRetryOutbox, isQueueConfigured } from '../../services/queue.service.js';
import { badRequest, notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse } from '../../utils/pagination.js';

const router = express.Router();
router.use(authenticate);

// SSE stream must be declared BEFORE `/:id` so Express does not treat "stream" as an ObjectId
router.get(
  '/stream',
  requirePermission(PERMISSIONS.JOBS_READ),
  asyncHandler(async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (eventName, data) => {
      if (res.writableEnded) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeEvent('ready', {
      mode: isQueueConfigured() ? 'redis_pubsub' : 'local_events',
      timestamp: new Date().toISOString(),
    });

    const unsubscribe = await subscribeToOrgJobs(req.tenant.organizationId, (jobPayload) => {
      writeEvent('job', jobPayload);
    });

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(': heartbeat\n\n');
    }, 25_000);
    heartbeat.unref?.();

    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe().catch(() => {});
    };

    req.on('close', cleanup);
    res.on('close', cleanup);
  }),
);

router.get(
  '/',
  requirePermission(PERMISSIONS.JOBS_READ),
  validate(listJobsQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, status, jobType } = req.query;
    const filter = { organizationId: req.tenant.organizationId };
    if (status) filter.status = status;
    if (jobType) filter.jobType = jobType;

    const [items, total] = await Promise.all([
      ProcessingJob.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      ProcessingJob.countDocuments(filter),
    ]);

    return res.json(
      buildPaginatedResponse({
        items: items.map(serializePublicJobEvent),
        total,
        page,
        limit,
      }),
    );
  }),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.JOBS_READ),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid job ID');
    const job = await ProcessingJob.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    }).lean();
    if (!job) throw notFound('Job not found');
    return res.json({ job: serializePublicJobEvent(job) });
  }),
);

router.post(
  '/:id/retry',
  requirePermission(PERMISSIONS.JOBS_RETRY),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid job ID');
    const updatedJob = await withTransaction(async (session) => {
      const job = await ProcessingJob.findOne({
        _id: req.params.id,
        organizationId: req.tenant.organizationId,
      }).session(session);
      if (!job) throw notFound('Job not found');
      if (job.status !== 'failed') {
        throw badRequest('Only failed jobs can be retried', 'JOB_NOT_RETRYABLE');
      }

      job.status = 'queued';
      job.errorCode = null;
      job.progress = 0;
      job.stage = isQueueConfigured() ? 'outbox_pending' : 'pending_worker_setup';
      job.attemptCount += 1;
      job.completedAt = null;
      job.safeMessage = isQueueConfigured()
        ? 'Re-queued via outbox for BullMQ worker execution.'
        : 'Re-queued in MongoDB outbox. Execution resumes once Redis/BullMQ workers are connected.';
      await job.save({ session });

      await enqueueRetryOutbox({
        job,
        correlationId: req.correlationId,
        requestedByUserId: req.user.id,
        session,
      });

      return job;
    });

    emitJobEvent(req.tenant.organizationId, updatedJob).catch(() => {});
    return res.json({ job: serializePublicJobEvent(updatedJob) });
  }),
);

router.post(
  '/:id/cancel',
  requirePermission(PERMISSIONS.JOBS_CANCEL),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid job ID');
    const updatedJob = await withTransaction(async (session) => {
      const job = await ProcessingJob.findOne({
        _id: req.params.id,
        organizationId: req.tenant.organizationId,
      }).session(session);
      if (!job) throw notFound('Job not found');
      if (!['queued', 'awaiting_review'].includes(job.status)) {
        throw badRequest(
          `Only queued or awaiting-review jobs can be cancelled (current status: ${job.status})`,
          'JOB_NOT_CANCELLABLE',
        );
      }

      job.status = 'cancelled';
      job.stage = 'cancelled_by_user';
      job.completedAt = new Date();
      job.safeMessage = 'Cancelled manually before completion.';
      await job.save({ session });

      return job;
    });

    emitJobEvent(req.tenant.organizationId, updatedJob).catch(() => {});
    return res.json({ job: serializePublicJobEvent(updatedJob) });
  }),
);

export default router;
