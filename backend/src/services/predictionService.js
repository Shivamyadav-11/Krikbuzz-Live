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

  if (innNum < match.currentInnings) {
    throw new AppError(409, `Innings ${innNum} has already ended; predictions are locked`);
  }

  // Lock prediction if any delivery from that innings/over has already been bowled in the CURRENT cycle
  const currentCycle = match.cycle || match.metadata?.cycle || 1;
  const startedBall = await Ball.exists({
    ...Ball.buildCycleFilter(matchId, currentCycle),
    innings: innNum,
    over: overNum,
  });
  if (startedBall) {
    throw new AppError(
      409,
      `Over ${overNum} of innings ${innNum} has already started; predictions are locked`
    );
  }

  const duplicate = await Prediction.findOne({
    userId,
    matchId,
    innings: innNum,
    over: overNum,
  });
  if (duplicate) {
    throw new AppError(
      409,
      `You have already submitted a prediction for innings ${innNum}, over ${overNum}`
    );
  }

  const prediction = await Prediction.create({
    userId,
    matchId,
    innings: innNum,
    over: overNum,
    bucket,
    points: 0,
    status: 'PENDING',
  });

  return prediction.toObject();
}

async function scoreOverPredictions(matchId, innings, over) {
  const pending = await Prediction.find({
    matchId,
    innings,
    over,
    status: 'PENDING',
  }).lean();

  if (pending.length === 0) {
    return { scoredCount: 0, actualRuns: null, leaderboard: null };
  }

  const match = await Match.findOne({ matchId }).select({ cycle: 1, metadata: 1 }).lean();
  const currentCycle = match?.cycle || match?.metadata?.cycle || 1;
  const overBalls = await Ball.find({
    ...Ball.buildCycleFilter(matchId, currentCycle),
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

async function getUserPredictions(userId, matchId) {
  return Prediction.find({ userId, matchId })
    .sort({ innings: -1, over: -1 })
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
  submitPrediction,
  scoreOverPredictions,
  getUserPredictions,
  getLeaderboard,
};
