const express = require('express');
const { signup, login, me } = require('../controllers/authController');
const { requireAuth } = require('../middleware/auth');
const { authRateLimiter } = require('../middleware/rateLimit');

const router = express.Router();

router.post('/signup', authRateLimiter.middleware, signup);
router.post('/login', authRateLimiter.middleware, login);
router.get('/me', requireAuth, me);

module.exports = router;
