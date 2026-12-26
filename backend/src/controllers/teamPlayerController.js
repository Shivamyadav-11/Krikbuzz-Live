const Team = require('../models/Team');
const Player = require('../models/Player');
const { AppError } = require('../middleware/errorHandler');
const teamPlayerSyncService = require('../services/teamPlayerSyncService');
const { IPL_2027_META, getIpl2027TeamList } = require('../services/providers/ipl2027Catalog');

function escapeRegex(s) {
  return String(s || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function getIpl2027Meta(_req, res, next) {
  try {
    return res.status(200).json({
      meta: IPL_2027_META,
      franchises: getIpl2027TeamList(),
    });
  } catch (err) {
    return next(err);
  }
}

async function listTeams(req, res, next) {
  try {
    const tab = String(req.query.tab || req.query.section || 'all').toLowerCase();
    const filter = { isPlaceholder: { $ne: true } };

    if (tab === 'ipl') {
      filter.league = 'IPL';
    } else if (tab === 'test') {
      filter.teamType = 'INTERNATIONAL';
      filter.memberStatus = 'FULL_MEMBER';
      filter.supportedFormats = 'TEST';
    } else if (tab === 't20i') {
      filter.teamType = 'INTERNATIONAL';
      filter.gender = 'MEN';
      filter.supportedFormats = { $in: ['T20I', 'T20'] };
    }

    if (req.query.memberStatus) {
      filter.memberStatus = String(req.query.memberStatus).toUpperCase();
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

    const [teams, total, squadCounts] = await Promise.all([
      Team.find(filter)
        .sort({ memberStatus: 1, name: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Team.countDocuments(filter),
      Player.aggregate([
        { $unwind: '$teams' },
        { $group: { _id: '$teams.teamId', count: { $addToSet: '$playerId' } } },
        { $project: { count: { $size: '$count' } } },
      ]),
    ]);

    const countMap = new Map(squadCounts.map((c) => [c._id, c.count]));
    const provider = teamPlayerSyncService.getProvider();

    return res.status(200).json({
      teams: teams.map((t) => ({
        ...t,
        squadCount: countMap.get(t.teamId) || 0,
      })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      providerConfigured: Boolean(provider?.isConfigured()),
    });
  } catch (err) {
    return next(err);
  }
}

async function getTeamDetail(req, res, next) {
  try {
    const teamId = String(req.params.teamId || '').trim().toLowerCase();
    const team = await Team.findOne({ teamId }).lean();
    if (!team) {
      throw new AppError(404, `Team "${teamId}" not found`);
    }

    const playerQuery = { 'teams.teamId': teamId };
    if (req.query.format) playerQuery['teams.format'] = String(req.query.format).toUpperCase();
    if (req.query.season) playerQuery['teams.season'] = String(req.query.season).trim();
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
        (req.query.season && relevantMemberships.find((m) => m.season === String(req.query.season).trim())) ||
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

    const provider = teamPlayerSyncService.getProvider();
    return res.status(200).json({
      team,
      totalPlayers: players.length,
      breakdown,
      availableSeasons: Array.from(availableSeasons).sort().reverse(),
      squad: grouped,
      providerConfigured: Boolean(provider?.isConfigured()),
      squadUnavailableReason:
        players.length === 0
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

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));

    const [players, total] = await Promise.all([
      Player.find(filter)
        .sort({ fullName: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Player.countDocuments(filter),
    ]);

    const provider = teamPlayerSyncService.getProvider();
    return res.status(200).json({
      players,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      providerConfigured: Boolean(provider?.isConfigured()),
    });
  } catch (err) {
    return next(err);
  }
}

async function getPlayerDetail(req, res, next) {
  try {
    const playerId = String(req.params.playerId || '').trim();
    const player = await Player.findOne({ playerId }).lean();
    if (!player) {
      throw new AppError(404, `Player "${playerId}" not found`);
    }
    return res.status(200).json({ player });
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
};
