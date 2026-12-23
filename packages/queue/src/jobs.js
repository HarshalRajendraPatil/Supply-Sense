import { Queue } from 'bullmq';
import {
  ALL_QUEUE_NAMES,
  DEFAULT_JOB_OPTIONS,
  OUTBOX_EVENT_TO_QUEUE,
  OUTBOX_EVENT_TYPES,
} from './constants.js';

// In-process cache of BullMQ `Queue` producer instances keyed by queue name.
const queueCache = new Map();

/**
 * Sanitizes an idempotency key into a valid BullMQ v5 custom jobId.
 * BullMQ rejects custom job IDs containing colons (`:`).
 * @param {string} rawKey
 * @returns {string}
 */
export function buildBullmqJobId(rawKey) {
  const normalized = String(rawKey || '')
    .trim()
    .replaceAll(':', '-')
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!normalized) {
    throw new Error('Cannot derive BullMQ jobId from empty idempotency key');
  }
  return normalized.slice(0, 180);
}

/**
 * Resolves an OutboxEvent document into its target BullMQ `{ queueName, jobName }`.
 * Throws a descriptive error for unknown event types or invalid retry queues.
 */
export function resolveOutboxTarget(event) {
  const eventType = event?.eventType;
  if (eventType === OUTBOX_EVENT_TYPES.JOB_RETRY_REQUESTED) {
    const targetQueue = event?.payload?.targetQueue;
    if (!targetQueue || !ALL_QUEUE_NAMES.includes(targetQueue)) {
      throw new Error(`Invalid retry targetQueue "${targetQueue}" for outbox event ${event?._id}`);
    }
    return {
      queueName: targetQueue,
      jobName: `retry-${event?.payload?.jobType || 'job'}`,
    };
  }

  const target = OUTBOX_EVENT_TO_QUEUE[eventType];
  if (!target) {
    throw new Error(`No BullMQ queue route registered for outbox eventType "${eventType}"`);
  }
  return target;
}

/**
 * Lazily returns a cached BullMQ Queue producer instance.
 */
export function getQueue(queueName, connection, defaultJobOptions = DEFAULT_JOB_OPTIONS) {
  if (!ALL_QUEUE_NAMES.includes(queueName)) {
    throw new Error(`Unknown BullMQ queue "${queueName}"`);
  }
  if (!queueCache.has(queueName)) {
    queueCache.set(queueName, new Queue(queueName, { connection, defaultJobOptions }));
  }
  return queueCache.get(queueName);
}

/**
 * Enqueues a job idempotently into BullMQ with standard backoff & retention policies.
 */
export async function enqueueQueueJob({
  queueName,
  jobName,
  data,
  idempotencyKey,
  connection,
  opts = {},
}) {
  const queue = getQueue(queueName, connection);
  const jobId = buildBullmqJobId(idempotencyKey);
  const job = await queue.add(jobName, data, {
    ...DEFAULT_JOB_OPTIONS,
    ...opts,
    jobId,
  });
  return { queueName, jobId: String(job.id), jobName };
}

/**
 * Closes all cached BullMQ Queue instances cleanly during shutdown.
 */
export async function closeAllQueues() {
  const closing = Array.from(queueCache.values()).map((q) => q.close());
  queueCache.clear();
  await Promise.allSettled(closing);
}
