/**
 * Tenant-scoped Redis Pub/Sub event contract for real-time job progress updates.
 * Guarantees strict tenant isolation (one channel per organization) and strips
 * internal BullMQ/Redis fields before sending payloads to browser SSE streams.
 */
export const JOB_EVENTS_CHANNEL_PREFIX = 'ss:events:jobs:org:';

/** Builds the Redis Pub/Sub channel name scoped to a single organization. */
export function buildJobEventsChannel(organizationId) {
  return `${JOB_EVENTS_CHANNEL_PREFIX}${String(organizationId)}`;
}

/** Extracts the `organizationId` suffix from a valid job-events channel name, or `null`. */
export function extractOrgIdFromJobChannel(channel) {
  if (typeof channel !== 'string' || !channel.startsWith(JOB_EVENTS_CHANNEL_PREFIX)) {
    return null;
  }
  return channel.slice(JOB_EVENTS_CHANNEL_PREFIX.length) || null;
}

/** Projects a `ProcessingJob` document (Mongoose or plain object) into a safe public SSE payload. */
export function serializePublicJobEvent(job) {
  if (!job) return null;
  const plain = typeof job.toObject === 'function' ? job.toObject() : job;
  return {
    id: String(plain._id || plain.id),
    jobType: plain.jobType,
    stage: plain.stage,
    entityType: plain.entityType || '',
    entityId: plain.entityId ? String(plain.entityId) : null,
    status: plain.status,
    attemptCount: plain.attemptCount ?? 0,
    progress: plain.progress ?? 0,
    errorCode: plain.errorCode || null,
    safeMessage: plain.safeMessage || '',
    correlationId: plain.correlationId || '',
    createdAt: plain.createdAt || null,
    startedAt: plain.startedAt || null,
    completedAt: plain.completedAt || null,
  };
}

/**
 * Publishes a serialized job progress update to the tenant's Redis Pub/Sub channel.
 * Fails open (returns `false` and logs a warning) so transient Redis issues never break workers.
 */
export async function publishJobEvent({ redis, organizationId, job, logger = null }) {
  if (!redis || !organizationId || !job) return false;
  try {
    const channel = buildJobEventsChannel(organizationId);
    const payload = serializePublicJobEvent(job);
    if (!payload) return false;
    await redis.publish(channel, JSON.stringify(payload));
    return true;
  } catch (err) {
    logger?.warn({ organizationId: String(organizationId), message: err?.message }, 'Failed to publish job event');
    return false;
  }
}
