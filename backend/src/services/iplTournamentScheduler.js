const { IPL_2027_FRANCHISES } = require('./providers/ipl2027Catalog');

const SIM_COMPETITION_ID = 'ipl-2027-sim';
const SIM_COMPETITION_NAME = 'IPL 2027 Simulation';
const SIM_LABEL = 'SIMULATED – NOT OFFICIAL IPL MATCH/RESULT';
const SIM_SEASON = '2027';

const OFFICIAL_IPL_2027_WINDOW = {
  startDate: '2027-03-27',
  endDate: '2027-05-30',
  openingVenue: 'M. Chinnaswamy Stadium, Bengaluru',
  totalMatchesExpected: 74,
  fullScheduleAnnounced: false,
  sourceUrl: 'https://www.iplt20.com',
};

const FRANCHISE_VENUES = {
  'ipl-csk': { venue: 'MA Chidambaram Stadium', city: 'Chennai' },
  'ipl-mi': { venue: 'Wankhede Stadium', city: 'Mumbai' },
  'ipl-rcb': { venue: 'M. Chinnaswamy Stadium', city: 'Bengaluru' },
  'ipl-kkr': { venue: 'Eden Gardens', city: 'Kolkata' },
  'ipl-dc': { venue: 'Arun Jaitley Stadium', city: 'Delhi' },
  'ipl-rr': { venue: 'Sawai Mansingh Stadium', city: 'Jaipur' },
  'ipl-srh': { venue: 'Rajiv Gandhi International Stadium', city: 'Hyderabad' },
  'ipl-pbks': { venue: 'Maharaja Yadavindra Singh Stadium', city: 'Mullanpur' },
  'ipl-lsg': { venue: 'BRSABV Ekana Cricket Stadium', city: 'Lucknow' },
  'ipl-gt': { venue: 'Narendra Modi Stadium', city: 'Ahmedabad' },
};

/**
 * Generates standard Circle-Method round-robin rounds for an even number of teams.
 * Returns `n - 1` rounds, each with `n / 2` pairings.
 */
function buildCircleRounds(teamIds) {
  const n = teamIds.length;
  if (n % 2 !== 0 || n < 2) {
    throw new Error('Balanced round-robin requires an even number of teams >= 2');
  }

  const fixed = teamIds[0];
  const rotating = teamIds.slice(1);
  const rounds = [];

  for (let r = 0; r < n - 1; r += 1) {
    const circle = [fixed, ...rotating];
    const pairings = [];
    for (let i = 0; i < n / 2; i += 1) {
      const a = circle[i];
      const b = circle[n - 1 - i];
      // Alternate home/away cleanly across rounds
      const homeFirst = (r + i) % 2 === 0;
      pairings.push(homeFirst ? [a, b] : [b, a]);
    }
    rounds.push(pairings);
    rotating.unshift(rotating.pop());
  }

  return rounds;
}

/**
 * Validates that a generated IPL league schedule is strictly balanced:
 * - 10 franchises
 * - 70 league matches
 * - Exactly 14 matches per franchise
 * - Zero self-matches
 * - Zero duplicate match IDs or duplicate pairings within same leg
 */
function validateLeagueSchedule(fixtures, franchises = IPL_2027_FRANCHISES) {
  const errors = [];
  if (franchises.length !== 10) errors.push(`Expected 10 franchises, got ${franchises.length}`);
  if (fixtures.length !== 70) errors.push(`Expected 70 league fixtures, got ${fixtures.length}`);

  const counts = new Map(franchises.map((f) => [f.teamId, 0]));
  const homeCounts = new Map(franchises.map((f) => [f.teamId, 0]));
  const seenIds = new Set();
  const seenHomeAway = new Set();

  for (const fx of fixtures) {
    if (seenIds.has(fx.matchId)) errors.push(`Duplicate matchId: ${fx.matchId}`);
    seenIds.add(fx.matchId);

    const a = fx.teamA.teamId;
    const b = fx.teamB.teamId;
    if (a === b) errors.push(`Self fixture detected: ${a} vs ${b}`);
    if (!counts.has(a) || !counts.has(b)) errors.push(`Unknown franchise in fixture ${fx.matchId}`);

    const key = `${a}|${b}`;
    if (seenHomeAway.has(key)) {
      errors.push(`Duplicate directed home/away fixture: ${key}`);
    }
    seenHomeAway.add(key);

    counts.set(a, (counts.get(a) || 0) + 1);
    counts.set(b, (counts.get(b) || 0) + 1);
    homeCounts.set(a, (homeCounts.get(a) || 0) + 1);
  }

  for (const [teamId, count] of counts.entries()) {
    if (count !== 14) errors.push(`Team ${teamId} has ${count} matches (expected 14)`);
  }

  return {
    valid: errors.length === 0,
    errors,
    totalMatches: fixtures.length,
    matchesPerTeam: Object.fromEntries(counts),
    homeMatchesPerTeam: Object.fromEntries(homeCounts),
  };
}

/**
 * Generates a balanced 70-match simulated IPL 2027 league schedule:
 * - Leg 1: Full 9-round single round-robin (45 matches — every pair plays once)
 * - Leg 2: Reversed home/away Rounds 1–5 (25 matches — 5 additional matches per team)
 * Total = 70 matches; every franchise plays EXACTLY 14 matches with balanced home/away!
 */
function generateIpl2027SimSchedule({
  franchises = IPL_2027_FRANCHISES,
  startDate = new Date('2027-03-22T14:00:00Z'),
} = {}) {
  const teamIds = franchises.map((f) => f.teamId);
  const teamMap = new Map(franchises.map((f) => [f.teamId, f]));

  const leg1Rounds = buildCircleRounds(teamIds); // 9 rounds × 5 = 45 matches
  const leg2Rounds = leg1Rounds.slice(0, 5).map((round) => round.map(([h, a]) => [a, h])); // 5 rounds × 5 = 25 matches (reversed home/away!)
  const allRounds = [...leg1Rounds, ...leg2Rounds];

  const fixtures = [];
  let matchNum = 1;
  const baseMs = new Date(startDate).getTime();

  for (let rIdx = 0; rIdx < allRounds.length; rIdx += 1) {
    for (const [homeId, awayId] of allRounds[rIdx]) {
      const home = teamMap.get(homeId);
      const away = teamMap.get(awayId);
      const venueInfo = FRANCHISE_VENUES[homeId] || { venue: 'Neutral Stadium', city: 'India' };
      const matchId = `ipl2027-sim-m${String(matchNum).padStart(2, '0')}`;
      const kickoffMs = baseMs + (matchNum - 1) * 12 * 3600 * 1000; // 2 simulated matches/day spacing

      fixtures.push({
        matchId,
        fixtureId: matchId,
        matchNumber: matchNum,
        competitionId: SIM_COMPETITION_ID,
        competitionName: SIM_COMPETITION_NAME,
        competitionType: 'IPL',
        season: SIM_SEASON,
        format: 'T20',
        stage: 'League',
        dataClassification: 'SIMULATED',
        fixtureClassification: 'SIMULATED_FIXTURE',
        label: SIM_LABEL,
        isDemo: true,
        isSimulated: true,
        teamA: {
          teamId: home.teamId,
          name: home.name,
          shortName: home.shortName,
          primaryColor: home.primaryColor,
          logoUrl: null,
        },
        teamB: {
          teamId: away.teamId,
          name: away.name,
          shortName: away.shortName,
          primaryColor: away.primaryColor,
          logoUrl: null,
        },
        venue: venueInfo.venue,
        city: venueInfo.city,
        country: 'India',
        scheduledAt: new Date(kickoffMs),
        status: 'SCHEDULED',
        currentScore: null,
        result: null,
        superOverPlayed: false,
      });
      matchNum += 1;
    }
  }

  const validation = validateLeagueSchedule(fixtures, franchises);
  if (!validation.valid) {
    throw new Error(`Invalid IPL 2027 simulated schedule: ${validation.errors.join('; ')}`);
  }

  return { fixtures, validation };
}

/**
 * Selects an authentic 11-player XI (with >= 5 bowlers) from a franchise's verified IPL 2027 squad.
 * Throws cleanly if a squad is incomplete — NEVER invents players.
 */
function buildLineupFromVerifiedSquad(franchise) {
  const players = Array.isArray(franchise?.players) ? franchise.players : [];
  if (players.length < 11) {
    throw new Error(
      `Incomplete verified squad for ${franchise?.name || 'unknown'}: ${players.length}/11 players`
    );
  }

  const batterPriority = { BATTER: 0, WICKETKEEPER: 1, ALL_ROUNDER: 2, BOWLER: 3 };
  const bowlerPriority = { BOWLER: 0, ALL_ROUNDER: 1 };

  const sortedBatters = [...players].sort(
    (a, b) => (batterPriority[a.role] ?? 4) - (batterPriority[b.role] ?? 4)
  );
  const bowlers = players
    .filter((p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER')
    .sort((a, b) => (bowlerPriority[a.role] ?? 2) - (bowlerPriority[b.role] ?? 2));

  if (bowlers.length < 5) {
    throw new Error(
      `Insufficient bowlers in verified squad for ${franchise.name}: ${bowlers.length}/5`
    );
  }

  // Pick XI ensuring at least 5 bowlers are included
  const chosenNames = new Set();
  const xi = [];
  for (const b of bowlers.slice(0, 5)) {
    xi.push(b);
    chosenNames.add(b.fullName);
  }
  for (const p of sortedBatters) {
    if (xi.length >= 11) break;
    if (!chosenNames.has(p.fullName)) {
      xi.push(p);
      chosenNames.add(p.fullName);
    }
  }
  // Re-order XI in batting order
  xi.sort((a, b) => (batterPriority[a.role] ?? 4) - (batterPriority[b.role] ?? 4));

  return {
    name: franchise.name,
    short: franchise.shortName,
    teamId: franchise.teamId,
    batters: xi.map((p) => p.fullName),
    bowlers: xi
      .filter((p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER')
      .slice(0, 6)
      .map((p) => p.fullName),
  };
}

module.exports = {
  SIM_COMPETITION_ID,
  SIM_COMPETITION_NAME,
  SIM_LABEL,
  SIM_SEASON,
  OFFICIAL_IPL_2027_WINDOW,
  FRANCHISE_VENUES,
  buildCircleRounds,
  validateLeagueSchedule,
  generateIpl2027SimSchedule,
  buildLineupFromVerifiedSquad,
};
