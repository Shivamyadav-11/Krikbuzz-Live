const Team = require('../models/Team');
const Player = require('../models/Player');
const Match = require('../models/Match');
const { DEMO_MATCH_CONFIG } = require('./matchData');

const SIMULATED_LABEL = 'Simulated - not a real match';
const MIN_SQUAD_PLAYERS = 11;
const MIN_BOWLERS = 5;

function isBowlerRole(role = '') {
  return role === 'BOWLER' || role === 'ALL_ROUNDER';
}

function getBatterPriority(role = '') {
  if (role === 'BATTER') return 0;
  if (role === 'WICKETKEEPER') return 1;
  if (role === 'ALL_ROUNDER') return 2;
  if (role === 'BOWLER') return 4;
  return 3;
}

function getBowlerPriority(role = '') {
  if (role === 'BOWLER') return 0;
  if (role === 'ALL_ROUNDER') return 1;
  return 2;
}

/**
 * Evaluates whether a Team document + its CURRENT verified Player records form a complete
 * real squad usable in the demo simulator (never invents players, never uses official logos).
 */
function evaluateTeamEligibility(team, players = []) {
  if (!team || team.isPlaceholder) {
    return {
      teamId: team?.teamId || '',
      name: team?.name || 'Unknown',
      short: team?.shortName || 'UNK',
      league: team?.league || 'OTHER',
      teamType: team?.teamType || 'PLACEHOLDER',
      squadCount: 0,
      bowlerCount: 0,
      eligible: false,
      reason: 'Placeholder team cannot be used for simulation',
      source: team?.source || null,
      sourceUrl: team?.sourceUrl || null,
      verifiedAt: null,
      batters: [],
      bowlers: [],
    };
  }

  const seenNames = new Set();
  const currentMembers = [];
  let latestSyncTs = team.lastSquadSyncAt ? new Date(team.lastSquadSyncAt).getTime() : 0;
  let sourceCounts = new Map();
  let sourceUrl = team.sourceUrl || null;

  for (const player of players) {
    const memberships = Array.isArray(player.teams) ? player.teams : [];
    const matchesCurrent = memberships.some(
      (m) => m.teamId === team.teamId && m.squadStatus === 'CURRENT'
    );
    if (!matchesCurrent) continue;

    const realName = String(player.fullName || player.displayName || '').trim();
    if (!realName) continue;
    const key = realName.toLowerCase();
    if (seenNames.has(key)) continue;
    seenNames.add(key);

    currentMembers.push({
      playerId: player.playerId,
      name: realName,
      role: player.role || 'UNKNOWN',
      sourceName: player.sourceName || player.sourceId || team.source || 'verified-provider',
      sourceUrl: player.sourceUrl || null,
      lastSyncedAt: player.lastSyncedAt || null,
    });

    const src = player.sourceName || player.sourceId || team.source || null;
    if (src) {
      sourceCounts.set(src, (sourceCounts.get(src) || 0) + 1);
    }
    if (!sourceUrl && player.sourceUrl) sourceUrl = player.sourceUrl;
    if (player.lastSyncedAt) {
      const ts = new Date(player.lastSyncedAt).getTime();
      if (Number.isFinite(ts) && ts > latestSyncTs) latestSyncTs = ts;
    }
  }

  const bowlerCandidates = currentMembers
    .filter((p) => isBowlerRole(p.role))
    .sort((a, b) => getBowlerPriority(a.role) - getBowlerPriority(b.role));

  const orderedBatters = [...currentMembers].sort(
    (a, b) => getBatterPriority(a.role) - getBatterPriority(b.role)
  );

  let dominantSource = team.source || null;
  let maxCount = 0;
  for (const [src, count] of sourceCounts.entries()) {
    if (count > maxCount) {
      maxCount = count;
      dominantSource = src;
    }
  }

  const verifiedAt = latestSyncTs > 0 ? new Date(latestSyncTs) : team.lastSyncedAt || null;

  let eligible = true;
  let reason = null;
  if (currentMembers.length < MIN_SQUAD_PLAYERS) {
    eligible = false;
    reason = `Incomplete squad (${currentMembers.length}/${MIN_SQUAD_PLAYERS} verified current players)`;
  } else if (bowlerCandidates.length < MIN_BOWLERS) {
    eligible = false;
    reason = `Insufficient verified bowlers (${bowlerCandidates.length}/${MIN_BOWLERS})`;
  } else if (!dominantSource || !verifiedAt) {
    eligible = false;
    reason = 'Missing verified squad source or sync date';
  }

  return {
    teamId: team.teamId,
    name: team.name,
    short: team.shortName,
    league: team.league || 'OTHER',
    teamType: team.teamType || 'INTERNATIONAL',
    squadCount: currentMembers.length,
    bowlerCount: bowlerCandidates.length,
    eligible,
    reason,
    source: dominantSource,
    sourceUrl,
    verifiedAt,
    batters: eligible ? orderedBatters.slice(0, MIN_SQUAD_PLAYERS).map((p) => p.name) : [],
    bowlers: eligible ? bowlerCandidates.slice(0, MIN_BOWLERS).map((p) => p.name) : [],
  };
}

/**
 * Lists all non-placeholder teams from Team/Player collections with squad eligibility.
 * Explicitly excludes official logo URLs.
 */
async function listEligibleDemoTeams() {
  const [teams, players] = await Promise.all([
    Team.find({ isPlaceholder: { $ne: true } }).sort({ league: 1, name: 1 }).lean(),
    Player.find({ 'teams.squadStatus': 'CURRENT' }).lean(),
  ]);

  const byTeamId = new Map();
  for (const p of players) {
    for (const m of p.teams || []) {
      if (m.squadStatus !== 'CURRENT' || !m.teamId) continue;
      if (!byTeamId.has(m.teamId)) byTeamId.set(m.teamId, []);
      byTeamId.get(m.teamId).push(p);
    }
  }

  const evaluated = teams.map((team) => {
    const info = evaluateTeamEligibility(team, byTeamId.get(team.teamId) || []);
    return {
      teamId: info.teamId,
      name: info.name,
      short: info.short,
      league: info.league,
      teamType: info.teamType,
      squadCount: info.squadCount,
      bowlerCount: info.bowlerCount,
      eligible: info.eligible,
      reason: info.reason,
      source: info.source,
      verifiedAt: info.verifiedAt,
      // Explicitly omit official logos for simulated demo matches
      logoUrl: null,
    };
  });

  evaluated.sort((a, b) => Number(b.eligible) - Number(a.eligible) || a.name.localeCompare(b.name));

  return {
    disclaimer: SIMULATED_LABEL,
    teams: evaluated,
    eligibleCount: evaluated.filter((t) => t.eligible).length,
    totalCount: evaluated.length,
  };
}

/**
 * Builds a complete demo matchup config from two real Team IDs.
 * Returns { valid: false, fallback: true, reason } if either squad is missing or incomplete.
 */
async function buildDemoTeamConfig(teamAId, teamBId) {
  const idA = String(teamAId || '').trim().toLowerCase();
  const idB = String(teamBId || '').trim().toLowerCase();

  if (!idA || !idB) {
    return { valid: false, fallback: true, reason: 'Both teamAId and teamBId are required' };
  }
  if (idA === idB) {
    return { valid: false, fallback: true, reason: 'Team A and Team B must be different teams' };
  }

  const [teams, players] = await Promise.all([
    Team.find({ teamId: { $in: [idA, idB] } }).lean(),
    Player.find({
      'teams.teamId': { $in: [idA, idB] },
      'teams.squadStatus': 'CURRENT',
    }).lean(),
  ]);

  const teamADoc = teams.find((t) => t.teamId === idA);
  const teamBDoc = teams.find((t) => t.teamId === idB);

  if (!teamADoc || !teamBDoc) {
    return {
      valid: false,
      fallback: true,
      reason: `Team not found in Team collection (${!teamADoc ? idA : idB})`,
    };
  }

  const evalA = evaluateTeamEligibility(teamADoc, players);
  if (!evalA.eligible) {
    return {
      valid: false,
      fallback: true,
      reason: `${teamADoc.name}: ${evalA.reason}. Falling back to fictional teams.`,
    };
  }

  const evalB = evaluateTeamEligibility(teamBDoc, players);
  if (!evalB.eligible) {
    return {
      valid: false,
      fallback: true,
      reason: `${teamBDoc.name}: ${evalB.reason}. Falling back to fictional teams.`,
    };
  }

  return {
    valid: true,
    fallback: false,
    reason: null,
    config: {
      title: `${evalA.name} vs ${evalB.name}`,
      teamA: {
        name: evalA.name,
        short: evalA.short,
        batters: evalA.batters,
        bowlers: evalA.bowlers,
      },
      teamB: {
        name: evalB.name,
        short: evalB.short,
        batters: evalB.batters,
        bowlers: evalB.bowlers,
      },
      teamSources: {
        teamA: {
          teamId: evalA.teamId,
          name: evalA.name,
          source: evalA.source,
          sourceUrl: evalA.sourceUrl,
          verifiedAt: evalA.verifiedAt,
          squadCount: evalA.squadCount,
        },
        teamB: {
          teamId: evalB.teamId,
          name: evalB.name,
          source: evalB.source,
          sourceUrl: evalB.sourceUrl,
          verifiedAt: evalB.verifiedAt,
          squadCount: evalB.squadCount,
        },
      },
      useRealSquads: true,
      disclaimer: SIMULATED_LABEL,
      logoUrl: null,
    },
  };
}

function getFictionalDemoConfig(fallbackReason = null) {
  return {
    title: DEMO_MATCH_CONFIG.title,
    teamA: DEMO_MATCH_CONFIG.teamA,
    teamB: DEMO_MATCH_CONFIG.teamB,
    teamSources: null,
    useRealSquads: false,
    fallbackReason,
    disclaimer: SIMULATED_LABEL,
    logoUrl: null,
  };
}

/**
 * Stages team selection for the NEXT cycle of the "demo" match without interrupting the running cycle.
 */
async function stageDemoTeamsForNextCycle({ teamAId, teamBId, useFictional = false, requestedBy = null }) {
  const demo = await Match.findOne({ matchId: 'demo' }).lean();
  if (!demo) {
    return { ok: false, status: 404, error: 'Demo match not found' };
  }

  const nextCycle = Number(demo.cycle || demo.metadata?.cycle || 1) + 1;

  if (useFictional) {
    const pending = {
      useRealSquads: false,
      teamAId: null,
      teamBId: null,
      effectiveFromCycle: nextCycle,
      requestedAt: new Date(),
      requestedBy,
    };
    await Match.updateOne(
      { matchId: 'demo' },
      {
        $set: {
          'metadata.pendingDemoTeams': pending,
          'metadata.disclaimer': SIMULATED_LABEL,
        },
      }
    );
    return {
      ok: true,
      fallback: false,
      message: `Fictional teams scheduled from cycle ${nextCycle}`,
      disclaimer: SIMULATED_LABEL,
      effectiveFromCycle: nextCycle,
      pendingDemoTeams: pending,
    };
  }

  const built = await buildDemoTeamConfig(teamAId, teamBId);
  if (!built.valid) {
    // Stage explicit fallback to fictional teams so incomplete squads never produce fake players
    const pending = {
      useRealSquads: false,
      teamAId: null,
      teamBId: null,
      fallbackReason: built.reason,
      effectiveFromCycle: nextCycle,
      requestedAt: new Date(),
      requestedBy,
    };
    await Match.updateOne(
      { matchId: 'demo' },
      {
        $set: {
          'metadata.pendingDemoTeams': pending,
          'metadata.disclaimer': SIMULATED_LABEL,
        },
      }
    );
    return {
      ok: true,
      fallback: true,
      reason: built.reason,
      message: `${built.reason} Fictional teams scheduled from cycle ${nextCycle}.`,
      disclaimer: SIMULATED_LABEL,
      effectiveFromCycle: nextCycle,
      pendingDemoTeams: pending,
    };
  }

  const pending = {
    useRealSquads: true,
    teamAId: built.config.teamSources.teamA.teamId,
    teamBId: built.config.teamSources.teamB.teamId,
    title: built.config.title,
    teamSources: built.config.teamSources,
    effectiveFromCycle: nextCycle,
    requestedAt: new Date(),
    requestedBy,
  };

  await Match.updateOne(
    { matchId: 'demo' },
    {
      $set: {
        'metadata.pendingDemoTeams': pending,
        'metadata.disclaimer': SIMULATED_LABEL,
      },
    }
  );

  return {
    ok: true,
    fallback: false,
    message: `${built.config.title} scheduled from cycle ${nextCycle}`,
    disclaimer: SIMULATED_LABEL,
    effectiveFromCycle: nextCycle,
    pendingDemoTeams: pending,
  };
}

/**
 * Resolves the lineup & teams to apply when rolling into the next demo cycle.
 * Applies any staged selection; falls back cleanly to fictional teams if squads are incomplete.
 */
async function resolveDemoTeamsForNextCycle(match) {
  const pending = match?.metadata?.pendingDemoTeams;
  if (pending) {
    if (!pending.useRealSquads) {
      return getFictionalDemoConfig(pending.fallbackReason || null);
    }
    const built = await buildDemoTeamConfig(pending.teamAId, pending.teamBId);
    if (built.valid) return built.config;
    return getFictionalDemoConfig(built.reason);
  }

  // Re-verify existing real-squad selection on cycle rollover if one was previously active
  const existingSources = match?.metadata?.teamSources;
  if (match?.metadata?.useRealSquads && existingSources?.teamA?.teamId && existingSources?.teamB?.teamId) {
    const built = await buildDemoTeamConfig(
      existingSources.teamA.teamId,
      existingSources.teamB.teamId
    );
    if (built.valid) return built.config;
    return getFictionalDemoConfig(built.reason);
  }

  return getFictionalDemoConfig(null);
}

module.exports = {
  SIMULATED_LABEL,
  MIN_SQUAD_PLAYERS,
  MIN_BOWLERS,
  evaluateTeamEligibility,
  listEligibleDemoTeams,
  buildDemoTeamConfig,
  getFictionalDemoConfig,
  stageDemoTeamsForNextCycle,
  resolveDemoTeamsForNextCycle,
};
