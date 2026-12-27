const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const mongoose = require('mongoose');
const request = require('supertest');

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_prod_sim_test';
const DEDICATED_SIM_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_sim_audit_test';

const createApp = require('../src/app');
const env = require('../src/config/env');
const {
  isLocalhostUri,
  waitForMongooseReady,
  ensureSimDbConnected,
  connectIplSimDb,
  getSimModels,
  getSimDatabaseTargetInfo,
  validateSimDbTarget,
  closeIplSimDb,
} = require('../src/services/iplSimDb');
const { SyncLockManager } = require('../src/services/fixtureSyncService');
const {
  answerMatchQuestion,
  generateAndStoreInningsSummary,
} = require('../src/services/aiService');
const iplTournamentService = require('../src/services/iplTournamentService');
const cwc2027Service = require('../src/services/cwc2027Service');
const testMatchService = require('../src/services/testMatchService');
const Match = require('../src/models/Match');
const Ball = require('../src/models/Ball');

const ORIG_NODE_ENV = process.env.NODE_ENV;
const ORIG_SIM_URI = process.env.IPL_SIM_MONGODB_URI;
const ORIG_ALLOW_PROD = process.env.IPL_SIM_ALLOW_PROD;
const ORIG_ALLOW_ATLAS = process.env.ALLOW_ATLAS_IPL_SIM;

let app;

function restoreEnv() {
  if (ORIG_NODE_ENV === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = ORIG_NODE_ENV;
  if (ORIG_SIM_URI === undefined) delete process.env.IPL_SIM_MONGODB_URI;
  else process.env.IPL_SIM_MONGODB_URI = ORIG_SIM_URI;
  if (ORIG_ALLOW_PROD === undefined) delete process.env.IPL_SIM_ALLOW_PROD;
  else process.env.IPL_SIM_ALLOW_PROD = ORIG_ALLOW_PROD;
  if (ORIG_ALLOW_ATLAS === undefined) delete process.env.ALLOW_ATLAS_IPL_SIM;
  else process.env.ALLOW_ATLAS_IPL_SIM = ORIG_ALLOW_ATLAS;
}

test.before(async () => {
  process.env.JWT_SECRET = 'test_jwt_secret_for_prod_sim_audit_32chars';
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();
  app = createApp();
});

test.afterEach(async () => {
  iplTournamentService.stopTimer();
  cwc2027Service.stopTimer();
  testMatchService.stopTimer();
  await closeIplSimDb();
  restoreEnv();
});

test.after(async () => {
  await iplTournamentService.stopAndReleaseLock();
  await cwc2027Service.stopAndReleaseLock();
  await testMatchService.stopAndReleaseLock();
  await closeIplSimDb();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('env.iplSimMongoUri does not default to localhost and IPv6/Atlas detection is exact', () => {
  assert.equal(env.iplSimMongoUri, ORIG_SIM_URI || '');
  assert.equal(isLocalhostUri('mongodb://127.0.0.1:27017/krikbuzz_live_sim'), true);
  assert.equal(isLocalhostUri('mongodb://localhost:27017/krikbuzz_live_sim'), true);
  assert.equal(isLocalhostUri('mongodb://[::1]:27017/krikbuzz_live_sim'), true);
  assert.equal(isLocalhostUri('mongodb+srv://user:pass@cluster.mongodb.net/krikbuzz_live'), false);
  assert.equal(validateSimDbTarget({ uri: 'mongodb+srv://u:p@c.mongodb.net/krikbuzz_live' }).safe, false);
});

test('production blocks all 3 simulators when IPL_SIM_ALLOW_PROD is false/unset', async () => {
  process.env.NODE_ENV = 'production';
  delete process.env.IPL_SIM_ALLOW_PROD;

  assert.equal((await iplTournamentService.startTournament({ ballIntervalMs: 5000 })).status, 'BLOCKED_IN_PROD');
  assert.equal((await cwc2027Service.startTournament({ ballIntervalMs: 5000 })).status, 'BLOCKED_IN_PROD');
  assert.equal((await testMatchService.startTournament({ ballIntervalMs: 5000 })).status, 'BLOCKED_IN_PROD');

  process.env.IPL_SIM_ALLOW_PROD = 'false';
  assert.equal((await iplTournamentService.startTournament({ ballIntervalMs: 5000 })).status, 'BLOCKED_IN_PROD');
  assert.equal((await cwc2027Service.startTournament({ ballIntervalMs: 5000 })).status, 'BLOCKED_IN_PROD');
  assert.equal((await testMatchService.startTournament({ ballIntervalMs: 5000 })).status, 'BLOCKED_IN_PROD');
});

test('production strictly refuses Atlas krikbuzz_live and localhost IPL_SIM_MONGODB_URI with zero silent fallback', async () => {
  const origDesc = Object.getOwnPropertyDescriptor(mongoose, 'connection');
  const fakeConn = new EventEmitter();
  fakeConn.readyState = 1;
  fakeConn.host = 'krikbuzzcluster.iwlpuxm.mongodb.net';
  fakeConn.name = 'krikbuzz_live';

  Object.defineProperty(mongoose, 'connection', {
    configurable: true,
    get: () => fakeConn,
  });

  try {
    process.env.NODE_ENV = 'production';
    process.env.IPL_SIM_ALLOW_PROD = 'true';
    process.env.ALLOW_ATLAS_IPL_SIM = 'true';
    delete process.env.IPL_SIM_MONGODB_URI;

    // Even with both flags true, protected database "krikbuzz_live" is NEVER writable for simulations
    assert.equal(getSimModels(), null);
    assert.equal(getSimDatabaseTargetInfo().safe, false);
    await assert.rejects(() => ensureSimDbConnected(), /protected database "krikbuzz_live"/i);

    // Localhost IPL_SIM_MONGODB_URI in production fails explicitly instead of falling back to Atlas
    process.env.IPL_SIM_MONGODB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_sim';
    await assert.rejects(() => ensureSimDbConnected(), /Refusing to use localhost IPL_SIM_MONGODB_URI/i);
  } finally {
    if (origDesc) Object.defineProperty(mongoose, 'connection', origDesc);
    else delete mongoose.connection;
  }
});

test('waitForMongooseReady resolves immediately when connected, waits when connecting, and throws when disconnected', async () => {
  const ready = await waitForMongooseReady(2000);
  assert.equal(ready.readyState, 1);

  const origDesc = Object.getOwnPropertyDescriptor(mongoose, 'connection');
  const fakeConn = new EventEmitter();
  fakeConn.readyState = 2;
  fakeConn.host = 'fake-sim-db.local';
  fakeConn.name = 'krikbuzz_live_sim_test';

  Object.defineProperty(mongoose, 'connection', {
    configurable: true,
    get: () => fakeConn,
  });

  try {
    const p = waitForMongooseReady(2000);
    setTimeout(() => {
      fakeConn.readyState = 1;
      fakeConn.emit('connected');
    }, 30);
    assert.equal(await p, fakeConn);

    fakeConn.readyState = 0;
    await assert.rejects(() => waitForMongooseReady(500), /not ready/i);
  } finally {
    if (origDesc) Object.defineProperty(mongoose, 'connection', origDesc);
    else delete mongoose.connection;
  }
});

test('SyncLockManager renew and release enforce token ownership and single active owner', async () => {
  const lm = new SyncLockManager(() => null);
  const first = await lm.acquire('krikbuzz:lock:test-sim', 5000);
  assert.equal(first.acquired, true);
  assert.equal((await lm.acquire('krikbuzz:lock:test-sim', 5000)).acquired, false);
  assert.equal(await lm.renew('krikbuzz:lock:test-sim', 'wrong-token', 5000, 'in-memory'), false);
  assert.equal(await lm.renew('krikbuzz:lock:test-sim', first.token, 5000, 'in-memory'), true);
  await lm.release('krikbuzz:lock:test-sim', 'wrong-token', 'in-memory');
  assert.equal((await lm.acquire('krikbuzz:lock:test-sim', 5000)).acquired, false);
  await lm.release('krikbuzz:lock:test-sim', first.token, 'in-memory');
  assert.equal((await lm.acquire('krikbuzz:lock:test-sim', 5000)).acquired, true);
});

test('audit fixes: /api/health/details reports db status, Test scorecard supports 4 innings, and AI/summary route isolated sim DB', async () => {
  // 1. /api/health exact contract & /api/health/details db status
  const health = await request(app).get('/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(health.body, { status: 'ok' });

  const details = await request(app).get('/api/health/details');
  assert.equal(details.status, 200);
  assert.equal(details.body.db.connected, true);
  assert.equal(details.body.db.readyState, 1);
  assert.equal(details.body.db.name, 'krikbuzz_live_prod_sim_test');

  // 2. Test match scorecard endpoint uses 4-innings computeTestMatchScorecard
  await Match.create({
    matchId: 'test-sc-check',
    title: 'India vs Australia (1st Test)',
    format: 'TEST',
    status: 'LIVE',
    currentInnings: 3,
    teams: { teamA: 'India', teamB: 'Australia', batting: 'India', bowling: 'Australia' },
    isDemo: true,
    sourceType: 'SIMULATED',
    metadata: { maxOvers: 999, oversPerDay: 90, maxDays: 5 },
  });
  await Ball.create([
    { matchId: 'test-sc-check', cycle: 1, seq: 1, innings: 1, over: 1, ball: 1, displayOver: '0.1', batsman: 'Batter A', bowler: 'Bowler B', runs: 4, totalBallRuns: 4, wickets: 0, isLegal: true, commentary: 'four' },
    { matchId: 'test-sc-check', cycle: 1, seq: 2, innings: 2, over: 1, ball: 1, displayOver: '0.1', batsman: 'Batter C', bowler: 'Bowler D', runs: 2, totalBallRuns: 2, wickets: 0, isLegal: true, commentary: 'two' },
    { matchId: 'test-sc-check', cycle: 1, seq: 3, innings: 3, over: 1, ball: 1, displayOver: '0.1', batsman: 'Batter A', bowler: 'Bowler B', runs: 1, totalBallRuns: 1, wickets: 0, isLegal: true, commentary: 'one' },
  ]);
  const scRes = await request(app).get('/api/matches/test-sc-check/scorecard');
  assert.equal(scRes.status, 200);
  assert.equal(scRes.body.innings.length, 3, 'TEST scorecard must expose all innings including 3rd innings');

  // 3. Dedicated isolated sim DB: Ask AI and Innings Summary resolve isolated match & balls
  const sim = await connectIplSimDb(DEDICATED_SIM_URI);
  await sim.Match.db.dropDatabase();
  const simMatch = await sim.Match.create({
    matchId: 'ipl2027-sim-m99',
    cycle: 1,
    title: 'CSK vs MI',
    format: 'T20',
    status: 'INNINGS_BREAK',
    currentInnings: 1,
    teams: { teamA: 'CSK', teamB: 'MI', batting: 'CSK', bowling: 'MI' },
    isDemo: true,
    sourceType: 'SIMULATED',
    metadata: { maxOvers: 1 },
  });
  // Complete 1-over innings (6 legal balls)
  const simBalls = [];
  for (let b = 1; b <= 6; b += 1) {
    simBalls.push({
      matchId: 'ipl2027-sim-m99',
      cycle: 1,
      seq: b,
      innings: 1,
      over: 1,
      ball: b,
      displayOver: `0.${b}`,
      batsman: 'Ruturaj Gaikwad',
      bowler: 'Jasprit Bumrah',
      runs: b === 6 ? 4 : 1,
      totalBallRuns: b === 6 ? 4 : 1,
      wickets: 0,
      isLegal: true,
      commentary: `ball ${b}`,
    });
  }
  await sim.Ball.create(simBalls);

  const askRes = await answerMatchQuestion('ipl2027-sim-m99', 'Who is the top scorer?');
  assert.match(askRes.answer, /Ruturaj Gaikwad/i);
  assert.match(askRes.answer, /9/);

  const summary = await generateAndStoreInningsSummary(simMatch.toObject(), 1, { apiKeyOverride: '' });
  assert.ok(summary);
  assert.equal(summary.highlights.length, 3);

  // Confirm stored ONLY in isolated sim DB, zero leakage into primary DB
  const savedPrimary = await Match.findOne({ matchId: 'ipl2027-sim-m99' }).lean();
  const savedSim = await sim.Match.findOne({ matchId: 'ipl2027-sim-m99' }).lean();
  assert.equal(savedPrimary, null);
  assert.equal(savedSim.inningsSummaries.length, 1);

  await sim.Match.db.dropDatabase();
});
