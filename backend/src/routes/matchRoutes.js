const express = require('express');
const {
  listMatches,
  getMatch,
  getMatchBalls,
  getScorecard,
  getInningsSummary,
  getWinProbability,
  simulateMatch,
} = require('../controllers/matchController');
const {
  createPrediction,
  listMyPredictions,
  getMatchLeaderboard,
} = require('../controllers/predictionController');
const { sendMessage, getMessages } = require('../controllers/chatController');
const { askMatch } = require('../controllers/aiController');
const { requireAuth, optionalAuth, requireAdmin } = require('../middleware/auth');
const { chatRateLimiter, askRateLimiter } = require('../middleware/rateLimit');

const router = express.Router();

// Public match endpoints
router.get('/', listMatches);
router.get('/:id', getMatch);
router.get('/:id/balls', getMatchBalls);
router.get('/:id/scorecard', getScorecard);
router.get('/:id/summary', getInningsSummary);
router.get('/:id/win-probability', getWinProbability);
router.get('/:id/leaderboard', getMatchLeaderboard);
router.get('/:id/chat', getMessages);

// Predictions (authenticated FAN or ADMIN)
router.get('/:id/predictions', requireAuth, listMyPredictions);
router.post('/:id/predictions', requireAuth, createPrediction);

// Fan chat (authenticated + rate limit 5 msgs / 10s + AI moderation)
router.post('/:id/chat', requireAuth, chatRateLimiter.middleware, sendMessage);

// Ask the Match AI (grounded strictly in MongoDB match data + per-user/IP rate limit)
router.post('/:id/ask', optionalAuth, askRateLimiter.middleware, askMatch);

// Simulation endpoint (strictly ADMIN only)
router.post('/:id/simulate', requireAuth, requireAdmin, simulateMatch);

module.exports = router;
