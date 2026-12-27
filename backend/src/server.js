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
const iplTournamentService = require('./services/iplTournamentService');
const cwc2027Service = require('./services/cwc2027Service');
const testMatchService = require('./services/testMatchService');
const { closeIplSimDb } = require('./services/iplSimDb');
const fixtureSyncService = require('./services/fixtureSyncService');
const { scoreOverPredictions, rescorePendingPredictions } = require('./services/predictionService');
const { sendWicketNotification } = require('./services/pushService');
const Match = require('./models/Match');
const Ball = require('./models/Ball');
const {
  CommentaryBatcher,
  generateWinProbabilityInsight,
  generateAndStoreInningsSummary,
} = require('./services/aiService');
const {
  createLeaderElector,
  setDefaultLeaderElector,
} = require('./services/leaderElection');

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
    onBall: (ballEvent, matchObj) => {
      broadcastBall(ballEvent.matchId, ballEvent);
      if (ballEvent.isWicket) {
        sendWicketNotification({
          matchId: ballEvent.matchId,
          ball: ballEvent,
          match: matchObj,
        }).catch(() => {});
      }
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

  const leaderElector = createLeaderElector({
    instanceId: env.instanceId,
    ttlMs: env.leaderLockTtlMs,
    renewIntervalMs: env.leaderRenewIntervalMs,
    retryIntervalMs: env.leaderRetryIntervalMs,
    onBecomeLeader: async () => {
      await simulator.init();
      await rescorePendingPredictions();
      fixtureSyncService.startScheduler();
      if (env.iplSimAutoStart) {
        iplTournamentService
          .startTournament({ ballIntervalMs: env.iplSimIntervalMs, allowFutureOverride: true })
          .then((res) => console.log(`[IPL-SIM] Auto-start result: ${res?.status || 'UNKNOWN'}${res?.reason ? ` (${res.reason})` : ''}${res?.message ? ` (${res.message})` : ''}`))
          .catch((err) => console.warn('[IPL-SIM] Auto-start skipped:', err.message));
        cwc2027Service
          .startTournament({ ballIntervalMs: env.iplSimIntervalMs })
          .then((res) => console.log(`[CWC-2027] Auto-start result: ${res?.status || 'UNKNOWN'}${res?.reason ? ` (${res.reason})` : ''}`))
          .catch((err) => console.warn('[CWC-2027] Auto-start skipped:', err.message));
        testMatchService
          .startTournament({ ballIntervalMs: env.iplSimIntervalMs })
          .then((res) => console.log(`[TEST-SIM] Auto-start result: ${res?.status || 'UNKNOWN'}${res?.reason ? ` (${res.reason})` : ''}`))
          .catch((err) => console.warn('[TEST-SIM] Auto-start skipped:', err.message));
      } else {
        console.log('[SIM] Tournament auto-start disabled (IPL_SIM_AUTO_START is not enabled for this environment).');
      }
    },
    onLoseLeadership: () => {
      fixtureSyncService.stopScheduler();
      iplTournamentService.stopAndReleaseLock().catch(() => {});
      cwc2027Service.stopAndReleaseLock().catch(() => {});
      testMatchService.stopAndReleaseLock().catch(() => {});
      commentaryBatcher.stop();
      simulator.stopAll();
    },
  });
  setDefaultLeaderElector(leaderElector);

  await simulator.ensureDefaultMatches();

  fixtureSyncService.registerHooks({
    onFixtureUpdate: (fixtureObj) => {
      broadcastFixtureUpdate(fixtureObj);
    },
    onFixturesSynced: (summaryObj) => {
      broadcastFixturesSynced(summaryObj);
    },
  });

  // Start leader election: only ONE instance runs demo simulator, AI commentary & over scoring.
  // All instances still accept HTTP & WebSocket traffic and fan out events via Redis pub/sub.
  await leaderElector.start();

  httpServer.listen(env.port, () => {
    console.log(
      `[SERVER] Krikbuzz Live API (${env.instanceId}) listening on http://localhost:${env.port}`
    );
    console.log(`[SERVER] WebSocket endpoint ready at ws://localhost:${env.port}/ws`);
  });

  const shutdown = async (signal) => {
    console.log(`[SERVER] ${signal} received, shutting down gracefully...`);
    await leaderElector.stop();
    fixtureSyncService.stopScheduler();
    await Promise.allSettled([
      iplTournamentService.stopAndReleaseLock(),
      cwc2027Service.stopAndReleaseLock(),
      testMatchService.stopAndReleaseLock(),
    ]);
    commentaryBatcher.stop();
    simulator.stopAll();
    await closeWebSocketServer();
    await closeRedis();
    await new Promise((resolve) => httpServer.close(() => resolve()));
    await closeIplSimDb();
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
