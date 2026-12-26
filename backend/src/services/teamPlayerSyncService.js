const os = require('os');
const Team = require('../models/Team');
const Player = require('../models/Player');
const SyncLog = require('../models/SyncLog');
const { getRedisClient } = require('../config/redis');
const { SyncLockManager } = require('./fixtureSyncService');
const { getProviderById } = require('./providers');
const {
  IPL_TEAMS,
  FULL_MEMBER_TEAMS,
  ASSOCIATE_T20I_TEAMS,
  getAllOfficialCatalogTeams,
} = require('./providers/officialTeamsCatalog');
const {
  IPL_2027_FRANCHISES,
  IPL_2027_SOURCE_NAME,
  IPL_2027_VERIFIED_AT,
} = require('./providers/ipl2027Catalog');
const { buildSlug } = require('./fixtureUtils');

function redactError(msg) {
  return String(msg || 'Sync error')
    .replace(/apikey=[^&\s]+/gi, 'apikey=[REDACTED]')
    .replace(/mongodb(\+srv)?:\/\/[^\s]+/gi, 'mongodb://[REDACTED]');
}

function matchTeamFromCatalog(apiTeamName, existingTeams) {
  const lower = String(apiTeamName || '').trim().toLowerCase();
  return (
    existingTeams.find((t) => t.name.toLowerCase() === lower) ||
    existingTeams.find((t) => t.shortName.toLowerCase() === lower) ||
    existingTeams.find((t) => (t.aliases || []).some((a) => a.toLowerCase() === lower)) ||
    null
  );
}

class TeamPlayerSyncService {
  constructor(providerOverride = null) {
    this.instanceId = `${os.hostname()}-${process.pid}`;
    this.lockManager = new SyncLockManager();
    this.providerOverride = providerOverride;
    this.cache = new Map(); // simple TTL cache for read endpoints
  }

  getProvider() {
    return this.providerOverride || getProviderById('cricketdata-api');
  }

  readCache(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.cache.delete(key);
      return null;
    }
    return entry.value;
  }

  writeCache(key, value, ttlMs = 60000) {
    if (this.cache.size > 100) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    this.cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  clearCache() {
    this.cache.clear();
  }

  async syncTeams({ triggeredBy = 'admin', scope = 'all' } = {}) {
    const normalizedScope = ['ipl', 'international', 'all'].includes(String(scope).toLowerCase())
      ? String(scope).toLowerCase()
      : 'all';
    const lockKey = `krikbuzz:lock:teams:sync:${normalizedScope}`;
    const lock = await this.lockManager.acquire(lockKey, 120000);
    if (!lock.acquired) {
      return { status: 'SKIPPED', reason: 'Team sync already in progress' };
    }

    const startedAt = new Date();
    const provider = this.getProvider();
    const stats = { fetched: 0, validated: 0, inserted: 0, updated: 0, skipped: 0, duplicatesPrevented: 0, errors: 0 };

    const logDoc = await SyncLog.create({
      jobType: 'TEAM_SYNC',
      sourceId: normalizedScope === 'ipl' ? 'ipl-official-registry' : provider?.isConfigured() ? provider.id : 'official-registry',
      status: 'RUNNING',
      startedAt,
      instanceId: this.instanceId,
      lockBackend: lock.backend,
      triggeredBy,
    });

    try {
      // 1. Upsert verified official registry scoped cleanly (ipl | international | all)
      const catalog =
        normalizedScope === 'ipl'
          ? IPL_TEAMS
          : normalizedScope === 'international'
            ? [...FULL_MEMBER_TEAMS, ...ASSOCIATE_T20I_TEAMS]
            : getAllOfficialCatalogTeams();
      for (const team of catalog) {
        stats.fetched += 1;
        if (!team.teamId || !team.name) {
          stats.skipped += 1;
          continue;
        }
        stats.validated += 1;
        try {
          const existing = await Team.findOne({ teamId: team.teamId }).lean();
          if (!existing) {
            await Team.create({ ...team, lastSyncedAt: new Date() });
            stats.inserted += 1;
          } else {
            const { squadStatus, lastSquadSyncAt, ...safeFields } = team;
            const changed = Object.keys(safeFields).some((k) => {
              const prev = existing[k];
              const next = safeFields[k];
              if (Array.isArray(prev) || Array.isArray(next)) {
                return JSON.stringify(prev || []) !== JSON.stringify(next || []);
              }
              return (prev ?? null) !== (next ?? null);
            });

            if (changed) {
              await Team.updateOne(
                { teamId: team.teamId },
                {
                  $set: {
                    ...safeFields,
                    squadStatus: existing.squadStatus || squadStatus,
                    lastSyncedAt: new Date(),
                  },
                }
              );
              stats.updated += 1;
            } else {
              stats.duplicatesPrevented += 1;
            }
          }
        } catch (teamErr) {
          stats.errors += 1;
          stats.skipped += 1;
        }
      }

      // 2. Dynamically fetch complete supported countries/teams list from CricketData.org when configured
      if (normalizedScope !== 'ipl' && provider && provider.isConfigured()) {
        const dynamicCountries = await provider.fetchCountries({ offset: 0 });
        const existingAll = await Team.find({}).lean();
        for (const c of dynamicCountries) {
          stats.fetched += 1;
          if (!c.teamId || !c.name) {
            stats.skipped += 1;
            continue;
          }
          stats.validated += 1;
          try {
            const matched = matchTeamFromCatalog(c.name, existingAll);
            if (matched) {
              // Preserve Full Member status/formats; only enrich providerTeamId / logo if missing
              const patch = {};
              if (!matched.providerTeamId && c.providerTeamId) patch.providerTeamId = c.providerTeamId;
              if (!matched.logoUrl && c.logoUrl) patch.logoUrl = c.logoUrl;
              if (Object.keys(patch).length > 0) {
                patch.lastSyncedAt = new Date();
                await Team.updateOne({ _id: matched._id }, { $set: patch });
                stats.updated += 1;
              } else {
                stats.duplicatesPrevented += 1;
              }
            } else {
              const res = await Team.updateOne(
                { teamId: c.teamId },
                { $setOnInsert: { ...c, lastSyncedAt: new Date() } },
                { upsert: true }
              );
              if (res.upsertedCount > 0) stats.inserted += 1;
              else stats.duplicatesPrevented += 1;
            }
          } catch (countryErr) {
            stats.errors += 1;
            stats.skipped += 1;
          }
        }
      }

      this.clearCache();
      const finishedAt = new Date();
      await SyncLog.updateOne(
        { _id: logDoc._id },
        { $set: { status: 'SUCCESS', finishedAt, durationMs: finishedAt - startedAt, stats } }
      );
      return {
        status: 'SUCCESS',
        providerConfigured: Boolean(provider?.isConfigured()),
        lockBackend: lock.backend,
        stats,
      };
    } catch (err) {
      const finishedAt = new Date();
      const safeErr = redactError(err.message);
      stats.errors += 1;
      await SyncLog.updateOne(
        { _id: logDoc._id },
        { $set: { status: 'FAILED', finishedAt, durationMs: finishedAt - startedAt, stats, errorSummary: safeErr } }
      );
      return { status: 'FAILED', error: safeErr, stats };
    } finally {
      await this.lockManager.release(lockKey, lock.token, lock.backend);
    }
  }

  async syncSquads({ seriesId, matchId, league = 'IPL', format = 'IPL', season = '2027', triggeredBy = 'admin' } = {}) {
    const provider = this.getProvider();
    const lockKey = `krikbuzz:lock:squads:${seriesId || matchId || league}`;
    const lock = await this.lockManager.acquire(lockKey, 180000);
    if (!lock.acquired) {
      return { status: 'SKIPPED', reason: 'Squad sync already in progress' };
    }

    const startedAt = new Date();
    const stats = { fetched: 0, validated: 0, inserted: 0, updated: 0, skipped: 0, duplicatesPrevented: 0, errors: 0 };

    const logDoc = await SyncLog.create({
      jobType: 'SQUAD_SYNC',
      sourceId: provider?.id || 'cricketdata-api',
      status: 'RUNNING',
      startedAt,
      instanceId: this.instanceId,
      lockBackend: lock.backend,
      triggeredBy,
    });

    try {
      if (!provider || !provider.isConfigured()) {
        const finishedAt = new Date();
        const reason = 'CRICKET_API_KEY not configured; authentic squad sync requires CricketData.org API access.';
        await SyncLog.updateOne(
          { _id: logDoc._id },
          { $set: { status: 'SKIPPED', finishedAt, durationMs: finishedAt - startedAt, errorSummary: reason } }
        );
        return { status: 'SKIPPED', reason, stats };
      }

      if (!seriesId && !matchId) {
        throw new Error('Provide either seriesId or matchId to sync authentic squads.');
      }

      const squads = seriesId
        ? await provider.fetchSeriesSquad(seriesId)
        : await provider.fetchMatchSquad(matchId);

      const existingTeams = await Team.find({}).lean();

      for (const sq of squads) {
        const matchedTeam = matchTeamFromCatalog(sq.teamName, existingTeams);
        const teamId = matchedTeam?.teamId || buildSlug(sq.teamName);
        const teamName = matchedTeam?.name || sq.teamName;

        // Ensure team record exists (never fabricate players!)
        if (!matchedTeam) {
          await Team.updateOne(
            { teamId },
            {
              $setOnInsert: {
                teamId,
                name: teamName,
                shortName: sq.shortName || teamName.slice(0, 3).toUpperCase(),
                teamType: league === 'IPL' ? 'FRANCHISE' : 'INTERNATIONAL',
                gender: 'MEN',
                league,
                supportedFormats: [format],
                logoUrl: sq.img || null,
                memberStatus: league === 'IPL' ? 'FRANCHISE' : 'ASSOCIATE',
                source: provider.id,
              },
            },
            { upsert: true }
          );
        }

        for (const p of sq.players) {
          stats.fetched += 1;
          if (!p.providerPlayerId || !p.fullName) {
            stats.skipped += 1;
            continue;
          }
          stats.validated += 1;

          const membership = {
            teamId,
            teamName,
            league,
            format,
            season: String(season),
            squadStatus: 'CURRENT',
            roleInTeam: p.rawRole || null,
            seriesId: seriesId || matchId || null,
          };

          const existing = await Player.findOne({
            $or: [
              { sourceId: provider.id, providerPlayerId: p.providerPlayerId },
              { playerId: p.playerId },
            ],
          }).lean();

          if (!existing) {
            await Player.create({
              playerId: p.playerId,
              providerPlayerId: p.providerPlayerId,
              sourceId: provider.id,
              fullName: p.fullName,
              displayName: p.displayName,
              country: p.country || 'Unknown',
              role: p.role || 'UNKNOWN',
              rawRole: p.rawRole || null,
              battingStyle: p.battingStyle || null,
              bowlingStyle: p.bowlingStyle || null,
              imageUrl: p.imageUrl || null,
              teams: [membership],
              supportedFormats: [format],
              sourceName: provider.name,
              sourceUrl: 'https://cricketdata.org',
              lastSyncedAt: new Date(),
            });
            stats.inserted += 1;
          } else {
            const memberships = [...(existing.teams || [])];
            const idx = memberships.findIndex(
              (m) => m.teamId === teamId && m.season === String(season) && m.format === format
            );
            const hasFormat = (existing.supportedFormats || []).includes(format);

            if (idx >= 0 && existing.role === p.role && existing.fullName === p.fullName && hasFormat) {
              stats.duplicatesPrevented += 1;
            } else {
              if (idx >= 0) {
                memberships[idx] = { ...memberships[idx], ...membership };
              } else {
                memberships.push(membership);
              }
              const nextFormats = Array.from(new Set([...(existing.supportedFormats || []), format]));
              await Player.updateOne(
                { _id: existing._id },
                {
                  $set: {
                    fullName: p.fullName,
                    displayName: p.displayName,
                    country: p.country && p.country !== 'Unknown' ? p.country : existing.country,
                    role: p.role !== 'UNKNOWN' ? p.role : existing.role,
                    rawRole: p.rawRole || existing.rawRole,
                    battingStyle: p.battingStyle || existing.battingStyle,
                    bowlingStyle: p.bowlingStyle || existing.bowlingStyle,
                    imageUrl: p.imageUrl || existing.imageUrl,
                    teams: memberships,
                    supportedFormats: nextFormats,
                    lastSyncedAt: new Date(),
                  },
                }
              );
              stats.updated += 1;
            }
          }
        }

        await Team.updateOne(
          { teamId },
          {
            $set: {
              squadStatus: sq.players.length > 0 ? 'SYNCED' : 'UNAVAILABLE',
              lastSquadSyncAt: new Date(),
            },
          }
        );
      }

      this.clearCache();
      const finishedAt = new Date();
      await SyncLog.updateOne(
        { _id: logDoc._id },
        { $set: { status: 'SUCCESS', finishedAt, durationMs: finishedAt - startedAt, stats } }
      );
      return { status: 'SUCCESS', stats };
    } catch (err) {
      const finishedAt = new Date();
      const safeErr = redactError(err.message);
      stats.errors += 1;
      await SyncLog.updateOne(
        { _id: logDoc._id },
        { $set: { status: 'FAILED', finishedAt, durationMs: finishedAt - startedAt, stats, errorSummary: safeErr } }
      );
      return { status: 'FAILED', error: safeErr, stats };
    } finally {
      await this.lockManager.release(lockKey, lock.token, lock.backend);
    }
  }

  async syncPlayerProfiles({ playerIds = [], search = '', maxPlayers = 20, triggeredBy = 'admin' } = {}) {
    const provider = this.getProvider();
    const lockKey = 'krikbuzz:lock:players:profiles';
    const lock = await this.lockManager.acquire(lockKey, 180000);
    if (!lock.acquired) {
      return { status: 'SKIPPED', reason: 'Player profile sync already in progress' };
    }

    const startedAt = new Date();
    const stats = { fetched: 0, validated: 0, inserted: 0, updated: 0, skipped: 0, duplicatesPrevented: 0, errors: 0 };

    const logDoc = await SyncLog.create({
      jobType: 'PLAYER_SYNC',
      sourceId: provider?.id || 'cricketdata-api',
      status: 'RUNNING',
      startedAt,
      instanceId: this.instanceId,
      lockBackend: lock.backend,
      triggeredBy,
    });

    try {
      if (!provider || !provider.isConfigured()) {
        const finishedAt = new Date();
        const reason = 'CRICKET_API_KEY not configured; player profile sync requires CricketData.org API access.';
        await SyncLog.updateOne(
          { _id: logDoc._id },
          { $set: { status: 'SKIPPED', finishedAt, durationMs: finishedAt - startedAt, errorSummary: reason } }
        );
        return { status: 'SKIPPED', reason, stats };
      }

      let targets = Array.isArray(playerIds) ? playerIds.filter(Boolean).slice(0, maxPlayers) : [];

      if (targets.length === 0 && search) {
        const found = await provider.fetchPlayers({ search });
        targets = found.slice(0, maxPlayers).map((p) => p.providerPlayerId);
      }
      if (targets.length === 0) {
        const unsynced = await Player.find({ providerPlayerId: { $ne: null }, profileSynced: { $ne: true } })
          .limit(maxPlayers)
          .select({ providerPlayerId: 1 })
          .lean();
        targets = unsynced.map((u) => u.providerPlayerId);
      }

      for (const pid of targets) {
        stats.fetched += 1;
        const info = await provider.fetchPlayerInfo(pid);
        if (!info) {
          stats.skipped += 1;
          continue;
        }
        stats.validated += 1;
        const existing = await Player.findOne({ sourceId: provider.id, providerPlayerId: pid }).lean();
        if (!existing) {
          await Player.create({ ...info, lastSyncedAt: new Date() });
          stats.inserted += 1;
        } else {
          const nextFormats = Array.from(
            new Set([...(existing.supportedFormats || []), ...(info.supportedFormats || [])])
          );
          await Player.updateOne(
            { _id: existing._id },
            {
              $set: {
                fullName: info.fullName || existing.fullName,
                displayName: info.displayName || existing.displayName,
                country: info.country !== 'Unknown' ? info.country : existing.country,
                dateOfBirth: info.dateOfBirth || existing.dateOfBirth,
                role: info.role !== 'UNKNOWN' ? info.role : existing.role,
                rawRole: info.rawRole || existing.rawRole,
                battingStyle: info.battingStyle || existing.battingStyle,
                bowlingStyle: info.bowlingStyle || existing.bowlingStyle,
                imageUrl: info.imageUrl || existing.imageUrl,
                supportedFormats: nextFormats,
                careerStats: info.careerStats || existing.careerStats,
                profileSynced: true,
                lastSyncedAt: new Date(),
              },
            }
          );
          stats.updated += 1;
        }
      }

      this.clearCache();
      const finishedAt = new Date();
      await SyncLog.updateOne(
        { _id: logDoc._id },
        { $set: { status: 'SUCCESS', finishedAt, durationMs: finishedAt - startedAt, stats } }
      );
      return { status: 'SUCCESS', stats };
    } catch (err) {
      const finishedAt = new Date();
      const safeErr = redactError(err.message);
      stats.errors += 1;
      await SyncLog.updateOne(
        { _id: logDoc._id },
        { $set: { status: 'FAILED', finishedAt, durationMs: finishedAt - startedAt, stats, errorSummary: safeErr } }
      );
      return { status: 'FAILED', error: safeErr, stats };
    } finally {
      await this.lockManager.release(lockKey, lock.token, lock.backend);
    }
  }

  async syncIpl2027Catalog({ triggeredBy = 'admin' } = {}) {
    const lockKey = 'krikbuzz:lock:ipl2027:sync';
    const lock = await this.lockManager.acquire(lockKey, 180000);
    if (!lock.acquired) {
      return { status: 'SKIPPED', reason: 'IPL 2027 catalog sync already in progress' };
    }

    const startedAt = new Date();
    const verifiedDate = new Date(IPL_2027_VERIFIED_AT);
    const stats = { fetched: 0, validated: 0, inserted: 0, updated: 0, skipped: 0, duplicatesPrevented: 0, errors: 0 };

    const logDoc = await SyncLog.create({
      jobType: 'IPL_2027_SYNC',
      sourceId: 'ipl2027-official-post-auction',
      status: 'RUNNING',
      startedAt,
      instanceId: this.instanceId,
      lockBackend: lock.backend,
      triggeredBy,
    });

    try {
      for (const franchise of IPL_2027_FRANCHISES) {
        const { players, ...meta } = franchise;
        await Team.updateOne(
          { teamId: meta.teamId },
          {
            $set: {
              ...meta,
              teamType: 'FRANCHISE',
              gender: 'MEN',
              league: 'IPL',
              memberStatus: 'FRANCHISE',
              supportedFormats: ['IPL', 'T20'],
              logoUrl: null,
              isPlaceholder: false,
              squadStatus: 'SYNCED',
              verifiedAt: verifiedDate,
              lastSquadSyncAt: new Date(),
              lastSyncedAt: new Date(),
              source: 'ipl2027-official-post-auction',
            },
          },
          { upsert: true }
        );

        for (const p of players) {
          stats.fetched += 1;
          if (!p.playerId || !p.fullName) {
            stats.skipped += 1;
            continue;
          }
          stats.validated += 1;

          const membership = {
            teamId: meta.teamId,
            teamName: meta.name,
            league: 'IPL',
            format: 'IPL',
            season: '2027',
            squadStatus: 'CURRENT',
            acquisitionType: p.acquisitionType || 'UNKNOWN',
            priceCr: p.priceCr ?? null,
            isOverseas: Boolean(p.isOverseas),
            isWicketkeeper: Boolean(p.isWicketkeeper),
            isCaptain: Boolean(p.isCaptain),
            tradedFrom: p.tradedFrom || null,
            roleInTeam: p.isCaptain ? `${p.role} (C)` : p.role,
            seriesId: 'ipl-2027',
            sourceName: IPL_2027_SOURCE_NAME,
            sourceUrl: meta.sourceUrl || 'https://www.iplt20.com',
            verifiedAt: verifiedDate,
          };

          const existing = await Player.findOne({
            $or: [
              { playerId: p.playerId },
              { fullName: p.fullName, country: p.country },
            ],
          }).lean();

          if (!existing) {
            await Player.create({
              playerId: p.playerId,
              providerPlayerId: null,
              sourceId: 'official-ipl-2027',
              fullName: p.fullName,
              displayName: p.displayName,
              country: p.country,
              dateOfBirth: null,
              role: p.role,
              rawRole: p.role,
              battingStyle: null,
              bowlingStyle: null,
              imageUrl: null,
              teams: [membership],
              supportedFormats: ['IPL', 'T20'],
              careerStats: null,
              profileSynced: false,
              sourceName: IPL_2027_SOURCE_NAME,
              sourceUrl: meta.sourceUrl || 'https://www.iplt20.com',
              lastSyncedAt: new Date(),
            });
            stats.inserted += 1;
          } else {
            // Preserve ALL historical & non-IPL 2027 team memberships; only upsert IPL 2027 entry.
            const memberships = [...(existing.teams || [])];
            const idx = memberships.findIndex(
              (m) => m.league === 'IPL' && m.format === 'IPL' && m.season === '2027'
            );
            const currentEntry = idx >= 0 ? memberships[idx] : null;
            const unchanged =
              currentEntry &&
              currentEntry.teamId === membership.teamId &&
              currentEntry.acquisitionType === membership.acquisitionType &&
              currentEntry.priceCr === membership.priceCr &&
              currentEntry.isCaptain === membership.isCaptain &&
              currentEntry.isOverseas === membership.isOverseas &&
              currentEntry.squadStatus === 'CURRENT' &&
              existing.role === p.role;

            if (unchanged) {
              stats.duplicatesPrevented += 1;
            } else {
              if (idx >= 0) memberships[idx] = { ...memberships[idx], ...membership };
              else memberships.push(membership);

              const nextFormats = Array.from(new Set([...(existing.supportedFormats || []), 'IPL', 'T20']));
              await Player.updateOne(
                { _id: existing._id },
                {
                  $set: {
                    role: existing.role && existing.role !== 'UNKNOWN' ? existing.role : p.role,
                    country: existing.country && existing.country !== 'Unknown' ? existing.country : p.country,
                    teams: memberships,
                    supportedFormats: nextFormats,
                    lastSyncedAt: new Date(),
                  },
                }
              );
              stats.updated += 1;
            }
          }
        }
      }

      this.clearCache();
      const finishedAt = new Date();
      await SyncLog.updateOne(
        { _id: logDoc._id },
        { $set: { status: 'SUCCESS', finishedAt, durationMs: finishedAt - startedAt, stats } }
      );
      return {
        status: 'SUCCESS',
        season: '2027',
        teamsSynced: IPL_2027_FRANCHISES.length,
        lockBackend: lock.backend,
        stats,
      };
    } catch (err) {
      const finishedAt = new Date();
      const safeErr = redactError(err.message);
      stats.errors += 1;
      await SyncLog.updateOne(
        { _id: logDoc._id },
        { $set: { status: 'FAILED', finishedAt, durationMs: finishedAt - startedAt, stats, errorSummary: safeErr } }
      );
      return { status: 'FAILED', error: safeErr, stats };
    } finally {
      await this.lockManager.release(lockKey, lock.token, lock.backend);
    }
  }

  async getSyncStatus() {
    const provider = this.getProvider();
    const [recentLogs, teamCount, playerCount, syncedSquadsCount] = await Promise.all([
      SyncLog.find({ jobType: { $in: ['TEAM_SYNC', 'SQUAD_SYNC', 'PLAYER_SYNC', 'IPL_2027_SYNC'] } })
        .sort({ startedAt: -1 })
        .limit(20)
        .lean(),
      Team.countDocuments({ isPlaceholder: { $ne: true } }),
      Player.countDocuments(),
      Team.countDocuments({ squadStatus: 'SYNCED' }),
    ]);

    return {
      lockBackend: getRedisClient() ? 'redis' : 'in-memory',
      provider: provider ? provider.getCoverageInfo() : null,
      counts: {
        teams: teamCount,
        players: playerCount,
        syncedSquadTeams: syncedSquadsCount,
      },
      recentLogs,
    };
  }
}

module.exports = new TeamPlayerSyncService();
module.exports.TeamPlayerSyncService = TeamPlayerSyncService;
