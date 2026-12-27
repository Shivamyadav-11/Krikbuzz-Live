const mongoose = require('mongoose');
const Match = require('../models/Match');
const Ball = require('../models/Ball');
const Chat = require('../models/Chat');
const Prediction = require('../models/Prediction');

const IPL_SIM_MATCH_ID_RE = /^(ipl2027-sim-|ipl-2027-sim-state$|cwc2027-sim-|cwc-2027-sim-state$|test2027-sim-|test-2027-sim-state$)/i;
const FORBIDDEN_DB_NAMES = new Set(['krikbuzz_live', 'admin', 'local', 'config']);
const LOCALHOST_HOST_RE = /^(127\.0\.0\.1|localhost|::1|\[::1\]|0\.0\.0\.0)$/i;

let simConn = null;
let simMatchModel = null;
let simBallModel = null;
let simChatModel = null;
let simPredictionModel = null;
let simTarget = null;
let connectingPromise = null;

function isLocalhostUri(rawUri = '') {
  const { host } = parseMongoTarget(rawUri);
  return Boolean(host && LOCALHOST_HOST_RE.test(host.trim()));
}

function isAtlasHost(host = '') {
  return /mongodb\.net/i.test(String(host || ''));
}

function canReuseSharedConnection() {
  if (!mongoose.connection || mongoose.connection.readyState !== 1) return false;
  const host = mongoose.connection.host || '';
  const dbName = mongoose.connection.name || '';
  const isOriginalDb = FORBIDDEN_DB_NAMES.has(String(dbName || '').toLowerCase());
  // NEVER allow simulated writes against production/original krikbuzz_live or system databases
  if (isOriginalDb) return false;
  const isAtlas = isAtlasHost(host);
  if (isAtlas && process.env.ALLOW_ATLAS_IPL_SIM !== 'true') return false;
  if (process.env.NODE_ENV === 'production' && process.env.IPL_SIM_ALLOW_PROD !== 'true') {
    return false;
  }
  return Boolean(dbName);
}

async function waitForMongooseReady(timeoutMs = 15000) {
  const conn = mongoose.connection;
  if (!conn) {
    throw new Error('Shared Mongoose connection is not initialized.');
  }
  if (conn.readyState === 1) {
    return conn;
  }
  if (conn.readyState !== 2) {
    throw new Error(
      `Shared MongoDB connection is not ready (readyState=${conn.readyState}). Ensure connectDB() completes before starting tournament schedulers.`
    );
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      conn.removeListener('connected', onConnected);
      conn.removeListener('error', onError);
    };
    const onConnected = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(conn);
    };
    const onError = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err || new Error('Shared MongoDB connection failed while waiting for readiness.'));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for shared MongoDB connection.`));
    }, Math.max(500, Number(timeoutMs) || 15000));
    if (typeof timer.unref === 'function') timer.unref();

    conn.once('connected', onConnected);
    conn.once('error', onError);
  });
}

function isIplSimMatchId(matchId) {
  return typeof matchId === 'string' && IPL_SIM_MATCH_ID_RE.test(matchId.trim());
}

function parseMongoTarget(rawUri = '') {
  const uri = String(rawUri || '').trim();
  if (!uri) return { host: null, db: null, isSrv: false, isAtlas: false };
  const isSrv = /^mongodb\+srv:\/\//i.test(uri);
  const isAtlas = isSrv || /mongodb\.net/i.test(uri);
  let host = null;
  let db = null;
  try {
    const withoutScheme = uri.replace(/^mongodb(\+srv)?:\/\//i, '');
    const afterAuth = withoutScheme.includes('@')
      ? withoutScheme.slice(withoutScheme.lastIndexOf('@') + 1)
      : withoutScheme;
    const slashIdx = afterAuth.indexOf('/');
    const queryIdx = afterAuth.indexOf('?');
    const hostPart = slashIdx >= 0 ? afterAuth.slice(0, slashIdx) : queryIdx >= 0 ? afterAuth.slice(0, queryIdx) : afterAuth;
    const firstHost = hostPart.split(',')[0].trim();
    if (firstHost.startsWith('[')) {
      const endBracket = firstHost.indexOf(']');
      host = endBracket >= 0 ? firstHost.slice(0, endBracket + 1) : firstHost;
    } else {
      host = firstHost.split(':')[0] || null;
    }
    if (slashIdx >= 0) {
      const pathPart = afterAuth.slice(slashIdx + 1);
      const qIdx = pathPart.indexOf('?');
      db = (qIdx >= 0 ? pathPart.slice(0, qIdx) : pathPart).trim() || null;
    }
  } catch {
    // Keep nulls if unparseable
  }
  return { host, db, isSrv, isAtlas };
}

function validateSimDbTarget({ uri = '', host = '', dbName = '' } = {}) {
  const parsed = uri ? parseMongoTarget(uri) : { host: null, db: null, isSrv: false, isAtlas: false };
  const finalHost = host || parsed.host || '';
  const finalDb = dbName || parsed.db || '';
  const isAtlas = parsed.isAtlas || /mongodb\.net/i.test(finalHost);
  const isOriginalDb = FORBIDDEN_DB_NAMES.has(String(finalDb || '').toLowerCase());

  if (isAtlas && process.env.ALLOW_ATLAS_IPL_SIM !== 'true') {
    return {
      safe: false,
      isAtlas: true,
      isOriginalDb,
      host: finalHost || null,
      db: finalDb || null,
      reason:
        'Safety block: Refusing to open a separate simulation connection to MongoDB Atlas. Leave IPL_SIM_MONGODB_URI unset in production to reuse the shared Mongoose connection, or set ALLOW_ATLAS_IPL_SIM=true explicitly.',
    };
  }

  if (isOriginalDb) {
    return {
      safe: false,
      isAtlas,
      isOriginalDb: true,
      host: finalHost || null,
      db: finalDb || null,
      reason: `Safety block: Refusing to run IPL simulation writes against original database "${finalDb}". Use an isolated database such as krikbuzz_live_sim.`,
    };
  }

  if (!finalDb) {
    return {
      safe: false,
      isAtlas,
      isOriginalDb: false,
      host: finalHost || null,
      db: null,
      reason: 'Safety block: Simulation MongoDB URI must specify an isolated database name (e.g. krikbuzz_live_sim).',
    };
  }

  return {
    safe: true,
    isAtlas,
    isOriginalDb: false,
    host: finalHost || '127.0.0.1',
    db: finalDb,
    reason: null,
  };
}

function bindModels(conn) {
  simMatchModel = conn.models.Match || conn.model('Match', Match.schema);
  simBallModel = conn.models.Ball || conn.model('Ball', Ball.schema);
  simBallModel.buildCycleFilter = Ball.buildCycleFilter;
  simChatModel = conn.models.Chat || conn.model('Chat', Chat.schema);
  simPredictionModel = conn.models.Prediction || conn.model('Prediction', Prediction.schema);
}

async function connectIplSimDb(uri) {
  const check = validateSimDbTarget({ uri });
  if (!check.safe) {
    throw new Error(check.reason);
  }

  if (simConn && simConn.readyState === 1 && simMatchModel && simBallModel && simChatModel && simPredictionModel) {
    return {
      Match: simMatchModel,
      Ball: simBallModel,
      Chat: simChatModel,
      Prediction: simPredictionModel,
      target: simTarget,
      dedicated: true,
    };
  }

  if (connectingPromise) return connectingPromise;

  connectingPromise = (async () => {
    const conn = mongoose.createConnection(uri, {
      serverSelectionTimeoutMS: 5000,
    });
    await conn.asPromise();
    const postCheck = validateSimDbTarget({
      host: conn.host,
      dbName: conn.name,
    });
    if (!postCheck.safe) {
      await conn.close().catch(() => {});
      throw new Error(postCheck.reason);
    }
    simConn = conn;
    bindModels(conn);
    simTarget = {
      host: conn.host || check.host,
      db: conn.name || check.db,
      isAtlas: false,
      isOriginalDb: false,
      dedicated: true,
      safe: true,
    };
    console.log(
      `[IPL-SIM-DB] Connected to isolated simulation database: ${simTarget.host}/${simTarget.db}`
    );
    return {
      Match: simMatchModel,
      Ball: simBallModel,
      Chat: simChatModel,
      Prediction: simPredictionModel,
      target: simTarget,
      dedicated: true,
    };
  })();

  try {
    return await connectingPromise;
  } finally {
    connectingPromise = null;
  }
}

function isDedicatedSimDbActive() {
  return Boolean(
    simConn &&
      simConn.readyState === 1 &&
      simMatchModel &&
      simBallModel &&
      simChatModel &&
      simPredictionModel
  );
}

function buildSharedModelsPayload() {
  const host = mongoose.connection?.host || '';
  const db = mongoose.connection?.name || '';
  const isProd = process.env.NODE_ENV === 'production';
  const isAtlas = isAtlasHost(host);
  const isOriginalDb = FORBIDDEN_DB_NAMES.has(String(db || '').toLowerCase());
  const prodAllowed = !isProd || process.env.IPL_SIM_ALLOW_PROD === 'true';
  const atlasAllowed = !isAtlas || process.env.ALLOW_ATLAS_IPL_SIM === 'true';
  return {
    Match,
    Ball,
    Chat,
    Prediction,
    dedicated: false,
    target: {
      host: host || null,
      db: db || null,
      isAtlas,
      isOriginalDb,
      dedicated: false,
      shared: true,
      safe: Boolean(db) && !isOriginalDb && atlasAllowed && prodAllowed,
    },
  };
}

async function ensureSimDbConnected({ simUri = '', timeoutMs = 15000 } = {}) {
  if (isDedicatedSimDbActive()) {
    return {
      Match: simMatchModel,
      Ball: simBallModel,
      Chat: simChatModel,
      Prediction: simPredictionModel,
      dedicated: true,
      target: simTarget,
    };
  }

  const isProd = process.env.NODE_ENV === 'production';
  const configuredUri = String(simUri || process.env.IPL_SIM_MONGODB_URI || '').trim();

  if (configuredUri) {
    if (isProd && isLocalhostUri(configuredUri)) {
      throw new Error(
        'Safety block: Refusing to use localhost IPL_SIM_MONGODB_URI in production and refusing to fall back to the shared production database. Configure a separate production simulation database URI.'
      );
    }
    return connectIplSimDb(configuredUri);
  }

  // Never silently fall back to production/Atlas or original krikbuzz_live database
  await waitForMongooseReady(timeoutMs);
  if (!canReuseSharedConnection()) {
    const dbName = mongoose.connection?.name || '';
    const isOriginalDb = FORBIDDEN_DB_NAMES.has(String(dbName || '').toLowerCase());
    if (isOriginalDb) {
      throw new Error(
        `Safety block: Refusing to run simulation writes against protected database "${dbName}". Configure IPL_SIM_MONGODB_URI to a separate isolated simulation database.`
      );
    }
    if (isProd && process.env.IPL_SIM_ALLOW_PROD !== 'true') {
      throw new Error(
        'Safety block: Production simulation is disabled (IPL_SIM_ALLOW_PROD must be "true" with a separate simulation database).'
      );
    }
    const check = validateSimDbTarget({
      host: mongoose.connection.host,
      dbName,
    });
    throw new Error(
      check.reason ||
        'Safety block: Shared MongoDB connection is not allowed for simulation writes. Configure IPL_SIM_MONGODB_URI to an isolated simulation database.'
    );
  }
  return buildSharedModelsPayload();
}

function getSimModels() {
  if (isDedicatedSimDbActive()) {
    return {
      Match: simMatchModel,
      Ball: simBallModel,
      Chat: simChatModel,
      Prediction: simPredictionModel,
      dedicated: true,
      target: simTarget,
    };
  }
  if (canReuseSharedConnection()) {
    return buildSharedModelsPayload();
  }
  return null;
}

function getSimDatabaseTargetInfo() {
  if (isDedicatedSimDbActive() && simTarget) {
    return { ...simTarget };
  }
  const host = mongoose.connection?.host || '';
  const db = mongoose.connection?.name || '';
  const isProd = process.env.NODE_ENV === 'production';
  const isAtlas = isAtlasHost(host);
  const isOriginalDb = FORBIDDEN_DB_NAMES.has(String(db || '').toLowerCase());
  const ready = mongoose.connection?.readyState === 1;
  const prodAllowed = !isProd || process.env.IPL_SIM_ALLOW_PROD === 'true';
  const atlasAllowed = !isAtlas || process.env.ALLOW_ATLAS_IPL_SIM === 'true';
  return {
    host: host || null,
    db: db || null,
    isAtlas,
    isOriginalDb,
    dedicated: false,
    shared: true,
    ready,
    safe: ready && Boolean(db) && !isOriginalDb && atlasAllowed && prodAllowed,
  };
}

function getModelsForMatchId(matchId) {
  if (isIplSimMatchId(matchId) && isDedicatedSimDbActive()) {
    return {
      Match: simMatchModel,
      Ball: simBallModel,
      Chat: simChatModel,
      Prediction: simPredictionModel,
      dedicated: true,
    };
  }
  return { Match, Ball, Chat, Prediction, dedicated: false };
}

async function closeIplSimDb() {
  const toClose = simConn;
  simConn = null;
  simMatchModel = null;
  simBallModel = null;
  simChatModel = null;
  simPredictionModel = null;
  simTarget = null;
  if (toClose) {
    await toClose.close().catch(() => {});
    console.log('[IPL-SIM-DB] Closed isolated simulation database connection');
  }
}

module.exports = {
  isIplSimMatchId,
  isLocalhostUri,
  isAtlasHost,
  waitForMongooseReady,
  canReuseSharedConnection,
  validateSimDbTarget,
  connectIplSimDb,
  ensureSimDbConnected,
  closeIplSimDb,
  isDedicatedSimDbActive,
  getSimModels,
  getSimDatabaseTargetInfo,
  getModelsForMatchId,
};
