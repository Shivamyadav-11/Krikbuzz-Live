const env = require('../../config/env');
const BaseFixtureProvider = require('./baseProvider');
const { normalizeStatus, normalizeFormat, buildSlug } = require('../fixtureUtils');

function normalizePlayerRole(rawRole) {
  if (!rawRole || typeof rawRole !== 'string') return 'UNKNOWN';
  const r = rawRole.trim().toLowerCase();
  if (/wk|wicket\s*keeper|keeper/.test(r)) return 'WICKETKEEPER';
  if (/all[\s-]*round/.test(r)) return 'ALL_ROUNDER';
  if (/bowl|pacer|spinner|fast|seam/.test(r)) return 'BOWLER';
  if (/bat/.test(r)) return 'BATTER';
  return 'UNKNOWN';
}

function mapStatsToCareerStats(statsArray) {
  if (!Array.isArray(statsArray) || statsArray.length === 0) return null;
  const result = {};
  for (const row of statsArray) {
    if (!row || !row.matchtype || !row.fn || !row.stat) continue;
    const fmt = String(row.matchtype).trim().toLowerCase();
    const fn = String(row.fn).trim().toLowerCase();
    const statKey = String(row.stat).trim().toLowerCase();
    const value = row.value !== undefined && row.value !== null ? String(row.value).trim() : null;
    if (value === null || value === '') continue;
    if (!result[fmt]) result[fmt] = {};
    if (!result[fmt][fn]) result[fmt][fn] = {};
    result[fmt][fn][statKey] = value;
  }
  return Object.keys(result).length > 0 ? result : null;
}

/**
 * CricketData.org (CricAPI) REST Provider.
 * Activated strictly server-side when CRICKET_API_KEY is configured.
 * Supports fixtures, live scores, countries/teams, squads, player search, and player profiles/stats.
 * Enforces daily hit limit (free tier is 100 hits/day), retries transient 429/5xx, and never exposes API keys.
 */
class CricketDataProvider extends BaseFixtureProvider {
  constructor(options = {}) {
    super({
      id: 'cricketdata-api',
      name: 'CricketData.org (CricAPI)',
      type: 'REST_API',
      baseUrl: options.baseUrl || env.cricketApiBaseUrl,
      termsUrl: 'https://cricketdata.org',
      rateLimitPerDay: options.dailyLimit || env.cricketApiDailyLimit,
    });
    this.apiKey = options.apiKey !== undefined ? options.apiKey : env.cricketApiKey;
    this.fetchImpl = options.fetchImpl || global.fetch;
    this.timeoutMs = options.timeoutMs || 8000;
    this.maxRetries = options.maxRetries ?? 1;
    this.hitDate = new Date().toISOString().slice(0, 10);
    this.hitsToday = 0;
  }

  isConfigured() {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  consumeDailyQuota() {
    const today = new Date().toISOString().slice(0, 10);
    if (this.hitDate !== today) {
      this.hitDate = today;
      this.hitsToday = 0;
    }
    if (this.hitsToday >= this.rateLimitPerDay) {
      throw new Error(`CricketData daily rate limit reached (${this.rateLimitPerDay}/day)`);
    }
    this.hitsToday += 1;
  }

  async request(endpoint, params = {}) {
    if (!this.isConfigured()) return null;

    const url = new URL(`${this.baseUrl}/${endpoint}`);
    url.searchParams.set('apikey', this.apiKey);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }

    let lastErr;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      this.consumeDailyQuota();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const res = await this.fetchImpl(url.toString(), { signal: controller.signal });
        if (!res.ok) {
          const transient = res.status === 429 || res.status >= 500;
          lastErr = new Error(`CricketData HTTP ${res.status}`);
          if (transient && attempt < this.maxRetries) {
            await new Promise((r) => setTimeout(r, 250 * Math.pow(2, attempt)));
            continue;
          }
          throw lastErr;
        }
        const json = await res.json();
        if (json?.status === 'failure') {
          throw new Error(`CricketData API error: ${json.reason || 'unknown'}`);
        }
        return json;
      } catch (err) {
        lastErr = err;
        const isTransient = err?.name === 'AbortError' || /HTTP (429|5\d\d)/.test(err?.message || '');
        if (!isTransient || attempt >= this.maxRetries) throw err;
        await new Promise((r) => setTimeout(r, 250 * Math.pow(2, attempt)));
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr;
  }

  mapApiMatch(m) {
    if (!m || !m.id || !m.dateTimeGMT) return null;
    const teamInfo = Array.isArray(m.teamInfo) ? m.teamInfo : [];
    const tAName = m.teams?.[0] || teamInfo[0]?.name || 'TBD';
    const tBName = m.teams?.[1] || teamInfo[1]?.name || 'TBD';
    const infoA = teamInfo.find((t) => t.name === tAName) || teamInfo[0] || {};
    const infoB = teamInfo.find((t) => t.name === tBName) || teamInfo[1] || {};

    const status = normalizeStatus(
      m.matchEnded ? 'COMPLETED' : m.matchStarted ? m.status || 'LIVE' : m.status || 'UPCOMING'
    );

    const hasScore = Array.isArray(m.score) && m.score.length > 0;
    const currentScore =
      m.matchStarted && hasScore
        ? {
            innings: m.score.length,
            summary: m.score.map((s) => `${s.inning}: ${s.r}/${s.w} (${s.o})`).join(' | '),
            scores: m.score.map((s) => ({
              inning: s.inning,
              runs: Number(s.r || 0),
              wickets: Number(s.w || 0),
              overs: Number(s.o || 0),
            })),
            lastUpdatedAt: new Date(),
          }
        : null;

    const result =
      m.matchEnded && m.status
        ? {
            description: m.status,
            winnerName: null,
            completedAt: new Date(),
          }
        : null;

    const venueParts = String(m.venue || 'Venue TBC').split(',').map((s) => s.trim());
    const city = venueParts.length >= 2 ? venueParts[venueParts.length - 1] : '';
    const isWomen = /\bwomen|wpl|wbbl\b/i.test(`${m.name || ''} ${tAName} ${tBName}`);
    const isFranchise = /\bipl|wpl|bbl|wbbl|psl|cpl|sa20|ilt20|hundred|bpl\b/i.test(m.name || '');

    return {
      providerFixtureId: String(m.id),
      sourceId: this.id,
      competitionId: buildSlug(m.series_id || m.name || 'cricketdata-series'),
      competitionName: m.name || 'Cricket Series',
      competitionCategory: isFranchise ? 'FRANCHISE' : 'INTERNATIONAL',
      season: new Date(m.dateTimeGMT).getUTCFullYear().toString(),
      stage: '',
      matchNumber: '',
      teamA: {
        teamId: buildSlug(tAName),
        name: tAName,
        shortName: (infoA.shortname || tAName.slice(0, 3)).toUpperCase().slice(0, 8),
        logoUrl: infoA.img || null,
        isPlaceholder: /^tbd|tba$/i.test(tAName),
      },
      teamB: {
        teamId: buildSlug(tBName),
        name: tBName,
        shortName: (infoB.shortname || tBName.slice(0, 3)).toUpperCase().slice(0, 8),
        logoUrl: infoB.img || null,
        isPlaceholder: /^tbd|tba$/i.test(tBName),
      },
      format: normalizeFormat(m.matchType),
      gender: isWomen ? 'WOMEN' : 'MEN',
      venue: m.venue || 'Venue TBC',
      city,
      country: city || 'International',
      startTimeUtc: new Date(m.dateTimeGMT.endsWith('Z') ? m.dateTimeGMT : `${m.dateTimeGMT}Z`),
      startTimeConfirmed: true,
      status,
      statusNote: m.status || null,
      liveVerified: Boolean(m.matchStarted || m.matchEnded),
      currentScore,
      result,
      sourceName: this.name,
      sourceUrl: 'https://cricketdata.org',
    };
  }

  async fetchFixtures() {
    if (!this.isConfigured()) return [];
    const data = await this.request('matches', { offset: 0 });
    const list = Array.isArray(data?.data) ? data.data : [];
    return list.map((m) => this.mapApiMatch(m)).filter(Boolean);
  }

  async fetchLiveMatches() {
    if (!this.isConfigured()) return [];
    const data = await this.request('currentMatches', { offset: 0 });
    const list = Array.isArray(data?.data) ? data.data : [];
    return list.map((m) => this.mapApiMatch(m)).filter(Boolean);
  }

  /**
   * Dynamically fetch all recognised countries/international teams from CricketData.org `/v1/countries`.
   */
  async fetchCountries({ offset = 0 } = {}) {
    if (!this.isConfigured()) return [];
    const data = await this.request('countries', { offset });
    const list = Array.isArray(data?.data) ? data.data : [];
    return list
      .filter((c) => c && c.name)
      .map((c) => ({
        providerTeamId: c.id ? String(c.id) : null,
        teamId: `${buildSlug(c.name)}-men`,
        name: c.name.trim(),
        shortName: String(c.genericFlag ? c.name.slice(0, 3) : c.id || c.name.slice(0, 3))
          .toUpperCase()
          .slice(0, 8),
        teamType: 'INTERNATIONAL',
        gender: 'MEN',
        league: 'T20I',
        memberStatus: 'ASSOCIATE',
        supportedFormats: ['T20I'],
        country: c.name.trim(),
        logoUrl: c.genericFlag || null,
        source: this.id,
        sourceUrl: 'https://cricketdata.org',
      }));
  }

  async fetchPlayers({ search = '', offset = 0 } = {}) {
    if (!this.isConfigured()) return [];
    const data = await this.request('players', { search, offset });
    const list = Array.isArray(data?.data) ? data.data : [];
    return list
      .filter((p) => p && p.id && p.name)
      .map((p) => ({
        providerPlayerId: String(p.id),
        playerId: `cd:${String(p.id)}`,
        sourceId: this.id,
        fullName: p.name.trim(),
        displayName: p.name.trim(),
        country: p.country || 'Unknown',
        sourceName: this.name,
        sourceUrl: 'https://cricketdata.org',
      }));
  }

  async fetchPlayerInfo(providerPlayerId) {
    if (!this.isConfigured() || !providerPlayerId) return null;
    const data = await this.request('players_info', { id: providerPlayerId });
    const p = data?.data;
    if (!p || !p.id || !p.name) return null;

    const careerStats = mapStatsToCareerStats(p.stats);
    const dob = p.dateOfBirth ? new Date(p.dateOfBirth) : null;
    const supportedFormats = [];
    if (careerStats) {
      if (careerStats.test) supportedFormats.push('TEST');
      if (careerStats.odi) supportedFormats.push('ODI');
      if (careerStats.t20i) supportedFormats.push('T20I');
      if (careerStats.ipl) supportedFormats.push('IPL');
    }

    return {
      providerPlayerId: String(p.id),
      playerId: `cd:${String(p.id)}`,
      sourceId: this.id,
      fullName: p.name.trim(),
      displayName: p.name.trim(),
      country: p.country || 'Unknown',
      dateOfBirth: dob && !Number.isNaN(dob.getTime()) ? dob : null,
      role: normalizePlayerRole(p.role),
      rawRole: p.role || null,
      battingStyle: p.battingStyle || null,
      bowlingStyle: p.bowlingStyle || null,
      imageUrl: p.playerImg && !/icon512|placeholder/i.test(p.playerImg) ? p.playerImg : null,
      supportedFormats,
      careerStats,
      profileSynced: true,
      sourceName: this.name,
      sourceUrl: 'https://cricketdata.org',
    };
  }

  async fetchSeriesSquad(seriesId) {
    if (!this.isConfigured() || !seriesId) return [];
    const data = await this.request('series_squad', { id: seriesId });
    const teams = Array.isArray(data?.data) ? data.data : [];
    return teams
      .filter((t) => t && t.teamName && Array.isArray(t.players))
      .map((t) => ({
        teamName: t.teamName.trim(),
        shortName: (t.shortname || t.teamName.slice(0, 3)).toUpperCase().slice(0, 8),
        img: t.img || null,
        players: t.players
          .filter((p) => p && p.id && p.name)
          .map((p) => ({
            providerPlayerId: String(p.id),
            playerId: `cd:${String(p.id)}`,
            fullName: p.name.trim(),
            displayName: p.name.trim(),
            country: p.country || 'Unknown',
            role: normalizePlayerRole(p.role),
            rawRole: p.role || null,
            battingStyle: p.battingStyle || null,
            bowlingStyle: p.bowlingStyle || null,
            imageUrl: p.playerImg && !/icon512|placeholder/i.test(p.playerImg) ? p.playerImg : null,
          })),
      }));
  }

  async fetchMatchSquad(matchId) {
    if (!this.isConfigured() || !matchId) return [];
    const data = await this.request('match_squad', { id: matchId });
    const teams = Array.isArray(data?.data) ? data.data : [];
    return teams
      .filter((t) => t && t.teamName && Array.isArray(t.players))
      .map((t) => ({
        teamName: t.teamName.trim(),
        shortName: (t.shortname || t.teamName.slice(0, 3)).toUpperCase().slice(0, 8),
        img: t.img || null,
        players: t.players
          .filter((p) => p && p.id && p.name)
          .map((p) => ({
            providerPlayerId: String(p.id),
            playerId: `cd:${String(p.id)}`,
            fullName: p.name.trim(),
            displayName: p.name.trim(),
            country: p.country || 'Unknown',
            role: normalizePlayerRole(p.role),
            rawRole: p.role || null,
            battingStyle: p.battingStyle || null,
            bowlingStyle: p.bowlingStyle || null,
            imageUrl: p.playerImg && !/icon512|placeholder/i.test(p.playerImg) ? p.playerImg : null,
          })),
      }));
  }

  getCoverageInfo() {
    return {
      ...super.getCoverageInfo(),
      hitsToday: this.hitsToday,
      remainingHitsToday: Math.max(0, this.rateLimitPerDay - this.hitsToday),
      supportedEndpoints: [
        '/v1/matches',
        '/v1/currentMatches',
        '/v1/countries',
        '/v1/players',
        '/v1/players_info',
        '/v1/series_squad',
        '/v1/match_squad',
      ],
      coverageNotes: this.isConfigured()
        ? 'Live scores, fixtures, countries/teams, squads, player profiles & career stats via CricketData.org REST API (server-side key only).'
        : 'Not configured (set CRICKET_API_KEY in backend/.env to enable real-time squads, player profiles, stats, and live scores).',
    };
  }
}

module.exports = CricketDataProvider;
module.exports.normalizePlayerRole = normalizePlayerRole;
module.exports.mapStatsToCareerStats = mapStatsToCareerStats;
