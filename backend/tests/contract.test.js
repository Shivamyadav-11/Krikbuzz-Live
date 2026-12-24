const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const request = require('supertest');

const createApp = require('../src/app');
const Match = require('../src/models/Match');
const Ball = require('../src/models/Ball');
const simulator = require('../src/services/simulator');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/krikbuzz_live_contract_test';

let server;

test.before(async () => {
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();
  await simulator.ensureDefaultMatches();
  server = http.createServer(createApp());
  await new Promise((r) => server.listen(0, r));
});

test.after(async () => {
  simulator.stopAll();
  if (server) await new Promise((r) => server.close(r));
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('Demo rollover keeps all balls under matchId "demo", increments cycle & seq, and scopes scorecard to current cycle', async () => {
  // Bowl 1 ball in cycle 1 (seq = 1, 4 runs)
  const first = await simulator.simulateBall('demo', { kind: 'runs', runs: 4 });
  assert.ok(first?.ball);
  assert.equal(first.ball.seq, 1);
  assert.equal(first.ball.cycle, 1);

  // Mark demo match as COMPLETED as if innings 2 ended
  await Match.updateOne(
    { matchId: 'demo' },
    { $set: { status: 'COMPLETED', 'metadata.lastSeq': 1 } }
  );

  // Next tick (no forcedOutcome) must increment cycle to 2 AND immediately deliver ball seq = 2
  const rolled = await simulator.simulateBall('demo');
  assert.ok(rolled?.ball, 'Expected rollover tick to immediately deliver a ball (no missed 3s cadence)');
  assert.equal(rolled.ball.type, 'ball');
  assert.equal(rolled.ball.seq, 2);
  assert.equal(rolled.ball.cycle, 2);
  assert.equal(rolled.ball.innings, 1);
  assert.equal(rolled.match.status, 'LIVE');
  assert.equal(rolled.match.cycle, 2);

  // NO balls moved to demo-archive-*!
  const archivedCount = await Ball.countDocuments({ matchId: { $regex: /^demo-archive-/ } });
  assert.equal(archivedCount, 0);

  // REST replay across cycles returns BOTH balls in ascending seq order (no hard cap)
  const replay = await request(server).get('/api/matches/demo/balls?since=0');
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.body.balls.map((b) => ({ seq: b.seq, cycle: b.cycle })), [
    { seq: 1, cycle: 1 },
    { seq: 2, cycle: 2 },
  ]);

  // Scorecard uses ONLY current cycle (cycle 2 = 1 ball, NOT cycle 1's 4 runs)
  const sc = await request(server).get('/api/matches/demo/scorecard');
  assert.equal(sc.status, 200);
  assert.equal(sc.body.innings[0].runs, rolled.ball.totalBallRuns);
});
