const env = require('../../config/env');
const BaseFixtureProvider = require('./baseProvider');
const { normalizeStatus, normalizeFormat, buildSlug } = require('../fixtureUtils');

/**
 * CricketData.org (CricAPI) REST Provider.
 * Activated strictly server-side when CRICKET_API_KEY is configured.
 * Enforces daily hit limit (free tier is 100 hits/day) and never logs or exposes the API key.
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
    this.consumeDailyQuota();

    const url = new URL(`${this.baseUrl}/${endpoint}`);
    url.searchParams.set('apikey', this.apiKey);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(url.toString(), { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`CricketData HTTP ${res.status}`);
      }
      const json = await res.json();
      if (json?.status === 'failure') {
        throw new Error(`CricketData API error: ${json.reason || 'unknown'}`);
      }
      return json;
    } finally {
      clearTimeout(timer);
    }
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

  getCoverageInfo() {
    return {
      ...super.getCoverageInfo(),
      hitsToday: this.hitsToday,
      coverageNotes: this.isConfigured()
        ? 'Live scores & rolling upcoming fixtures via CricketData.org REST API (server-side key only).'
        : 'Not configured (set CRICKET_API_KEY in backend/.env to enable real-time live match scores).',
    };
  }
}

module.exports = CricketDataProvider;
