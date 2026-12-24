const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');
const { createWSHub } = require('../src/sockets/wsServer');
const { createSlidingWindowRateLimiter } = require('../src/middleware/rateLimit');
const { getRedisStatus, initRedis, closeRedis } = require('../src/config/redis');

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

test('Unreachable REDIS_URL redacts credentials, falls back safely, and shuts down cleanly', async () => {
  const client = await initRedis('redis://user:supersecret@127.0.0.1:6399');
  assert.equal(client, null);
  const status = getRedisStatus();
  assert.equal(status.connected, false);
  assert.equal(status.mode, 'in-memory');
  if (status.lastError) {
    assert.equal(status.lastError.includes('supersecret'), false);
  }
  await closeRedis();
});

test('Direct Redis pub/sub broadcasts ball & win_probability across 2 wsServer instances', async () => {
  const bus = new EventEmitter();
  bus.setMaxListeners(50);

  function createBusClient() {
    const client = new EventEmitter();
    const subs = new Map();
    client.isReady = true;
    client.isOpen = true;
    client.publish = async (channel, message) => {
      bus.emit(channel, message, channel);
      return 1;
    };
    client.subscribe = async (channel, listener) => {
      const handler = (msg, ch) => listener(msg, ch);
      subs.set(channel, handler);
      bus.on(channel, handler);
    };
    client.unsubscribe = async (channel) => {
      const h = subs.get(channel);
      if (h) bus.off(channel, h);
      subs.delete(channel);
    };
    client.duplicate = () => createBusClient();
    return client;
  }

  const pub1 = createBusClient();
  const sub1 = pub1.duplicate();
  const pub2 = createBusClient();
  const sub2 = pub2.duplicate();

  const s1 = http.createServer();
  const s2 = http.createServer();
  const hub1 = createWSHub({ instanceId: 'inst-1' });
  const hub2 = createWSHub({ instanceId: 'inst-2' });

  await hub1.init(s1, { redisPub: pub1, redisSub: sub1 });
  await hub2.init(s2, { redisPub: pub2, redisSub: sub2 });

  await Promise.all([
    new Promise((r) => s1.listen(0, r)),
    new Promise((r) => s2.listen(0, r)),
  ]);
  const p2 = s2.address().port;

  const clientOn2 = new WebSocket(`ws://127.0.0.1:${p2}/ws?matchId=demo`);
  await new Promise((resolve, reject) => {
    clientOn2.on('open', resolve);
    clientOn2.on('error', reject);
  });

  const received = {};
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Cross-instance broadcast timed out')), 3000);
    clientOn2.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'ball') received.ball = msg;
      if (msg.type === 'win_probability') received.wp = msg;
      if (received.ball && received.wp) {
        clearTimeout(timer);
        resolve();
      }
    });
  });

  // Emit ONLY from Instance 1 — plain ws client connected ONLY to Instance 2 must receive both!
  hub1.broadcastBall('demo', { seq: 99, matchId: 'demo', runs: 6 });
  hub1.broadcastWinProbability('demo', {
    matchId: 'demo',
    seq: 99,
    teamAProbability: 72,
    teamBProbability: 28,
  });

  await done;
  assert.equal(received.ball.type, 'ball');
  assert.equal(received.ball.seq, 99);
  assert.equal(received.wp.type, 'win_probability');
  assert.equal(received.wp.teamAProbability + received.wp.teamBProbability, 100);

  clientOn2.close();
  await Promise.all([hub1.close(), hub2.close()]);
  await Promise.all([
    new Promise((r) => s1.close(r)),
    new Promise((r) => s2.close(r)),
  ]);
});
