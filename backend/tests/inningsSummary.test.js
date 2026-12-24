const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const request = require('supertest');
const WebSocket = require('ws');

const createApp = require('../src/app');
const Match = require('../src/models/Match');
const Ball = require('../src/models/Ball');
const simulator = require('../src/services/simulator');
const { DEMO_MATCH_CONFIG } = require('../src/services/matchData');
const {
  initWebSocketServer,
  broadcastInningsSummary,
  closeWebSocketServer,
} = require('../src/sockets/wsServer');
const {
  generateAndStoreInningsSummary,
  buildDeterministicInningsSummary,
  validateInningsSummary,
} = require('../src/services/aiService');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/krikbuzz_live_summary_test';

let server;
let port;

test.before(async () => {
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 8000 });
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({})]);

  // Seed a short 1-over match so we can easily test mid-innings -> innings 1 end -> mid-innings 2 -> innings 2 end
  await Match.create({
    matchId: 'demo',
    title: DEMO_MATCH_CONFIG.title,
    format: 'T20',
    venue: DEMO_MATCH_CONFIG.venue,
    teams: {
      teamA: DEMO_MATCH_CONFIG.teamA.name,
      teamB: DEMO_MATCH_CONFIG.teamB.name,
      teamAShort: 'MMV',
      teamBShort: 'BLR',
      batting: DEMO_MATCH_CONFIG.teamA.name,
      bowling: DEMO_MATCH_CONFIG.teamB.name,
    },
    status: 'LIVE',
    cycle: 1,
    currentInnings: 1,
    currentOver: 1,
    currentBall: 0,
    score: 0,
    wickets: 0,
    isDemo: true,
    sourceType: 'DEMO',
    inningsSummaries: [],
    metadata: {
      maxOvers: 1,
      cycle: 1,
      oversDisplay: '0.0',
      runRate: 0,
      lastSeq: 0,
      lineups: { teamA: DEMO_MATCH_CONFIG.teamA, teamB: DEMO_MATCH_CONFIG.teamB },
    },
  });

  server = http.createServer(createApp());
  await initWebSocketServer(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
});

test.after(async () => {
  simulator.stopAll();
  await closeWebSocketServer();
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('GET /api/matches/demo/summary returns empty list mid-innings 1 and never generates prematurely', async () => {
  // Bowl 3 balls (only 0.3 of a 1-over innings)
  await simulator.simulateBall('demo', { kind: 'runs', runs: 4 });
  await simulator.simulateBall('demo', { kind: 'runs', runs: 2 });
  await simulator.simulateBall('demo', { kind: 'dot' });

  const res = await request(server).get('/api/matches/demo/summary');
  assert.equal(res.status, 200);
  assert.equal(res.body.matchId, 'demo');
  assert.equal(res.body.cycle, 1);
  assert.deepEqual(res.body.summaries, []);

  // Direct service call mid-innings must also refuse
  const match = await Match.findOne({ matchId: 'demo' }).lean();
  const premature = await generateAndStoreInningsSummary(match, 1, { apiKeyOverride: '' });
  assert.equal(premature, null);

  // Confirm DB still has zero stored summaries
  const reloaded = await Match.findOne({ matchId: 'demo' }).lean();
  assert.equal(reloaded.inningsSummaries.length, 0);
});

test('Completed innings 1 generates & stores summary keyed by (cycle, innings), validates 3 highlights, and broadcasts over WS', async () => {
  const receivedFrames = [];
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  ws.on('message', (data) => {
    receivedFrames.push(JSON.parse(String(data)));
  });

  try {
    // Finish remaining 3 balls of innings 1 (total: 4+2+0+1+0+4 = 11/0 in 1.0 over)
    await simulator.simulateBall('demo', { kind: 'runs', runs: 1 });
    await simulator.simulateBall('demo', { kind: 'dot' });
    await simulator.simulateBall('demo', { kind: 'runs', runs: 4 });

    const match = await Match.findOne({ matchId: 'demo' }).lean();

    // LLM returns valid summary + EXACTLY 3 grounded highlights
    const summary = await generateAndStoreInningsSummary(match, 1, {
      callGeminiOverride: async () =>
        JSON.stringify({
          summary: 'Mumbai Mavericks finished on 11/0 in 1.0 overs.',
          highlights: [
            'Aarav Sharma scored 7 runs off 4 balls.',
            'Rohan Kulkarni contributed 4 runs off 2 balls.',
            'Aditya Kamath conceded 11 runs in 1.0 overs with 0 wickets.',
          ],
        }),
    });

    assert.ok(summary);
    assert.equal(summary.cycle, 1);
    assert.equal(summary.innings, 1);
    assert.equal(summary.source, 'gemini-grounded');
    assert.equal(summary.highlights.length, 3);

    // Broadcast summary over WS and verify client receives it
    broadcastInningsSummary('demo', summary);
    await new Promise((r) => setTimeout(r, 60));

    const wsSummary = receivedFrames.find((f) => f.type === 'innings_summary');
    assert.ok(wsSummary, 'Expected WS client to receive innings_summary frame');
    assert.equal(wsSummary.cycle, 1);
    assert.equal(wsSummary.innings, 1);
    assert.equal(wsSummary.highlights.length, 3);

    // GET /summary returns [innings1Summary]
    const getRes = await request(server).get('/api/matches/demo/summary');
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.summaries.length, 1);
    assert.equal(getRes.body.summaries[0].cycle, 1);
    assert.equal(getRes.body.summaries[0].innings, 1);

    // Start innings 2 (only 1 ball bowled — mid-innings 2!)
    await simulator.simulateBall('demo', { kind: 'runs', runs: 2 });

    // GET /summary mid-innings 2 must return ONLY innings 1 summary, NOT innings 2
    const midInn2 = await request(server).get('/api/matches/demo/summary');
    assert.equal(midInn2.status, 200);
    assert.equal(midInn2.body.summaries.length, 1);
    assert.equal(midInn2.body.summaries[0].innings, 1);
  } finally {
    ws.close();
  }
});

test('validateInningsSummary enforces exactly 3 highlights and rejects hallucinated numbers or names with deterministic fallback', async () => {
  const inn = {
    innings: 1,
    battingTeam: 'Mumbai Mavericks',
    bowlingTeam: 'Bengaluru Royals',
    runs: 11,
    wickets: 0,
    oversDisplay: '1.0',
    runRate: '11.00',
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
    fours: 2,
    sixes: 0,
    target: null,
    batting: [
      { name: 'Aarav Sharma', runs: 10, balls: 5, fours: 2, sixes: 0, strikeRate: '200.0', status: 'not out' },
      { name: 'Rohan Kulkarni', runs: 1, balls: 1, fours: 0, sixes: 0, strikeRate: '100.0', status: 'not out' },
    ],
    bowling: [{ name: 'Aditya Kamath', overs: '1.0', runs: 11, wickets: 0, economy: '11.00' }],
    fallOfWickets: [],
    overSummaries: [{ over: 1, runs: 11, wickets: 0, bowler: 'Aditya Kamath', balls: 6 }],
  };

  // Wrong highlight count (2 instead of 3)
  const twoOnly = validateInningsSummary(
    { summary: 'Mumbai Mavericks scored 11/0.', highlights: ['Highlight one.', 'Highlight two.'] },
    inn,
    { title: 'Mumbai Mavericks vs Bengaluru Royals' }
  );
  assert.equal(twoOnly.valid, false);
  assert.match(twoOnly.reason, /HIGHLIGHT_COUNT:2/);

  // Wrong highlight count (4 instead of 3)
  const four = validateInningsSummary(
    {
      summary: 'Mumbai Mavericks scored 11/0.',
      highlights: ['Aarav Sharma got 10.', 'Rohan Kulkarni got 1.', 'Total was 11.', 'Extra point.'],
    },
    inn,
    { title: 'Mumbai Mavericks vs Bengaluru Royals' }
  );
  assert.equal(four.valid, false);
  assert.match(four.reason, /HIGHLIGHT_COUNT:4/);

  // Hallucinated number in highlight
  const badNum = validateInningsSummary(
    {
      summary: 'Mumbai Mavericks scored 11/0.',
      highlights: ['Aarav Sharma hit 99 runs.', 'Rohan Kulkarni got 1 run.', 'Total was 11.'],
    },
    inn,
    { title: 'Mumbai Mavericks vs Bengaluru Royals' }
  );
  assert.equal(badNum.valid, false);
  assert.match(badNum.reason, /UNGROUNDED_NUMBER:99/);

  // Hallucinated player name in highlight
  const badName = validateInningsSummary(
    {
      summary: 'Mumbai Mavericks scored 11/0.',
      highlights: ['Virat Kohli got 10 runs.', 'Rohan Kulkarni got 1 run.', 'Total was 11.'],
    },
    inn,
    { title: 'Mumbai Mavericks vs Bengaluru Royals' }
  );
  assert.equal(badName.valid, false);
  assert.match(badName.reason, /UNGROUNDED_NAME:/);

  // Deterministic fallback always returns exactly 3 grounded highlights
  const det = buildDeterministicInningsSummary(inn);
  assert.equal(det.highlights.length, 3);
  assert.equal(det.source, 'deterministic-grounded');
  const detCheck = validateInningsSummary(det, inn, { title: 'Mumbai Mavericks vs Bengaluru Royals' });
  assert.equal(detCheck.valid, true);
});

test('Cycle keying isolates cycle 1 summaries from cycle 2 GET /summary and GET /scorecard', async () => {
  // Simulate advancing match to cycle 2 (without dropping existing cycle 1 summary)
  await Match.updateOne(
    { matchId: 'demo' },
    { $set: { cycle: 2, 'metadata.cycle': 2, currentInnings: 1, currentOver: 1, currentBall: 0 } }
  );

  // GET /summary in cycle 2 must return empty list []
  const sumCycle2 = await request(server).get('/api/matches/demo/summary');
  assert.equal(sumCycle2.status, 200);
  assert.equal(sumCycle2.body.cycle, 2);
  assert.deepEqual(sumCycle2.body.summaries, []);

  // GET /scorecard in cycle 2 must also expose empty inningsSummaries []
  const scCycle2 = await request(server).get('/api/matches/demo/scorecard');
  assert.equal(scCycle2.status, 200);
  assert.deepEqual(scCycle2.body.inningsSummaries, []);
});
