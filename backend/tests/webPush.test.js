const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const request = require('supertest');

const createApp = require('../src/app');
const User = require('../src/models/User');
const PushSubscription = require('../src/models/PushSubscription');
const {
  sendWicketNotification,
  resetPushCooldown,
} = require('../src/services/pushService');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/krikbuzz_live_push_test';

let server;
let user1Token;
let user2Token;

test.before(async () => {
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 8000 });
  await Promise.all([User.deleteMany({}), PushSubscription.deleteMany({})]);
  resetPushCooldown();

  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, resolve));

  const u1 = await request(server).post('/api/auth/signup').send({
    name: 'Push Fan One',
    email: 'push1@test.live',
    password: 'password123',
  });
  user1Token = u1.body.token;

  const u2 = await request(server).post('/api/auth/signup').send({
    name: 'Push Fan Two',
    email: 'push2@test.live',
    password: 'password123',
  });
  user2Token = u2.body.token;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('Push endpoints enforce auth, validate HTTPS endpoint, store per user, and unsubscribe cleanly', async () => {
  const pubRes = await request(server).get('/api/push/public-key');
  assert.equal(pubRes.status, 200);
  assert.equal(typeof pubRes.body.enabled, 'boolean');
  assert.equal(pubRes.body.privateKey, undefined);

  // Unauthenticated subscribe must return 401
  const unauth = await request(server).post('/api/push/subscribe').send({});
  assert.equal(unauth.status, 401);

  // Non-HTTPS endpoint rejected with 400
  const invalid = await request(server)
    .post('/api/push/subscribe')
    .set('Authorization', `Bearer ${user1Token}`)
    .send({
      subscription: {
        endpoint: 'http://insecure.example.com/push/1',
        keys: { p256dh: 'abc', auth: 'def' },
      },
    });
  assert.equal(invalid.status, 400);

  // Subscribe User 1 and User 2
  const sub1 = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/user1-valid',
    keys: { p256dh: 'key-p256dh-1', auth: 'key-auth-1' },
  };
  const sub2 = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/user2-expired',
    keys: { p256dh: 'key-p256dh-2', auth: 'key-auth-2' },
  };

  const s1 = await request(server)
    .post('/api/push/subscribe')
    .set('Authorization', `Bearer ${user1Token}`)
    .send({ subscription: sub1, matchId: 'demo' });
  assert.equal(s1.status, 201);

  const s2 = await request(server)
    .post('/api/push/subscribe')
    .set('Authorization', `Bearer ${user2Token}`)
    .send({ subscription: sub2, matchId: 'demo' });
  assert.equal(s2.status, 201);

  // Status scoped per user
  const status1 = await request(server)
    .get('/api/push/status')
    .set('Authorization', `Bearer ${user1Token}`);
  assert.equal(status1.status, 200);
  assert.equal(status1.body.subscribed, true);
  assert.equal(status1.body.count, 1);
  assert.equal(status1.body.subscriptions[0].endpoint, sub1.endpoint);

  // User 1 cannot unsubscribe User 2's endpoint
  const crossDel = await request(server)
    .delete('/api/push/unsubscribe')
    .set('Authorization', `Bearer ${user1Token}`)
    .send({ endpoint: sub2.endpoint });
  assert.equal(crossDel.status, 200);
  assert.equal(crossDel.body.deletedCount, 0);

  // User 1 unsubscribes their own endpoint
  const ownDel = await request(server)
    .delete('/api/push/unsubscribe')
    .set('Authorization', `Bearer ${user1Token}`)
    .send({ endpoint: sub1.endpoint });
  assert.equal(ownDel.status, 200);
  assert.equal(ownDel.body.deletedCount, 1);

  // Re-subscribe User 1 for next notification test
  await request(server)
    .post('/api/push/subscribe')
    .set('Authorization', `Bearer ${user1Token}`)
    .send({ subscription: sub1, matchId: 'demo' });
});

test('sendWicketNotification enforces 1/min demo cooldown, skips non-wickets, and deletes expired 410/404 subscriptions', async () => {
  resetPushCooldown();
  const sentTo = [];

  const mockWebPush = {
    async sendNotification(sub, _payload) {
      if (sub.endpoint.includes('expired')) {
        const err = new Error('Gone');
        err.statusCode = 410;
        throw err;
      }
      sentTo.push(sub.endpoint);
    },
  };

  // Non-wicket skipped
  const nonWicket = await sendWicketNotification(
    { matchId: 'demo', ball: { isWicket: false, seq: 1 } },
    { webPushImpl: mockWebPush, getRedis: () => null }
  );
  assert.equal(nonWicket.skipped, 'not-wicket');
  assert.equal(sentTo.length, 0);

  // First wicket sends to valid sub and deletes expired (410) sub
  const firstWicket = await sendWicketNotification(
    {
      matchId: 'demo',
      ball: {
        isWicket: true,
        seq: 2,
        dismissedPlayer: 'Aarav Sharma',
        wicketType: 'bowled',
        bowler: 'Aditya Kamath',
        totalRuns: 10,
        totalWickets: 1,
        displayOver: '0.2',
      },
      match: { title: 'Mumbai Mavericks vs Bengaluru Royals', isDemo: true },
    },
    { webPushImpl: mockWebPush, getRedis: () => null, cooldownMs: 60000 }
  );
  assert.equal(firstWicket.sent, 1);
  assert.equal(firstWicket.deleted, 1);
  assert.equal(sentTo.length, 1);

  // Verify expired subscription was deleted from MongoDB, valid kept
  const remaining = await PushSubscription.find({}).lean();
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].endpoint, 'https://fcm.googleapis.com/fcm/send/user1-valid');

  // Second wicket immediately after -> MUST be rate-limited (at most 1 per minute for demo!)
  const secondWicket = await sendWicketNotification(
    {
      matchId: 'demo',
      ball: { isWicket: true, seq: 3, dismissedPlayer: 'Rohan Kulkarni' },
      match: { isDemo: true },
    },
    { webPushImpl: mockWebPush, getRedis: () => null, cooldownMs: 60000 }
  );
  assert.equal(secondWicket.skipped, 'rate-limited');
  assert.equal(secondWicket.sent, 0);
  assert.equal(sentTo.length, 1);
});
