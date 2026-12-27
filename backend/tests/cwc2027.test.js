const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const request = require('supertest');
const { WebSocket } = require('ws');

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_cwc_e2e_test';

const createApp = require('../src/app');
const { initWebSocketServer, closeWebSocketServer } = require('../src/sockets/wsServer');
const {
  generateCwc2027Schedule,
  resolveSuper7Qualifiers,
  calculateStandings,
  validateCwcFixture,
  isFixtureAllowedInPublicView,
  SUPER_SERIES_TEAMS,
  GROUP_A_TEAMS,
  GROUP_B_TEAMS,
} = require('../src/services/cwc2027Scheduler');
const cwc2027Service = require('../src/services/cwc2027Service');
const { getMaxOversPerBowler } = require('../src/services/scoringEngine');
const Match = require('../src/models/Match');
const Ball = require('../src/models/Ball');

let httpServer;
let baseUrl;
let wsOrigin;

test.before(async () => {
  process.env.JWT_SECRET = 'test_jwt_secret_for_cwc2027_suite_32chars';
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
  cwc2027Service.stopTimer();
  await closeWebSocketServer();
  if (httpServer) await new Promise((resolve) => httpServer.close(() => resolve()));
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('Men\'s T20 World Cup schedule uses 20-over T20 format and exact 12 teams (15 Group A + 15 Group B)', () => {
  assert.equal(getMaxOversPerBowler(20), 4);
  const fixtures = generateCwc2027Schedule();
  assert.equal(fixtures.length, 54);
  assert.equal(fixtures.filter((f) => f.stage === 'Super Series').length, 0);
  assert.ok(fixtures.every((f) => f.format === 'T20' && f.maxOvers === 20), 'Every World Cup fixture must be 20-over T20');
  assert.ok(fixtures.every((f) => f.competitionName === "Men's T20 World Cup"));

  const gaFixtures = fixtures.filter((f) => f.stage === 'Group Stage' && f.group === 'Group A');
  const gbFixtures = fixtures.filter((f) => f.stage === 'Group Stage' && f.group === 'Group B');
  assert.equal(gaFixtures.length, 15);
  assert.equal(gbFixtures.length, 15);
  assert.equal(fixtures.filter((f) => f.stage === 'Super 7').length, 21);
  assert.equal(fixtures.filter((f) => f.stage === 'Semi-Final 1').length, 1);
  assert.equal(fixtures.filter((f) => f.stage === 'Semi-Final 2').length, 1);
  assert.equal(fixtures.filter((f) => f.stage === 'Final').length, 1);

  assert.equal(SUPER_SERIES_TEAMS.length, 0);
  assert.deepEqual(
    GROUP_A_TEAMS.map((t) => t.name),
    ['India', 'Australia', 'Pakistan', 'Afghanistan', 'Zimbabwe', 'Ireland']
  );
  assert.deepEqual(
    GROUP_B_TEAMS.map((t) => t.name),
    ['New Zealand', 'South Africa', 'Sri Lanka', 'England', 'Bangladesh', 'United States']
  );

  const gaIds = new Set(GROUP_A_TEAMS.map((t) => t.teamId));
  const gbIds = new Set(GROUP_B_TEAMS.map((t) => t.teamId));
  const seenPairs = new Set();

  for (const fx of [...gaFixtures, ...gbFixtures]) {
    const check = validateCwcFixture(fx, { seenGroupPairs: seenPairs });
    assert.equal(check.valid, true, `Fixture ${fx.matchId} failed validation: ${check.reason}`);
    const targetSet = fx.group === 'Group A' ? gaIds : gbIds;
    assert.ok(targetSet.has(fx.teamA.teamId) && targetSet.has(fx.teamB.teamId));
    assert.ok(!['ned-men', 'sco-men', 'nep-men'].includes(fx.teamA.teamId));
    assert.ok(!['ned-men', 'sco-men', 'nep-men'].includes(fx.teamB.teamId));
  }
  assert.equal(seenPairs.size, 30, 'All 30 group-stage fixtures must be unique pairs');
});

test('validateCwcFixture rejects out-of-group, cross-group, and duplicate fixtures', () => {
  const ned = { teamId: 'ned-men', name: 'Netherlands', shortName: 'NED', isPlaceholder: false };
  const sco = { teamId: 'sco-men', name: 'Scotland', shortName: 'SCO', isPlaceholder: false };
  assert.equal(
    validateCwcFixture({ matchId: 'bad-1', stage: 'Super Series', group: 'Super Series', teamA: ned, teamB: sco }).valid,
    false
  );
  assert.equal(
    validateCwcFixture({ matchId: 'bad-2', stage: 'Group Stage', group: 'Group A', teamA: GROUP_A_TEAMS[0], teamB: GROUP_B_TEAMS[0] }).valid,
    false
  );
  const seen = new Set();
  const sample = { matchId: 'ok-1', stage: 'Group Stage', group: 'Group A', teamA: GROUP_A_TEAMS[0], teamB: GROUP_A_TEAMS[1] };
  assert.equal(validateCwcFixture(sample, { seenGroupPairs: seen }).valid, true);
  assert.equal(validateCwcFixture({ ...sample, matchId: 'dup-1' }, { seenGroupPairs: seen }).valid, false);
  assert.equal(isFixtureAllowedInPublicView({ stage: 'Super Series', teamA: ned, teamB: sco }), false);
});

test('Super 7 qualification picks top 3 from each group + best 4th placed team', () => {
  const mk = (id, pts, won, nrr) => ({
    teamId: id,
    name: id,
    shortName: id.toUpperCase(),
    points: pts,
    won,
    nrr,
  });
  const gA = [mk('a1', 10, 5, 1.5), mk('a2', 8, 4, 1.1), mk('a3', 6, 3, 0.5), mk('a4', 4, 2, 0.2), mk('a5', 2, 1, -0.5), mk('a6', 0, 0, -2.0)];
  const gB = [mk('b1', 10, 5, 1.4), mk('b2', 8, 4, 0.9), mk('b3', 6, 3, 0.4), mk('b4', 4, 2, 0.8), mk('b5', 2, 1, -0.6), mk('b6', 0, 0, -1.9)];
  const q = resolveSuper7Qualifiers(gA, gB);
  assert.deepEqual(q.map((t) => t.teamId), ['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'b4']);
});

test('T20 NRR uses full 20 overs when team is bowled out all-out', () => {
  const teams = [
    { teamId: 't1', name: 'T1', shortName: 'T1' },
    { teamId: 't2', name: 'T2', shortName: 'T2' },
  ];
  const done = [
    {
      status: 'COMPLETED',
      teamA: teams[0],
      teamB: teams[1],
      result: { winnerTeamId: 't1', isTie: false, noResult: false },
      currentScore: {
        scores: [
          { teamId: 't1', battingTeam: 'T1', runs: 180, wickets: 5, overs: '20.0' },
          { teamId: 't2', battingTeam: 'T2', runs: 120, wickets: 10, overs: '15.0' },
        ],
      },
    },
  ];
  const st = calculateStandings(teams, done, 20);
  // T1: 180/20 - 120/20 = +3.000 (T2 bowled out in 15 ov counted as 20 ov!)
  assert.equal(st[0].teamId, 't1');
  assert.equal(st[0].nrrDisplay, '+3.000');
  assert.equal(st[1].nrrDisplay, '-3.000');
});

test('E2E: real timer + real ws runs Group A G1 -> updates ONLY Group A -> starts Group B G2 -> preserves legacy records', async () => {
  // Seed a legacy out-of-group Netherlands vs Scotland match doc — must NOT be deleted or surfaced!
  await Match.create({
    matchId: 'cwc2027-sim-m01',
    title: 'Netherlands vs Scotland',
    format: 'ODI',
    venue: 'Namibia Cricket Ground',
    teams: { teamA: 'Netherlands', teamB: 'Scotland', teamAShort: 'NED', teamBShort: 'SCO', batting: 'Netherlands', bowling: 'Scotland' },
    status: 'LIVE',
    isDemo: true,
    sourceType: 'SIMULATED',
  });

  const events = [];
  const ws = new WebSocket(`${wsOrigin}/ws?matchId=cwc-2027-sim`);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  ws.on('message', (raw) => events.push(JSON.parse(String(raw))));

  await cwc2027Service.startTournament({ ballIntervalMs: 25, minIntervalMs: 10, maxOvers: 2 });

  const schedule = generateCwc2027Schedule();
  const firstMatchId = schedule[0].matchId;
  const secondMatchId = schedule[1].matchId;

  const deadline = Date.now() + 20000;
  let g1Done = false;
  let g2Balls = 0;
  while (Date.now() < deadline) {
    g1Done = events.some((e) => e.type === 'match_completed' && e.matchId === firstMatchId);
    g2Balls = await Ball.countDocuments({ matchId: secondMatchId });
    if (g1Done && g2Balls >= 2) break;
    await new Promise((r) => setTimeout(r, 80));
  }
  await cwc2027Service.pauseSimulation();
  ws.close();

  assert.ok(g1Done, `Group A Match 1 (${firstMatchId}) must complete automatically`);
  assert.ok(g2Balls >= 2, `Group B Match 2 (${secondMatchId}) must auto-start and persist balls (got ${g2Balls})`);

  // Legacy historical record must still exist in MongoDB untouched
  const legacyDoc = await Match.findOne({ matchId: 'cwc2027-sim-m01' }).lean();
  assert.ok(legacyDoc, 'Historical legacy match doc must NOT be deleted');

  const ovRes = await request(baseUrl).get('/api/cwc-2027/overview');
  assert.equal(ovRes.status, 200);
  assert.equal(ovRes.body.format, 'T20');
  assert.equal(ovRes.body.maxOvers, 2); // capped test run (< 20)
  assert.equal(ovRes.body.competitionName, "Men's T20 World Cup");
  assert.equal(ovRes.body.progress.totalMatches, 54);
  assert.equal(ovRes.body.progress.completedMatches, 1);
  assert.equal(ovRes.body.progress.liveMatches, 1);
  assert.equal(ovRes.body.standings.groupA.reduce((s, r) => s + r.played, 0), 2, 'Only Group A standings updated');
  assert.equal(ovRes.body.standings.groupB.reduce((s, r) => s + r.played, 0), 0, 'Group B unaffected by Group A result');
  assert.equal(ovRes.body.standings.superSeries.length, 0);

  const fxRes = await request(baseUrl).get('/api/cwc-2027/fixtures');
  assert.equal(fxRes.status, 200);
  assert.ok(fxRes.body.fixtures.every((f) => !['ned-men', 'sco-men', 'nep-men'].includes(f.teamA?.teamId)));
  assert.ok(fxRes.body.fixtures.every((f) => !['ned-men', 'sco-men', 'nep-men'].includes(f.teamB?.teamId)));

  // Restart recovery check on second match
  const before = await Ball.find({ matchId: secondMatchId }).sort({ seq: 1 }).lean();
  const restarted = new cwc2027Service.Cwc2027Service();
  await restarted.startTournament({ ballIntervalMs: 25, minIntervalMs: 10, maxOvers: 2 });
  const rDeadline = Date.now() + 10000;
  let after = before;
  while (Date.now() < rDeadline) {
    after = await Ball.find({ matchId: secondMatchId }).sort({ seq: 1 }).lean();
    if (after.length >= before.length + 3) break;
    await new Promise((r) => setTimeout(r, 60));
  }
  await restarted.pauseSimulation();
  const seqs = after.map((b) => b.seq);
  assert.equal(new Set(seqs).size, seqs.length, 'Restart must produce 0 duplicate CWC deliveries');
  assert.ok(after.length >= before.length + 3);

  const g1BallsList = await Ball.find({ matchId: firstMatchId }).sort({ seq: 1 }).lean();
  for (const b of g1BallsList) {
    assert.ok(!/Slot\s+\d+|SS1|SS2/i.test(b.batsman), `No placeholder batter allowed: ${b.batsman}`);
    assert.ok(!/Slot\s+\d+|SS1|SS2/i.test(b.bowler), `No placeholder bowler allowed: ${b.bowler}`);
  }
  console.log('[CWC E2E]', JSON.stringify({
    firstMatchId,
    g1PersistedBalls: g1BallsList.length,
    completedMatches: ovRes.body.progress.completedMatches,
    secondMatchId,
    g2BallsBeforeRestart: before.length,
    g2BallsAfterRestart: after.length,
    restartDuplicates: seqs.length - new Set(seqs).size,
    legacyDocPreserved: Boolean(legacyDoc),
    wsEventsReceived: events.length,
  }));
});
