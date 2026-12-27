const Prediction = require('../models/Prediction');
const Ball = require('../models/Ball');
const Match = require('../models/Match');
const User = require('../models/User');
const { AppError } = require('../middleware/errorHandler');
const { getTotalBallRuns } = require('./scoringEngine');
const { getModelsForMatchId, isDedicatedSimDbActive, getSimModels } = require('./iplSimDb');

const VALID_BUCKETS = ['0-5', '6-10', '11+'];

function getBucketForRuns(runs) {
  const safe = Number(runs) || 0;
  if (safe <= 5) return '0-5';
  if (safe <= 10) return '6-10';
  return '11+';
}

function calculatePredictionPoints(predictedBucket, actualRuns) {
  const actualBucket = getBucketForRuns(actualRuns);
  const predIdx = VALID_BUCKETS.indexOf(predictedBucket);
  const actualIdx = VALID_BUCKETS.indexOf(actualBucket);

  if (predIdx === -1 || actualIdx === -1) return 0;
  const diff = Math.abs(predIdx - actualIdx);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

/**
 * Determine the single currently open over (next over that has not started/locked).
 * Returns null when match is completed or all overs in the current innings are locked.
 */
async function getOpenPredictionWindow(match) {
  if (!match || match.status === 'COMPLETED') {
    return null;
  }
  const currentCycle = match.cycle || match.metadata?.cycle || 1;
  const currentInnings = match.currentInnings || 1;
  const maxOvers = Number(match.metadata?.maxOvers) || 20;

  // Check atomic lockedOver marker on Match (scoped to current cycle & innings)
  let lockedOverNum = 0;
  if (
    match.lockedOver &&
    Number(match.lockedOver.cycle || 1) === currentCycle &&
    Number(match.lockedOver.innings || 1) === currentInnings
  ) {
    lockedOverNum = Math.max(0, Number(match.lockedOver.over || 0));
  }

  // Also check persisted balls in case of legacy docs before lockedOver existed
  const { Ball: TargetBall } = getModelsForMatchId(match.matchId);
  const buildFilter = TargetBall.buildCycleFilter || Ball.buildCycleFilter;
  const latestBall = await TargetBall.findOne({
    ...buildFilter(match.matchId, currentCycle),
    innings: currentInnings,
  })
    .sort({ over: -1 })
    .select({ over: 1 })
    .lean();
  const ballLockedOver = latestBall ? Number(latestBall.over) : 0;

  const effectiveLockedOver = Math.max(lockedOverNum, ballLockedOver);
  const nextOpenOver = effectiveLockedOver + 1;

  if (nextOpenOver > maxOvers) {
    return null;
  }

  return {
    cycle: currentCycle,
    innings: currentInnings,
    over: nextOpenOver,
    lockedOver: effectiveLockedOver,
    maxOvers,
  };
}

async function submitPrediction({ userId, matchId, innings, over, bucket }) {
  if (!VALID_BUCKETS.includes(bucket)) {
    throw new AppError(400, `Invalid bucket. Must be one of: ${VALID_BUCKETS.join(', ')}`);
  }
  const innNum = Number(innings);
  const overNum = Number(over);
  if (!Number.isInteger(innNum) || innNum < 1 || innNum > 2) {
    throw new AppError(400, 'innings must be 1 or 2');
  }
  if (!Number.isInteger(overNum) || overNum < 1) {
    throw new AppError(400, 'over must be a positive integer (1-indexed)');
  }

  const { Match: TargetMatch, Prediction: TargetPrediction } = getModelsForMatchId(matchId);
  const match = await TargetMatch.findOne({ matchId }).lean();
  if (!match) {
    throw new AppError(404, `Match "${matchId}" not found`);
  }

  const maxOvers = Number(match.metadata?.maxOvers) || 20;
  if (overNum > maxOvers) {
    throw new AppError(400, `over cannot exceed ${maxOvers} for this match`);
  }

  if (match.status === 'COMPLETED') {
    throw new AppError(409, 'Predictions are closed because the match has completed');
  }

  const openWindow = await getOpenPredictionWindow(match);
  if (!openWindow) {
    throw new AppError(409, 'No upcoming over is currently open for predictions');
  }

  if (innNum !== openWindow.innings) {
    throw new AppError(
      409,
      `Only Innings ${openWindow.innings}, Over ${openWindow.over} is currently open for predictions`
    );
  }

  if (overNum < openWindow.over) {
    throw new AppError(
      409,
      `Over ${overNum} of innings ${innNum} is already locked or started`
    );
  }

  if (overNum > openWindow.over) {
    throw new AppError(
      409,
      `Too early: only the next unstarted over (Over ${openWindow.over}) is open for predictions`
    );
  }

  const duplicate = await TargetPrediction.findOne({
    userId,
    matchId,
    cycle: openWindow.cycle,
    innings: innNum,
    over: overNum,
  }).lean();
  if (duplicate) {
    throw new AppError(
      409,
      `You have already submitted a prediction for cycle ${openWindow.cycle}, innings ${innNum}, over ${overNum}`
    );
  }

  try {
    const prediction = await TargetPrediction.create({
      userId,
      matchId,
      cycle: openWindow.cycle,
      innings: innNum,
      over: overNum,
      bucket,
      points: 0,
      status: 'PENDING',
    });
    return prediction.toObject();
  } catch (err) {
    if (err && err.code === 11000) {
      throw new AppError(
        409,
        `You have already submitted a prediction for cycle ${openWindow.cycle}, innings ${innNum}, over ${overNum}`
      );
    }
    throw err;
  }
}

async function scoreOverPredictions(matchId, innings, over, cycleOverride = null) {
  const { Match: TargetMatch, Ball: TargetBall, Prediction: TargetPrediction } =
    getModelsForMatchId(matchId);
  const buildFilter = TargetBall.buildCycleFilter || Ball.buildCycleFilter;
  let targetCycle = cycleOverride;
  if (targetCycle == null) {
    const match = await TargetMatch.findOne({ matchId }).select({ cycle: 1, metadata: 1 }).lean();
    targetCycle = match?.cycle || match?.metadata?.cycle || 1;
  }

  const pendingFilter =
    targetCycle === 1
      ? { matchId, innings, over, status: 'PENDING', $or: [{ cycle: 1 }, { cycle: { $exists: false } }] }
      : { matchId, cycle: targetCycle, innings, over, status: 'PENDING' };

  const pending = await TargetPrediction.find(pendingFilter).lean();
  if (pending.length === 0) {
    return { scoredCount: 0, actualRuns: null, leaderboard: null };
  }

  const overBalls = await TargetBall.find({
    ...buildFilter(matchId, targetCycle),
    innings,
    over,
  }).lean();
  const actualRuns = overBalls.reduce((sum, b) => sum + getTotalBallRuns(b), 0);
  const now = new Date();
  let scoredCount = 0;

  for (const pred of pending) {
    const points = calculatePredictionPoints(pred.bucket, actualRuns);
    // Conditional update guarantees scoring happens strictly once even under concurrency
    const res = await TargetPrediction.updateOne(
      { _id: pred._id, status: 'PENDING' },
      {
        $set: {
          points,
          actualRuns,
          status: 'SCORED',
          scoredAt: now,
        },
      }
    );
    if (res.modifiedCount === 1) scoredCount += 1;
  }

  const leaderboard = await getLeaderboard(matchId);
  return { scoredCount, actualRuns, leaderboard };
}

/**
 * Rescore any missed PENDING predictions on server startup (e.g. crash before over scoring ran).
 */
async function rescorePendingForModels({ Prediction: PredModel, Ball: BallModel, Match: MatchModel }) {
  const buildFilter = BallModel.buildCycleFilter || Ball.buildCycleFilter;
  const groups = await PredModel.aggregate([
    { $match: { status: 'PENDING' } },
    {
      $group: {
        _id: {
          matchId: '$matchId',
          cycle: { $ifNull: ['$cycle', 1] },
          innings: '$innings',
          over: '$over',
        },
      },
    },
  ]);

  let totalScored = 0;
  for (const g of groups) {
    const { matchId, cycle, innings, over } = g._id;
    const cycleFilter = buildFilter(matchId, cycle);

    // Check if the over completed (6 legal balls) OR a later over/innings/cycle started
    const legalBallsInOver = await BallModel.countDocuments({
      ...cycleFilter,
      innings,
      over,
      isLegal: true,
    });
    const laterBallExists = await BallModel.exists({
      ...cycleFilter,
      $or: [{ innings: { $gt: innings } }, { innings, over: { $gt: over } }],
    });
    const match = await MatchModel.findOne({ matchId }).select({ cycle: 1, status: 1 }).lean();
    const cycleEnded = match && ((match.cycle || 1) > cycle || match.status === 'COMPLETED');

    if (legalBallsInOver >= 6 || laterBallExists || cycleEnded) {
      const res = await scoreOverPredictions(matchId, innings, over, cycle);
      totalScored += res.scoredCount;
    }
  }
  return totalScored;
}

async function rescorePendingPredictions() {
  let totalScored = await rescorePendingForModels({ Prediction, Ball, Match });
  if (isDedicatedSimDbActive()) {
    const sim = getSimModels();
    if (sim?.Prediction) {
      totalScored += await rescorePendingForModels(sim);
    }
  }
  if (totalScored > 0) {
    console.log(`[PREDICTIONS] Rescored ${totalScored} missed PENDING prediction(s) on startup`);
  }
  return totalScored;
}

async function getUserPredictions(userId, matchId) {
  const { Prediction: TargetPrediction } = getModelsForMatchId(matchId);
  return TargetPrediction.find({ userId, matchId })
    .sort({ cycle: -1, innings: -1, over: -1 })
    .lean();
}

async function getLeaderboard(matchId) {
  const { Prediction: TargetPrediction, dedicated } = getModelsForMatchId(matchId);
  const rows = await TargetPrediction.aggregate([
    { $match: { matchId } },
    {
      $group: {
        _id: '$userId',
        totalPoints: { $sum: '$points' },
        totalPredictions: { $sum: 1 },
        scoredPredictions: {
          $sum: { $cond: [{ $eq: ['$status', 'SCORED'] }, 1, 0] },
        },
        correctPredictions: {
          $sum: { $cond: [{ $eq: ['$points', 10] }, 1, 0] },
        },
      },
    },
    {
      $project: {
        _id: 0,
        userId: { $toString: '$_id' },
        userObjectId: '$_id',
        totalPoints: 1,
        correctPredictions: 1,
        scoredPredictions: 1,
        totalPredictions: 1,
      },
    },
  ]);

  // Resolve user display names from the primary auth User collection (never duplicates users in sim DB)
  const userIds = rows.map((r) => r.userObjectId).filter(Boolean);
  const nameById = new Map();
  if (userIds.length > 0 && (dedicated || rows.length > 0)) {
    const users = await User.find({ _id: { $in: userIds } }).select({ name: 1 }).lean();
    for (const u of users) {
      nameById.set(u._id.toString(), u.name);
    }
  }

  const enriched = rows
    .map(({ userObjectId: _oid, ...rest }) => ({
      ...rest,
      name: nameById.get(rest.userId) || 'Fan',
    }))
    .sort((a, b) => {
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      if (b.correctPredictions !== a.correctPredictions) {
        return b.correctPredictions - a.correctPredictions;
      }
      if (a.totalPredictions !== b.totalPredictions) {
        return a.totalPredictions - b.totalPredictions;
      }
      return a.name.localeCompare(b.name);
    });

  return enriched.map((row, idx) => ({
    rank: idx + 1,
    ...row,
  }));
}

async function aggregateCompletedPredictionsForModels({ Prediction: PredModel, Match: MatchModel }) {
  const completedMatches = await MatchModel.find({ status: 'COMPLETED' })
    .select({ matchId: 1 })
    .lean();
  const completedIds = completedMatches.map((m) => m.matchId).filter(Boolean);
  if (completedIds.length === 0) return [];

  return PredModel.aggregate([
    {
      $match: {
        status: 'SCORED',
        matchId: { $in: completedIds },
      },
    },
    // Safety dedupe: guarantee each (user, match, cycle, innings, over) counts at most once
    {
      $group: {
        _id: {
          userId: '$userId',
          matchId: '$matchId',
          cycle: { $ifNull: ['$cycle', 1] },
          innings: '$innings',
          over: '$over',
        },
        points: { $first: '$points' },
      },
    },
    {
      $group: {
        _id: '$_id.userId',
        totalPoints: { $sum: '$points' },
        totalPredictions: { $sum: 1 },
        correctPredictions: {
          $sum: { $cond: [{ $eq: ['$points', 10] }, 1, 0] },
        },
        matchIds: { $addToSet: '$_id.matchId' },
      },
    },
  ]);
}

async function getOverallLeaderboard() {
  const sources = [{ Prediction, Match }];
  if (isDedicatedSimDbActive()) {
    const sim = getSimModels();
    if (sim?.Prediction && sim?.Match) {
      sources.push({ Prediction: sim.Prediction, Match: sim.Match });
    }
  }

  const byUser = new Map();
  let totalCompletedMatches = 0;
  for (const src of sources) {
    const [rows, compCount] = await Promise.all([
      aggregateCompletedPredictionsForModels(src),
      src.Match.countDocuments({ status: 'COMPLETED' }),
    ]);
    totalCompletedMatches += compCount;
    for (const r of rows) {
      const uid = r._id ? r._id.toString() : null;
      if (!uid) continue;
      const existing = byUser.get(uid) || {
        userId: uid,
        userObjectId: r._id,
        totalPoints: 0,
        totalPredictions: 0,
        correctPredictions: 0,
        matchSet: new Set(),
      };
      existing.totalPoints += Number(r.totalPoints || 0);
      existing.totalPredictions += Number(r.totalPredictions || 0);
      existing.correctPredictions += Number(r.correctPredictions || 0);
      if (Array.isArray(r.matchIds)) {
        for (const mid of r.matchIds) existing.matchSet.add(mid);
      }
      byUser.set(uid, existing);
    }
  }

  const merged = Array.from(byUser.values());
  const userIds = merged.map((r) => r.userObjectId).filter(Boolean);
  const nameById = new Map();
  if (userIds.length > 0) {
    const users = await User.find({ _id: { $in: userIds } }).select({ name: 1 }).lean();
    for (const u of users) {
      nameById.set(u._id.toString(), u.name);
    }
  }

  const enriched = merged
    .map((row) => {
      const accuracy =
        row.totalPredictions > 0
          ? Number(((row.correctPredictions / row.totalPredictions) * 100).toFixed(1))
          : 0;
      return {
        userId: row.userId,
        name: nameById.get(row.userId) || 'Fan',
        totalPoints: row.totalPoints,
        totalPredictions: row.totalPredictions,
        correctPredictions: row.correctPredictions,
        accuracy,
        matchesPlayed: row.matchSet.size,
      };
    })
    .sort((a, b) => {
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      if (b.accuracy !== a.accuracy) return b.accuracy - a.accuracy;
      if (b.correctPredictions !== a.correctPredictions) {
        return b.correctPredictions - a.correctPredictions;
      }
      if (a.totalPredictions !== b.totalPredictions) {
        return a.totalPredictions - b.totalPredictions;
      }
      return a.name.localeCompare(b.name);
    });

  return {
    leaderboard: enriched.map((row, idx) => ({ rank: idx + 1, ...row })),
    completedMatchesCount: totalCompletedMatches,
  };
}

module.exports = {
  VALID_BUCKETS,
  getBucketForRuns,
  calculatePredictionPoints,
  getOpenPredictionWindow,
  submitPrediction,
  scoreOverPredictions,
  rescorePendingPredictions,
  getUserPredictions,
  getLeaderboard,
  getOverallLeaderboard,
};
