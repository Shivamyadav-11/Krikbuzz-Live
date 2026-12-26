const express = require('express');
const {
  getPublicKey,
  getPushStatus,
  subscribe,
  unsubscribe,
} = require('../controllers/pushController');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/public-key', getPublicKey);
router.get('/status', requireAuth, getPushStatus);
router.post('/subscribe', requireAuth, subscribe);
router.delete('/unsubscribe', requireAuth, unsubscribe);

module.exports = router;
