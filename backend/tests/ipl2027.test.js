const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_ipl2027_test';

const createApp = require('../src/app');
const Team = require('../src/models/Team');
const Player = require('../src/models/Player');
const User = require('../src/models/User');
const {
  IPL_2027_META,
  IPL_2027_FRANCHISES,
  getIpl2027TeamList,
} = require('../src/services/providers/ipl2027Catalog');
const { TeamPlayerSyncService } = require('../src/services/teamPlayerSyncService');

let app;
let adminToken;
let fanToken;

test.before(async () => {
  process.env.JWT_SECRET = 'test_jwt_secret_for_ipl2027_suite_at_least_32_chars';
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();
  app = createApp();

  await request(app).post('/api/auth/signup').send({
    name: 'IPL Admin',
    email: 'ipl2027-admin@test.local',
    password: 'Password123!',
  });
  await User.updateOne({ email: 'ipl2027-admin@test.local' }, { $set: { role: 'ADMIN' } });
  const adminLogin = await request(app).post('/api/auth/login').send({
    email: 'ipl2027-admin@test.local',
    password: 'Password123!',
  });
  adminToken = adminLogin.body.token;

  const fanRes = await request(app).post('/api/auth/signup').send({
    name: 'IPL Fan',
    email: 'ipl2027-fan@test.local',
    password: 'Password123!',
  });
  fanToken = fanRes.body.token;
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('IPL 2027 catalog has all 10 franchises, exact squad sizes, overseas counts, and zero duplicates', () => {
  assert.equal(IPL_2027_FRANCHISES.length, 10);
  const shortNames = IPL_2027_FRANCHISES.map((f) => f.shortName).sort();
  assert.deepEqual(shortNames, ['CSK', 'DC', 'GT', 'KKR', 'LSG', 'MI', 'PBKS', 'RCB', 'RR', 'SRH']);

  const seenPlayerIds = new Set();
  let totalPlayers = 0;
  let totalOverseas = 0;
  const byTeam = Object.fromEntries(getIpl2027TeamList().map((t) => [t.shortName, t]));

  for (const franchise of IPL_2027_FRANCHISES) {
    assert.equal(
      franchise.players.length,
      franchise.totalSquadSize,
      `${franchise.shortName} player count mismatch`
    );
    const overseas = franchise.players.filter((pl) => pl.isOverseas).length;
    assert.equal(overseas, franchise.overseasCount, `${franchise.shortName} overseas mismatch`);
    assert.equal(byTeam[franchise.shortName].stats.total, franchise.totalSquadSize);
    totalPlayers += franchise.players.length;
    totalOverseas += overseas;

    for (const pl of franchise.players) {
      assert.ok(!seenPlayerIds.has(pl.playerId), `Duplicate player across IPL 2027 squads: ${pl.playerId}`);
      seenPlayerIds.add(pl.playerId);
      assert.ok(['RETAINED', 'TRADED', 'AUCTION'].includes(pl.acquisitionType));
      assert.ok(['BATTER', 'BOWLER', 'ALL_ROUNDER', 'WICKETKEEPER'].includes(pl.role));
    }
  }

  assert.equal(totalPlayers, IPL_2027_META.totalPlayers);
  assert.equal(totalPlayers, 249);
  assert.equal(totalOverseas, IPL_2027_META.totalOverseas);
  assert.equal(totalOverseas, 73);

  // Confirm key retired player excluded
  const csk = IPL_2027_FRANCHISES.find((f) => f.shortName === 'CSK');
  assert.ok(!csk.players.some((pl) => /liam livingstone/i.test(pl.fullName)));

  // Confirm key marquee auction & trade moves
  const mi = IPL_2027_FRANCHISES.find((f) => f.shortName === 'MI');
  const pathirana = mi.players.find((pl) => pl.fullName === 'Matheesha Pathirana');
  assert.equal(pathirana.acquisitionType, 'AUCTION');
  assert.equal(pathirana.priceCr, 28.0);
  const arshdeep = mi.players.find((pl) => pl.fullName === 'Arshdeep Singh');
  assert.equal(arshdeep.acquisitionType, 'TRADED');
  assert.equal(arshdeep.tradedFrom, 'PBKS');

  const pbks = IPL_2027_FRANCHISES.find((f) => f.shortName === 'PBKS');
  const hardik = pbks.players.find((pl) => pl.fullName === 'Hardik Pandya');
  assert.equal(hardik.acquisitionType, 'TRADED');
  assert.equal(hardik.tradedFrom, 'MI');
});

test('empty database serves all 10 IPL 2027 teams, squads, T20I, and Test tabs read-only without writes', async () => {
  // Confirm isolated test DB has zero team/player docs
  assert.equal(await Team.countDocuments(), 0);
  assert.equal(await Player.countDocuments(), 0);

  const meta = await request(app).get('/api/teams/ipl-2027/meta');
  assert.equal(meta.status, 200);
  assert.equal(meta.body.dbStatus.synced, false);
  assert.equal(meta.body.dbStatus.iplTeamsInDb, 0);
  assert.equal(meta.body.dbStatus.ipl2027PlayersInDb, 0);
  assert.equal(meta.body.dataSource, 'verified-catalog');

  const ipl = await request(app).get('/api/teams').query({ tab: 'ipl', season: '2027' });
  assert.equal(ipl.status, 200);
  assert.equal(ipl.body.dataSource, 'verified-catalog');
  assert.equal(ipl.body.total, 10);
  const mi = ipl.body.teams.find((t) => t.shortName === 'MI');
  assert.equal(mi.squadCount, 24);
  assert.equal(mi.syncedToDb, false);
  const csk = ipl.body.teams.find((t) => t.shortName === 'CSK');
  assert.equal(csk.squadCount, 25);

  const searchRes = await request(app).get('/api/teams').query({ tab: 'ipl', search: 'Chennai' });
  assert.equal(searchRes.status, 200);
  assert.equal(searchRes.body.total, 1);
  assert.equal(searchRes.body.teams[0].shortName, 'CSK');

  const t20i = await request(app).get('/api/teams').query({ tab: 't20i' });
  assert.equal(t20i.status, 200);
  assert.equal(t20i.body.dataSource, 'verified-catalog');
  assert.ok(t20i.body.total >= 19);

  const testTab = await request(app).get('/api/teams').query({ tab: 'test' });
  assert.equal(testTab.status, 200);
  assert.equal(testTab.body.dataSource, 'verified-catalog');
  assert.equal(testTab.body.total, 12);

  const miDetail = await request(app).get('/api/teams/ipl-mi').query({ season: '2027' });
  assert.equal(miDetail.status, 200);
  assert.equal(miDetail.body.dataSource, 'verified-catalog');
  assert.equal(miDetail.body.totalPlayers, 24);

  const playersSearch = await request(app).get('/api/players').query({ search: 'Pathirana' });
  assert.equal(playersSearch.status, 200);
  assert.equal(playersSearch.body.dataSource, 'verified-catalog');
  assert.equal(playersSearch.body.total, 1);

  const playerDetail = await request(app).get('/api/players/ipl2027%3Amatheesha-pathirana');
  assert.equal(playerDetail.status, 200);
  assert.equal(playerDetail.body.player.dataSource, 'verified-catalog');
  assert.equal(playerDetail.body.player.fullName, 'Matheesha Pathirana');

  // Strict DB safety: zero records written during read-only fallback
  assert.equal(await Team.countDocuments(), 0);
  assert.equal(await Player.countDocuments(), 0);
});

test('syncIpl2027Catalog preserves historical team memberships and stays idempotent', async () => {
  // Seed Hardik Pandya with historical 2026 MI membership before running IPL 2027 sync
  await Player.create({
    playerId: 'hist:hardik-pandya',
    providerPlayerId: 'mock-hp-1',
    sourceId: 'cricketdata-api',
    fullName: 'Hardik Pandya',
    displayName: 'Hardik Pandya',
    country: 'India',
    role: 'ALL_ROUNDER',
    teams: [
      {
        teamId: 'ipl-mi',
        teamName: 'Mumbai Indians',
        league: 'IPL',
        format: 'IPL',
        season: '2026',
        squadStatus: 'HISTORICAL',
        acquisitionType: 'RETAINED',
      },
    ],
    supportedFormats: ['IPL', 'T20I'],
  });

  const svc = new TeamPlayerSyncService();
  const first = await svc.syncIpl2027Catalog({ triggeredBy: 'test' });
  assert.equal(first.status, 'SUCCESS');
  assert.equal(first.teamsSynced, 10);
  assert.equal(first.stats.inserted, 248);
  assert.equal(first.stats.updated, 1);

  // Verify Hardik Pandya retained BOTH 2026 MI and 2027 PBKS memberships
  const hardik = await Player.findOne({ fullName: 'Hardik Pandya' }).lean();
  assert.equal(hardik.teams.length, 2);
  assert.ok(hardik.teams.some((m) => m.season === '2026' && m.teamId === 'ipl-mi' && m.squadStatus === 'HISTORICAL'));
  assert.ok(hardik.teams.some((m) => m.season === '2027' && m.teamId === 'ipl-pbks' && m.acquisitionType === 'TRADED' && m.tradedFrom === 'MI'));

  // Verify zero fabricated DOB/styles/stats on newly inserted IPL 2027 players
  const joon = await Player.findOne({ fullName: 'Siddharth Joon' }).lean();
  assert.equal(joon.dateOfBirth, null);
  assert.equal(joon.battingStyle, null);
  assert.equal(joon.bowlingStyle, null);
  assert.equal(joon.careerStats, null);
  assert.equal(joon.imageUrl, null);
  assert.equal(joon.providerPlayerId, null);

  // Second run must be strictly idempotent (zero inserts, zero updates, 249 duplicates prevented)
  const second = await svc.syncIpl2027Catalog({ triggeredBy: 'test' });
  assert.equal(second.status, 'SUCCESS');
  assert.equal(second.stats.inserted, 0);
  assert.equal(second.stats.updated, 0);
  assert.equal(second.stats.duplicatesPrevented, 249);

  const syncedTeams = await Team.countDocuments({ league: 'IPL', squadStatus: 'SYNCED' });
  assert.equal(syncedTeams, 10);
});

test('IPL 2027 API endpoints, filters, and admin RBAC work cleanly', async () => {
  const meta = await request(app).get('/api/teams/ipl-2027/meta');
  assert.equal(meta.status, 200);
  assert.equal(meta.body.meta.totalPlayers, 249);
  assert.equal(meta.body.franchises.length, 10);
  assert.equal(meta.body.dbStatus.synced, true);
  assert.equal(meta.body.dbStatus.iplTeamsInDb, 10);
  assert.equal(meta.body.dbStatus.ipl2027PlayersInDb, 249);
  assert.equal(meta.body.dataSource, 'database');

  const noMatch = await request(app).get('/api/teams').query({ tab: 'ipl', search: 'zzzz-nonexistent' });
  assert.equal(noMatch.status, 200);
  assert.equal(noMatch.body.total, 0);
  assert.equal(noMatch.body.dataSource, 'database');

  const miAuction = await request(app).get('/api/teams/ipl-mi').query({ season: '2027', acquisitionType: 'AUCTION' });
  assert.equal(miAuction.status, 200);
  assert.equal(miAuction.body.totalPlayers, 8);
  assert.equal(miAuction.body.breakdown.auction, 8);

  const cskOverseas = await request(app).get('/api/teams/ipl-csk').query({ season: '2027', overseas: 'true' });
  assert.equal(cskOverseas.status, 200);
  assert.equal(cskOverseas.body.totalPlayers, 6);

  const tradedPlayers = await request(app).get('/api/players').query({ season: '2027', acquisitionType: 'TRADED', limit: 50 });
  assert.equal(tradedPlayers.status, 200);
  assert.equal(tradedPlayers.body.total, 15);

  // RBAC on admin sync endpoint
  const unauth = await request(app).post('/api/admin/ipl-2027/sync');
  assert.equal(unauth.status, 401);

  const fan = await request(app).post('/api/admin/ipl-2027/sync').set('Authorization', `Bearer ${fanToken}`);
  assert.equal(fan.status, 403);

  const admin = await request(app).post('/api/admin/ipl-2027/sync').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(admin.status, 200);
  assert.equal(admin.body.status, 'SUCCESS');
});
