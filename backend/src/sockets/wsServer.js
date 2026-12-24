const { Server } = require('socket.io');
const Ball = require('../models/Ball');
const env = require('../config/env');
const { getRedisClient, createRedisDuplicate } = require('../config/redis');

let ioInstance = null;
let adapterMode = 'in-memory';

const MATCH_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const MAX_REPLAY_BATCH = 500;

function sanitizeMatchId(raw) {
  if (typeof raw !== 'string') return 'demo';
  const trimmed = raw.trim();
  return MATCH_ID_RE.test(trimmed) ? trimmed : 'demo';
}

function serializeBall(b) {
  return {
    type: 'ball',
    seq: b.seq,
    matchId: b.matchId,
    innings: b.innings,
    over: b.over,
    ball: b.ball,
    displayOver: b.displayOver,
    batsman: b.batsman,
    nonStriker: b.nonStriker,
    bowler: b.bowler,
    runs: b.runs,
    totalBallRuns: b.totalBallRuns,
    wickets: b.wickets,
    isWicket: b.wickets > 0,
    wicketType: b.wicketType,
    dismissedPlayer: b.dismissedPlayer,
    extras: b.extras,
    isLegal: b.isLegal,
    commentary: b.commentary,
    aiEnhanced: Boolean(b.aiEnhanced),
    timestamp: b.timestamp,
  };
}

async function replayMissedBalls(socket, matchId, sinceSeq) {
  const safeSince = Number.isFinite(Number(sinceSeq)) ? Math.max(0, Number(sinceSeq)) : 0;
  try {
    // Uses unique compound index { matchId: 1, seq: 1 } and bounds memory per reconnect
    const missed = await Ball.find({
      matchId,
      seq: { $gt: safeSince },
    })
      .sort({ seq: 1 })
      .limit(MAX_REPLAY_BATCH)
      .lean();

    for (const ballDoc of missed) {
      socket.emit('ball', {
        ...serializeBall(ballDoc),
        replayed: true,
      });
    }
  } catch (err) {
    console.error(`[WS] Replay failed for ${matchId} since=${safeSince}:`, err.message);
  }
}

async function setupRedisAdapter(io) {
  const pubClient = getRedisClient();
  if (!pubClient) {
    adapterMode = 'in-memory';
    console.log('[WS] Using in-memory Socket.IO adapter');
    return false;
  }

  try {
    const subClient = await createRedisDuplicate();
    if (!subClient) {
      adapterMode = 'in-memory';
      console.warn('[WS] Could not create Redis subClient; using in-memory adapter');
      return false;
    }

    const { createAdapter } = require('@socket.io/redis-adapter');
    io.adapter(createAdapter(pubClient, subClient));
    adapterMode = 'redis';
    console.log('[WS] Redis pub/sub adapter enabled for multi-instance broadcasting');
    return true;
  } catch (err) {
    adapterMode = 'in-memory';
    console.warn(`[WS] Redis adapter unavailable (${err.message}); using in-memory adapter`);
    return false;
  }
}

function getCorsOrigins() {
  const list = env.corsOrigin
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (env.isProduction) {
    return list.filter((o) => o !== '*');
  }
  return list.length > 0 ? list : '*';
}

async function initWebSocketServer(httpServer) {
  const origins = getCorsOrigins();
  const io = new Server(httpServer, {
    path: '/ws',
    cors: {
      origin: origins,
      methods: ['GET', 'POST'],
      credentials: origins !== '*',
    },
    pingInterval: 25000,
    pingTimeout: 20000,
  });

  await setupRedisAdapter(io);

  io.on('connection', async (socket) => {
    const query = socket.handshake.query || {};
    const matchId = sanitizeMatchId(query.matchId);
    const sinceParam = query.since !== undefined ? Number(query.since) : NaN;
    const room = `match:${matchId}`;

    await socket.join(room);
    socket.data.matchId = matchId;
    socket.data.lastSynced = Number.isFinite(sinceParam) ? sinceParam : 0;

    if (Number.isFinite(sinceParam) && sinceParam >= 0) {
      await replayMissedBalls(socket, matchId, sinceParam);
    }

    socket.on('sync', async (payload = {}) => {
      const targetMatchId =
        typeof payload.matchId === 'string' && payload.matchId.trim()
          ? sanitizeMatchId(payload.matchId)
          : socket.data.matchId || 'demo';

      if (targetMatchId !== socket.data.matchId) {
        if (socket.data.matchId) {
          await socket.leave(`match:${socket.data.matchId}`);
        }
        await socket.join(`match:${targetMatchId}`);
        socket.data.matchId = targetMatchId;
      }

      const since = Number.isFinite(Number(payload.since)) ? Number(payload.since) : 0;
      await replayMissedBalls(socket, targetMatchId, since);
    });

    socket.on('join_match', async (nextMatchId) => {
      if (typeof nextMatchId !== 'string' || !MATCH_ID_RE.test(nextMatchId.trim())) return;
      const cleanId = nextMatchId.trim();
      if (socket.data.matchId) {
        await socket.leave(`match:${socket.data.matchId}`);
      }
      await socket.join(`match:${cleanId}`);
      socket.data.matchId = cleanId;
    });

    socket.on('disconnect', () => {
      // Cleanup handled automatically by Socket.IO
    });
  });

  ioInstance = io;
  return io;
}

function getIO() {
  return ioInstance;
}

function getWSStatus() {
  return {
    adapter: adapterMode,
    connectedClients: ioInstance ? ioInstance.engine.clientsCount : 0,
  };
}

function broadcastBall(matchId, ballPayload) {
  if (!ioInstance) return;
  ioInstance.to(`match:${matchId}`).emit('ball', ballPayload);
}

function broadcastChat(matchId, chatPayload) {
  if (!ioInstance) return;
  ioInstance.to(`match:${matchId}`).emit('chat_message', chatPayload);
}

function broadcastLeaderboard(matchId, leaderboard) {
  if (!ioInstance) return;
  ioInstance.to(`match:${matchId}`).emit('leaderboard_update', {
    matchId,
    leaderboard,
  });
}

function broadcastMatchStatus(match) {
  if (!ioInstance || !match?.matchId) return;
  ioInstance.to(`match:${match.matchId}`).emit('match_status', {
    matchId: match.matchId,
    status: match.status,
    simulatorActive: match.simulatorActive,
  });
}

function broadcastInningsSummary(matchId, summary) {
  if (!ioInstance) return;
  ioInstance.to(`match:${matchId}`).emit('innings_summary', summary);
}

function broadcastMatchReset(matchId) {
  if (!ioInstance) return;
  ioInstance.to(`match:${matchId}`).emit('match_reset', { matchId });
}

function broadcastWinProbability(matchId, payload) {
  if (!ioInstance || !payload) return;
  ioInstance.to(`match:${matchId}`).emit('win_probability', payload);
}

function broadcastFixtureUpdate(fixturePayload) {
  if (!ioInstance || !fixturePayload) return;
  ioInstance.emit('fixture_update', fixturePayload);
}

function broadcastFixturesSynced(summaryPayload) {
  if (!ioInstance || !summaryPayload) return;
  ioInstance.emit('fixtures_synced', summaryPayload);
}

async function closeWebSocketServer() {
  if (ioInstance) {
    await new Promise((resolve) => ioInstance.close(() => resolve()));
    ioInstance = null;
  }
  adapterMode = 'in-memory';
}

module.exports = {
  initWebSocketServer,
  getIO,
  getWSStatus,
  broadcastBall,
  broadcastChat,
  broadcastLeaderboard,
  broadcastMatchStatus,
  broadcastInningsSummary,
  broadcastMatchReset,
  broadcastWinProbability,
  broadcastFixtureUpdate,
  broadcastFixturesSynced,
  closeWebSocketServer,
};
