const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const request = require('supertest');
const { WebSocket } = require('ws');

const PRIMARY_TEST_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_primary_iso_test';
const SIM_TEST_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_sim_iso_test';

const createApp = require('../src/app');
const { initWebSocketServer, closeWebSocketServer } = require('../src/sockets/wsServer');
const { connectIplSimDb, closeIplSimDb } = require('../src/services/iplSimDb');
const { scoreOverPredictions } = require('../src/services/predictionService');
const Chat = require('../src/models/Chat');
const Prediction = require('../src/models/Prediction');

let httpServer;
let baseUrl;
let wsOrigin;
let simModels;

test.before(async () => {
  process.env.JWT_SECRET = 'test_jwt_secret_for_chat_pred_isolation_32chars';
  await mongoose.connect(PRIMARY_TEST_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();

  simModels = await connectIplSimDb(SIM_TEST_URI);
  await simModels.Match.db.dropDatabase();

  const app = createApp();
  httpServer = http.createServer(app);
  await initWebSocketServer(httpServer);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  baseUrl = `http://127.0.0.1:${port}`;
  wsOrigin = `ws://127.0.0.1:${port}`;

  // Seed Match 1 (CSK vs GT) and Match 2 (LSG vs MI) ONLY in the isolated sim DB
  await simModels.Match.create([
    {
      matchId: 'ipl2027-sim-m01',
      title: 'Chennai Super Kings vs Gujarat Titans',
      format: 'T20',
      status: 'LIVE',
      currentInnings: 1,
      teams: {
        teamA: 'Chennai Super Kings',
        teamB: 'Gujarat Titans',
        batting: 'Chennai Super Kings',
        bowling: 'Gujarat Titans',
      },
      lockedOver: { cycle: 1, innings: 1, over: 0 },
      isDemo: true,
      sourceType: 'SIMULATED',
      metadata: { maxOvers: 20, competitionType: 'IPL', competitionId: 'ipl-2027-sim' },
    },
    {
      matchId: 'ipl2027-sim-m02',
      title: 'Lucknow Super Giants vs Mumbai Indians',
      format: 'T20',
      status: 'LIVE',
      currentInnings: 1,
      teams: {
        teamA: 'Lucknow Super Giants',
        teamB: 'Mumbai Indians',
        batting: 'Lucknow Super Giants',
        bowling: 'Mumbai Indians',
      },
      lockedOver: { cycle: 1, innings: 1, over: 0 },
      isDemo: true,
      sourceType: 'SIMULATED',
      metadata: { maxOvers: 20, competitionType: 'IPL', competitionId: 'ipl-2027-sim' },
    },
  ]);
});

test.after(async () => {
  await closeWebSocketServer();
  if (httpServer) await new Promise((resolve) => httpServer.close(() => resolve()));
  if (simModels?.Match?.db) await simModels.Match.db.dropDatabase();
  await closeIplSimDb();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('Match-wise Chat, Predictions, Leaderboard & WS rooms stay isolated in dedicated sim DB', async () => {
  // Sign up fan on PRIMARY auth DB
  const signup = await request(baseUrl).post('/api/auth/signup').send({
    name: 'IPL Fan One',
    email: 'iplfan1@example.com',
    password: 'password123',
  });
  assert.equal(signup.status, 201);
  const token = signup.body.token;
  const auth = { Authorization: `Bearer ${token}` };

  // Subscribe two separate WebSocket clients to Match 1 and Match 2 rooms
  const m1Events = [];
  const m2Events = [];
  const ws1 = new WebSocket(`${wsOrigin}/ws?matchId=ipl2027-sim-m01`);
  const ws2 = new WebSocket(`${wsOrigin}/ws?matchId=ipl2027-sim-m02`);
  await Promise.all([
    new Promise((res, rej) => { ws1.once('open', res); ws1.once('error', rej); }),
    new Promise((res, rej) => { ws2.once('open', res); ws2.once('error', rej); }),
  ]);
  ws1.on('message', (raw) => m1Events.push(JSON.parse(String(raw))));
  ws2.on('message', (raw) => m2Events.push(JSON.parse(String(raw))));

  // 1-2. Post independent chat messages to CSK vs GT (m01) and LSG vs MI (m02)
  const c1 = await request(baseUrl)
    .post('/api/matches/ipl2027-sim-m01/chat')
    .set(auth)
    .send({ text: 'Whistle Podu CSK!' });
  assert.equal(c1.status, 201);
  assert.equal(c1.body.message.matchId, 'ipl2027-sim-m01');

  const c2 = await request(baseUrl)
    .post('/api/matches/ipl2027-sim-m02/chat')
    .set(auth)
    .send({ text: 'Go Mumbai Indians!' });
  assert.equal(c2.status, 201);
  assert.equal(c2.body.message.matchId, 'ipl2027-sim-m02');

  await new Promise((r) => setTimeout(r, 120));
  ws1.close();
  ws2.close();

  // 3-4. Verify WS room isolation
  assert.ok(m1Events.some((e) => e.type === 'chat_message' && e.text === 'Whistle Podu CSK!'));
  assert.ok(!m1Events.some((e) => e.text === 'Go Mumbai Indians!'), 'm02 chat must not leak to m01 WS room');
  assert.ok(m2Events.some((e) => e.type === 'chat_message' && e.text === 'Go Mumbai Indians!'));
  assert.ok(!m2Events.some((e) => e.text === 'Whistle Podu CSK!'), 'm01 chat must not leak to m02 WS room');

  // 5. Verify chat history persistence & isolation
  const [h1, h2] = await Promise.all([
    request(baseUrl).get('/api/matches/ipl2027-sim-m01/chat'),
    request(baseUrl).get('/api/matches/ipl2027-sim-m02/chat'),
  ]);
  assert.equal(h1.status, 200);
  assert.equal(h1.body.messages.length, 1);
  assert.equal(h1.body.messages[0].text, 'Whistle Podu CSK!');
  assert.equal(h2.status, 200);
  assert.equal(h2.body.messages.length, 1);
  assert.equal(h2.body.messages[0].text, 'Go Mumbai Indians!');

  // 6-7. Submit Over 1 predictions independently for BOTH matches
  const p1 = await request(baseUrl)
    .post('/api/matches/ipl2027-sim-m01/predictions')
    .set(auth)
    .send({ innings: 1, over: 1, bucket: '6-10' });
  assert.equal(p1.status, 201);
  assert.equal(p1.body.prediction.matchId, 'ipl2027-sim-m01');

  const p2 = await request(baseUrl)
    .post('/api/matches/ipl2027-sim-m02/predictions')
    .set(auth)
    .send({ innings: 1, over: 1, bucket: '0-5' });
  assert.equal(p2.status, 201);
  assert.equal(p2.body.prediction.matchId, 'ipl2027-sim-m02');

  // 8. Lock Over 1 in m01 ONLY; verify m02 Over 1 remains independent and openWindow updates per match
  await simModels.Match.updateOne(
    { matchId: 'ipl2027-sim-m01' },
    { $set: { 'lockedOver.over': 1 } }
  );
  const [mp1, mp2] = await Promise.all([
    request(baseUrl).get('/api/matches/ipl2027-sim-m01/predictions').set(auth),
    request(baseUrl).get('/api/matches/ipl2027-sim-m02/predictions').set(auth),
  ]);
  assert.equal(mp1.status, 200);
  assert.equal(mp1.body.openWindow.over, 2, 'm01 Over 1 locked -> Over 2 open');
  assert.equal(mp2.status, 200);
  assert.equal(mp2.body.openWindow.over, 1, 'm02 Over 1 stays unlocked independently');

  // 9. Verify 10/3/0 scoring + cross-DB user display name lookup on leaderboard
  await simModels.Ball.create({
    matchId: 'ipl2027-sim-m01',
    cycle: 1,
    seq: 1,
    innings: 1,
    over: 1,
    ball: 1,
    displayOver: '0.1',
    batsman: 'Ruturaj Gaikwad',
    bowler: 'Rashid Khan',
    runs: 8,
    totalBallRuns: 8,
    wickets: 0,
    isLegal: true,
    commentary: 'test ball',
  });
  const scoreRes = await scoreOverPredictions('ipl2027-sim-m01', 1, 1, 1);
  assert.equal(scoreRes.scoredCount, 1);
  assert.equal(scoreRes.actualRuns, 8);
  assert.equal(scoreRes.leaderboard[0].totalPoints, 10, 'Exact bucket match scores 10 pts');
  assert.equal(scoreRes.leaderboard[0].name, 'IPL Fan One', 'Leaderboard resolves real user name from primary auth DB');

  // m02 prediction remains PENDING with 0 pts
  const lb2 = await request(baseUrl).get('/api/matches/ipl2027-sim-m02/leaderboard');
  assert.equal(lb2.status, 200);
  assert.equal(lb2.body.leaderboard[0].totalPoints, 0);

  // 10. Complete m01: history stays accessible, new predictions return 409
  await simModels.Match.updateOne(
    { matchId: 'ipl2027-sim-m01' },
    { $set: { status: 'COMPLETED' } }
  );
  const completedChat = await request(baseUrl).get('/api/matches/ipl2027-sim-m01/chat');
  assert.equal(completedChat.status, 200);
  assert.equal(completedChat.body.messages.length, 1);
  const completedPreds = await request(baseUrl)
    .get('/api/matches/ipl2027-sim-m01/predictions')
    .set(auth);
  assert.equal(completedPreds.status, 200);
  assert.equal(completedPreds.body.predictions.length, 1);
  const blockedPost = await request(baseUrl)
    .post('/api/matches/ipl2027-sim-m01/predictions')
    .set(auth)
    .send({ innings: 1, over: 2, bucket: '6-10' });
  assert.equal(blockedPost.status, 409);

  // 11. Verify ZERO ipl2027-sim-* Chat/Prediction docs leaked to PRIMARY DB
  assert.equal(await Chat.countDocuments({ matchId: /^ipl2027-sim-/ }), 0);
  assert.equal(await Prediction.countDocuments({ matchId: /^ipl2027-sim-/ }), 0);
  assert.equal(await simModels.Chat.countDocuments({ matchId: /^ipl2027-sim-/ }), 2);
  assert.equal(await simModels.Prediction.countDocuments({ matchId: /^ipl2027-sim-/ }), 2);
});
