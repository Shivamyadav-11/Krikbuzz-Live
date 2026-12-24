const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Match = require('../src/models/Match');
const Ball = require('../src/models/Ball');
const Prediction = require('../src/models/Prediction');
const User = require('../src/models/User');
const simulator = require('../src/services/simulator');
const {
  getBucketForRuns,
  calculatePredictionPoints,
  getOpenPredictionWindow,
  submitPrediction,
  scoreOverPredictions,
  rescorePendingPredictions,
} = require('../src/services/predictionService');
const {
  OLD_INDEX_NAME,
  migratePredictionCycleIndex,
} = require('../src/migrations/001_prediction_cycle_index');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/krikbuzz_live_predictions_test';

let user;

test.before(async () => {
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();
  await simulator.ensureDefaultMatches();
  user = await User.create({
    name: 'Predictor User',
    email: 'pred@test.local',
    password: 'Password123!',
    role: 'FAN',
  });
});

test.after(async () => {
  simulator.stopAll();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('getBucketForRuns maps run totals into exact buckets', () => {
  assert.equal(getBucketForRuns(0), '0-5');
  assert.equal(getBucketForRuns(5), '0-5');
  assert.equal(getBucketForRuns(6), '6-10');
  assert.equal(getBucketForRuns(10), '6-10');
  assert.equal(getBucketForRuns(11), '11+');
  assert.equal(getBucketForRuns(24), '11+');
});

test('calculatePredictionPoints awards 10 exact, 3 adjacent, 0 non-adjacent', () => {
  assert.equal(calculatePredictionPoints('0-5', 4), 10);
  assert.equal(calculatePredictionPoints('6-10', 8), 10);
  assert.equal(calculatePredictionPoints('11+', 15), 10);

  assert.equal(calculatePredictionPoints('0-5', 7), 3);
  assert.equal(calculatePredictionPoints('6-10', 3), 3);
  assert.equal(calculatePredictionPoints('6-10', 12), 3);
  assert.equal(calculatePredictionPoints('11+', 9), 3);

  assert.equal(calculatePredictionPoints('0-5', 14), 0);
  assert.equal(calculatePredictionPoints('11+', 2), 0);
});

test('Prediction enforces open over only (too-early, duplicate, late/locked), second-cycle & startup rescore', async () => {
  // Before innings begins -> Over 1 is open
  let demo = await Match.findOne({ matchId: 'demo' }).lean();
  const win1 = await getOpenPredictionWindow(demo);
  assert.equal(win1.cycle, 1);
  assert.equal(win1.innings, 1);
  assert.equal(win1.over, 1);

  // Too-early prediction (Over 2 when Over 1 hasn't started) -> 409
  await assert.rejects(
    () => submitPrediction({ userId: user._id, matchId: 'demo', innings: 1, over: 2, bucket: '6-10' }),
    (err) => err.statusCode === 409 && /too early/i.test(err.message)
  );

  // Valid prediction on Over 1
  const p1 = await submitPrediction({ userId: user._id, matchId: 'demo', innings: 1, over: 1, bucket: '6-10' });
  assert.equal(p1.cycle, 1);
  assert.equal(p1.status, 'PENDING');

  // Duplicate prediction for same (userId, matchId, cycle, innings, over) -> 409
  await assert.rejects(
    () => submitPrediction({ userId: user._id, matchId: 'demo', innings: 1, over: 1, bucket: '11+' }),
    (err) => err.statusCode === 409
  );

  // Atomic lock: simulate first ball of Over 1 (4 runs) -> lockedOver becomes 1
  await simulator.simulateBall('demo', { kind: 'runs', runs: 4 });
  demo = await Match.findOne({ matchId: 'demo' }).lean();
  assert.equal(demo.lockedOver.over, 1);

  // Late prediction on Over 1 -> 409
  await assert.rejects(
    () => submitPrediction({ userId: user._id, matchId: 'demo', innings: 1, over: 1, bucket: '0-5' }),
    (err) => err.statusCode === 409 && /locked|started/i.test(err.message)
  );

  // Too-early prediction on Over 3 when Over 2 is open -> 409
  await assert.rejects(
    () => submitPrediction({ userId: user._id, matchId: 'demo', innings: 1, over: 3, bucket: '0-5' }),
    (err) => err.statusCode === 409 && /too early/i.test(err.message)
  );

  // Finish Over 1 (5 more legal balls, 1 run each -> total 9 runs -> bucket 6-10 = 10 pts)
  for (let i = 0; i < 5; i += 1) {
    await simulator.simulateBall('demo', { kind: 'runs', runs: 1 });
  }

  // Startup rescore picks up missed PENDING prediction and scores strictly once
  const rescored = await rescorePendingPredictions();
  assert.equal(rescored, 1);
  const scoredDoc = await Prediction.findById(p1._id).lean();
  assert.equal(scoredDoc.status, 'SCORED');
  assert.equal(scoredDoc.actualRuns, 9);
  assert.equal(scoredDoc.points, 10);

  // Second rescore / scoreOverPredictions must NOT double-score
  const repeat = await scoreOverPredictions('demo', 1, 1, 1);
  assert.equal(repeat.scoredCount, 0);

  // Roll over into Cycle 2 -> same user can predict (innings: 1, over: 1) again!
  await Match.updateOne({ matchId: 'demo' }, { $set: { status: 'COMPLETED' } });
  await simulator.archiveAndRollDemo(await Match.findOne({ matchId: 'demo' }).lean());
  demo = await Match.findOne({ matchId: 'demo' }).lean();
  assert.equal(demo.cycle, 2);
  assert.equal(demo.lockedOver.over, 0);

  const pCycle2 = await submitPrediction({ userId: user._id, matchId: 'demo', innings: 1, over: 1, bucket: '0-5' });
  assert.equal(pCycle2.cycle, 2);
  assert.equal(pCycle2.over, 1);
});

test('Migration drops legacy unique index and creates cycle-aware unique index', async () => {
  const db = mongoose.connection.db;
  const col = db.collection('predictions');

  // Drop new index and recreate legacy index + legacy doc without cycle
  const idxs = await col.indexes();
  const newIdx = idxs.find((i) => i.key && i.key.cycle === 1 && i.unique);
  if (newIdx) await col.dropIndex(newIdx.name);

  await col.deleteMany({});
  await col.createIndex({ userId: 1, matchId: 1, innings: 1, over: 1 }, { unique: true, name: OLD_INDEX_NAME });
  await col.insertOne({ userId: user._id, matchId: 'demo', innings: 1, over: 1, bucket: '6-10', status: 'SCORED', points: 10 });

  const result = await migratePredictionCycleIndex(db);
  assert.equal(result.backfilledCount, 1);
  assert.equal(result.droppedOldIndex, true);

  const afterIdxs = await col.indexes();
  assert.equal(afterIdxs.some((i) => i.name === OLD_INDEX_NAME), false);
  assert.equal(afterIdxs.some((i) => i.unique && i.key.cycle === 1 && i.key.userId === 1 && i.key.over === 1), true);

  const doc = await col.findOne({});
  assert.equal(doc.cycle, 1);
});
