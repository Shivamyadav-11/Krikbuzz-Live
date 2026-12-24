const mongoose = require('mongoose');
const env = require('../config/env');
const { connectDB, disconnectDB } = require('../config/db');
const { initRedis, closeRedis } = require('../config/redis');
const fixtureSyncService = require('../services/fixtureSyncService');

async function main() {
  const mode = process.argv.includes('--live') ? 'live' : 'upcoming';
  await connectDB(env.mongoUri);
  await initRedis();

  console.log(`[SYNC] Connected DB: ${mongoose.connection.name} (host: ${mongoose.connection.host})`);
  const results = await fixtureSyncService.syncAll({ mode, triggeredBy: 'cli-script' });
  console.log(JSON.stringify({ mode, dbName: mongoose.connection.name, results }, null, 2));

  await closeRedis();
  await disconnectDB();
}

main().catch(async (err) => {
  console.error('[SYNC] Fatal error:', err.message);
  await closeRedis().catch(() => {});
  await disconnectDB().catch(() => {});
  process.exit(1);
});
