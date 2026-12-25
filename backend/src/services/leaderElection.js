const crypto = require('crypto');
const env = require('../config/env');
const { getRedisClient } = require('../config/redis');

const RENEW_LOCK_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], ARGV[2])
else
  return 0
end
`;

const RELEASE_LOCK_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
else
  return 0
end
`;

/**
 * Distributed Redis leader election with TTL, periodic renewal, atomic release,
 * automatic failover when a leader dies, and safe standalone fallback when Redis is unset.
 */
function createLeaderElector({
  lockKey = 'krikbuzz:leader:demo-engine',
  instanceId = env.instanceId || `${process.pid}-${crypto.randomBytes(4).toString('hex')}`,
  ttlMs = env.leaderLockTtlMs || 10000,
  renewIntervalMs = env.leaderRenewIntervalMs || 3000,
  retryIntervalMs = env.leaderRetryIntervalMs || 2000,
  getRedis = getRedisClient,
  onBecomeLeader = null,
  onLoseLeadership = null,
  allowStandalone = true,
} = {}) {
  let isLeader = false;
  let mode = 'idle';
  let timer = null;
  let running = false;
  let busy = false;
  let lastAcquiredAt = null;
  let lastRenewedAt = null;
  let lastError = null;

  async function transitionToLeader(nextMode) {
    if (isLeader) return;
    isLeader = true;
    mode = nextMode;
    lastAcquiredAt = new Date().toISOString();
    lastRenewedAt = lastAcquiredAt;
    lastError = null;
    console.log(`[LEADER] Instance "${instanceId}" acquired leadership (${nextMode}, key=${lockKey})`);
    if (typeof onBecomeLeader === 'function') {
      try {
        await onBecomeLeader({ instanceId, mode: nextMode });
      } catch (err) {
        console.error(`[LEADER] onBecomeLeader error: ${err.message}`);
      }
    }
  }

  async function transitionToFollower(reason = 'lost') {
    if (!isLeader) return;
    isLeader = false;
    console.warn(`[LEADER] Instance "${instanceId}" stepped down (${reason}, key=${lockKey})`);
    if (typeof onLoseLeadership === 'function') {
      try {
        await onLoseLeadership({ instanceId, reason });
      } catch (err) {
        console.error(`[LEADER] onLoseLeadership error: ${err.message}`);
      }
    }
  }

  async function tick() {
    if (!running || busy) return;
    busy = true;
    try {
      const redis = typeof getRedis === 'function' ? getRedis() : null;
      if (!redis) {
        if (allowStandalone) {
          mode = 'standalone';
          await transitionToLeader('standalone');
        } else {
          mode = 'redis-unavailable';
          await transitionToFollower('redis-unavailable');
        }
        return;
      }

      mode = 'redis';
      if (isLeader) {
        try {
          const renewed = await redis.eval(RENEW_LOCK_LUA, {
            keys: [lockKey],
            arguments: [instanceId, String(ttlMs)],
          });
          if (Number(renewed) === 1) {
            lastRenewedAt = new Date().toISOString();
            lastError = null;
          } else {
            await transitionToFollower('lock-expired-or-stolen');
          }
        } catch (err) {
          lastError = err?.message || 'Redis renew error';
          await transitionToFollower('renew-error');
        }
        return;
      }

      // Follower: attempt atomic NX PX acquire
      try {
        const res = await redis.set(lockKey, instanceId, { NX: true, PX: ttlMs });
        if (res === 'OK' || res === true) {
          await transitionToLeader('redis');
        }
      } catch (err) {
        lastError = err?.message || 'Redis acquire error';
      }
    } finally {
      busy = false;
      if (running) {
        const delay = isLeader ? renewIntervalMs : retryIntervalMs;
        timer = setTimeout(tick, Math.max(20, delay));
        if (typeof timer.unref === 'function') timer.unref();
      }
    }
  }

  async function start() {
    if (running) return isLeader;
    running = true;
    await tick();
    return isLeader;
  }

  async function stop() {
    running = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }

    const wasLeader = isLeader;
    if (wasLeader) {
      const redis = typeof getRedis === 'function' ? getRedis() : null;
      if (redis && typeof redis.eval === 'function') {
        try {
          await redis.eval(RELEASE_LOCK_LUA, {
            keys: [lockKey],
            arguments: [instanceId],
          });
        } catch {
          // Lock will expire naturally after ttlMs
        }
      }
    }

    await transitionToFollower('shutdown');
    mode = 'stopped';
  }

  function getStatus() {
    return {
      instanceId,
      isLeader,
      mode,
      lockKey,
      ttlMs,
      renewIntervalMs,
      retryIntervalMs,
      lastAcquiredAt,
      lastRenewedAt,
      lastError,
    };
  }

  return {
    start,
    stop,
    tick,
    isLeader: () => isLeader,
    getInstanceId: () => instanceId,
    getStatus,
    RENEW_LOCK_LUA,
    RELEASE_LOCK_LUA,
  };
}

let defaultElector = null;

function setDefaultLeaderElector(elector) {
  defaultElector = elector;
}

function getDefaultLeaderStatus() {
  if (!defaultElector) {
    return {
      instanceId: env.instanceId,
      isLeader: false,
      mode: 'uninitialized',
    };
  }
  return defaultElector.getStatus();
}

module.exports = {
  createLeaderElector,
  setDefaultLeaderElector,
  getDefaultLeaderStatus,
  RENEW_LOCK_LUA,
  RELEASE_LOCK_LUA,
};
