const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_ipl_sim_test';

const createApp = require('../src/app');
const Match = require('../src/models/Match');
const Ball = require('../src/models/Ball');
const Fixture = require('../src/models/Fixture');
const User = require('../src/models/User');
const {
  SIM_LABEL,
  generateIpl2027SimSchedule,
  validateLeagueSchedule,
  buildLineupFromVerifiedSquad,
} = require('../src/services/iplTournamentScheduler');
const iplTournamentService = require('../src/services/iplTournamentService');
const { getTotalBallRuns } = require('../src/services/scoringEngine');

let app;
let adminToken;
let fanToken;

function makeSeededRng(seed = 2027) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test.before(async () => {
  process.env.JWT_SECRET = 'test_jwt_secret_for_ipl_sim_suite_at_least_32_chars';
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();
  app = createApp();

  await request(app).post('/api/auth/signup').send({
    name: 'Sim Admin',
    email: 'ipl-sim-admin@test.local',
    password: 'Password123!',
  });
  await User.updateOne({ email: 'ipl-sim-admin@test.local' }, { $set: { role: 'ADMIN' } });
  const login = await request(app).post('/api/auth/login').send({
    email: 'ipl-sim-admin@test.local',
    password: 'Password123!',
  });
  adminToken = login.body.token;

  const fan = await request(app).post('/api/auth/signup').send({
    name: 'Sim Fan',
    email: 'ipl-sim-fan@test.local',
    password: 'Password123!',
  });
  fanToken = fan.body.token;
});

test.after(async () => {
  iplTournamentService.stopTimer();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('scheduler generates 70 balanced league matches with exactly 14 per franchise and zero duplicates', () => {
  const { fixtures, validation } = generateIpl2027SimSchedule();
  assert.equal(validation.valid, true);
  assert.equal(fixtures.length, 70);

  for (const [teamId, count] of Object.entries(validation.matchesPerTeam)) {
    assert.equal(count, 14, `${teamId} expected 14 league matches, got ${count}`);
  }

  for (const fx of fixtures) {
    assert.notEqual(fx.teamA.teamId, fx.teamB.teamId);
    assert.equal(fx.dataClassification, 'SIMULATED');
    assert.equal(fx.label, SIM_LABEL);
    assert.equal(fx.isDemo, true);
  }

  // Validator rejects incomplete squad rather than inventing players
  assert.throws(() => buildLineupFromVerifiedSquad({ name: 'Incomplete', players: [{ fullName: 'A', role: 'BATTER' }] }));

  // Validator catches self-matches
  const bad = [...fixtures];
  bad[0] = { ...bad[0], teamB: bad[0].teamA };
  assert.equal(validateLeagueSchedule(bad).valid, false);
});

test('Super Over resolves a tied playoff match using scoringEngine', () => {
  const rng = makeSeededRng(42);
  const so = iplTournamentService.runSuperOver(
    {
      matchId: 'ipl2027-sim-q1-test',
      teamA: { teamId: 'ipl-csk', name: 'Chennai Super Kings', shortName: 'CSK' },
      teamB: { teamId: 'ipl-mi', name: 'Mumbai Indians', shortName: 'MI' },
    },
    rng
  );
  assert.ok(so.winner && so.loser);
  assert.notEqual(so.winner.teamId, so.loser.teamId);
  assert.match(so.summary, /Super Over/i);
});

test('Full 74-match tournament simulation (70 league + 4 playoffs) produces exact standings, bracket, champion & caps', async () => {
  const rng = makeSeededRng(1337);
  const ov = await iplTournamentService.simulateFullTournamentToCompletion(rng);

  assert.equal(ov.tournamentStatus, 'COMPLETED');
  assert.equal(ov.label, SIM_LABEL);
  assert.equal(ov.progress.totalLeague, 70);
  assert.equal(ov.progress.completedLeague, 70);
  assert.equal(ov.progress.totalPlayoffs, 4);
  assert.equal(ov.progress.completedPlayoffs, 4);

  // Verify points table invariants (excluding playoff matches!)
  const standings = ov.pointsTable.standings;
  assert.equal(standings.length, 10);
  let totalPlayed = 0;
  for (const row of standings) {
    assert.equal(row.played, 14, `${row.shortName} must play 14 league matches`);
    assert.equal(row.won + row.lost + row.tied + row.noResult, 14);
    assert.equal(row.points, row.won * 2 + row.tied + row.noResult);
    totalPlayed += row.played;
  }
  assert.equal(totalPlayed, 140);

  // Verify top 4 qualified
  const top4Ids = standings.slice(0, 4).map((r) => r.teamId);
  for (const row of standings.slice(0, 4)) assert.equal(row.qualified, true);
  for (const row of standings.slice(4)) assert.equal(row.qualified, false);

  // Verify exact playoff bracket rules
  const q1 = ov.playoffs.find((p) => p.matchId === 'ipl2027-sim-q1');
  const el = ov.playoffs.find((p) => p.matchId === 'ipl2027-sim-el');
  const q2 = ov.playoffs.find((p) => p.matchId === 'ipl2027-sim-q2');
  const fin = ov.playoffs.find((p) => p.matchId === 'ipl2027-sim-final');

  assert.deepEqual([q1.teamA.teamId, q1.teamB.teamId], [top4Ids[0], top4Ids[1]]);
  assert.deepEqual([el.teamA.teamId, el.teamB.teamId], [top4Ids[2], top4Ids[3]]);

  const elLoserId = el.result.loserTeamId;
  const q1LoserId = q1.result.loserTeamId;
  const elWinnerId = el.result.winnerTeamId;
  const q1WinnerId = q1.result.winnerTeamId;

  // Eliminator loser MUST NOT appear in Q2 or Final
  assert.ok(![q2.teamA.teamId, q2.teamB.teamId].includes(elLoserId));
  assert.ok(![fin.teamA.teamId, fin.teamB.teamId].includes(elLoserId));

  // Q2 is Q1 loser vs EL winner
  assert.deepEqual([q2.teamA.teamId, q2.teamB.teamId].sort(), [q1LoserId, elWinnerId].sort());
  // Final is Q1 winner vs Q2 winner
  assert.deepEqual([fin.teamA.teamId, fin.teamB.teamId].sort(), [q1WinnerId, q2.result.winnerTeamId].sort());

  // Champion & Runner-up declared
  assert.equal(ov.champion.teamId, fin.result.winnerTeamId);
  assert.equal(ov.runnerUp.teamId, fin.result.loserTeamId);
  assert.ok(ov.orangeCap.length > 0 && ov.orangeCap[0].runs > 0);
  assert.ok(ov.purpleCap.length > 0 && ov.purpleCap[0].wickets > 0);

  // Verify ball-by-ball runs strictly equal stored Final scorecard runs!
  const finalBalls = await Ball.find({ matchId: 'ipl2027-sim-final' }).lean();
  const inn1Sum = finalBalls.filter((b) => b.innings === 1).reduce((s, b) => s + getTotalBallRuns(b), 0);
  const inn2Sum = finalBalls.filter((b) => b.innings === 2).reduce((s, b) => s + getTotalBallRuns(b), 0);
  assert.equal(inn1Sum, fin.currentScore.scores[0].runs);
  assert.equal(inn2Sum, fin.currentScore.scores[1].runs);

  // Strict isolation: ZERO simulated fixtures leaked into official Fixture collection or official IPL points table
  assert.equal(await Fixture.countDocuments(), 0);
  const realPts = await request(app).get('/api/cricket/ipl/points-table').query({ season: '2027' });
  assert.equal(realPts.body.hasMatches, false);
});

test('Admin simulation controls enforce RBAC, reset confirmation, pause/resume, and prevent double starts', async () => {
  const routes = [
    ['post', '/api/ipl-sim/start'],
    ['post', '/api/ipl-sim/pause'],
    ['post', '/api/ipl-sim/resume'],
    ['post', '/api/ipl-sim/next-match'],
    ['put', '/api/ipl-sim/interval'],
    ['post', '/api/ipl-sim/reset'],
  ];

  for (const [method, url] of routes) {
    const unauth = await request(app)[method](url);
    assert.equal(unauth.status, 401);
    const fan = await request(app)[method](url).set('Authorization', `Bearer ${fanToken}`);
    assert.equal(fan.status, 403);
  }

  // Reset requires explicit confirm: true
  const noConfirm = await request(app).post('/api/ipl-sim/reset').set('Authorization', `Bearer ${adminToken}`).send({});
  assert.equal(noConfirm.body.status, 'CONFIRMATION_REQUIRED');

  const reset = await request(app).post('/api/ipl-sim/reset').set('Authorization', `Bearer ${adminToken}`).send({ confirm: true });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.status, 'RESET');
  assert.equal(reset.body.totalLeagueMatches, 70);

  // Test explicit future-date gating BEFORE starting auto simulation!
  await iplTournamentService.saveState({ allowFutureOverride: false });
  const waited = await iplTournamentService.stepOnce();
  assert.equal(waited.status, 'WAITING_FOR_SCHEDULED_DATE');

  // Re-enable default simulation mode (allowFutureOverride: true) -> Match 1 starts IMMEDIATELY!
  await iplTournamentService.saveState({ allowFutureOverride: true });
  const started = await request(app).post('/api/ipl-sim/next-match').set('Authorization', `Bearer ${adminToken}`).send({});
  assert.equal(started.status, 200);
  assert.equal(started.body.status, 'STARTED');
  assert.equal(started.body.matchId, 'ipl2027-sim-m01');

  // Start & double-start prevention (pause cleanly afterwards)
  const s1 = await request(app).post('/api/ipl-sim/start').set('Authorization', `Bearer ${adminToken}`).send({ ballIntervalMs: 5000 });
  assert.equal(s1.body.status, 'RUNNING');
  const s2 = await request(app).post('/api/ipl-sim/start').set('Authorization', `Bearer ${adminToken}`).send({ ballIntervalMs: 5000 });
  assert.equal(s2.body.status, 'ALREADY_RUNNING');

  const p = await request(app).post('/api/ipl-sim/pause').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(p.body.status, 'PAUSED');

  // Auto-progression toggle
  const apOff = await request(app).put('/api/ipl-sim/auto-progress').set('Authorization', `Bearer ${adminToken}`).send({ enabled: false });
  assert.equal(apOff.status, 200);
  assert.equal(apOff.body.autoProgress, false);

  // Wait briefly for initial immediate tick to settle before checking deterministic seq
  await new Promise((r) => setTimeout(r, 200));

  // Confirm schedulerHealth exposes currentMatchId, queuePosition, lastBallTimestamp, and Atlas guard
  const healthOv = await request(app).get('/api/ipl-sim/overview');
  assert.equal(healthOv.body.tournamentStatus, 'PAUSED');
  assert.equal(healthOv.body.schedulerHealth.currentMatchId, 'ipl2027-sim-m01');
  assert.equal(healthOv.body.schedulerHealth.queuePosition, 1);
  assert.ok(healthOv.body.schedulerHealth.lastBallTimestamp);
  assert.throws(
    () => iplTournamentService.assertSafeDatabaseTarget('mongodb+srv://u:p@cluster.mongodb.net/krikbuzz_live'),
    /Atlas/i
  );

  // Confirm Match 1 LIVE has simulationStartedAt separate from future scheduledAt & only 1 match LIVE
  const fxList = await request(app).get('/api/ipl-sim/fixtures').query({ stage: 'league' });
  const liveCount = fxList.body.fixtures.filter((f) => f.status === 'LIVE').length;
  assert.equal(liveCount, 1);
  assert.ok(fxList.body.fixtures[0].simulationStartedAt);
  assert.equal(fxList.body.fixtures[0].fixtureClassification, 'SIMULATED_FIXTURE');
  assert.equal(fxList.body.fixtures[1].status, 'SCHEDULED');

  // Restart recovery: brand-new service instance resumes mid-match strictly sequentially with ZERO duplicates!
  const beforeSeqs = (await Ball.find({ matchId: 'ipl2027-sim-m01' }).sort({ seq: 1 }).lean()).map((b) => b.seq);
  const { IplTournamentService } = require('../src/services/iplTournamentService');
  const recovered = new IplTournamentService();
  const nextBall = await recovered.stepOnce();
  assert.equal(nextBall.matchId, 'ipl2027-sim-m01');
  assert.equal(nextBall.ball.seq, beforeSeqs[beforeSeqs.length - 1] + 1);
  const afterSeqs = (await Ball.find({ matchId: 'ipl2027-sim-m01' }).sort({ seq: 1 }).lean()).map((b) => b.seq);
  assert.equal(new Set(afterSeqs).size, afterSeqs.length);
  assert.equal(afterSeqs.length, beforeSeqs.length + 1);
});
