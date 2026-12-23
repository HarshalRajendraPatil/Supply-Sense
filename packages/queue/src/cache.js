/**
 * Short-lived tenant-scoped Redis caching helpers.
 * Designed to fail open: if Redis is temporarily unavailable, callers
 * transparently fall back to MongoDB instead of returning 5xx errors.
 */
/** Default Redis TTL values (in seconds) for cached read endpoints. */
export const CACHE_TTL_SECONDS = Object.freeze({
  DASHBOARD_SUMMARY: 45,
});

/** Builds the tenant-scoped Redis cache key for an organization's dashboard summary. */
export function buildDashboardCacheKey(organizationId) {
  return `ss:cache:org:${String(organizationId)}:dashboard:summary`;
}

/**
 * Wraps an IORedis client with fail-open JSON helpers (`getJson`, `setJson`, `del`, `getOrComputeJson`).
 * When `redis` is absent or errors, operations log a warning and fall back cleanly instead of throwing.
 */
export function createCacheClient({ redis, logger = null }) {
  /** Reads and parses a cached JSON value; returns `null` on miss or error. */
  async function getJson(key) {
    if (!redis) return null;
    try {
      const raw = await redis.get(key);
      if (raw === null || raw === undefined) return null;
      return JSON.parse(raw);
    } catch (err) {
      logger?.warn({ key, message: err?.message }, 'Redis cache read failed; failing open');
      return null;
    }
  }

  /** Stores a JSON-serialized value with an `EX` TTL in seconds. */
  async function setJson(key, value, ttlSeconds) {
    if (!redis || !ttlSeconds || ttlSeconds <= 0) return false;
    try {
      await redis.set(key, JSON.stringify(value), 'EX', Math.floor(ttlSeconds));
      return true;
    } catch (err) {
      logger?.warn({ key, message: err?.message }, 'Redis cache write failed; failing open');
      return false;
    }
  }

  /** Deletes one or more cache keys (ignoring falsy entries). */
  async function del(...keys) {
    const valid = keys.filter(Boolean);
    if (!redis || valid.length === 0) return 0;
    try {
      return await redis.del(...valid);
    } catch (err) {
      logger?.warn({ keys: valid, message: err?.message }, 'Redis cache delete failed');
      return 0;
    }
  }

  /**
   * Cache-aside helper returning `{ value, cacheStatus }` where `cacheStatus` is
   * `'HIT'`, `'MISS'`, or `'BYPASS'` (when Redis or TTL is disabled).
   */
  async function getOrComputeJson(key, ttlSeconds, computeFn) {
    if (!redis || !ttlSeconds || ttlSeconds <= 0) {
      return { value: await computeFn(), cacheStatus: 'BYPASS' };
    }
    const cached = await getJson(key);
    if (cached !== null) {
      return { value: cached, cacheStatus: 'HIT' };
    }
    const value = await computeFn();
    await setJson(key, value, ttlSeconds);
    return { value, cacheStatus: 'MISS' };
  }

  return { getJson, setJson, del, getOrComputeJson };
}
