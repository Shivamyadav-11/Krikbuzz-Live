const { FULL_MEMBER_TEAMS, ASSOCIATE_T20I_TEAMS } = require('./providers/officialTeamsCatalog');
const { getMensT20iSquadByTeamId } = require('./providers/mensT20iCatalog');

const CWC_COMPETITION_ID = 'icc-cwc-2027';
const CWC_COMPETITION_NAME = "Men's T20 World Cup";
const CWC_SEASON = '2027';
const CWC_FORMAT = 'T20';
const CWC_MAX_OVERS = 20;
const CWC_POWERPLAY_OVERS = 6;
const CWC_MAX_OVERS_PER_BOWLER = 4;
const CWC_LABEL = "SIMULATED – MEN'S T20 WORLD CUP (NOT OFFICIAL ICC RESULT)";
const CWC_SOURCE_URL = 'https://www.icc-cricket.com';

const ALL_REAL_TEAMS = [...FULL_MEMBER_TEAMS, ...ASSOCIATE_T20I_TEAMS];
const TEAM_MAP = new Map(ALL_REAL_TEAMS.map((t) => [t.teamId, t]));

function refRealTeam(teamId, simulatedParticipant = false) {
  const t = TEAM_MAP.get(teamId);
  if (!t) throw new Error(`Unknown CWC teamId: ${teamId}`);
  return {
    teamId: t.teamId,
    name: t.name,
    shortName: t.shortName,
    flagCode: t.flagCode || null,
    logoUrl: t.logoUrl || null,
    isPlaceholder: false,
    simulatedParticipant: Boolean(simulatedParticipant),
  };
}

function refPlaceholder(teamId, name, shortName) {
  return {
    teamId,
    name,
    shortName,
    flagCode: null,
    logoUrl: null,
    isPlaceholder: true,
  };
}

// Official 12-team Group A & Group B participant pool (source of truth for ALL group-stage fixtures & standings).
// No Super Series teams outside these two groups are scheduled.
const SUPER_SERIES_TEAMS = [];

const GROUP_A_TEAMS = [
  refRealTeam('ind-men'),
  refRealTeam('aus-men'),
  refRealTeam('pak-men'),
  refRealTeam('afg-men'),
  refRealTeam('zim-men'),
  refRealTeam('ire-men', true),
];

const GROUP_B_TEAMS = [
  refRealTeam('nz-men'),
  refRealTeam('rsa-men'),
  refRealTeam('sl-men'),
  refRealTeam('eng-men'),
  refRealTeam('ban-men'),
  refRealTeam('usa-men', true),
];

const GROUP_A_TEAM_IDS = new Set(GROUP_A_TEAMS.map((t) => t.teamId));
const GROUP_B_TEAM_IDS = new Set(GROUP_B_TEAMS.map((t) => t.teamId));
const ALLOWED_GROUP_TEAM_IDS = new Set([...GROUP_A_TEAM_IDS, ...GROUP_B_TEAM_IDS]);

const VENUES = [
  { venue: 'Newlands Cricket Ground', city: 'Cape Town', country: 'South Africa' },
  { venue: 'The Wanderers Stadium', city: 'Johannesburg', country: 'South Africa' },
  { venue: 'SuperSport Park', city: 'Centurion', country: 'South Africa' },
  { venue: 'Kingsmead', city: 'Durban', country: 'South Africa' },
  { venue: 'Boland Park', city: 'Paarl', country: 'South Africa' },
  { venue: "St George's Park", city: 'Gqeberha', country: 'South Africa' },
  { venue: 'Mangaung Oval', city: 'Bloemfontein', country: 'South Africa' },
  { venue: 'Harare Sports Club', city: 'Harare', country: 'Zimbabwe' },
  { venue: 'Queens Sports Club', city: 'Bulawayo', country: 'Zimbabwe' },
  { venue: 'Namibia Cricket Ground', city: 'Windhoek', country: 'Namibia' },
];

// Official announced pairings/venues from ICC release (others marked Venue TBC / Simulated Dev)
const OFFICIAL_GROUP_DATES = {
  'aus-men|ind-men': { date: '2027-10-07T08:00:00Z', venue: 'Newlands Cricket Ground', city: 'Cape Town', country: 'South Africa', official: true },
  'afg-men|pak-men': { date: '2027-10-08T08:00:00Z', venue: 'Venue TBC', city: 'TBC', country: 'South Africa', official: true },
  'ban-men|eng-men': { date: '2027-10-08T12:00:00Z', venue: 'Venue TBC', city: 'TBC', country: 'South Africa', official: true },
  'nz-men|rsa-men': { date: '2027-10-09T08:00:00Z', venue: 'Newlands Cricket Ground', city: 'Cape Town', country: 'South Africa', official: true },
  'ind-men|pak-men': { date: '2027-10-10T08:00:00Z', venue: 'The Wanderers Stadium', city: 'Johannesburg', country: 'South Africa', official: true },
  'sl-men|usa-men': { date: '2027-10-10T12:00:00Z', venue: 'Venue TBC', city: 'TBC', country: 'South Africa', official: false },
  'afg-men|zim-men': { date: '2027-10-11T08:00:00Z', venue: 'Queens Sports Club', city: 'Bulawayo', country: 'Zimbabwe', official: true },
  'aus-men|ire-men': { date: '2027-10-12T08:00:00Z', venue: 'Venue TBC', city: 'TBC', country: 'South Africa', official: false },
  'ban-men|nz-men': { date: '2027-10-12T12:00:00Z', venue: 'Venue TBC', city: 'TBC', country: 'South Africa', official: true },
};

function pairKey(a, b) {
  return [a, b].sort().join('|');
}

function roundRobinPairs(teams) {
  const list = [...teams];
  const pairs = [];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      pairs.push([list[i], list[j]]);
    }
  }
  return pairs;
}

function addDaysIso(baseIso, days, hourUtc = 8) {
  const d = new Date(baseIso);
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return d.toISOString();
}

function generateCwc2027Schedule() {
  const fixtures = [];
  let matchNo = 1;

  // 1. Group Stage ONLY from the exact 12 teams in Group A & Group B
  //    (15 unique round-robin matches in Group A + 15 in Group B = 30 T20 matches, zero cross-group).
  //    Uses non-colliding cwc2027-sim-tXX match IDs so historical DB records remain untouched.
  const gaPairs = roundRobinPairs(GROUP_A_TEAMS);
  const gbPairs = roundRobinPairs(GROUP_B_TEAMS);
  const interleaved = [];
  for (let i = 0; i < 15; i += 1) {
    interleaved.push({ group: 'Group A', pair: gaPairs[i] });
    interleaved.push({ group: 'Group B', pair: gbPairs[i] });
  }

  let dayOffset = 0;
  interleaved.forEach(({ group, pair: [teamA, teamB] }, idx) => {
    const num = String(matchNo).padStart(2, '0');
    const off = OFFICIAL_GROUP_DATES[pairKey(teamA.teamId, teamB.teamId)];
    const v = off
      ? { venue: off.venue, city: off.city, country: off.country }
      : VENUES[idx % VENUES.length];
    const scheduledAt = off ? off.date : addDaysIso('2027-10-07T08:00:00Z', dayOffset % 17, idx % 2 === 0 ? 8 : 12);
    if (!off && idx % 2 === 1) dayOffset += 1;

    fixtures.push({
      matchId: `cwc2027-sim-t${num}`,
      fixtureId: `cwc2027-sim-t${num}`,
      matchNumber: matchNo,
      competitionId: CWC_COMPETITION_ID,
      competitionName: CWC_COMPETITION_NAME,
      season: CWC_SEASON,
      format: CWC_FORMAT,
      maxOvers: CWC_MAX_OVERS,
      stage: 'Group Stage',
      group,
      teamA,
      teamB,
      venue: v.venue,
      city: v.city,
      country: v.country,
      scheduledAt,
      localTime: new Date(scheduledAt).getUTCHours() >= 12 ? '2:00 PM SAST' : '10:00 AM SAST',
      officialDateVerified: false,
      fixtureClassification: 'SIMULATED_T20_DEV_SCHEDULE',
      status: 'SCHEDULED',
      conditional: false,
      currentScore: null,
      result: null,
      sourceUrl: CWC_SOURCE_URL,
      label: CWC_LABEL,
    });
    matchNo += 1;
  });

  // 2. Round 2: Super 7 (21 conditional T20 matches)
  const s7Slots = Array.from({ length: 7 }, (_, i) =>
    refPlaceholder(`cwc-s7-${i + 1}`, `Super 7 Seed ${i + 1} (TBD)`, `S7-${i + 1}`)
  );
  const s7Pairs = roundRobinPairs(s7Slots);
  s7Pairs.forEach(([teamA, teamB], idx) => {
    const num = String(idx + 1).padStart(2, '0');
    const v = VENUES[idx % VENUES.length];
    fixtures.push({
      matchId: `cwc2027-sim-ts${num}`,
      fixtureId: `cwc2027-sim-ts${num}`,
      matchNumber: matchNo,
      competitionId: CWC_COMPETITION_ID,
      competitionName: CWC_COMPETITION_NAME,
      season: CWC_SEASON,
      format: CWC_FORMAT,
      maxOvers: CWC_MAX_OVERS,
      stage: 'Super 7',
      group: 'Super 7',
      teamA,
      teamB,
      slotA: teamA.teamId,
      slotB: teamB.teamId,
      venue: v.venue,
      city: v.city,
      country: v.country,
      scheduledAt: addDaysIso('2027-10-25T08:00:00Z', idx % 20, 12),
      localTime: '2:00 PM SAST',
      officialDateVerified: false,
      fixtureClassification: 'CONDITIONAL_SUPER_7',
      status: 'WAITING_QUALIFICATION',
      conditional: true,
      currentScore: null,
      result: null,
      sourceUrl: CWC_SOURCE_URL,
      label: CWC_LABEL,
    });
    matchNo += 1;
  });

  // 3. Round 3: Knockouts (Semi-Final 1, Semi-Final 2, Final — T20)
  const knockouts = [
    {
      stage: 'Semi-Final 1',
      group: 'Knockout',
      teamA: refPlaceholder('cwc-sf1-a', 'Super 7 #1 (TBD)', 'S7-1'),
      teamB: refPlaceholder('cwc-sf1-b', 'Super 7 #4 (TBD)', 'S7-4'),
      venue: 'Newlands Cricket Ground',
      city: 'Cape Town',
      country: 'South Africa',
      scheduledAt: '2027-11-17T12:00:00Z',
    },
    {
      stage: 'Semi-Final 2',
      group: 'Knockout',
      teamA: refPlaceholder('cwc-sf2-a', 'Super 7 #2 (TBD)', 'S7-2'),
      teamB: refPlaceholder('cwc-sf2-b', 'Super 7 #3 (TBD)', 'S7-3'),
      venue: 'SuperSport Park',
      city: 'Centurion',
      country: 'South Africa',
      scheduledAt: '2027-11-18T12:00:00Z',
    },
    {
      stage: 'Final',
      group: 'Final',
      teamA: refPlaceholder('cwc-fin-a', 'Winner SF1 (TBD)', 'WSF1'),
      teamB: refPlaceholder('cwc-fin-b', 'Winner SF2 (TBD)', 'WSF2'),
      venue: 'The Wanderers Stadium',
      city: 'Johannesburg',
      country: 'South Africa',
      scheduledAt: '2027-11-21T12:00:00Z',
    },
  ];
  knockouts.forEach((ko, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    fixtures.push({
      matchId: `cwc2027-sim-tk${num}`,
      fixtureId: `cwc2027-sim-tk${num}`,
      matchNumber: matchNo,
      competitionId: CWC_COMPETITION_ID,
      competitionName: CWC_COMPETITION_NAME,
      season: CWC_SEASON,
      format: CWC_FORMAT,
      maxOvers: CWC_MAX_OVERS,
      stage: ko.stage,
      group: ko.group,
      teamA: ko.teamA,
      teamB: ko.teamB,
      venue: ko.venue,
      city: ko.city,
      country: ko.country,
      scheduledAt: ko.scheduledAt,
      localTime: '2:00 PM SAST',
      officialDateVerified: false,
      fixtureClassification: 'SIMULATED_KNOCKOUT',
      status: 'WAITING_QUALIFICATION',
      conditional: true,
      currentScore: null,
      result: null,
      sourceUrl: CWC_SOURCE_URL,
      label: CWC_LABEL,
    });
    matchNo += 1;
  });

  return sortCwcFixtures(fixtures);
}

/**
 * Validates that a fixture involves two distinct, authorized participating teams
 * from the exact configured Group A / Group B / Super 7 tables, with valid player squads.
 */
function validateCwcFixture(fx, { groupATeams = GROUP_A_TEAMS, groupBTeams = GROUP_B_TEAMS, super7Teams = [], seenGroupPairs = null } = {}) {
  if (!fx || typeof fx !== 'object') return { valid: false, reason: 'Fixture object missing.' };
  const aId = fx.teamA?.teamId;
  const bId = fx.teamB?.teamId;
  if (!aId || !bId) return { valid: false, reason: `Fixture ${fx.matchId || 'unknown'} missing participating team ID.` };
  if (aId === bId) return { valid: false, reason: `Fixture ${fx.matchId} schedules team "${aId}" against itself.` };
  if (fx.teamA?.isPlaceholder || fx.teamB?.isPlaceholder) {
    return { valid: false, reason: `Fixture ${fx.matchId} has unresolved placeholder participants.` };
  }

  const gASet = new Set(groupATeams.map((t) => t.teamId));
  const gBSet = new Set(groupBTeams.map((t) => t.teamId));
  const all12 = new Set([...gASet, ...gBSet]);

  if (!all12.has(aId) || !all12.has(bId)) {
    return {
      valid: false,
      reason: `Fixture ${fx.matchId} (${fx.teamA?.name || aId} vs ${fx.teamB?.name || bId}) includes a team outside Group A/B.`,
    };
  }

  if (fx.stage === 'Super Series') {
    return { valid: false, reason: `Fixture ${fx.matchId} belongs to excluded Super Series stage.` };
  }

  if (fx.stage === 'Group Stage') {
    const groupSet = fx.group === 'Group A' ? gASet : fx.group === 'Group B' ? gBSet : null;
    if (!groupSet) {
      return { valid: false, reason: `Fixture ${fx.matchId} has invalid group "${fx.group}".` };
    }
    if (!groupSet.has(aId) || !groupSet.has(bId)) {
      return {
        valid: false,
        reason: `Fixture ${fx.matchId} (${aId} vs ${bId}) is a cross-group or wrong-group match for ${fx.group}.`,
      };
    }
    if (seenGroupPairs) {
      const pk = `${fx.group}:${pairKey(aId, bId)}`;
      if (seenGroupPairs.has(pk)) {
        return { valid: false, reason: `Fixture ${fx.matchId} duplicates group-stage matchup ${pk}.` };
      }
      seenGroupPairs.add(pk);
    }
  } else if (fx.stage === 'Super 7' && super7Teams.length > 0) {
    const s7Set = new Set(super7Teams.map((t) => t.teamId));
    if (!s7Set.has(aId) || !s7Set.has(bId)) {
      return { valid: false, reason: `Fixture ${fx.matchId} includes a team not qualified for Super 7.` };
    }
  }

  const sqA = getMensT20iSquadByTeamId(aId);
  const sqB = getMensT20iSquadByTeamId(bId);
  if (!sqA || sqA.length < 11) {
    return { valid: false, reason: `Team "${fx.teamA?.name || aId}" has fewer than 11 verified players.` };
  }
  if (!sqB || sqB.length < 11) {
    return { valid: false, reason: `Team "${fx.teamB?.name || bId}" has fewer than 11 verified players.` };
  }

  return { valid: true, reason: null };
}

function isFixtureAllowedInPublicView(fx, { groupATeams = GROUP_A_TEAMS, groupBTeams = GROUP_B_TEAMS } = {}) {
  if (!fx || fx.stage === 'Super Series') return false;
  const gASet = new Set(groupATeams.map((t) => t.teamId));
  const gBSet = new Set(groupBTeams.map((t) => t.teamId));
  const all12 = new Set([...gASet, ...gBSet]);
  if (fx.stage === 'Group Stage') {
    const target = fx.group === 'Group A' ? gASet : fx.group === 'Group B' ? gBSet : null;
    if (!target) return false;
    return target.has(fx.teamA?.teamId) && target.has(fx.teamB?.teamId) && fx.teamA?.teamId !== fx.teamB?.teamId;
  }
  // Super 7 / Knockouts: allow placeholders waiting qualification, or valid members of the 12-team pool
  const okA = fx.teamA?.isPlaceholder || all12.has(fx.teamA?.teamId);
  const okB = fx.teamB?.isPlaceholder || all12.has(fx.teamB?.teamId);
  return okA && okB;
}

function sortCwcFixtures(list = []) {
  const stageRank = {
    'Super Series': 1,
    'Group Stage': 2,
    'Super 7': 3,
    'Semi-Final 1': 4,
    'Semi-Final 2': 5,
    Final: 6,
  };
  return [...list].sort((a, b) => {
    const sa = stageRank[a.stage] || 99;
    const sb = stageRank[b.stage] || 99;
    if (sa !== sb) return sa - sb;
    const ta = a.scheduledAt ? new Date(a.scheduledAt).getTime() : 0;
    const tb = b.scheduledAt ? new Date(b.scheduledAt).getTime() : 0;
    if (ta !== tb) return ta - tb;
    return Number(a.matchNumber || 0) - Number(b.matchNumber || 0);
  });
}

function parseOversToDecimal(oversStr, wickets, maxOvers = CWC_MAX_OVERS) {
  // T20 NRR rule: all-out innings count as the full maximum overs (20.0)
  if (Number(wickets) >= 10) return maxOvers;
  const parts = String(oversStr || '0.0').split('.');
  const ov = Number(parts[0]) || 0;
  const balls = Number(parts[1]) || 0;
  return ov + balls / 6;
}

/**
 * Standings calculator for Super Series, Group A, Group B, and Super 7.
 * Points: Win = 2, Loss = 0, Tie = 1, No Result = 1.
 * Ranking: Points -> Wins -> NRR.
 */
function calculateStandings(teams = [], completedFixtures = [], maxOvers = CWC_MAX_OVERS) {
  const map = new Map();
  for (const t of teams) {
    map.set(t.teamId, {
      teamId: t.teamId,
      name: t.name,
      shortName: t.shortName,
      flagCode: t.flagCode || null,
      logoUrl: t.logoUrl || null,
      isPlaceholder: Boolean(t.isPlaceholder),
      played: 0,
      won: 0,
      lost: 0,
      tied: 0,
      noResult: 0,
      points: 0,
      runsFor: 0,
      oversFor: 0,
      runsAgainst: 0,
      oversAgainst: 0,
    });
  }

  for (const fx of completedFixtures) {
    if (fx.status !== 'COMPLETED' && fx.status !== 'ABANDONED') continue;
    const rowA = map.get(fx.teamA?.teamId);
    const rowB = map.get(fx.teamB?.teamId);
    if (!rowA || !rowB) continue;

    rowA.played += 1;
    rowB.played += 1;

    if (fx.status === 'ABANDONED' || fx.result?.noResult) {
      rowA.noResult += 1;
      rowB.noResult += 1;
      rowA.points += 1;
      rowB.points += 1;
      continue;
    }

    if (fx.result?.isTie) {
      rowA.tied += 1;
      rowB.tied += 1;
      rowA.points += 1;
      rowB.points += 1;
    } else if (fx.result?.winnerTeamId === rowA.teamId) {
      rowA.won += 1;
      rowA.points += 2;
      rowB.lost += 1;
    } else if (fx.result?.winnerTeamId === rowB.teamId) {
      rowB.won += 1;
      rowB.points += 2;
      rowA.lost += 1;
    }

    const scores = fx.currentScore?.scores || [];
    const sA = scores.find((s) => s.teamId === rowA.teamId || s.battingTeam === rowA.name) || scores[0];
    const sB = scores.find((s) => s.teamId === rowB.teamId || s.battingTeam === rowB.name) || scores[1];
    if (sA && sB) {
      const ovA = parseOversToDecimal(sA.overs, sA.wickets, maxOvers);
      const ovB = parseOversToDecimal(sB.overs, sB.wickets, maxOvers);
      rowA.runsFor += Number(sA.runs || 0);
      rowA.oversFor += ovA;
      rowA.runsAgainst += Number(sB.runs || 0);
      rowA.oversAgainst += ovB;

      rowB.runsFor += Number(sB.runs || 0);
      rowB.oversFor += ovB;
      rowB.runsAgainst += Number(sA.runs || 0);
      rowB.oversAgainst += ovA;
    }
  }

  const rows = Array.from(map.values()).map((r) => {
    const forRate = r.oversFor > 0 ? r.runsFor / r.oversFor : 0;
    const againstRate = r.oversAgainst > 0 ? r.runsAgainst / r.oversAgainst : 0;
    const nrr = r.oversFor > 0 && r.oversAgainst > 0 ? forRate - againstRate : 0;
    return {
      ...r,
      nrr,
      nrrDisplay: `${nrr >= 0 ? '+' : ''}${nrr.toFixed(3)}`,
    };
  });

  rows.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.won !== a.won) return b.won - a.won;
    return b.nrr - a.nrr;
  });

  return rows.map((r, i) => ({ position: i + 1, ...r }));
}

/**
 * Official 2027 qualification: top 3 Group A + top 3 Group B + best 4th-placed team across both groups.
 */
function resolveSuper7Qualifiers(groupAStandings, groupBStandings) {
  const topA = groupAStandings.slice(0, 3);
  const topB = groupBStandings.slice(0, 3);
  const fourthA = groupAStandings[3];
  const fourthB = groupBStandings[3];
  let bestFourth = fourthA;
  if (fourthA && fourthB) {
    if (fourthB.points > fourthA.points) bestFourth = fourthB;
    else if (fourthB.points === fourthA.points && fourthB.won > fourthA.won) bestFourth = fourthB;
    else if (fourthB.points === fourthA.points && fourthB.won === fourthA.won && fourthB.nrr > fourthA.nrr) bestFourth = fourthB;
  }
  return [...topA, ...topB, ...(bestFourth ? [bestFourth] : [])].map((t) => ({
    teamId: t.teamId,
    name: t.name,
    shortName: t.shortName,
    flagCode: t.flagCode || null,
    logoUrl: t.logoUrl || null,
    isPlaceholder: Boolean(t.isPlaceholder),
  }));
}

function buildT20LineupForTeam(team) {
  const sq = getMensT20iSquadByTeamId(team?.teamId);
  if (!sq || sq.length < 11) {
    throw new Error(
      `Cannot build T20 lineup for "${team?.name || 'unknown'}" (${team?.teamId || 'no-id'}): fewer than 11 verified players available.`
    );
  }
  const batters = sq.slice(0, 11).map((pl) => pl.fullName);
  const bowlers = sq
    .filter((pl) => pl.role === 'BOWLER' || pl.role === 'ALL_ROUNDER')
    .slice(0, 5)
    .map((pl) => pl.fullName);
  return {
    name: team.name,
    short: team.shortName,
    batters,
    bowlers: bowlers.length >= 5 ? bowlers : batters.slice(6, 11),
  };
}

module.exports = {
  CWC_COMPETITION_ID,
  CWC_COMPETITION_NAME,
  CWC_SEASON,
  CWC_FORMAT,
  CWC_MAX_OVERS,
  CWC_POWERPLAY_OVERS,
  CWC_MAX_OVERS_PER_BOWLER,
  CWC_LABEL,
  CWC_SOURCE_URL,
  SUPER_SERIES_TEAMS,
  GROUP_A_TEAMS,
  GROUP_B_TEAMS,
  GROUP_A_TEAM_IDS,
  GROUP_B_TEAM_IDS,
  ALLOWED_GROUP_TEAM_IDS,
  generateCwc2027Schedule,
  sortCwcFixtures,
  calculateStandings,
  resolveSuper7Qualifiers,
  buildT20LineupForTeam,
  buildOdiLineupForTeam: buildT20LineupForTeam,
  validateCwcFixture,
  isFixtureAllowedInPublicView,
};
