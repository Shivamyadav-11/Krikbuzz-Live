const test = require('node:test');
const assert = require('node:assert/strict');
const {
  GeminiRateLimiter,
  parseRetryAfterMs,
  estimateTokens,
  classifyHttpStatus,
  callGemini,
  testGeminiConnectivity,
  generateBallCommentary,
  generateWinProbabilityInsight,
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

test('callGemini passes API key via x-goog-api-key header, not URL, and never leaks key in logs', async () => {
  let seenUrl = '';
  let seenKeyHeader = '';
  const logs = [];
  const origWarn = console.warn;
  console.warn = (...args) => logs.push(args.join(' '));
  try {
    const out = await callGemini('Describe ball', {
      apiKeyOverride: 'mock-super-secret-key-xyz',
      fetchImpl: async (url, init) => {
        seenUrl = url;
        seenKeyHeader = init.headers['x-goog-api-key'];
        return {
          ok: true,
          json: async () => ({
            candidates: [{ content: { parts: [{ text: 'Crisp cover drive for four!' }] } }],
          }),
        };
      },
    });
    assert.equal(out, 'Crisp cover drive for four!');
    assert.equal(seenUrl.includes('mock-super-secret-key-xyz'), false);
    assert.equal(seenUrl.includes('?key='), false);
    assert.equal(seenKeyHeader, 'mock-super-secret-key-xyz');
    assert.equal(getAIStatus().metrics.totalSuccesses, 1);

    // Confirm error logs are structured JSON with requestId, latencyMs, errorCategory and zero secrets
    await callGemini('Trigger error', {
      apiKeyOverride: 'mock-super-secret-key-xyz',
      maxRetries: 0,
      fetchImpl: async () => ({ ok: false, status: 401 }),
    });
    const errorLog = logs.map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).find((j) => j && j.event === 'gemini_http_error');
    assert.ok(errorLog);
    assert.ok(errorLog.requestId);
    assert.equal(errorLog.errorCategory, 'UNAUTHORIZED');
    assert.equal(typeof errorLog.latencyMs, 'number');
    assert.ok(!logs.join(' ').includes('mock-super-secret-key-xyz'));
  } finally {
    console.warn = origWarn;
  }
});

test('callGemini retries transient 503 then succeeds', async () => {
  let attempts = 0;
  const out = await callGemini('test', {
    apiKeyOverride: 'mock-key',
    maxRetries: 1,
    baseDelayMs: 10,
    fetchImpl: async () => {
      attempts += 1;
      if (attempts === 1) return { ok: false, status: 503 };
      return {
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'Recovered on retry!' }] } }],
        }),
      };
    },
  });
  assert.equal(out, 'Recovered on retry!');
  assert.equal(attempts, 2);
  assert.equal(getAIStatus().metrics.totalRetries, 1);
});

test('permanent HTTP errors (400, 401, 403, 404) are never retried', async () => {
  for (const status of [400, 401, 403, 404]) {
    resetAIMetrics();
    let attempts = 0;
    const out = await callGemini(`err-${status}`, {
      apiKeyOverride: 'mock-key',
      maxRetries: 3,
      fetchImpl: async () => {
        attempts += 1;
        return { ok: false, status };
      },
    });
    assert.equal(out, null);
    assert.equal(attempts, 1, `Expected 1 attempt for permanent HTTP ${status}`);
  }
});

test('timeout aborts cleanly and honors maxRetries cap', async () => {
  let attempts = 0;
  const out = await callGemini('slow prompt', {
    apiKeyOverride: 'slow-key',
    timeoutMs: 30,
    maxRetries: 1,
    baseDelayMs: 5,
    fetchImpl: async (_url, init) => {
      attempts += 1;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    },
  });
  assert.equal(out, null);
  assert.equal(attempts, 2);
  assert.equal(getAIStatus().metrics.lastErrorCode, 'TIMEOUT');
  assert.equal(getAIStatus().metrics.totalRetries, 1);
});

test('parseRetryAfterMs handles delta seconds, HTTP dates, and invalid values', () => {
  assert.equal(parseRetryAfterMs({ 'retry-after': '2' }), 2000);
  assert.equal(parseRetryAfterMs(new Headers({ 'Retry-After': '0' })), 0);
  assert.equal(parseRetryAfterMs(new Headers({ 'Retry-After': '999' })), 15000); // clamped
  const futureDate = new Date(Date.now() + 2000).toUTCString();
  const parsed = parseRetryAfterMs({ 'retry-after': futureDate });
  assert.ok(parsed >= 500 && parsed <= 3000);
  assert.equal(parseRetryAfterMs({}), null);
  assert.ok(estimateTokens('abcd1234', 50) === 52);
});

test('HTTP 429 respects Retry-After and triggers centralized cooldown for subsequent calls', async () => {
  let attempts = 0;
  const res = await callGemini('rate-limited', {
    apiKeyOverride: 'limited-key',
    maxRetries: 1,
    baseDelayMs: 10,
    fetchImpl: async () => {
      attempts += 1;
      return {
        ok: false,
        status: 429,
        headers: new Headers({ 'Retry-After': '0' }),
      };
    },
  });
  assert.equal(res, null);
  assert.equal(attempts, 2);
  assert.equal(getAIStatus().metrics.lastErrorCode, 'RATE_LIMITED_429');
  assert.ok(getAIStatus().quota.cooldownRemainingMs > 0);

  // Subsequent call during cooldown must fail-fast WITHOUT hitting fetch
  let cooldownFetchCalled = false;
  const fastFallback = await callGemini('another call', {
    apiKeyOverride: 'limited-key',
    fetchImpl: async () => {
      cooldownFetchCalled = true;
      return { ok: true, json: async () => ({}) };
    },
  });
  assert.equal(fastFallback, null);
  assert.equal(cooldownFetchCalled, false);
  assert.equal(getAIStatus().metrics.lastErrorCode, 'COOLDOWN_ACTIVE');
  assert.equal(getAIStatus().metrics.totalThrottled, 1);
});

test('GeminiRateLimiter enforces RPM, TPM, and concurrency limits accurately', () => {
  const limiter = new GeminiRateLimiter({ maxRpm: 2, maxTpm: 100, maxConcurrent: 1, windowMs: 60000 });

  const s1 = limiter.tryAcquire(40);
  assert.equal(s1.ok, true);

  // Concurrency cap blocks while s1 is in flight
  const sConcurrent = limiter.tryAcquire(10);
  assert.equal(sConcurrent.ok, false);
  assert.equal(sConcurrent.reason, 'THROTTLED_CONCURRENCY');

  limiter.release();

  // TPM cap blocks oversized request
  const sTpm = limiter.tryAcquire(80);
  assert.equal(sTpm.ok, false);
  assert.equal(sTpm.reason, 'THROTTLED_TPM');

  // Second request within TPM/RPM succeeds
  const s2 = limiter.tryAcquire(40);
  assert.equal(s2.ok, true);
  limiter.release();

  // Third request hits RPM cap
  const sRpm = limiter.tryAcquire(10);
  assert.equal(sRpm.ok, false);
  assert.equal(sRpm.reason, 'THROTTLED_RPM');
});

test('concurrent identical requests deduplicate to a single Gemini API call', async () => {
  let fetchCount = 0;
  const mockFetch = async () => {
    fetchCount += 1;
    await new Promise((r) => setTimeout(r, 40));
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'Shared deduped response' }] } }],
      }),
    };
  };

  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      callGemini('Same identical prompt', {
        apiKeyOverride: 'mock-key',
        fetchImpl: mockFetch,
        cacheTtlMs: 60000,
      })
    )
  );

  assert.equal(fetchCount, 1);
  assert.ok(results.every((r) => r === 'Shared deduped response'));
  assert.equal(getAIStatus().metrics.totalDeduped, 4);

  // Next call hits cache (still fetchCount === 1)
  const cached = await callGemini('Same identical prompt', {
    apiKeyOverride: 'mock-key',
    fetchImpl: mockFetch,
    cacheTtlMs: 60000,
  });
  assert.equal(cached, 'Shared deduped response');
  assert.equal(fetchCount, 1);
  assert.equal(getAIStatus().metrics.totalCacheHits, 1);
});

test('generateBallCommentary, generateWinProbabilityInsight, and moderateChatMessage cache identical states', async () => {
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'A1 launches B1 for a massive six!' }] } }],
      }),
    };
  };
  const ball = { bowler: 'B1', batsman: 'A1', runs: 6, extras: {}, wickets: 0, displayOver: '1.1' };
  const ctx = { totalRuns: 6, totalWickets: 0, oversDisplay: '1.1', battingTeam: 'MMV' };

  const c1 = await generateBallCommentary(ball, ctx, { apiKeyOverride: 'mock-key', fetchImpl: mockFetch });
  const c2 = await generateBallCommentary(ball, ctx, { apiKeyOverride: 'mock-key', fetchImpl: mockFetch });
  assert.equal(c1, c2);
  assert.equal(calls, 1);

  const wpCallsBefore = calls;
  const snap = {
    matchId: 'demo',
    teamAName: 'Team A',
    teamAProbability: 62,
    teamBName: 'Team B',
    teamBProbability: 38,
    phase: 'Middle Overs',
    situation: '80/2 in 10.0',
    factors: {},
  };
  await generateWinProbabilityInsight(snap, { apiKeyOverride: 'mock-key', fetchImpl: mockFetch });
  await generateWinProbabilityInsight(snap, { apiKeyOverride: 'mock-key', fetchImpl: mockFetch });
  assert.equal(calls - wpCallsBefore, 1);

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

test('classifyHttpStatus and testGeminiConnectivity work cleanly', async () => {
  assert.equal(classifyHttpStatus(401), 'UNAUTHORIZED');
  assert.equal(classifyHttpStatus(403), 'FORBIDDEN');
  assert.equal(classifyHttpStatus(429), 'RATE_LIMITED');
  assert.equal(classifyHttpStatus(500), 'SERVER_ERROR');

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
