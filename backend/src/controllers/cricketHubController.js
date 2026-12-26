const Fixture = require('../models/Fixture');
const Competition = require('../models/Competition');
const Team = require('../models/Team');
const Player = require('../models/Player');
const { AppError } = require('../middleware/errorHandler');
const teamPlayerSyncService = require('../services/teamPlayerSyncService');
const { toIstDateString } = require('../services/fixtureUtils');
const {
  IPL_2027_META,
  IPL_2027_SOURCE_NAME,
  IPL_2027_VERIFIED_AT,
  IPL_2027_FRANCHISES,
  getIpl2027TeamList,
} = require('../services/providers/ipl2027Catalog');
const {
  FULL_MEMBER_TEAMS,
  ASSOCIATE_T20I_TEAMS,
} = require('../services/providers/officialTeamsCatalog');
const {
  VERIFIED_COMPETITIONS,
  buildVerifiedFixtures,
} = require('../services/providers/official2027Provider');
const { calculateIplPointsTable } = require('../services/iplPointsTableService');

const VALID_CATEGORIES = ['ipl', 't20', 'test'];

const LIVE_STATUSES = ['LIVE', 'INNINGS_BREAK', 'STUMPS', 'DELAYED', 'INTERRUPTED'];
const UPCOMING_STATUSES = ['UPCOMING', 'POSTPONED', 'DELAYED'];
const COMPLETED_STATUSES = ['COMPLETED', 'ABANDONED', 'CANCELLED'];

function escapeRegex(s) {
  return String(s || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function classifyCompetitionType(f) {
  if (f.competitionType) return f.competitionType;
  if (
    f.competitionCategory === 'FRANCHISE' &&
    (/^ipl\b/i.test(String(f.competitionId || '')) || /\bipl\b|indian premier league/i.test(String(f.competitionName || '')))
  ) {
    return 'IPL';
  }
  return f.competitionCategory || 'INTERNATIONAL';
}

function buildCategoryFixtureFilter(category) {
  if (category === 'ipl') {
    return {
      isDemo: { $ne: true },
      $or: [
        { competitionType: 'IPL' },
        {
          competitionCategory: 'FRANCHISE',
          competitionId: /^ipl\b/i,
        },
        {
          competitionCategory: 'FRANCHISE',
          competitionName: /\b(ipl|indian premier league)\b/i,
        },
      ],
    };
  }
  if (category === 't20') {
    return {
      isDemo: { $ne: true },
      competitionCategory: 'INTERNATIONAL',
      format: 'T20',
      competitionType: { $ne: 'IPL' },
    };
  }
  return {
    isDemo: { $ne: true },
    competitionCategory: 'INTERNATIONAL',
    format: 'TEST',
    competitionType: { $ne: 'IPL' },
  };
}

function matchesCategoryFixture(f, category) {
  if (!f || f.isDemo) return false;
  const compType = classifyCompetitionType(f);
  if (category === 'ipl') return compType === 'IPL';
  if (category === 't20') return f.competitionCategory === 'INTERNATIONAL' && f.format === 'T20' && compType !== 'IPL';
  return f.competitionCategory === 'INTERNATIONAL' && f.format === 'TEST' && compType !== 'IPL';
}

function buildCategoryTeamFilter(category) {
  if (category === 'ipl') {
    return { isPlaceholder: { $ne: true }, league: 'IPL', teamType: 'FRANCHISE' };
  }
  if (category === 'test') {
    return {
      isPlaceholder: { $ne: true },
      teamType: 'INTERNATIONAL',
      memberStatus: 'FULL_MEMBER',
      supportedFormats: 'TEST',
    };
  }
  return {
    isPlaceholder: { $ne: true },
    teamType: 'INTERNATIONAL',
    gender: 'MEN',
    supportedFormats: { $in: ['T20I', 'T20'] },
  };
}

function buildCategoryPlayerFilter(category, season) {
  if (category === 'ipl') {
    const elem = { league: 'IPL' };
    if (season) elem.season = String(season).trim();
    return { teams: { $elemMatch: elem } };
  }
  if (category === 'test') {
    const elem = { format: 'TEST', league: { $ne: 'IPL' } };
    if (season) elem.season = String(season).trim();
    return { teams: { $elemMatch: elem } };
  }
  const elem = { format: { $in: ['T20I', 'T20'] }, league: { $ne: 'IPL' } };
  if (season) elem.season = String(season).trim();
  return { teams: { $elemMatch: elem } };
}

function buildCatalogFixturesForCategory(category) {
  const all = buildVerifiedFixtures().map((f) => {
    const startDate = new Date(f.startTimeUtc);
    const istDate = toIstDateString(startDate, 'Asia/Kolkata');
    const competitionType = classifyCompetitionType(f);
    return {
      ...f,
      fixtureId: f.fixtureId || `${f.competitionId}-${istDate.replace(/-/g, '')}-${(f.matchNumber || f.stage || 'm').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      istDate,
      competitionType,
      status: f.status || 'UPCOMING',
      testContext: f.testContext || null,
      currentScore: f.currentScore || null,
      result: f.result || null,
      syncedToDb: false,
      dataSource: 'verified-catalog',
    };
  });
  return all.filter((f) => matchesCategoryFixture(f, category));
}

function buildCatalogTeamsForCategory(category) {
  if (category === 'ipl') {
    return getIpl2027TeamList().map((t) => ({
      ...t,
      squadCount: t.stats?.total || t.totalSquadSize || 0,
      availablePlayers: t.stats?.total || t.totalSquadSize || 0,
      syncedToDb: false,
      dataSource: 'verified-catalog',
    }));
  }
  if (category === 'test') {
    return FULL_MEMBER_TEAMS.map((t) => ({
      ...t,
      squadCount: 0,
      availablePlayers: 0,
      syncedToDb: false,
      dataSource: 'verified-catalog',
    }));
  }
  return [...FULL_MEMBER_TEAMS, ...ASSOCIATE_T20I_TEAMS].map((t) => ({
    ...t,
    squadCount: 0,
    availablePlayers: 0,
    syncedToDb: false,
    dataSource: 'verified-catalog',
  }));
}

function buildCatalogPlayersForIpl() {
  const verifiedDate = new Date(IPL_2027_VERIFIED_AT);
  const docs = [];
  for (const franchise of IPL_2027_FRANCHISES) {
    for (const p of franchise.players) {
      docs.push({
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
        teams: [
          {
            teamId: franchise.teamId,
            teamName: franchise.name,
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
            sourceUrl: franchise.sourceUrl || 'https://www.iplt20.com',
            verifiedAt: verifiedDate,
          },
        ],
        supportedFormats: ['IPL', 'T20'],
        careerStats: null,
        profileSynced: false,
        sourceName: IPL_2027_SOURCE_NAME,
        sourceUrl: franchise.sourceUrl || 'https://www.iplt20.com',
        lastSyncedAt: verifiedDate,
        syncedToDb: false,
        dataSource: 'verified-catalog',
      });
    }
  }
  return docs;
}

function getScheduleMeta(category, fixtureCount) {
  if (category === 'ipl') {
    const comp = VERIFIED_COMPETITIONS.find((c) => c.competitionId === 'ipl-2027');
    return {
      scheduleStatus: fixtureCount > 0 ? 'ANNOUNCED' : comp?.scheduleStatus || 'PENDING',
      message: fixtureCount > 0 ? null : 'Not yet announced.',
      officialUrl: comp?.officialUrl || 'https://www.iplt20.com',
      edition: IPL_2027_META.edition,
    };
  }
  if (category === 't20') {
    return {
      scheduleStatus: fixtureCount > 0 ? 'ANNOUNCED' : 'PENDING',
      message: fixtureCount > 0 ? null : 'Not yet announced.',
      officialUrl: 'https://www.icc-cricket.com',
      edition: 'International T20I (Men & Women)',
    };
  }
  return {
    scheduleStatus: fixtureCount > 0 ? 'ANNOUNCED' : 'PENDING',
    message: fixtureCount > 0 ? null : 'Not yet announced.',
    officialUrl: 'https://www.icc-cricket.com',
    edition: 'ICC Test Cricket & WTC 2025–27',
  };
}

function filterStatusMatches(list, statusQuery) {
  if (!statusQuery) return list;
  const s = String(statusQuery).toLowerCase();
  if (s === 'live') return list.filter((f) => LIVE_STATUSES.includes(f.status));
  if (s === 'upcoming') return list.filter((f) => UPCOMING_STATUSES.includes(f.status));
  if (s === 'completed') return list.filter((f) => COMPLETED_STATUSES.includes(f.status));
  const upper = statusQuery.toUpperCase();
  return list.filter((f) => f.status === upper);
}

async function getCricketHubSummary(_req, res, next) {
  try {
    const [fixturesInDb, teamsInDb, playersInDb] = await Promise.all([
      Fixture.countDocuments({ isDemo: { $ne: true } }),
      Team.countDocuments({ isPlaceholder: { $ne: true } }),
      Player.countDocuments(),
    ]);

    const summary = {};
    for (const category of VALID_CATEGORIES) {
      let matchCount;
      let teamCount;
      let playerCount;
      let matchSource;
      let teamSource;

      if (fixturesInDb > 0) {
        matchCount = await Fixture.countDocuments(buildCategoryFixtureFilter(category));
        matchSource = 'database';
      } else {
        matchCount = buildCatalogFixturesForCategory(category).length;
        matchSource = 'verified-catalog';
      }

      const catTeamFilter = buildCategoryTeamFilter(category);
      const dbCatTeamCount = await Team.countDocuments(catTeamFilter);
      if (dbCatTeamCount > 0) {
        teamCount = dbCatTeamCount;
        teamSource = 'database';
      } else {
        teamCount = buildCatalogTeamsForCategory(category).length;
        teamSource = 'verified-catalog';
      }

      if (playersInDb > 0) {
        playerCount = await Player.countDocuments(
          buildCategoryPlayerFilter(category, category === 'ipl' ? '2027' : '')
        );
      } else {
        playerCount = category === 'ipl' ? IPL_2027_META.totalPlayers : 0;
      }

      summary[category] = {
        matches: matchCount,
        teams: teamCount,
        players: playerCount,
        matchSource,
        teamSource,
        schedule: getScheduleMeta(category, matchCount),
      };
    }

    return res.status(200).json({
      categories: summary,
      dbStatus: { fixturesInDb, teamsInDb, playersInDb },
      providerConfigured: Boolean(teamPlayerSyncService.getProvider()?.isConfigured()),
    });
  } catch (err) {
    return next(err);
  }
}

async function getCricketCategory(req, res, next) {
  try {
    const category = String(req.params.category || '').trim().toLowerCase();
    if (!VALID_CATEGORIES.includes(category)) {
      throw new AppError(400, `Invalid cricket category "${category}". Use ipl, t20, or test.`);
    }

    const section = String(req.query.section || 'all').toLowerCase();
    const defaultSeason = category === 'ipl' ? '2027' : '';
    const season = req.query.season !== undefined ? String(req.query.season).trim() : defaultSeason;
    const statusFilter = req.query.status ? String(req.query.status).trim() : '';
    const teamFilter = req.query.team ? String(req.query.team).trim() : '';
    const dateFilter = req.query.date ? String(req.query.date).trim() : '';
    const search = req.query.search ? String(req.query.search).trim() : '';
    const acquisitionType = req.query.acquisitionType ? String(req.query.acquisitionType).toUpperCase() : '';
    const role = req.query.role ? String(req.query.role).toUpperCase() : '';
    const overseas = req.query.overseas;

    const [fixturesInDb, teamsInDb, playersInDb] = await Promise.all([
      Fixture.countDocuments({ isDemo: { $ne: true } }),
      Team.countDocuments({ isPlaceholder: { $ne: true } }),
      Player.countDocuments(),
    ]);

    // 1. MATCHES (strictly classified by category — zero overlap!)
    let allCategoryMatches = [];
    let matchSource = 'database';
    if (fixturesInDb > 0) {
      const dbMatches = await Fixture.find(buildCategoryFixtureFilter(category))
        .sort({ startTimeUtc: 1, matchNumber: 1 })
        .select({ auditLog: 0 })
        .lean();
      allCategoryMatches = dbMatches.map((m) => ({
        ...m,
        competitionType: classifyCompetitionType(m),
        syncedToDb: true,
        dataSource: 'database',
      }));
    } else {
      matchSource = 'verified-catalog';
      allCategoryMatches = buildCatalogFixturesForCategory(category);
    }

    const matchCounts = {
      total: allCategoryMatches.length,
      live: allCategoryMatches.filter((f) => LIVE_STATUSES.includes(f.status)).length,
      upcoming: allCategoryMatches.filter((f) => UPCOMING_STATUSES.includes(f.status)).length,
      completed: allCategoryMatches.filter((f) => COMPLETED_STATUSES.includes(f.status)).length,
    };

    let matches = allCategoryMatches;
    if (season) matches = matches.filter((m) => String(m.season || '') === season || (category === 'test' && String(m.season || '').includes(season)));
    if (statusFilter) matches = filterStatusMatches(matches, statusFilter);
    if (dateFilter && /^\d{4}-\d{2}-\d{2}$/.test(dateFilter)) {
      matches = matches.filter((m) => m.istDate === dateFilter);
    }
    if (teamFilter) {
      const tf = teamFilter.toLowerCase();
      matches = matches.filter(
        (m) =>
          m.teamA?.teamId?.toLowerCase() === tf ||
          m.teamB?.teamId?.toLowerCase() === tf ||
          String(m.teamA?.name || '').toLowerCase().includes(tf) ||
          String(m.teamB?.name || '').toLowerCase().includes(tf) ||
          String(m.teamA?.shortName || '').toLowerCase() === tf ||
          String(m.teamB?.shortName || '').toLowerCase() === tf
      );
    }
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      matches = matches.filter(
        (m) =>
          rx.test(String(m.competitionName || '')) ||
          rx.test(String(m.venue || '')) ||
          rx.test(String(m.city || '')) ||
          rx.test(String(m.teamA?.name || '')) ||
          rx.test(String(m.teamB?.name || ''))
      );
    }

    // 2. TEAMS (strictly isolated: IPL franchises vs International T20 vs Test Full Members)
    const catTeamFilter = buildCategoryTeamFilter(category);
    const dbCatTeamCount = await Team.countDocuments(catTeamFilter);
    let teamSource = 'database';
    let allCategoryTeams = [];

    if (dbCatTeamCount > 0) {
      const dbTeams = await Team.find(catTeamFilter).sort({ memberStatus: 1, name: 1 }).lean();
      const playerMatch =
        category === 'ipl'
          ? { 'teams.league': 'IPL', ...(season ? { 'teams.season': season } : {}) }
          : category === 'test'
            ? { 'teams.format': 'TEST', 'teams.league': { $ne: 'IPL' } }
            : { 'teams.format': { $in: ['T20I', 'T20'] }, 'teams.league': { $ne: 'IPL' } };

      const squadCounts = await Player.aggregate([
        { $unwind: '$teams' },
        { $match: playerMatch },
        { $group: { _id: '$teams.teamId', count: { $addToSet: '$playerId' } } },
        { $project: { count: { $size: '$count' } } },
      ]);
      const countMap = new Map(squadCounts.map((c) => [c._id, c.count]));
      allCategoryTeams = dbTeams.map((t) => ({
        ...t,
        squadCount: countMap.get(t.teamId) || 0,
        availablePlayers: countMap.get(t.teamId) || 0,
        syncedToDb: true,
        dataSource: 'database',
      }));
    } else {
      teamSource = 'verified-catalog';
      allCategoryTeams = buildCatalogTeamsForCategory(category);
    }

    let teams = allCategoryTeams;
    if (teamFilter) {
      const tf = teamFilter.toLowerCase();
      teams = teams.filter(
        (t) =>
          t.teamId.toLowerCase() === tf ||
          t.shortName.toLowerCase() === tf ||
          t.name.toLowerCase().includes(tf)
      );
    }
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      teams = teams.filter(
        (t) =>
          rx.test(String(t.name || '')) ||
          rx.test(String(t.shortName || '')) ||
          rx.test(String(t.country || ''))
      );
    }

    // 3. PLAYERS (strictly separated: IPL franchise memberships vs International memberships)
    let playerSource = 'database';
    let allCategoryPlayers = [];
    if (playersInDb > 0) {
      allCategoryPlayers = await Player.find(buildCategoryPlayerFilter(category, season))
        .sort({ fullName: 1 })
        .lean();
      allCategoryPlayers = allCategoryPlayers.map((p) => ({
        ...p,
        syncedToDb: true,
        dataSource: 'database',
      }));
    } else if (category === 'ipl' && (!season || season === '2027')) {
      playerSource = 'verified-catalog';
      allCategoryPlayers = buildCatalogPlayersForIpl();
    } else {
      playerSource = 'verified-catalog';
      allCategoryPlayers = [];
    }

    let players = allCategoryPlayers;
    if (teamFilter) {
      const tf = teamFilter.toLowerCase();
      players = players.filter((p) =>
        (p.teams || []).some(
          (m) =>
            (category === 'ipl' ? m.league === 'IPL' : m.league !== 'IPL') &&
            (m.teamId.toLowerCase() === tf || String(m.teamName || '').toLowerCase().includes(tf))
        )
      );
    }
    if (role) players = players.filter((p) => p.role === role);
    if (acquisitionType && category === 'ipl') {
      players = players.filter((p) =>
        (p.teams || []).some((m) => m.league === 'IPL' && m.acquisitionType === acquisitionType)
      );
    }
    if (overseas === 'true' && category === 'ipl') {
      players = players.filter((p) =>
        (p.teams || []).some((m) => m.league === 'IPL' && m.isOverseas === true)
      );
    } else if (overseas === 'false' && category === 'ipl') {
      players = players.filter((p) =>
        (p.teams || []).some((m) => m.league === 'IPL' && m.isOverseas === false)
      );
    }
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      players = players.filter(
        (p) =>
          rx.test(String(p.fullName || '')) ||
          rx.test(String(p.country || '')) ||
          (p.teams || []).some((m) => rx.test(String(m.teamName || '')))
      );
    }

    // Collect available seasons
    const seasonSet = new Set(category === 'ipl' ? ['2027'] : []);
    for (const m of allCategoryMatches) if (m.season) seasonSet.add(String(m.season));
    for (const p of allCategoryPlayers) {
      for (const mem of p.teams || []) {
        if (category === 'ipl' && mem.league === 'IPL' && mem.season) seasonSet.add(String(mem.season));
        else if (category !== 'ipl' && mem.league !== 'IPL' && mem.season) seasonSet.add(String(mem.season));
      }
    }

    const schedule = getScheduleMeta(category, allCategoryMatches.length);
    const providerConfigured = Boolean(teamPlayerSyncService.getProvider()?.isConfigured());

    return res.status(200).json({
      category,
      section,
      season: season || null,
      availableSeasons: Array.from(seasonSet).sort().reverse(),
      schedule,
      dataSources: {
        matches: matchSource,
        teams: teamSource,
        players: playerSource,
      },
      dbStatus: {
        fixturesInDb,
        teamsInDb: dbCatTeamCount,
        totalTeamsInDb: teamsInDb,
        playersInDb,
        synced: dbCatTeamCount > 0 && (category !== 'ipl' || playersInDb > 0),
      },
      providerConfigured,
      counts: {
        matches: matchCounts.total,
        liveMatches: matchCounts.live,
        upcomingMatches: matchCounts.upcoming,
        completedMatches: matchCounts.completed,
        teams: allCategoryTeams.length,
        players: allCategoryPlayers.length,
      },
      // Team selector options scoped strictly to this category
      teamOptions: allCategoryTeams.map((t) => ({
        teamId: t.teamId,
        name: t.name,
        shortName: t.shortName,
        primaryColor: t.primaryColor || null,
        logoUrl: t.logoUrl || null,
      })),
      matches: section === 'all' || section === 'matches' ? matches : [],
      teams: section === 'all' || section === 'teams' ? teams : [],
      players: section === 'all' || section === 'players' ? players.slice(0, 120) : [],
      totalPlayersFiltered: players.length,
      playersUnavailableReason:
        allCategoryPlayers.length === 0 && category !== 'ipl'
          ? providerConfigured
            ? `No ${category.toUpperCase()} squads synced yet. An admin can run Sync ${category === 'test' ? 'Test' : 'T20I'} Squads with the official series ID.`
            : 'Squad data not yet announced or CRICKET_API_KEY is not configured. No fabricated players are shown.'
          : null,
    });
  } catch (err) {
    return next(err);
  }
}

async function getIplPointsTable(req, res, next) {
  try {
    const season = String(req.query.season || '2027').trim();
    const [dbTeams, dbFixtures] = await Promise.all([
      Team.find({ isPlaceholder: { $ne: true }, league: 'IPL', teamType: 'FRANCHISE' })
        .sort({ name: 1 })
        .lean(),
      Fixture.find({
        ...buildCategoryFixtureFilter('ipl'),
        season,
        status: { $in: ['COMPLETED', 'ABANDONED'] },
      })
        .select({ auditLog: 0 })
        .lean(),
    ]);

    const teamSource = dbTeams.length > 0 ? 'database' : 'verified-catalog';
    const teams =
      dbTeams.length > 0
        ? dbTeams
        : getIpl2027TeamList().map((t) => ({
            teamId: t.teamId,
            name: t.name,
            shortName: t.shortName,
            primaryColor: t.primaryColor,
            logoUrl: null,
          }));

    const table = calculateIplPointsTable({ teams, fixtures: dbFixtures, season });

    return res.status(200).json({
      ...table,
      dataSource: dbFixtures.length > 0 ? 'database' : teamSource,
      teamsCount: teams.length,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  VALID_CATEGORIES,
  classifyCompetitionType,
  buildCategoryFixtureFilter,
  getCricketHubSummary,
  getCricketCategory,
  getIplPointsTable,
};
