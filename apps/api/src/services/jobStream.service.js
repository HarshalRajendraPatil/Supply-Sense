import {
  buildJobEventsChannel,
  createRedisConnection,
  extractOrgIdFromJobChannel,
  serializePublicJobEvent,
} from '@supplysense/queue';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { publishJobUpdate } from './cache.service.js';

/**
 * Shared Redis Pub/Sub subscriber powering Server-Sent Events (`/api/v1/jobs/stream`).
 * Uses ONE single Redis subscriber connection per API process regardless of how many
 * browser tabs are open, subscribing to tenant channels on demand.
 */
const listenersByOrg = new Map();
let subscriberClient = null;

function fanOutToOrg(orgId, jobPayload) {
  const listeners = listenersByOrg.get(String(orgId));
  if (!listeners || listeners.size === 0) return;
  for (const listener of listeners) {
    try {
      listener(jobPayload);
    } catch {}
  }
}

function getSubscriberClient() {
  if (!env.queueConfigured) return null;
  if (!subscriberClient) {
    subscriberClient = createRedisConnection(env.REDIS_URL, {
      logger,
      name: 'api-job-events-sub',
    });
    subscriberClient.on('message', (channel, rawMessage) => {
      const orgId = extractOrgIdFromJobChannel(channel);
      if (!orgId) return;
      try {
        const parsed = JSON.parse(rawMessage);
        fanOutToOrg(orgId, parsed);
      } catch (err) {
        logger.warn({ channel, message: err?.message }, 'Malformed job event message ignored');
      }
    });
  }
  return subscriberClient;
}

/**
 * Subscribes a listener to tenant-scoped job updates.
 * Returns an async `unsubscribe()` cleanup function.
 */
export async function subscribeToOrgJobs(organizationId, listener) {
  const orgKey = String(organizationId);
  let set = listenersByOrg.get(orgKey);
  const isFirst = !set;
  if (!set) {
    set = new Set();
    listenersByOrg.set(orgKey, set);
  }
  set.add(listener);

  if (isFirst) {
    const sub = getSubscriberClient();
    if (sub) {
      const channel = buildJobEventsChannel(orgKey);
      try {
        await sub.subscribe(channel);
      } catch (err) {
        logger.warn({ channel, message: err?.message }, 'Failed to subscribe to job events channel');
        if (set.size <= 1) listenersByOrg.delete(orgKey);
      }
    }
  }

  return async function unsubscribe() {
    const current = listenersByOrg.get(orgKey);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      listenersByOrg.delete(orgKey);
      if (subscriberClient) {
        const channel = buildJobEventsChannel(orgKey);
        await subscriberClient.unsubscribe(channel).catch(() => {});
      }
    }
  };
}

/**
 * Broadcasts a job update from the API process (e.g., on create/retry).
 * Uses Redis Pub/Sub when configured (so other API replicas also receive it),
 * and falls back to in-process fan-out when Redis is not configured.
 */
export async function emitJobEvent(organizationId, job) {
  const payload = serializePublicJobEvent(job);
  if (!organizationId || !payload) return;

  if (env.queueConfigured) {
    const published = await publishJobUpdate(organizationId, payload);
    if (published) return;
  }
  fanOutToOrg(organizationId, payload);
}

export async function closeJobStreamConnections() {
  listenersByOrg.clear();
  if (subscriberClient) {
    const client = subscriberClient;
    subscriberClient = null;
    await client.quit().catch(() => client.disconnect());
  }
}
