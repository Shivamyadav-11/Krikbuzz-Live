const env = require('./config/env');
const http = require('http');
const { connectDB, disconnectDB } = require('./config/db');
const { initRedis, closeRedis } = require('./config/redis');
const createApp = require('./app');
const {
  initWebSocketServer,
  broadcastBall,
  broadcastBallUpdate,
  broadcastLeaderboard,
  broadcastMatchStatus,
  broadcastInningsSummary,
  broadcastMatchReset,
  broadcastWinProbability,
  broadcastFixtureUpdate,
  broadcastFixturesSynced,
  closeWebSocketServer,
} = require('./sockets/wsServer');
const simulator = require('./services/simulator');
const fixtureSyncService = require('./services/fixtureSyncService');
const { scoreOverPredictions, rescorePendingPredictions } = require('./services/predictionService');
const Match = require('./models/Match');
const Ball = require('./models/Ball');
const {
  CommentaryBatcher,
  generateWinProbabilityInsight,
  generateAndStoreInningsSummary,
} = require('./services/aiService');

async function startServer() {
  await connectDB();
  await initRedis();

  const app = createApp();
  const httpServer = http.createServer(app);

  await initWebSocketServer(httpServer);

  const commentaryBatcher = new CommentaryBatcher({
    onResult: async (item, { commentary }) => {
      await Ball.updateOne(
        { _id: item.ballDocId },
        { $set: { commentary, aiEnhanced: true } }
      );
      await Match.updateOne(
        { matchId: item.matchId, 'metadata.lastSeq': item.seq },
        { $set: { 'metadata.lastCommentary': commentary } }
      );
      broadcastBallUpdate(item.matchId, {
        matchId: item.matchId,
        seq: item.seq,
        commentary,
        aiEnhanced: true,
      });
    },
  });

  simulator.registerHooks({
    onBall: (ballEvent) => {
      broadcastBall(ballEvent.matchId, ballEvent);
    },
    onBallUpdate: (ballUpdate) => {
      broadcastBallUpdate(ballUpdate.matchId, ballUpdate);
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
    onMatchReset: (matchId, cycle) => {
      broadcastMatchReset(matchId, cycle);
    },
    onWinProbability: (winProb) => {
      broadcastWinProbability(winProb.matchId, winProb);
    },
    enqueueCommentary: (item) => {
      commentaryBatcher.enqueue(item);
    },
    enhanceWinInsight: async (winProbSnapshot) => {
      return generateWinProbabilityInsight(winProbSnapshot);
    },
  });

  await simulator.init();
  await rescorePendingPredictions();

  fixtureSyncService.registerHooks({
    onFixtureUpdate: (fixtureObj) => {
      broadcastFixtureUpdate(fixtureObj);
    },
    onFixturesSynced: (summaryObj) => {
      broadcastFixturesSynced(summaryObj);
    },
  });
  fixtureSyncService.startScheduler();

  httpServer.listen(env.port, () => {
    console.log(`[SERVER] Krikbuzz Live API listening on http://localhost:${env.port}`);
    console.log(`[SERVER] Socket.IO endpoint ready at ws://localhost:${env.port}/ws`);
  });

  const shutdown = async (signal) => {
    console.log(`[SERVER] ${signal} received, shutting down gracefully...`);
    fixtureSyncService.stopScheduler();
    commentaryBatcher.stop();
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
