const env = require('../config/env');
const { getRedisClient } = require('../config/redis');
const PushSubscription = require('../models/PushSubscription');

let vapidConfigured = false;
let lastDemoPushAt = 0;
const DEMO_PUSH_REDIS_KEY = 'krikbuzz:push:demo:cooldown';

function isPushConfigured() {
  return Boolean(
    env.vapidPublicKey &&
      env.vapidPublicKey.trim() &&
      env.vapidPrivateKey &&
      env.vapidPrivateKey.trim()
  );
}

function getWebPushInstance() {
  if (!isPushConfigured()) return null;
  const webPush = require('web-push');
  if (!vapidConfigured) {
    webPush.setVapidDetails(env.vapidSubject, env.vapidPublicKey.trim(), env.vapidPrivateKey.trim());
    vapidConfigured = true;
  }
  return webPush;
}

function resetPushCooldown() {
  lastDemoPushAt = 0;
}

function isValidSubscription(sub) {
  return Boolean(
    sub &&
      typeof sub === 'object' &&
      typeof sub.endpoint === 'string' &&
      /^https:\/\//i.test(sub.endpoint.trim()) &&
      sub.keys &&
      typeof sub.keys.p256dh === 'string' &&
      sub.keys.p256dh.trim().length > 0 &&
      typeof sub.keys.auth === 'string' &&
      sub.keys.auth.trim().length > 0
  );
}

async function saveSubscription({ userId, subscription, matchId = 'demo', userAgent = '' }) {
  if (!userId) throw new Error('userId is required');
  if (!isValidSubscription(subscription)) {
    const err = new Error('Valid HTTPS PushSubscription with keys.p256dh and keys.auth is required');
    err.statusCode = 400;
    throw err;
  }

  const endpoint = subscription.endpoint.trim();
  const doc = await PushSubscription.findOneAndUpdate(
    { endpoint },
    {
      $set: {
        userId,
        endpoint,
        keys: {
          p256dh: subscription.keys.p256dh.trim(),
          auth: subscription.keys.auth.trim(),
        },
        matchId: matchId ? String(matchId).trim() : 'demo',
        userAgent: String(userAgent || '').slice(0, 250),
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();

  return {
    id: doc._id.toString(),
    endpoint: doc.endpoint,
    matchId: doc.matchId,
    createdAt: doc.createdAt,
  };
}

async function deleteSubscription({ userId, endpoint }) {
  if (!endpoint || typeof endpoint !== 'string') {
    const err = new Error('endpoint is required');
    err.statusCode = 400;
    throw err;
  }
  const filter = userId
    ? { userId, endpoint: endpoint.trim() }
    : { endpoint: endpoint.trim() };
  const res = await PushSubscription.deleteOne(filter);
  return { deletedCount: res.deletedCount || 0 };
}

async function listUserSubscriptions(userId) {
  const subs = await PushSubscription.find({ userId })
    .select({ endpoint: 1, matchId: 1, createdAt: 1 })
    .sort({ createdAt: -1 })
    .lean();
  return subs.map((s) => ({
    id: s._id.toString(),
    endpoint: s.endpoint,
    matchId: s.matchId,
    createdAt: s.createdAt,
  }));
}

/**
 * Acquires the per-demo notification rate-limit gate (at most 1 notification per minute).
 * Uses Redis SET NX PX when connected so multi-instance deployments share the limit.
 */
async function tryAcquireDemoCooldown({ cooldownMs = env.demoPushCooldownMs, getRedis = getRedisClient } = {}) {
  const redis = typeof getRedis === 'function' ? getRedis() : null;
  if (redis && typeof redis.set === 'function') {
    try {
      const ok = await redis.set(DEMO_PUSH_REDIS_KEY, String(Date.now()), {
        NX: true,
        PX: cooldownMs,
      });
      return ok === 'OK' || ok === true;
    } catch {
      // Fall back to process-local timestamp if Redis hiccups
    }
  }

  const now = Date.now();
  if (now - lastDemoPushAt < cooldownMs) {
    return false;
  }
  lastDemoPushAt = now;
  return true;
}

/**
 * Sends Web Push notifications for a wicket delivery.
 * - Enforces at most 1 notification per minute for the demo match.
 * - Automatically deletes expired/gone subscriptions (HTTP 404 or 410).
 */
async function sendWicketNotification(
  { matchId, ball, match = null },
  { webPushImpl = undefined, getRedis = getRedisClient, cooldownMs = env.demoPushCooldownMs } = {}
) {
  if (!ball || !ball.isWicket) {
    return { sent: 0, failed: 0, deleted: 0, skipped: 'not-wicket' };
  }

  const sender = webPushImpl !== undefined ? webPushImpl : getWebPushInstance();
  if (!sender || typeof sender.sendNotification !== 'function') {
    return { sent: 0, failed: 0, deleted: 0, skipped: 'unconfigured' };
  }

  const isDemo = matchId === 'demo' || match?.isDemo === true;
  if (isDemo) {
    const allowed = await tryAcquireDemoCooldown({ cooldownMs, getRedis });
    if (!allowed) {
      return { sent: 0, failed: 0, deleted: 0, skipped: 'rate-limited' };
    }
  }

  const subscriptions = await PushSubscription.find({
    $or: [{ matchId }, { matchId: 'demo', ...(isDemo ? {} : { __never: true }) }],
  }).lean();

  if (subscriptions.length === 0) {
    return { sent: 0, failed: 0, deleted: 0, skipped: 'no-subscribers' };
  }

  const scoreStr =
    ball.totalRuns !== undefined && ball.totalWickets !== undefined
      ? `${ball.totalRuns}/${ball.totalWickets}`
      : '';
  const dismissed = ball.dismissedPlayer || ball.batsman || 'Batter';
  const how = ball.wicketType || 'out';
  const payload = JSON.stringify({
    title: `WICKET! ${match?.title || matchId}`,
    body: `${dismissed} (${how}) off ${ball.bowler || 'bowler'}${scoreStr ? ` • ${scoreStr}` : ''} (${ball.displayOver || ''})`,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: `wicket-${matchId}-${isDemo ? 'demo' : ball.seq}`,
    url: `/match/${matchId}`,
    matchId,
    seq: ball.seq,
  });

  let sent = 0;
  let failed = 0;
  let deleted = 0;

  await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        await sender.sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          payload
        );
        sent += 1;
      } catch (err) {
        const status = err?.statusCode || err?.status;
        if (status === 404 || status === 410) {
          await PushSubscription.deleteOne({ _id: sub._id });
          deleted += 1;
        } else {
          failed += 1;
        }
      }
    })
  );

  return { sent, failed, deleted, skipped: null };
}

module.exports = {
  isPushConfigured,
  isValidSubscription,
  saveSubscription,
  deleteSubscription,
  listUserSubscriptions,
  sendWicketNotification,
  resetPushCooldown,
  DEMO_PUSH_REDIS_KEY,
};
