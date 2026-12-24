const test = require('node:test');
const assert = require('node:assert/strict');
const {
  classifyHttpStatus,
  callGemini,
  testGeminiConnectivity,
  generateBallCommentary,
  moderateChatMessage,
  getAIStatus,
  resetAIMetrics,
} = require('../src/services/aiService');

test.beforeEach(() => resetAIMetrics());

test('Gemini fallback triggers safely when API key is missing', async () => {
  const res = await callGemini('Hello', { apiKeyOverride: '' });
  assert.equal(res, null);
  const status = getAIStatus();
  assert.equal(status.metrics.totalFallbacks, 1);
  assert.equal(status.metrics.totalCalls, 0);
});

test('callGemini passes API key via x-goog-api-key header, not URL', async () => {
  let seenUrl = '';
  let seenKeyHeader = '';
  const mockFetch = async (url, init) => {
    seenUrl = url;
    seenKeyHeader = init.headers['x-goog-api-key'];
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'Crisp cover drive for four!' }] } }],
      }),
    };
  };

  const out = await callGemini('Describe ball', {
    apiKeyOverride: 'mock-secret-key',
    fetchImpl: mockFetch,
  });
  assert.equal(out, 'Crisp cover drive for four!');
  assert.equal(seenUrl.includes('mock-secret-key'), false);
  assert.equal(seenUrl.includes('?key='), false);
  assert.equal(seenKeyHeader, 'mock-secret-key');
  assert.equal(getAIStatus().metrics.totalSuccesses, 1);
});

test('callGemini retries transient 503 then succeeds', async () => {
  let attempts = 0;
  const mockFetch = async () => {
    attempts += 1;
    if (attempts === 1) {
      return { ok: false, status: 503 };
    }
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'Recovered on retry!' }] } }],
      }),
    };
  };

  const out = await callGemini('test', {
    apiKeyOverride: 'mock-key',
    fetchImpl: mockFetch,
    maxRetries: 1,
    baseDelayMs: 10,
  });
  assert.equal(out, 'Recovered on retry!');
  assert.equal(attempts, 2);
  assert.equal(getAIStatus().metrics.totalRetries, 1);
});

test('callGemini handles non-retryable 401 and timeout without throwing', async () => {
  let attempts401 = 0;
  const out401 = await callGemini('test', {
    apiKeyOverride: 'bad-key',
    maxRetries: 2,
    fetchImpl: async () => {
      attempts401 += 1;
      return { ok: false, status: 401 };
    },
  });
  assert.equal(out401, null);
  assert.equal(attempts401, 1);
  assert.equal(getAIStatus().metrics.lastErrorCode, 'UNAUTHORIZED_401');

  const outTimeout = await callGemini('test', {
    apiKeyOverride: 'slow-key',
    timeoutMs: 30,
    maxRetries: 0,
    fetchImpl: async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }),
  });
  assert.equal(outTimeout, null);
  assert.equal(getAIStatus().metrics.lastErrorCode, 'TIMEOUT');
});

test('generateBallCommentary and moderateChatMessage support mocked Gemini responses', async () => {
  const line = await generateBallCommentary(
    { bowler: 'B1', batsman: 'A1', runs: 6, extras: {}, wickets: 0, displayOver: '1.1' },
    { totalRuns: 6, totalWickets: 0, oversDisplay: '1.1', battingTeam: 'MMV' },
    {
      apiKeyOverride: 'mock-key',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'A1 launches B1 for a massive six!' }] } }],
        }),
      }),
    }
  );
  assert.equal(line, 'A1 launches B1 for a massive six!');

  // Deterministic block runs BEFORE calling Gemini
  let fetchCalled = false;
  const blocked = await moderateChatMessage('You are a fucking idiot', {
    apiKeyOverride: 'mock-key',
    fetchImpl: async () => {
      fetchCalled = true;
      return { ok: true, json: async () => ({}) };
    },
  });
  assert.equal(blocked.allowed, false);
  assert.equal(fetchCalled, false);

  // Subtle toxicity caught by Gemini moderation mock
  const aiBlocked = await moderateChatMessage('Subtle toxic harassment example', {
    apiKeyOverride: 'mock-key',
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        candidates: [
          { content: { parts: [{ text: '{"allowed": false, "reason": "Harassment"}' }] } },
        ],
      }),
    }),
  });
  assert.equal(aiBlocked.allowed, false);
  assert.equal(aiBlocked.reason, 'Harassment');

  // Malformed AI moderation response fails safely to deterministic allow
  const safeAllow = await moderateChatMessage('Great bowling!', {
    apiKeyOverride: 'mock-key',
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'not valid json' }] } }],
      }),
    }),
  });
  assert.equal(safeAllow.allowed, true);
});

test('callGemini classifies 403, 429 rate-limit, and 5xx errors cleanly', async () => {
  assert.equal(classifyHttpStatus(401), 'UNAUTHORIZED');
  assert.equal(classifyHttpStatus(403), 'FORBIDDEN');
  assert.equal(classifyHttpStatus(429), 'RATE_LIMITED');
  assert.equal(classifyHttpStatus(500), 'SERVER_ERROR');

  // 403 should NOT retry
  let attempts403 = 0;
  const out403 = await callGemini('test', {
    apiKeyOverride: 'forbidden-key',
    maxRetries: 2,
    fetchImpl: async () => {
      attempts403 += 1;
      return { ok: false, status: 403 };
    },
  });
  assert.equal(out403, null);
  assert.equal(attempts403, 1);
  assert.equal(getAIStatus().metrics.lastErrorCode, 'FORBIDDEN_403');

  // 429 should retry then fall back cleanly
  let attempts429 = 0;
  const out429 = await callGemini('test', {
    apiKeyOverride: 'limited-key',
    maxRetries: 1,
    baseDelayMs: 10,
    fetchImpl: async () => {
      attempts429 += 1;
      return { ok: false, status: 429 };
    },
  });
  assert.equal(out429, null);
  assert.equal(attempts429, 2);
  assert.equal(getAIStatus().metrics.lastErrorCode, 'RATE_LIMITED_429');

  // testGeminiConnectivity statuses
  const skipped = await testGeminiConnectivity({ apiKeyOverride: '' });
  assert.equal(skipped.status, 'skipped');

  const ok = await testGeminiConnectivity({
    apiKeyOverride: 'mock-valid',
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
    }),
  });
  assert.equal(ok.status, 'ok');
});
