const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Match = require('../src/models/Match');
const Ball = require('../src/models/Ball');
const simulator = require('../src/services/simulator');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/krikbuzz_live_contract_test';

test.before(async () => {
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();
  await simulator.ensureDefaultMatches();
});

test.after(async () => {
  simulator.stopAll();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('Demo match rollover delivers next ball in the same tick with strictly increasing seq', async () => {
  // Bowl 1 ball to establish seq = 1
  const first = await simulator.simulateBall('demo', { kind: 'runs', runs: 4 });
  assert.ok(first?.ball);
  assert.equal(first.ball.seq, 1);

  // Mark demo match as COMPLETED as if innings 2 ended
  await Match.updateOne(
    { matchId: 'demo' },
    { $set: { status: 'COMPLETED', 'metadata.lastSeq': 1 } }
  );

  // Next tick (no forcedOutcome) must archive, roll over, AND immediately deliver ball seq = 2
  const rolled = await simulator.simulateBall('demo');
  assert.ok(rolled?.ball, 'Expected rollover tick to immediately deliver a ball (no missed 3s cadence)');
  assert.equal(rolled.ball.type, 'ball');
  assert.equal(rolled.ball.seq, 2);
  assert.equal(rolled.ball.innings, 1);
  assert.equal(rolled.match.status, 'LIVE');

  // Verify previous ball was archived, not deleted
  const archivedCount = await Ball.countDocuments({ matchId: { $regex: /^demo-archive-/ } });
  assert.equal(archivedCount, 1);
});
