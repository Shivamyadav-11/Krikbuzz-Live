const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const request = require('supertest');

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_overall_lb_test';

const createApp = require('../src/app');
const User = require('../src/models/User');
const Match = require('../src/models/Match');
const Prediction = require('../src/models/Prediction');

let httpServer;
let baseUrl;

test.before(async () => {
  process.env.JWT_SECRET = 'test_jwt_secret_for_overall_lb_32chars';
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();

  const app = createApp();
  httpServer = http.createServer(app);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  if (httpServer) await new Promise((resolve) => httpServer.close(() => resolve()));
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('GET /api/leaderboard aggregates only SCORED predictions from COMPLETED matches across all competitions', async () => {
  const [alice, bob, carol] = await User.create([
    { name: 'Alice', email: 'alice@test.local', password: 'password123', role: 'fan' },
    { name: 'Bob', email: 'bob@test.local', password: 'password123', role: 'fan' },
    { name: 'Carol', email: 'carol@test.local', password: 'password123', role: 'fan' },
  ]);

  await Match.create([
    {
      matchId: 'ipl-completed-1',
      title: 'CSK vs MI',
      format: 'T20',
      venue: 'Chennai',
      teams: { teamA: 'CSK', teamB: 'MI', batting: 'CSK', bowling: 'MI' },
      status: 'COMPLETED',
    },
    {
      matchId: 'wc-completed-1',
      title: 'IND vs AUS',
      format: 'T20',
      venue: 'Cape Town',
      teams: { teamA: 'IND', teamB: 'AUS', batting: 'IND', bowling: 'AUS' },
      status: 'COMPLETED',
    },
    {
      matchId: 'test-completed-1',
      title: 'IND vs ENG',
      format: 'TEST',
      venue: 'Mumbai',
      teams: { teamA: 'IND', teamB: 'ENG', batting: 'IND', bowling: 'ENG' },
      status: 'COMPLETED',
    },
    {
      matchId: 'ipl-live-1',
      title: 'RCB vs KKR',
      format: 'T20',
      venue: 'Bengaluru',
      teams: { teamA: 'RCB', teamB: 'KKR', batting: 'RCB', bowling: 'KKR' },
      status: 'LIVE',
    },
  ]);

  await Prediction.create([
    // Alice: 10 (IPL) + 10 (WC) = 20 pts, 2/2 exact = 100.0%
    { userId: alice._id, matchId: 'ipl-completed-1', cycle: 1, innings: 1, over: 1, bucket: '6-10', points: 10, status: 'SCORED' },
    { userId: alice._id, matchId: 'wc-completed-1', cycle: 1, innings: 1, over: 1, bucket: '0-5', points: 10, status: 'SCORED' },
    // Bob: 10 (IPL) + 10 (Test) = 20 pts, 2/3 exact (0 miss on WC) = 66.7% -> tie-break behind Alice!
    { userId: bob._id, matchId: 'ipl-completed-1', cycle: 1, innings: 1, over: 2, bucket: '6-10', points: 10, status: 'SCORED' },
    { userId: bob._id, matchId: 'test-completed-1', cycle: 1, innings: 1, over: 1, bucket: '0-5', points: 10, status: 'SCORED' },
    { userId: bob._id, matchId: 'wc-completed-1', cycle: 1, innings: 1, over: 2, bucket: '11+', points: 0, status: 'SCORED' },
    // Carol: 3 (adjacent on IPL completed), plus PENDING on completed (must NOT count), plus SCORED on LIVE match (must NOT count)
    { userId: carol._id, matchId: 'ipl-completed-1', cycle: 1, innings: 1, over: 3, bucket: '6-10', points: 3, status: 'SCORED' },
    { userId: carol._id, matchId: 'wc-completed-1', cycle: 1, innings: 1, over: 3, bucket: '6-10', points: 0, status: 'PENDING' },
    { userId: carol._id, matchId: 'ipl-live-1', cycle: 1, innings: 1, over: 1, bucket: '6-10', points: 10, status: 'SCORED' },
  ]);

  const res = await request(baseUrl).get('/api/leaderboard');
  assert.equal(res.status, 200);
  assert.equal(res.body.completedMatchesCount, 3);
  const lb = res.body.leaderboard;
  assert.equal(lb.length, 3);

  assert.equal(lb[0].name, 'Alice');
  assert.equal(lb[0].rank, 1);
  assert.equal(lb[0].totalPoints, 20);
  assert.equal(lb[0].totalPredictions, 2);
  assert.equal(lb[0].correctPredictions, 2);
  assert.equal(lb[0].accuracy, 100);

  assert.equal(lb[1].name, 'Bob');
  assert.equal(lb[1].rank, 2);
  assert.equal(lb[1].totalPoints, 20);
  assert.equal(lb[1].totalPredictions, 3);
  assert.equal(lb[1].correctPredictions, 2);
  assert.equal(lb[1].accuracy, 66.7);

  assert.equal(lb[2].name, 'Carol');
  assert.equal(lb[2].rank, 3);
  assert.equal(lb[2].totalPoints, 3);
  assert.equal(lb[2].totalPredictions, 1);
  assert.equal(lb[2].correctPredictions, 0);
  assert.equal(lb[2].accuracy, 0);
});
