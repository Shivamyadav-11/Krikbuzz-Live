const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_fixtures_test';

const createApp = require('../src/app');
const Team = require('../src/models/Team');
const Competition = require('../src/models/Competition');
const Fixture = require('../src/models/Fixture');
const Match = require('../src/models/Match');
const SyncLog = require('../src/models/SyncLog');
const User = require('../src/models/User');
const {
  toIstDateString,
  formatIstDateTime,
  normalizeStatus,
  validateFixtureInput,
  buildDateRangeFilter,
} = require('../src/services/fixtureUtils');
const Official2027Provider = require('../src/services/providers/official2027Provider');
const CricketDataProvider = require('../src/services/providers/cricketDataProvider');
const { FixtureSyncService, SyncLockManager } = require('../src/services/fixtureSyncService');
const simulator = require('../src/services/simulator');

let app;
let adminToken;
let fanToken;
let syncService;

test.before(async () => {
  process.env.JWT_SECRET = 'test_jwt_secret_for_fixtures_suite_at_least_32_chars';
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();
  app = createApp();
  syncService = new FixtureSyncService();

  const adminRes = await request(app).post('/api/auth/signup').send({
    name: 'Fixture Admin',
    email: 'fixture-admin@test.local',
    password: 'Password123!',
  });
  await User.updateOne({ email: 'fixture-admin@test.local' }, { $set: { role: 'ADMIN' } });
  const adminLogin = await request(app).post('/api/auth/login').send({
    email: 'fixture-admin@test.local',
    password: 'Password123!',
  });
  adminToken = adminLogin.body.token || adminRes.body.token;

  const fanRes = await request(app).post('/api/auth/signup').send({
    name: 'Fixture Fan',
    email: 'fixture-fan@test.local',
    password: 'Password123!',
  });
  fanToken = fanRes.body.token;
});

test.after(async () => {
  simulator.stopAll();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('UTC to IST conversion handles same-day and midnight rollover accurately', () => {
  assert.equal(toIstDateString('2027-01-14T14:00:00Z'), '2027-01-14');
  assert.match(formatIstDateTime('2027-01-14T14:00:00Z', { startTimeConfirmed: true }), /7:30\s*pm\s*IST/i);
  assert.match(formatIstDateTime('2027-01-14T14:00:00Z', { startTimeConfirmed: false }), /Time TBC/);
  // 20:00 UTC = 01:30 AM NEXT DAY in IST (+05:30)
  assert.equal(toIstDateString('2027-01-14T20:00:00Z'), '2027-01-15');
});

test('validateFixtureInput strips fake scores from UPCOMING fixtures and rejects invalid dates', () => {
  const bad = validateFixtureInput({ competitionId: 'x', startTimeUtc: 'not-a-date' });
  assert.equal(bad.valid, false);

  const upcomingWithScore = validateFixtureInput({
    sourceId: 'test',
    sourceName: 'Test',
    competitionId: 'icc-cwc-2027',
    competitionName: 'CWC 2027',
    competitionCategory: 'INTERNATIONAL',
    season: '2027',
    teamA: { teamId: 'ind-men', name: 'India', shortName: 'IND' },
    teamB: { teamId: 'aus-men', name: 'Australia', shortName: 'AUS' },
    format: 'ODI',
    gender: 'MEN',
    venue: 'Newlands',
    country: 'South Africa',
    startTimeUtc: '2027-10-07T08:00:00Z',
    status: 'UPCOMING',
    liveVerified: true,
    currentScore: { runs: 250, wickets: 4 },
    result: { description: 'Fake win' },
  });
  assert.equal(upcomingWithScore.valid, true);
  assert.equal(upcomingWithScore.normalized.liveVerified, false);
  assert.equal(upcomingWithScore.normalized.currentScore, null);
  assert.equal(upcomingWithScore.normalized.result, null);
});

test('normalizeStatus maps provider statuses accurately and never guesses LIVE', () => {
  assert.equal(normalizeStatus('Match postponed due to weather'), 'POSTPONED');
  assert.equal(normalizeStatus('Match abandoned without a ball bowled'), 'ABANDONED');
  assert.equal(normalizeStatus('Innings Break'), 'INNINGS_BREAK');
  assert.equal(normalizeStatus('Day 2: Stumps'), 'STUMPS');
  assert.equal(normalizeStatus('India won by 5 wickets'), 'COMPLETED');
  assert.equal(normalizeStatus('Scheduled'), 'UPCOMING');
  assert.equal(normalizeStatus('unknown gibberish'), 'UPCOMING');
});

test('Official2027Provider syncs fixtures idempotently with zero duplicates', async () => {
  const provider = new Official2027Provider();
  const firstRun = await syncService.syncProvider(provider, { mode: 'upcoming', triggeredBy: 'test' });
  assert.equal(firstRun.status, 'SUCCESS');
  assert.ok(firstRun.stats.inserted >= 40, `Expected >=40 official fixtures, got ${firstRun.stats.inserted}`);

  const secondRun = await syncService.syncProvider(provider, { mode: 'upcoming', triggeredBy: 'test' });
  assert.equal(secondRun.status, 'SUCCESS');
  assert.equal(secondRun.stats.inserted, 0);
  assert.equal(secondRun.stats.duplicatesPrevented, firstRun.stats.inserted);

  const compCount = await Competition.countDocuments();
  const teamCount = await Team.countDocuments({ isPlaceholder: { $ne: true } });
  const pendingCount = await Competition.countDocuments({ scheduleStatus: 'PENDING' });
  assert.ok(compCount >= 15);
  assert.ok(teamCount >= 20);
  assert.ok(pendingCount >= 5);
});

test('API supports multiple matches on same date, Men/Women filter, pagination & date range', async () => {
  // Jan 23, 2027 has SA20 Saturday double-header + BBL Challenger (3 matches!)
  const jan23 = await request(app).get('/api/fixtures').query({ date: '2027-01-23' });
  assert.equal(jan23.status, 200);
  assert.ok(jan23.body.total >= 3, `Expected >=3 matches on 2027-01-23, got ${jan23.body.total}`);
  assert.equal(jan23.body.timezone, 'Asia/Kolkata');

  const womenOnly = await request(app).get('/api/fixtures').query({ gender: 'WOMEN' });
  assert.equal(womenOnly.status, 200);
  assert.ok(womenOnly.body.total >= 10);
  assert.ok(womenOnly.body.fixtures.every((f) => f.gender === 'WOMEN'));

  const page1 = await request(app).get('/api/fixtures').query({ page: 1, limit: 5 });
  assert.equal(page1.body.fixtures.length, 5);
  assert.ok(page1.body.totalPages > 2);

  const range = await request(app).get('/api/fixtures').query({ from: '2027-10-01', to: '2027-11-30' });
  assert.ok(range.body.total >= 10);
  assert.ok(range.body.fixtures.every((f) => f.competitionId === 'icc-cwc-2027'));

  const summary = await request(app).get('/api/fixtures/summary');
  assert.equal(summary.status, 200);
  assert.ok(summary.body.counts.totalFixtures >= 40);
  assert.ok(Array.isArray(summary.body.calendarByDate));
});

test('buildDateRangeFilter handles today/tomorrow/upcoming/live/completed views cleanly', () => {
  const now = new Date('2027-01-14T10:00:00Z');
  assert.deepEqual(buildDateRangeFilter({ view: 'today' }, now), { istDate: '2027-01-14' });
  assert.deepEqual(buildDateRangeFilter({ view: 'tomorrow' }, now), { istDate: '2027-01-15' });
  assert.ok(buildDateRangeFilter({ view: 'live' }, now).status.$in.includes('LIVE'));
  assert.ok(buildDateRangeFilter({ view: 'completed' }, now).status.$in.includes('COMPLETED'));
});

test('Live status updates, completed results, and rescheduled matches reconcile safely', async () => {
  const base = {
    sourceId: 'live-mock',
    sourceName: 'Live Mock',
    providerFixtureId: 'lm-100',
    competitionId: 'mock-series-2027',
    competitionName: 'Mock Series 2027',
    competitionCategory: 'INTERNATIONAL',
    season: '2027',
    teamA: { teamId: 'ind-men', name: 'India', shortName: 'IND' },
    teamB: { teamId: 'eng-men', name: 'England', shortName: 'ENG' },
    format: 'T20',
    gender: 'MEN',
    venue: 'Wankhede Stadium',
    city: 'Mumbai',
    country: 'India',
    startTimeUtc: '2027-04-01T14:00:00Z',
    startTimeConfirmed: true,
    status: 'UPCOMING',
  };
  const stats = { fetched: 0, validated: 0, inserted: 0, updated: 0, skipped: 0, duplicatesPrevented: 0, errors: 0 };
  await syncService.upsertFixture(base, stats, false);

  // Postpone
  await syncService.upsertFixture({ ...base, status: 'POSTPONED', statusNote: 'Rain' }, stats, false);
  let doc = await Fixture.findOne({ providerFixtureId: 'lm-100' }).lean();
  assert.equal(doc.status, 'POSTPONED');

  // Reschedule & go LIVE with verified score
  await syncService.upsertFixture({
    ...base,
    startTimeUtc: '2027-04-02T14:00:00Z',
    status: 'LIVE',
    liveVerified: true,
    currentScore: { summary: 'IND 145/3 (16.2)', runs: 145, wickets: 3, overs: 16.2 },
  }, stats, true);
  doc = await Fixture.findOne({ providerFixtureId: 'lm-100' }).lean();
  assert.equal(doc.status, 'LIVE');
  assert.equal(doc.istDate, '2027-04-02');
  assert.equal(doc.liveVerified, true);
  assert.equal(doc.currentScore.runs, 145);

  // Static UPCOMING sync must NOT wipe verified live score
  await syncService.upsertFixture({
    ...base,
    startTimeUtc: '2027-04-02T14:00:00Z',
    status: 'UPCOMING',
    liveVerified: false,
  }, stats, false);
  doc = await Fixture.findOne({ providerFixtureId: 'lm-100' }).lean();
  assert.equal(doc.status, 'LIVE');
  assert.equal(doc.currentScore.runs, 145);

  // Complete with result
  await syncService.upsertFixture({
    ...base,
    startTimeUtc: '2027-04-02T14:00:00Z',
    status: 'COMPLETED',
    liveVerified: true,
    result: { description: 'India won by 6 wickets' },
  }, stats, true);
  doc = await Fixture.findOne({ providerFixtureId: 'lm-100' }).lean();
  assert.equal(doc.status, 'COMPLETED');
  assert.equal(doc.result.description, 'India won by 6 wickets');
});

test('CricketDataProvider handles rate limits and provider failures safely', async () => {
  const provider = new CricketDataProvider({
    apiKey: 'dummy_test_key',
    dailyLimit: 1,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ status: 'success', data: [] }),
    }),
  });
  const first = await provider.fetchLiveMatches();
  assert.deepEqual(first, []);
  await assert.rejects(() => provider.fetchLiveMatches(), /rate limit/i);

  const failingProvider = new CricketDataProvider({
    apiKey: 'dummy_test_key',
    dailyLimit: 5,
    fetchImpl: async () => ({ ok: false, status: 503 }),
  });
  const res = await syncService.syncProvider(failingProvider, { mode: 'live', triggeredBy: 'test' });
  assert.equal(res.status, 'FAILED');
  const lastLog = await SyncLog.findOne({ sourceId: 'cricketdata-api' }).sort({ startedAt: -1 }).lean();
  assert.equal(lastLog.status, 'FAILED');
  assert.ok(!String(lastLog.errorSummary).includes('dummy_test_key'));
});

test('SyncLockManager falls back cleanly to in-memory when Redis is unavailable', async () => {
  const mgr = new SyncLockManager(() => null);
  const lock1 = await mgr.acquire('krikbuzz:lock:test', 5000);
  assert.equal(lock1.acquired, true);
  assert.equal(lock1.backend, 'in-memory');

  const lock2 = await mgr.acquire('krikbuzz:lock:test', 5000);
  assert.equal(lock2.acquired, false);

  await mgr.release('krikbuzz:lock:test', lock1.token, lock1.backend);
  const lock3 = await mgr.acquire('krikbuzz:lock:test', 5000);
  assert.equal(lock3.acquired, true);
  await mgr.release('krikbuzz:lock:test', lock3.token, lock3.backend);
});

test('Demo simulator is strictly isolated from real fixtures', async () => {
  const realFixture = await Fixture.findOne({ competitionId: 'icc-cwc-2027' }).lean();
  assert.equal(simulator.isAllowedDemoMatch(realFixture.fixtureId), false);
  assert.equal(simulator.startLoop(realFixture.fixtureId), false);

  await Match.create({
    matchId: realFixture.fixtureId,
    title: 'Real Fixture Guard Test',
    format: 'ODI',
    teams: { teamA: 'India', teamB: 'Australia', batting: 'India', bowling: 'Australia' },
    isDemo: false,
    sourceType: 'REAL',
  });

  const simAttempt = await request(app)
    .post(`/api/matches/${realFixture.fixtureId}/simulate`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ action: 'step' });
  assert.equal(simAttempt.status, 403);
  await assert.rejects(() => simulator.setMatchActive(realFixture.fixtureId, true), /isolation/i);
});

test('Admin fixture endpoints block FAN and unauthenticated users; allow ADMIN audit-logged edits', async () => {
  const unauth = await request(app).post('/api/admin/fixtures/sync').send({ mode: 'upcoming' });
  assert.equal(unauth.status, 401);

  const fanSync = await request(app)
    .post('/api/admin/fixtures/sync')
    .set('Authorization', `Bearer ${fanToken}`)
    .send({ mode: 'upcoming' });
  assert.equal(fanSync.status, 403);

  const sample = await Fixture.findOne({ competitionId: 'wpl-2027' }).lean();
  const fanEdit = await request(app)
    .patch(`/api/admin/fixtures/${sample.fixtureId}`)
    .set('Authorization', `Bearer ${fanToken}`)
    .send({ status: 'POSTPONED' });
  assert.equal(fanEdit.status, 403);

  const adminEdit = await request(app)
    .patch(`/api/admin/fixtures/${sample.fixtureId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ status: 'DELAYED', statusNote: 'Wet outfield', reason: 'Verified ground update' });
  assert.equal(adminEdit.status, 200);
  assert.equal(adminEdit.body.fixture.status, 'DELAYED');
  assert.equal(adminEdit.body.fixture.auditLog.length, 1);
  assert.equal(adminEdit.body.fixture.auditLog[0].actorEmail, 'fixture-admin@test.local');
});
