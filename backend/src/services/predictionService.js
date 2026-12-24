const Prediction = require('../models/Prediction');
const Ball = require('../models/Ball');
const Match = require('../models/Match');
const { AppError } = require('../middleware/errorHandler');
const { getTotalBallRuns } = require('./scoringEngine');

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
  const latestBall = await Ball.findOne({
    ...Ball.buildCycleFilter(match.matchId, currentCycle),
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

  const match = await Match.findOne({ matchId }).lean();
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

  const duplicate = await Prediction.findOne({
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
    const prediction = await Prediction.create({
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
  let targetCycle = cycleOverride;
  if (targetCycle == null) {
    const match = await Match.findOne({ matchId }).select({ cycle: 1, metadata: 1 }).lean();
    targetCycle = match?.cycle || match?.metadata?.cycle || 1;
  }

  const pendingFilter =
    targetCycle === 1
      ? { matchId, innings, over, status: 'PENDING', $or: [{ cycle: 1 }, { cycle: { $exists: false } }] }
      : { matchId, cycle: targetCycle, innings, over, status: 'PENDING' };

  const pending = await Prediction.find(pendingFilter).lean();
  if (pending.length === 0) {
    return { scoredCount: 0, actualRuns: null, leaderboard: null };
  }

  const overBalls = await Ball.find({
    ...Ball.buildCycleFilter(matchId, targetCycle),
    innings,
    over,
  }).lean();
  const actualRuns = overBalls.reduce((sum, b) => sum + getTotalBallRuns(b), 0);
  const now = new Date();
  let scoredCount = 0;

  for (const pred of pending) {
    const points = calculatePredictionPoints(pred.bucket, actualRuns);
    // Conditional update guarantees scoring happens strictly once even under concurrency
    const res = await Prediction.updateOne(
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
async function rescorePendingPredictions() {
  const groups = await Prediction.aggregate([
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
    const cycleFilter = Ball.buildCycleFilter(matchId, cycle);

    // Check if the over completed (6 legal balls) OR a later over/innings/cycle started
    const legalBallsInOver = await Ball.countDocuments({
      ...cycleFilter,
      innings,
      over,
      isLegal: true,
    });
    const laterBallExists = await Ball.exists({
      ...cycleFilter,
      $or: [{ innings: { $gt: innings } }, { innings, over: { $gt: over } }],
    });
    const match = await Match.findOne({ matchId }).select({ cycle: 1, status: 1 }).lean();
    const cycleEnded = match && ((match.cycle || 1) > cycle || match.status === 'COMPLETED');

    if (legalBallsInOver >= 6 || laterBallExists || cycleEnded) {
      const res = await scoreOverPredictions(matchId, innings, over, cycle);
      totalScored += res.scoredCount;
    }
  }

  if (totalScored > 0) {
    console.log(`[PREDICTIONS] Rescored ${totalScored} missed PENDING prediction(s) on startup`);
  }
  return totalScored;
}

async function getUserPredictions(userId, matchId) {
  return Prediction.find({ userId, matchId })
    .sort({ cycle: -1, innings: -1, over: -1 })
    .lean();
}

async function getLeaderboard(matchId) {
  const rows = await Prediction.aggregate([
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
      $lookup: {
        from: 'users',
        localField: '_id',
        foreignField: '_id',
        as: 'user',
      },
    },
    {
      $unwind: {
        path: '$user',
        preserveNullAndEmptyArrays: true,
      },
    },
    {
      $project: {
        _id: 0,
        userId: { $toString: '$_id' },
        name: { $ifNull: ['$user.name', 'Fan'] },
        totalPoints: 1,
        correctPredictions: 1,
        scoredPredictions: 1,
        totalPredictions: 1,
      },
    },
    {
      $sort: {
        totalPoints: -1,
        correctPredictions: -1,
        totalPredictions: 1,
        name: 1,
      },
    },
  ]);

  return rows.map((row, idx) => ({
    rank: idx + 1,
    ...row,
  }));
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
};
