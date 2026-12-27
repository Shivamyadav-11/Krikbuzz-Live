const crypto = require('crypto');
const { URL } = require('url');
const { WebSocketServer, WebSocket } = require('ws');
const Ball = require('../models/Ball');
const { getModelsForMatchId } = require('../services/iplSimDb');
const { getRedisClient, createRedisDuplicate } = require('../config/redis');

const MATCH_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const DEFAULT_REPLAY_BATCH_SIZE = 200;
const MAX_SYNC_BUFFER = 10000;
const DEFAULT_PING_INTERVAL_MS = 25000;
const DEFAULT_MAX_BUFFERED_BYTES = 1024 * 1024; // 1 MB slow-consumer threshold
const REDIS_WS_CHANNEL = 'krikbuzz:ws:events';

function sanitizeMatchId(raw) {
  if (typeof raw !== 'string') return 'demo';
  const trimmed = raw.trim();
  return MATCH_ID_RE.test(trimmed) ? trimmed : 'demo';
}

function serializeBall(b) {
  return {
    type: 'ball',
    cycle: b.cycle || 1,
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

function sendFrame(ws, serializedJson, maxBufferedBytes) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  if (ws.bufferedAmount > maxBufferedBytes) {
    // Drop slow consumers so they don't bloat server memory or stall other clients
    try {
      ws.terminate();
    } catch {
      // Ignore termination errors
    }
    return false;
  }
  try {
    ws.send(serializedJson);
    return true;
  } catch {
    return false;
  }
}

/**
 * Factory creating an isolated WebSocket hub instance (handy for multi-instance Redis pub/sub tests).
 */
function createWSHub({
  pingIntervalMs = DEFAULT_PING_INTERVAL_MS,
  maxBufferedBytes = DEFAULT_MAX_BUFFERED_BYTES,
  replayBatchSize = DEFAULT_REPLAY_BATCH_SIZE,
  instanceId = crypto.randomBytes(6).toString('hex'),
  channel = REDIS_WS_CHANNEL,
} = {}) {
  let wss = null;
  let heartbeatTimer = null;
  let pubClient = null;
  let subClient = null;
  let adapterMode = 'in-memory';
  const rooms = new Map(); // matchId -> Set<WebSocket>
  const allClients = new Set();

  function addClientToRoom(ws, matchId) {
    const cleanId = sanitizeMatchId(matchId);
    if (ws._matchId && ws._matchId !== cleanId) {
      removeClientFromRoom(ws);
    }
    if (!rooms.has(cleanId)) {
      rooms.set(cleanId, new Set());
    }
    rooms.get(cleanId).add(ws);
    ws._matchId = cleanId;
  }

  function removeClientFromRoom(ws) {
    const mid = ws._matchId;
    if (!mid) return;
    const set = rooms.get(mid);
    if (set) {
      set.delete(ws);
      if (set.size === 0) rooms.delete(mid);
    }
    ws._matchId = null;
  }

  function removeClient(ws) {
    removeClientFromRoom(ws);
    allClients.delete(ws);
  }

  function deliverToClient(client, serializedJson, seqHint = null) {
    if (client._syncing) {
      if (client._buffer.length >= MAX_SYNC_BUFFER) {
        removeClient(client);
        try {
          client.terminate();
        } catch {
          // Ignore
        }
        return;
      }
      client._buffer.push({ serialized: serializedJson, seq: seqHint });
      return;
    }
    if (!sendFrame(client, serializedJson, maxBufferedBytes) && client.readyState !== WebSocket.OPEN) {
      removeClient(client);
    }
  }

  function deliverLocal(matchId, serializedJson, seqHint = null) {
    if (matchId === null) {
      for (const client of allClients) {
        deliverToClient(client, serializedJson, seqHint);
      }
      return;
    }

    const set = rooms.get(matchId);
    if (!set || set.size === 0) return;
    for (const client of set) {
      deliverToClient(client, serializedJson, seqHint);
    }
  }

  function emitEvent(matchId, type, payload = {}) {
    if (!wss) return;
    const frame =
      payload && typeof payload === 'object' && !Array.isArray(payload)
        ? { ...payload, type }
        : { type, data: payload };
    if (matchId !== null && frame.matchId === undefined) {
      frame.matchId = matchId;
    }

    const seqHint = type === 'ball' && Number.isFinite(Number(frame.seq)) ? Number(frame.seq) : null;

    // Serialize ONCE, then fan out to all matching sockets (syncing clients buffer live events)
    const serialized = JSON.stringify(frame);
    deliverLocal(matchId, serialized, seqHint);

    // Publish to other backend instances via direct Redis pub/sub
    if (adapterMode === 'redis' && pubClient && pubClient.isReady) {
      const envelope = JSON.stringify({
        origin: instanceId,
        matchId,
        seq: seqHint,
        payload: serialized,
      });
      pubClient.publish(channel, envelope).catch((err) => {
        console.warn(`[WS] Redis publish error (${err.message})`);
      });
    }
  }

  /**
   * Gap-free, duplicate-free reconnect replay:
   * 1. Enter "syncing" state (live events are buffered on ws._buffer).
   * 2. Paginate ALL balls with seq > since in ascending order across all cycles (NO hard cap).
   * 3. Flush buffered live events, skipping any ball whose seq <= lastSentSeq.
   * 4. Transition to live state.
   */
  async function replayMissedBalls(ws, matchId, sinceSeq) {
    const safeSince = Number.isFinite(Number(sinceSeq)) ? Math.max(0, Number(sinceSeq)) : 0;
    ws._syncing = true;
    ws._buffer = [];
    let cursor = safeSince;
    let lastSentSeq = safeSince;

    try {
      const { Ball: TargetBall } = getModelsForMatchId(matchId);
      while (ws.readyState === WebSocket.OPEN) {
        const batch = await TargetBall.find({
          matchId,
          seq: { $gt: cursor },
        })
          .sort({ seq: 1 })
          .limit(replayBatchSize)
          .lean();

        if (batch.length === 0) break;

        for (const ballDoc of batch) {
          if (ws.readyState !== WebSocket.OPEN) break;
          if (ballDoc.seq <= lastSentSeq) continue;
          const json = JSON.stringify({ ...serializeBall(ballDoc), replayed: true });
          if (!sendFrame(ws, json, maxBufferedBytes)) {
            if (ws.readyState !== WebSocket.OPEN) return;
          }
          lastSentSeq = ballDoc.seq;
          cursor = ballDoc.seq;
        }

        if (batch.length < replayBatchSize) break;
      }

      // Flush buffered live events (loop in case buffer receives items while draining)
      while (ws._buffer.length > 0 && ws.readyState === WebSocket.OPEN) {
        const item = ws._buffer.shift();
        if (item.seq !== null) {
          if (item.seq <= lastSentSeq) continue;
          lastSentSeq = item.seq;
        }
        sendFrame(ws, item.serialized, maxBufferedBytes);
      }
    } catch (err) {
      console.error(`[WS] Replay failed for ${matchId} since=${safeSince}:`, err.message);
    } finally {
      ws._buffer = [];
      ws._syncing = false;
    }
  }

  async function setupRedisPubSub(redisPubOverride = null, redisSubOverride = null) {
    const basePub = redisPubOverride || getRedisClient();
    if (!basePub) {
      adapterMode = 'in-memory';
      console.log('[WS] Using in-memory WebSocket broadcast mode');
      return false;
    }

    try {
      const dupSub = redisSubOverride || (await createRedisDuplicate());
      if (!dupSub) {
        adapterMode = 'in-memory';
        console.warn('[WS] Could not create Redis subscriber; using in-memory mode');
        return false;
      }

      await dupSub.subscribe(channel, (message) => {
        try {
          const parsed = JSON.parse(message);
          if (!parsed || parsed.origin === instanceId || typeof parsed.payload !== 'string') {
            return;
          }
          deliverLocal(parsed.matchId ?? null, parsed.payload, parsed.seq ?? null);
        } catch {
          // Ignore malformed pub/sub messages
        }
      });

      pubClient = basePub;
      subClient = dupSub;
      adapterMode = 'redis';
      console.log('[WS] Direct Redis pub/sub enabled for multi-instance WebSocket broadcasting');
      return true;
    } catch (err) {
      adapterMode = 'in-memory';
      console.warn(`[WS] Redis pub/sub unavailable (${err.message}); using in-memory mode`);
      return false;
    }
  }

  async function init(httpServer, { redisPub = null, redisSub = null } = {}) {
    wss = new WebSocketServer({ server: httpServer, path: '/ws' });
    await setupRedisPubSub(redisPub, redisSub);

    wss.on('connection', (ws, req) => {
      ws.isAlive = true;
      ws.on('pong', () => {
        ws.isAlive = true;
      });

      const parsedUrl = new URL(req.url || '/ws', 'http://localhost');
      const matchId = sanitizeMatchId(parsedUrl.searchParams.get('matchId'));
      const rawSince = parsedUrl.searchParams.get('since');
      const sinceParam = rawSince !== null && rawSince !== '' ? Number(rawSince) : NaN;

      allClients.add(ws);
      addClientToRoom(ws, matchId);

      if (Number.isFinite(sinceParam) && sinceParam >= 0) {
        replayMissedBalls(ws, matchId, sinceParam);
      }

      // Optional client control messages (plain WS clients do NOT need to send anything)
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(String(raw));
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'sync') {
            const target = msg.matchId ? sanitizeMatchId(msg.matchId) : ws._matchId || 'demo';
            addClientToRoom(ws, target);
            const since = Number.isFinite(Number(msg.since)) ? Number(msg.since) : 0;
            replayMissedBalls(ws, target, since);
          } else if (msg.type === 'join_match' && typeof msg.matchId === 'string') {
            addClientToRoom(ws, msg.matchId);
          }
        } catch {
          // Ignore non-JSON or unrecognized client messages safely
        }
      });

      ws.on('close', () => removeClient(ws));
      ws.on('error', () => removeClient(ws));
    });

    heartbeatTimer = setInterval(() => {
      for (const ws of allClients) {
        if (ws.isAlive === false) {
          removeClient(ws);
          try {
            ws.terminate();
          } catch {
            // Ignore
          }
          continue;
        }
        ws.isAlive = false;
        try {
          ws.ping();
        } catch {
          removeClient(ws);
        }
      }
    }, pingIntervalMs);
    if (typeof heartbeatTimer.unref === 'function') {
      heartbeatTimer.unref();
    }

    return wss;
  }

  function getStatus() {
    return {
      adapter: adapterMode,
      transport: 'ws',
      connectedClients: allClients.size,
      activeRooms: rooms.size,
    };
  }

  async function close() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (subClient && typeof subClient.unsubscribe === 'function') {
      try {
        await subClient.unsubscribe(channel);
      } catch {
        // Ignore cleanup errors
      }
    }
    for (const ws of allClients) {
      try {
        ws.close();
      } catch {
        // Ignore
      }
    }
    allClients.clear();
    rooms.clear();
    if (wss) {
      await new Promise((resolve) => wss.close(() => resolve()));
      wss = null;
    }
    pubClient = null;
    subClient = null;
    adapterMode = 'in-memory';
  }

  return {
    init,
    getWSS: () => wss,
    getStatus,
    emitEvent,
    close,
    broadcastBall: (matchId, ballPayload) => emitEvent(matchId, 'ball', ballPayload),
    broadcastBallUpdate: (matchId, ballUpdatePayload) =>
      emitEvent(matchId, 'ball_update', ballUpdatePayload),
    broadcastChat: (matchId, chatPayload) => emitEvent(matchId, 'chat_message', chatPayload),
    broadcastLeaderboard: (matchId, leaderboard) =>
      emitEvent(matchId, 'leaderboard_update', { matchId, leaderboard }),
    broadcastMatchStatus: (match) => {
      if (!match?.matchId) return;
      emitEvent(match.matchId, 'match_status', {
        matchId: match.matchId,
        status: match.status,
        simulatorActive: match.simulatorActive,
      });
    },
    broadcastInningsSummary: (matchId, summary) =>
      emitEvent(matchId, 'innings_summary', summary),
    broadcastMatchReset: (matchId, cycle = null) =>
      emitEvent(matchId, 'match_reset', cycle ? { matchId, cycle } : { matchId }),
    broadcastWinProbability: (matchId, payload) => {
      if (!payload) return;
      emitEvent(matchId, 'win_probability', payload);
    },
    broadcastFixtureUpdate: (fixturePayload) => {
      if (!fixturePayload) return;
      emitEvent(null, 'fixture_update', fixturePayload);
    },
    broadcastFixturesSynced: (summaryPayload) => {
      if (!summaryPayload) return;
      emitEvent(null, 'fixtures_synced', summaryPayload);
    },
    broadcastTournamentEvent: (type, payload = {}) => {
      if (!type) return;
      emitEvent('ipl-2027-sim', type, payload);
    },
    broadcastCwcEvent: (type, payload = {}) => {
      if (!type) return;
      emitEvent('cwc-2027-sim', type, payload);
    },
    broadcastTestEvent: (type, payload = {}) => {
      if (!type) return;
      emitEvent('test-2027-sim', type, payload);
    },
  };
}

const defaultHub = createWSHub();

module.exports = {
  createWSHub,
  initWebSocketServer: defaultHub.init,
  getWSS: defaultHub.getWSS,
  getWSStatus: defaultHub.getStatus,
  broadcastBall: defaultHub.broadcastBall,
  broadcastBallUpdate: defaultHub.broadcastBallUpdate,
  broadcastChat: defaultHub.broadcastChat,
  broadcastLeaderboard: defaultHub.broadcastLeaderboard,
  broadcastMatchStatus: defaultHub.broadcastMatchStatus,
  broadcastInningsSummary: defaultHub.broadcastInningsSummary,
  broadcastMatchReset: defaultHub.broadcastMatchReset,
  broadcastWinProbability: defaultHub.broadcastWinProbability,
  broadcastFixtureUpdate: defaultHub.broadcastFixtureUpdate,
  broadcastFixturesSynced: defaultHub.broadcastFixturesSynced,
  broadcastTournamentEvent: defaultHub.broadcastTournamentEvent,
  broadcastCwcEvent: defaultHub.broadcastCwcEvent,
  broadcastTestEvent: defaultHub.broadcastTestEvent,
  closeWebSocketServer: defaultHub.close,
};
