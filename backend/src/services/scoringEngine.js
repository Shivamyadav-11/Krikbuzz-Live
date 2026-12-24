const { getLineups } = require('./matchData');

function formatOvers(legalBalls) {
  const safe = Math.max(0, Number(legalBalls) || 0);
  const completed = Math.floor(safe / 6);
  const rem = safe % 6;
  return `${completed}.${rem}`;
}

function calculateRunRate(runs, legalBalls) {
  const safeBalls = Math.max(0, Number(legalBalls) || 0);
  if (safeBalls === 0) return '0.00';
  return ((Number(runs || 0) / safeBalls) * 6).toFixed(2);
}

function getTeamsForInnings(match, innings) {
  const lineups = getLineups(match);
  if (innings === 1) {
    return {
      battingTeam: match.teams?.teamA || lineups.teamA.name,
      bowlingTeam: match.teams?.teamB || lineups.teamB.name,
      battingXI: lineups.teamA.batters,
      bowlingXI: lineups.teamB.bowlers,
    };
  }
  return {
    battingTeam: match.teams?.teamB || lineups.teamB.name,
    bowlingTeam: match.teams?.teamA || lineups.teamA.name,
    battingXI: lineups.teamB.batters,
    bowlingXI: lineups.teamA.bowlers,
  };
}

function normalizeExtras(extras = {}) {
  const wides = Math.max(0, Number(extras.wides) || 0);
  const noBalls = Math.max(0, Number(extras.noBalls) || 0);
  const byes = Math.max(0, Number(extras.byes) || 0);
  const legByes = Math.max(0, Number(extras.legByes) || 0);
  const total =
    typeof extras.total === 'number' && extras.total >= 0
      ? extras.total
      : wides + noBalls + byes + legByes;
  return { wides, noBalls, byes, legByes, total };
}

function getTotalBallRuns(ball) {
  if (typeof ball.totalBallRuns === 'number') return ball.totalBallRuns;
  const extras = normalizeExtras(ball.extras);
  return Number(ball.runs || 0) + extras.total;
}

function buildDeterministicCommentary(ball, context = {}) {
  const { bowler, batsman, runs = 0, wickets = 0, wicketType, extras = {}, totalRuns } = ball;
  const norm = normalizeExtras(extras);
  const prefix = `${bowler} to ${batsman}`;

  if (wickets > 0) {
    const how = wicketType || 'out';
    const scoreNote =
      typeof totalRuns === 'number' ? ` Team moves to ${totalRuns}/${context.totalWickets ?? ''}.` : '';
    return `WICKET! ${prefix}, ${how}! Big breakthrough for ${context.bowlingTeam || 'the bowling side'}.${scoreNote}`;
  }
  if (norm.wides > 0) {
    const extraTxt = norm.wides > 1 ? `${norm.wides} wides` : 'wide';
    return `${prefix}, called ${extraTxt} by the umpire — ${norm.wides} extra run${norm.wides > 1 ? 's' : ''} added.`;
  }
  if (norm.noBalls > 0) {
    const batTxt = runs > 0 ? ` and ${batsman} scores ${runs} off the bat` : '';
    return `NO BALL! ${prefix}, oversteps the popping crease${batTxt}. Free delivery coming up.`;
  }
  if (norm.byes > 0) {
    return `${prefix}, beats the bat and sneaks away for ${norm.byes} bye${norm.byes > 1 ? 's' : ''}.`;
  }
  if (norm.legByes > 0) {
    return `${prefix}, hits the pad and rolls off for ${norm.legByes} leg bye${norm.legByes > 1 ? 's' : ''}.`;
  }
  if (runs === 6) {
    return `SIX! ${prefix}, launched high and handsome over the boundary rope for a maximum!`;
  }
  if (runs === 4) {
    return `FOUR! ${prefix}, crisp timing finds the gap and races away to the fence!`;
  }
  if (runs === 3) {
    return `${prefix}, pushed into the deep outfield and they sprint hard for three runs.`;
  }
  if (runs === 2) {
    return `${prefix}, well placed into space and the batters come back comfortably for two.`;
  }
  if (runs === 1) {
    return `${prefix}, nudged into the gap for a quick single to rotate the strike.`;
  }
  return `${prefix}, solid delivery and no run scored — dot ball builds pressure.`;
}

function isBowlerWicket(wicketType) {
  if (!wicketType || typeof wicketType !== 'string') return true;
  return !/\b(run[\s-]*out|mankad|retired|obstruct|timed[\s-]*out|hit\s+the\s+ball\s+twice)\b/i.test(
    wicketType
  );
}

function isRunOut(wicketType) {
  if (!wicketType || typeof wicketType !== 'string') return false;
  return /\b(run[\s-]*out|mankad)\b/i.test(wicketType);
}

function getMaxOversPerBowler(maxOvers = 20) {
  const safe = Number(maxOvers) || 20;
  if (safe <= 20) return 4;
  if (safe <= 50) return 10;
  return Infinity;
}

/**
 * Selects the bowler for the current delivery obeying cricket rotation rules:
 * - Same bowler continues within an unfinished over.
 * - Never bowls consecutive overs when another eligible bowler exists.
 * - Respects format bowler cap (4 overs in T20, 10 overs in ODI).
 */
function selectNextBowler(bowlingXI, sortedInningsBalls, completedOvers, legalInCurrentOver, maxOvers = 20) {
  if (!Array.isArray(bowlingXI) || bowlingXI.length === 0) return 'Bowler 1';

  const currentOverNumber = completedOvers + 1;
  if (legalInCurrentOver > 0 || sortedInningsBalls.some((b) => b.over === currentOverNumber)) {
    const curBall = sortedInningsBalls.find((b) => b.over === currentOverNumber);
    if (curBall?.bowler) return curBall.bowler;
  }

  const legalByBowler = new Map();
  let prevOverBowler = null;
  for (const b of sortedInningsBalls) {
    const ext = normalizeExtras(b.extras);
    const isLegal = b.isLegal !== undefined ? Boolean(b.isLegal) : ext.wides === 0 && ext.noBalls === 0;
    if (isLegal && b.bowler) {
      legalByBowler.set(b.bowler, (legalByBowler.get(b.bowler) || 0) + 1);
    }
    if (b.over === completedOvers && b.bowler) {
      prevOverBowler = b.bowler;
    }
  }

  const maxLegalPerBowler = getMaxOversPerBowler(maxOvers) * 6;
  const startIdx = completedOvers % bowlingXI.length;

  // Prefer rotating bowler who didn't bowl previous over and hasn't hit the over cap
  for (let offset = 0; offset < bowlingXI.length; offset += 1) {
    const candidate = bowlingXI[(startIdx + offset) % bowlingXI.length];
    const bowledLegal = legalByBowler.get(candidate) || 0;
    if (candidate !== prevOverBowler && bowledLegal < maxLegalPerBowler) {
      return candidate;
    }
  }

  // Fallback: any bowler under the over cap
  for (let offset = 0; offset < bowlingXI.length; offset += 1) {
    const candidate = bowlingXI[(startIdx + offset) % bowlingXI.length];
    if ((legalByBowler.get(candidate) || 0) < maxLegalPerBowler) {
      return candidate;
    }
  }

  // Last resort (e.g., fewer bowlers configured than required for full innings)
  return bowlingXI[startIdx] || bowlingXI[0];
}

function replayInningsState(match, innings, inningsBalls) {
  const { battingTeam, bowlingTeam, battingXI, bowlingXI } = getTeamsForInnings(match, innings);
  const maxOvers = Number(match.metadata?.maxOvers) || 20;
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
    totalRuns += getTotalBallRuns(b);

    // Rotate strike for odd runs off bat or byes/leg-byes (not wide single penalties)
    const runsThatRotate =
      extras.wides > 0 ? Math.max(0, extras.wides - 1) : batRuns + extras.byes + extras.legByes;

    if (b.wickets > 0) {
      // On run-outs with odd completed runs, batters crossed ends before dismissal
      if (isRunOut(b.wicketType) && runsThatRotate % 2 === 1) {
        [striker, nonStriker] = [nonStriker, striker];
      }
      totalWickets += Number(b.wickets);
      const dismissed = b.dismissedPlayer || b.batsman || striker;
      const replacement =
        totalWickets < 10 ? battingXI[nextBatterIdx] || `Batter ${nextBatterIdx + 1}` : null;
      if (replacement) nextBatterIdx += 1;

      if (dismissed === nonStriker) {
        nonStriker = replacement;
      } else {
        striker = replacement;
      }
    } else if (runsThatRotate % 2 === 1) {
      [striker, nonStriker] = [nonStriker, striker];
    }

    if (isLegal) {
      legalBalls += 1;
      if (legalBalls % 6 === 0 && totalWickets < 10) {
        // End of over swap
        [striker, nonStriker] = [nonStriker, striker];
      }
    }
  }

  const completedOvers = Math.floor(legalBalls / 6);
  const legalInCurrentOver = legalBalls % 6;
  const currentOver = completedOvers + 1;
  const bowler = selectNextBowler(bowlingXI, sorted, completedOvers, legalInCurrentOver, maxOvers);

  return {
    innings,
    battingTeam,
    bowlingTeam,
    battingXI,
    bowlingXI,
    legalBalls,
    completedOvers,
    legalInCurrentOver,
    currentOver,
    oversDisplay: formatOvers(legalBalls),
    runRate: calculateRunRate(totalRuns, legalBalls),
    totalRuns,
    totalWickets,
    striker,
    nonStriker,
    bowler,
    nextBatterIdx,
  };
}

function deriveNextDeliveryContext(match, allBalls = []) {
  const maxOvers = Number(match.metadata?.maxOvers) || 20;
  const sorted = [...allBalls].sort((a, b) => a.seq - b.seq);
  const maxSeq = sorted.length > 0 ? sorted[sorted.length - 1].seq : 0;

  let innings = match.currentInnings || 1;
  const inn1Balls = sorted.filter((b) => b.innings === 1);
  const inn2Balls = sorted.filter((b) => b.innings === 2);

  const inn1State = replayInningsState(match, 1, inn1Balls);
  const inn1Done = inn1State.totalWickets >= 10 || inn1State.completedOvers >= maxOvers;

  if (innings === 1 && inn1Done) {
    innings = 2;
  }

  if (innings === 2) {
    const target = inn1State.totalRuns + 1;
    const inn2State = replayInningsState(match, 2, inn2Balls);
    const inn2Won = inn2State.totalRuns >= target;
    const inn2Done = inn2Won || inn2State.totalWickets >= 10 || inn2State.completedOvers >= maxOvers;
    return {
      ...inn2State,
      maxOvers,
      target,
      nextSeq: maxSeq + 1,
      inn1Runs: inn1State.totalRuns,
      inn1Wickets: inn1State.totalWickets,
      inningsTransitioned: match.currentInnings === 1 && innings === 2,
      matchCompleted: inn2Done,
      resultText: inn2Won
        ? `${inn2State.battingTeam} won by ${10 - inn2State.totalWickets} wickets`
        : inn2Done && inn2State.totalRuns === inn1State.totalRuns
          ? 'Match tied!'
          : inn2Done
            ? `${inn1State.battingTeam} won by ${inn1State.totalRuns - inn2State.totalRuns} runs`
            : null,
    };
  }

  return {
    ...inn1State,
    maxOvers,
    target: null,
    nextSeq: maxSeq + 1,
    inningsTransitioned: false,
    matchCompleted: false,
    resultText: null,
  };
}

function pickRandomOutcome(randomFn = Math.random) {
  const r = randomFn();
  if (r < 0.28) return { kind: 'dot' };
  if (r < 0.56) return { kind: 'runs', runs: 1 };
  if (r < 0.70) return { kind: 'runs', runs: 2 };
  if (r < 0.73) return { kind: 'runs', runs: 3 };
  if (r < 0.84) return { kind: 'runs', runs: 4 };
  if (r < 0.90) return { kind: 'runs', runs: 6 };
  if (r < 0.94) return { kind: 'wide' };
  if (r < 0.96) return { kind: 'noball', runs: randomFn() < 0.35 ? 4 : randomFn() < 0.5 ? 1 : 0 };
  return { kind: 'wicket' };
}

const WICKET_TYPES = ['caught at mid-off', 'bowled', 'lbw', 'caught behind', 'caught at deep mid-wicket'];

function buildDeliveryFromOutcome(context, outcomeInput = null, randomFn = Math.random) {
  const outcome = outcomeInput || pickRandomOutcome(randomFn);

  let runs = 0;
  let wickets = 0;
  let wicketType = null;
  let dismissedPlayer = null;
  let isLegal = true;
  const extras = { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 };

  switch (outcome.kind) {
    case 'dot':
      runs = 0;
      break;
    case 'runs':
      runs = Number(outcome.runs || 0);
      break;
    case 'wide':
      isLegal = false;
      extras.wides = Number(outcome.extraRuns || 1);
      break;
    case 'noball':
      isLegal = false;
      extras.noBalls = 1;
      runs = Number(outcome.runs || 0);
      break;
    case 'bye':
      extras.byes = Number(outcome.runs ?? outcome.extraRuns ?? 1);
      break;
    case 'legbye':
      extras.legByes = Number(outcome.runs ?? outcome.extraRuns ?? 1);
      break;
    case 'wicket':
      wickets = 1;
      wicketType = outcome.wicketType || WICKET_TYPES[Math.floor(randomFn() * WICKET_TYPES.length)];
      dismissedPlayer = outcome.dismissedPlayer || context.striker;
      runs = Number(outcome.runs || 0);
      break;
    default:
      runs = 0;
  }

  extras.total = extras.wides + extras.noBalls + extras.byes + extras.legByes;
  const totalBallRuns = runs + extras.total;

  const newLegalBalls = context.legalBalls + (isLegal ? 1 : 0);
  const ballInOver = isLegal ? context.legalInCurrentOver + 1 : context.legalInCurrentOver;
  const displayOver = isLegal
    ? `${context.completedOvers}.${context.legalInCurrentOver + 1}`
    : `${context.completedOvers}.${context.legalInCurrentOver}`;
  const overCompleted = isLegal && newLegalBalls % 6 === 0;
  const newTotalRuns = context.totalRuns + totalBallRuns;
  const newTotalWickets = context.totalWickets + wickets;

  const inningsEnded =
    newTotalWickets >= 10 ||
    Math.floor(newLegalBalls / 6) >= context.maxOvers ||
    (context.innings === 2 && context.target && newTotalRuns >= context.target);

  const draftBall = {
    matchId: context.matchId,
    seq: context.nextSeq,
    innings: context.innings,
    over: context.currentOver,
    ball: ballInOver,
    displayOver,
    batsman: context.striker,
    nonStriker: context.nonStriker,
    bowler: context.bowler,
    runs,
    totalBallRuns,
    wickets,
    wicketType,
    dismissedPlayer,
    extras,
    isLegal,
    timestamp: new Date(),
  };

  draftBall.commentary = buildDeterministicCommentary(
    { ...draftBall, totalRuns: newTotalRuns },
    { bowlingTeam: context.bowlingTeam, totalWickets: newTotalWickets }
  );

  return {
    ball: draftBall,
    meta: {
      newLegalBalls,
      newTotalRuns,
      newTotalWickets,
      newOversDisplay: formatOvers(newLegalBalls),
      newRunRate: Number(calculateRunRate(newTotalRuns, newLegalBalls)),
      overCompleted,
      completedOverNumber: overCompleted ? context.currentOver : null,
      inningsEnded,
      matchEnded: context.innings === 2 && inningsEnded,
    },
  };
}

function buildInningsScorecard(match, innings, inningsBalls, target = null) {
  const { battingTeam, bowlingTeam } = getTeamsForInnings(match, innings);
  const sorted = [...inningsBalls].sort((a, b) => a.seq - b.seq);

  const battersMap = new Map();
  const bowlersMap = new Map();
  const fallOfWickets = [];
  const oversMap = new Map();

  let totalRuns = 0;
  let totalWickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  const extrasTotal = { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 };

  const ensureBatter = (name) => {
    if (!battersMap.has(name)) {
      battersMap.set(name, {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        status: 'not out',
        isOut: false,
        onStrike: false,
      });
    }
    return battersMap.get(name);
  };

  const ensureBowler = (name) => {
    if (!bowlersMap.has(name)) {
      bowlersMap.set(name, {
        name,
        legalBalls: 0,
        runs: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
      });
    }
    return bowlersMap.get(name);
  };

  for (const b of sorted) {
    const ext = normalizeExtras(b.extras);
    const batRuns = Number(b.runs || 0);
    const ballRuns = getTotalBallRuns(b);
    const isLegal = b.isLegal !== undefined ? Boolean(b.isLegal) : ext.wides === 0 && ext.noBalls === 0;

    totalRuns += ballRuns;
    extrasTotal.wides += ext.wides;
    extrasTotal.noBalls += ext.noBalls;
    extrasTotal.byes += ext.byes;
    extrasTotal.legByes += ext.legByes;
    extrasTotal.total += ext.total;

    if (batRuns === 4) fours += 1;
    if (batRuns === 6) sixes += 1;

    const batter = ensureBatter(b.batsman);
    if (b.nonStriker) ensureBatter(b.nonStriker);
    batter.runs += batRuns;
    if (ext.wides === 0) batter.balls += 1;
    if (batRuns === 4) batter.fours += 1;
    if (batRuns === 6) batter.sixes += 1;

    const bowler = ensureBowler(b.bowler);
    bowler.runs += batRuns + ext.wides + ext.noBalls;
    bowler.wides += ext.wides;
    bowler.noBalls += ext.noBalls;
    if (isLegal) {
      bowler.legalBalls += 1;
      legalBalls += 1;
    }

    if (b.wickets > 0) {
      totalWickets += Number(b.wickets);
      const outName = b.dismissedPlayer || b.batsman;
      const outBatter = ensureBatter(outName);
      outBatter.isOut = true;
      if (isBowlerWicket(b.wicketType)) {
        outBatter.status = b.wicketType ? `${b.wicketType} b ${b.bowler}` : `b ${b.bowler}`;
        bowler.wickets += 1;
      } else {
        outBatter.status = b.wicketType || 'run out';
      }
      fallOfWickets.push({
        wicketNumber: totalWickets,
        score: totalRuns,
        batsman: outName,
        over: b.displayOver || formatOvers(legalBalls),
      });
    }

    if (!oversMap.has(b.over)) {
      oversMap.set(b.over, { over: b.over, runs: 0, wickets: 0, bowler: b.bowler, balls: 0 });
    }
    const ovEntry = oversMap.get(b.over);
    ovEntry.runs += ballRuns;
    ovEntry.wickets += Number(b.wickets || 0);
    if (isLegal) ovEntry.balls += 1;
  }

  const liveState = replayInningsState(match, innings, sorted);

  const batting = Array.from(battersMap.values()).map((bat) => ({
    ...bat,
    onStrike: !bat.isOut && bat.name === liveState.striker,
    strikeRate: bat.balls > 0 ? ((bat.runs / bat.balls) * 100).toFixed(1) : '0.0',
  }));

  const currentBatters = batting.filter((b) => !b.isOut && (b.name === liveState.striker || b.name === liveState.nonStriker));

  const bowling = Array.from(bowlersMap.values()).map((bw) => ({
    name: bw.name,
    legalBalls: bw.legalBalls,
    overs: formatOvers(bw.legalBalls),
    runs: bw.runs,
    wickets: bw.wickets,
    wides: bw.wides,
    noBalls: bw.noBalls,
    economy: calculateRunRate(bw.runs, bw.legalBalls),
  }));

  const currentBowler = bowling.find((bw) => bw.name === liveState.bowler) || bowling[bowling.length - 1] || null;

  const overSummaries = Array.from(oversMap.values()).sort((a, b) => a.over - b.over);
  const lastCompletedOver =
    overSummaries.filter((o) => o.balls >= 6).slice(-1)[0] || overSummaries.slice(-1)[0] || null;

  const maxOvers = Number(match.metadata?.maxOvers) || 20;
  const isComplete =
    totalWickets >= 10 ||
    Math.floor(legalBalls / 6) >= maxOvers ||
    (innings === 2 && target != null && totalRuns >= target);

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs: totalRuns,
    wickets: totalWickets,
    legalBalls,
    oversDisplay: formatOvers(legalBalls),
    runRate: calculateRunRate(totalRuns, legalBalls),
    extras: extrasTotal,
    fours,
    sixes,
    batting,
    bowling,
    currentBatters,
    currentBowler,
    fallOfWickets,
    overSummaries,
    lastOver: lastCompletedOver,
    target,
    isComplete,
  };
}

function computeMatchScorecard(match, allBalls = []) {
  const sorted = [...allBalls].sort((a, b) => a.seq - b.seq);
  const inn1Balls = sorted.filter((b) => b.innings === 1);
  const inn2Balls = sorted.filter((b) => b.innings === 2);

  const innings = [];
  if (inn1Balls.length > 0 || (match.currentInnings || 1) === 1) {
    innings.push(buildInningsScorecard(match, 1, inn1Balls, null));
  }
  if (inn2Balls.length > 0 || (match.currentInnings || 1) === 2) {
    const target = innings[0] ? innings[0].runs + 1 : match.target || null;
    innings.push(buildInningsScorecard(match, 2, inn2Balls, target));
  }

  const currentInn = innings.find((i) => i.innings === (match.currentInnings || 1)) || innings[innings.length - 1];

  const currentCycle = Number(match.cycle || match.metadata?.cycle || 1);
  const currentCycleSummaries = (match.inningsSummaries || [])
    .filter((s) => Number(s.cycle || 1) === currentCycle)
    .sort((a, b) => a.innings - b.innings);

  return {
    matchId: match.matchId,
    match: {
      ...match,
      score: currentInn ? currentInn.runs : match.score,
      wickets: currentInn ? currentInn.wickets : match.wickets,
      metadata: {
        ...(match.metadata || {}),
        oversDisplay: currentInn ? currentInn.oversDisplay : '0.0',
        runRate: currentInn ? Number(currentInn.runRate) : 0,
      },
    },
    innings,
    inningsSummaries: currentCycleSummaries,
  };
}

module.exports = {
  formatOvers,
  calculateRunRate,
  normalizeExtras,
  getTotalBallRuns,
  getTeamsForInnings,
  isBowlerWicket,
  isRunOut,
  getMaxOversPerBowler,
  selectNextBowler,
  buildDeterministicCommentary,
  replayInningsState,
  deriveNextDeliveryContext,
  buildDeliveryFromOutcome,
  buildInningsScorecard,
  computeMatchScorecard,
};
