const User = require('../models/User');
const Match = require('../models/Match');
const Ball = require('../models/Ball');
const Prediction = require('../models/Prediction');
const Chat = require('../models/Chat');
const simulator = require('../services/simulator');

async function getOverview(_req, res, next) {
  try {
    const [
      totalUsers,
      totalMatches,
      totalBalls,
      totalPredictions,
      approvedChats,
      rejectedChats,
      matches,
      users,
    ] = await Promise.all([
      User.countDocuments(),
      Match.countDocuments(),
      Ball.countDocuments(),
      Prediction.countDocuments(),
      Chat.countDocuments({ moderationStatus: 'APPROVED' }),
      Chat.countDocuments({ moderationStatus: 'REJECTED' }),
      Match.find({}).sort({ createdAt: 1 }).lean(),
      User.find({}).sort({ createdAt: -1 }).limit(100).lean(),
    ]);

    return res.status(200).json({
      stats: {
        totalUsers,
        totalMatches,
        totalBalls,
        totalPredictions,
        approvedChats,
        rejectedChats,
      },
      matches: matches.map((m) => ({
        ...m,
        simulatorRunning: simulator.isRunning(m.matchId),
        metadata: m.metadata
          ? {
              oversDisplay: m.metadata.oversDisplay,
              runRate: m.metadata.runRate,
              lastSeq: m.metadata.lastSeq,
              result: m.metadata.result,
            }
          : {},
      })),
      users: users.map((u) => ({
        id: u._id.toString(),
        _id: u._id.toString(),
        name: u.name,
        email: u.email,
        role: String(u.role || 'fan').toLowerCase(),
        createdAt: u.createdAt,
      })),
    });
  } catch (err) {
    return next(err);
  }
}

async function listUsers(_req, res, next) {
  try {
    const users = await User.find({}).sort({ createdAt: -1 }).lean();
    return res.status(200).json({
      users: users.map((u) => ({
        id: u._id.toString(),
        _id: u._id.toString(),
        name: u.name,
        email: u.email,
        role: String(u.role || 'fan').toLowerCase(),
        createdAt: u.createdAt,
      })),
    });
  } catch (err) {
    return next(err);
  }
}

async function getModerationLogs(_req, res, next) {
  try {
    const logs = await Chat.find({ moderationStatus: 'REJECTED' })
      .sort({ timestamp: -1 })
      .limit(100)
      .lean();
    return res.status(200).json({ logs });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getOverview, listUsers, getModerationLogs };
