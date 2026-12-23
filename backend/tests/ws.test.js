const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const { io: createClient } = require('socket.io-client');

const createApp = require('../src/app');
const Match = require('../src/models/Match');
const Ball = require('../src/models/Ball');
const simulator = require('../src/services/simulator');
const {
  initWebSocketServer,
  broadcastBall,
  closeWebSocketServer,
} = require('../src/sockets/wsServer');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/krikbuzz_live_ws_test';

let server;
let port;

test.before(async () => {
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 8000 });
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({})]);
  await simulator.ensureDefaultMatches();

  const app = createApp();
  server = http.createServer(app);
  await initWebSocketServer(server);
  simulator.registerHooks({
    onBall: (ballEvent) => broadcastBall(ballEvent.matchId, ballEvent),
  });
  await new Promise((resolve) => server.listen(0, resolve));
  port = server.address().port;
});

test.after(async () => {
  simulator.stopAll();
  await closeWebSocketServer();
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('50 concurrent WebSocket clients receive live ball within 1 second', async () => {
  const clientCount = 50;
  const clients = [];
  const receivedByClient = new Array(clientCount).fill(null);

  await Promise.all(
    Array.from({ length: clientCount }, (_, idx) => {
      return new Promise((resolve, reject) => {
        const socket = createClient(`http://127.0.0.1:${port}`, {
          path: '/ws',
          transports: ['websocket'],
          query: { matchId: 'demo' },
        });
        clients.push(socket);
        socket.on('connect', resolve);
        socket.on('connect_error', reject);
        socket.on('ball', (ball) => {
          receivedByClient[idx] = ball;
        });
      });
    })
  );

  const startTime = Date.now();
  await simulator.simulateBall('demo', { kind: 'runs', runs: 6 });

  // Wait up to 1 second for all 50 clients
  await new Promise((resolve, reject) => {
    const deadline = startTime + 1000;
    const check = setInterval(() => {
      if (receivedByClient.every((b) => b && b.seq === 1)) {
        clearInterval(check);
        resolve();
      } else if (Date.now() > deadline) {
        clearInterval(check);
        const count = receivedByClient.filter(Boolean).length;
        reject(new Error(`Only ${count}/${clientCount} clients received ball within 1s`));
      }
    }, 15);
  });

  const elapsedMs = Date.now() - startTime;
  assert.ok(elapsedMs <= 1000, `Expected <=1000ms fanout, got ${elapsedMs}ms`);

  for (const s of clients) s.close();
});

test('Reconnection with since=<seq> replays all missed balls in ascending order', async () => {
  // Simulate 3 more balls (seq 2, 3, 4) while client is disconnected
  await simulator.simulateBall('demo', { kind: 'runs', runs: 4 });
  await simulator.simulateBall('demo', { kind: 'runs', runs: 1 });
  await simulator.simulateBall('demo', { kind: 'dot' });

  const replayed = [];
  const socket = createClient(`http://127.0.0.1:${port}`, {
    path: '/ws',
    transports: ['websocket'],
    query: { matchId: 'demo', since: '1' },
  });

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Replay timed out')), 3000);
    socket.on('ball', (ball) => {
      replayed.push(ball);
      if (replayed.length === 3) {
        clearTimeout(timeout);
        resolve();
      }
    });
    socket.on('connect_error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });

  assert.deepEqual(
    replayed.map((b) => b.seq),
    [2, 3, 4]
  );
  assert.equal(replayed[0].type, 'ball');
  assert.equal(replayed[0].runs, 4);

  socket.close();
});
