const http = require('http');
const env = require('./config/env');
const { connectDB, disconnectDB } = require('./config/db');
const { initRedis, closeRedis } = require('./config/redis');
const createApp = require('./app');
const {
  initWebSocketServer,
  broadcastBall,
  broadcastLeaderboard,
  broadcastMatchStatus,
  broadcastInningsSummary,
  broadcastMatchReset,
  closeWebSocketServer,
} = require('./sockets/wsServer');
const simulator = require('./services/simulator');
const { scoreOverPredictions } = require('./services/predictionService');
const {
  generateBallCommentary,
  generateAndStoreInningsSummary,
} = require('./services/aiService');

async function startServer() {
  await connectDB();
  await initRedis();

  const app = createApp();
  const httpServer = http.createServer(app);

  await initWebSocketServer(httpServer);

  simulator.registerHooks({
    onBall: (ballEvent) => {
      broadcastBall(ballEvent.matchId, ballEvent);
    },
    onOverComplete: async (matchId, innings, over) => {
      const { scoredCount, leaderboard } = await scoreOverPredictions(matchId, innings, over);
      if (scoredCount > 0 && leaderboard) {
        broadcastLeaderboard(matchId, leaderboard);
      }
    },
    onInningsEnd: async (matchObj, innings) => {
      const summary = await generateAndStoreInningsSummary(matchObj, innings);
      if (summary) {
        broadcastInningsSummary(matchObj.matchId, summary);
      }
    },
    onMatchStatus: (matchObj) => {
      broadcastMatchStatus(matchObj);
    },
    onMatchReset: (matchId) => {
      broadcastMatchReset(matchId);
    },
    enhanceCommentary: async (ballDoc, context) => {
      return generateBallCommentary(ballDoc, context);
    },
  });

  await simulator.init();

  httpServer.listen(env.port, () => {
    console.log(`[SERVER] Krikbuzz Live API listening on http://localhost:${env.port}`);
    console.log(`[SERVER] Socket.IO endpoint ready at ws://localhost:${env.port}/ws`);
  });

  const shutdown = async (signal) => {
    console.log(`[SERVER] ${signal} received, shutting down gracefully...`);
    simulator.stopAll();
    await closeWebSocketServer();
    await closeRedis();
    await new Promise((resolve) => httpServer.close(() => resolve()));
    await disconnectDB();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('[SERVER] Fatal startup error:', err);
    process.exit(1);
  });
}

module.exports = { startServer };
