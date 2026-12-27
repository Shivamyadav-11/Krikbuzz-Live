const Team = require('../models/Team');
const Player = require('../models/Player');
const { AppError } = require('../middleware/errorHandler');
const teamPlayerSyncService = require('../services/teamPlayerSyncService');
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
  getMensT20iPlayersCatalog,
  getMensT20iSquadByTeamId,
  getMensT20iPlayerById,
} = require('../services/providers/mensT20iCatalog');

function escapeRegex(s) {
  return String(s || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildCatalogTeamsForTab(tab) {
  const ipl = getIpl2027TeamList().map((t) => ({
    ...t,
    squadCount: t.stats?.total || t.totalSquadSize || 0,
    syncedToDb: false,
    dataSource: 'verified-catalog',
  }));
  const fullMembers = FULL_MEMBER_TEAMS.map((t) => {
    const cnt = tab === 't20i' ? getMensT20iSquadByTeamId(t.teamId).length : 0;
    return {
      ...t,
      squadCount: cnt,
      squadStatus: cnt > 0 ? 'CURRENT' : t.squadStatus,
      syncedToDb: false,
      dataSource: 'verified-catalog',
    };
  });
  const associates = ASSOCIATE_T20I_TEAMS.map((t) => {
    const cnt = getMensT20iSquadByTeamId(t.teamId).length;
    return {
      ...t,
      squadCount: cnt,
      squadStatus: cnt > 0 ? 'CURRENT' : t.squadStatus,
      syncedToDb: false,
      dataSource: 'verified-catalog',
    };
  });

  if (tab === 'ipl') return ipl;
  if (tab === 'test') return fullMembers;
  if (tab === 't20i') return [...fullMembers, ...associates];
  return [...ipl, ...fullMembers, ...associates];
}

function filterTeamsInMemory(list, query) {
  let result = list;
  if (query.memberStatus) {
    const ms = String(query.memberStatus).toUpperCase();
    result = result.filter((t) => String(t.memberStatus || '').toUpperCase() === ms);
  }
  if (query.season) {
    const s = String(query.season).trim();
    result = result.filter((t) => !t.season || String(t.season) === s);
  }
  if (query.country) {
    const rx = new RegExp(escapeRegex(query.country), 'i');
    result = result.filter((t) => rx.test(String(t.country || '')));
  }
  if (query.search) {
    const rx = new RegExp(escapeRegex(query.search), 'i');
    result = result.filter(
      (t) =>
        rx.test(String(t.name || '')) ||
        rx.test(String(t.shortName || '')) ||
        rx.test(String(t.country || '')) ||
        (Array.isArray(t.aliases) && t.aliases.some((a) => rx.test(String(a))))
    );
  }
  return result.sort((a, b) =>
    String(a.memberStatus || '').localeCompare(String(b.memberStatus || '')) ||
    String(a.name || '').localeCompare(String(b.name || ''))
  );
}

function buildCatalogPlayerDoc(franchise, p) {
  const verifiedDate = new Date(IPL_2027_VERIFIED_AT);
  return {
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
  };
}

function buildAllCatalogPlayers() {
  const docs = [];
  for (const franchise of IPL_2027_FRANCHISES) {
    for (const p of franchise.players) {
      docs.push(buildCatalogPlayerDoc(franchise, p));
    }
  }
  return docs;
}

function groupPlayersForTeam(players, teamId, seasonFilter) {
  const grouped = {
    batters: [],
    wicketkeepers: [],
    allRounders: [],
    bowlers: [],
    unknown: [],
  };
  const breakdown = {
    retained: 0,
    traded: 0,
    auction: 0,
    overseas: 0,
    domestic: 0,
  };
  const availableSeasons = new Set();

  for (const p of players) {
    const relevantMemberships = (p.teams || []).filter((m) => m.teamId === teamId);
    for (const m of relevantMemberships) availableSeasons.add(m.season);
    const selectedMembership =
      (seasonFilter && relevantMemberships.find((m) => m.season === seasonFilter)) ||
      relevantMemberships[relevantMemberships.length - 1] ||
      null;

    if (selectedMembership) {
      if (selectedMembership.acquisitionType === 'RETAINED') breakdown.retained += 1;
      else if (selectedMembership.acquisitionType === 'TRADED') breakdown.traded += 1;
      else if (selectedMembership.acquisitionType === 'AUCTION') breakdown.auction += 1;
      if (selectedMembership.isOverseas) breakdown.overseas += 1;
      else breakdown.domestic += 1;
    }

    const entry = {
      ...p,
      teamMembership: selectedMembership,
    };
    if (p.role === 'BATTER') grouped.batters.push(entry);
    else if (p.role === 'WICKETKEEPER') grouped.wicketkeepers.push(entry);
    else if (p.role === 'ALL_ROUNDER') grouped.allRounders.push(entry);
    else if (p.role === 'BOWLER') grouped.bowlers.push(entry);
    else grouped.unknown.push(entry);
  }

  return { grouped, breakdown, availableSeasons: Array.from(availableSeasons).sort().reverse() };
}

async function getIpl2027Meta(_req, res, next) {
  try {
    const [teamsInDb, iplTeamsInDb, ipl2027PlayersInDb] = await Promise.all([
      Team.countDocuments({ isPlaceholder: { $ne: true } }),
      Team.countDocuments({ isPlaceholder: { $ne: true }, league: 'IPL' }),
      Player.countDocuments({ 'teams.league': 'IPL', 'teams.season': '2027' }),
    ]);

    return res.status(200).json({
      meta: IPL_2027_META,
      franchises: getIpl2027TeamList(),
      dbStatus: {
        teamsInDb,
        iplTeamsInDb,
        ipl2027PlayersInDb,
        synced: iplTeamsInDb >= 10 && ipl2027PlayersInDb > 0,
      },
      dataSource: iplTeamsInDb > 0 ? 'database' : 'verified-catalog',
    });
  } catch (err) {
    return next(err);
  }
}

async function listTeams(req, res, next) {
  try {
    const tab = String(req.query.tab || req.query.section || 'all').toLowerCase();
    const baseTabFilter = { isPlaceholder: { $ne: true } };

    if (tab === 'ipl') {
      baseTabFilter.league = 'IPL';
    } else if (tab === 'test') {
      baseTabFilter.teamType = 'INTERNATIONAL';
      baseTabFilter.gender = 'MEN';
      baseTabFilter.memberStatus = 'FULL_MEMBER';
      baseTabFilter.supportedFormats = 'TEST';
    } else if (tab === 't20i') {
      baseTabFilter.teamType = 'INTERNATIONAL';
      baseTabFilter.gender = 'MEN';
      baseTabFilter.supportedFormats = { $in: ['T20I', 'T20'] };
    }

    const filter = { ...baseTabFilter };
    if (req.query.memberStatus) {
      filter.memberStatus = String(req.query.memberStatus).toUpperCase();
    }
    if (req.query.season) {
      const season = String(req.query.season).trim();
      filter.$and = [{ $or: [{ season }, { season: null }] }];
    }
    if (req.query.country) {
      filter.country = { $regex: escapeRegex(req.query.country), $options: 'i' };
    }
    if (req.query.search) {
      const rx = { $regex: escapeRegex(req.query.search), $options: 'i' };
      filter.$or = [{ name: rx }, { shortName: rx }, { country: rx }, { aliases: rx }];
    }

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));

    const [teamsInDb, tabTeamsInDb] = await Promise.all([
      Team.countDocuments({ isPlaceholder: { $ne: true } }),
      Team.countDocuments(baseTabFilter),
    ]);

    const provider = teamPlayerSyncService.getProvider();

    // Read-only fallback to verified in-app registry when DB has zero records for this tab.
    // Never writes to MongoDB; strictly separates unsynced DB from filtered-empty DB results.
    if (tabTeamsInDb === 0) {
      const catalogList = filterTeamsInMemory(buildCatalogTeamsForTab(tab), req.query);
      const total = catalogList.length;
      const sliced = catalogList.slice((page - 1) * limit, page * limit);
      return res.status(200).json({
        teams: sliced,
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        providerConfigured: Boolean(provider?.isConfigured()),
        dataSource: 'verified-catalog',
        dbCounts: { teamsInDb, tabTeamsInDb: 0 },
      });
    }

    const squadPipeline = [{ $unwind: '$teams' }];
    if (req.query.season) {
      squadPipeline.push({ $match: { 'teams.season': String(req.query.season).trim() } });
    }
    squadPipeline.push(
      { $group: { _id: '$teams.teamId', count: { $addToSet: '$playerId' } } },
      { $project: { count: { $size: '$count' } } }
    );

    const [teams, total, squadCounts] = await Promise.all([
      Team.find(filter)
        .sort({ memberStatus: 1, name: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Team.countDocuments(filter),
      Player.aggregate(squadPipeline),
    ]);

    const countMap = new Map(squadCounts.map((c) => [c._id, c.count]));

    return res.status(200).json({
      teams: teams.map((t) => {
        const dbCnt = countMap.get(t.teamId) || 0;
        const fallbackCnt = tab === 't20i' && dbCnt === 0 ? getMensT20iSquadByTeamId(t.teamId).length : 0;
        const effectiveCnt = dbCnt > 0 ? dbCnt : fallbackCnt;
        return {
          ...t,
          squadCount: effectiveCnt,
          squadStatus: effectiveCnt > 0 ? 'CURRENT' : t.squadStatus,
          syncedToDb: true,
          dataSource: dbCnt > 0 ? 'database' : fallbackCnt > 0 ? 'verified-catalog' : 'database',
        };
      }),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      providerConfigured: Boolean(provider?.isConfigured()),
      dataSource: 'database',
      dbCounts: { teamsInDb, tabTeamsInDb },
    });
  } catch (err) {
    return next(err);
  }
}

async function getTeamDetail(req, res, next) {
  try {
    const teamId = String(req.params.teamId || '').trim().toLowerCase();
    const provider = teamPlayerSyncService.getProvider();
    const seasonFilter = req.query.season ? String(req.query.season).trim() : '';
    const team = await Team.findOne({ teamId }).lean();

    if (!team) {
      // Read-only verified catalog fallback when team is not yet synced into MongoDB
      const franchise = IPL_2027_FRANCHISES.find((f) => f.teamId === teamId);
      if (franchise) {
        let catalogPlayers = franchise.players.map((p) => buildCatalogPlayerDoc(franchise, p));
        if (req.query.format) {
          const f = String(req.query.format).toUpperCase();
          catalogPlayers = catalogPlayers.filter((p) => p.teams.some((m) => m.format === f));
        }
        if (seasonFilter) {
          catalogPlayers = catalogPlayers.filter((p) => p.teams.some((m) => m.season === seasonFilter));
        }
        if (req.query.squadStatus) {
          const st = String(req.query.squadStatus).toUpperCase();
          catalogPlayers = catalogPlayers.filter((p) => p.teams.some((m) => m.squadStatus === st));
        }
        if (req.query.acquisitionType) {
          const acq = String(req.query.acquisitionType).toUpperCase();
          catalogPlayers = catalogPlayers.filter((p) => p.teams.some((m) => m.acquisitionType === acq));
        }
        if (req.query.overseas === 'true' || req.query.isOverseas === 'true') {
          catalogPlayers = catalogPlayers.filter((p) => p.teams.some((m) => m.isOverseas === true));
        } else if (req.query.overseas === 'false' || req.query.isOverseas === 'false') {
          catalogPlayers = catalogPlayers.filter((p) => p.teams.some((m) => m.isOverseas === false));
        }
        catalogPlayers.sort((a, b) => a.role.localeCompare(b.role) || a.fullName.localeCompare(b.fullName));

        const { players: _unused, ...franchiseMeta } = franchise;
        const { grouped, breakdown, availableSeasons } = groupPlayersForTeam(
          catalogPlayers,
          teamId,
          seasonFilter
        );

        return res.status(200).json({
          team: {
            ...franchiseMeta,
            teamType: 'FRANCHISE',
            gender: 'MEN',
            league: 'IPL',
            memberStatus: 'FRANCHISE',
            supportedFormats: ['IPL', 'T20'],
            logoUrl: null,
            squadStatus: 'SYNCED',
            verifiedAt: new Date(IPL_2027_VERIFIED_AT),
            source: 'ipl2027-official-post-auction',
            syncedToDb: false,
            dataSource: 'verified-catalog',
          },
          totalPlayers: catalogPlayers.length,
          breakdown,
          availableSeasons,
          squad: grouped,
          providerConfigured: Boolean(provider?.isConfigured()),
          dataSource: 'verified-catalog',
          squadUnavailableReason: null,
        });
      }

      const intlTeam = [...FULL_MEMBER_TEAMS, ...ASSOCIATE_T20I_TEAMS].find((t) => t.teamId === teamId);
      if (intlTeam) {
        const t20iPlayers = getMensT20iSquadByTeamId(teamId);
        if (t20iPlayers.length > 0) {
          const { grouped, breakdown, availableSeasons } = groupPlayersForTeam(
            t20iPlayers,
            teamId,
            seasonFilter
          );
          return res.status(200).json({
            team: { ...intlTeam, squadStatus: 'CURRENT', syncedToDb: false, dataSource: 'verified-catalog' },
            totalPlayers: t20iPlayers.length,
            breakdown,
            availableSeasons,
            squad: grouped,
            providerConfigured: Boolean(provider?.isConfigured()),
            dataSource: 'verified-catalog',
            squadUnavailableReason: null,
          });
        }
        return res.status(200).json({
          team: { ...intlTeam, syncedToDb: false, dataSource: 'verified-catalog' },
          totalPlayers: 0,
          breakdown: { retained: 0, traded: 0, auction: 0, overseas: 0, domestic: 0 },
          availableSeasons: [],
          squad: { batters: [], wicketkeepers: [], allRounders: [], bowlers: [], unknown: [] },
          providerConfigured: Boolean(provider?.isConfigured()),
          dataSource: 'verified-catalog',
          squadUnavailableReason: provider?.isConfigured()
            ? 'No squad has been synced for this team yet. An admin can run Sync Squads with the official series/match ID.'
            : 'Squad data unavailable: CRICKET_API_KEY (CricketData.org) is not configured on the backend. No fabricated players are shown.',
        });
      }

      throw new AppError(404, `Team "${teamId}" not found`);
    }

    const playerQuery = { 'teams.teamId': teamId };
    if (req.query.format) playerQuery['teams.format'] = String(req.query.format).toUpperCase();
    if (seasonFilter) playerQuery['teams.season'] = seasonFilter;
    if (req.query.squadStatus) playerQuery['teams.squadStatus'] = String(req.query.squadStatus).toUpperCase();
    if (req.query.acquisitionType) {
      playerQuery['teams.acquisitionType'] = String(req.query.acquisitionType).toUpperCase();
    }
    if (req.query.overseas === 'true' || req.query.isOverseas === 'true') {
      playerQuery['teams.isOverseas'] = true;
    } else if (req.query.overseas === 'false' || req.query.isOverseas === 'false') {
      playerQuery['teams.isOverseas'] = false;
    }

    const players = await Player.find(playerQuery).sort({ role: 1, fullName: 1 }).lean();
    const effectivePlayers =
      players.length > 0
        ? players
        : team.teamType === 'INTERNATIONAL' && team.gender === 'MEN'
          ? getMensT20iSquadByTeamId(teamId)
          : [];
    const { grouped, breakdown, availableSeasons } = groupPlayersForTeam(
      effectivePlayers,
      teamId,
      seasonFilter
    );

    return res.status(200).json({
      team: { ...team, syncedToDb: true, dataSource: players.length > 0 ? 'database' : effectivePlayers.length > 0 ? 'verified-catalog' : 'database' },
      totalPlayers: effectivePlayers.length,
      breakdown,
      availableSeasons,
      squad: grouped,
      providerConfigured: Boolean(provider?.isConfigured()),
      dataSource: players.length > 0 ? 'database' : effectivePlayers.length > 0 ? 'verified-catalog' : 'database',
      squadUnavailableReason:
        effectivePlayers.length === 0
          ? team.league === 'IPL'
            ? 'Squad not synced yet. An admin can click "Sync IPL 2027 Squads" in the Admin Dashboard to load the verified post-auction 2027 squad.'
            : provider?.isConfigured()
              ? 'No squad has been synced for this team yet. An admin can run Sync Squads with the official series/match ID.'
              : 'Squad data unavailable: CRICKET_API_KEY (CricketData.org) is not configured on the backend. No fabricated players are shown.'
          : null,
    });
  } catch (err) {
    return next(err);
  }
}

async function listPlayers(req, res, next) {
  try {
    const provider = teamPlayerSyncService.getProvider();
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));

    const totalPlayersInDb = await Player.countDocuments();
    if (totalPlayersInDb === 0) {
      let catalog = [...buildAllCatalogPlayers(), ...getMensT20iPlayersCatalog()];
      if (req.query.search) {
        const rx = new RegExp(escapeRegex(req.query.search), 'i');
        catalog = catalog.filter(
          (p) =>
            rx.test(p.fullName) ||
            rx.test(p.displayName) ||
            rx.test(p.country) ||
            p.teams.some((m) => rx.test(m.teamName))
        );
      }
      if (req.query.role) {
        const r = String(req.query.role).toUpperCase();
        catalog = catalog.filter((p) => p.role === r);
      }
      if (req.query.country) {
        const rx = new RegExp(escapeRegex(req.query.country), 'i');
        catalog = catalog.filter((p) => rx.test(p.country));
      }
      if (req.query.format) {
        const f = String(req.query.format).toUpperCase();
        catalog = catalog.filter((p) => p.supportedFormats.includes(f));
      }
      if (req.query.teamId) {
        const tid = String(req.query.teamId).trim().toLowerCase();
        catalog = catalog.filter((p) => p.teams.some((m) => m.teamId === tid));
      }
      if (req.query.season) {
        const s = String(req.query.season).trim();
        catalog = catalog.filter((p) => p.teams.some((m) => m.season === s));
      }
      if (req.query.squadStatus) {
        const st = String(req.query.squadStatus).toUpperCase();
        catalog = catalog.filter((p) => p.teams.some((m) => m.squadStatus === st));
      }
      if (req.query.acquisitionType) {
        const acq = String(req.query.acquisitionType).toUpperCase();
        catalog = catalog.filter((p) => p.teams.some((m) => m.acquisitionType === acq));
      }
      if (req.query.overseas === 'true' || req.query.isOverseas === 'true') {
        catalog = catalog.filter((p) => p.teams.some((m) => m.isOverseas === true));
      } else if (req.query.overseas === 'false' || req.query.isOverseas === 'false') {
        catalog = catalog.filter((p) => p.teams.some((m) => m.isOverseas === false));
      }

      catalog.sort((a, b) => a.fullName.localeCompare(b.fullName));
      const total = catalog.length;
      const sliced = catalog.slice((page - 1) * limit, page * limit);
      return res.status(200).json({
        players: sliced,
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        providerConfigured: Boolean(provider?.isConfigured()),
        dataSource: 'verified-catalog',
      });
    }

    const filter = {};
    if (req.query.search) {
      const rx = { $regex: escapeRegex(req.query.search), $options: 'i' };
      filter.$or = [{ fullName: rx }, { displayName: rx }, { country: rx }, { 'teams.teamName': rx }];
    }
    if (req.query.role) filter.role = String(req.query.role).toUpperCase();
    if (req.query.country) filter.country = { $regex: escapeRegex(req.query.country), $options: 'i' };
    if (req.query.format) filter.supportedFormats = String(req.query.format).toUpperCase();
    if (req.query.teamId) filter['teams.teamId'] = String(req.query.teamId).trim().toLowerCase();
    if (req.query.season) filter['teams.season'] = String(req.query.season).trim();
    if (req.query.squadStatus) filter['teams.squadStatus'] = String(req.query.squadStatus).toUpperCase();
    if (req.query.acquisitionType) {
      filter['teams.acquisitionType'] = String(req.query.acquisitionType).toUpperCase();
    }
    if (req.query.overseas === 'true' || req.query.isOverseas === 'true') {
      filter['teams.isOverseas'] = true;
    } else if (req.query.overseas === 'false' || req.query.isOverseas === 'false') {
      filter['teams.isOverseas'] = false;
    }

    const [players, total] = await Promise.all([
      Player.find(filter)
        .sort({ fullName: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Player.countDocuments(filter),
    ]);

    return res.status(200).json({
      players,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      providerConfigured: Boolean(provider?.isConfigured()),
      dataSource: 'database',
    });
  } catch (err) {
    return next(err);
  }
}

async function getPlayerDetail(req, res, next) {
  try {
    const playerId = String(req.params.playerId || '').trim();
    const player = await Player.findOne({ playerId }).lean();
    if (player) {
      return res.status(200).json({ player: { ...player, syncedToDb: true, dataSource: 'database' } });
    }

    // Read-only verified catalog fallback when player is not yet synced into MongoDB
    if (playerId.startsWith('t20i:')) {
      const foundT20i = getMensT20iPlayerById(playerId);
      if (foundT20i) {
        return res.status(200).json({ player: foundT20i });
      }
    }
    if (playerId.startsWith('ipl2027:')) {
      for (const franchise of IPL_2027_FRANCHISES) {
        const found = franchise.players.find((p) => p.playerId === playerId);
        if (found) {
          return res.status(200).json({ player: buildCatalogPlayerDoc(franchise, found) });
        }
      }
    }

    throw new AppError(404, `Player "${playerId}" not found`);
  } catch (err) {
    return next(err);
  }
}

// --- ADMIN SYNC ENDPOINTS ---

async function adminGetTeamPlayerSyncStatus(_req, res, next) {
  try {
    const status = await teamPlayerSyncService.getSyncStatus();
    return res.status(200).json(status);
  } catch (err) {
    return next(err);
  }
}

async function adminSyncTeams(req, res, next) {
  try {
    const result = await teamPlayerSyncService.syncTeams({
      triggeredBy: req.user?.email || 'admin',
    });
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

async function adminSyncSquads(req, res, next) {
  try {
    const result = await teamPlayerSyncService.syncSquads({
      seriesId: req.body?.seriesId,
      matchId: req.body?.matchId,
      league: req.body?.league || 'IPL',
      format: req.body?.format || 'IPL',
      season: req.body?.season || '2027',
      triggeredBy: req.user?.email || 'admin',
    });
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

async function adminSyncPlayers(req, res, next) {
  try {
    const result = await teamPlayerSyncService.syncPlayerProfiles({
      playerIds: req.body?.playerIds,
      search: req.body?.search,
      maxPlayers: Math.min(50, Math.max(1, Number(req.body?.maxPlayers) || 20)),
      triggeredBy: req.user?.email || 'admin',
    });
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

async function adminSyncIpl2027(req, res, next) {
  try {
    const result = await teamPlayerSyncService.syncIpl2027Catalog({
      triggeredBy: req.user?.email || 'admin',
    });
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

async function adminSyncIplTeams(req, res, next) {
  try {
    const result = await teamPlayerSyncService.syncTeams({
      scope: 'ipl',
      triggeredBy: req.user?.email || 'admin',
    });
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

async function adminSyncInternationalTeams(req, res, next) {
  try {
    const result = await teamPlayerSyncService.syncTeams({
      scope: 'international',
      triggeredBy: req.user?.email || 'admin',
    });
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

async function adminSyncT20iSquads(req, res, next) {
  try {
    const result = await teamPlayerSyncService.syncSquads({
      seriesId: req.body?.seriesId,
      matchId: req.body?.matchId,
      league: 'T20I',
      format: 'T20I',
      season: req.body?.season || '2027',
      triggeredBy: req.user?.email || 'admin',
    });
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

async function adminSyncTestSquads(req, res, next) {
  try {
    const result = await teamPlayerSyncService.syncSquads({
      seriesId: req.body?.seriesId,
      matchId: req.body?.matchId,
      league: 'TEST',
      format: 'TEST',
      season: req.body?.season || '2025-27',
      triggeredBy: req.user?.email || 'admin',
    });
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getIpl2027Meta,
  listTeams,
  getTeamDetail,
  listPlayers,
  getPlayerDetail,
  adminGetTeamPlayerSyncStatus,
  adminSyncTeams,
  adminSyncSquads,
  adminSyncPlayers,
  adminSyncIpl2027,
  adminSyncIplTeams,
  adminSyncInternationalTeams,
  adminSyncT20iSquads,
  adminSyncTestSquads,
};
