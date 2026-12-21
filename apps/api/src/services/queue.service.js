import { ALL_QUEUE_NAMES, OUTBOX_EVENT_TYPES } from '@supplysense/queue';
import { env } from '../config/env.js';
import { withTransaction } from '../database/connection.js';
import { OutboxEvent, ProcessingJob } from '../database/models/index.js';
import { emitJobEvent } from './jobStream.service.js';

export function isQueueConfigured() {
  return env.queueConfigured;
}

/**
 * Atomically records a ProcessingJob and matching OutboxEvent inside MongoDB.
 * Guarantees zero dual-write drift: `apps/worker`'s outbox dispatcher claims the
 * event and pushes it idempotently to Redis/BullMQ.
 */
export async function enqueueJobWithOutbox({
  organizationId,
  jobType,
  bullmqQueue,
  eventType,
  aggregateType,
  aggregateId = null,
  entityType = '',
  entityId = null,
  idempotencyKey,
  correlationId = '',
  requestedByUserId = null,
  safeMessage = '',
  stage,
  payload = {},
  session = null,
}) {
  if (!ALL_QUEUE_NAMES.includes(bullmqQueue)) {
    throw new Error(`Invalid bullmqQueue "${bullmqQueue}"`);
  }

  const resolvedStage = stage || (isQueueConfigured() ? 'outbox_pending' : 'pending_worker_setup');
  const write = async (activeSession) => {
    const [job] = await ProcessingJob.create(
      [
        {
          organizationId,
          jobType,
          stage: resolvedStage,
          entityType,
          entityId,
          bullmqQueue,
          status: 'queued',
          idempotencyKey,
          correlationId,
          safeMessage,
          requestedByUserId,
        },
      ],
      { session: activeSession },
    );

    const [outboxEvent] = await OutboxEvent.create(
      [
        {
          organizationId,
          eventType,
          aggregateType: aggregateType || entityType || jobType,
          aggregateId: aggregateId || entityId || job._id,
          status: 'pending',
          maxAttempts: env.OUTBOX_MAX_ATTEMPTS,
          payload: {
            ...payload,
            processingJobId: String(job._id),
            idempotencyKey,
            correlationId,
            requestedByUserId: requestedByUserId ? String(requestedByUserId) : null,
          },
        },
      ],
      { session: activeSession },
    );

    return { job, outboxEvent };
  };

  if (session) return write(session);
  const result = await withTransaction(write);
  emitJobEvent(organizationId, result.job).catch(() => {});
  return result;
}

/**
 * Emits a dynamic `job.retry.requested` OutboxEvent so the worker re-enqueues
 * the failed ProcessingJob onto its original BullMQ queue.
 */
export async function enqueueRetryOutbox({
  job,
  correlationId = '',
  requestedByUserId = null,
  session,
}) {
  if (!job.bullmqQueue || !ALL_QUEUE_NAMES.includes(job.bullmqQueue)) {
    throw new Error(`Job ${job._id} does not have a valid bullmqQueue to retry`);
  }

  const retryKey = `${job.idempotencyKey}-retry-${job.attemptCount}-${Date.now().toString(36)}`;
  const originalEvent = await OutboxEvent.findOne({
    organizationId: job.organizationId,
    eventType: { $ne: OUTBOX_EVENT_TYPES.JOB_RETRY_REQUESTED },
    'payload.processingJobId': String(job._id),
  })
    .sort({ createdAt: -1 })
    .session(session)
    .lean();

  const preservedPayload = originalEvent?.payload && typeof originalEvent.payload === 'object'
    ? { ...originalEvent.payload }
    : {};

  const [outboxEvent] = await OutboxEvent.create(
    [
      {
        organizationId: job.organizationId,
        eventType: OUTBOX_EVENT_TYPES.JOB_RETRY_REQUESTED,
        aggregateType: 'processing_job',
        aggregateId: job._id,
        status: 'pending',
        maxAttempts: env.OUTBOX_MAX_ATTEMPTS,
        payload: {
          ...preservedPayload,
          processingJobId: String(job._id),
          targetQueue: job.bullmqQueue,
          jobType: job.jobType,
          entityType: job.entityType,
          entityId: job.entityId ? String(job.entityId) : null,
          documentId: job.entityType === 'document' && job.entityId ? String(job.entityId) : preservedPayload.documentId || null,
          idempotencyKey: retryKey,
          correlationId,
          requestedByUserId: requestedByUserId ? String(requestedByUserId) : null,
        },
      },
    ],
    { session },
  );

  return outboxEvent;
}
