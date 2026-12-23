const test = require('node:test');
const assert = require('node:assert/strict');
const { createSlidingWindowRateLimiter } = require('../src/middleware/rateLimit');
const { getRedisStatus, initRedis } = require('../src/config/redis');

// Minimal in-memory Redis double implementing atomic sorted-set EVAL semantics
function createMockRedis() {
  const zsets = new Map();
  return {
    isReady: true,
    async eval(_script, { keys, arguments: args }) {
      const key = keys[0];
      const now = Number(args[0]);
      const windowMs = Number(args[1]);
      const maxRequests = Number(args[2]);
      const member = args[3];
      const cutoff = now - windowMs;

      const entries = (zsets.get(key) || []).filter((e) => e.score > cutoff);
      if (entries.length >= maxRequests) {
        zsets.set(key, entries);
        const oldestScore = entries.length > 0 ? Math.min(...entries.map((e) => e.score)) : now;
        return [0, entries.length, oldestScore];
      }
      entries.push({ score: now, member });
      zsets.set(key, entries);
      return [1, entries.length, now];
    },
  };
}

test('Redis status reports in-memory fallback cleanly when REDIS_URL is empty', async () => {
  const client = await initRedis('');
  assert.equal(client, null);
  const status = getRedisStatus();
  assert.equal(status.connected, false);
  assert.equal(status.mode, 'in-memory');
});

test('Distributed Redis rate limiter shares 5 msg / 10s quota across 2 backend instances', async () => {
  const sharedRedis = createMockRedis();
  const instanceA = createSlidingWindowRateLimiter({
    maxRequests: 5,
    windowMs: 10000,
    getRedis: () => sharedRedis,
  });
  const instanceB = createSlidingWindowRateLimiter({
    maxRequests: 5,
    windowMs: 10000,
    getRedis: () => sharedRedis,
  });

  // 3 requests on Instance A + 2 requests on Instance B = 5 allowed
  for (let i = 0; i < 3; i += 1) {
    const r = await instanceA.checkAndRecordAsync('user-42');
    assert.equal(r.allowed, true);
    assert.equal(r.backend, 'redis');
  }
  for (let i = 0; i < 2; i += 1) {
    const r = await instanceB.checkAndRecordAsync('user-42');
    assert.equal(r.allowed, true);
    assert.equal(r.backend, 'redis');
  }

  // 6th request on Instance A must be blocked globally!
  const blocked = await instanceA.checkAndRecordAsync('user-42');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.backend, 'redis');
  assert.ok(blocked.retryAfterSeconds >= 1);
});

test('Rate limiter falls back safely to in-memory when Redis throws mid-request', async () => {
  const failingRedis = {
    eval: async () => {
      throw new Error('READONLY You can not write against a read only replica');
    },
  };
  const limiter = createSlidingWindowRateLimiter({
    maxRequests: 5,
    windowMs: 10000,
    getRedis: () => failingRedis,
  });

  for (let i = 0; i < 5; i += 1) {
    const r = await limiter.checkAndRecordAsync('user-fallback');
    assert.equal(r.allowed, true);
    assert.equal(r.backend, 'in-memory');
  }
  const blocked = await limiter.checkAndRecordAsync('user-fallback');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.backend, 'in-memory');
});
