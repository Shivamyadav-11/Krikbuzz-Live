const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const request = require('supertest');
const { WebSocket } = require('ws');

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_test_sim_e2e';

const createApp = require('../src/app');
const { initWebSocketServer, closeWebSocketServer } = require('../src/sockets/wsServer');
const {
  generateTestSchedule,
  computeSeriesSummaries,
} = require('../src/services/testMatchScheduler');
const {
  deriveNextTestContext,
  computeTestMatchScorecard,
  getDayAndSession,
} = require('../src/services/testMatchEngine');
const testMatchService = require('../src/services/testMatchService');
const Ball = require('../src/models/Ball');

let httpServer;
let baseUrl;
let wsOrigin;

test.before(async () => {
  process.env.JWT_SECRET = 'test_jwt_secret_for_test_match_sim_32ch';
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();

  const app = createApp();
  httpServer = http.createServer(app);
  await initWebSocketServer(httpServer);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  baseUrl = `http://127.0.0.1:${port}`;
  wsOrigin = `ws://127.0.0.1:${port}`;
});

test.after(async () => {
  testMatchService.stopTimer();
  await closeWebSocketServer();
  if (httpServer) await new Promise((resolve) => httpServer.close(() => resolve()));
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

function mkBall(seq, innings, over, ball, runs, wickets = 0, batsman = 'Player A', bowler = 'Bowler X') {
  return {
    matchId: 't-rules',
    seq,
    innings,
    over,
    ball,
    displayOver: `${over - 1}.${ball}`,
    batsman,
    bowler,
    runs,
    wickets,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    isLegal: true,
    wicketType: wickets ? 'bowled' : null,
    dismissedBatter: wickets ? batsman : null,
  };
}

const dummyMatch = {
  matchId: 't-rules',
  teams: { teamA: 'India', teamB: 'Australia' },
  metadata: {
    lineups: {
      teamA: { batters: Array.from({ length: 11 }, (_, i) => `IND Bat ${i + 1}`), bowlers: ['Bumrah', 'Siraj', 'Shami', 'Ashwin', 'Jadeja'] },
      teamB: { batters: Array.from({ length: 11 }, (_, i) => `AUS Bat ${i + 1}`), bowlers: ['Cummins', 'Starc', 'Hazlewood', 'Lyon', 'Head'] },
    },
  },
};

test('Test schedule covers all 9 nations across 5 series (16 Tests) with official vs simulated labels', () => {
  const fixtures = generateTestSchedule();
  assert.equal(fixtures.length, 16);
  const teams = new Set(fixtures.flatMap((f) => [f.teamA.name, f.teamB.name]));
  for (const name of ['India', 'Australia', 'England', 'South Africa', 'New Zealand', 'Pakistan', 'Sri Lanka', 'Bangladesh', 'West Indies']) {
    assert.ok(teams.has(name), `Missing Test team: ${name}`);
  }
  const series = computeSeriesSummaries(fixtures);
  assert.equal(series.length, 5);
  assert.ok(fixtures.filter((f) => f.seriesId === 'bgt-2027').every((f) => f.officialDateVerified));
  assert.ok(fixtures.filter((f) => f.seriesId === 'sa-nz-test-2027').every((f) => f.fixtureClassification === 'SIMULATED_DEV_SCHEDULE'));
});

test('Day & Session calculation accurately tracks 90 overs/day across 5 days', () => {
  assert.deepEqual(
    { day: getDayAndSession(0).day, session: getDayAndSession(0).session },
    { day: 1, session: 'Morning Session' }
  );
  assert.equal(getDayAndSession(31 * 6).session, 'Afternoon Session');
  assert.equal(getDayAndSession(61 * 6).session, 'Evening Session');
  assert.equal(getDayAndSession(91 * 6).day, 2);
});

test('Follow-on triggers when Team A leads by >= 200 after 2 innings and yields innings victory', () => {
  const balls = [];
  let seq = 1;
  // Inn 1: India 300 all out (10 wickets)
  for (let w = 0; w < 10; w += 1) balls.push(mkBall(seq++, 1, 1 + w, 1, w === 0 ? 300 : 0, 1, `IND Bat ${w + 1}`, 'Cummins'));
  // Inn 2: Australia 80 all out (deficit = 220 >= 200 -> follow-on!)
  for (let w = 0; w < 10; w += 1) balls.push(mkBall(seq++, 2, 1 + w, 1, w === 0 ? 80 : 0, 1, `AUS Bat ${w + 1}`, 'Bumrah'));

  const ctx3 = deriveNextTestContext(dummyMatch, balls, { followOnMargin: 200 });
  assert.equal(ctx3.innings, 3);
  assert.equal(ctx3.followOn, true);
  assert.equal(ctx3.followOnTriggered, true);
  assert.equal(ctx3.battingTeam, 'Australia');

  // Inn 3: Australia 150 all out (combined 230 < 300 -> India wins by an innings and 70 runs!)
  for (let w = 0; w < 10; w += 1) balls.push(mkBall(seq++, 3, 1 + w, 1, w === 0 ? 150 : 0, 1, `AUS Bat ${w + 1}`, 'Ashwin'));
  const done = deriveNextTestContext(dummyMatch, balls, { followOn: true, followOnMargin: 200 });
  assert.equal(done.matchCompleted, true);
  assert.equal(done.outcome.resultType, 'WIN_BY_INNINGS');
  assert.equal(done.outcome.description, 'India won by an innings and 70 runs');
});

test('4-innings Test handles normal target chase, tie, draw, and declaration', () => {
  // Declaration in Inn 1 at 420 runs
  const decBalls = [mkBall(1, 1, 1, 1, 420, 0, 'IND Bat 1', 'Starc')];
  const afterDec = deriveNextTestContext(dummyMatch, decBalls, { declarationRuns: 420, enforceFollowOn: false });
  assert.equal(afterDec.innings, 2);
  assert.ok(afterDec.declaredInnings.includes(1));

  // Normal 4-innings tie: IND 200 & 100, AUS 150 & 150 -> Match tied
  const tieBalls = [];
  let s = 1;
  for (let w = 0; w < 10; w += 1) tieBalls.push(mkBall(s++, 1, w + 1, 1, w === 0 ? 200 : 0, 1));
  for (let w = 0; w < 10; w += 1) tieBalls.push(mkBall(s++, 2, w + 1, 1, w === 0 ? 150 : 0, 1));
  for (let w = 0; w < 10; w += 1) tieBalls.push(mkBall(s++, 3, w + 1, 1, w === 0 ? 100 : 0, 1));
  for (let w = 0; w < 10; w += 1) tieBalls.push(mkBall(s++, 4, w + 1, 1, w === 0 ? 150 : 0, 1));
  const tied = deriveNextTestContext(dummyMatch, tieBalls, { enforceFollowOn: false });
  assert.equal(tied.matchCompleted, true);
  assert.equal(tied.outcome.resultType, 'TIE');

  // Time expired draw
  const drawBalls = [mkBall(1, 1, 1, 1, 50, 0), mkBall(2, 1, 1, 2, 10, 0), mkBall(3, 1, 1, 3, 10, 0), mkBall(4, 1, 1, 4, 10, 0), mkBall(5, 1, 1, 5, 10, 0), mkBall(6, 1, 1, 6, 10, 0)];
  const drawn = deriveNextTestContext(dummyMatch, drawBalls, { oversPerDay: 1, maxDays: 1 });
  assert.equal(drawn.matchCompleted, true);
  assert.equal(drawn.outcome.resultType, 'DRAW');

  // Win by wickets in 4th innings
  const chaseBalls = tieBalls.slice(0, 30);
  chaseBalls.push(mkBall(31, 4, 1, 1, 151, 0));
  const wonWkts = deriveNextTestContext(dummyMatch, chaseBalls, { enforceFollowOn: false });
  assert.equal(wonWkts.matchCompleted, true);
  assert.equal(wonWkts.outcome.resultType, 'WIN_BY_WICKETS');
  assert.equal(wonWkts.outcome.description, 'Australia won by 10 wickets');

  // Scorecard reports exact 4 innings & FoW
  const sc = computeTestMatchScorecard({ ...dummyMatch, target: 151 }, tieBalls);
  assert.equal(sc.innings.length, 4);
  assert.equal(sc.innings[0].fallOfWickets.length, 10);
});

test('E2E: real timer + real ws runs Test 1 -> completes -> updates series -> starts Test 2 -> restart safe', async () => {
  const events = [];
  const ws = new WebSocket(`${wsOrigin}/ws?matchId=test-2027-sim`);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  ws.on('message', (raw) => events.push(JSON.parse(String(raw))));

  // Shortened declaration overs (2) & maxDays (2, 4 ov/day) so 4-innings E2E finishes quickly
  await testMatchService.startTournament({
    ballIntervalMs: 25,
    minIntervalMs: 10,
    declarationOvers: 2,
    declarationRuns: 50,
    oversPerDay: 4,
    maxDays: 2,
  });

  const deadline = Date.now() + 20000;
  let m1Done = false;
  let m2Balls = 0;
  while (Date.now() < deadline) {
    m1Done = events.some((e) => e.type === 'match_completed' && e.matchId === 'test2027-sim-m01');
    m2Balls = await Ball.countDocuments({ matchId: 'test2027-sim-m02' });
    if (m1Done && m2Balls >= 2) break;
    await new Promise((r) => setTimeout(r, 80));
  }
  await testMatchService.pauseSimulation();
  ws.close();

  assert.ok(m1Done, 'Test 1 must complete automatically');
  assert.ok(m2Balls >= 2, `Test 2 must auto-start and persist balls (got ${m2Balls})`);

  const ovRes = await request(baseUrl).get('/api/test-sim/overview');
  assert.equal(ovRes.status, 200);
  assert.equal(ovRes.body.progress.totalMatches, 16);
  assert.equal(ovRes.body.progress.completedMatches, 1);
  assert.equal(ovRes.body.progress.liveMatches, 1);
  assert.equal(ovRes.body.series[0].completedMatches, 1);

  // Confirm real player names (zero placeholder names)
  const m1Balls = await Ball.find({ matchId: 'test2027-sim-m01' }).sort({ seq: 1 }).lean();
  for (const b of m1Balls) {
    assert.ok(!/Slot\s+\d+|SS1|SS2|Player\s+\d+/i.test(b.batsman), `No placeholder batter: ${b.batsman}`);
    assert.ok(!/Slot\s+\d+|SS1|SS2|Player\s+\d+/i.test(b.bowler), `No placeholder bowler: ${b.bowler}`);
  }

  // Restart safety check on Test 2
  const before = await Ball.find({ matchId: 'test2027-sim-m02' }).sort({ seq: 1 }).lean();
  const restarted = new testMatchService.TestMatchService();
  await restarted.startTournament({ ballIntervalMs: 25, minIntervalMs: 10, declarationOvers: 2, declarationRuns: 50, oversPerDay: 4, maxDays: 2 });
  const rDeadline = Date.now() + 10000;
  let after = before;
  while (Date.now() < rDeadline) {
    after = await Ball.find({ matchId: 'test2027-sim-m02' }).sort({ seq: 1 }).lean();
    if (after.length >= before.length + 3) break;
    await new Promise((r) => setTimeout(r, 60));
  }
  await restarted.pauseSimulation();
  const seqs = after.map((b) => b.seq);
  assert.equal(new Set(seqs).size, seqs.length, 'Restart must produce 0 duplicate Test deliveries');
  console.log('[TEST E2E]', JSON.stringify({
    m1Balls: m1Balls.length,
    completedMatches: ovRes.body.progress.completedMatches,
    m2BeforeRestart: before.length,
    m2AfterRestart: after.length,
    restartDuplicates: seqs.length - new Set(seqs).size,
    series0Status: ovRes.body.series[0].statusLine,
    wsEventsReceived: events.length,
  }));
});
