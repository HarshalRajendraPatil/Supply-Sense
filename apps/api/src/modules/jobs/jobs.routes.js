import express from 'express';
import { objectIdSchema, paginationQuerySchema, PERMISSIONS } from '@supplysense/contracts';
import { ProcessingJob } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { badRequest, notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse } from '../../utils/pagination.js';

const router = express.Router();
router.use(authenticate);

function serializePublicJob(job) {
  // Never expose raw Redis/BullMQ internals or stack traces per PRD Section 10.10.
  return {
    id: String(job._id),
    jobType: job.jobType,
    stage: job.stage,
    entityType: job.entityType,
    entityId: job.entityId ? String(job.entityId) : null,
    status: job.status,
    attemptCount: job.attemptCount,
    progress: job.progress,
    errorCode: job.errorCode,
    safeMessage: job.safeMessage,
    correlationId: job.correlationId,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
  };
}

router.get(
  '/',
  requirePermission(PERMISSIONS.JOBS_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit } = req.query;
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.status) filter.status = String(req.query.status);
    if (req.query.jobType) filter.jobType = String(req.query.jobType);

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
        items: items.map(serializePublicJob),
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
    return res.json({ job: serializePublicJob(job) });
  }),
);

router.post(
  '/:id/retry',
  requirePermission(PERMISSIONS.JOBS_RETRY),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid job ID');
    const job = await ProcessingJob.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    });
    if (!job) throw notFound('Job not found');
    if (job.status !== 'failed') {
      throw badRequest('Only failed jobs can be retried', 'JOB_NOT_RETRYABLE');
    }

    job.status = 'queued';
    job.errorCode = null;
    job.stage = 'pending_worker_setup';
    job.attemptCount += 1;
    job.safeMessage =
      'Re-queued in MongoDB. Execution resumes once BullMQ workers are connected.';
    await job.save();

    return res.json({ job: serializePublicJob(job) });
  }),
);

export default router;
