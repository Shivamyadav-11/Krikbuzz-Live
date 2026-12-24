const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_teams_test';

const createApp = require('../src/app');
const Team = require('../src/models/Team');
const Player = require('../src/models/Player');
const User = require('../src/models/User');
const {
  normalizePlayerRole,
  mapStatsToCareerStats,
} = require('../src/services/providers/cricketDataProvider');
const CricketDataProvider = require('../src/services/providers/cricketDataProvider');
const { TeamPlayerSyncService } = require('../src/services/teamPlayerSyncService');

let app;
let adminToken;
let fanToken;

function createMockProvider() {
  const mockFetch = async (urlStr) => {
    const u = new URL(urlStr);
    const path = u.pathname;

    if (path.endsWith('/countries')) {
      return {
        ok: true,
        json: async () => ({
          status: 'success',
          data: [
            { id: 'ind-cid', name: 'India', genericFlag: 'https://flagcdn.com/w80/in.png' },
            { id: 'can-cid', name: 'Canada', genericFlag: 'https://flagcdn.com/w80/ca.png' },
          ],
        }),
      };
    }

    if (path.endsWith('/series_squad')) {
      return {
        ok: true,
        json: async () => ({
          status: 'success',
          data: [
            {
              teamName: 'Mumbai Indians',
              shortname: 'MI',
              players: [
                { id: 'p-101', name: 'Sample Batter One', country: 'India', role: 'Batsman', battingStyle: 'Right Handed Bat' },
                { id: 'p-102', name: 'Sample Keeper Two', country: 'India', role: 'WK-Batsman', battingStyle: 'Left Handed Bat' },
                { id: 'p-103', name: 'Sample Allrounder Three', country: 'India', role: 'Bowling Allrounder', battingStyle: 'Right Handed Bat', bowlingStyle: 'Right-arm medium' },
                { id: 'p-104', name: 'Sample Bowler Four', country: 'India', role: 'Bowler', bowlingStyle: 'Right-arm fast' },
              ],
            },
          ],
        }),
      };
    }

    if (path.endsWith('/players_info')) {
      return {
        ok: true,
        json: async () => ({
          status: 'success',
          data: {
            id: 'p-101',
            name: 'Sample Batter One',
            country: 'India',
            dateOfBirth: '1990-01-01',
            role: 'Batsman',
            battingStyle: 'Right Handed Bat',
            stats: [
              { fn: 'batting', matchtype: 'test', stat: 'm', value: '50' },
              { fn: 'batting', matchtype: 'test', stat: 'runs', value: '4200' },
              { fn: 'batting', matchtype: 't20i', stat: 'm', value: '80' },
              { fn: 'batting', matchtype: 'ipl', stat: 'runs', value: '3500' },
            ],
          },
        }),
      };
    }

    return { ok: true, json: async () => ({ status: 'success', data: [] }) };
  };

  return new CricketDataProvider({ apiKey: 'mock-provider-key', dailyLimit: 50, fetchImpl: mockFetch });
}

test.before(async () => {
  process.env.JWT_SECRET = 'test_jwt_secret_for_teams_suite_at_least_32_chars';
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();
  app = createApp();

  await request(app).post('/api/auth/signup').send({
    name: 'Team Admin',
    email: 'team-admin@test.local',
    password: 'Password123!',
  });
  await User.updateOne({ email: 'team-admin@test.local' }, { $set: { role: 'ADMIN' } });
  const adminLogin = await request(app).post('/api/auth/login').send({
    email: 'team-admin@test.local',
    password: 'Password123!',
  });
  adminToken = adminLogin.body.token;

  const fanRes = await request(app).post('/api/auth/signup').send({
    name: 'Team Fan',
    email: 'team-fan@test.local',
    password: 'Password123!',
  });
  fanToken = fanRes.body.token;
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('normalizePlayerRole and mapStatsToCareerStats map provider data accurately', () => {
  assert.equal(normalizePlayerRole('WK-Batsman'), 'WICKETKEEPER');
  assert.equal(normalizePlayerRole('Batting Allrounder'), 'ALL_ROUNDER');
  assert.equal(normalizePlayerRole('Bowler'), 'BOWLER');
  assert.equal(normalizePlayerRole('Batsman'), 'BATTER');
  assert.equal(normalizePlayerRole(''), 'UNKNOWN');

  const stats = mapStatsToCareerStats([
    { fn: 'batting', matchtype: 'test', stat: 'runs', value: '4200' },
    { fn: 'bowling', matchtype: 't20i', stat: 'wkts', value: '35' },
  ]);
  assert.equal(stats.test.batting.runs, '4200');
  assert.equal(stats.t20i.bowling.wkts, '35');
  assert.equal(mapStatsToCareerStats([]), null);
});

test('syncTeams imports all 10 IPL franchises, 12 Test Full Members & dynamic Associate countries idempotently', async () => {
  const svc = new TeamPlayerSyncService(createMockProvider());
  const first = await svc.syncTeams({ triggeredBy: 'test' });
  assert.equal(first.status, 'SUCCESS');

  const second = await svc.syncTeams({ triggeredBy: 'test' });
  assert.equal(second.status, 'SUCCESS');
  assert.equal(second.stats.inserted, 0);

  const ipl = await request(app).get('/api/teams').query({ tab: 'ipl' });
  assert.equal(ipl.status, 200);
  assert.equal(ipl.body.total, 10);
  assert.deepEqual(
    ipl.body.teams.map((t) => t.shortName).sort(),
    ['CSK', 'DC', 'GT', 'KKR', 'LSG', 'MI', 'PBKS', 'RCB', 'RR', 'SRH']
  );

  const testTeams = await request(app).get('/api/teams').query({ tab: 'test' });
  assert.equal(testTeams.status, 200);
  assert.equal(testTeams.body.total, 12);

  const t20iTeams = await request(app).get('/api/teams').query({ tab: 't20i' });
  assert.equal(t20iTeams.status, 200);
  assert.ok(t20iTeams.body.total >= 20, `Expected >=20 T20I teams including dynamic Canada, got ${t20iTeams.body.total}`);
  assert.ok(t20iTeams.body.teams.some((t) => t.name === 'Canada'));
});

test('syncSquads & syncPlayerProfiles associate multi-team players with zero duplicates', async () => {
  const svc = new TeamPlayerSyncService(createMockProvider());

  // Sync IPL 2027 squad for MI
  const sq1 = await svc.syncSquads({ seriesId: 'ipl-2027-s', league: 'IPL', format: 'IPL', season: '2027' });
  assert.equal(sq1.status, 'SUCCESS');
  assert.equal(sq1.stats.inserted, 4);

  // Repeat sync must prevent duplicates
  const sq2 = await svc.syncSquads({ seriesId: 'ipl-2027-s', league: 'IPL', format: 'IPL', season: '2027' });
  assert.equal(sq2.stats.inserted, 0);
  assert.equal(sq2.stats.duplicatesPrevented, 4);

  // Player info sync adds bio, DOB, and multi-format careerStats
  const prof = await svc.syncPlayerProfiles({ playerIds: ['p-101'] });
  assert.equal(prof.status, 'SUCCESS');
  assert.equal(prof.stats.updated, 1);

  // Verify team detail groups squad properly
  const miDetail = await request(app).get('/api/teams/ipl-mi').query({ season: '2027' });
  assert.equal(miDetail.status, 200);
  assert.equal(miDetail.body.squad.batters.length, 1);
  assert.equal(miDetail.body.squad.wicketkeepers.length, 1);
  assert.equal(miDetail.body.squad.allRounders.length, 1);
  assert.equal(miDetail.body.squad.bowlers.length, 1);

  // Verify player profile & career stats
  const pRes = await request(app).get('/api/players/cd%3Ap-101');
  assert.equal(pRes.status, 200);
  assert.equal(pRes.body.player.careerStats.test.batting.runs, '4200');
  assert.equal(pRes.body.player.careerStats.ipl.batting.runs, '3500');

  // Verify search & filters
  const searchRes = await request(app).get('/api/players').query({ search: 'Keeper', role: 'WICKETKEEPER' });
  assert.equal(searchRes.status, 200);
  assert.equal(searchRes.body.total, 1);
  assert.equal(searchRes.body.players[0].providerPlayerId, 'p-102');

  // Unsynced team shows honest unavailable message (zero fake players!)
  const cskDetail = await request(app).get('/api/teams/ipl-csk');
  assert.equal(cskDetail.status, 200);
  assert.equal(cskDetail.body.totalPlayers, 0);
  assert.ok(cskDetail.body.squadUnavailableReason);
});

test('squad sync skips cleanly when CRICKET_API_KEY is unset', async () => {
  const unconfigured = new CricketDataProvider({ apiKey: '' });
  const svc = new TeamPlayerSyncService(unconfigured);
  const res = await svc.syncSquads({ seriesId: 'any' });
  assert.equal(res.status, 'SKIPPED');
  assert.match(res.reason, /CRICKET_API_KEY/i);
});

test('admin team/squad/player sync endpoints enforce RBAC', async () => {
  const unauth = await request(app).post('/api/admin/teams/sync');
  assert.equal(unauth.status, 401);

  const fan = await request(app).post('/api/admin/teams/sync').set('Authorization', `Bearer ${fanToken}`);
  assert.equal(fan.status, 403);

  const admin = await request(app).get('/api/admin/teams/sync-status').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(admin.status, 200);
  assert.ok(typeof admin.body.counts.teams === 'number');
});
