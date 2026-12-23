import IORedis from 'ioredis';

/**
 * Strips credentials from a Redis URL so connection logs never leak passwords.
 * @param {string} redisUrl
 * @returns {string}
 */
export function sanitizeRedisUrlForLog(redisUrl) {
  try {
    const parsed = new URL(redisUrl);
    const protocol = parsed.protocol || 'redis:';
    const host = parsed.hostname || 'unknown';
    const port = parsed.port ? `:${parsed.port}` : '';
    return `${protocol}//${host}${port}`;
  } catch {
    return '[invalid-redis-url]';
  }
}

/**
 * Builds BullMQ-compatible IORedis options from a `redis://` or `rediss://` URL.
 * Supports hosted providers such as Redis Cloud and Upstash out of the box.
 * @param {string} redisUrl
 * @param {object} [overrides]
 */
export function parseRedisOptions(redisUrl, overrides = {}) {
  if (!redisUrl || typeof redisUrl !== 'string') {
    throw new Error('REDIS_URL must be a non-empty string');
  }

  let parsed;
  try {
    parsed = new URL(redisUrl);
  } catch {
    throw new Error('REDIS_URL is not a valid URL (expected redis:// or rediss://)');
  }

  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error(`Unsupported REDIS_URL protocol "${parsed.protocol}". Use redis:// or rediss://`);
  }

  const isTls = parsed.protocol === 'rediss:';
  // Parse optional Redis database index from URL path (e.g. `redis://host:6379/2`).
  const dbIndex = parsed.pathname && parsed.pathname.length > 1
    ? Number.parseInt(parsed.pathname.slice(1), 10)
    : undefined;

  return {
    host: parsed.hostname,
    port: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    ...(Number.isInteger(dbIndex) && dbIndex >= 0 ? { db: dbIndex } : {}),
    ...(isTls ? { tls: { servername: parsed.hostname } } : {}),
    // Required by BullMQ workers for blocking commands
    maxRetriesPerRequest: null,
    // Managed Redis (e.g. Upstash) recommends disabling READY check
    enableReadyCheck: false,
    // Linear reconnect backoff capped at 15 seconds.
    retryStrategy(times) {
      return Math.min(times * 500, 15000);
    },
    ...overrides,
  };
}

/**
 * Creates a configured IORedis connection with safe non-secret lifecycle logging.
 * Note: BullMQ Workers should receive their own dedicated connection (or duplicate)
 * because blocking pop commands monopolize a connection.
 */
export function createRedisConnection(redisUrl, { logger = null, name = 'bullmq', ...overrides } = {}) {
  const options = parseRedisOptions(redisUrl, { connectionName: `supplysense-${name}`, ...overrides });
  const safeTarget = sanitizeRedisUrlForLog(redisUrl);
  const client = new IORedis(options);

  if (logger) {
    client.on('connect', () => logger.info({ redis: safeTarget, name }, 'Redis connected'));
    client.on('ready', () => logger.info({ redis: safeTarget, name }, 'Redis ready'));
    client.on('error', (err) => {
      logger.warn({ redis: safeTarget, name, errCode: err?.code, message: err?.message }, 'Redis connection error');
    });
    client.on('close', () => logger.info({ redis: safeTarget, name }, 'Redis connection closed'));
  }

  return client;
}
