const Match = require('../models/Match');
const Ball = require('../models/Ball');
const { getModelsForMatchId, getSimModels, isDedicatedSimDbActive } = require('../services/iplSimDb');
const { AppError } = require('../middleware/errorHandler');
const { computeMatchScorecard } = require('../services/scoringEngine');
const { computeTestMatchScorecard } = require('../services/testMatchEngine');
const {
  calculateWinProbability,
  saveWinProbabilitySnapshot,
  getWinProbabilityHistory,
} = require('../services/winProbabilityService');
const simulator = require('../services/simulator');

const { SIMULATED_LABEL } = require('../services/demoTeamsService');

function sanitizeMatch(match) {
  if (!match) return null;
  const copy = { ...match };
  const isDemoMatch = copy.isDemo !== false && copy.sourceType !== 'REAL';

  if (copy.metadata) {
    const { lineups, customLineups, pendingDemoTeams, ...restMeta } = copy.metadata;
    copy.metadata = {
      ...restMeta,
      ...(isDemoMatch ? { disclaimer: SIMULATED_LABEL } : {}),
    };
    if (pendingDemoTeams) {
      const { requestedBy: _omitEmail, ...safePending } = pendingDemoTeams;
      copy.metadata.pendingDemoTeams = safePending;
    }
  } else if (isDemoMatch) {
    copy.metadata = { disclaimer: SIMULATED_LABEL };
  }

  if (isDemoMatch) {
    copy.disclaimer = SIMULATED_LABEL;
    // Never expose official logos for simulated demo matches
    delete copy.logoUrl;
    if (copy.teams) {
      const { teamALogo: _a, teamBLogo: _b, ...safeTeams } = copy.teams;
      copy.teams = safeTeams;
    }
  }

  return copy;
}

async function listMatches(req, res, next) {
  try {
    const query = {};
    if (req.query.category === 'ipl' || req.query.excludeDemo === 'true' || req.query.public === 'true') {
      // Exclude generic demo dummy matches and internal simulation state document
      query.matchId = { $nin: ['demo', 'ind-aus-t20', 'ipl-2027-sim-state'] };
    }
    if (req.query.category === 'ipl') {
      query['metadata.competitionType'] = 'IPL';
    }
    if (req.query.status) {
      query.status = String(req.query.status).toUpperCase();
    }
    let matches = [];
    if (req.query.category === 'ipl' && isDedicatedSimDbActive()) {
      const sim = getSimModels();
      if (sim?.Match) {
        matches = await sim.Match.find(query).sort({ createdAt: 1 }).lean();
      }
    } else {
      matches = await Match.find(query).sort({ createdAt: 1 }).lean();
    }
    return res.status(200).json({
      matches: matches.map(sanitizeMatch),
    });
  } catch (err) {
    return next(err);
  }
}

async function getMatch(req, res, next) {
  try {
    const { Match: TargetMatch } = getModelsForMatchId(req.params.id);
    const match = await TargetMatch.findOne({ matchId: req.params.id }).lean();
    if (!match) {
      throw new AppError(404, `Match "${req.params.id}" not found`);
    }
    return res.status(200).json({ match: sanitizeMatch(match) });
  } catch (err) {
    return next(err);
  }
}

async function getMatchBalls(req, res, next) {
  try {
    const matchId = req.params.id;
    const rawSince = req.query.since;
    const since = rawSince !== undefined ? Number(rawSince) : 0;

    if (!Number.isFinite(since) || since < 0) {
      throw new AppError(400, 'since query parameter must be a non-negative number');
    }

    // Replay across ALL cycles with NO hard cap
    const { Ball: TargetBall } = getModelsForMatchId(matchId);
    const balls = await TargetBall.find({
      matchId,
      seq: { $gt: since },
    })
      .sort({ seq: 1 })
      .lean();

    return res.status(200).json({
      balls: balls.map((b) => ({
        type: 'ball',
        cycle: b.cycle || 1,
        seq: b.seq,
        matchId: b.matchId,
        innings: b.innings,
        over: b.over,
        ball: b.ball,
        displayOver: b.displayOver,
        batsman: b.batsman,
        nonStriker: b.nonStriker,
        bowler: b.bowler,
        runs: b.runs,
        totalBallRuns: b.totalBallRuns,
        wickets: b.wickets,
        isWicket: b.wickets > 0,
        wicketType: b.wicketType,
        dismissedPlayer: b.dismissedPlayer,
        extras: b.extras,
        isLegal: b.isLegal,
        commentary: b.commentary,
        aiEnhanced: Boolean(b.aiEnhanced),
        timestamp: b.timestamp,
      })),
    });
  } catch (err) {
    return next(err);
  }
}

async function getScorecard(req, res, next) {
  try {
    const matchId = req.params.id;
    const { Match: TargetMatch, Ball: TargetBall } = getModelsForMatchId(matchId);
    const match = await TargetMatch.findOne({ matchId }).lean();
    if (!match) {
      throw new AppError(404, `Match "${matchId}" not found`);
    }
    const currentCycle = match.cycle || match.metadata?.cycle || 1;
    const balls = await TargetBall.find((TargetBall.buildCycleFilter || Ball.buildCycleFilter)(matchId, currentCycle))
      .sort({ seq: 1 })
      .lean();
    const scorecard =
      String(match.format || '').toUpperCase() === 'TEST'
        ? computeTestMatchScorecard(match, balls)
        : computeMatchScorecard(match, balls);
    scorecard.match = sanitizeMatch(scorecard.match);
    return res.status(200).json(scorecard);
  } catch (err) {
    return next(err);
  }
}

async function getInningsSummary(req, res, next) {
  try {
    const matchId = req.params.id;
    const { Match: TargetMatch, Ball: TargetBall } = getModelsForMatchId(matchId);
    const match = await TargetMatch.findOne({ matchId }).lean();
    if (!match) {
      throw new AppError(404, `Match "${matchId}" not found`);
    }

    const currentCycle = Number(match.cycle || match.metadata?.cycle || 1);
    let summaries = (match.inningsSummaries || [])
      .filter((s) => Number(s.cycle || 1) === currentCycle)
      .sort((a, b) => a.innings - b.innings);

    // Safeguard: never return a summary for an innings that has not actually ended
    if (summaries.length > 0) {
      const balls = await TargetBall.find((TargetBall.buildCycleFilter || Ball.buildCycleFilter)(matchId, currentCycle))
        .sort({ seq: 1 })
        .lean();
      const scorecard = computeMatchScorecard(match, balls);
      const completedInnings = new Set(
        scorecard.innings.filter((i) => i.isComplete).map((i) => i.innings)
      );
      summaries = summaries.filter((s) => completedInnings.has(Number(s.innings)));
    }

    return res.status(200).json({ matchId, cycle: currentCycle, summaries });
  } catch (err) {
    return next(err);
  }
}

async function simulateMatch(req, res, next) {
  try {
    const matchId = req.params.id;
    const { action = 'step', outcome = null } = req.body || {};

    const match = await Match.findOne({ matchId }).lean();
    if (!match) {
      throw new AppError(404, `Match "${matchId}" not found`);
    }
    if (!simulator.isAllowedDemoMatch(matchId, match)) {
      throw new AppError(403, 'Demo simulator cannot run on real-world fixtures');
    }

    if (action === 'start' || action === 'resume') {
      const match = await simulator.setMatchActive(matchId, true);
      return res.status(200).json({
        message: `Simulator started for match "${matchId}"`,
        match: sanitizeMatch(match),
        running: simulator.isRunning(matchId),
      });
    }

    if (action === 'pause' || action === 'stop') {
      const match = await simulator.setMatchActive(matchId, false);
      return res.status(200).json({
        message: `Simulator paused for match "${matchId}"`,
        match: sanitizeMatch(match),
        running: simulator.isRunning(matchId),
      });
    }

    if (action === 'reset') {
      const match = await simulator.resetMatch(matchId);
      return res.status(200).json({
        message: `Match "${matchId}" has been reset`,
        match: sanitizeMatch(match),
      });
    }

    const result = await simulator.simulateBall(matchId, outcome);
    if (!result) {
      return res.status(200).json({
        message: 'Simulation tick skipped (match completed or delivery already in flight)',
      });
    }

    return res.status(200).json({
      message: 'Simulated 1 delivery successfully',
      ball: result.ball,
      match: sanitizeMatch(result.match),
    });
  } catch (err) {
    return next(err);
  }
}

async function getWinProbability(req, res, next) {
  try {
    const matchId = req.params.id;
    const { Match: TargetMatch, Ball: TargetBall } = getModelsForMatchId(matchId);
    const match = await TargetMatch.findOne({ matchId }).lean();
    if (!match) {
      throw new AppError(404, `Match "${matchId}" not found`);
    }

    const historyLimit = req.query.limit ? Number(req.query.limit) : 120;
    const history = await getWinProbabilityHistory(matchId, historyLimit);
    const latestSnap = history.length > 0 ? history[history.length - 1] : null;
    const lastSeq = Number(match.metadata?.lastSeq || 0);

    // Avoid redundant recalculation if stored snapshot already matches latest seq
    let current = latestSnap;
    if (!current || current.seq < lastSeq) {
      const currentCycle = match.cycle || match.metadata?.cycle || 1;
      const balls = await TargetBall.find((TargetBall.buildCycleFilter || Ball.buildCycleFilter)(matchId, currentCycle))
        .sort({ seq: 1 })
        .lean();
      current = calculateWinProbability(match, balls);
      const saved = await saveWinProbabilitySnapshot(current);
      if (saved) {
        history.push(saved);
        current = saved;
      }
    }

    return res.status(200).json({
      matchId,
      current,
      history,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listMatches,
  getMatch,
  getMatchBalls,
  getScorecard,
  getInningsSummary,
  getWinProbability,
  simulateMatch,
};
