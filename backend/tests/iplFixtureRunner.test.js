const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_ipl_runner_test';

const createApp = require('../src/app');
const Fixture = require('../src/models/Fixture');
const Match = require('../src/models/Match');
const Ball = require('../src/models/Ball');
const User = require('../src/models/User');
const { IplFixtureRunner, SIM_SCORE_LABEL } = require('../src/services/iplFixtureRunner');
const { getTotalBallRuns } = require('../src/services/scoringEngine');

let app;
let adminToken;
let fanToken;

function makeRng(seed = 202703) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test.before(async () => {
  process.env.JWT_SECRET = 'test_jwt_secret_for_fixture_runner_at_least_32_chars';
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();
  app = createApp();

  await request(app).post('/api/auth/signup').send({
    name: 'Runner Admin',
    email: 'runner-admin@test.local',
    password: 'Password123!',
  });
  await User.updateOne({ email: 'runner-admin@test.local' }, { $set: { role: 'ADMIN' } });
  const login = await request(app).post('/api/auth/login').send({
    email: 'runner-admin@test.local',
    password: 'Password123!',
  });
  adminToken = login.body.token;

  const fan = await request(app).post('/api/auth/signup').send({
    name: 'Runner Fan',
    email: 'runner-fan@test.local',
    password: 'Password123!',
  });
  fanToken = fan.body.token;

  // Seed 3 consecutive IPL 2027 Fixture records in the EXISTING Fixture collection
  await Fixture.create([
    {
      fixtureId: 'ipl-2027-m01',
      sourceId: 'isolated-test',
      dedupeKey: 'runner-ipl-m01',
      competitionId: 'ipl-2027',
      competitionName: 'Indian Premier League 2027',
      competitionCategory: 'FRANCHISE',
      competitionType: 'IPL',
      season: '2027',
      stage: 'League',
      matchNumber: 'Match 1',
      teamA: { teamId: 'ipl-rcb', name: 'Royal Challengers Bengaluru', shortName: 'RCB' },
      teamB: { teamId: 'ipl-csk', name: 'Chennai Super Kings', shortName: 'CSK' },
      format: 'T20',
      gender: 'MEN',
      venue: 'M. Chinnaswamy Stadium',
      city: 'Bengaluru',
      country: 'India',
      startTimeUtc: new Date('2027-03-27T14:00:00Z'),
      istDate: '2027-03-27',
      startTimeConfirmed: false,
      status: 'UPCOMING',
      sourceName: 'Isolated Test Fixture',
    },
    {
      fixtureId: 'ipl-2027-m02',
      sourceId: 'isolated-test',
      dedupeKey: 'runner-ipl-m02',
      competitionId: 'ipl-2027',
      competitionName: 'Indian Premier League 2027',
      competitionCategory: 'FRANCHISE',
      competitionType: 'IPL',
      season: '2027',
      stage: 'League',
      matchNumber: 'Match 2',
      teamA: { teamId: 'ipl-mi', name: 'Mumbai Indians', shortName: 'MI' },
      teamB: { teamId: 'ipl-kkr', name: 'Kolkata Knight Riders', shortName: 'KKR' },
      format: 'T20',
      gender: 'MEN',
      venue: 'Wankhede Stadium',
      city: 'Mumbai',
      country: 'India',
      startTimeUtc: new Date('2027-03-28T14:00:00Z'),
      istDate: '2027-03-28',
      startTimeConfirmed: false,
      status: 'UPCOMING',
      sourceName: 'Isolated Test Fixture',
    },
    {
      fixtureId: 'ipl-2027-m03',
      sourceId: 'isolated-test',
      dedupeKey: 'runner-ipl-m03',
      competitionId: 'ipl-2027',
      competitionName: 'Indian Premier League 2027',
      competitionCategory: 'FRANCHISE',
      competitionType: 'IPL',
      season: '2027',
      stage: 'League',
      matchNumber: 'Match 3',
      teamA: { teamId: 'ipl-srh', name: 'Sunrisers Hyderabad', shortName: 'SRH' },
      teamB: { teamId: 'ipl-rr', name: 'Rajasthan Royals', shortName: 'RR' },
      format: 'T20',
      gender: 'MEN',
      venue: 'Rajiv Gandhi Stadium',
      city: 'Hyderabad',
      country: 'India',
      startTimeUtc: new Date('2027-03-29T14:00:00Z'),
      istDate: '2027-03-29',
      startTimeConfirmed: false,
      status: 'UPCOMING',
      sourceName: 'Isolated Test Fixture',
    },
  ]);
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('Atlas safety guard refuses running dev simulation against mongodb+srv:// / mongodb.net', () => {
  const runner = new IplFixtureRunner();
  assert.throws(
    () => runner.assertSafeDatabaseTarget('mongodb+srv://user:pass@cluster.mongodb.net/krikbuzz_live'),
    /Atlas/i
  );
});

test('3 consecutive Calendar Fixtures execute sequentially with ball-by-ball scoring, restart recovery, and live Points Table', async () => {
  const rng = makeRng(2027);
  const runner = new IplFixtureRunner();
  runner.state.maxOvers = 5; // fast realistic innings for test verification

  // 1. Calendar displays all 3 fixtures before start
  const cal = await request(app).get('/api/cricket/ipl').query({ section: 'matches', season: '2027' });
  assert.equal(cal.status, 200);
  assert.equal(cal.body.matches.length, 3);

  // 2. Without future-date override, runner waits cleanly (does NOT start future official fixtures!)
  const waited = await runner.claimAndStartNextFixture({ allowFutureOverride: false });
  assert.equal(waited.status, 'WAITING_FOR_SCHEDULED_DATE');

  // 3. Enable dev override & step 2 balls of Match 1
  runner.state.allowFutureOverride = true;
  const b1 = await runner.stepOnce(rng);
  assert.equal(b1.status, 'BALL');
  assert.equal(b1.fixtureId, 'ipl-2027-m01');
  assert.equal(b1.ball.seq, 1);

  // Verify Match 2 & Match 3 remain UPCOMING while Match 1 is LIVE
  assert.equal((await Fixture.findOne({ fixtureId: 'ipl-2027-m01' }).lean()).status, 'LIVE');
  assert.equal((await Fixture.findOne({ fixtureId: 'ipl-2027-m02' }).lean()).status, 'UPCOMING');
  assert.equal((await Fixture.findOne({ fixtureId: 'ipl-2027-m03' }).lean()).status, 'UPCOMING');

  // 4. Restart recovery: fresh runner instance resumes Match 1 at seq 2 with ZERO duplicates!
  const recovered = new IplFixtureRunner();
  recovered.state.maxOvers = 5;
  recovered.state.allowFutureOverride = true;
  const b2 = await recovered.stepOnce(rng);
  assert.equal(b2.fixtureId, 'ipl-2027-m01');
  assert.equal(b2.ball.seq, 2);

  // 5. Complete Match 1 -> verify result, official date preserved, Points Table updated
  const res1 = await recovered.simulateSingleFixtureToCompletion(rng);
  assert.equal(res1.status, 'COMPLETED');
  assert.equal(res1.fixture.fixtureId, 'ipl-2027-m01');
  assert.equal(res1.fixture.statusNote, SIM_SCORE_LABEL);
  assert.equal(res1.fixture.istDate, '2027-03-27'); // official date untouched!
  assert.equal(res1.fixture.venue, 'M. Chinnaswamy Stadium'); // official venue untouched!

  const m1Balls = await Ball.find({ matchId: 'ipl-2027-m01' }).sort({ seq: 1 }).lean();
  const m1Seqs = m1Balls.map((b) => b.seq);
  assert.equal(new Set(m1Seqs).size, m1Seqs.length, 'No duplicate Ball seqs in Match 1');
  const m1Inn1Runs = m1Balls.filter((b) => b.innings === 1).reduce((s, b) => s + getTotalBallRuns(b), 0);
  const m1Inn2Runs = m1Balls.filter((b) => b.innings === 2).reduce((s, b) => s + getTotalBallRuns(b), 0);
  assert.equal(m1Inn1Runs, res1.fixture.currentScore.scores[0].runs);
  assert.equal(m1Inn2Runs, res1.fixture.currentScore.scores[1].runs);

  // Points table via real API reflects Match 1 (total played = 2)
  const pts1 = await request(app).get('/api/cricket/ipl/points-table').query({ season: '2027' });
  assert.equal(pts1.status, 200);
  assert.equal(pts1.body.completedMatchesCount, 1);
  assert.equal(pts1.body.standings.reduce((s, r) => s + r.played, 0), 2);

  // 6. Match 2 starts ONLY after Match 1 completed & updates Points Table (4 played)
  const res2 = await recovered.simulateSingleFixtureToCompletion(rng);
  assert.equal(res2.status, 'COMPLETED');
  assert.equal(res2.fixture.fixtureId, 'ipl-2027-m02');
  const pts2 = await request(app).get('/api/cricket/ipl/points-table').query({ season: '2027' });
  assert.equal(pts2.body.completedMatchesCount, 2);
  assert.equal(pts2.body.standings.reduce((s, r) => s + r.played, 0), 4);

  // 7. Match 3 starts ONLY after Match 2 completed & updates Points Table (6 played)
  const res3 = await recovered.simulateSingleFixtureToCompletion(rng);
  assert.equal(res3.status, 'COMPLETED');
  assert.equal(res3.fixture.fixtureId, 'ipl-2027-m03');
  const pts3 = await request(app).get('/api/cricket/ipl/points-table').query({ season: '2027' });
  assert.equal(pts3.body.completedMatchesCount, 3);
  assert.equal(pts3.body.standings.reduce((s, r) => s + r.played, 0), 6);

  // 8. No more eligible fixtures & zero duplicate Match docs
  const done = await recovered.claimAndStartNextFixture({ allowFutureOverride: true });
  assert.equal(done.status, 'NO_ELIGIBLE_FIXTURES');
  assert.equal(await Match.countDocuments({ matchId: /^ipl-2027-m0/ }), 3);
});

test('Dev runner admin routes enforce RBAC', async () => {
  const routes = [
    '/api/ipl-sim/dev-runner/start',
    '/api/ipl-sim/dev-runner/pause',
    '/api/ipl-sim/dev-runner/resume',
    '/api/ipl-sim/dev-runner/next-match',
    '/api/ipl-sim/dev-runner/stop',
  ];
  for (const url of routes) {
    assert.equal((await request(app).post(url)).status, 401);
    assert.equal((await request(app).post(url).set('Authorization', `Bearer ${fanToken}`)).status, 403);
  }
  const st = await request(app).get('/api/ipl-sim/dev-runner/state');
  assert.equal(st.status, 200);
  assert.equal(st.body.label, SIM_SCORE_LABEL);
});
