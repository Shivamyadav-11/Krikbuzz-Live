const {
  formatOvers,
  calculateRunRate,
  normalizeExtras,
  getTotalBallRuns,
  selectNextBowler,
  buildDeliveryFromOutcome,
} = require('./scoringEngine');

const TEST_OVERS_PER_DAY = 90;
const TEST_MAX_DAYS = 5;
const TEST_MAX_OVERS = TEST_OVERS_PER_DAY * TEST_MAX_DAYS; // 450 overs
const DEFAULT_FOLLOW_ON_MARGIN = 200;
const DEFAULT_DECLARATION_OVERS = 110;
const DEFAULT_DECLARATION_RUNS = 420;

function ordinalInnings(n) {
  if (n === 1) return '1st';
  if (n === 2) return '2nd';
  if (n === 3) return '3rd';
  return `${n}th`;
}

function getDayAndSession(totalLegalBallsSoFar, oversPerDay = TEST_OVERS_PER_DAY, maxDays = TEST_MAX_DAYS) {
  const safePerDay = Math.max(1, Number(oversPerDay) || TEST_OVERS_PER_DAY);
  const completedOvers = Math.floor(Math.max(0, totalLegalBallsSoFar) / 6);
  const day = Math.min(maxDays, Math.floor(completedOvers / safePerDay) + 1);
  const overInDay = completedOvers % safePerDay;
  const sessionSize = safePerDay / 3;
  let session = 'Morning Session';
  if (overInDay >= sessionSize * 2) session = 'Evening Session';
  else if (overInDay >= sessionSize) session = 'Afternoon Session';
  return {
    day,
    session,
    overInDay,
    totalCompletedOvers: completedOvers,
    maxTestOvers: safePerDay * maxDays,
  };
}

function getInningsTeams(match, inningsNum, followOn = false) {
  const teamAName = match.teams?.teamA || 'Team A';
  const teamBName = match.teams?.teamB || 'Team B';
  const lineupA = match.metadata?.lineups?.teamA || { batters: [], bowlers: [] };
  const lineupB = match.metadata?.lineups?.teamB || { batters: [], bowlers: [] };

  let battingTeam = teamAName;
  let bowlingTeam = teamBName;
  let battingXI = lineupA.batters || [];
  let bowlingXI = lineupB.bowlers || [];

  if (inningsNum === 2) {
    battingTeam = teamBName;
    bowlingTeam = teamAName;
    battingXI = lineupB.batters || [];
    bowlingXI = lineupA.bowlers || [];
  } else if (inningsNum === 3) {
    if (followOn) {
      battingTeam = teamBName;
      bowlingTeam = teamAName;
      battingXI = lineupB.batters || [];
      bowlingXI = lineupA.bowlers || [];
    } else {
      battingTeam = teamAName;
      bowlingTeam = teamBName;
      battingXI = lineupA.batters || [];
      bowlingXI = lineupB.bowlers || [];
    }
  } else if (inningsNum === 4) {
    if (followOn) {
      battingTeam = teamAName;
      bowlingTeam = teamBName;
      battingXI = lineupA.batters || [];
      bowlingXI = lineupB.bowlers || [];
    } else {
      battingTeam = teamBName;
      bowlingTeam = teamAName;
      battingXI = lineupB.batters || [];
      bowlingXI = lineupA.bowlers || [];
    }
  }

  return { battingTeam, bowlingTeam, battingXI, bowlingXI };
}

function replayTestInnings(match, inningsNum, inningsBalls, followOn = false) {
  const { battingTeam, bowlingTeam, battingXI, bowlingXI } = getInningsTeams(match, inningsNum, followOn);
  const sorted = [...inningsBalls].sort((a, b) => a.seq - b.seq);

  let legalBalls = 0;
  let totalRuns = 0;
  let totalWickets = 0;
  let striker = battingXI[0] || 'Batter 1';
  let nonStriker = battingXI[1] || 'Batter 2';
  let nextBatterIdx = 2;

  for (const b of sorted) {
    const extras = normalizeExtras(b.extras);
    const batRuns = Number(b.runs || 0);
    const isLegal = b.isLegal !== undefined ? Boolean(b.isLegal) : extras.wides === 0 && extras.noBalls === 0;
    const wkt = Number(b.wickets || 0) > 0;
    totalRuns += getTotalBallRuns(b);

    if (b.batsman && b.batsman !== striker && battingXI.includes(b.batsman)) {
      if (b.batsman === nonStriker) [striker, nonStriker] = [nonStriker, striker];
    }

    if (isLegal) legalBalls += 1;

    if (wkt) {
      totalWickets += 1;
      const runOutNonStriker = b.dismissedBatter && b.dismissedBatter === nonStriker;
      if (totalWickets < 10) {
        const incoming = battingXI[nextBatterIdx] || `Batter ${nextBatterIdx + 1}`;
        nextBatterIdx += 1;
        if (runOutNonStriker) nonStriker = incoming;
        else striker = incoming;
      }
    }

    const rotatedRuns = batRuns + extras.byes + extras.legByes;
    if (rotatedRuns % 2 === 1) [striker, nonStriker] = [nonStriker, striker];
    if (isLegal && legalBalls % 6 === 0) [striker, nonStriker] = [nonStriker, striker];
  }

  const completedOvers = Math.floor(legalBalls / 6);
  const legalInCurrentOver = legalBalls % 6;
  // Pass maxOvers=999 so scoringEngine applies unlimited Test bowler over rule
  const bowler = selectNextBowler(bowlingXI, sorted, completedOvers, legalInCurrentOver, 999);

  return {
    innings: inningsNum,
    battingTeam,
    bowlingTeam,
    striker,
    nonStriker,
    bowler,
    legalBalls,
    completedOvers,
    legalInCurrentOver,
    currentOver: completedOvers + 1,
    totalRuns,
    totalWickets,
    oversDisplay: formatOvers(legalBalls),
    runRate: calculateRunRate(totalRuns, legalBalls),
  };
}

function computeTestMatchScorecard(match, allBalls = [], options = {}) {
  const followOn = Boolean(options.followOn ?? match.metadata?.followOn);
  const declaredInnings = new Set(options.declaredInnings || match.metadata?.declaredInnings || []);
  const oversPerDay = Number(options.oversPerDay || match.metadata?.oversPerDay) || TEST_OVERS_PER_DAY;
  const maxDays = Number(options.maxDays || match.metadata?.maxDays) || TEST_MAX_DAYS;
  const sorted = [...allBalls].sort((a, b) => a.seq - b.seq);

  const byInnings = new Map();
  for (const b of sorted) {
    const inn = Number(b.innings || 1);
    if (!byInnings.has(inn)) byInnings.set(inn, []);
    byInnings.get(inn).push(b);
  }

  const inningsNums = Array.from(byInnings.keys()).sort((a, b) => a - b);
  const inningsCards = [];
  let totalLegalAll = 0;

  for (const inn of inningsNums) {
    const balls = byInnings.get(inn) || [];
    const { battingTeam, bowlingTeam } = getInningsTeams(match, inn, followOn);
    const battingMap = new Map();
    const bowlingMap = new Map();
    const extrasTotals = { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 };
    const fallOfWickets = [];
    let runs = 0;
    let wickets = 0;
    let legalBalls = 0;

    for (const b of balls) {
      const ext = normalizeExtras(b.extras);
      const batRuns = Number(b.runs || 0);
      const ballTotal = getTotalBallRuns(b);
      const isLegal = b.isLegal !== undefined ? Boolean(b.isLegal) : ext.wides === 0 && ext.noBalls === 0;
      runs += ballTotal;
      if (isLegal) {
        legalBalls += 1;
        totalLegalAll += 1;
      }

      extrasTotals.wides += ext.wides;
      extrasTotals.noBalls += ext.noBalls;
      extrasTotals.byes += ext.byes;
      extrasTotals.legByes += ext.legByes;
      extrasTotals.total += ext.wides + ext.noBalls + ext.byes + ext.legByes;

      if (!battingMap.has(b.batsman)) {
        battingMap.set(b.batsman, { name: b.batsman, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false, status: 'not out' });
      }
      const bat = battingMap.get(b.batsman);
      bat.runs += batRuns;
      if (ext.wides === 0) bat.balls += 1;
      if (batRuns === 4) bat.fours += 1;
      if (batRuns === 6) bat.sixes += 1;

      if (!bowlingMap.has(b.bowler)) {
        bowlingMap.set(b.bowler, { name: b.bowler, legalBalls: 0, runs: 0, wickets: 0, wides: 0, noBalls: 0 });
      }
      const bw = bowlingMap.get(b.bowler);
      if (isLegal) bw.legalBalls += 1;
      bw.runs += batRuns + ext.wides + ext.noBalls;
      bw.wides += ext.wides;
      bw.noBalls += ext.noBalls;

      if (Number(b.wickets || 0) > 0) {
        wickets += 1;
        const outName = b.dismissedBatter || b.batsman;
        if (!battingMap.has(outName)) {
          battingMap.set(outName, { name: outName, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false, status: 'not out' });
        }
        const outRec = battingMap.get(outName);
        outRec.isOut = true;
        outRec.status = b.wicketType || 'out';
        if (!/\brun[\s-]*out\b/i.test(String(b.wicketType || ''))) bw.wickets += 1;
        fallOfWickets.push({
          wicket: wickets,
          score: runs,
          batter: outName,
          over: b.displayOver || formatOvers(legalBalls),
        });
      }
    }

    const batting = Array.from(battingMap.values()).map((b) => ({
      ...b,
      strikeRate: b.balls > 0 ? ((b.runs * 100) / b.balls).toFixed(1) : '0.0',
    }));
    const bowling = Array.from(bowlingMap.values()).map((bw) => ({
      ...bw,
      overs: formatOvers(bw.legalBalls),
      economy: bw.legalBalls > 0 ? ((bw.runs * 6) / bw.legalBalls).toFixed(2) : '0.00',
    }));

    const declared = declaredInnings.has(inn);
    inningsCards.push({
      innings: inn,
      label: `${ordinalInnings(inn)} Innings`,
      battingTeam,
      bowlingTeam,
      runs,
      wickets,
      declared,
      scoreDisplay: `${runs}/${wickets}${declared ? 'd' : ''}`,
      oversDisplay: formatOvers(legalBalls),
      runRate: calculateRunRate(runs, legalBalls),
      extras: extrasTotals,
      batting,
      bowling,
      fallOfWickets,
    });
  }

  const totals = new Map();
  const teamAName = match.teams?.teamA || 'Team A';
  const teamBName = match.teams?.teamB || 'Team B';
  totals.set(teamAName, 0);
  totals.set(teamBName, 0);
  for (const ic of inningsCards) {
    totals.set(ic.battingTeam, (totals.get(ic.battingTeam) || 0) + ic.runs);
  }

  const daySession = getDayAndSession(totalLegalAll, oversPerDay, maxDays);
  const currentInn = inningsCards[inningsCards.length - 1] || null;
  let statusText = '';
  let lead = null;
  let deficit = null;
  let target = match.target || null;

  if (currentInn) {
    const batTotal = totals.get(currentInn.battingTeam) || 0;
    const bowlTotal = totals.get(currentInn.bowlingTeam) || 0;
    if (currentInn.innings === 1) {
      statusText = `${currentInn.battingTeam} batting • Day ${daySession.day}, ${daySession.session}`;
    } else if (currentInn.innings === 2 || currentInn.innings === 3) {
      const diff = batTotal - bowlTotal;
      if (diff > 0) {
        lead = diff;
        statusText = `${currentInn.battingTeam} lead by ${diff} run${diff === 1 ? '' : 's'}${followOn && currentInn.innings === 3 ? ' (Follow-on)' : ''}`;
      } else if (diff < 0) {
        deficit = Math.abs(diff);
        statusText = `${currentInn.battingTeam} trail by ${deficit} run${deficit === 1 ? '' : 's'}${followOn && currentInn.innings === 3 ? ' (Follow-on)' : ''}`;
      } else {
        statusText = 'Scores level';
      }
    } else if (currentInn.innings === 4 && target) {
      const needed = Math.max(0, target - currentInn.runs);
      deficit = needed;
      statusText = needed === 0
        ? `${currentInn.battingTeam} reached target ${target}`
        : `${currentInn.battingTeam} need ${needed} run${needed === 1 ? '' : 's'} to win (Target ${target})`;
    }
  }

  return {
    match,
    innings: inningsCards,
    teamTotals: { [teamAName]: totals.get(teamAName) || 0, [teamBName]: totals.get(teamBName) || 0 },
    followOn,
    declaredInnings: Array.from(declaredInnings),
    day: daySession.day,
    session: daySession.session,
    totalLegalBalls: totalLegalAll,
    lead,
    deficit,
    target,
    statusText,
  };
}

/**
 * Evaluates full Test cricket match state before generating the next delivery:
 * - Supports all 4 innings, all-out, declarations, follow-on, innings victory,
 *   4th-innings target chase, win by runs, win by wickets, tie, and draw.
 */
function deriveNextTestContext(match, allBalls = [], options = {}) {
  const followOnMargin = Number(options.followOnMargin ?? match.metadata?.followOnMargin ?? DEFAULT_FOLLOW_ON_MARGIN);
  const oversPerDay = Number(options.oversPerDay ?? match.metadata?.oversPerDay ?? TEST_OVERS_PER_DAY);
  const maxDays = Number(options.maxDays ?? match.metadata?.maxDays ?? TEST_MAX_DAYS);
  const maxTestOvers = oversPerDay * maxDays;
  const declarationOvers = Number(options.declarationOvers ?? match.metadata?.declarationOvers ?? DEFAULT_DECLARATION_OVERS);
  const declarationRuns = Number(options.declarationRuns ?? match.metadata?.declarationRuns ?? DEFAULT_DECLARATION_RUNS);
  const enforceFollowOnRule = options.enforceFollowOn !== false;

  const teamAName = match.teams?.teamA || 'Team A';
  const teamBName = match.teams?.teamB || 'Team B';
  let followOn = Boolean(options.followOn ?? match.metadata?.followOn);
  const declaredSet = new Set(options.declaredInnings || match.metadata?.declaredInnings || []);

  const sorted = [...allBalls].sort((a, b) => a.seq - b.seq);
  const nextSeq = sorted.length > 0 ? Math.max(...sorted.map((b) => Number(b.seq || 0))) + 1 : 1;
  const totalLegalAll = sorted.filter((b) => {
    const ext = normalizeExtras(b.extras);
    return b.isLegal !== undefined ? Boolean(b.isLegal) : ext.wides === 0 && ext.noBalls === 0;
  }).length;

  const byInn = { 1: [], 2: [], 3: [], 4: [] };
  for (const b of sorted) {
    const k = Number(b.innings || 1);
    if (byInn[k]) byInn[k].push(b);
  }

  const s1 = replayTestInnings(match, 1, byInn[1], followOn);
  const s2 = replayTestInnings(match, 2, byInn[2], followOn);
  const s3 = replayTestInnings(match, 3, byInn[3], followOn);
  const s4 = replayTestInnings(match, 4, byInn[4], followOn);

  const shouldDeclare = (innState, isInn3Lead = false) => {
    if (declaredSet.has(innState.innings)) return true;
    if (innState.totalWickets >= 10) return false;
    if (innState.innings === 1 || innState.innings === 2) {
      return innState.completedOvers >= declarationOvers || innState.totalRuns >= declarationRuns;
    }
    if (innState.innings === 3) {
      const leadNow = isInn3Lead ? (s1.totalRuns + innState.totalRuns) - s2.totalRuns : 0;
      return (
        innState.completedOvers >= declarationOvers ||
        innState.totalRuns >= declarationRuns ||
        (!followOn && leadNow >= 320 && innState.completedOvers >= 45)
      );
    }
    return false;
  };

  // Draw check when 5 days (maxTestOvers) expire before completion
  const timeExpired = Math.floor(totalLegalAll / 6) >= maxTestOvers;

  // Evaluate Innings 1
  let newlyDeclared = null;
  let followOnTriggered = false;
  const inn1AllOut = s1.totalWickets >= 10;
  const inn1Declared = !inn1AllOut && shouldDeclare(s1);
  const inn1Done = inn1AllOut || inn1Declared;
  if (inn1Declared && !declaredSet.has(1)) {
    declaredSet.add(1);
    newlyDeclared = 1;
  }

  if (!inn1Done) {
    if (timeExpired) {
      return { matchCompleted: true, outcome: { resultType: 'DRAW', winnerName: null, description: 'Match drawn (time expired)' }, followOn, declaredInnings: Array.from(declaredSet) };
    }
    return {
      matchCompleted: false,
      inningsTransitioned: false,
      newlyDeclared,
      followOn,
      followOnTriggered: false,
      declaredInnings: Array.from(declaredSet),
      nextSeq,
      target: null,
      maxOvers: 999,
      ...s1,
      daySession: getDayAndSession(totalLegalAll, oversPerDay, maxDays),
    };
  }

  // Evaluate Innings 2
  const inn2AllOut = s2.totalWickets >= 10;
  const inn2Declared = !inn2AllOut && shouldDeclare(s2);
  const inn2Done = inn2AllOut || inn2Declared;
  if (inn2Declared && !declaredSet.has(2)) {
    declaredSet.add(2);
    newlyDeclared = 2;
  }

  if (!inn2Done) {
    if (timeExpired) {
      return { matchCompleted: true, outcome: { resultType: 'DRAW', winnerName: null, description: 'Match drawn (time expired)' }, followOn, declaredInnings: Array.from(declaredSet) };
    }
    return {
      matchCompleted: false,
      inningsTransitioned: byInn[2].length === 0,
      newlyDeclared,
      followOn,
      followOnTriggered: false,
      declaredInnings: Array.from(declaredSet),
      nextSeq,
      target: null,
      maxOvers: 999,
      ...s2,
      daySession: getDayAndSession(totalLegalAll, oversPerDay, maxDays),
    };
  }

  // Check follow-on eligibility immediately after Innings 2 completes
  if (byInn[3].length === 0 && !followOn && enforceFollowOnRule) {
    if (s1.totalRuns - s2.totalRuns >= followOnMargin) {
      followOn = true;
      followOnTriggered = true;
    }
  }

  // Re-evaluate s3/s4 with final followOn state
  const st3 = replayTestInnings(match, 3, byInn[3], followOn);
  const st4 = replayTestInnings(match, 4, byInn[4], followOn);

  const inn3AllOut = st3.totalWickets >= 10;
  const inn3Declared = !inn3AllOut && shouldDeclare(st3, !followOn);
  const inn3Done = inn3AllOut || inn3Declared;
  if (inn3Declared && !declaredSet.has(3)) {
    declaredSet.add(3);
    newlyDeclared = 3;
  }

  if (!inn3Done) {
    if (timeExpired) {
      return { matchCompleted: true, outcome: { resultType: 'DRAW', winnerName: null, description: 'Match drawn (time expired)' }, followOn, declaredInnings: Array.from(declaredSet) };
    }
    return {
      matchCompleted: false,
      inningsTransitioned: byInn[3].length === 0,
      newlyDeclared,
      followOn,
      followOnTriggered,
      declaredInnings: Array.from(declaredSet),
      nextSeq,
      target: null,
      maxOvers: 999,
      ...st3,
      daySession: getDayAndSession(totalLegalAll, oversPerDay, maxDays),
    };
  }

  // Innings victory check if follow-on was enforced and teamB still trails teamA's 1st innings
  if (followOn) {
    const teamBCombined = s2.totalRuns + st3.totalRuns;
    if (teamBCombined < s1.totalRuns) {
      const margin = s1.totalRuns - teamBCombined;
      return {
        matchCompleted: true,
        outcome: {
          resultType: 'WIN_BY_INNINGS',
          winnerName: teamAName,
          margin,
          description: `${teamAName} won by an innings and ${margin} run${margin === 1 ? '' : 's'}`,
        },
        followOn,
        declaredInnings: Array.from(declaredSet),
      };
    }
    // Equal after follow-on -> teamA needs 1 run to win (Target 1)
  }

  // Target calculation for 4th innings
  const chasingTeam = followOn ? teamAName : teamBName;
  const defendingTeam = followOn ? teamBName : teamAName;
  const target = followOn
    ? (s2.totalRuns + st3.totalRuns) - s1.totalRuns + 1
    : (s1.totalRuns + st3.totalRuns) - s2.totalRuns + 1;

  // Rare case: defending team somehow finished behind (target <= 0) -> chasing team wins immediately
  if (target <= 0) {
    return {
      matchCompleted: true,
      outcome: {
        resultType: 'WIN_BY_WICKETS',
        winnerName: chasingTeam,
        description: `${chasingTeam} won by 10 wickets`,
      },
      followOn,
      declaredInnings: Array.from(declaredSet),
    };
  }

  // Evaluate Innings 4
  if (st4.totalRuns >= target) {
    const wktsLeft = Math.max(0, 10 - st4.totalWickets);
    return {
      matchCompleted: true,
      outcome: {
        resultType: 'WIN_BY_WICKETS',
        winnerName: chasingTeam,
        margin: wktsLeft,
        description: `${chasingTeam} won by ${wktsLeft} wicket${wktsLeft === 1 ? '' : 's'}`,
      },
      followOn,
      declaredInnings: Array.from(declaredSet),
    };
  }

  if (st4.totalWickets >= 10) {
    if (st4.totalRuns === target - 1) {
      return {
        matchCompleted: true,
        outcome: {
          resultType: 'TIE',
          winnerName: null,
          description: 'Match tied',
        },
        followOn,
        declaredInnings: Array.from(declaredSet),
      };
    }
    const runMargin = target - 1 - st4.totalRuns;
    return {
      matchCompleted: true,
      outcome: {
        resultType: 'WIN_BY_RUNS',
        winnerName: defendingTeam,
        margin: runMargin,
        description: `${defendingTeam} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`,
      },
      followOn,
      declaredInnings: Array.from(declaredSet),
    };
  }

  if (timeExpired) {
    return {
      matchCompleted: true,
      outcome: {
        resultType: 'DRAW',
        winnerName: null,
        description: 'Match drawn (5 days completed)',
      },
      followOn,
      declaredInnings: Array.from(declaredSet),
    };
  }

  return {
    matchCompleted: false,
    inningsTransitioned: byInn[4].length === 0,
    newlyDeclared,
    followOn,
    followOnTriggered: false,
    declaredInnings: Array.from(declaredSet),
    nextSeq,
    target,
    maxOvers: 999,
    ...st4,
    daySession: getDayAndSession(totalLegalAll, oversPerDay, maxDays),
  };
}

/**
 * Generates a single Test delivery reusing the existing scoringEngine.buildDeliveryFromOutcome
 * with authentic slightly more patient Test scoring weights.
 */
function buildTestDelivery(ctx, randomFn = Math.random) {
  const roll = randomFn();
  // Test-realistic outcome distribution (more dots/singles, fewer reckless slogs)
  let forcedOutcome;
  if (roll < 0.42) forcedOutcome = { kind: 'dot' };
  else if (roll < 0.62) forcedOutcome = { kind: 'runs', runs: 1 };
  else if (roll < 0.72) forcedOutcome = { kind: 'runs', runs: 2 };
  else if (roll < 0.75) forcedOutcome = { kind: 'runs', runs: 3 };
  else if (roll < 0.87) forcedOutcome = { kind: 'runs', runs: 4 };
  else if (roll < 0.895) forcedOutcome = { kind: 'runs', runs: 6 };
  else if (roll < 0.925) forcedOutcome = { kind: 'wide' };
  else if (roll < 0.945) forcedOutcome = { kind: 'noball', runs: 0 };
  else if (roll < 0.955) forcedOutcome = { kind: 'bye', runs: 1 };
  else forcedOutcome = { kind: 'wicket' };

  return buildDeliveryFromOutcome({ ...ctx, maxOvers: 999 }, forcedOutcome, randomFn);
}

module.exports = {
  TEST_OVERS_PER_DAY,
  TEST_MAX_DAYS,
  TEST_MAX_OVERS,
  DEFAULT_FOLLOW_ON_MARGIN,
  DEFAULT_DECLARATION_OVERS,
  DEFAULT_DECLARATION_RUNS,
  getDayAndSession,
  getInningsTeams,
  replayTestInnings,
  computeTestMatchScorecard,
  deriveNextTestContext,
  buildTestDelivery,
};
