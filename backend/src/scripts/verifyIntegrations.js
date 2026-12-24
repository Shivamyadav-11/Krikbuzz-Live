const mongoose = require('mongoose');
const env = require('../config/env');
const { initRedis, createRedisDuplicate, closeRedis } = require('../config/redis');
const { testGeminiConnectivity } = require('../services/aiService');

async function verifyMongo() {
  try {
    await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 5000 });
    const ping = await mongoose.connection.db.admin().ping();
    const dbName = mongoose.connection.name;
    await mongoose.disconnect();
    return { status: ping?.ok === 1 ? 'ok' : 'failed', dbName };
  } catch (err) {
    return { status: 'failed', reason: err.message };
  }
}

async function verifyRedis() {
  if (!env.redisUrl || !env.redisUrl.trim()) {
    return { status: 'skipped', reason: 'REDIS_URL is not configured (in-memory fallback active)' };
  }

  const pub = await initRedis();
  if (!pub) {
    return { status: 'failed', reason: 'Could not connect to REDIS_URL (fallback active)' };
  }

  const sub = await createRedisDuplicate();
  if (!sub) {
    await closeRedis();
    return { status: 'failed', reason: 'Connected to Redis, but failed to open pub/sub duplicate' };
  }

  try {
    const pong = await pub.ping();
    const channel = `krikbuzz:verify:${Date.now()}`;
    const received = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Pub/Sub round-trip timeout')), 3000);
      sub
        .subscribe(channel, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        })
        .then(() => pub.publish(channel, 'ok'))
        .catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
    });
    await sub.unsubscribe(channel);
    await closeRedis();
    return {
      status: pong === 'PONG' && received === 'ok' ? 'ok' : 'failed',
      ping: pong,
      pubsub: received === 'ok' ? 'ok' : 'failed',
    };
  } catch (err) {
    await closeRedis();
    return { status: 'failed', reason: err.message };
  }
}

async function main() {
  const [mongo, gemini, redis] = await Promise.all([
    verifyMongo(),
    testGeminiConnectivity(),
    verifyRedis(),
  ]);

  const report = {
    nodeEnv: env.nodeEnv,
    mongodb: mongo,
    gemini,
    redis,
  };

  console.log(JSON.stringify(report, null, 2));

  const anyHardFailure = [mongo, gemini, redis].some((s) => s.status === 'failed');
  process.exit(anyHardFailure ? 1 : 0);
}

main().catch((err) => {
  console.error('[VERIFY] Fatal error:', err.message);
  process.exit(1);
});
