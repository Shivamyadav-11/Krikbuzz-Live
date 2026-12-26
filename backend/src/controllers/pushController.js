const env = require('../config/env');
const {
  isPushConfigured,
  saveSubscription,
  deleteSubscription,
  listUserSubscriptions,
} = require('../services/pushService');

function getPublicKey(_req, res) {
  const enabled = isPushConfigured();
  return res.status(200).json({
    enabled,
    publicKey: enabled ? env.vapidPublicKey.trim() : null,
  });
}

async function getPushStatus(req, res, next) {
  try {
    const subscriptions = await listUserSubscriptions(req.user._id);
    return res.status(200).json({
      enabled: isPushConfigured(),
      subscribed: subscriptions.length > 0,
      count: subscriptions.length,
      subscriptions,
    });
  } catch (err) {
    return next(err);
  }
}

async function subscribe(req, res, next) {
  try {
    const { subscription, matchId = 'demo' } = req.body || {};
    const saved = await saveSubscription({
      userId: req.user._id,
      subscription,
      matchId,
      userAgent: req.headers['user-agent'] || '',
    });
    return res.status(201).json({
      subscribed: true,
      subscription: saved,
    });
  } catch (err) {
    return next(err);
  }
}

async function unsubscribe(req, res, next) {
  try {
    const endpoint = req.body?.endpoint || req.query?.endpoint;
    const result = await deleteSubscription({
      userId: req.user._id,
      endpoint,
    });
    return res.status(200).json({
      subscribed: false,
      deletedCount: result.deletedCount,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getPublicKey,
  getPushStatus,
  subscribe,
  unsubscribe,
};
