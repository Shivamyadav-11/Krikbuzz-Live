const crypto = require('crypto');
const env = require('../config/env');
const Match = require('../models/Match');
const Ball = require('../models/Ball');
const { computeMatchScorecard } = require('./scoringEngine');
const { validateCommentaryLine } = require('./commentaryValidator');

const MAX_QUESTION_LENGTH = 500;
const MAX_CHAT_LENGTH = 500;
const MAX_CACHE_ENTRIES = 200;
const MAX_RETRY_DELAY_MS = 15000;
const DEFAULT_COOLDOWN_MS = 15000;
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

const BLOCKED_TERMS_PATTERNS = [
  /\b(fuck|fucking|fucker|motherfucker|shit|bullshit|bitch|asshole|bastard|dickhead|cunt|slut|whore)\b/i,
  /\b(idiot|moron|stupid\s+loser|kill\s+yourself|kys|die\s+you|hate\s+you\s+all)\b/i,
  /\b(nigger|faggot|retard|chutiya|madarchod|behenchod|bhosdike|harami|gaandu)\b/i,
  /\b(go\s+kill\s+yourself|i\s+will\s+kill\s+you|bomb\s+the\s+stadium)\b/i,
];

const aiMetrics = {
  totalCalls: 0,
  totalSuccesses: 0,
  totalErrors: 0,
  totalFallbacks: 0,
  totalRetries: 0,
  totalThrottled: 0,
  totalCacheHits: 0,
  totalDeduped: 0,
  commentaryAiCount: 0,
  commentaryFallbackCount: 0,
  commentaryRejectedCount: 0,
  commentaryBatchesSent: 0,
  commentaryProviderCounts: {
    gemini: 0,
    groq: 0,
    fallback: 0,
  },
  lastSuccessAt: null,
  lastErrorAt: null,
  lastErrorCode: null,
  lastLatencyMs: null,
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function estimateTokens(promptText, maxOutputTokens = 0) {
  const inputTokens = Math.ceil(String(promptText || '').length / 4);
  return inputTokens + Math.max(0, Number(maxOutputTokens) || 0);
}

function parseRetryAfterMs(headers) {
  if (!headers) return null;
  const raw =
    typeof headers.get === 'function'
      ? headers.get('retry-after') || headers.get('Retry-After')
      : headers['retry-after'] || headers['Retry-After'];
  if (!raw) return null;

  const trimmed = String(raw).trim();
  const asSeconds = Number(trimmed);
  if (Number.isFinite(asSeconds) && asSeconds >= 0) {
    return Math.min(Math.round(asSeconds * 1000), MAX_RETRY_DELAY_MS);
  }
  const asDate = Date.parse(trimmed);
  if (!Number.isNaN(asDate)) {
    const delta = asDate - Date.now();
    return Math.min(Math.max(0, delta), MAX_RETRY_DELAY_MS);
  }
  return null;
}

function buildCacheKey(model, prompt, maxOutputTokens, temperature) {
  return crypto
    .createHash('sha256')
    .update(`${model}|${maxOutputTokens}|${temperature}|${prompt}`)
    .digest('hex');
}

function computeBackoffDelayMs(attempt, baseDelayMs, retryAfterMs = null) {
  if (retryAfterMs !== null && retryAfterMs >= 0) {
    const jitter = Math.floor(Math.random() * 120);
    return Math.min(retryAfterMs + jitter, MAX_RETRY_DELAY_MS);
  }
  const exp = Math.min(baseDelayMs * Math.pow(2, attempt), MAX_RETRY_DELAY_MS);
  const jitter = Math.floor(Math.random() * Math.max(50, exp * 0.3));
  return Math.min(exp + jitter, MAX_RETRY_DELAY_MS);
}

/**
 * Centralized Gemini RPM, TPM, concurrency & 429 cooldown controller.
 */
class GeminiRateLimiter {
  constructor({
    maxRpm = env.geminiMaxRpm,
    maxTpm = env.geminiMaxTpm,
    maxConcurrent = env.geminiMaxConcurrent,
    windowMs = 60000,
  } = {}) {
    this.maxRpm = maxRpm;
    this.maxTpm = maxTpm;
    this.maxConcurrent = maxConcurrent;
    this.windowMs = windowMs;
    this.requests = []; // [{ ts, tokens }]
    this.inFlight = 0;
    this.cooldownUntil = 0;
  }

  prune(now = Date.now()) {
    const cutoff = now - this.windowMs;
    while (this.requests.length > 0 && this.requests[0].ts <= cutoff) {
      this.requests.shift();
    }
  }

  getSnapshot(now = Date.now()) {
    this.prune(now);
    const rpmUsed = this.requests.length;
    const tpmUsed = this.requests.reduce((sum, r) => sum + r.tokens, 0);
    return {
      rpmUsed,
      rpmLimit: this.maxRpm,
      tpmUsed,
      tpmLimit: this.maxTpm,
      inFlight: this.inFlight,
      maxConcurrent: this.maxConcurrent,
      cooldownRemainingMs: Math.max(0, this.cooldownUntil - now),
    };
  }

  tryAcquire(estimatedTokens) {
    const now = Date.now();
    if (now < this.cooldownUntil) {
      return { ok: false, reason: 'COOLDOWN_ACTIVE', waitMs: this.cooldownUntil - now };
    }
    this.prune(now);
    if (this.inFlight >= this.maxConcurrent) {
      return { ok: false, reason: 'THROTTLED_CONCURRENCY', waitMs: 250 };
    }
    if (this.requests.length >= this.maxRpm) {
      const waitMs = Math.max(100, this.requests[0].ts + this.windowMs - now);
      return { ok: false, reason: 'THROTTLED_RPM', waitMs };
    }
    const tpmUsed = this.requests.reduce((sum, r) => sum + r.tokens, 0);
    if (tpmUsed + estimatedTokens > this.maxTpm) {
      const waitMs = Math.max(100, (this.requests[0]?.ts || now) + this.windowMs - now);
      return { ok: false, reason: 'THROTTLED_TPM', waitMs };
    }
    this.inFlight += 1;
    this.requests.push({ ts: now, tokens: estimatedTokens });
    return { ok: true, reason: null, waitMs: 0 };
  }

  release() {
    this.inFlight = Math.max(0, this.inFlight - 1);
  }

  triggerCooldown(ms = DEFAULT_COOLDOWN_MS) {
    const safeMs = Math.min(Math.max(1000, ms), MAX_RETRY_DELAY_MS * 2);
    const until = Date.now() + safeMs;
    if (until > this.cooldownUntil) {
      this.cooldownUntil = until;
    }
  }

  reset() {
    this.requests = [];
    this.inFlight = 0;
    this.cooldownUntil = 0;
  }
}

const rateLimiter = new GeminiRateLimiter();
const inFlightRequests = new Map(); // cacheKey -> Promise<string | null>
const responseCache = new Map(); // cacheKey -> { value, expiresAt }

function readCache(key) {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    responseCache.delete(key);
    return null;
  }
  return entry.value;
}

function writeCache(key, value, ttlMs) {
  if (!ttlMs || ttlMs <= 0 || !value) return;
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey) responseCache.delete(oldestKey);
  }
  responseCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function getAIStatus() {
  const configured = Boolean(env.geminiApiKey && env.geminiApiKey.trim().length > 0);
  const groqConfigured = Boolean(env.groqApiKey && env.groqApiKey.trim().length > 0);
  const limiter = rateLimiter.getSnapshot();
  return {
    configured,
    groqConfigured,
    model: env.geminiModel,
    groqModel: env.groqModel,
    mode: configured || groqConfigured ? 'ai-with-fallback' : 'deterministic-fallback',
    timeoutMs: env.geminiTimeoutMs,
    maxRetries: env.geminiMaxRetries,
    quota: limiter,
    cacheSize: responseCache.size,
    inFlightDeduped: inFlightRequests.size,
    commentary: {
      aiCount: aiMetrics.commentaryAiCount,
      fallbackCount: aiMetrics.commentaryFallbackCount,
      rejectedCount: aiMetrics.commentaryRejectedCount,
      batchesSent: aiMetrics.commentaryBatchesSent,
      providers: { ...aiMetrics.commentaryProviderCounts },
    },
    metrics: {
      ...aiMetrics,
      commentaryProviderCounts: { ...aiMetrics.commentaryProviderCounts },
    },
  };
}

function resetAIMetrics() {
  aiMetrics.totalCalls = 0;
  aiMetrics.totalSuccesses = 0;
  aiMetrics.totalErrors = 0;
  aiMetrics.totalFallbacks = 0;
  aiMetrics.totalRetries = 0;
  aiMetrics.totalThrottled = 0;
  aiMetrics.totalCacheHits = 0;
  aiMetrics.totalDeduped = 0;
  aiMetrics.commentaryAiCount = 0;
  aiMetrics.commentaryFallbackCount = 0;
  aiMetrics.commentaryRejectedCount = 0;
  aiMetrics.commentaryBatchesSent = 0;
  aiMetrics.commentaryProviderCounts = { gemini: 0, groq: 0, fallback: 0 };
  aiMetrics.lastSuccessAt = null;
  aiMetrics.lastErrorAt = null;
  aiMetrics.lastErrorCode = null;
  aiMetrics.lastLatencyMs = null;
  rateLimiter.reset();
  inFlightRequests.clear();
  responseCache.clear();
}

function classifyHttpStatus(status) {
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 429) return 'RATE_LIMITED';
  if (status >= 500) return 'SERVER_ERROR';
  return 'CLIENT_ERROR';
}

function logAIEvent(level, event, meta = {}) {
  const fn = level === 'info' ? console.log : console.warn;
  fn(
    JSON.stringify({
      level,
      component: 'aiService',
      event,
      model: env.geminiModel,
      timestamp: new Date().toISOString(),
      ...meta,
    })
  );
}

async function callGemini(
  prompt,
  {
    maxOutputTokens = 220,
    temperature = 0.2,
    timeoutMs = env.geminiTimeoutMs,
    maxRetries = env.geminiMaxRetries,
    fetchImpl = global.fetch,
    apiKeyOverride = undefined,
    baseDelayMs = 250,
    feature = 'generic',
    cacheTtlMs = 0,
    cacheKey: customCacheKey = null,
    dedupe = true,
    bypassLimiter = false,
    priority = 'interactive',
    limiter = rateLimiter,
    skipCooldownOn429 = false,
  } = {}
) {
  const apiKey = apiKeyOverride !== undefined ? apiKeyOverride : env.geminiApiKey;
  if (!apiKey || typeof fetchImpl !== 'function') {
    aiMetrics.totalFallbacks += 1;
    return null;
  }

  const safePrompt = String(prompt || '').slice(0, 16000);
  const effectiveRetries = Math.min(3, Math.max(0, Number(maxRetries ?? env.geminiMaxRetries)));
  const effectiveTimeout = Math.min(30000, Math.max(20, Number(timeoutMs) || env.geminiTimeoutMs));
  const key = customCacheKey || buildCacheKey(env.geminiModel, safePrompt, maxOutputTokens, temperature);
  const requestId = crypto.randomBytes(4).toString('hex');

  // 1. Check response cache to avoid repeated requests for identical match state
  if (cacheTtlMs > 0) {
    const cached = readCache(key);
    if (cached !== null) {
      aiMetrics.totalCacheHits += 1;
      return cached;
    }
  }

  // 2. Deduplicate simultaneous identical in-flight requests
  if (dedupe && inFlightRequests.has(key)) {
    aiMetrics.totalDeduped += 1;
    logAIEvent('info', 'gemini_deduped', { requestId, feature });
    return inFlightRequests.get(key);
  }

  const execute = async () => {
    const overallStart = Date.now();
    // 3. Centralized RPM/TPM/concurrency/cooldown throttling
    const estTokens = estimateTokens(safePrompt, maxOutputTokens);
    let slotAcquired = false;

    if (!bypassLimiter) {
      const slot = limiter.tryAcquire(estTokens);
      if (!slot.ok) {
        aiMetrics.totalThrottled += 1;
        aiMetrics.totalFallbacks += 1;
        aiMetrics.lastErrorAt = new Date().toISOString();
        aiMetrics.lastErrorCode = slot.reason;
        logAIEvent('warn', 'gemini_throttled', {
          requestId,
          feature,
          errorCategory: slot.reason,
          waitMs: slot.waitMs,
          priority,
        });
        return null;
      }
      slotAcquired = true;
    }

    // Send key strictly via header so access/proxy logs never capture credentials in URLs
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      env.geminiModel
    )}:generateContent`;

    aiMetrics.totalCalls += 1;

    try {
      for (let attempt = 0; attempt <= effectiveRetries; attempt += 1) {
        const attemptStart = Date.now();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), effectiveTimeout);

        try {
          const response = await fetchImpl(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            signal: controller.signal,
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: safePrompt }] }],
              generationConfig: {
                temperature,
                maxOutputTokens,
              },
            }),
          });

          const latencyMs = Date.now() - attemptStart;
          aiMetrics.lastLatencyMs = latencyMs;

          if (!response.ok) {
            const status = response.status;
            const category = classifyHttpStatus(status);
            const retryAfterMs = parseRetryAfterMs(response.headers);
            aiMetrics.lastErrorAt = new Date().toISOString();
            aiMetrics.lastErrorCode = `${category}_${status}`;

            if (status === 429 && !skipCooldownOn429) {
              limiter.triggerCooldown(retryAfterMs || DEFAULT_COOLDOWN_MS);
            }

            if (RETRYABLE_STATUSES.has(status) && attempt < effectiveRetries) {
              const backoffMs = computeBackoffDelayMs(attempt, baseDelayMs, retryAfterMs);
              // Do not block forever when provider asks for a long Retry-After
              if (retryAfterMs !== null && retryAfterMs > MAX_RETRY_DELAY_MS) {
                aiMetrics.totalErrors += 1;
                aiMetrics.totalFallbacks += 1;
                logAIEvent('warn', 'gemini_retry_after_exceeds_budget', {
                  requestId,
                  feature,
                  status,
                  errorCategory: category,
                  retryAfterMs,
                  retryCount: attempt,
                  latencyMs,
                });
                return null;
              }
              aiMetrics.totalRetries += 1;
              logAIEvent('warn', 'gemini_transient_retry', {
                requestId,
                feature,
                status,
                errorCategory: category,
                retryCount: attempt + 1,
                backoffMs,
                retryAfterMs,
                latencyMs,
              });
              await sleep(backoffMs);
              continue;
            }

            aiMetrics.totalErrors += 1;
            aiMetrics.totalFallbacks += 1;
            logAIEvent('warn', 'gemini_http_error', {
              requestId,
              feature,
              status,
              errorCategory: category,
              retryCount: attempt,
              retryAfterMs,
              latencyMs,
            });
            return null;
          }

          const json = await response.json();
          const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (typeof text === 'string' && text.trim()) {
            const cleanText = text.trim();
            aiMetrics.totalSuccesses += 1;
            aiMetrics.lastSuccessAt = new Date().toISOString();
            writeCache(key, cleanText, cacheTtlMs);
            return cleanText;
          }

          aiMetrics.totalErrors += 1;
          aiMetrics.totalFallbacks += 1;
          aiMetrics.lastErrorAt = new Date().toISOString();
          aiMetrics.lastErrorCode = 'EMPTY_RESPONSE';
          logAIEvent('warn', 'gemini_empty_response', {
            requestId,
            feature,
            errorCategory: 'EMPTY_RESPONSE',
            retryCount: attempt,
            latencyMs,
          });
          return null;
        } catch (err) {
          const latencyMs = Date.now() - attemptStart;
          aiMetrics.lastLatencyMs = latencyMs;
          const isTimeout = err?.name === 'AbortError';
          const code = isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR';
          aiMetrics.lastErrorAt = new Date().toISOString();
          aiMetrics.lastErrorCode = code;

          if (attempt < effectiveRetries) {
            aiMetrics.totalRetries += 1;
            const backoffMs = computeBackoffDelayMs(attempt, baseDelayMs);
            logAIEvent('warn', 'gemini_retry_after_error', {
              requestId,
              feature,
              errorCategory: code,
              retryCount: attempt + 1,
              backoffMs,
              latencyMs,
            });
            await sleep(backoffMs);
            continue;
          }

          aiMetrics.totalErrors += 1;
          aiMetrics.totalFallbacks += 1;
          logAIEvent('warn', 'gemini_request_failed', {
            requestId,
            feature,
            errorCategory: code,
            retryCount: attempt,
            totalLatencyMs: Date.now() - overallStart,
          });
          return null;
        } finally {
          clearTimeout(timer);
        }
      }

      return null;
    } finally {
      if (slotAcquired) limiter.release();
    }
  };

  const promise = execute().finally(() => {
    inFlightRequests.delete(key);
  });

  if (dedupe) {
    inFlightRequests.set(key, promise);
  }

  return promise;
}

async function callGroq(
  prompt,
  {
    maxOutputTokens = 260,
    temperature = 0.3,
    timeoutMs = env.geminiTimeoutMs,
    maxRetries = 0,
    fetchImpl = global.fetch,
    apiKeyOverride = undefined,
    modelOverride = undefined,
    baseDelayMs = 250,
    feature = 'commentary_batch',
  } = {}
) {
  const apiKey = apiKeyOverride !== undefined ? apiKeyOverride : env.groqApiKey;
  if (!apiKey || typeof fetchImpl !== 'function') {
    return null;
  }

  const model = modelOverride || env.groqModel || 'llama-3.1-8b-instant';
  const safePrompt = String(prompt || '').slice(0, 16000);
  const effectiveRetries = Math.min(2, Math.max(0, Number(maxRetries ?? 0)));
  const effectiveTimeout = Math.min(30000, Math.max(20, Number(timeoutMs) || env.geminiTimeoutMs));
  const requestId = crypto.randomBytes(4).toString('hex');
  const url = 'https://api.groq.com/openai/v1/chat/completions';

  aiMetrics.totalCalls += 1;

  for (let attempt = 0; attempt <= effectiveRetries; attempt += 1) {
    const attemptStart = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);

    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature,
          max_tokens: maxOutputTokens,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'You are a crisp cricket commentator. Respond strictly with valid JSON only, containing no invented numbers or player names.',
            },
            { role: 'user', content: safePrompt },
          ],
        }),
      });

      const latencyMs = Date.now() - attemptStart;
      aiMetrics.lastLatencyMs = latencyMs;

      if (!response.ok) {
        const status = response.status;
        const category = classifyHttpStatus(status);
        const retryAfterMs = parseRetryAfterMs(response.headers);
        aiMetrics.lastErrorAt = new Date().toISOString();
        aiMetrics.lastErrorCode = `GROQ_${category}_${status}`;

        if (RETRYABLE_STATUSES.has(status) && attempt < effectiveRetries) {
          const backoffMs = computeBackoffDelayMs(attempt, baseDelayMs, retryAfterMs);
          if (retryAfterMs === null || retryAfterMs <= MAX_RETRY_DELAY_MS) {
            aiMetrics.totalRetries += 1;
            logAIEvent('warn', 'groq_transient_retry', {
              requestId,
              provider: 'groq',
              groqModel: model,
              feature,
              status,
              errorCategory: category,
              retryCount: attempt + 1,
              backoffMs,
              latencyMs,
            });
            await sleep(backoffMs);
            continue;
          }
        }

        aiMetrics.totalErrors += 1;
        aiMetrics.totalFallbacks += 1;
        logAIEvent('warn', 'groq_http_error', {
          requestId,
          provider: 'groq',
          groqModel: model,
          feature,
          status,
          errorCategory: category,
          retryCount: attempt,
          latencyMs,
        });
        return null;
      }

      const json = await response.json();
      const text = json?.choices?.[0]?.message?.content;
      if (typeof text === 'string' && text.trim()) {
        aiMetrics.totalSuccesses += 1;
        aiMetrics.lastSuccessAt = new Date().toISOString();
        return text.trim();
      }

      aiMetrics.totalErrors += 1;
      aiMetrics.totalFallbacks += 1;
      aiMetrics.lastErrorAt = new Date().toISOString();
      aiMetrics.lastErrorCode = 'GROQ_EMPTY_RESPONSE';
      logAIEvent('warn', 'groq_empty_response', {
        requestId,
        provider: 'groq',
        groqModel: model,
        feature,
        errorCategory: 'EMPTY_RESPONSE',
        latencyMs,
      });
      return null;
    } catch (err) {
      const latencyMs = Date.now() - attemptStart;
      aiMetrics.lastLatencyMs = latencyMs;
      const isTimeout = err?.name === 'AbortError';
      const code = isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR';
      aiMetrics.lastErrorAt = new Date().toISOString();
      aiMetrics.lastErrorCode = `GROQ_${code}`;

      if (attempt < effectiveRetries) {
        aiMetrics.totalRetries += 1;
        await sleep(computeBackoffDelayMs(attempt, baseDelayMs));
        continue;
      }

      aiMetrics.totalErrors += 1;
      aiMetrics.totalFallbacks += 1;
      logAIEvent('warn', 'groq_request_failed', {
        requestId,
        provider: 'groq',
        groqModel: model,
        feature,
        errorCategory: code,
        retryCount: attempt,
        latencyMs,
      });
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

function parseJsonObject(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.replace(/```json|```/gi, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        const sliced = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
        if (sliced && typeof sliced === 'object' && !Array.isArray(sliced)) {
          return sliced;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

function buildBallFactsForPrompt(ball = {}, context = {}) {
  return {
    seq: ball.seq,
    bowler: ball.bowler,
    batsman: ball.batsman,
    runsOffBat: ball.runs,
    extras: ball.extras?.total || 0,
    wide: ball.extras?.wides || 0,
    noBall: ball.extras?.noBalls || 0,
    bye: ball.extras?.byes || 0,
    legBye: ball.extras?.legByes || 0,
    isWicket: Number(ball.wickets) > 0,
    wicketType: ball.wicketType || null,
    over: ball.displayOver,
    scoreAfterBall: `${context.totalRuns}/${context.totalWickets}`,
    oversAfterBall: context.oversDisplay,
    battingTeam: context.battingTeam,
  };
}

/**
 * Generates grounded AI commentary for a batch of 1-6 balls in ONE LLM call.
 * Order: Gemini (respecting centralized rate limiter) -> Groq fallback -> deterministic template fallback.
 * Every returned line is strictly validated against that ball's data.
 */
async function generateBatchedBallCommentary(items = [], options = {}) {
  const results = new Map();
  const rejected = new Map();
  if (!Array.isArray(items) || items.length === 0) {
    return { results, rejected, provider: 'none' };
  }

  const geminiKey =
    options.apiKeyOverride !== undefined ? options.apiKeyOverride : env.geminiApiKey;
  const groqKey =
    options.groqApiKeyOverride !== undefined ? options.groqApiKeyOverride : env.groqApiKey;

  if (!geminiKey && !groqKey) {
    aiMetrics.commentaryFallbackCount += items.length;
    aiMetrics.commentaryProviderCounts.fallback += items.length;
    return { results, rejected, provider: 'fallback' };
  }

  aiMetrics.commentaryBatchesSent += 1;

  const factsList = items.map((item) => buildBallFactsForPrompt(item.ball, item.context));
  const prompt = [
    'You are a crisp cricket commentator. Write ONE short engaging sentence (max 20 words) for EACH delivery below.',
    'STRICT GROUNDING RULES:',
    '- Use ONLY the facts provided for that specific ball.',
    '- Do NOT invent any numbers, scores, overs, milestones, or player names not listed in that ball object.',
    '- If mentioning the score, use the exact scoreAfterBall string.',
    '- Return ONLY a valid JSON object mapping each seq string to its single commentary string, e.g. {"101": "..."}.',
    `Balls: ${JSON.stringify(factsList)}`,
  ].join('\n');

  const maxOutputTokens = Math.min(520, Math.max(90, items.length * 85 + 40));
  let parsed = null;
  let usedProvider = 'fallback';

  if (geminiKey) {
    const rawGemini = await callGemini(prompt, {
      feature: 'commentary_batch',
      priority: 'background',
      maxOutputTokens,
      temperature: 0.4,
      timeoutMs: Math.min(env.geminiTimeoutMs, 6000),
      maxRetries: 0,
      cacheTtlMs: 0,
      dedupe: false,
      ...options,
    });
    parsed = parseJsonObject(rawGemini);
    if (parsed) {
      usedProvider = 'gemini';
    }
  }

  if (!parsed && groqKey) {
    const rawGroq = await callGroq(prompt, {
      feature: 'commentary_batch',
      maxOutputTokens,
      temperature: 0.4,
      timeoutMs: Math.min(env.geminiTimeoutMs, 6000),
      maxRetries: 0,
      fetchImpl: options.groqFetchImpl || options.fetchImpl || global.fetch,
      apiKeyOverride: options.groqApiKeyOverride,
      modelOverride: options.groqModelOverride,
    });
    parsed = parseJsonObject(rawGroq);
    if (parsed) {
      usedProvider = 'groq';
    }
  }

  if (!parsed) {
    aiMetrics.commentaryFallbackCount += items.length;
    aiMetrics.commentaryProviderCounts.fallback += items.length;
    return { results, rejected, provider: 'fallback' };
  }

  for (const item of items) {
    const seqKey = String(item.seq);
    const candidate = parsed[seqKey] ?? parsed[item.seq];
    if (typeof candidate !== 'string' || !candidate.trim()) {
      rejected.set(item.seq, 'MISSING_IN_BATCH');
      aiMetrics.commentaryFallbackCount += 1;
      aiMetrics.commentaryProviderCounts.fallback += 1;
      continue;
    }

    const validation = validateCommentaryLine(candidate, item.ball, item.context);
    if (!validation.valid) {
      rejected.set(item.seq, validation.reason);
      aiMetrics.commentaryRejectedCount += 1;
      aiMetrics.commentaryFallbackCount += 1;
      aiMetrics.commentaryProviderCounts.fallback += 1;
      logAIEvent('warn', 'commentary_line_rejected', {
        feature: 'commentary_batch',
        provider: usedProvider,
        seq: item.seq,
        reason: validation.reason,
      });
      continue;
    }

    results.set(item.seq, { commentary: validation.clean, provider: usedProvider });
    aiMetrics.commentaryAiCount += 1;
    aiMetrics.commentaryProviderCounts[usedProvider] =
      (aiMetrics.commentaryProviderCounts[usedProvider] || 0) + 1;
  }

  return { results, rejected, provider: usedProvider };
}

/**
 * Non-blocking batch accumulator for live ball AI commentary.
 * Flushes when batchSize items accumulate or after maxWaitMs, whichever comes first.
 */
class CommentaryBatcher {
  constructor({
    batchSize = env.commentaryBatchSize,
    maxWaitMs = env.commentaryBatchMaxWaitMs,
    onResult = null,
    generator = generateBatchedBallCommentary,
  } = {}) {
    this.batchSize = Math.min(6, Math.max(1, Number(batchSize) || 3));
    this.maxWaitMs = Math.max(50, Number(maxWaitMs) || 8000);
    this.onResult = onResult;
    this.generator = generator;
    this.queue = [];
    this.timer = null;
    this.flushing = false;
  }

  getPendingCount() {
    return this.queue.length;
  }

  enqueue(item) {
    if (!item || item.seq === undefined || item.seq === null) return;
    this.queue.push(item);

    if (this.queue.length >= this.batchSize) {
      this._clearTimer();
      // Never block caller; flush asynchronously
      Promise.resolve().then(() => this.flush());
      return;
    }

    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.flush();
      }, this.maxWaitMs);
      if (typeof this.timer.unref === 'function') {
        this.timer.unref();
      }
    }
  }

  _clearTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async flush({ drainAll = false } = {}) {
    if (this.flushing || this.queue.length === 0) return null;
    this._clearTimer();
    this.flushing = true;
    let lastSummary = null;

    try {
      do {
        const batch = this.queue.splice(0, this.batchSize);
        if (batch.length === 0) break;

        try {
          const summary = await this.generator(batch);
          lastSummary = summary;
          if (this.onResult && summary?.results) {
            for (const item of batch) {
              const hit = summary.results.get(item.seq);
              if (hit) {
                try {
                  await this.onResult(item, hit);
                } catch (err) {
                  logAIEvent('warn', 'commentary_on_result_error', {
                    feature: 'commentary_batch',
                    seq: item.seq,
                    errorCategory: err?.name || 'CALLBACK_ERROR',
                  });
                }
              }
            }
          }
        } catch (err) {
          logAIEvent('warn', 'commentary_batch_error', {
            feature: 'commentary_batch',
            batchSize: batch.length,
            errorCategory: err?.name || 'BATCH_ERROR',
          });
        }
      } while (drainAll && this.queue.length > 0);
    } finally {
      this.flushing = false;
      if (this.queue.length > 0 && !this.timer) {
        if (this.queue.length >= this.batchSize) {
          Promise.resolve().then(() => this.flush());
        } else {
          this.timer = setTimeout(() => {
            this.timer = null;
            this.flush();
          }, this.maxWaitMs);
          if (typeof this.timer.unref === 'function') {
            this.timer.unref();
          }
        }
      }
    }

    return lastSummary;
  }

  stop() {
    this._clearTimer();
    this.queue = [];
  }
}

async function generateBallCommentary(ball, context = {}, options = {}) {
  const geminiKey =
    options.apiKeyOverride !== undefined ? options.apiKeyOverride : env.geminiApiKey;
  if (!geminiKey) {
    aiMetrics.commentaryFallbackCount += 1;
    aiMetrics.commentaryProviderCounts.fallback += 1;
    return null;
  }

  const facts = buildBallFactsForPrompt(ball, context);
  const prompt = [
    'You are a crisp cricket commentator. Write ONE short engaging sentence (max 22 words) describing ONLY the delivery below.',
    'Do NOT invent any numbers, statistics, or player names not explicitly given.',
    `Ball facts: ${JSON.stringify(facts)}`,
    'Output ONLY the commentary line with no quotes.',
  ].join('\n');

  const raw = await callGemini(prompt, {
    feature: 'commentary',
    priority: 'background',
    maxOutputTokens: 60,
    temperature: 0.5,
    timeoutMs: Math.min(env.geminiTimeoutMs, 5000),
    maxRetries: 0, // Keep live commentary non-blocking
    cacheTtlMs: 10 * 60 * 1000,
    ...options,
  });

  if (!raw) {
    aiMetrics.commentaryFallbackCount += 1;
    aiMetrics.commentaryProviderCounts.fallback += 1;
    return null;
  }

  const validation = validateCommentaryLine(raw, ball, context);
  if (!validation.valid) {
    aiMetrics.commentaryRejectedCount += 1;
    aiMetrics.commentaryFallbackCount += 1;
    aiMetrics.commentaryProviderCounts.fallback += 1;
    logAIEvent('warn', 'commentary_line_rejected', {
      feature: 'commentary',
      provider: 'gemini',
      seq: ball.seq,
      reason: validation.reason,
    });
    return null;
  }

  aiMetrics.commentaryAiCount += 1;
  aiMetrics.commentaryProviderCounts.gemini += 1;
  return validation.clean;
}

function buildStructuredMatchContext(match, balls) {
  const scorecard = computeMatchScorecard(match, balls);
  const currentInnNumber = match.currentInnings || 1;
  const currentInn =
    scorecard.innings.find((i) => i.innings === currentInnNumber) ||
    scorecard.innings[scorecard.innings.length - 1];
  const firstInn = scorecard.innings.find((i) => i.innings === 1) || null;
  const maxOvers = Number(match.metadata?.maxOvers) || 20;

  const allBatters = currentInn ? [...currentInn.batting] : [];
  const topScorer = allBatters.sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null;
  const allBowlers = currentInn ? [...currentInn.bowling] : [];
  const topBowler = allBowlers.sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] || null;

  const target = currentInnNumber === 2 && firstInn ? firstInn.runs + 1 : match.target || null;
  const runsRequired = target && currentInn ? Math.max(0, target - currentInn.runs) : null;
  const ballsRemaining = currentInn
    ? Math.max(0, maxOvers * 6 - currentInn.legalBalls)
    : maxOvers * 6;
  const lastBall = balls.length > 0 ? balls[balls.length - 1] : null;

  return {
    matchId: match.matchId,
    title: match.title,
    status: match.status,
    venue: match.venue,
    format: match.format,
    maxOvers,
    currentInnings: currentInnNumber,
    battingTeam: currentInn?.battingTeam || match.teams?.batting,
    bowlingTeam: currentInn?.bowlingTeam || match.teams?.bowling,
    score: currentInn?.runs ?? 0,
    wickets: currentInn?.wickets ?? 0,
    overs: currentInn?.oversDisplay || '0.0',
    runRate: currentInn?.runRate || '0.00',
    extras: currentInn?.extras || { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
    fours: currentInn?.fours ?? 0,
    sixes: currentInn?.sixes ?? 0,
    target,
    runsRequired,
    ballsRemaining,
    topScorer,
    topBowler,
    currentBatters: currentInn?.currentBatters || [],
    currentBowler: currentInn?.currentBowler || null,
    lastOver: currentInn?.lastOver || null,
    overSummaries: currentInn?.overSummaries || [],
    fallOfWickets: currentInn?.fallOfWickets || [],
    totalBallsRecorded: balls.length,
    lastBall: lastBall
      ? {
          seq: lastBall.seq,
          over: lastBall.displayOver,
          batsman: lastBall.batsman,
          bowler: lastBall.bowler,
          runs: lastBall.runs,
          wickets: lastBall.wickets,
          commentary: lastBall.commentary,
        }
      : null,
    firstInningsSummary: firstInn
      ? {
          battingTeam: firstInn.battingTeam,
          runs: firstInn.runs,
          wickets: firstInn.wickets,
          overs: firstInn.oversDisplay,
        }
      : null,
    result: match.metadata?.result || null,
  };
}

function answerDeterministically(question, ctx) {
  const q = question.toLowerCase();

  if (ctx.totalBallsRecorded === 0) {
    return `No deliveries have been bowled yet in ${ctx.title}, so live match statistics are currently unavailable.`;
  }

  if (/\b(top\s*scorer|highest\s*scorer|most\s*runs|leading\s*scorer|best\s*bat)\b/.test(q)) {
    if (!ctx.topScorer) {
      return 'Top scorer information is unavailable from the stored match data.';
    }
    return `The current top scorer for ${ctx.battingTeam} is ${ctx.topScorer.name} with ${ctx.topScorer.runs} runs off ${ctx.topScorer.balls} balls (${ctx.topScorer.fours} four${ctx.topScorer.fours === 1 ? '' : 's'}, ${ctx.topScorer.sixes} six${ctx.topScorer.sixes === 1 ? '' : 'es'}, SR ${ctx.topScorer.strikeRate}).`;
  }

  if (/\b(top\s*bowler|most\s*wickets|leading\s*wicket|best\s*bowl)\b/.test(q)) {
    if (!ctx.topBowler) {
      return 'Bowling statistics are currently unavailable from the stored match data.';
    }
    return `The leading bowler for ${ctx.bowlingTeam} in this innings is ${ctx.topBowler.name} with ${ctx.topBowler.wickets} wicket(s) for ${ctx.topBowler.runs} runs in ${ctx.topBowler.overs} overs (economy ${ctx.topBowler.economy}).`;
  }

  if (/\b(how many wickets|wickets? fallen|wickets? lost|total wickets|wickets?)\b/.test(q)) {
    return `${ctx.wickets} wicket${ctx.wickets === 1 ? '' : 's'} ha${ctx.wickets === 1 ? 's' : 've'} fallen so far in innings ${ctx.currentInnings}. ${ctx.battingTeam} are currently ${ctx.score}/${ctx.wickets} after ${ctx.overs} overs.`;
  }

  if (/\b(run\s*rate|crr|scoring\s*rate)\b/.test(q)) {
    return `The current run rate is ${ctx.runRate} runs per over (${ctx.battingTeam}: ${ctx.score}/${ctx.wickets} in ${ctx.overs} overs).`;
  }

  if (/\b(runs?\s*required|runs?\s*needed|how many runs.*need|target|chase)\b/.test(q)) {
    if (ctx.currentInnings === 1 || ctx.target == null) {
      return `Runs required is not applicable yet because this is the 1st innings (${ctx.battingTeam} are batting first at ${ctx.score}/${ctx.wickets} in ${ctx.overs} overs).`;
    }
    const rrr =
      ctx.ballsRemaining > 0 ? ((ctx.runsRequired / ctx.ballsRemaining) * 6).toFixed(2) : '0.00';
    return `${ctx.battingTeam} need ${ctx.runsRequired} more run${ctx.runsRequired === 1 ? '' : 's'} off ${ctx.ballsRemaining} ball${ctx.ballsRemaining === 1 ? '' : 's'} to reach the target of ${ctx.target} (RRR: ${rrr}).`;
  }

  if (/\b(who is bowling|current bowler|bowling now|bowler)\b/.test(q)) {
    if (!ctx.currentBowler) {
      return 'Current bowler information is unavailable from the stored match data.';
    }
    return `${ctx.currentBowler.name} is currently bowling for ${ctx.bowlingTeam} (${ctx.currentBowler.overs} overs, ${ctx.currentBowler.wickets} wicket(s), ${ctx.currentBowler.runs} runs conceded, economy ${ctx.currentBowler.economy}).`;
  }

  if (/\b(who is batting|current batter|at the crease|on strike|batsm[ae]n)\b/.test(q)) {
    if (!ctx.currentBatters.length) {
      return 'Current batter information is unavailable from the stored match data.';
    }
    const list = ctx.currentBatters
      .map((b) => `${b.name}${b.onStrike ? '*' : ''} (${b.runs} off ${b.balls})`)
      .join(' and ');
    return `Currently at the crease for ${ctx.battingTeam}: ${list}.`;
  }

  if (/\b(last over|previous over|recent over|that over)\b/.test(q)) {
    if (!ctx.lastOver) {
      return 'No over data is available yet from the stored match data.';
    }
    return `Over ${ctx.lastOver.over} (bowled by ${ctx.lastOver.bowler}) produced ${ctx.lastOver.runs} run${ctx.lastOver.runs === 1 ? '' : 's'} and ${ctx.lastOver.wickets} wicket${ctx.lastOver.wickets === 1 ? '' : 's'}.`;
  }

  if (/\b(extra|wide|no[\s-]?ball|bye)\b/.test(q)) {
    return `Total extras in innings ${ctx.currentInnings}: ${ctx.extras.total} (Wides: ${ctx.extras.wides}, No-balls: ${ctx.extras.noBalls}, Byes: ${ctx.extras.byes}, Leg-byes: ${ctx.extras.legByes}).`;
  }

  if (/\b(boundar|four|six|4s|6s)\b/.test(q)) {
    return `${ctx.battingTeam} have hit ${ctx.fours} four${ctx.fours === 1 ? '' : 's'} and ${ctx.sixes} six${ctx.sixes === 1 ? '' : 'es'} so far in innings ${ctx.currentInnings}.`;
  }

  if (/\b(last ball|latest ball|last delivery|commentary)\b/.test(q)) {
    if (!ctx.lastBall) {
      return 'No delivery information is available yet.';
    }
    return `Last ball (${ctx.lastBall.over}): ${ctx.lastBall.commentary}`;
  }

  if (/\b(score|status|summary|what.*happening|how.*match|overs?)\b/.test(q)) {
    const base = `${ctx.title}: ${ctx.battingTeam} are ${ctx.score}/${ctx.wickets} after ${ctx.overs} overs (CRR ${ctx.runRate}) in innings ${ctx.currentInnings}.`;
    return ctx.result ? `${base} Result: ${ctx.result}.` : base;
  }

  return 'I can only answer using the stored match data, and that specific information is unavailable. Try asking about the top scorer, wickets fallen, current run rate, current bowler, extras, last over, or runs required.';
}

async function answerMatchQuestion(matchId, question) {
  if (!question || typeof question !== 'string' || !question.trim()) {
    return {
      answer: 'Please provide a question about the match.',
      source: 'validation',
    };
  }
  const cleanQuestion = question.trim().slice(0, MAX_QUESTION_LENGTH);

  const match = await Match.findOne({ matchId }).lean();
  if (!match) {
    return {
      answer: `Match "${matchId}" was not found, so match data is unavailable.`,
      source: 'not_found',
    };
  }

  const currentCycle = match.cycle || match.metadata?.cycle || 1;
  const balls = await Ball.find(Ball.buildCycleFilter(matchId, currentCycle))
    .sort({ seq: 1 })
    .lean();
  const context = buildStructuredMatchContext(match, balls);

  if (env.geminiApiKey) {
    const prompt = [
      'You are Krikbuzz Live AI Match Analyst.',
      'STRICT RULES:',
      '- Answer ONLY using the JSON match data provided below.',
      '- NEVER invent or guess any player name, score, wicket, statistic, or external fact.',
      '- If the JSON data cannot answer the question, reply clearly: "That information is unavailable in the stored match data."',
      '- Keep the answer concise (1-3 sentences).',
      '',
      `MATCH DATA:\n${JSON.stringify(context)}`,
      '',
      `USER QUESTION: ${cleanQuestion}`,
    ].join('\n');

    const askCacheKey = buildCacheKey(
      env.geminiModel,
      `ask|${matchId}|${context.lastBall?.seq || 0}|${cleanQuestion.toLowerCase()}`,
      160,
      0.1
    );

    const aiAnswer = await callGemini(prompt, {
      feature: 'ask_match',
      priority: 'interactive',
      maxOutputTokens: 160,
      temperature: 0.1,
      cacheTtlMs: 60 * 1000,
      cacheKey: askCacheKey,
    });

    if (aiAnswer) {
      return {
        answer: aiAnswer,
        source: 'gemini-grounded',
      };
    }
  }

  return {
    answer: answerDeterministically(cleanQuestion, context),
    source: 'deterministic-grounded',
  };
}

async function moderateChatMessage(text, options = {}) {
  const clean = String(text || '').trim().slice(0, MAX_CHAT_LENGTH);
  if (!clean) {
    return { allowed: false, reason: 'Message cannot be empty' };
  }

  // Always enforce deterministic profanity/abuse filter first
  for (const pattern of BLOCKED_TERMS_PATTERNS) {
    if (pattern.test(clean)) {
      return {
        allowed: false,
        reason: 'Abusive or inappropriate language is not allowed in fan chat',
      };
    }
  }

  if (options.apiKeyOverride || env.geminiApiKey) {
    const prompt = [
      'You are a strict chat moderator for a live family-friendly cricket fan chat.',
      'Evaluate if the following user message contains hate speech, abuse, profanity, harassment, threats, sexual content, or severe spam.',
      'Sports banter like "What a six!" or "Terrible bowling!" is ALLOWED.',
      'Respond with ONLY valid JSON: {"allowed": true} or {"allowed": false, "reason": "short reason"}.',
      `Message: ${JSON.stringify(clean)}`,
    ].join('\n');

    const raw = await callGemini(prompt, {
      feature: 'moderation',
      priority: 'interactive',
      maxOutputTokens: 60,
      temperature: 0,
      timeoutMs: Math.min(env.geminiTimeoutMs, 4000),
      maxRetries: 0,
      cacheTtlMs: 5 * 60 * 1000,
      ...options,
    });
    if (raw) {
      try {
        const cleanedJson = raw.replace(/```json|```/g, '').trim();
        const parsed = JSON.parse(cleanedJson);
        if (parsed && typeof parsed.allowed === 'boolean') {
          return {
            allowed: parsed.allowed,
            reason: parsed.allowed ? null : parsed.reason || 'Inappropriate content detected',
          };
        }
      } catch {
        logAIEvent('warn', 'gemini_moderation_parse_error', {
          feature: 'moderation',
          errorCategory: 'PARSE_ERROR',
        });
      }
    }
  }

  return { allowed: true, reason: null };
}

function buildDeterministicInningsSummary(innScorecard) {
  const topBat = [...innScorecard.batting].sort((a, b) => b.runs - a.runs)[0];
  const topBowl = [...innScorecard.bowling].sort(
    (a, b) => b.wickets - a.wickets || a.runs - b.runs
  )[0];

  const highlights = [
    topBat
      ? `${topBat.name} top-scored with ${topBat.runs} runs off ${topBat.balls} balls (${topBat.fours} four${topBat.fours === 1 ? '' : 's'}, ${topBat.sixes} six${topBat.sixes === 1 ? '' : 'es'}).`
      : `${innScorecard.battingTeam} reached ${innScorecard.runs}/${innScorecard.wickets} in ${innScorecard.oversDisplay} overs.`,
    topBowl
      ? `${topBowl.name} led the attack with ${topBowl.wickets} wicket(s) for ${topBowl.runs} runs in ${topBowl.overs} overs.`
      : `${innScorecard.bowlingTeam} picked up ${innScorecard.wickets} wicket(s).`,
    `Innings run rate was ${innScorecard.runRate} with ${innScorecard.fours} four${innScorecard.fours === 1 ? '' : 's'}, ${innScorecard.sixes} six${innScorecard.sixes === 1 ? '' : 'es'}, and ${innScorecard.extras.total} extra${innScorecard.extras.total === 1 ? '' : 's'}.`,
  ];

  const summary = `${innScorecard.battingTeam} finished innings ${innScorecard.innings} on ${innScorecard.runs}/${innScorecard.wickets} in ${innScorecard.oversDisplay} overs (RR ${innScorecard.runRate}).`;

  return { summary, highlights, source: 'deterministic-grounded' };
}

async function generateAndStoreInningsSummary(match, inningsNumber) {
  const existingSummary = (match.inningsSummaries || []).find((s) => s.innings === inningsNumber);
  if (existingSummary) return existingSummary;

  const currentCycle = match.cycle || match.metadata?.cycle || 1;
  const balls = await Ball.find(Ball.buildCycleFilter(match.matchId, currentCycle))
    .sort({ seq: 1 })
    .lean();
  const scorecard = computeMatchScorecard(match, balls);
  const inn = scorecard.innings.find((i) => i.innings === inningsNumber);
  if (!inn) return null;

  let result = buildDeterministicInningsSummary(inn);

  if (env.geminiApiKey) {
    const prompt = [
      'Create a concise cricket innings summary using ONLY the JSON data below.',
      'Return valid JSON: {"summary": "1-2 sentences", "highlights": ["highlight 1", "highlight 2", "highlight 3"]}.',
      'Do NOT invent any numbers, players, or facts.',
      JSON.stringify({
        innings: inn.innings,
        battingTeam: inn.battingTeam,
        bowlingTeam: inn.bowlingTeam,
        runs: inn.runs,
        wickets: inn.wickets,
        overs: inn.oversDisplay,
        runRate: inn.runRate,
        fours: inn.fours,
        sixes: inn.sixes,
        extras: inn.extras.total,
        topBatters: [...inn.batting].sort((a, b) => b.runs - a.runs).slice(0, 3),
        topBowlers: [...inn.bowling]
          .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
          .slice(0, 3),
      }),
    ].join('\n');

    const raw = await callGemini(prompt, {
      feature: 'innings_summary',
      priority: 'background',
      maxOutputTokens: 220,
      temperature: 0.2,
      cacheTtlMs: 30 * 60 * 1000,
    });
    if (raw) {
      try {
        const parsed = JSON.parse(raw.replace(/```json|```/g, '').trim());
        if (parsed?.summary && Array.isArray(parsed.highlights) && parsed.highlights.length >= 3) {
          result = {
            summary: parsed.summary,
            highlights: parsed.highlights.slice(0, 3),
            source: 'gemini-grounded',
          };
        }
      } catch {
        logAIEvent('warn', 'gemini_summary_parse_error', {
          feature: 'innings_summary',
          errorCategory: 'PARSE_ERROR',
        });
      }
    }
  }

  const record = {
    innings: inningsNumber,
    battingTeam: inn.battingTeam,
    runs: inn.runs,
    wickets: inn.wickets,
    overs: inn.oversDisplay,
    summary: result.summary,
    highlights: result.highlights,
    source: result.source,
    generatedAt: new Date(),
  };

  await Match.updateOne(
    { matchId: match.matchId },
    {
      $pull: { inningsSummaries: { innings: inningsNumber } },
    }
  );
  await Match.updateOne(
    { matchId: match.matchId },
    {
      $push: { inningsSummaries: record },
    }
  );

  return record;
}

async function generateWinProbabilityInsight(snapshot, options = {}) {
  if (!options.apiKeyOverride && !env.geminiApiKey) return null;
  if (!snapshot || !snapshot.teamAName || !snapshot.teamBName) return null;

  const statePayload = {
    teamA: snapshot.teamAName,
    teamAProbability: `${snapshot.teamAProbability}%`,
    teamB: snapshot.teamBName,
    teamBProbability: `${snapshot.teamBProbability}%`,
    phase: snapshot.phase,
    situation: snapshot.situation,
    factors: snapshot.factors,
  };

  const prompt = [
    'You are a concise cricket match analyst. Write ONE short sentence (max 24 words) explaining the pre-calculated win probability below.',
    'STRICT RULES:',
    '- Use the EXACT percentages and stats provided. DO NOT recalculate or invent any numbers.',
    '- Output ONLY the sentence with no quotes.',
    JSON.stringify(statePayload),
  ].join('\n');

  const winCacheKey = buildCacheKey(
    env.geminiModel,
    `winprob|${snapshot.matchId || ''}|${JSON.stringify(statePayload)}`,
    65,
    0.3
  );

  return callGemini(prompt, {
    feature: 'win_probability',
    priority: 'background',
    maxOutputTokens: 65,
    temperature: 0.3,
    timeoutMs: Math.min(env.geminiTimeoutMs, 5000),
    maxRetries: 0,
    cacheTtlMs: 5 * 60 * 1000,
    cacheKey: winCacheKey,
    ...options,
  });
}

async function testGeminiConnectivity(options = {}) {
  const apiKey = options.apiKeyOverride !== undefined ? options.apiKeyOverride : env.geminiApiKey;
  if (!apiKey) {
    return { status: 'skipped', reason: 'GEMINI_API_KEY is not configured', model: env.geminiModel };
  }
  const reply = await callGemini('Reply with the single word OK.', {
    feature: 'connectivity',
    maxOutputTokens: 10,
    temperature: 0,
    maxRetries: 0,
    cacheTtlMs: 0,
    dedupe: false,
    ...options,
  });
  if (reply) {
    return { status: 'ok', model: env.geminiModel, replySample: reply.slice(0, 40) };
  }
  return {
    status: 'failed',
    model: env.geminiModel,
    errorCode: aiMetrics.lastErrorCode || 'UNKNOWN_ERROR',
  };
}

module.exports = {
  MAX_QUESTION_LENGTH,
  MAX_CHAT_LENGTH,
  GeminiRateLimiter,
  CommentaryBatcher,
  parseRetryAfterMs,
  estimateTokens,
  classifyHttpStatus,
  getAIStatus,
  resetAIMetrics,
  callGemini,
  callGroq,
  testGeminiConnectivity,
  validateCommentaryLine,
  generateBallCommentary,
  generateBatchedBallCommentary,
  generateWinProbabilityInsight,
  answerMatchQuestion,
  moderateChatMessage,
  generateAndStoreInningsSummary,
  buildStructuredMatchContext,
};
