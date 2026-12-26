const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_points_table_test';

const createApp = require('../src/app');
const Fixture = require('../src/models/Fixture');
const {
  oversToDecimal,
  formatNrr,
  calculateIplPointsTable,
} = require('../src/services/iplPointsTableService');
const { getIpl2027TeamList } = require('../src/services/providers/ipl2027Catalog');

let app;

test.before(async () => {
  process.env.JWT_SECRET = 'test_jwt_secret_for_points_table_at_least_32_chars';
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();
  app = createApp();
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('oversToDecimal and formatNrr follow official cricket notation', () => {
  assert.equal(oversToDecimal(20), 20);
  assert.ok(Math.abs(oversToDecimal(19.3) - 19.5) < 1e-9);
  assert.ok(Math.abs(oversToDecimal(18.2) - (18 + 2 / 6)) < 1e-9);
  assert.equal(oversToDecimal(0), 0);
  assert.equal(formatNrr(1.25), '+1.250');
  assert.equal(formatNrr(-0.5), '-0.500');
  assert.equal(formatNrr(0), '0.000');
});

test('calculateIplPointsTable enforces official points, all-out 20-over NRR, tie-breakers, and excludes demo/T20I', () => {
  const teams = getIpl2027TeamList();

  // Empty season returns honest empty state
  const empty = calculateIplPointsTable({ teams, fixtures: [], season: '2027' });
  assert.equal(empty.hasMatches, false);
  assert.deepEqual(empty.standings, []);
  assert.equal(empty.message, 'IPL 2027 points table will appear when official matches begin.');

  const sampleFixtures = [
    // CSK beats MI; MI all out in 18.2 overs -> counts as full 20.0 overs quota!
    {
      isDemo: false,
      season: '2027',
      status: 'COMPLETED',
      teamA: { teamId: 'ipl-csk', name: 'Chennai Super Kings', shortName: 'CSK' },
      teamB: { teamId: 'ipl-mi', name: 'Mumbai Indians', shortName: 'MI' },
      currentScore: {
        scores: [
          { teamId: 'ipl-csk', inning: 'CSK', runs: 180, wickets: 5, overs: 20 },
          { teamId: 'ipl-mi', inning: 'MI', runs: 150, wickets: 10, overs: 18.2 },
        ],
      },
      result: { winnerTeamId: 'ipl-csk', description: 'CSK won by 30 runs' },
    },
    // RCB vs KKR abandoned -> 1 pt each, NRR untouched
    {
      isDemo: false,
      season: '2027',
      status: 'ABANDONED',
      teamA: { teamId: 'ipl-rcb', name: 'Royal Challengers Bengaluru', shortName: 'RCB' },
      teamB: { teamId: 'ipl-kkr', name: 'Kolkata Knight Riders', shortName: 'KKR' },
      result: { isNoResult: true, description: 'Match abandoned without a ball bowled' },
    },
    // Simulated demo match -> MUST BE IGNORED
    {
      isDemo: true,
      season: '2027',
      status: 'COMPLETED',
      teamA: { teamId: 'ipl-mi', name: 'Mumbai Indians', shortName: 'MI' },
      teamB: { teamId: 'ipl-csk', name: 'Chennai Super Kings', shortName: 'CSK' },
      currentScore: {
        scores: [
          { teamId: 'ipl-mi', runs: 300, wickets: 0, overs: 20 },
          { teamId: 'ipl-csk', runs: 100, wickets: 10, overs: 10 },
        ],
      },
      result: { winnerTeamId: 'ipl-mi', description: 'Fake demo win' },
    },
  ];

  const table = calculateIplPointsTable({ teams, fixtures: sampleFixtures, season: '2027' });
  assert.equal(table.hasMatches, true);
  assert.equal(table.completedMatchesCount, 2);
  assert.equal(table.standings.length, 10);

  // #1 CSK: 1W, 2 pts, NRR = (180/20) - (150/20) = +1.500
  const csk = table.standings[0];
  assert.equal(csk.shortName, 'CSK');
  assert.equal(csk.points, 2);
  assert.equal(csk.won, 1);
  assert.equal(csk.nrr, 1.5);
  assert.equal(csk.nrrDisplay, '+1.500');

  // KKR & RCB tied on 1 pt, alphabetical tie-break
  assert.equal(table.standings[1].shortName, 'KKR');
  assert.equal(table.standings[1].noResult, 1);
  assert.equal(table.standings[1].points, 1);
  assert.equal(table.standings[2].shortName, 'RCB');
  assert.equal(table.standings[2].points, 1);

  // MI: 1L, 0 pts, NRR = (150/20) - (180/20) = -1.500
  const mi = table.standings.find((r) => r.shortName === 'MI');
  assert.equal(mi.lost, 1);
  assert.equal(mi.points, 0);
  assert.equal(mi.nrr, -1.5);
  assert.equal(mi.position, 10);
});

test('GET /api/cricket/ipl/points-table returns empty state initially and excludes T20I & demo matches', async () => {
  const emptyRes = await request(app).get('/api/cricket/ipl/points-table').query({ season: '2027' });
  assert.equal(emptyRes.status, 200);
  assert.equal(emptyRes.body.hasMatches, false);
  assert.deepEqual(emptyRes.body.standings, []);
  assert.equal(emptyRes.body.message, 'IPL 2027 points table will appear when official matches begin.');

  // Insert one real IPL completed match, one T20I completed match, and one demo match
  await Fixture.create([
    {
      fixtureId: 'pt-ipl-m1',
      sourceId: 'isolated-test',
      dedupeKey: 'pt-ipl-m1',
      competitionId: 'ipl-2027',
      competitionName: 'Indian Premier League 2027',
      competitionCategory: 'FRANCHISE',
      competitionType: 'IPL',
      season: '2027',
      teamA: { teamId: 'ipl-srh', name: 'Sunrisers Hyderabad', shortName: 'SRH' },
      teamB: { teamId: 'ipl-rr', name: 'Rajasthan Royals', shortName: 'RR' },
      format: 'T20',
      gender: 'MEN',
      venue: 'Rajiv Gandhi Stadium',
      city: 'Hyderabad',
      country: 'India',
      startTimeUtc: new Date('2027-04-01T14:00:00Z'),
      istDate: '2027-04-01',
      status: 'COMPLETED',
      currentScore: {
        scores: [
          { teamId: 'ipl-srh', inning: 'SRH', runs: 210, wickets: 4, overs: 20 },
          { teamId: 'ipl-rr', inning: 'RR', runs: 190, wickets: 8, overs: 20 },
        ],
      },
      result: { winnerTeamId: 'ipl-srh', description: 'SRH won by 20 runs' },
      sourceName: 'Isolated Test Fixture',
    },
    {
      fixtureId: 'pt-t20i-m1',
      sourceId: 'isolated-test',
      dedupeKey: 'pt-t20i-m1',
      competitionId: 'ind-aus-t20i-2027',
      competitionName: 'India vs Australia T20I',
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
      startTimeUtc: new Date('2027-04-02T14:00:00Z'),
      istDate: '2027-04-02',
      status: 'COMPLETED',
      result: { winnerTeamId: 'ind-men', description: 'IND won' },
      sourceName: 'Isolated Test Fixture',
    },
    {
      fixtureId: 'pt-demo-m1',
      sourceId: 'isolated-test',
      dedupeKey: 'pt-demo-m1',
      competitionId: 'ipl-2027',
      competitionName: 'Simulated Demo Match',
      competitionCategory: 'FRANCHISE',
      competitionType: 'IPL',
      season: '2027',
      isDemo: true,
      teamA: { teamId: 'ipl-mi', name: 'Mumbai Indians', shortName: 'MI' },
      teamB: { teamId: 'ipl-csk', name: 'Chennai Super Kings', shortName: 'CSK' },
      format: 'T20',
      gender: 'MEN',
      venue: 'Demo Arena',
      city: 'Mumbai',
      country: 'India',
      startTimeUtc: new Date('2027-04-03T14:00:00Z'),
      istDate: '2027-04-03',
      status: 'COMPLETED',
      result: { winnerTeamId: 'ipl-mi', description: 'Simulated win' },
      sourceName: 'Simulated',
    },
  ]);

  const res = await request(app).get('/api/cricket/ipl/points-table').query({ season: '2027' });
  assert.equal(res.status, 200);
  assert.equal(res.body.hasMatches, true);
  assert.equal(res.body.completedMatchesCount, 1);
  assert.equal(res.body.standings[0].shortName, 'SRH');
  assert.equal(res.body.standings[0].points, 2);
  assert.equal(res.body.standings[0].nrr, 1.0);
  assert.equal(res.body.standings[9].shortName, 'RR');
  assert.equal(res.body.standings[9].nrr, -1.0);
});
