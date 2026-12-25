const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const WebSocket = require('ws');

const createApp = require('../src/app');
const Match = require('../src/models/Match');
const Ball = require('../src/models/Ball');
const simulator = require('../src/services/simulator');
const { createWSHub } = require('../src/sockets/wsServer');
const {
  createLeaderElector,
  setDefaultLeaderElector,
} = require('../src/services/leaderElection');

const TEST_DB_URI =
  process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/krikbuzz_live_leader_test';

/**
 * Minimal in-memory Redis mock supporting SET NX PX, Lua renew/release scripts, and pub/sub.
 */
function createMockRedisCluster() {
  const keys = new Map(); // key -> { value, expiresAt }
  const subscribers = new Map(); // channel -> Set<callback>

  function prune(key) {
    const entry = keys.get(key);
    if (entry && entry.expiresAt <= Date.now()) {
      keys.delete(key);
      return null;
    }
    return entry || null;
  }

  function makeClient() {
    return {
      isReady: true,
      async set(key, value, opts = {}) {
        const cur = prune(key);
        if (opts.NX && cur) return null;
        const expiresAt = opts.PX ? Date.now() + Number(opts.PX) : Infinity;
        keys.set(key, { value: String(value), expiresAt });
        return 'OK';
      },
      async eval(script, { keys: ks = [], arguments: args = [] } = {}) {
        const key = ks[0];
        const cur = prune(key);
        if (script.includes('PEXPIRE')) {
          if (cur && cur.value === String(args[0])) {
            cur.expiresAt = Date.now() + Number(args[1]);
            keys.set(key, cur);
            return 1;
          }
          return 0;
        }
        if (script.includes('DEL')) {
          if (cur && cur.value === String(args[0])) {
            keys.delete(key);
            return 1;
          }
          return 0;
        }
        return 0;
      },
      async publish(channel, message) {
        const subs = subscribers.get(channel);
        if (!subs) return 0;
        for (const fn of subs) {
          queueMicrotask(() => fn(message));
        }
        return subs.size;
      },
      async subscribe(channel, cb) {
        if (!subscribers.has(channel)) subscribers.set(channel, new Set());
        subscribers.get(channel).add(cb);
      },
      async unsubscribe(channel) {
        subscribers.delete(channel);
      },
    };
  }

  return {
    makeClient,
    expireKeyNow: (key) => keys.delete(key),
    getRaw: (key) => prune(key),
  };
}

test.before(async () => {
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 8000 });
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({})]);
  await Ball.syncIndexes();
  await simulator.ensureDefaultMatches();
});

test.after(async () => {
  simulator.stopAll();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('Only one instance acquires leadership, renews TTL, and another takes over on crash/expiry', async () => {
  const cluster = createMockRedisCluster();
  const r1 = cluster.makeClient();
  const r2 = cluster.makeClient();
  const lockKey = 'krikbuzz:leader:test-1';

  const events = [];
  const e1 = createLeaderElector({
    lockKey,
    instanceId: 'api-1',
    ttlMs: 400,
    renewIntervalMs: 120,
    retryIntervalMs: 80,
    getRedis: () => r1,
    allowStandalone: false,
    onBecomeLeader: () => events.push('api-1:leader'),
    onLoseLeadership: () => events.push('api-1:follower'),
  });
  const e2 = createLeaderElector({
    lockKey,
    instanceId: 'api-2',
    ttlMs: 400,
    renewIntervalMs: 120,
    retryIntervalMs: 80,
    getRedis: () => r2,
    allowStandalone: false,
    onBecomeLeader: () => events.push('api-2:leader'),
    onLoseLeadership: () => events.push('api-2:follower'),
  });

  try {
    await e1.start();
    await e2.start();

    assert.equal(e1.isLeader(), true);
    assert.equal(e2.isLeader(), false);

    // Non-owner cannot steal or release the lock via Lua script
    const stealRenew = await r2.eval(e2.RENEW_LOCK_LUA, {
      keys: [lockKey],
      arguments: ['api-2', '1000'],
    });
    assert.equal(stealRenew, 0);
    const stealRelease = await r2.eval(e2.RELEASE_LOCK_LUA, {
      keys: [lockKey],
      arguments: ['api-2'],
    });
    assert.equal(stealRelease, 0);

    // Wait for api-1 to renew its TTL safely
    await new Promise((r) => setTimeout(r, 180));
    assert.equal(e1.isLeader(), true);
    assert.equal(e2.isLeader(), false);

    // Simulate api-1 crash (lock key expires without graceful release)
    cluster.expireKeyNow(lockKey);
    await new Promise((r) => setTimeout(r, 180));

    // api-2 takes over automatically; api-1 steps down on failed renewal
    assert.equal(e2.isLeader(), true);
    assert.equal(e1.isLeader(), false);

    // Graceful shutdown of api-2 releases lock so api-1 can regain leadership
    await e2.stop();
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(e2.isLeader(), false);
    assert.equal(e1.isLeader(), true);
  } finally {
    await e1.stop();
    await e2.stop();
  }
});

test('Two API instances produce each seq ONCE and fan out balls to both hubs via Redis pub/sub', async () => {
  const cluster = createMockRedisCluster();
  const lockKey = 'krikbuzz:leader:test-seq';

  const srv1 = http.createServer(createApp());
  const srv2 = http.createServer(createApp());
  const hub1 = createWSHub();
  const hub2 = createWSHub();

  await hub1.init(srv1, { redisPub: cluster.makeClient(), redisSub: cluster.makeClient() });
  await hub2.init(srv2, { redisPub: cluster.makeClient(), redisSub: cluster.makeClient() });

  await new Promise((r) => srv1.listen(0, '127.0.0.1', r));
  await new Promise((r) => srv2.listen(0, '127.0.0.1', r));

  const p1 = srv1.address().port;
  const p2 = srv2.address().port;

  const ws1 = new WebSocket(`ws://127.0.0.1:${p1}/ws?matchId=demo`);
  const ws2 = new WebSocket(`ws://127.0.0.1:${p2}/ws?matchId=demo`);
  await Promise.all([
    new Promise((r, rej) => { ws1.once('open', r); ws1.once('error', rej); }),
    new Promise((r, rej) => { ws2.once('open', r); ws2.once('error', rej); }),
  ]);

  const received1 = [];
  const received2 = [];
  ws1.on('message', (d) => {
    const m = JSON.parse(String(d));
    if (m.type === 'ball') received1.push(m.seq);
  });
  ws2.on('message', (d) => {
    const m = JSON.parse(String(d));
    if (m.type === 'ball') received2.push(m.seq);
  });

  const producedBy = new Map(); // seq -> [instanceId]

  const e1 = createLeaderElector({
    lockKey,
    instanceId: 'api-1',
    ttlMs: 600,
    renewIntervalMs: 150,
    retryIntervalMs: 80,
    getRedis: () => cluster.makeClient(),
    allowStandalone: false,
  });
  const e2 = createLeaderElector({
    lockKey,
    instanceId: 'api-2',
    ttlMs: 600,
    renewIntervalMs: 150,
    retryIntervalMs: 80,
    getRedis: () => cluster.makeClient(),
    allowStandalone: false,
  });

  setDefaultLeaderElector(e1);

  try {
    await e1.start();
    await e2.start();

    // Verify health details reports leader state
    const healthRes = await fetch(`http://127.0.0.1:${p1}/api/health/details`);
    const healthBody = await healthRes.json();
    assert.equal(healthBody.leader.instanceId, 'api-1');
    assert.equal(healthBody.leader.isLeader, true);
    assert.equal(healthBody.leader.mode, 'redis');

    // Run 6 ticks where BOTH instances attempt to produce — only the leader may emit!
    for (let i = 0; i < 6; i += 1) {
      if (e1.isLeader()) {
        const res = await simulator.simulateBall('demo', { kind: 'runs', runs: 1 });
        if (res?.ball) {
          producedBy.set(res.ball.seq, [...(producedBy.get(res.ball.seq) || []), 'api-1']);
          hub1.broadcastBall('demo', res.ball);
        }
      }
      if (e2.isLeader()) {
        const res = await simulator.simulateBall('demo', { kind: 'runs', runs: 1 });
        if (res?.ball) {
          producedBy.set(res.ball.seq, [...(producedBy.get(res.ball.seq) || []), 'api-2']);
          hub2.broadcastBall('demo', res.ball);
        }
      }
    }

    // Failover: kill api-1, let api-2 take over, produce 4 more balls
    await e1.stop();
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(e2.isLeader(), true);

    for (let i = 0; i < 4; i += 1) {
      if (e1.isLeader()) {
        const res = await simulator.simulateBall('demo', { kind: 'runs', runs: 2 });
        if (res?.ball) {
          producedBy.set(res.ball.seq, [...(producedBy.get(res.ball.seq) || []), 'api-1']);
          hub1.broadcastBall('demo', res.ball);
        }
      }
      if (e2.isLeader()) {
        const res = await simulator.simulateBall('demo', { kind: 'runs', runs: 2 });
        if (res?.ball) {
          producedBy.set(res.ball.seq, [...(producedBy.get(res.ball.seq) || []), 'api-2']);
          hub2.broadcastBall('demo', res.ball);
        }
      }
    }

    await new Promise((r) => setTimeout(r, 100));

    // Verify every seq 1..10 produced EXACTLY ONCE
    const dbBalls = await Ball.find({ matchId: 'demo' }).sort({ seq: 1 }).lean();
    assert.deepEqual(
      dbBalls.map((b) => b.seq),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    );
    for (let s = 1; s <= 10; s += 1) {
      assert.equal(producedBy.get(s)?.length, 1, `seq ${s} must be produced exactly once`);
    }
    // Verify BOTH WebSocket hubs received ALL 10 balls in order via Redis pub/sub fan-out
    assert.deepEqual(received1, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.deepEqual(received2, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  } finally {
    ws1.close();
    ws2.close();
    await e1.stop();
    await e2.stop();
    await hub1.close();
    await hub2.close();
    await new Promise((r) => srv1.close(r));
    await new Promise((r) => srv2.close(r));
  }
});
