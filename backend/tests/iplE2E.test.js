const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const request = require('supertest');
const { WebSocket } = require('ws');

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_ipl_e2e_test';

const createApp = require('../src/app');
const { initWebSocketServer, closeWebSocketServer } = require('../src/sockets/wsServer');
const iplTournamentService = require('../src/services/iplTournamentService');
const Match = require('../src/models/Match');
const Ball = require('../src/models/Ball');
const { getTotalBallRuns } = require('../src/services/scoringEngine');

let httpServer;
let baseUrl;
let wsUrl;
let matchWsUrl;

test.before(async () => {
  process.env.JWT_SECRET = 'test_jwt_secret_for_ipl_e2e_suite_at_least_32_chars';
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();

  const app = createApp();
  httpServer = http.createServer(app);
  await initWebSocketServer(httpServer);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  baseUrl = `http://127.0.0.1:${port}`;
  wsUrl = `ws://127.0.0.1:${port}/ws?matchId=ipl-2027-sim`;
  matchWsUrl = `ws://127.0.0.1:${port}/ws?matchId=ipl2027-sim-m01`;
});

test.after(async () => {
  iplTournamentService.stopTimer();
  await closeWebSocketServer();
  if (httpServer) await new Promise((resolve) => httpServer.close(() => resolve()));
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('E2E Acceptance: real timer + real ws automatically runs M1 -> completes -> updates points -> starts M2', async () => {
  // Verify pre-init API contract for all IPL endpoints (teams, players, overview, points table, dev runner)
  const [preOv, teamsApi, playersApi, ptsApi, runnerApi] = await Promise.all([
    request(baseUrl).get('/api/ipl-sim/overview'),
    request(baseUrl).get('/api/cricket/ipl').query({ section: 'teams', season: '2027' }),
    request(baseUrl).get('/api/cricket/ipl').query({ section: 'players', season: '2027' }),
    request(baseUrl).get('/api/ipl-sim/points-table'),
    request(baseUrl).get('/api/ipl-sim/dev-runner/state'),
  ]);
  assert.equal(preOv.status, 200);
  assert.ok(preOv.body.schedulerHealth, 'pre-init overview includes schedulerHealth');
  assert.ok(preOv.body.databaseTarget, 'pre-init overview includes databaseTarget');
  assert.equal(preOv.body.liveMatchDetail, null, 'pre-init overview includes explicit liveMatchDetail: null');
  assert.equal(teamsApi.status, 200);
  assert.equal(teamsApi.body.teams.length, 10, 'IPL Teams API returns 10 franchises');
  assert.equal(playersApi.status, 200);
  assert.ok(playersApi.body.players.length >= 100, 'IPL Players API returns page of verified squad players');
  assert.equal(playersApi.body.counts.players, 249, 'IPL Players API reports all 249 verified squad players');
  assert.equal(ptsApi.status, 200);
  assert.equal(ptsApi.body.standings.length, 10, 'IPL Points Table API returns 10 franchises');
  assert.equal(runnerApi.status, 200);

  // Seed generic dummy demo match to assert public IPL listing excludes it while bare contract keeps it
  await Match.create({
    matchId: 'demo',
    title: 'Mumbai Mavericks vs Bengaluru Royals',
    status: 'LIVE',
    teams: {
      teamA: 'Mumbai Mavericks',
      teamB: 'Bengaluru Royals',
      batting: 'Mumbai Mavericks',
      bowling: 'Bengaluru Royals',
    },
  });

  const events = [];
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  ws.on('message', (raw) => {
    try {
      events.push(JSON.parse(String(raw)));
    } catch {
      // ignore
    }
  });

  // Also subscribe directly to the Match Centre room for Match 1
  const matchEvents = [];
  const matchWs = new WebSocket(matchWsUrl);
  await new Promise((resolve, reject) => {
    matchWs.once('open', resolve);
    matchWs.once('error', reject);
  });
  matchWs.on('message', (raw) => {
    try {
      matchEvents.push(JSON.parse(String(raw)));
    } catch {
      // ignore
    }
  });

  // Start REAL background timer (no manual stepOnce calls!)
  const startRes = await iplTournamentService.startTournament({
    ballIntervalMs: 25,
    minIntervalMs: 10,
    maxOvers: 2,
    allowFutureOverride: true,
    autoProgress: true,
  });
  assert.equal(startRes.status, 'RUNNING');

  // Wait up to 20s until M1 completes AND M2 generates at least 2 balls automatically
  const deadline = Date.now() + 20000;
  let m1Completed = false;
  let m2BallCount = 0;
  while (Date.now() < deadline) {
    m1Completed = events.some((e) => e.type === 'match_completed' && e.matchId === 'ipl2027-sim-m01');
    m2BallCount = await Ball.countDocuments({ matchId: 'ipl2027-sim-m02' });
    if (m1Completed && m2BallCount >= 2) break;
    await new Promise((r) => setTimeout(r, 80));
  }

  await iplTournamentService.pauseSimulation();
  ws.close();
  matchWs.close();

  // Verify public IPL match filter excludes generic demo / ind-aus-t20 / state doc
  const iplMatchesRes = await request(baseUrl).get('/api/matches').query({ category: 'ipl' });
  assert.equal(iplMatchesRes.status, 200);
  const iplIds = iplMatchesRes.body.matches.map((m) => m.matchId);
  assert.ok(!iplIds.includes('demo'), 'category=ipl must exclude generic demo match');
  assert.ok(!iplIds.includes('ind-aus-t20'), 'category=ipl must exclude ind-aus-t20');
  assert.ok(!iplIds.includes('ipl-2027-sim-state'), 'category=ipl must exclude internal state doc');
  assert.ok(iplIds.includes('ipl2027-sim-m01'), 'category=ipl must include IPL Match 1');

  // Verify bare GET /api/matches contract still preserves demo match
  const allMatchesRes = await request(baseUrl).get('/api/matches');
  assert.equal(allMatchesRes.status, 200);
  assert.ok(allMatchesRes.body.matches.some((m) => m.matchId === 'demo'), 'bare GET /api/matches keeps fixed contract');

  // Verify Match Centre direct WebSocket room received live ball frames with score metadata
  const directBallFrames = matchEvents.filter((e) => e.type === 'ball');
  assert.ok(directBallFrames.length >= 1, 'Match Centre WS room must receive live ball frames');
  assert.equal(typeof directBallFrames[0].totalRuns, 'number', 'Direct ball frame must include totalRuns');
  assert.equal(typeof directBallFrames[0].oversDisplay, 'string', 'Direct ball frame must include oversDisplay');

  assert.ok(m1Completed, 'Match 1 must complete automatically via real timer');
  assert.ok(m2BallCount >= 2, `Match 2 must start automatically and generate balls (got ${m2BallCount})`);

  const ovRes = await request(baseUrl).get('/api/ipl-sim/overview');
  assert.equal(ovRes.status, 200);
  const ov = ovRes.body;

  // All 70 league fixtures stay visible in strictly ordered day-wise schedule
  const fxRes = await request(baseUrl).get('/api/ipl-sim/fixtures').query({ stage: 'league' });
  assert.equal(fxRes.body.fixtures.length, 70);
  for (let i = 1; i < fxRes.body.fixtures.length; i += 1) {
    const prevT = new Date(fxRes.body.fixtures[i - 1].scheduledAt).getTime();
    const currT = new Date(fxRes.body.fixtures[i].scheduledAt).getTime();
    assert.ok(currT >= prevT, 'Fixtures must be sorted in non-decreasing scheduledAt order');
    if (currT === prevT) {
      assert.ok(
        fxRes.body.fixtures[i].matchNumber > fxRes.body.fixtures[i - 1].matchNumber,
        'Same-day fixtures must preserve ascending matchNumber order'
      );
    }
  }
  const uniqueDays = new Set(fxRes.body.fixtures.map((f) => String(f.scheduledAt).slice(0, 10)));
  assert.ok(uniqueDays.size >= 10, `Schedule must span multiple days (got ${uniqueDays.size})`);
  // Confirm Match 1 ran immediately despite having a future scheduledAt calendar date
  const m1FxCheck = fxRes.body.fixtures.find((f) => f.matchId === 'ipl2027-sim-m01');
  assert.ok(
    new Date(m1FxCheck.scheduledAt).getTime() > Date.now(),
    'Match 1 scheduledAt is in the future, proving scheduler did not wait for calendar date'
  );

  const m1Fx = fxRes.body.fixtures.find((f) => f.matchId === 'ipl2027-sim-m01');
  const m2Fx = fxRes.body.fixtures.find((f) => f.matchId === 'ipl2027-sim-m02');
  const liveFixtures = fxRes.body.fixtures.filter((f) => f.status === 'LIVE');

  assert.equal(m1Fx.status, 'COMPLETED');
  assert.equal(m2Fx.status, 'LIVE');
  assert.equal(liveFixtures.length, 1, 'Exactly ONE fixture may be LIVE at a time');
  assert.ok(m1Fx.simulationStartedAt, 'M1 simulationStartedAt recorded separately from scheduledAt');

  // Verify ball-by-ball integrity for M1
  const m1Balls = await Ball.find({ matchId: 'ipl2027-sim-m01' }).sort({ seq: 1 }).lean();
  const demoNames = new Set(['Aarav Sharma', 'Rohan Kulkarni', 'Sameer Rao', 'Aditya Kamath']);
  const m1Batsmen = new Set(m1Balls.map((b) => b.batsman));
  for (const dn of demoNames) {
    assert.ok(!m1Batsmen.has(dn), `IPL Match 1 must NOT use generic demo player ${dn}`);
  }
  const m1Seqs = m1Balls.map((b) => b.seq);
  assert.equal(new Set(m1Seqs).size, m1Seqs.length, 'Zero duplicate seqs in M1');
  const inn1Sum = m1Balls.filter((b) => b.innings === 1).reduce((s, b) => s + getTotalBallRuns(b), 0);
  const inn2Sum = m1Balls.filter((b) => b.innings === 2).reduce((s, b) => s + getTotalBallRuns(b), 0);
  assert.equal(inn1Sum, m1Fx.currentScore.scores[0].runs);
  assert.equal(inn2Sum, m1Fx.currentScore.scores[1].runs);

  // Verify Points Table updated after M1 completion (exactly 2 total played entries)
  assert.equal(ov.pointsTable.completedLeagueMatches, 1);
  assert.equal(ov.pointsTable.standings.reduce((s, r) => s + r.played, 0), 2);

  // Verify overview.liveMatchDetail exposes live Match Centre fields for Match 2
  assert.ok(ov.liveMatchDetail, 'overview must include liveMatchDetail while a match is LIVE');
  assert.equal(ov.liveMatchDetail.matchId, 'ipl2027-sim-m02');
  assert.ok(Array.isArray(ov.liveMatchDetail.currentBatters), 'liveMatchDetail includes currentBatters');
  assert.ok(ov.liveMatchDetail.currentBowler, 'liveMatchDetail includes currentBowler');
  assert.ok(Array.isArray(ov.liveMatchDetail.recentBalls) && ov.liveMatchDetail.recentBalls.length >= 1, 'liveMatchDetail includes recentBalls');
  assert.ok(ov.liveMatchDetail.lastCommentary, 'liveMatchDetail includes lastCommentary');

  // Verify backend restart recovery mid-Match-2 produces ZERO duplicate deliveries
  const m2BallsBefore = await Ball.find({ matchId: 'ipl2027-sim-m02' }).sort({ seq: 1 }).lean();
  const restartedService = new iplTournamentService.IplTournamentService();
  await restartedService.startTournament({
    ballIntervalMs: 25,
    minIntervalMs: 10,
    maxOvers: 2,
    allowFutureOverride: true,
    autoProgress: true,
  });
  const restartDeadline = Date.now() + 10000;
  let m2BallsAfter = m2BallsBefore;
  while (Date.now() < restartDeadline) {
    m2BallsAfter = await Ball.find({ matchId: 'ipl2027-sim-m02' }).sort({ seq: 1 }).lean();
    if (m2BallsAfter.length >= m2BallsBefore.length + 3) break;
    await new Promise((r) => setTimeout(r, 60));
  }
  await restartedService.pauseSimulation();

  const m2Seqs = m2BallsAfter.map((b) => b.seq);
  assert.ok(
    m2BallsAfter.length >= m2BallsBefore.length + 3,
    `Restarted service must continue generating M2 balls (before=${m2BallsBefore.length}, after=${m2BallsAfter.length})`
  );
  assert.equal(new Set(m2Seqs).size, m2Seqs.length, 'Restart must produce ZERO duplicate seqs');
  for (let i = 1; i < m2Seqs.length; i += 1) {
    assert.equal(m2Seqs[i], m2Seqs[i - 1] + 1, 'Restarted seq numbers must be strictly consecutive');
  }

  // Verify real WebSocket event stream delivered live events
  const eventTypes = new Set(events.map((e) => e.type));
  assert.ok(eventTypes.has('match_started'), 'WS received match_started');
  assert.ok(eventTypes.has('ball'), 'WS received ball');
  assert.ok(eventTypes.has('match_completed'), 'WS received match_completed');
  assert.ok(eventTypes.has('points_table_updated'), 'WS received points_table_updated');

  console.log('[E2E ACCEPTANCE]', JSON.stringify({
    firstMatchId: m1Fx.matchId,
    firstMatchScore: m1Fx.currentScore.summary,
    firstMatchResult: m1Fx.result.description,
    m1PersistedBalls: m1Balls.length,
    pointsTableCompletedLeague: ov.pointsTable.completedLeagueMatches,
    secondMatchId: m2Fx.matchId,
    secondMatchStatus: m2Fx.status,
    m2PersistedBallsBeforeRestart: m2BallsBefore.length,
    m2PersistedBallsAfterRestart: m2BallsAfter.length,
    restartDuplicates: m2Seqs.length - new Set(m2Seqs).size,
    liveFixturesCount: liveFixtures.length,
    wsEventsReceived: events.length,
    directMatchWsBallFrames: directBallFrames.length,
    iplPublicIds: iplIds,
  }));
});
