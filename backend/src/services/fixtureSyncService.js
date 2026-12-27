const crypto = require('crypto');
const os = require('os');
const env = require('../config/env');
const { getRedisClient } = require('../config/redis');
const Team = require('../models/Team');
const Competition = require('../models/Competition');
const Season = require('../models/Season');
const FixtureSource = require('../models/FixtureSource');
const Fixture = require('../models/Fixture');
const SyncLog = require('../models/SyncLog');
const { validateFixtureInput } = require('./fixtureUtils');
const { getAllProviders, getProviderById, getProvidersSummary } = require('./providers');

const RENEW_LOCK_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return 0
`;

const RELEASE_LOCK_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function redactError(msg) {
  return String(msg || 'Sync error')
    .replace(/apikey=[^&\s]+/gi, 'apikey=[REDACTED]')
    .replace(/mongodb(\+srv)?:\/\/[^\s]+/gi, 'mongodb://[REDACTED]')
    .replace(/redis(s)?:\/\/[^\s]+/gi, 'redis://[REDACTED]');
}

/**
 * Distributed lock coordinator using Redis with safe in-memory fallback.
 * Prevents duplicate sync jobs across multiple backend instances.
 */
class SyncLockManager {
  constructor(getRedis = getRedisClient) {
    this.getRedis = getRedis;
    this.localLocks = new Map(); // key -> { token, expiresAt }
  }

  async acquire(key, ttlMs = 120000) {
    const token = crypto.randomBytes(12).toString('hex');
    const redis = typeof this.getRedis === 'function' ? this.getRedis() : null;

    if (redis && typeof redis.set === 'function') {
      try {
        const res = await redis.set(key, token, { NX: true, PX: ttlMs });
        if (res === 'OK') {
          return { acquired: true, token, backend: 'redis' };
        }
        return { acquired: false, token: null, backend: 'redis' };
      } catch (err) {
        console.warn(`[FixtureSync] Redis lock error (${redactError(err.message)}); using in-memory lock`);
      }
    }

    const now = Date.now();
    const existing = this.localLocks.get(key);
    if (existing && existing.expiresAt > now) {
      return { acquired: false, token: null, backend: 'in-memory' };
    }
    this.localLocks.set(key, { token, expiresAt: now + ttlMs });
    return { acquired: true, token, backend: 'in-memory' };
  }

  async renew(key, token, ttlMs = 120000, backend) {
    if (!token) return false;
    if (backend === 'redis') {
      const redis = typeof this.getRedis === 'function' ? this.getRedis() : null;
      if (redis && typeof redis.eval === 'function') {
        try {
          const res = await redis.eval(RENEW_LOCK_LUA, {
            keys: [key],
            arguments: [token, String(ttlMs)],
          });
          return Number(res) === 1;
        } catch (err) {
          console.warn(`[FixtureSync] Redis lock renew error (${redactError(err.message)})`);
          return false;
        }
      }
      return false;
    }
    const now = Date.now();
    const existing = this.localLocks.get(key);
    if (existing && existing.token === token && existing.expiresAt > now) {
      existing.expiresAt = now + ttlMs;
      return true;
    }
    return false;
  }

  async release(key, token, backend) {
    if (!token) return;
    if (backend === 'redis') {
      const redis = typeof this.getRedis === 'function' ? this.getRedis() : null;
      if (redis && typeof redis.eval === 'function') {
        try {
          await redis.eval(RELEASE_LOCK_LUA, {
            keys: [key],
            arguments: [token],
          });
          return;
        } catch {
          // Fall through
        }
      }
    }
    const existing = this.localLocks.get(key);
    if (existing && existing.token === token) {
      this.localLocks.delete(key);
    }
  }
}

class FixtureSyncService {
  constructor() {
    this.instanceId = `${os.hostname()}-${process.pid}`;
    this.lockManager = new SyncLockManager();
    this.upcomingTimer = null;
    this.liveTimer = null;
    this.hooks = {
      onFixtureUpdate: null, // (fixtureObj) => void
      onFixturesSynced: null, // (summaryObj) => void
    };
  }

  registerHooks(hooks = {}) {
    this.hooks = { ...this.hooks, ...hooks };
  }

  async withRetry(fn, { maxRetries = 2, baseDelayMs = 300 } = {}) {
    let lastErr;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        if (attempt < maxRetries) {
          await sleep(baseDelayMs * Math.pow(2, attempt));
        }
      }
    }
    throw lastErr;
  }

  async ensureSeasons() {
    const seasons = [
      {
        seasonId: '2025-27',
        label: '2025–27',
        year: 2027,
        startDate: new Date('2025-06-01T00:00:00Z'),
        endDate: new Date('2027-06-30T23:59:59Z'),
        isActive: true,
      },
      {
        seasonId: '2026-27',
        label: '2026–27',
        year: 2027,
        startDate: new Date('2026-09-01T00:00:00Z'),
        endDate: new Date('2027-05-31T23:59:59Z'),
        isActive: true,
      },
      {
        seasonId: '2027',
        label: '2027',
        year: 2027,
        startDate: new Date('2027-01-01T00:00:00Z'),
        endDate: new Date('2027-12-31T23:59:59Z'),
        isActive: true,
      },
    ];
    for (const s of seasons) {
      await Season.updateOne({ seasonId: s.seasonId }, { $set: s }, { upsert: true });
    }
  }

  async upsertFixture(rawFixture, stats, emitLive = false) {
    const { valid, errors, normalized } = validateFixtureInput(rawFixture);
    if (!valid) {
      stats.skipped += 1;
      stats.errors += 1;
      console.warn(`[FixtureSync] Skipped invalid fixture: ${errors.join('; ')}`);
      return null;
    }
    stats.validated += 1;

    // Look up by providerFixtureId first, then deterministic dedupeKey
    let existing = null;
    if (normalized.providerFixtureId) {
      existing = await Fixture.findOne({
        sourceId: normalized.sourceId,
        providerFixtureId: normalized.providerFixtureId,
      }).lean();
    }
    if (!existing) {
      existing = await Fixture.findOne({ dedupeKey: normalized.dedupeKey }).lean();
    }

    if (!existing) {
      await Fixture.create(normalized);
      stats.inserted += 1;
      if (emitLive && this.hooks.onFixtureUpdate) {
        this.hooks.onFixtureUpdate(normalized);
      }
      return { action: 'inserted', fixture: normalized };
    }

    // Reconcile only fields that changed; never overwrite admin audit logs
    const changed =
      existing.status !== normalized.status ||
      existing.startTimeUtc.getTime() !== normalized.startTimeUtc.getTime() ||
      existing.venue !== normalized.venue ||
      JSON.stringify(existing.currentScore || null) !== JSON.stringify(normalized.currentScore || null) ||
      JSON.stringify(existing.result || null) !== JSON.stringify(normalized.result || null) ||
      existing.teamA?.name !== normalized.teamA.name ||
      existing.teamB?.name !== normalized.teamB.name;

    if (!changed) {
      stats.duplicatesPrevented += 1;
      await Fixture.updateOne({ _id: existing._id }, { $set: { lastSyncedAt: new Date() } });
      return { action: 'unchanged', fixture: existing };
    }

    // Prevent static schedule sync from wiping verified live scores/results
    const keepLiveData =
      existing.liveVerified &&
      !normalized.liveVerified &&
      normalized.status === 'UPCOMING';

    const updateDoc = {
      status: keepLiveData ? existing.status : normalized.status,
      statusNote: keepLiveData ? existing.statusNote : normalized.statusNote,
      liveVerified: keepLiveData ? existing.liveVerified : normalized.liveVerified,
      currentScore: keepLiveData ? existing.currentScore : normalized.currentScore,
      result: keepLiveData ? existing.result : normalized.result,
      startTimeUtc: normalized.startTimeUtc,
      endDateUtc: normalized.endDateUtc,
      startTimeConfirmed: normalized.startTimeConfirmed,
      istDate: normalized.istDate,
      venue: normalized.venue,
      city: normalized.city,
      country: normalized.country,
      teamA: normalized.teamA,
      teamB: normalized.teamB,
      sourceUrl: normalized.sourceUrl,
      lastSyncedAt: new Date(),
    };

    const updated = await Fixture.findOneAndUpdate(
      { _id: existing._id },
      { $set: updateDoc },
      { new: true }
    ).lean();
    stats.updated += 1;

    if (emitLive && this.hooks.onFixtureUpdate) {
      this.hooks.onFixtureUpdate(updated);
    }
    return { action: 'updated', fixture: updated };
  }

  async refreshCompetitionCounts() {
    const counts = await Fixture.aggregate([
      { $group: { _id: '$competitionId', count: { $sum: 1 } } },
    ]);
    const map = new Map(counts.map((c) => [c._id, c.count]));
    const comps = await Competition.find({}).select({ competitionId: 1 }).lean();
    for (const c of comps) {
      await Competition.updateOne(
        { competitionId: c.competitionId },
        { $set: { importedFixturesCount: map.get(c.competitionId) || 0 } }
      );
    }
  }

  async syncProvider(provider, { mode = 'upcoming', triggeredBy = 'scheduler', fromDate, toDate } = {}) {
    const lockKey = `krikbuzz:lock:fixtures:${provider.id}:${mode}`;
    const lock = await this.lockManager.acquire(lockKey, mode === 'live' ? 50000 : 180000);
    if (!lock.acquired) {
      return {
        sourceId: provider.id,
        status: 'SKIPPED',
        reason: 'Sync already in progress',
        lockBackend: lock.backend,
      };
    }

    const startedAt = new Date();
    const jobType =
      triggeredBy !== 'scheduler'
        ? 'MANUAL_ADMIN_SYNC'
        : mode === 'live'
          ? 'LIVE_SYNC'
          : 'UPCOMING_SYNC';

    const stats = {
      fetched: 0,
      validated: 0,
      inserted: 0,
      updated: 0,
      skipped: 0,
      duplicatesPrevented: 0,
      errors: 0,
    };

    const logDoc = await SyncLog.create({
      jobType,
      sourceId: provider.id,
      status: 'RUNNING',
      startedAt,
      instanceId: this.instanceId,
      lockBackend: lock.backend,
      triggeredBy,
    });

    try {
      await FixtureSource.updateOne(
        { sourceId: provider.id },
        {
          $set: {
            sourceId: provider.id,
            name: provider.name,
            type: provider.type,
            baseUrl: provider.baseUrl,
            termsUrl: provider.termsUrl,
            enabled: provider.isConfigured(),
            rateLimitPerDay: provider.rateLimitPerDay,
            coverageNotes: provider.getCoverageInfo().coverageNotes || '',
          },
        },
        { upsert: true }
      );

      if (!provider.isConfigured()) {
        const finishedAt = new Date();
        await SyncLog.updateOne(
          { _id: logDoc._id },
          {
            $set: {
              status: 'SKIPPED',
              finishedAt,
              durationMs: finishedAt - startedAt,
              errorSummary: 'Provider not configured (missing API key)',
            },
          }
        );
        await FixtureSource.updateOne(
          { sourceId: provider.id },
          { $set: { lastStatus: 'SKIPPED', lastSyncedAt: finishedAt, lastError: null } }
        );
        return { sourceId: provider.id, status: 'SKIPPED', reason: 'Provider not configured', stats };
      }

      if (mode !== 'live') {
        await this.ensureSeasons();
        const teams = await this.withRetry(() => provider.fetchTeams());
        for (const t of teams) {
          await Team.updateOne(
            { teamId: t.teamId },
            { $set: { ...t, lastSyncedAt: new Date() } },
            { upsert: true }
          );
        }

        const competitions = await this.withRetry(() => provider.fetchCompetitions());
        for (const c of competitions) {
          await Competition.updateOne(
            { competitionId: c.competitionId },
            { $set: { ...c, lastSyncedAt: new Date() } },
            { upsert: true }
          );
        }
      }

      const rawFixtures =
        mode === 'live'
          ? await this.withRetry(() => provider.fetchLiveMatches())
          : await this.withRetry(() => provider.fetchFixtures({ fromDate, toDate }));

      stats.fetched = Array.isArray(rawFixtures) ? rawFixtures.length : 0;

      for (const raw of rawFixtures || []) {
        await this.upsertFixture(raw, stats, mode === 'live');
      }

      await this.refreshCompetitionCounts();

      const finishedAt = new Date();
      const finalStatus = stats.errors > 0 && stats.validated > 0 ? 'PARTIAL' : stats.errors > 0 ? 'FAILED' : 'SUCCESS';

      await SyncLog.updateOne(
        { _id: logDoc._id },
        {
          $set: {
            status: finalStatus,
            finishedAt,
            durationMs: finishedAt - startedAt,
            stats,
          },
        }
      );

      await FixtureSource.updateOne(
        { sourceId: provider.id },
        { $set: { lastSyncedAt: finishedAt, lastStatus: finalStatus, lastError: null } }
      );

      if (this.hooks.onFixturesSynced && (stats.inserted > 0 || stats.updated > 0)) {
        this.hooks.onFixturesSynced({ sourceId: provider.id, mode, stats, syncedAt: finishedAt });
      }

      return { sourceId: provider.id, status: finalStatus, lockBackend: lock.backend, stats };
    } catch (err) {
      const finishedAt = new Date();
      const safeErr = redactError(err.message);
      stats.errors += 1;
      await SyncLog.updateOne(
        { _id: logDoc._id },
        {
          $set: {
            status: 'FAILED',
            finishedAt,
            durationMs: finishedAt - startedAt,
            stats,
            errorSummary: safeErr,
          },
        }
      );
      await FixtureSource.updateOne(
        { sourceId: provider.id },
        { $set: { lastStatus: 'FAILED', lastSyncedAt: finishedAt, lastError: safeErr } }
      );
      return { sourceId: provider.id, status: 'FAILED', error: safeErr, lockBackend: lock.backend, stats };
    } finally {
      await this.lockManager.release(lockKey, lock.token, lock.backend);
    }
  }

  async syncAll({ mode = 'upcoming', sourceId = null, triggeredBy = 'scheduler', fromDate, toDate } = {}) {
    const targets = sourceId
      ? [getProviderById(sourceId)].filter(Boolean)
      : getAllProviders();
    if (targets.length === 0) {
      return [{ status: 'FAILED', error: `Unknown sourceId: ${sourceId}` }];
    }
    const results = [];
    for (const p of targets) {
      results.push(await this.syncProvider(p, { mode, triggeredBy, fromDate, toDate }));
    }
    return results;
  }

  async getSyncStatus() {
    const [sources, recentLogs, pendingCompetitions] = await Promise.all([
      FixtureSource.find({}).sort({ sourceId: 1 }).lean(),
      SyncLog.find({}).sort({ startedAt: -1 }).limit(20).lean(),
      Competition.find({ scheduleStatus: { $in: ['PENDING', 'PARTIAL'] } })
        .sort({ name: 1 })
        .select({ competitionId: 1, name: 1, scheduleStatus: 1, importedFixturesCount: 1, totalScheduledMatches: 1, description: 1 })
        .lean(),
    ]);

    const redis = getRedisClient();
    return {
      lockBackend: redis ? 'redis' : 'in-memory',
      schedulerEnabled: env.fixtureSyncEnabled,
      upcomingIntervalMs: env.fixtureSyncIntervalMs,
      liveIntervalMs: env.liveSyncIntervalMs,
      providers: getProvidersSummary(),
      sources,
      recentLogs,
      pendingCompetitions,
    };
  }

  startScheduler() {
    if (!env.fixtureSyncEnabled) {
      console.log('[FixtureSync] Background scheduler disabled (FIXTURE_SYNC_ENABLED=false)');
      return;
    }
    if (!this.upcomingTimer) {
      this.upcomingTimer = setInterval(() => {
        this.syncAll({ mode: 'upcoming', triggeredBy: 'scheduler' }).catch((err) => {
          console.error('[FixtureSync] Upcoming sync error:', redactError(err.message));
        });
      }, env.fixtureSyncIntervalMs);
      if (typeof this.upcomingTimer.unref === 'function') this.upcomingTimer.unref();
    }
    if (!this.liveTimer) {
      this.liveTimer = setInterval(() => {
        const liveConfigured = getAllProviders().some((p) => p.type === 'REST_API' && p.isConfigured());
        if (!liveConfigured) return;
        this.syncAll({ mode: 'live', triggeredBy: 'scheduler' }).catch((err) => {
          console.error('[FixtureSync] Live sync error:', redactError(err.message));
        });
      }, env.liveSyncIntervalMs);
      if (typeof this.liveTimer.unref === 'function') this.liveTimer.unref();
    }
    console.log(
      `[FixtureSync] Scheduler active (upcoming=${Math.round(env.fixtureSyncIntervalMs / 60000)}m, live=${Math.round(env.liveSyncIntervalMs / 1000)}s)`
    );
  }

  stopScheduler() {
    if (this.upcomingTimer) {
      clearInterval(this.upcomingTimer);
      this.upcomingTimer = null;
    }
    if (this.liveTimer) {
      clearInterval(this.liveTimer);
      this.liveTimer = null;
    }
  }
}

module.exports = new FixtureSyncService();
module.exports.FixtureSyncService = FixtureSyncService;
module.exports.SyncLockManager = SyncLockManager;
