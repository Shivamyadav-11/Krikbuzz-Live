const crypto = require('crypto');
const { getRedisClient } = require('../config/redis');

/**
 * Atomic Redis Lua script for sliding-window rate limiting using a sorted set.
 * KEYS[1] = rate limit key
 * ARGV[1] = now (ms)
 * ARGV[2] = windowMs
 * ARGV[3] = maxRequests
 * ARGV[4] = unique member id
 * Returns: { allowed (0|1), count, oldestScore }
 */
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local maxRequests = tonumber(ARGV[3])
local member = ARGV[4]
local cutoff = now - windowMs

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
local count = redis.call('ZCARD', key)

if count >= maxRequests then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldestScore = now
  if oldest[2] then
    oldestScore = tonumber(oldest[2])
  end
  redis.call('PEXPIRE', key, windowMs)
  return {0, count, oldestScore}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, windowMs)
return {1, count + 1, now}
`;

/**
 * Distributed Redis-backed sliding-window rate limiter with safe in-memory fallback.
 * Preserves exact 5 messages per 10 seconds rule per user.
 */
function createSlidingWindowRateLimiter({
  maxRequests = 5,
  windowMs = 10000,
  prefix = 'krikbuzz:rl:chat',
  resourceLabel = 'messages',
  getRedis = getRedisClient,
} = {}) {
  const buckets = new Map(); // Local fallback: key -> number[] (timestamps)

  function checkAndRecordInMemory(key) {
    const now = Date.now();
    const cutoff = now - windowMs;
    const prev = buckets.get(key) || [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= maxRequests) {
      const retryAfterMs = Math.max(200, active[0] + windowMs - now);
      buckets.set(key, active);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        backend: 'in-memory',
      };
    }

    active.push(now);
    buckets.set(key, active);
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - active.length),
      retryAfterSeconds: 0,
      backend: 'in-memory',
    };
  }

  async function checkAndRecordAsync(key) {
    const redis = typeof getRedis === 'function' ? getRedis() : null;
    if (redis && typeof redis.eval === 'function') {
      try {
        const now = Date.now();
        const redisKey = `${prefix}:${key}`;
        const member = `${now}:${crypto.randomBytes(4).toString('hex')}`;
        const res = await redis.eval(SLIDING_WINDOW_LUA, {
          keys: [redisKey],
          arguments: [String(now), String(windowMs), String(maxRequests), member],
        });

        const allowed = Number(res[0]) === 1;
        const count = Number(res[1]) || 0;
        const oldestScore = Number(res[2]) || now;

        if (!allowed) {
          const retryAfterMs = Math.max(200, oldestScore + windowMs - now);
          return {
            allowed: false,
            remaining: 0,
            retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
            backend: 'redis',
          };
        }

        return {
          allowed: true,
          remaining: Math.max(0, maxRequests - count),
          retryAfterSeconds: 0,
          backend: 'redis',
        };
      } catch (err) {
        console.warn(`[RateLimit] Redis error (${err.message}); falling back to in-memory limiter`);
      }
    }

    return checkAndRecordInMemory(key);
  }

  function reset() {
    buckets.clear();
  }

  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of buckets.entries()) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        buckets.delete(key);
      } else {
        buckets.set(key, active);
      }
    }
  }, Math.max(windowMs * 2, 30000));
  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }

  async function middleware(req, res, next) {
    try {
      const key = req.user?._id?.toString() || req.user?.id || req.ip || 'anonymous';
      const result = await checkAndRecordAsync(key);
      res.setHeader('X-RateLimit-Limit', String(maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));
      res.setHeader('X-RateLimit-Store', result.backend);
      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
        return res.status(429).json({
          error: `Rate limit exceeded: maximum ${maxRequests} ${resourceLabel} per ${Math.round(windowMs / 1000)} seconds`,
          retryAfterSeconds: result.retryAfterSeconds,
        });
      }
      return next();
    } catch (err) {
      return next(err);
    }
  }

  return {
    checkAndRecord: checkAndRecordInMemory,
    checkAndRecordAsync,
    reset,
    middleware,
    SLIDING_WINDOW_LUA,
  };
}

const authRateLimiter = createSlidingWindowRateLimiter({
  maxRequests: 10,
  windowMs: 60000,
  prefix: 'krikbuzz:rl:auth',
  resourceLabel: 'auth attempts',
});

const chatRateLimiter = createSlidingWindowRateLimiter({
  maxRequests: 5,
  windowMs: 10000,
  prefix: 'krikbuzz:rl:chat',
  resourceLabel: 'messages',
});

const askRateLimiter = createSlidingWindowRateLimiter({
  maxRequests: 10,
  windowMs: 60000,
  prefix: 'krikbuzz:rl:ask',
  resourceLabel: 'questions',
});

module.exports = {
  createSlidingWindowRateLimiter,
  authRateLimiter,
  chatRateLimiter,
  askRateLimiter,
  SLIDING_WINDOW_LUA,
};
