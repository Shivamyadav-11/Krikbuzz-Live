const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_cricket_hub_test';

const createApp = require('../src/app');
const Team = require('../src/models/Team');
const Player = require('../src/models/Player');
const Fixture = require('../src/models/Fixture');
const User = require('../src/models/User');

let app;
let adminToken;
let fanToken;

test.before(async () => {
  process.env.JWT_SECRET = 'test_jwt_secret_for_cricket_hub_at_least_32_chars';
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();
  app = createApp();

  await request(app).post('/api/auth/signup').send({
    name: 'Hub Admin',
    email: 'hub-admin@test.local',
    password: 'Password123!',
  });
  await User.updateOne({ email: 'hub-admin@test.local' }, { $set: { role: 'ADMIN' } });
  const adminLogin = await request(app).post('/api/auth/login').send({
    email: 'hub-admin@test.local',
    password: 'Password123!',
  });
  adminToken = adminLogin.body.token;

  const fanRes = await request(app).post('/api/auth/signup').send({
    name: 'Hub Fan',
    email: 'hub-fan@test.local',
    password: 'Password123!',
  });
  fanToken = fanRes.body.token;
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('Cricket Hub summary serves read-only verified counts on empty DB with zero writes', async () => {
  const res = await request(app).get('/api/cricket/summary');
  assert.equal(res.status, 200);
  assert.equal(res.body.dbStatus.fixturesInDb, 0);
  assert.equal(res.body.dbStatus.teamsInDb, 0);
  assert.equal(res.body.dbStatus.playersInDb, 0);

  assert.equal(res.body.categories.ipl.teams, 10);
  assert.equal(res.body.categories.ipl.players, 249);
  assert.equal(res.body.categories.ipl.matches, 0);
  assert.equal(res.body.categories.ipl.schedule.message, 'Not yet announced.');

  assert.ok(res.body.categories.t20.teams >= 19);
  assert.equal(res.body.categories.t20.matches, 0);
  assert.equal(res.body.categories.t20.schedule.message, 'Not yet announced.');

  assert.equal(res.body.categories.test.teams, 12);
  assert.equal(res.body.categories.test.matches, 11);

  const bad = await request(app).get('/api/cricket/invalid-cat');
  assert.equal(bad.status, 400);

  // Confirm strictly zero writes during read-only summary
  assert.equal(await Fixture.countDocuments(), 0);
  assert.equal(await Team.countDocuments(), 0);
  assert.equal(await Player.countDocuments(), 0);
});

test('Cricket Hub strictly isolates IPL, International T20, WPL, and Test matches with zero overlap', async () => {
  await Fixture.create([
    {
      fixtureId: 'test-ipl-2027-m1',
      sourceId: 'isolated-test',
      dedupeKey: 'dedupe-ipl-m1',
      competitionId: 'ipl-2027',
      competitionName: 'Indian Premier League 2027',
      competitionCategory: 'FRANCHISE',
      competitionType: 'IPL',
      season: '2027',
      teamA: { teamId: 'ipl-csk', name: 'Chennai Super Kings', shortName: 'CSK' },
      teamB: { teamId: 'ipl-mi', name: 'Mumbai Indians', shortName: 'MI' },
      format: 'T20',
      gender: 'MEN',
      venue: 'MA Chidambaram Stadium',
      city: 'Chennai',
      country: 'India',
      startTimeUtc: new Date('2027-03-26T14:00:00Z'),
      istDate: '2027-03-26',
      status: 'UPCOMING',
      sourceName: 'Isolated Test Fixture',
    },
    {
      fixtureId: 'test-t20i-2027-m1',
      sourceId: 'isolated-test',
      dedupeKey: 'dedupe-t20i-m1',
      competitionId: 'ind-aus-t20i-2027',
      competitionName: 'India vs Australia T20I Series 2027',
      competitionCategory: 'INTERNATIONAL',
      competitionType: 'INTERNATIONAL',
      season: '2027',
      teamA: { teamId: 'ind-men', name: 'India', shortName: 'IND' },
      teamB: { teamId: 'aus-men', name: 'Australia', shortName: 'AUS' },
      format: 'T20',
      gender: 'MEN',
      venue: 'Wankhede Stadium',
      city: 'Mumbai',
      country: 'India',
      startTimeUtc: new Date('2027-04-10T14:00:00Z'),
      istDate: '2027-04-10',
      status: 'LIVE',
      sourceName: 'Isolated Test Fixture',
    },
    {
      fixtureId: 'test-wpl-2027-m1',
      sourceId: 'isolated-test',
      dedupeKey: 'dedupe-wpl-m1',
      competitionId: 'wpl-2027',
      competitionName: "Women's Premier League 2027",
      competitionCategory: 'FRANCHISE',
      competitionType: 'FRANCHISE',
      season: '2027',
      teamA: { teamId: 'wpl-rcb', name: 'Royal Challengers Bengaluru', shortName: 'RCB' },
      teamB: { teamId: 'wpl-mi', name: 'Mumbai Indians', shortName: 'MI' },
      format: 'T20',
      gender: 'WOMEN',
      venue: 'DY Patil Stadium',
      city: 'Navi Mumbai',
      country: 'India',
      startTimeUtc: new Date('2027-01-12T14:00:00Z'),
      istDate: '2027-01-12',
      status: 'COMPLETED',
      sourceName: 'Isolated Test Fixture',
    },
    {
      fixtureId: 'test-bgt-2027-m1',
      sourceId: 'isolated-test',
      dedupeKey: 'dedupe-test-m1',
      competitionId: 'bgt-2027',
      competitionName: 'Border-Gavaskar Trophy 2027',
      competitionCategory: 'INTERNATIONAL',
      competitionType: 'INTERNATIONAL',
      season: '2027',
      teamA: { teamId: 'ind-men', name: 'India', shortName: 'IND' },
      teamB: { teamId: 'aus-men', name: 'Australia', shortName: 'AUS' },
      format: 'TEST',
      gender: 'MEN',
      venue: 'Narendra Modi Stadium',
      city: 'Ahmedabad',
      country: 'India',
      startTimeUtc: new Date('2027-01-21T04:00:00Z'),
      endDateUtc: new Date('2027-01-25T11:30:00Z'),
      istDate: '2027-01-21',
      status: 'LIVE',
      testContext: { day: 3, session: 'Post-Tea', followOn: true, inningsLabel: '3rd Innings' },
      sourceName: 'Isolated Test Fixture',
    },
  ]);

  const [iplRes, t20Res, testRes] = await Promise.all([
    request(app).get('/api/cricket/ipl').query({ section: 'matches' }),
    request(app).get('/api/cricket/t20').query({ section: 'matches' }),
    request(app).get('/api/cricket/test').query({ section: 'matches' }),
  ]);

  assert.equal(iplRes.status, 200);
  assert.deepEqual(iplRes.body.matches.map((m) => m.fixtureId), ['test-ipl-2027-m1']);

  assert.equal(t20Res.status, 200);
  assert.deepEqual(t20Res.body.matches.map((m) => m.fixtureId), ['test-t20i-2027-m1']);

  assert.equal(testRes.status, 200);
  assert.deepEqual(testRes.body.matches.map((m) => m.fixtureId), ['test-bgt-2027-m1']);
  assert.equal(testRes.body.matches[0].testContext.day, 3);
  assert.equal(testRes.body.matches[0].testContext.followOn, true);

  // Confirm filter by status works
  const liveTest = await request(app).get('/api/cricket/test').query({ section: 'matches', status: 'live' });
  assert.equal(liveTest.body.matches.length, 1);
  const compTest = await request(app).get('/api/cricket/test').query({ section: 'matches', status: 'completed' });
  assert.equal(compTest.body.matches.length, 0);
});

test('Admin granular Cricket Hub sync routes enforce RBAC and stay idempotent', async () => {
  const routes = [
    '/api/admin/sync/ipl-teams',
    '/api/admin/sync/ipl-squads',
    '/api/admin/sync/international-teams',
    '/api/admin/sync/t20i-squads',
    '/api/admin/sync/test-squads',
  ];

  for (const r of routes) {
    const unauth = await request(app).post(r);
    assert.equal(unauth.status, 401, `${r} should reject unauthenticated`);
    const fan = await request(app).post(r).set('Authorization', `Bearer ${fanToken}`);
    assert.equal(fan.status, 403, `${r} should reject fan`);
  }

  // Admin sync IPL teams twice -> strictly idempotent
  const t1 = await request(app).post('/api/admin/sync/ipl-teams').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(t1.status, 200);
  assert.equal(t1.body.status, 'SUCCESS');
  assert.equal(t1.body.stats.inserted, 10);

  const t2 = await request(app).post('/api/admin/sync/ipl-teams').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(t2.body.stats.inserted, 0);
  assert.equal(t2.body.stats.duplicatesPrevented, 10);

  // Admin sync international teams
  const intl = await request(app).post('/api/admin/sync/international-teams').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(intl.status, 200);
  assert.equal(intl.body.status, 'SUCCESS');
  assert.ok(intl.body.stats.inserted >= 19);

  // Admin sync IPL squads (249 players)
  const sq = await request(app).post('/api/admin/sync/ipl-squads').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(sq.status, 200);
  assert.equal(sq.body.status, 'SUCCESS');
  assert.equal(sq.body.stats.inserted, 249);

  // Confirm multi-team player separation: add TEST membership to Virat Kohli without creating a duplicate doc
  await Player.updateOne(
    { fullName: 'Virat Kohli' },
    {
      $push: {
        teams: {
          teamId: 'ind-men',
          teamName: 'India',
          league: 'TEST',
          format: 'TEST',
          season: '2025-27',
          squadStatus: 'CURRENT',
        },
      },
      $addToSet: { supportedFormats: 'TEST' },
    }
  );
  assert.equal(await Player.countDocuments({ fullName: 'Virat Kohli' }), 1);

  const [iplPlayers, testPlayers, t20Players] = await Promise.all([
    request(app).get('/api/cricket/ipl').query({ section: 'players', search: 'Virat Kohli' }),
    request(app).get('/api/cricket/test').query({ section: 'players', search: 'Virat Kohli' }),
    request(app).get('/api/cricket/t20').query({ section: 'players', search: 'Virat Kohli' }),
  ]);
  assert.equal(iplPlayers.body.players.length, 1);
  assert.equal(testPlayers.body.players.length, 1);
  assert.equal(t20Players.body.players.length, 0);
});
