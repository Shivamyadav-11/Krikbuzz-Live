const express = require('express');
const { getAIStatus } = require('../services/aiService');
const { getRedisStatus } = require('../config/redis');
const { getWSStatus } = require('../sockets/wsServer');
const { getDefaultLeaderStatus } = require('../services/leaderElection');

const router = express.Router();

// Strict API contract — must stay exact `{ "status": "ok" }`
router.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Extended operational status (no secrets exposed)
router.get('/health/details', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    uptimeSeconds: Math.floor(process.uptime()),
    memoryMB: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
    redis: getRedisStatus(),
    ws: getWSStatus(),
    leader: getDefaultLeaderStatus(),
    ai: getAIStatus(),
  });
});

module.exports = router;
