import {
  buildDashboardCacheKey,
  createCacheClient,
  createRedisConnection,
  publishJobEvent,
} from '@supplysense/queue';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

let redisClient = null;
let cacheClient = null;

/**
 * Lazily creates a single non-blocking Redis client for API caching & Pub/Sub publishing.
 * Uses strict timeouts and disabled offline queue so Redis blips fail open immediately.
 */
export function getApiRedisClient() {
  if (!env.queueConfigured) return null;
  if (!redisClient) {
    redisClient = createRedisConnection(env.REDIS_URL, {
      logger,
      name: 'api-cache',
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      commandTimeout: 1500,
    });
  }
  return redisClient;
}

function getCacheClient() {
  if (!cacheClient) {
    cacheClient = createCacheClient({ redis: getApiRedisClient(), logger });
  }
  return cacheClient;
}

export async function getCachedDashboardSummary(organizationId, computeFn, { bypass = false } = {}) {
  const ttl = env.DASHBOARD_CACHE_TTL_SECONDS;
  const client = getApiRedisClient();
  // Fake test clients lack a `.status` string; real IORedis clients must be `ready` before reading/writing
  const clientReady = Boolean(client) && (!('status' in client) || client.status === 'ready');
  if (bypass || ttl <= 0 || !clientReady) {
    return { summary: await computeFn(), cacheStatus: 'BYPASS' };
  }
  const key = buildDashboardCacheKey(organizationId);
  const { value, cacheStatus } = await getCacheClient().getOrComputeJson(key, ttl, computeFn);
  return { summary: value, cacheStatus };
}

export async function invalidateDashboardCache(organizationId) {
  if (!organizationId || !env.queueConfigured) return;
  try {
    const key = buildDashboardCacheKey(organizationId);
    await getCacheClient().del(key);
  } catch (err) {
    logger.warn({ organizationId: String(organizationId), message: err?.message }, 'Dashboard cache invalidation failed');
  }
}

export async function publishJobUpdate(organizationId, job) {
  const redis = getApiRedisClient();
  if (!redis || !organizationId || !job) return false;
  return publishJobEvent({ redis, organizationId, job, logger });
}

export async function closeCacheConnections() {
  cacheClient = null;
  if (redisClient) {
    const client = redisClient;
    redisClient = null;
    await client.quit().catch(() => client.disconnect());
  }
}

export function resetCacheServiceForTests(customClient = null) {
  redisClient = customClient;
  cacheClient = customClient ? createCacheClient({ redis: customClient, logger }) : null;
}
