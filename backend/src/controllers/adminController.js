const User = require('../models/User');
const Match = require('../models/Match');
const Ball = require('../models/Ball');
const Prediction = require('../models/Prediction');
const Chat = require('../models/Chat');
const simulator = require('../services/simulator');
const {
  SIMULATED_LABEL,
  listEligibleDemoTeams,
  stageDemoTeamsForNextCycle,
} = require('../services/demoTeamsService');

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

async function getDemoTeams(_req, res, next) {
  try {
    const [catalog, demo] = await Promise.all([
      listEligibleDemoTeams(),
      Match.findOne({ matchId: 'demo' }).lean(),
    ]);
    return res.status(200).json({
      ...catalog,
      currentCycle: Number(demo?.cycle || demo?.metadata?.cycle || 1),
      activeMatch: demo
        ? {
            title: demo.title,
            teamA: demo.teams?.teamA,
            teamB: demo.teams?.teamB,
            useRealSquads: Boolean(demo.metadata?.useRealSquads),
            teamSources: demo.metadata?.teamSources || null,
            fallbackReason: demo.metadata?.fallbackReason || null,
            disclaimer: SIMULATED_LABEL,
          }
        : null,
      pendingDemoTeams: demo?.metadata?.pendingDemoTeams || null,
    });
  } catch (err) {
    return next(err);
  }
}

async function setDemoTeams(req, res, next) {
  try {
    const { teamAId, teamBId, useFictional = false } = req.body || {};
    if (!useFictional && (!teamAId || !teamBId)) {
      return res.status(400).json({ error: 'teamAId and teamBId are required (or set useFictional: true)' });
    }
    if (!useFictional && String(teamAId).trim().toLowerCase() === String(teamBId).trim().toLowerCase()) {
      return res.status(400).json({ error: 'Team A and Team B must be different teams' });
    }
    const result = await stageDemoTeamsForNextCycle({
      teamAId,
      teamBId,
      useFictional: Boolean(useFictional),
      requestedBy: req.user?.email || null,
    });
    if (!result.ok) {
      return res.status(result.status || 400).json({ error: result.error });
    }
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

module.exports = { getOverview, listUsers, getModerationLogs, getDemoTeams, setDemoTeams };
