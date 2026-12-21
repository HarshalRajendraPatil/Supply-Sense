import rateLimit, { MemoryStore } from 'express-rate-limit';
import { env } from '../config/env.js';
import { getApiRedisClient } from '../services/cache.service.js';

const INCR_WITH_EXPIRE_LUA = `
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {hits, ttl}
`;

const SAFE_DECR_LUA = `
local current = redis.call('GET', KEYS[1])
if not current then return 0 end
local n = tonumber(current)
if n and n > 0 then
  return redis.call('DECR', KEYS[1])
end
return 0
`;

/**
 * Distributed Redis rate-limit store with graceful fallback to in-memory store
 * when REDIS_URL is unconfigured or Redis is temporarily unavailable.
 */
class HybridRedisRateLimitStore {
  constructor({ windowMs, prefix }) {
    this.windowMs = windowMs;
    this.prefix = prefix;
    this.fallback = new MemoryStore();
  }

  init(options) {
    this.windowMs = options.windowMs;
    if (typeof this.fallback.init === 'function') {
      this.fallback.init(options);
    }
  }

  _getReadyRedis() {
    if (env.isTest) return null;
    const client = getApiRedisClient();
    if (!client) return null;
    if ('status' in client && client.status !== 'ready') return null;
    return client;
  }

  _buildKey(key) {
    const scope = process.env.RATE_LIMIT_PREFIX || env.NODE_ENV;
    return `rl:${scope}:${this.prefix}:${key}`;
  }

  async increment(key) {
    const redis = this._getReadyRedis();
    if (!redis) return this.fallback.increment(key);
    try {
      const redisKey = this._buildKey(key);
      const res = await redis.eval(INCR_WITH_EXPIRE_LUA, 1, redisKey, this.windowMs);
      const totalHits = Number(res?.[0] ?? 1);
      const ttlMs = Math.max(0, Number(res?.[1] ?? this.windowMs));
      return {
        totalHits,
        resetTime: new Date(Date.now() + ttlMs),
      };
    } catch {
      return this.fallback.increment(key);
    }
  }

  async decrement(key) {
    const redis = this._getReadyRedis();
    if (!redis) return this.fallback.decrement(key);
    try {
      await redis.eval(SAFE_DECR_LUA, 1, this._buildKey(key));
    } catch {
      await this.fallback.decrement(key);
    }
  }

  async resetKey(key) {
    const redis = this._getReadyRedis();
    if (!redis) return this.fallback.resetKey(key);
    try {
      await redis.del(this._buildKey(key));
    } catch {
      await this.fallback.resetKey(key);
    }
  }
}

export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.isTest ? 10000 : 600,
  standardHeaders: true,
  legacyHeaders: false,
  store: new HybridRedisRateLimitStore({ windowMs: 15 * 60 * 1000, prefix: 'api' }),
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please slow down and try again shortly.',
    },
  },
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.isTest ? 1000 : 40,
  standardHeaders: true,
  legacyHeaders: false,
  store: new HybridRedisRateLimitStore({ windowMs: 15 * 60 * 1000, prefix: 'auth' }),
  message: {
    error: {
      code: 'AUTH_RATE_LIMITED',
      message: 'Too many authentication attempts. Please try again later.',
    },
  },
});

export const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.isTest ? 5000 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  store: new HybridRedisRateLimitStore({ windowMs: 15 * 60 * 1000, prefix: 'refresh' }),
  message: {
    error: {
      code: 'REFRESH_RATE_LIMITED',
      message: 'Too many session refresh requests. Please try again shortly.',
    },
  },
});
