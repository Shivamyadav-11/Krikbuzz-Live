const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const createApp = require('../src/app');
const {
  validateCommentaryLine,
  callGroq,
  generateBatchedBallCommentary,
  CommentaryBatcher,
  getAIStatus,
  resetAIMetrics,
} = require('../src/services/aiService');

test.beforeEach(() => resetAIMetrics());

function sampleItem(seq, overrides = {}) {
  const ball = {
    seq,
    over: 1,
    ball: seq,
    displayOver: `0.${seq}`,
    batsman: 'Rohit Sharma',
    nonStriker: 'Shubman Gill',
    bowler: 'Mitchell Starc',
    runs: 4,
    totalBallRuns: 4,
    wickets: 0,
    extras: { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    ...(overrides.ball || {}),
  };
  const context = {
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    totalRuns: 4 * seq,
    totalWickets: 0,
    oversDisplay: `0.${seq}`,
    ...(overrides.context || {}),
  };
  return { seq, matchId: 'demo', ballDocId: `doc-${seq}`, ball, context };
}

test('validateCommentaryLine accepts grounded lines and rejects invented numbers, scores, and names', () => {
  const { ball, context } = sampleItem(2, {
    ball: { runs: 4, totalBallRuns: 4, displayOver: '0.2' },
    context: { totalRuns: 8, totalWickets: 0, oversDisplay: '0.2' },
  });

  // Grounded line with player name, allowed runs & exact score
  const ok1 = validateCommentaryLine(
    'Crisp drive from Rohit Sharma off Mitchell Starc for 4 runs, India move to 8/0.',
    ball,
    context
  );
  assert.equal(ok1.valid, true);

  // Grounded line with no digits
  const ok2 = validateCommentaryLine(
    'Lovely timing by Rohit Sharma straight down the ground for four.',
    ball,
    context
  );
  assert.equal(ok2.valid, true);

  // Invented milestone number
  const badNum = validateCommentaryLine(
    'Rohit Sharma brings up his 50 with a boundary.',
    ball,
    context
  );
  assert.equal(badNum.valid, false);
  assert.match(badNum.reason, /^UNGROUNDED_NUMBER:50$/);

  // Invented score pattern
  const badScore = validateCommentaryLine(
    'Boundary puts India on 120/3 off 0.2 overs.',
    ball,
    context
  );
  assert.equal(badScore.valid, false);
  assert.match(badScore.reason, /^UNGROUNDED_(NUMBER|SCORE):/);

  // Invented full player name at sentence start
  const badStartName = validateCommentaryLine(
    'Virat Kohli drives it cleanly through cover for four.',
    ball,
    context
  );
  assert.equal(badStartName.valid, false);
  assert.match(badStartName.reason, /^UNGROUNDED_NAME:/);

  // Invented player name mid-sentence
  const badMidName = validateCommentaryLine(
    'Great shot off Jasprit Bumrah for four.',
    ball,
    context
  );
  assert.equal(badMidName.valid, false);
  assert.match(badMidName.reason, /^UNGROUNDED_NAME:Jasprit$/);

  // Empty and overlong
  assert.equal(validateCommentaryLine('   ', ball, context).valid, false);
  assert.equal(validateCommentaryLine('x'.repeat(260), ball, context).valid, false);
});

test('generateBatchedBallCommentary batches 3 balls into 1 Gemini call and filters invalid individual lines', async () => {
  const items = [sampleItem(101), sampleItem(102), sampleItem(103)];
  let geminiCalls = 0;

  const responsePayload = {
    101: 'Rohit Sharma punches Mitchell Starc for 4 runs.',
    102: 'Virat Kohli blasts a huge 50 off Mitchell Starc!', // Invalid: wrong player + wrong number
    103: 'Lovely shot from Rohit Sharma, India reach 412/0.',
  };

  const { results, rejected, provider } = await generateBatchedBallCommentary(items, {
    apiKeyOverride: 'mock-gemini-key',
    groqApiKeyOverride: '',
    fetchImpl: async () => {
      geminiCalls += 1;
      return {
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [{ text: '```json\n' + JSON.stringify(responsePayload) + '\n```' }],
              },
            },
          ],
        }),
      };
    },
  });

  assert.equal(geminiCalls, 1);
  assert.equal(provider, 'gemini');
  assert.equal(results.size, 2);
  assert.equal(results.has(101), true);
  assert.equal(results.get(101).provider, 'gemini');
  assert.equal(results.has(103), true);
  assert.equal(rejected.has(102), true);

  const status = getAIStatus();
  assert.equal(status.commentary.batchesSent, 1);
  assert.equal(status.commentary.aiCount, 2);
  assert.equal(status.commentary.rejectedCount, 1);
  assert.equal(status.commentary.fallbackCount, 1);
  assert.equal(status.commentary.providers.gemini, 2);
  assert.equal(status.commentary.providers.fallback, 1);
});

test('generateBatchedBallCommentary falls back to Groq when Gemini fails and never leaks Groq API key', async () => {
  const items = [sampleItem(201), sampleItem(202), sampleItem(203), sampleItem(204)];
  let seenAuth = '';
  let seenUrl = '';
  const logs = [];
  const origWarn = console.warn;
  console.warn = (...args) => logs.push(args.join(' '));

  try {
    const { results, provider } = await generateBatchedBallCommentary(items, {
      apiKeyOverride: 'mock-gemini-key',
      groqApiKeyOverride: 'gsk-super-secret-test-key',
      fetchImpl: async () => ({ ok: false, status: 429 }),
      groqFetchImpl: async (url, init) => {
        seenUrl = url;
        seenAuth = init.headers.Authorization;
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    201: 'Rohit Sharma sends Mitchell Starc for 4 runs.',
                    202: 'Crisp boundary from Rohit Sharma off Mitchell Starc.',
                    203: 'Classic drive from Rohit Sharma for four.',
                    204: 'Clean strike by Rohit Sharma through cover for four.',
                  }),
                },
              },
            ],
          }),
        };
      },
    });

    assert.equal(provider, 'groq');
    assert.equal(results.size, 4);
    assert.equal(seenUrl, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(seenAuth, 'Bearer gsk-super-secret-test-key');
    assert.equal(logs.join(' ').includes('gsk-super-secret-test-key'), false);

    const status = getAIStatus();
    assert.equal(status.commentary.batchesSent, 1);
    assert.equal(status.commentary.aiCount, 4);
    assert.equal(status.commentary.providers.groq, 4);
  } finally {
    console.warn = origWarn;
  }
});

test('generateBatchedBallCommentary falls back cleanly when both providers fail or are unset', async () => {
  const items = [sampleItem(301), sampleItem(302)];

  // Neither key configured
  const unset = await generateBatchedBallCommentary(items, {
    apiKeyOverride: '',
    groqApiKeyOverride: '',
  });
  assert.equal(unset.provider, 'fallback');
  assert.equal(unset.results.size, 0);
  assert.equal(getAIStatus().commentary.batchesSent, 0);
  assert.equal(getAIStatus().commentary.fallbackCount, 2);

  // Both configured and fail
  resetAIMetrics();
  const bothFail = await generateBatchedBallCommentary(items, {
    apiKeyOverride: 'mock-gem',
    groqApiKeyOverride: 'mock-groq',
    fetchImpl: async () => ({ ok: false, status: 503 }),
    groqFetchImpl: async () => ({ ok: false, status: 500 }),
  });
  assert.equal(bothFail.provider, 'fallback');
  assert.equal(bothFail.results.size, 0);
  assert.equal(getAIStatus().commentary.batchesSent, 1);
  assert.equal(getAIStatus().commentary.fallbackCount, 2);
  assert.equal(getAIStatus().commentary.providers.fallback, 2);
});

test('callGroq handles missing key and HTTP errors without throwing or leaking secrets', async () => {
  const missing = await callGroq('hello', { apiKeyOverride: '' });
  assert.equal(missing, null);

  const logs = [];
  const origWarn = console.warn;
  console.warn = (...args) => logs.push(args.join(' '));
  try {
    const failed = await callGroq('hello', {
      apiKeyOverride: 'gsk-secret-xyz',
      fetchImpl: async () => ({ ok: false, status: 401 }),
    });
    assert.equal(failed, null);
    assert.equal(logs.join(' ').includes('gsk-secret-xyz'), false);
    assert.equal(getAIStatus().metrics.lastErrorCode, 'GROQ_UNAUTHORIZED_401');
  } finally {
    console.warn = origWarn;
  }
});

test('CommentaryBatcher enqueues non-blockingly and emits validated updates preserving seq', async () => {
  const generatorCalls = [];
  const emitted = [];
  const batcher = new CommentaryBatcher({
    batchSize: 3,
    maxWaitMs: 5000,
    generator: async (batch) => {
      generatorCalls.push(batch.map((b) => b.seq));
      // Simulate slow LLM
      await new Promise((r) => setTimeout(r, 40));
      const results = new Map();
      for (const item of batch) {
        results.set(item.seq, {
          commentary: `Crisp four from Rohit Sharma on ball ${item.seq}.`,
          provider: 'gemini',
        });
      }
      return { results, rejected: new Map(), provider: 'gemini' };
    },
    onResult: async (item, res) => {
      emitted.push({ seq: item.seq, commentary: res.commentary, provider: res.provider });
    },
  });

  const start = Date.now();
  batcher.enqueue(sampleItem(1));
  batcher.enqueue(sampleItem(2));
  batcher.enqueue(sampleItem(3));
  const elapsed = Date.now() - start;

  // Must return synchronously without awaiting LLM
  assert.ok(elapsed < 25, `enqueue blocked for ${elapsed}ms`);

  // Wait for auto-triggered flush to complete
  await new Promise((r) => setTimeout(r, 90));
  assert.deepEqual(generatorCalls, [[1, 2, 3]]);
  assert.deepEqual(
    emitted.map((e) => e.seq),
    [1, 2, 3]
  );

  // Enqueue 1 more item and flush manually
  batcher.enqueue(sampleItem(4));
  assert.equal(batcher.getPendingCount(), 1);
  await batcher.flush({ drainAll: true });
  assert.equal(batcher.getPendingCount(), 0);
  assert.deepEqual(generatorCalls, [[1, 2, 3], [4]]);
  assert.equal(emitted[3].seq, 4);

  batcher.stop();
});

test('GET /api/health/details exposes commentary AI vs fallback counters and groq metadata', async () => {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/api/health/details`);
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(body.status, 'ok');
    assert.equal(typeof body.ai.groqConfigured, 'boolean');
    assert.equal(typeof body.ai.groqModel, 'string');
    assert.ok(body.ai.commentary);
    assert.equal(typeof body.ai.commentary.aiCount, 'number');
    assert.equal(typeof body.ai.commentary.fallbackCount, 'number');
    assert.equal(typeof body.ai.commentary.rejectedCount, 'number');
    assert.equal(typeof body.ai.commentary.batchesSent, 'number');
    assert.deepEqual(Object.keys(body.ai.commentary.providers).sort(), [
      'fallback',
      'gemini',
      'groq',
    ]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
