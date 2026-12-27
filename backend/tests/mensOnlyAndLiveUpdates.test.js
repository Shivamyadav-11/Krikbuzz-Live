const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const request = require('supertest');
const { WebSocket } = require('ws');

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_mens_only_test';

const createApp = require('../src/app');
const {
  initWebSocketServer,
  closeWebSocketServer,
  broadcastFixtureUpdate,
} = require('../src/sockets/wsServer');
const Fixture = require('../src/models/Fixture');
const Team = require('../src/models/Team');
const Player = require('../src/models/Player');

let httpServer;
let baseUrl;
let wsOrigin;

test.before(async () => {
  process.env.JWT_SECRET = 'test_jwt_secret_for_mens_only_suite_32chars';
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();

  const app = createApp();
  httpServer = http.createServer(app);
  await initWebSocketServer(httpServer);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  baseUrl = `http://127.0.0.1:${port}`;
  wsOrigin = `ws://127.0.0.1:${port}`;

  // Seed Men's AND Women's teams, players, T20I & Test fixtures (verifies non-destructive filtering!)
  await Team.create([
    {
      teamId: 'ind-men',
      sourceId: 'test',
      name: 'India',
      shortName: 'IND',
      teamType: 'INTERNATIONAL',
      memberStatus: 'FULL_MEMBER',
      gender: 'MEN',
      supportedFormats: ['TEST', 'ODI', 'T20I'],
      country: 'India',
    },
    {
      teamId: 'aus-men',
      sourceId: 'test',
      name: 'Australia',
      shortName: 'AUS',
      teamType: 'INTERNATIONAL',
      memberStatus: 'FULL_MEMBER',
      gender: 'MEN',
      supportedFormats: ['TEST', 'ODI', 'T20I'],
      country: 'Australia',
    },
    {
      teamId: 'ind-women',
      sourceId: 'test',
      name: 'India Women',
      shortName: 'IND-W',
      teamType: 'INTERNATIONAL',
      memberStatus: 'FULL_MEMBER',
      gender: 'WOMEN',
      supportedFormats: ['TEST', 'ODI', 'T20I'],
      country: 'India',
    },
  ]);

  await Player.create([
    {
      playerId: 'p-men-1',
      sourceId: 'test',
      fullName: 'Jasprit Bumrah',
      displayName: 'Jasprit Bumrah',
      country: 'India',
      role: 'BOWLER',
      teams: [{ teamId: 'ind-men', teamName: 'India', league: 'T20I', format: 'T20I', season: '2027' }],
      supportedFormats: ['TEST', 'T20I'],
    },
    {
      playerId: 'p-women-1',
      sourceId: 'test',
      fullName: 'Smriti Mandhana',
      displayName: 'Smriti Mandhana',
      country: 'India',
      role: 'BATTER',
      teams: [{ teamId: 'ind-women', teamName: 'India Women', league: 'T20I', format: 'T20I', season: '2027' }],
      supportedFormats: ['TEST', 'T20I'],
    },
  ]);

  await Fixture.create([
    {
      fixtureId: 'men-t20i-1',
      sourceId: 'test',
      sourceName: 'Test',
      sourceUrl: 'https://www.icc-cricket.com',
      competitionId: 'ind-aus-t20i-2027',
      competitionName: "Men's India vs Australia T20I 2027",
      competitionCategory: 'INTERNATIONAL',
      competitionType: 'INTERNATIONAL',
      gender: 'MEN',
      format: 'T20',
      season: '2027',
      status: 'LIVE',
      teamA: { teamId: 'ind-men', name: 'India', shortName: 'IND' },
      teamB: { teamId: 'aus-men', name: 'Australia', shortName: 'AUS' },
      venue: 'Wankhede Stadium',
      city: 'Mumbai',
      country: 'India',
      dedupeKey: 'test-men-t20i-1',
      startTimeUtc: new Date('2027-01-10T14:00:00Z'),
      istDate: '2027-01-10',
      currentScore: { scores: [{ inning: 'India', runs: 88, wickets: 2, overs: '9.4' }] },
    },
    {
      fixtureId: 'women-t20i-1',
      sourceId: 'test',
      sourceName: 'Test',
      sourceUrl: 'https://www.icc-cricket.com',
      competitionId: 'ind-w-t20i-2027',
      competitionName: "Women's India vs Australia T20I 2027",
      competitionCategory: 'INTERNATIONAL',
      competitionType: 'INTERNATIONAL',
      gender: 'WOMEN',
      format: 'T20',
      season: '2027',
      status: 'LIVE',
      teamA: { teamId: 'ind-women', name: 'India Women', shortName: 'IND-W' },
      teamB: { teamId: 'aus-women', name: 'Australia Women', shortName: 'AUS-W' },
      venue: 'DY Patil Stadium',
      city: 'Navi Mumbai',
      country: 'India',
      dedupeKey: 'test-women-t20i-1',
      startTimeUtc: new Date('2027-01-10T14:00:00Z'),
      istDate: '2027-01-10',
    },
    {
      fixtureId: 'men-test-1',
      sourceId: 'test',
      sourceName: 'Test',
      sourceUrl: 'https://www.bcci.tv',
      competitionId: 'bgt-2027',
      competitionName: 'Border-Gavaskar Trophy 2027',
      competitionCategory: 'INTERNATIONAL',
      competitionType: 'INTERNATIONAL',
      gender: 'MEN',
      format: 'TEST',
      season: '2027',
      status: 'LIVE',
      teamA: { teamId: 'ind-men', name: 'India', shortName: 'IND' },
      teamB: { teamId: 'aus-men', name: 'Australia', shortName: 'AUS' },
      venue: 'MA Chidambaram Stadium',
      city: 'Chennai',
      country: 'India',
      dedupeKey: 'test-men-test-1',
      startTimeUtc: new Date('2027-01-21T04:00:00Z'),
      istDate: '2027-01-21',
      testContext: { day: 3, session: 'Afternoon', followOn: false },
      currentScore: {
        scores: [
          { inning: 'India', runs: 412, wickets: 10, overs: '124.2' },
          { inning: 'Australia', runs: 298, wickets: 10, overs: '96.5' },
          { inning: 'India', runs: 145, wickets: 3, overs: '41.0' },
        ],
      },
    },
    {
      fixtureId: 'women-test-1',
      sourceId: 'test',
      sourceName: 'Test',
      sourceUrl: 'https://www.icc-cricket.com',
      competitionId: 'ind-w-test-2027',
      competitionName: "Women's Test Series 2027",
      competitionCategory: 'INTERNATIONAL',
      competitionType: 'INTERNATIONAL',
      gender: 'WOMEN',
      format: 'TEST',
      season: '2027',
      status: 'UPCOMING',
      teamA: { teamId: 'ind-women', name: 'India Women', shortName: 'IND-W' },
      teamB: { teamId: 'aus-women', name: 'Australia Women', shortName: 'AUS-W' },
      venue: 'Brabourne Stadium',
      city: 'Mumbai',
      country: 'India',
      dedupeKey: 'test-women-test-1',
      startTimeUtc: new Date('2027-02-05T04:00:00Z'),
      istDate: '2027-02-05',
    },
  ]);
});

test.after(async () => {
  await closeWebSocketServer();
  if (httpServer) await new Promise((resolve) => httpServer.close(() => resolve()));
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test("Men's-only filtering excludes Women's fixtures, teams, and players non-destructively", async () => {
  const [t20All, testAll, t20SearchW, testSearchW, t20Teams, testTeams] = await Promise.all([
    request(baseUrl).get('/api/cricket/t20').query({ section: 'all' }),
    request(baseUrl).get('/api/cricket/test').query({ section: 'all' }),
    request(baseUrl).get('/api/cricket/t20').query({ section: 'matches', search: 'Women' }),
    request(baseUrl).get('/api/cricket/test').query({ section: 'matches', search: 'Women' }),
    request(baseUrl).get('/api/teams').query({ tab: 't20i' }),
    request(baseUrl).get('/api/teams').query({ tab: 'test' }),
  ]);

  assert.equal(t20All.status, 200);
  assert.deepEqual(t20All.body.matches.map((m) => m.fixtureId), ['men-t20i-1']);
  assert.equal(t20All.body.counts.matches, 1);
  assert.equal(t20All.body.counts.liveMatches, 1);
  assert.deepEqual(t20All.body.teams.map((t) => t.teamId).sort(), ['aus-men', 'ind-men']);
  assert.deepEqual(t20All.body.players.map((p) => p.playerId), ['p-men-1']);

  assert.equal(testAll.status, 200);
  assert.deepEqual(testAll.body.matches.map((m) => m.fixtureId), ['men-test-1']);
  assert.equal(testAll.body.counts.matches, 1);
  assert.equal(testAll.body.matches[0].currentScore.scores.length, 3, 'Test match preserves multi-innings independently');
  assert.deepEqual(testAll.body.teams.map((t) => t.teamId).sort(), ['aus-men', 'ind-men']);

  // Search for "Women" must return 0 matches in both Men's-only tabs
  assert.equal(t20SearchW.body.matches.length, 0);
  assert.equal(testSearchW.body.matches.length, 0);

  // Team listing API must exclude Women's teams on both tabs
  assert.ok(!t20Teams.body.teams.some((t) => t.gender === 'WOMEN'));
  assert.ok(!testTeams.body.teams.some((t) => t.gender === 'WOMEN'));

  // Non-destructive proof: Women's records are STILL preserved in MongoDB!
  assert.equal(await Fixture.countDocuments({ gender: 'WOMEN' }), 2);
  assert.equal(await Team.countDocuments({ gender: 'WOMEN' }), 1);
  assert.equal(await Player.countDocuments({ playerId: 'p-women-1' }), 1);
});

test('Live WS fixture_update delivers incremental T20 and Test updates cleanly', async () => {
  const received = [];
  const ws = new WebSocket(`${wsOrigin}/ws?matchId=hub-test`);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  ws.on('message', (raw) => received.push(JSON.parse(String(raw))));

  broadcastFixtureUpdate({
    fixtureId: 'men-test-1',
    gender: 'MEN',
    competitionName: 'Border-Gavaskar Trophy 2027',
    status: 'LIVE',
    testContext: { day: 3, session: 'Evening', followOn: false },
    currentScore: {
      scores: [
        { inning: 'India', runs: 412, wickets: 10, overs: '124.2' },
        { inning: 'Australia', runs: 298, wickets: 10, overs: '96.5' },
        { inning: 'India', runs: 151, wickets: 3, overs: '41.1' },
      ],
    },
  });

  await new Promise((r) => setTimeout(r, 120));
  ws.close();

  const update = received.find((e) => e.type === 'fixture_update' && e.fixtureId === 'men-test-1');
  assert.ok(update, 'WS client receives fixture_update for men-test-1');
  assert.equal(update.currentScore.scores[2].runs, 151);
});
