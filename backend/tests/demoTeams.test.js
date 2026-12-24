const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const request = require('supertest');

const createApp = require('../src/app');
const User = require('../src/models/User');
const Match = require('../src/models/Match');
const Team = require('../src/models/Team');
const Player = require('../src/models/Player');
const simulator = require('../src/services/simulator');
const { SIMULATED_LABEL } = require('../src/services/demoTeamsService');

const TEST_DB_URI =
  process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/krikbuzz_live_demoteams_test';

let server;
let adminToken;
let fanToken;

async function seedSquad(teamId, teamName, shortName, count, bowlerCount, opts = {}) {
  const syncedAt = opts.syncedAt || new Date('2026-12-20T10:00:00Z');
  await Team.create({
    teamId,
    name: teamName,
    shortName,
    teamType: 'INTERNATIONAL',
    league: 'T20I',
    logoUrl: 'https://example.com/official-logo-must-not-appear.png',
    isPlaceholder: Boolean(opts.isPlaceholder),
    squadStatus: count >= 11 ? 'SYNCED' : 'PARTIAL',
    lastSquadSyncAt: syncedAt,
    source: opts.source || 'CricketData.org (CricAPI)',
    sourceUrl: 'https://cricketdata.org',
    lastSyncedAt: syncedAt,
  });

  const players = [];
  for (let i = 1; i <= count; i += 1) {
    const role = i <= bowlerCount ? 'BOWLER' : i === bowlerCount + 1 ? 'WICKETKEEPER' : 'BATTER';
    players.push({
      playerId: `${teamId}-p-${i}`,
      providerPlayerId: `${teamId}-prov-${i}`,
      sourceId: 'cricketdata-api',
      fullName: `${teamName} Real Player ${i}`,
      displayName: `${shortName} Player ${i}`,
      country: teamName,
      role,
      teams: [
        {
          teamId,
          teamName,
          league: 'T20I',
          format: 'T20I',
          season: '2026',
          squadStatus: opts.historical ? 'HISTORICAL' : 'CURRENT',
        },
      ],
      sourceName: opts.source || 'CricketData.org (CricAPI)',
      sourceUrl: 'https://cricketdata.org',
      lastSyncedAt: syncedAt,
    });
  }
  if (players.length > 0) await Player.insertMany(players);
}

test.before(async () => {
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 8000 });
  await Promise.all([
    User.deleteMany({}),
    Match.deleteMany({}),
    Team.deleteMany({}),
    Player.deleteMany({}),
  ]);

  await simulator.ensureDefaultMatches();

  // Two complete verified squads (12 players, 5 bowlers each)
  await seedSquad('ind-real', 'India', 'IND', 12, 5);
  await seedSquad('aus-real', 'Australia', 'AUS', 12, 5);
  // One incomplete squad (6 players only)
  await seedSquad('incomplete-xi', 'Incomplete XI', 'INC', 6, 3);
  // One squad with 11 players but only 2 bowlers
  await seedSquad('few-bowlers', 'Few Bowlers XI', 'FBW', 11, 2);
  // One placeholder team
  await seedSquad('qualifier-a', 'Qualifier A', 'QA', 0, 0, { isPlaceholder: true });

  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, resolve));

  await User.create({
    name: 'Demo Admin',
    email: 'demo-admin@test.live',
    password: 'AdminPassword123!',
    role: 'admin',
  });
  const adminLogin = await request(server).post('/api/auth/login').send({
    email: 'demo-admin@test.live',
    password: 'AdminPassword123!',
  });
  adminToken = adminLogin.body.token;

  const fanSignup = await request(server).post('/api/auth/signup').send({
    name: 'Demo Fan',
    email: 'demo-fan@test.live',
    password: 'password123',
  });
  fanToken = fanSignup.body.token;
});

test.after(async () => {
  simulator.stopAll();
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('GET/PUT /api/admin/demo/teams enforce RBAC (401 unauth, 403 fan)', async () => {
  const unauth = await request(server).get('/api/admin/demo/teams');
  assert.equal(unauth.status, 401);

  const fanGet = await request(server)
    .get('/api/admin/demo/teams')
    .set('Authorization', `Bearer ${fanToken}`);
  assert.equal(fanGet.status, 403);

  const fanPut = await request(server)
    .put('/api/admin/demo/teams')
    .set('Authorization', `Bearer ${fanToken}`)
    .send({ teamAId: 'ind-real', teamBId: 'aus-real' });
  assert.equal(fanPut.status, 403);
});

test('Admin catalog reports real squad eligibility, source/date, disclaimer, and never exposes official logos', async () => {
  const res = await request(server)
    .get('/api/admin/demo/teams')
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.disclaimer, SIMULATED_LABEL);
  assert.equal(res.body.eligibleCount, 2);

  const ind = res.body.teams.find((t) => t.teamId === 'ind-real');
  assert.equal(ind.eligible, true);
  assert.equal(ind.squadCount, 12);
  assert.equal(ind.bowlerCount, 5);
  assert.equal(ind.logoUrl, null);
  assert.equal(ind.source, 'CricketData.org (CricAPI)');
  assert.ok(ind.verifiedAt);

  const inc = res.body.teams.find((t) => t.teamId === 'incomplete-xi');
  assert.equal(inc.eligible, false);
  assert.match(inc.reason, /Incomplete squad/);

  const fbw = res.body.teams.find((t) => t.teamId === 'few-bowlers');
  assert.equal(fbw.eligible, false);
  assert.match(fbw.reason, /Insufficient verified bowlers/);

  // Placeholder team must not appear in selectable catalog
  assert.equal(res.body.teams.some((t) => t.teamId === 'qualifier-a'), false);
});

test('Admin selects two real teams -> applies from NEXT cycle with real players, source/date, disclaimer & no logos', async () => {
  // Queue real teams while cycle 1 is running
  const stageRes = await request(server)
    .put('/api/admin/demo/teams')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ teamAId: 'ind-real', teamBId: 'aus-real' });
  assert.equal(stageRes.status, 200);
  assert.equal(stageRes.body.fallback, false);
  assert.equal(stageRes.body.effectiveFromCycle, 2);
  assert.equal(stageRes.body.disclaimer, SIMULATED_LABEL);

  // Cycle 1 match must NOT be changed mid-cycle!
  const midCycle = await request(server).get('/api/matches/demo');
  assert.equal(midCycle.status, 200);
  assert.equal(midCycle.body.match.disclaimer, SIMULATED_LABEL);
  assert.equal(midCycle.body.match.logoUrl, undefined);
  assert.equal(midCycle.body.match.teams.teamA, 'Mumbai Mavericks');
  assert.equal(midCycle.body.match.metadata.pendingDemoTeams.requestedBy, undefined);

  // Roll into cycle 2
  const currentDemo = await Match.findOne({ matchId: 'demo' }).lean();
  await simulator.archiveAndRollDemo(currentDemo);

  const cycle2Doc = await Match.findOne({ matchId: 'demo' }).lean();
  assert.equal(cycle2Doc.cycle, 2);
  assert.equal(cycle2Doc.title, 'India vs Australia');
  assert.equal(cycle2Doc.teams.teamA, 'India');
  assert.equal(cycle2Doc.teams.teamB, 'Australia');
  assert.equal(cycle2Doc.metadata.useRealSquads, true);
  assert.equal(cycle2Doc.metadata.disclaimer, SIMULATED_LABEL);
  assert.equal(cycle2Doc.metadata.teamSources.teamA.source, 'CricketData.org (CricAPI)');
  assert.ok(cycle2Doc.metadata.teamSources.teamA.verifiedAt);
  assert.equal(cycle2Doc.metadata.lineups.teamA.batters.length, 11);
  assert.equal(cycle2Doc.metadata.lineups.teamA.bowlers.length, 5);
  assert.ok(
    cycle2Doc.metadata.lineups.teamA.batters.every((n) => n.startsWith('India Real Player '))
  );
  assert.equal(cycle2Doc.metadata.pendingDemoTeams, undefined);
});

test('Selecting incomplete squad falls back to fictional teams on the next cycle without inventing players', async () => {
  const stageInc = await request(server)
    .put('/api/admin/demo/teams')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ teamAId: 'ind-real', teamBId: 'incomplete-xi' });
  assert.equal(stageInc.status, 200);
  assert.equal(stageInc.body.fallback, true);
  assert.match(stageInc.body.reason, /Incomplete squad/);

  // Roll into cycle 3 -> must fall back cleanly to fictional teams!
  const currentDemo = await Match.findOne({ matchId: 'demo' }).lean();
  await simulator.archiveAndRollDemo(currentDemo);

  const cycle3Doc = await Match.findOne({ matchId: 'demo' }).lean();
  assert.equal(cycle3Doc.cycle, 3);
  assert.equal(cycle3Doc.title, 'Mumbai Mavericks vs Bengaluru Royals');
  assert.equal(cycle3Doc.metadata.useRealSquads, false);
  assert.equal(cycle3Doc.metadata.disclaimer, SIMULATED_LABEL);
  assert.match(cycle3Doc.metadata.fallbackReason, /Incomplete squad/);
});

test('Admin can revert explicitly to fictional teams via useFictional: true', async () => {
  const revert = await request(server)
    .put('/api/admin/demo/teams')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ useFictional: true });
  assert.equal(revert.status, 200);
  assert.equal(revert.body.pendingDemoTeams.useRealSquads, false);
  assert.equal(revert.body.disclaimer, SIMULATED_LABEL);
});
