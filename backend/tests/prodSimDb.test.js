const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const mongoose = require('mongoose');

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_prod_sim_test';

const env = require('../src/config/env');
const {
  isLocalhostUri,
  waitForMongooseReady,
  ensureSimDbConnected,
  getSimModels,
  getSimDatabaseTargetInfo,
  closeIplSimDb,
} = require('../src/services/iplSimDb');
const { SyncLockManager } = require('../src/services/fixtureSyncService');
const iplTournamentService = require('../src/services/iplTournamentService');
const cwc2027Service = require('../src/services/cwc2027Service');
const testMatchService = require('../src/services/testMatchService');
const Match = require('../src/models/Match');
const Ball = require('../src/models/Ball');

const ORIG_NODE_ENV = process.env.NODE_ENV;
const ORIG_SIM_URI = process.env.IPL_SIM_MONGODB_URI;
const ORIG_ALLOW_PROD = process.env.IPL_SIM_ALLOW_PROD;

test.before(async () => {
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();
});

test.afterEach(() => {
  iplTournamentService.stopTimer();
  cwc2027Service.stopTimer();
  testMatchService.stopTimer();
  if (ORIG_NODE_ENV === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = ORIG_NODE_ENV;
  if (ORIG_SIM_URI === undefined) delete process.env.IPL_SIM_MONGODB_URI;
  else process.env.IPL_SIM_MONGODB_URI = ORIG_SIM_URI;
  if (ORIG_ALLOW_PROD === undefined) delete process.env.IPL_SIM_ALLOW_PROD;
  else process.env.IPL_SIM_ALLOW_PROD = ORIG_ALLOW_PROD;
});

test.after(async () => {
  await iplTournamentService.stopAndReleaseLock();
  await cwc2027Service.stopAndReleaseLock();
  await testMatchService.stopAndReleaseLock();
  await closeIplSimDb();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('env.iplSimMongoUri does not default to hardcoded localhost URI', () => {
  assert.equal(ORIG_SIM_URI ? env.iplSimMongoUri : env.iplSimMongoUri, ORIG_SIM_URI || '');
  assert.equal(isLocalhostUri('mongodb://127.0.0.1:27017/krikbuzz_live_sim'), true);
  assert.equal(isLocalhostUri('mongodb://localhost:27017/krikbuzz_live_sim'), true);
  assert.equal(isLocalhostUri('mongodb://[::1]:27017/krikbuzz_live_sim'), true);
  assert.equal(isLocalhostUri('mongodb+srv://user:pass@cluster.mongodb.net/krikbuzz_live'), false);
});

test('production mode ignores accidental localhost IPL_SIM_MONGODB_URI and reuses shared Mongoose connection', async () => {
  process.env.NODE_ENV = 'production';
  process.env.IPL_SIM_MONGODB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_sim';

  const result = await ensureSimDbConnected();
  assert.equal(result.dedicated, false);
  assert.equal(result.target.shared, true);
  assert.equal(result.target.safe, true);
  assert.equal(result.Match, Match);
  assert.equal(result.Ball, Ball);

  const models = getSimModels();
  assert.ok(models);
  assert.equal(models.dedicated, false);
  assert.equal(getSimDatabaseTargetInfo().safe, true);
});

test('waitForMongooseReady resolves immediately when connected and waits if connecting', async () => {
  const ready = await waitForMongooseReady(2000);
  assert.equal(ready.readyState, 1);

  // Verify waiting behavior using a temporary fake connection event emitter
  const origDesc = Object.getOwnPropertyDescriptor(mongoose, 'connection');
  const fakeConn = new EventEmitter();
  fakeConn.readyState = 2;
  fakeConn.host = 'fake-atlas.mongodb.net';
  fakeConn.name = 'krikbuzz_live';

  Object.defineProperty(mongoose, 'connection', {
    configurable: true,
    get: () => fakeConn,
  });

  try {
    const waitPromise = waitForMongooseReady(2000);
    setTimeout(() => {
      fakeConn.readyState = 1;
      fakeConn.emit('connected');
    }, 30);
    const resolved = await waitPromise;
    assert.equal(resolved, fakeConn);

    // Production getSimModels() allows shared Atlas krikbuzz_live when connected
    process.env.NODE_ENV = 'production';
    const prodModels = getSimModels();
    assert.ok(prodModels);
    assert.equal(prodModels.dedicated, false);
    assert.equal(prodModels.target.isAtlas, true);
    assert.equal(prodModels.target.isOriginalDb, true);
    assert.equal(prodModels.target.safe, true);

    // Disconnected state throws cleanly without dialing localhost
    fakeConn.readyState = 0;
    await assert.rejects(() => waitForMongooseReady(500), /not ready/i);
  } finally {
    if (origDesc) {
      Object.defineProperty(mongoose, 'connection', origDesc);
    } else {
      delete mongoose.connection;
    }
  }
});

test('SyncLockManager renew and release enforce token ownership and single active owner', async () => {
  const lm = new SyncLockManager(() => null);
  const first = await lm.acquire('krikbuzz:lock:test-sim', 5000);
  assert.equal(first.acquired, true);

  const second = await lm.acquire('krikbuzz:lock:test-sim', 5000);
  assert.equal(second.acquired, false);

  assert.equal(await lm.renew('krikbuzz:lock:test-sim', 'wrong-token', 5000, 'in-memory'), false);
  assert.equal(await lm.renew('krikbuzz:lock:test-sim', first.token, 5000, 'in-memory'), true);

  await lm.release('krikbuzz:lock:test-sim', 'wrong-token', 'in-memory');
  assert.equal((await lm.acquire('krikbuzz:lock:test-sim', 5000)).acquired, false);

  await lm.release('krikbuzz:lock:test-sim', first.token, 'in-memory');
  assert.equal((await lm.acquire('krikbuzz:lock:test-sim', 5000)).acquired, true);
});

test('all 3 schedulers start independently in production mode using shared connection and prevent duplicate runners/matches', async () => {
  process.env.NODE_ENV = 'production';
  process.env.IPL_SIM_MONGODB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_sim';
  delete process.env.IPL_SIM_ALLOW_PROD;

  // Start all 3 independently and confirm zero ECONNREFUSED and no BLOCKED_IN_PROD
  const [rIpl, rCwc, rTest] = await Promise.all([
    iplTournamentService.startTournament({ ballIntervalMs: 5000 }),
    cwc2027Service.startTournament({ ballIntervalMs: 5000 }),
    testMatchService.startTournament({ ballIntervalMs: 5000 }),
  ]);
  assert.equal(rIpl.status, 'RUNNING');
  assert.equal(rCwc.status, 'RUNNING');
  assert.equal(rTest.status, 'RUNNING');

  // Duplicate starts on same instance return ALREADY_RUNNING
  assert.equal((await iplTournamentService.startTournament({ ballIntervalMs: 5000 })).status, 'ALREADY_RUNNING');
  assert.equal((await cwc2027Service.startTournament({ ballIntervalMs: 5000 })).status, 'ALREADY_RUNNING');
  assert.equal((await testMatchService.startTournament({ ballIntervalMs: 5000 })).status, 'ALREADY_RUNNING');

  // Wait briefly for initial ticks to create Match docs & balls
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const [iplM, cwcM, testM] = await Promise.all([
      Match.findOne({ matchId: 'ipl2027-sim-m01' }).lean(),
      Match.findOne({ matchId: 'cwc2027-sim-t01' }).lean(),
      Match.findOne({ matchId: 'test2027-sim-m01' }).lean(),
    ]);
    if (iplM && cwcM && testM) break;
    await new Promise((r) => setTimeout(r, 80));
  }

  // Another instance trying to start with the SAME lockManager is SKIPPED
  const standbyIpl = new iplTournamentService.IplTournamentService();
  standbyIpl.lockManager = iplTournamentService.lockManager;
  const standbyRes = await standbyIpl.startTournament({ ballIntervalMs: 5000 });
  assert.equal(standbyRes.status, 'SKIPPED');

  // Verify createLiveMatchRecord preserves existing Match & Ball documents (never wipes/overwrites)
  const existingBallCount = await Ball.countDocuments({ matchId: 'ipl2027-sim-m01' });
  const existingDoc = await Match.findOne({ matchId: 'ipl2027-sim-m01' }).lean();
  const reused = await iplTournamentService.createLiveMatchRecord(
    {
      matchId: 'ipl2027-sim-m01',
      matchNumber: 1,
      stage: 'League',
      teamA: { teamId: 'ipl-csk', name: 'Chennai Super Kings', shortName: 'CSK' },
      teamB: { teamId: 'ipl-mi', name: 'Mumbai Indians', shortName: 'MI' },
      venue: 'Test',
      city: 'Test',
    },
    20
  );
  assert.equal(reused._id.toString(), existingDoc._id.toString());
  assert.equal(await Ball.countDocuments({ matchId: 'ipl2027-sim-m01' }), existingBallCount);

  // Releasing lock via stopAndReleaseLock allows standby instance to acquire cleanly
  await Promise.all([
    iplTournamentService.stopAndReleaseLock(),
    cwc2027Service.stopAndReleaseLock(),
    testMatchService.stopAndReleaseLock(),
  ]);
  const failoverRes = await standbyIpl.startTournament({ ballIntervalMs: 5000 });
  assert.equal(failoverRes.status, 'RUNNING');
  await standbyIpl.stopAndReleaseLock();
});
