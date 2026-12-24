const WinProbability = require('../models/WinProbability');
const { formatOvers, getTotalBallRuns, normalizeExtras } = require('./scoringEngine');

const FORMAT_PROFILES = {
  T20: {
    name: 'T20',
    maxOvers: 20,
    maxWickets: 10,
    parRate: 8.2,
    powerplayEnd: 6,
    middleEnd: 15,
    momentumWindow: 12,
    firstInnScale: 34,
    chaseRrrWeight: 0.44,
    chaseWicketWeight: 0.36,
    chaseMomentumWeight: 0.12,
  },
  ODI: {
    name: 'ODI',
    maxOvers: 50,
    maxWickets: 10,
    parRate: 5.5,
    powerplayEnd: 10,
    middleEnd: 40,
    momentumWindow: 18,
    firstInnScale: 58,
    chaseRrrWeight: 0.56,
    chaseWicketWeight: 0.4,
    chaseMomentumWeight: 0.1,
  },
  TEST: {
    name: 'Test',
    maxOvers: 90,
    maxWickets: 10,
    parRate: 3.2,
    powerplayEnd: 15,
    middleEnd: 60,
    momentumWindow: 24,
    firstInnScale: 105,
    chaseRrrWeight: 0.42,
    chaseWicketWeight: 0.44,
    chaseMomentumWeight: 0.08,
  },
  SUPER_OVER: {
    name: 'Super Over',
    maxOvers: 1,
    maxWickets: 2,
    parRate: 11.0,
    powerplayEnd: 1,
    middleEnd: 1,
    momentumWindow: 6,
    firstInnScale: 7.5,
    chaseRrrWeight: 0.32,
    chaseWicketWeight: 0.55,
    chaseMomentumWeight: 0.14,
  },
};

function sigmoid(z) {
  const clamped = Math.max(-12, Math.min(12, z));
  return 1 / (1 + Math.exp(-clamped));
}

function normalizeFormat(rawFormat, isSuperOver) {
  if (isSuperOver) return 'SUPER_OVER';
  const f = String(rawFormat || 'T20').trim().toUpperCase();
  if (f.includes('ODI') || f.includes('50')) return 'ODI';
  if (f.includes('TEST')) return 'TEST';
  return 'T20';
}

function toBalancedPercentages(rawTeamAPct, { allowExtremes = false } = {}) {
  const safeRaw = Number.isFinite(rawTeamAPct) ? rawTeamAPct : 50;
  const minBound = allowExtremes ? 0 : 2;
  const maxBound = allowExtremes ? 100 : 98;
  const teamAProbability = Math.min(maxBound, Math.max(minBound, Math.round(safeRaw)));
  const teamBProbability = 100 - teamAProbability;
  return { teamAProbability, teamBProbability };
}

function detectPhase({ profile, completedOvers, legalBalls, status, isSuperOver, innings }) {
  if (status === 'COMPLETED') return 'Match Complete';
  if (status === 'TIED') return 'Match Tied';
  if (status === 'INNINGS_BREAK') return 'Innings Break';
  if (isSuperOver) return 'Super Over';
  if (legalBalls === 0 && innings === 1) return 'Pre-Match';
  if (profile.name === 'Test') return 'Test Session';
  const overInProgress = completedOvers + 1;
  if (overInProgress <= profile.powerplayEnd) return 'Powerplay';
  if (overInProgress <= profile.middleEnd) return 'Middle Overs';
  return 'Death Overs';
}

function extractInningsMetrics(balls, windowSize) {
  const sorted = [...balls].sort((a, b) => (a.seq || 0) - (b.seq || 0));
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  let partnershipRuns = 0;
  let partnershipBalls = 0;

  for (const b of sorted) {
    const ext = normalizeExtras(b.extras);
    const total = getTotalBallRuns(b);
    const isLegal =
      b.isLegal !== undefined ? Boolean(b.isLegal) : ext.wides === 0 && ext.noBalls === 0;
    const batRuns = Number(b.runs || 0);

    runs += total;
    if (batRuns === 4) fours += 1;
    if (batRuns === 6) sixes += 1;

    if (b.wickets > 0) {
      wickets += Number(b.wickets);
      partnershipRuns = 0;
      partnershipBalls = 0;
    } else {
      partnershipRuns += total;
      if (isLegal) partnershipBalls += 1;
    }

    if (isLegal) legalBalls += 1;
  }

  const recentSlice = sorted.slice(-Math.max(1, windowSize));
  let recentRuns = 0;
  let recentWickets = 0;
  let recentLegalBalls = 0;
  let recentDots = 0;

  for (const b of recentSlice) {
    const ext = normalizeExtras(b.extras);
    const total = getTotalBallRuns(b);
    const isLegal =
      b.isLegal !== undefined ? Boolean(b.isLegal) : ext.wides === 0 && ext.noBalls === 0;
    recentRuns += total;
    recentWickets += Number(b.wickets || 0);
    if (isLegal) {
      recentLegalBalls += 1;
      if (total === 0) recentDots += 1;
    }
  }

  const currentRunRate = legalBalls > 0 ? (runs / legalBalls) * 6 : 0;
  const recentRunRate = recentLegalBalls > 0 ? (recentRuns / recentLegalBalls) * 6 : currentRunRate;
  const completedOvers = Math.floor(legalBalls / 6);
  const ballInOver = legalBalls % 6;

  return {
    runs,
    wickets,
    legalBalls,
    completedOvers,
    ballInOver,
    oversDisplay: formatOvers(legalBalls),
    fours,
    sixes,
    partnershipRuns,
    partnershipBalls,
    currentRunRate,
    recentRuns,
    recentWickets,
    recentLegalBalls,
    recentDots,
    recentRunRate,
    lastSeq: sorted.length > 0 ? Number(sorted[sorted.length - 1].seq || 0) : 0,
  };
}

function buildDeterministicInsight(payload) {
  const {
    teamAName,
    teamBName,
    teamAProbability,
    teamBProbability,
    phase,
    factors,
  } = payload;

  if (phase === 'Unavailable') {
    return 'Win probability is temporarily unavailable due to incomplete match data.';
  }
  if (phase === 'Match Tied') {
    return `${teamAName} and ${teamBName} are level at 50% each after a tied contest.`;
  }
  if (phase === 'Match Complete') {
    if (teamAProbability === 100) return `${teamAName} won the match (100% probability).`;
    if (teamBProbability === 100) return `${teamBName} won the match (100% probability).`;
    return `${teamAName} and ${teamBName} finished level at 50% each.`;
  }
  if (phase === 'Pre-Match') {
    return `Both ${teamAName} and ${teamBName} start even at 50% each before the first ball.`;
  }

  const leader =
    teamAProbability > teamBProbability
      ? teamAName
      : teamBProbability > teamAProbability
        ? teamBName
        : null;
  const leaderPct = Math.max(teamAProbability, teamBProbability);

  if (!leader) {
    return `It is dead even (50%–50%) during the ${phase} with ${factors.battingTeam} at ${factors.score}/${factors.wickets} (${factors.oversDisplay} ov).`;
  }

  if (factors.innings === 2 && factors.target != null) {
    const rrrNote =
      factors.requiredRunRate != null
        ? `a required rate of ${factors.requiredRunRate.toFixed(2)}`
        : 'the target pressure';
    const momentumNote =
      factors.recentWickets >= 2
        ? `and ${factors.recentWickets} recent wicket(s) shifting momentum`
        : factors.partnershipRuns >= 20
          ? `and a steady ${factors.partnershipRuns}-run partnership`
          : `with ${factors.wicketsRemaining} wicket(s) in hand`;
    return `${leader} currently has a ${leaderPct}% estimated chance of winning in the ${phase} with ${rrrNote} ${momentumNote}.`;
  }

  const rateNote = `CRR ${factors.currentRunRate.toFixed(2)} vs ${factors.format} par ${factors.parRate.toFixed(1)}`;
  const wicketNote =
    factors.wickets >= 3
      ? `${factors.wickets} wickets down`
      : `${factors.wicketsRemaining} wicket(s) in hand`;
  return `${leader} currently holds a ${leaderPct}% estimated win probability (${rateNote}, ${wicketNote} in ${phase}).`;
}

function buildStateKey(result) {
  return [
    result.innings,
    result.over,
    result.ball,
    result.isSuperOver ? 'SO' : 'REG',
    result.seq,
    result.phase,
  ].join(':');
}

function detectWinnerFromResult(match, teamAName, teamBName) {
  const resText = String(match?.metadata?.result || '').toLowerCase();
  if (!resText) return null;
  if (resText.includes('tied') || resText.includes('tie')) return 'TIE';
  const aLow = teamAName.toLowerCase();
  const bLow = teamBName.toLowerCase();
  if (resText.includes(aLow)) return 'A';
  if (resText.includes(bLow)) return 'B';
  return null;
}

/**
 * Deterministic, cricket-aware live win probability engine.
 * Probabilities always return integers in [0, 100] summing to exactly 100.
 */
function calculateWinProbability(match, balls = []) {
  if (!match || !match.teams || !match.teams.teamA || !match.teams.teamB) {
    const fallback = {
      matchId: match?.matchId || 'unknown',
      seq: 0,
      innings: 1,
      over: 1,
      ball: 0,
      displayOver: '0.0',
      isSuperOver: false,
      teamAName: match?.teams?.teamA || 'Team A',
      teamBName: match?.teams?.teamB || 'Team B',
      teamAProbability: 50,
      teamBProbability: 50,
      favoredTeam: 'Even',
      phase: 'Unavailable',
      situation: 'Insufficient match data',
      factors: {},
      insightSource: 'deterministic',
      timestamp: new Date().toISOString(),
    };
    fallback.insight = buildDeterministicInsight(fallback);
    fallback.stateKey = 'unavailable:0';
    return fallback;
  }

  const teamAName = match.teams.teamA;
  const teamBName = match.teams.teamB;
  const safeBalls = Array.isArray(balls) ? balls : [];

  const isSuperOver = Boolean(
    match.metadata?.isSuperOver ||
      safeBalls.some((b) => b.isSuperOver) ||
      Number(match.currentInnings) >= 3
  );
  const formatKey = normalizeFormat(match.format, isSuperOver);
  const profile = FORMAT_PROFILES[formatKey];
  const maxOvers = isSuperOver
    ? 1
    : Math.max(1, Number(match.metadata?.maxOvers) || profile.maxOvers);
  const maxLegalBalls = maxOvers * 6;
  const maxWickets = profile.maxWickets;

  const inn1Balls = safeBalls.filter((b) => (isSuperOver ? b.innings >= 3 && b.innings % 2 === 1 : b.innings === 1));
  const inn2Balls = safeBalls.filter((b) => (isSuperOver ? b.innings >= 4 && b.innings % 2 === 0 : b.innings === 2));

  const currentInnings = isSuperOver
    ? inn2Balls.length > 0 || Number(match.currentInnings) % 2 === 0
      ? 2
      : 1
    : Number(match.currentInnings) === 2 || inn2Balls.length > 0
      ? 2
      : 1;

  const inn1 = extractInningsMetrics(inn1Balls, profile.momentumWindow);
  const inn2 = extractInningsMetrics(inn2Balls, profile.momentumWindow);
  const activeInn = currentInnings === 2 ? inn2 : inn1;
  const battingIsTeamA = currentInnings === 1;
  const battingTeam = battingIsTeamA ? teamAName : teamBName;
  const bowlingTeam = battingIsTeamA ? teamBName : teamAName;

  const totalSeq =
    safeBalls.length > 0
      ? Math.max(...safeBalls.map((b) => Number(b.seq || 0)))
      : Number(match.metadata?.lastSeq || 0);

  const target =
    currentInnings === 2
      ? Number(match.target) || (inn1Balls.length > 0 ? inn1.runs + 1 : null)
      : null;
  const runsRequired = target != null ? Math.max(0, target - activeInn.runs) : null;
  const ballsRemaining = Math.max(0, maxLegalBalls - activeInn.legalBalls);
  const oversRemaining = Number((ballsRemaining / 6).toFixed(1));
  const wicketsRemaining = Math.max(0, maxWickets - activeInn.wickets);
  const requiredRunRate =
    target != null && ballsRemaining > 0 && runsRequired > 0
      ? Number(((runsRequired / ballsRemaining) * 6).toFixed(2))
      : target != null && runsRequired === 0
        ? 0
        : null;

  let status = String(match.status || 'LIVE').toUpperCase();
  if (match.metadata?.result && /tie/i.test(match.metadata.result)) {
    status = 'TIED';
  }

  let phase = detectPhase({
    profile,
    completedOvers: activeInn.completedOvers,
    legalBalls: activeInn.legalBalls,
    status,
    isSuperOver,
    innings: currentInnings,
  });

  let teamAPctRaw = 50;
  let allowExtremes = false;
  let situation = '';

  // 1. Handle explicitly completed / tied matches
  if (status === 'COMPLETED' || status === 'TIED') {
    allowExtremes = true;
    const winner = status === 'TIED' ? 'TIE' : detectWinnerFromResult(match, teamAName, teamBName);
    if (winner === 'A') {
      teamAPctRaw = 100;
      situation = match.metadata?.result || `${teamAName} won`;
    } else if (winner === 'B') {
      teamAPctRaw = 0;
      situation = match.metadata?.result || `${teamBName} won`;
    } else if (winner === 'TIE') {
      teamAPctRaw = 50;
      phase = 'Match Tied';
      situation = match.metadata?.result || 'Match tied';
    } else if (currentInnings === 2 && target != null) {
      if (inn2.runs >= target) {
        teamAPctRaw = battingIsTeamA ? 100 : 0;
        situation = `${battingTeam} won by ${wicketsRemaining} wicket(s)`;
      } else if (inn2.runs === target - 1) {
        teamAPctRaw = 50;
        phase = 'Match Tied';
        situation = 'Match tied!';
      } else {
        teamAPctRaw = battingIsTeamA ? 0 : 100;
        situation = `${bowlingTeam} won by ${target - 1 - inn2.runs} run(s)`;
      }
    } else {
      teamAPctRaw = 50;
      situation = match.metadata?.result || 'Match completed';
    }
  }
  // 2. Check mathematical completion in 2nd innings even if status hasn't flipped yet
  else if (currentInnings === 2 && target != null && inn2.runs >= target) {
    allowExtremes = true;
    phase = 'Match Complete';
    teamAPctRaw = battingIsTeamA ? 100 : 0;
    situation = `${battingTeam} chased down ${target} with ${wicketsRemaining} wicket(s) left`;
  } else if (
    currentInnings === 2 &&
    target != null &&
    (ballsRemaining === 0 || wicketsRemaining === 0)
  ) {
    allowExtremes = true;
    if (inn2.runs === target - 1) {
      phase = 'Match Tied';
      teamAPctRaw = 50;
      situation = 'Match tied — Super Over pending';
    } else {
      phase = 'Match Complete';
      teamAPctRaw = battingIsTeamA ? 0 : 100;
      situation = `${bowlingTeam} won by ${target - 1 - inn2.runs} run(s)`;
    }
  }
  // 3. Pre-match (no deliveries bowled yet)
  else if (safeBalls.length === 0) {
    teamAPctRaw = 50;
    phase = isSuperOver ? 'Super Over' : 'Pre-Match';
    situation = `Match about to begin (${profile.name})`;
  }
  // 4. Innings break
  else if (status === 'INNINGS_BREAK') {
    const parTotal = profile.parRate * maxOvers;
    const diff = inn1.runs - parTotal;
    teamAPctRaw = sigmoid(diff / profile.firstInnScale) * 100;
    situation = `Innings break: ${teamBName} need ${inn1.runs + 1} runs in ${maxOvers} overs`;
  }
  // 5. 1st Innings Live (or Test 1st innings)
  else if (currentInnings === 1) {
    const parTotal = profile.parRate * maxOvers;
    const progress = Math.min(1, activeInn.legalBalls / maxLegalBalls);
    const wicketFraction = wicketsRemaining / maxWickets;
    // Resource retention curve: early wickets disproportionately lower projected score
    const resourceFactor = Math.pow(wicketFraction, 0.58);

    const expectedRateRemaining =
      profile.parRate * (0.45 + 0.65 * resourceFactor) +
      Math.max(-2.5, Math.min(3.5, activeInn.currentRunRate - profile.parRate)) *
        (0.18 + 0.42 * progress);

    const projectedScore =
      activeInn.runs + Math.max(0, (ballsRemaining / 6) * expectedRateRemaining);

    // Recent momentum adjustment (runs vs par + recent wickets)
    const momentumRateDiff = activeInn.recentRunRate - profile.parRate;
    const wicketShock = activeInn.recentWickets * (profile.name === 'Super Over' ? 3.5 : 5.5);
    const partnershipLift = Math.min(12, activeInn.partnershipRuns * 0.14);

    // Weight early fluctuations softly, growing confidence as innings develops
    const effectiveScale = profile.firstInnScale * (1.28 - 0.38 * progress);
    const z =
      (projectedScore - parTotal + momentumRateDiff * 1.4 - wicketShock + partnershipLift) /
      Math.max(4, effectiveScale);

    // Smooth 1st innings range [5, 95] until chase starts
    teamAPctRaw = Math.min(95, Math.max(5, sigmoid(z) * 100));
    situation = isSuperOver
      ? `Super Over: ${battingTeam} ${activeInn.runs}/${activeInn.wickets} (${activeInn.oversDisplay})`
      : `${phase}: ${battingTeam} ${activeInn.runs}/${activeInn.wickets} (${activeInn.oversDisplay} ov, CRR ${activeInn.currentRunRate.toFixed(2)})`;
  }
  // 6. 2nd Innings Run Chase Live (including Super Over chase)
  else {
    const rrr = requiredRunRate ?? 0;
    const progress = Math.min(1, activeInn.legalBalls / maxLegalBalls);
    const wicketsFraction = wicketsRemaining / maxWickets;
    const ballsFraction = ballsRemaining / maxLegalBalls;

    // Rate pressure sharpens dramatically in death overs / low remaining balls
    const urgencyFactor = 0.8 + 0.9 * progress;
    const rateTerm = (profile.parRate - rrr) * profile.chaseRrrWeight * urgencyFactor;

    // Wicket cushion relative to balls left (DLS-inspired nonlinear adjustment)
    const expectedWicketsLeft = Math.max(0.15, Math.pow(ballsFraction, 0.72));
    const wicketTerm = (wicketsFraction - expectedWicketsLeft * 0.75) * 4.2 * profile.chaseWicketWeight * 2;

    // Recent momentum: batting scoring faster than RRR lifts chase chances; wickets hurt
    const momentumTerm =
      (activeInn.recentRunRate - rrr) * profile.chaseMomentumWeight -
      activeInn.recentWickets * (isSuperOver ? 1.1 : 0.42);

    // Partnership stability bonus when chasing team holds wickets
    const partnershipTerm =
      activeInn.partnershipRuns >= 15 ? Math.min(0.65, activeInn.partnershipRuns * 0.012) : 0;

    // Test match specific lead/deficit adjustment
    const testBonus =
      profile.name === 'Test' && runsRequired != null
        ? (150 - runsRequired) / 260
        : 0;

    const chaseProb = sigmoid(rateTerm + wicketTerm + momentumTerm + partnershipTerm + testBonus) * 100;
    teamAPctRaw = battingIsTeamA ? chaseProb : 100 - chaseProb;

    situation = isSuperOver
      ? `Super Over Chase: ${battingTeam} need ${runsRequired} off ${ballsRemaining} ball(s)`
      : `${battingTeam} need ${runsRequired} off ${ballsRemaining} ball(s) (RRR ${rrr.toFixed(2)})`;
  }

  const { teamAProbability, teamBProbability } = toBalancedPercentages(teamAPctRaw, {
    allowExtremes,
  });

  const favoredTeam =
    teamAProbability > teamBProbability
      ? teamAName
      : teamBProbability > teamAProbability
        ? teamBName
        : 'Even';

  const factors = {
    format: profile.name,
    innings: currentInnings,
    battingTeam,
    bowlingTeam,
    score: activeInn.runs,
    wickets: activeInn.wickets,
    wicketsRemaining,
    oversDisplay: activeInn.oversDisplay,
    oversRemaining,
    ballsRemaining,
    target,
    runsRequired,
    currentRunRate: Number(activeInn.currentRunRate.toFixed(2)),
    requiredRunRate,
    parRate: profile.parRate,
    recentRuns: activeInn.recentRuns,
    recentWickets: activeInn.recentWickets,
    recentDots: activeInn.recentDots,
    recentRunRate: Number(activeInn.recentRunRate.toFixed(2)),
    partnershipRuns: activeInn.partnershipRuns,
    partnershipBalls: activeInn.partnershipBalls,
  };

  const result = {
    matchId: match.matchId,
    seq: totalSeq,
    innings: currentInnings,
    over: activeInn.completedOvers + (activeInn.ballInOver > 0 ? 1 : 0) || 1,
    ball: activeInn.ballInOver,
    displayOver: activeInn.oversDisplay,
    isSuperOver,
    teamAName,
    teamBName,
    teamAProbability,
    teamBProbability,
    favoredTeam,
    phase,
    situation,
    factors,
    insightSource: 'deterministic',
    timestamp: new Date().toISOString(),
  };

  result.insight = buildDeterministicInsight(result);
  result.stateKey = buildStateKey(result);
  return result;
}

/**
 * Persists a snapshot only if the match state / probabilities meaningfully changed.
 * Prevents duplicate MongoDB records for identical states.
 */
async function saveWinProbabilitySnapshot(snapshot) {
  if (!snapshot || !snapshot.matchId || !snapshot.stateKey) return null;

  const existing = await WinProbability.findOne({
    matchId: snapshot.matchId,
    stateKey: snapshot.stateKey,
  }).lean();
  if (existing) return null;

  const latest = await WinProbability.findOne({ matchId: snapshot.matchId })
    .sort({ seq: -1, timestamp: -1 })
    .lean();

  if (
    latest &&
    latest.innings === snapshot.innings &&
    latest.over === snapshot.over &&
    latest.ball === snapshot.ball &&
    latest.teamAProbability === snapshot.teamAProbability &&
    latest.teamBProbability === snapshot.teamBProbability &&
    latest.phase === snapshot.phase &&
    latest.situation === snapshot.situation
  ) {
    return null;
  }

  try {
    const created = await WinProbability.create(snapshot);
    return created.toObject();
  } catch (err) {
    if (err?.code === 11000) return null; // Concurrent duplicate guard
    throw err;
  }
}

async function getWinProbabilityHistory(matchId, limit = 120) {
  const safeLimit = Math.min(300, Math.max(1, Number(limit) || 120));
  const rows = await WinProbability.find({ matchId })
    .sort({ seq: -1 })
    .limit(safeLimit)
    .lean();
  return rows.reverse();
}

module.exports = {
  FORMAT_PROFILES,
  calculateWinProbability,
  buildDeterministicInsight,
  saveWinProbabilitySnapshot,
  getWinProbabilityHistory,
  toBalancedPercentages,
};
