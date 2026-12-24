const env = require('./env');

let sharedClient = null;
let extraClients = [];
let lastErrorLoggedAt = 0;

const redisState = {
  configured: Boolean(env.redisUrl && env.redisUrl.trim()),
  connected: false,
  mode: 'in-memory',
  lastError: null,
};

function logRedisWarn(message) {
  const now = Date.now();
  if (now - lastErrorLoggedAt < 10000) return; // Throttle noisy reconnect logs
  lastErrorLoggedAt = now;
  console.warn(`[Redis] ${message}`);
}

function redactRedisError(err) {
  const msg = err?.message || 'Redis error';
  // Never leak URLs or credentials if included in an error message
  return msg.replace(/redis(s)?:\/\/[^\s]+/gi, 'redis://[REDACTED]');
}

function getRedisStatus() {
  return {
    configured: Boolean(env.redisUrl && env.redisUrl.trim()),
    connected: Boolean(sharedClient?.isReady),
    mode: sharedClient?.isReady ? 'redis' : 'in-memory',
    lastError: redisState.lastError,
  };
}

function getRedisClient() {
  return sharedClient && sharedClient.isReady ? sharedClient : null;
}

function buildClientOptions(url) {
  return {
    url,
    socket: {
      connectTimeout: env.redisConnectTimeoutMs,
      reconnectStrategy: (retries) => {
        if (retries >= env.redisMaxReconnectAttempts) {
          return false; // Stop retrying and stay on safe in-memory fallback
        }
        return Math.min(200 * Math.pow(2, retries), 2000);
      },
    },
  };
}

async function initRedis(urlOverride = undefined) {
  const url = urlOverride !== undefined ? urlOverride : env.redisUrl;
  redisState.configured = Boolean(url && url.trim());

  if (!url || !url.trim()) {
    redisState.connected = false;
    redisState.mode = 'in-memory';
    redisState.lastError = null;
    console.log('[Redis] REDIS_URL not configured; using safe in-memory fallback');
    return null;
  }

  if (sharedClient && sharedClient.isReady) {
    return sharedClient;
  }

  let pendingClient = null;
  try {
    const { createClient } = require('redis');
    const client = createClient(buildClientOptions(url.trim()));
    pendingClient = client;

    client.on('ready', () => {
      redisState.connected = true;
      redisState.mode = 'redis';
      redisState.lastError = null;
    });
    client.on('end', () => {
      redisState.connected = false;
      redisState.mode = 'in-memory';
    });
    client.on('error', (err) => {
      const safeMsg = redactRedisError(err);
      redisState.connected = false;
      redisState.mode = 'in-memory';
      redisState.lastError = safeMsg;
      logRedisWarn(`Client error: ${safeMsg}`);
    });

    await Promise.race([
      client.connect(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Redis connect timeout')), env.redisConnectTimeoutMs + 500)
      ),
    ]);

    sharedClient = client;
    redisState.connected = true;
    redisState.mode = 'redis';
    redisState.lastError = null;
    console.log('[Redis] Shared client connected');
    return sharedClient;
  } catch (err) {
    const safeMsg = redactRedisError(err);
    redisState.connected = false;
    redisState.mode = 'in-memory';
    redisState.lastError = safeMsg;
    logRedisWarn(`Unavailable (${safeMsg}); falling back to in-memory mode`);
    const toClose = pendingClient || sharedClient;
    if (toClose) {
      try {
        await toClose.disconnect();
      } catch {
        // Ignore cleanup error
      }
    }
    sharedClient = null;
    return null;
  }
}

async function createRedisDuplicate() {
  const base = getRedisClient();
  if (!base) return null;
  try {
    const dup = base.duplicate();
    dup.on('error', (err) => logRedisWarn(`Duplicate client error: ${redactRedisError(err)}`));
    await dup.connect();
    extraClients.push(dup);
    return dup;
  } catch (err) {
    logRedisWarn(`Could not create duplicate client (${redactRedisError(err)})`);
    return null;
  }
}

async function closeRedis() {
  for (const client of extraClients) {
    try {
      if (client.isOpen) await client.quit();
    } catch {
      try {
        await client.disconnect();
      } catch {
        // Ignore
      }
    }
  }
  extraClients = [];

  if (sharedClient) {
    try {
      if (sharedClient.isOpen) await sharedClient.quit();
    } catch {
      try {
        await sharedClient.disconnect();
      } catch {
        // Ignore
      }
    }
    sharedClient = null;
  }

  redisState.connected = false;
  redisState.mode = 'in-memory';
}

module.exports = {
  initRedis,
  getRedisClient,
  createRedisDuplicate,
  getRedisStatus,
  closeRedis,
};
