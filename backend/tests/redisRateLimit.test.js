const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const { Server } = require('socket.io');
const { createAdapter } = require('@socket.io/redis-adapter');
const { io: createClient } = require('socket.io-client');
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

test('Socket.IO Redis adapter broadcasts ball & win_probability across 2 server instances', async () => {
  const bus = new EventEmitter();
  bus.setMaxListeners(50);

  function createBusClient() {
    const client = new EventEmitter();
    const subs = new Map();
    client.isReady = true;
    client.isOpen = true;
    client.publish = async (channel, message) => {
      bus.emit(channel, message, channel);
      for (const name of bus.eventNames()) {
        if (typeof name === 'string' && name.startsWith('__pm:')) {
          const pat = name.slice(5);
          const prefix = pat.replace('*', '');
          if (channel.startsWith(prefix)) {
            bus.emit(name, message, channel);
          }
        }
      }
      return 1;
    };
    client.subscribe = async (channel, listener) => {
      const handler = (msg, ch) => listener(msg, ch);
      subs.set(channel, handler);
      bus.on(channel, handler);
    };
    client.pSubscribe = async (pattern, listener) => {
      const key = `__pm:${pattern}`;
      const handler = (msg, ch) => listener(msg, ch);
      subs.set(key, handler);
      bus.on(key, handler);
    };
    client.unsubscribe = async (channel) => {
      const h = subs.get(channel);
      if (h) bus.off(channel, h);
      subs.delete(channel);
    };
    client.pUnsubscribe = async (pattern) => {
      const key = `__pm:${pattern}`;
      const h = subs.get(key);
      if (h) bus.off(key, h);
      subs.delete(key);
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
  const io1 = new Server(s1, { path: '/ws', adapter: createAdapter(pub1, sub1) });
  const io2 = new Server(s2, { path: '/ws', adapter: createAdapter(pub2, sub2) });

  io1.on('connection', (sock) => sock.join('match:demo'));
  io2.on('connection', (sock) => sock.join('match:demo'));

  await Promise.all([
    new Promise((r) => s1.listen(0, r)),
    new Promise((r) => s2.listen(0, r)),
  ]);
  const p2 = s2.address().port;

  const clientOn2 = createClient(`http://127.0.0.1:${p2}`, {
    path: '/ws',
    transports: ['websocket'],
  });
  await new Promise((resolve) => clientOn2.on('connect', resolve));

  const received = {};
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Cross-instance broadcast timed out')), 3000);
    const maybeDone = () => {
      if (received.ball && received.wp) {
        clearTimeout(timer);
        resolve();
      }
    };
    clientOn2.on('ball', (b) => {
      received.ball = b;
      maybeDone();
    });
    clientOn2.on('win_probability', (wp) => {
      received.wp = wp;
      maybeDone();
    });
  });

  // Emit ONLY from Instance 1 — client connected ONLY to Instance 2 must receive both!
  io1.to('match:demo').emit('ball', { type: 'ball', seq: 99, matchId: 'demo', runs: 6 });
  io1.to('match:demo').emit('win_probability', {
    matchId: 'demo',
    seq: 99,
    teamAProbability: 72,
    teamBProbability: 28,
  });

  await done;
  assert.equal(received.ball.seq, 99);
  assert.equal(received.wp.teamAProbability + received.wp.teamBProbability, 100);

  clientOn2.close();
  await Promise.all([
    new Promise((r) => io1.close(r)),
    new Promise((r) => io2.close(r)),
  ]);
});
