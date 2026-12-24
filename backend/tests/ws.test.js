const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const WebSocket = require('ws');

const createApp = require('../src/app');
const Match = require('../src/models/Match');
const Ball = require('../src/models/Ball');
const simulator = require('../src/services/simulator');
const {
  initWebSocketServer,
  broadcastBall,
  broadcastBallUpdate,
  broadcastWinProbability,
  broadcastChat,
  closeWebSocketServer,
  createWSHub,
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
    onBallUpdate: (ballUpdate) => broadcastBallUpdate(ballUpdate.matchId, ballUpdate),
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

test('50 concurrent plain ws clients receive live ball within 1 second (no handshake)', async () => {
  const clientCount = 50;
  const clients = [];
  const receivedByClient = new Array(clientCount).fill(null);

  await Promise.all(
    Array.from({ length: clientCount }, (_, idx) => {
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
        clients.push(ws);
        ws.on('open', resolve);
        ws.on('error', reject);
        ws.on('message', (data) => {
          const msg = JSON.parse(String(data));
          if (msg.type === 'ball') {
            receivedByClient[idx] = msg;
          }
        });
      });
    })
  );

  const startTime = Date.now();
  await simulator.simulateBall('demo', { kind: 'runs', runs: 6 });

  await new Promise((resolve, reject) => {
    const deadline = startTime + 1000;
    const check = setInterval(() => {
      if (receivedByClient.every((b) => b && b.type === 'ball' && b.seq === 1)) {
        clearInterval(check);
        resolve();
      } else if (Date.now() > deadline) {
        clearInterval(check);
        const count = receivedByClient.filter(Boolean).length;
        reject(new Error(`Only ${count}/${clientCount} clients received ball within 1s`));
      }
    }, 15);
  });

  for (const ws of clients) ws.close();
});

test('Reconnection with since=<seq> replays all missed balls in ascending order', async () => {
  await simulator.simulateBall('demo', { kind: 'runs', runs: 4 });
  await simulator.simulateBall('demo', { kind: 'runs', runs: 1 });
  await simulator.simulateBall('demo', { kind: 'dot' });

  const replayed = [];
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=1`);

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Replay timed out')), 3000);
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data));
      if (msg.type === 'ball') {
        replayed.push(msg);
        if (replayed.length === 3) {
          clearTimeout(timeout);
          resolve();
        }
      }
    });
    ws.on('error', (err) => {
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
  assert.equal(replayed[0].replayed, true);

  ws.close();
});

test('All typed event frames serialize cleanly with type field (ball_update, chat_message, win_probability)', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
  await new Promise((resolve, reject) => {
    ws.on('open', resolve);
    ws.on('error', reject);
  });

  const got = {};
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for typed events')), 3000);
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      got[msg.type] = msg;
      if (got.ball_update && got.chat_message && got.win_probability) {
        clearTimeout(timer);
        resolve();
      }
    });
  });

  broadcastBallUpdate('demo', { seq: 4, commentary: 'AI enhanced line', aiEnhanced: true });
  broadcastChat('demo', { id: 'c1', text: 'What a shot!', userName: 'Fan' });
  broadcastWinProbability('demo', { teamAProbability: 60, teamBProbability: 40 });

  await done;
  assert.equal(got.ball_update.type, 'ball_update');
  assert.equal(got.chat_message.type, 'chat_message');
  assert.equal(got.win_probability.type, 'win_probability');
  ws.close();
});

test('Heartbeat ping/pong drops dead sockets', async () => {
  const hub = createWSHub({ pingIntervalMs: 40, maxBufferedBytes: 1024 });
  const tempServer = http.createServer();
  await hub.init(tempServer);
  await new Promise((r) => tempServer.listen(0, r));
  const tempPort = tempServer.address().port;

  // autoPong=false simulates a dead/unresponsive client
  const deadClient = new WebSocket(`ws://127.0.0.1:${tempPort}/ws?matchId=demo`, { autoPong: false });
  let closed = false;
  deadClient.on('close', () => {
    closed = true;
  });

  await new Promise((resolve) => setTimeout(resolve, 220));
  assert.equal(closed, true, 'Expected unresponsive socket to be terminated by heartbeat');
  assert.equal(hub.getStatus().connectedClients, 0);

  await hub.close();
  await new Promise((r) => tempServer.close(r));
});

test('Disconnect, simulate 30 balls while live balls keep arriving during paginated replay, reconnect with zero gaps or duplicates', async () => {
  // Use a tiny batch size (5) to prove multi-batch pagination with zero hard cap
  const hub = createWSHub({ replayBatchSize: 5 });
  const tempServer = http.createServer();
  await hub.init(tempServer);
  await new Promise((r) => tempServer.listen(0, r));
  const tempPort = tempServer.address().port;

  // Replace simulator broadcast hook temporarily to emit to this paginated hub
  simulator.registerHooks({
    onBall: (ballEvent) => hub.broadcastBall(ballEvent.matchId, ballEvent),
  });

  // Step 1: Connect and record current last seq (from prior tests: seq 4)
  const initialLast = await Ball.findOne({ matchId: 'demo' }).sort({ seq: -1 }).lean();
  const disconnectAtSeq = initialLast?.seq || 0;

  // Step 2: Client disconnects; simulate 30 missed balls offline
  for (let i = 0; i < 30; i += 1) {
    await simulator.simulateBall('demo', { kind: 'runs', runs: i % 5 === 0 ? 4 : 1 });
  }

  // Step 3: Reconnect with since=disconnectAtSeq WHILE 5 more live balls keep arriving!
  const receivedSeqs = [];
  const ws = new WebSocket(`ws://127.0.0.1:${tempPort}/ws?matchId=demo&since=${disconnectAtSeq}`);
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.type === 'ball') {
      receivedSeqs.push(msg.seq);
    }
  });

  const liveDuringReplayPromise = (async () => {
    for (let j = 0; j < 5; j += 1) {
      await simulator.simulateBall('demo', { kind: 'dot' });
    }
  })();

  await liveDuringReplayPromise;
  const expectedTotal = 35;
  await new Promise((resolve, reject) => {
    const deadline = Date.now() + 5000;
    const poll = setInterval(() => {
      if (receivedSeqs.length >= expectedTotal) {
        clearInterval(poll);
        resolve();
      } else if (Date.now() > deadline) {
        clearInterval(poll);
        reject(new Error(`Expected ${expectedTotal} balls, received ${receivedSeqs.length}`));
      }
    }, 20);
  });

  // Assert exact length, zero gaps, zero duplicates, strictly increasing seq!
  assert.equal(receivedSeqs.length, expectedTotal);
  const expectedSeqs = Array.from({ length: expectedTotal }, (_, i) => disconnectAtSeq + 1 + i);
  assert.deepEqual(receivedSeqs, expectedSeqs);
  assert.equal(new Set(receivedSeqs).size, expectedTotal);

  ws.close();
  await hub.close();
  await new Promise((r) => tempServer.close(r));
});
