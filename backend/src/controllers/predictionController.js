const Match = require('../models/Match');
const {
  getOpenPredictionWindow,
  submitPrediction,
  getUserPredictions,
  getLeaderboard,
} = require('../services/predictionService');

async function createPrediction(req, res, next) {
  try {
    const matchId = req.params.id;
    const { innings, over, bucket } = req.body || {};
    const prediction = await submitPrediction({
      userId: req.user._id,
      matchId,
      innings,
      over,
      bucket,
    });
    return res.status(201).json({ prediction });
  } catch (err) {
    return next(err);
  }
}

async function listMyPredictions(req, res, next) {
  try {
    const [predictions, match] = await Promise.all([
      getUserPredictions(req.user._id, req.params.id),
      Match.findOne({ matchId: req.params.id }).lean(),
    ]);
    const openWindow = match ? await getOpenPredictionWindow(match) : null;
    return res.status(200).json({ predictions, openWindow });
  } catch (err) {
    return next(err);
  }
}

async function getMatchLeaderboard(req, res, next) {
  try {
    const leaderboard = await getLeaderboard(req.params.id);
    return res.status(200).json({ leaderboard });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  createPrediction,
  listMyPredictions,
  getMatchLeaderboard,
};
