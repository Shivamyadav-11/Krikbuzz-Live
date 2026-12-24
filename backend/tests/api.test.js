const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const request = require('supertest');
const mongoose = require('mongoose');

const createApp = require('../src/app');
const User = require('../src/models/User');
const Match = require('../src/models/Match');
const Ball = require('../src/models/Ball');
const Prediction = require('../src/models/Prediction');
const Chat = require('../src/models/Chat');
const WinProbability = require('../src/models/WinProbability');
const simulator = require('../src/services/simulator');
const { scoreOverPredictions } = require('../src/services/predictionService');
const { chatRateLimiter } = require('../src/middleware/rateLimit');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/krikbuzz_live_test';

let app;
let server;
let fanToken;
let fan2Token;
let adminToken;

test.before(async () => {
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 8000 });
  await Promise.all([
    User.deleteMany({}),
    Match.deleteMany({}),
    Ball.deleteMany({}),
    Prediction.deleteMany({}),
    Chat.deleteMany({}),
    WinProbability.deleteMany({}),
  ]);
  chatRateLimiter.reset();

  await simulator.ensureDefaultMatches();
  app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));

  // Create seeded admin
  await User.create({
    name: 'Test Admin',
    email: 'admin@test.live',
    password: 'AdminPassword123!',
    role: 'ADMIN',
  });
});

test.after(async () => {
  simulator.stopAll();
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('GET /api/health returns exact ok payload', async () => {
  const res = await request(server).get('/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { status: 'ok' });
});

test('Auth signup, duplicate prevention, login, and role enforcement', async () => {
  // Signup Fan 1
  const signup1 = await request(server).post('/api/auth/signup').send({
    name: 'Shivam Fan',
    email: 'shivam@test.live',
    password: 'password123',
    role: 'ADMIN', // Attempt privilege escalation — must be ignored!
  });
  assert.equal(signup1.status, 201);
  assert.ok(signup1.body.token);
  assert.equal(signup1.body.user.role, 'FAN');
  fanToken = signup1.body.token;

  // Duplicate signup
  const dup = await request(server).post('/api/auth/signup').send({
    name: 'Shivam Dup',
    email: 'shivam@test.live',
    password: 'password123',
  });
  assert.equal(dup.status, 409);

  // Signup Fan 2
  const signup2 = await request(server).post('/api/auth/signup').send({
    name: 'Priya Fan',
    email: 'priya@test.live',
    password: 'password123',
  });
  assert.equal(signup2.status, 201);
  fan2Token = signup2.body.token;

  // Wrong password login
  const badLogin = await request(server).post('/api/auth/login').send({
    email: 'shivam@test.live',
    password: 'wrongpassword',
  });
  assert.equal(badLogin.status, 401);

  // Admin login
  const adminLogin = await request(server).post('/api/auth/login').send({
    email: 'admin@test.live',
    password: 'AdminPassword123!',
  });
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.body.user.role, 'ADMIN');
  adminToken = adminLogin.body.token;

  // Admin-only simulate endpoint blocks unauthenticated & FAN users
  const unauthSim = await request(server).post('/api/matches/demo/simulate').send({});
  assert.equal(unauthSim.status, 401);

  const fanSim = await request(server)
    .post('/api/matches/demo/simulate')
    .set('Authorization', `Bearer ${fanToken}`)
    .send({});
  assert.equal(fanSim.status, 403);

  const adminUsers = await request(server)
    .get('/api/admin/users')
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(adminUsers.status, 200);
  assert.ok(adminUsers.body.users.length >= 3);
});

test('Matches, admin simulation, balls replay endpoint, and Ask AI grounding', async () => {
  const matchesRes = await request(server).get('/api/matches');
  assert.equal(matchesRes.status, 200);
  assert.ok(matchesRes.body.matches.some((m) => m.matchId === 'demo'));

  // Simulate 3 controlled deliveries via admin endpoint
  const outcomes = [
    { kind: 'runs', runs: 4 },
    { kind: 'runs', runs: 6 },
    { kind: 'runs', runs: 1 },
  ];
  for (const outcome of outcomes) {
    const res = await request(server)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'step', outcome });
    assert.equal(res.status, 200);
    assert.ok(res.body.ball);
  }

  // Balls replay since=1 must return seq 2 and 3 in ascending order
  const replay = await request(server).get('/api/matches/demo/balls?since=1');
  assert.equal(replay.status, 200);
  assert.equal(replay.body.balls.length, 2);
  assert.equal(replay.body.balls[0].seq, 2);
  assert.equal(replay.body.balls[1].seq, 3);

  // Ask AI returns grounded exact stats
  const askRes = await request(server)
    .post('/api/matches/demo/ask')
    .send({ question: 'How many runs did the last over produce?' });
  assert.equal(askRes.status, 200);
  assert.match(askRes.body.answer, /11/);

  const topScorerRes = await request(server)
    .post('/api/matches/demo/ask')
    .send({ question: 'Who is the top scorer?' });
  assert.equal(topScorerRes.status, 200);
  assert.match(topScorerRes.body.answer, /Aarav Sharma/);

  // Unknown trivia must clearly state unavailable
  const unknownRes = await request(server)
    .post('/api/matches/demo/ask')
    .send({ question: 'Who won the FIFA World Cup in 1998?' });
  assert.equal(unknownRes.status, 200);
  assert.match(unknownRes.body.answer, /unavailable/i);
});

test('Predictions lock once over starts, prevent duplicates, score once, and populate leaderboard', async () => {
  // Over 1 already started -> MUST be rejected (409)
  const locked = await request(server)
    .post('/api/matches/demo/predictions')
    .set('Authorization', `Bearer ${fanToken}`)
    .send({ innings: 1, over: 1, bucket: '6-10' });
  assert.equal(locked.status, 409);

  // Over 2 not started -> Fan 1 picks 6-10, Fan 2 picks 0-5
  const p1 = await request(server)
    .post('/api/matches/demo/predictions')
    .set('Authorization', `Bearer ${fanToken}`)
    .send({ innings: 1, over: 2, bucket: '6-10' });
  assert.equal(p1.status, 201);

  // Duplicate prediction for same user/over -> 409
  const dupP1 = await request(server)
    .post('/api/matches/demo/predictions')
    .set('Authorization', `Bearer ${fanToken}`)
    .send({ innings: 1, over: 2, bucket: '11+' });
  assert.equal(dupP1.status, 409);

  const p2 = await request(server)
    .post('/api/matches/demo/predictions')
    .set('Authorization', `Bearer ${fan2Token}`)
    .send({ innings: 1, over: 2, bucket: '0-5' });
  assert.equal(p2.status, 201);

  // Finish over 1 (3 more legal balls) and bowl over 2 (totalling 8 runs -> bucket 6-10)
  for (let i = 0; i < 3; i += 1) {
    await simulator.simulateBall('demo', { kind: 'dot' });
  }
  const over2Outcomes = [
    { kind: 'runs', runs: 2 },
    { kind: 'runs', runs: 4 },
    { kind: 'dot' },
    { kind: 'runs', runs: 1 },
    { kind: 'runs', runs: 1 },
    { kind: 'dot' },
  ];
  for (const outcome of over2Outcomes) {
    await simulator.simulateBall('demo', outcome);
  }

  // Score over 2 (call twice to prove idempotency!)
  const firstScore = await scoreOverPredictions('demo', 1, 2);
  assert.equal(firstScore.scoredCount, 2);
  assert.equal(firstScore.actualRuns, 8);

  const secondScore = await scoreOverPredictions('demo', 1, 2);
  assert.equal(secondScore.scoredCount, 0);

  const lbRes = await request(server).get('/api/matches/demo/leaderboard');
  assert.equal(lbRes.status, 200);
  assert.equal(lbRes.body.leaderboard.length, 2);
  assert.equal(lbRes.body.leaderboard[0].name, 'Shivam Fan');
  assert.equal(lbRes.body.leaderboard[0].totalPoints, 10);
  assert.equal(lbRes.body.leaderboard[0].correctPredictions, 1);
  assert.equal(lbRes.body.leaderboard[1].name, 'Priya Fan');
  assert.equal(lbRes.body.leaderboard[1].totalPoints, 3);
});

test('Fan chat moderation rejects abusive content with 422 and enforces 5 msg / 10s rate limit', async () => {
  chatRateLimiter.reset();

  // Abusive message -> HTTP 422
  const abusive = await request(server)
    .post('/api/matches/demo/chat')
    .set('Authorization', `Bearer ${fanToken}`)
    .send({ text: 'You are a fucking idiot' });
  assert.equal(abusive.status, 422);

  // Send 4 more valid messages (total 5 recorded within 10s window including attempt above)
  // Reset limiter to verify exact 5 allowed + 6th blocked with 429
  chatRateLimiter.reset();
  for (let i = 1; i <= 5; i += 1) {
    const ok = await request(server)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: `Great shot #${i}!` });
    assert.equal(ok.status, 201);
  }

  const blocked = await request(server)
    .post('/api/matches/demo/chat')
    .set('Authorization', `Bearer ${fanToken}`)
    .send({ text: 'Message number 6 should be rate limited' });
  assert.equal(blocked.status, 429);

  // Verify abusive message is never returned in public chat history
  const history = await request(server).get('/api/matches/demo/chat');
  assert.equal(history.status, 200);
  assert.equal(history.body.messages.some((m) => /fucking/i.test(m.text)), false);
});

test('GET /api/matches/:id/win-probability returns valid 100%-sum probability and avoids duplicate snapshots', async () => {
  const wp1 = await request(server).get('/api/matches/demo/win-probability');
  assert.equal(wp1.status, 200);
  assert.ok(wp1.body.current);
  assert.equal(
    wp1.body.current.teamAProbability + wp1.body.current.teamBProbability,
    100
  );
  const countAfterFirst = wp1.body.history.length;

  // Calling again without any new delivery must NOT create a duplicate snapshot
  const wp2 = await request(server).get('/api/matches/demo/win-probability');
  assert.equal(wp2.status, 200);
  assert.equal(wp2.body.history.length, countAfterFirst);
});
