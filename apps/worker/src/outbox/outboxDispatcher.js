import { resolveOutboxTarget } from '@supplysense/queue';

function sanitizeErrorMessage(err) {
  const raw = err?.message || String(err || 'Unknown dispatch error');
  return raw.replace(/rediss?:\/\/[^\s]+/gi, '[redacted-redis-url]').slice(0, 480);
}

/**
 * Exponential retry backoff in milliseconds (2s, 4s, 8s, ... capped at 60s).
 */
export function computeBackoffMs(attemptCount) {
  const exp = Math.max(0, Number(attemptCount || 1) - 1);
  return Math.min(60_000, 2_000 * 2 ** exp);
}

/**
 * Dependency-injectable transactional outbox dispatcher.
 * Safely claims pending (or stale-locked) OutboxEvent documents atomically so multiple
 * worker replicas never double-publish, enqueues them idempotently into BullMQ, applies
 * exponential retry backoff, and dead-letters events after `maxAttempts` failures.
 */
export function createOutboxDispatcher({
  OutboxEvent,
  ProcessingJob,
  enqueueFn,
  onJobUpdate = null,
  logger,
  workerId = 'worker-default',
  pollIntervalMs = 2000,
  batchSize = 20,
  staleLockMs = 60_000,
  maxAttempts = 5,
  nowFn = () => new Date(),
}) {
  let timer = null;
  let running = false;
  let activeBatchPromise = null;

  async function claimNextEvent() {
    const now = nowFn();
    const staleBefore = new Date(now.getTime() - staleLockMs);

    return OutboxEvent.findOneAndUpdate(
      {
        $or: [
          {
            status: 'pending',
            nextAttemptAt: { $lte: now },
          },
          // Backwards compatibility for pre-existing events created before `status` existed
          {
            status: { $exists: false },
            publishedAt: null,
          },
          // Recover locks left behind if another worker crashed mid-dispatch
          {
            status: 'processing',
            lockedAt: { $lte: staleBefore },
          },
        ],
      },
      {
        $set: {
          status: 'processing',
          lockedAt: now,
          lockedBy: workerId,
        },
        $inc: { attemptCount: 1 },
      },
      { sort: { createdAt: 1 }, new: true },
    );
  }

  async function processClaimedEvent(event) {
    const payload = event.payload || {};
    const processingJobId = payload.processingJobId || null;
    const idempotencyKey =
      payload.idempotencyKey || `outbox-${String(event._id)}-${event.attemptCount}`;

    try {
      const target = resolveOutboxTarget(event);
      const enqueued = await enqueueFn({
        queueName: target.queueName,
        jobName: target.jobName,
        data: {
          ...payload,
          organizationId: String(event.organizationId),
          outboxEventId: String(event._id),
          eventType: event.eventType,
          aggregateType: event.aggregateType,
          aggregateId: event.aggregateId ? String(event.aggregateId) : null,
        },
        idempotencyKey,
      });

      const publishedAt = nowFn();
      await OutboxEvent.updateOne(
        { _id: event._id, lockedBy: workerId },
        {
          $set: {
            status: 'published',
            publishedAt,
            lockedAt: null,
            lockedBy: null,
            lastError: null,
          },
        },
      );

      if (processingJobId && ProcessingJob) {
        await ProcessingJob.updateOne(
          { _id: processingJobId, organizationId: event.organizationId, status: { $nin: ['completed', 'cancelled'] } },
          {
            $set: {
              bullmqQueue: enqueued.queueName,
              bullmqJobId: enqueued.jobId,
            },
          },
        );
      }

      logger?.info(
        {
          outboxEventId: String(event._id),
          eventType: event.eventType,
          queueName: enqueued.queueName,
          jobId: enqueued.jobId,
        },
        'Outbox event dispatched to BullMQ',
      );
      return { status: 'published', eventId: String(event._id), ...enqueued };
    } catch (err) {
      const safeError = sanitizeErrorMessage(err);
      const limit = Number(event.maxAttempts || maxAttempts);
      const isDeadLetter = Number(event.attemptCount || 1) >= limit;

      if (isDeadLetter) {
        await OutboxEvent.updateOne(
          { _id: event._id, lockedBy: workerId },
          {
            $set: {
              status: 'dead_letter',
              lastError: safeError,
              lockedAt: null,
              lockedBy: null,
            },
          },
        );
        if (processingJobId && ProcessingJob) {
          await ProcessingJob.updateOne(
            { _id: processingJobId, organizationId: event.organizationId, status: { $nin: ['completed', 'cancelled'] } },
            {
              $set: {
                status: 'failed',
                stage: 'outbox_dead_letter',
                errorCode: 'OUTBOX_DISPATCH_EXHAUSTED',
                safeMessage:
                  'Background job could not be dispatched after multiple retries. Check worker health and retry.',
                completedAt: nowFn(),
              },
            },
          );
          if (onJobUpdate && typeof ProcessingJob.findOne === 'function') {
            const failedDoc = await ProcessingJob.findOne({
              _id: processingJobId,
              organizationId: event.organizationId,
            });
            if (failedDoc && failedDoc.status === 'failed') {
              await onJobUpdate(event.organizationId, failedDoc).catch(() => {});
            }
          }
        }
        logger?.error(
          { outboxEventId: String(event._id), eventType: event.eventType, attempts: event.attemptCount, safeError },
          'Outbox event moved to dead_letter',
        );
        return { status: 'dead_letter', eventId: String(event._id), error: safeError };
      }

      const nextAttemptAt = new Date(nowFn().getTime() + computeBackoffMs(event.attemptCount));
      await OutboxEvent.updateOne(
        { _id: event._id, lockedBy: workerId },
        {
          $set: {
            status: 'pending',
            nextAttemptAt,
            lastError: safeError,
            lockedAt: null,
            lockedBy: null,
          },
        },
      );
      logger?.warn(
        { outboxEventId: String(event._id), eventType: event.eventType, attempts: event.attemptCount, nextAttemptAt, safeError },
        'Outbox dispatch failed; scheduled retry',
      );
      return { status: 'retry', eventId: String(event._id), error: safeError };
    }
  }

  async function dispatchBatch() {
    const results = [];
    for (let i = 0; i < batchSize; i += 1) {
      const event = await claimNextEvent();
      if (!event) break;
      results.push(await processClaimedEvent(event));
    }
    return results;
  }

  function scheduleNext() {
    if (!running) return;
    timer = setTimeout(async () => {
      if (!running) return;
      try {
        activeBatchPromise = dispatchBatch();
        await activeBatchPromise;
      } catch (err) {
        logger?.error({ err: sanitizeErrorMessage(err) }, 'Outbox dispatcher tick error');
      } finally {
        activeBatchPromise = null;
        scheduleNext();
      }
    }, pollIntervalMs);
    timer.unref?.();
  }

  return {
    claimNextEvent,
    processClaimedEvent,
    dispatchBatch,
    start() {
      if (running) return;
      running = true;
      logger?.info({ workerId, pollIntervalMs, batchSize }, 'Outbox dispatcher started');
      // Run an immediate sweep on boot before entering steady polling interval
      activeBatchPromise = dispatchBatch()
        .catch((err) => logger?.error({ err: sanitizeErrorMessage(err) }, 'Initial outbox sweep error'))
        .finally(() => {
          activeBatchPromise = null;
          scheduleNext();
        });
    },
    async stop() {
      running = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (activeBatchPromise) {
        await activeBatchPromise.catch(() => {});
      }
      logger?.info({ workerId }, 'Outbox dispatcher stopped');
    },
  };
}
