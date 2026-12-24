const env = require('../config/env');
const mongoose = require('mongoose');

const OLD_INDEX_NAME = 'userId_1_matchId_1_innings_1_over_1';
const NEW_INDEX_SPEC = { userId: 1, matchId: 1, cycle: 1, innings: 1, over: 1 };

/**
 * Safe idempotent migration:
 * 1. Backfills missing `cycle` field to 1 on existing predictions documents.
 * 2. Drops the legacy unique index (userId, matchId, innings, over).
 * 3. Creates the new unique index (userId, matchId, cycle, innings, over).
 */
async function migratePredictionCycleIndex(db) {
  const collection = db.collection('predictions');
  const backfillRes = await collection.updateMany(
    { cycle: { $exists: false } },
    { $set: { cycle: 1 } }
  );

  const existingIndexes = await collection.indexes().catch(() => []);
  let droppedOldIndex = false;
  if (existingIndexes.some((idx) => idx.name === OLD_INDEX_NAME)) {
    await collection.dropIndex(OLD_INDEX_NAME);
    droppedOldIndex = true;
  }

  const createdIndexName = await collection.createIndex(NEW_INDEX_SPEC, { unique: true });

  return {
    backfilledCount: backfillRes.modifiedCount || 0,
    droppedOldIndex,
    createdIndexName,
  };
}

async function runCli() {
  await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 10000, autoIndex: false });
  try {
    const result = await migratePredictionCycleIndex(mongoose.connection.db);
    console.log(JSON.stringify({ dbName: mongoose.connection.name, ...result }, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error('[MIGRATION] Failed:', err.message);
    process.exit(1);
  });
}

module.exports = {
  OLD_INDEX_NAME,
  NEW_INDEX_SPEC,
  migratePredictionCycleIndex,
};
