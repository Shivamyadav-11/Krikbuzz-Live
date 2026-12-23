const express = require('express');
const {
  getOverview,
  listUsers,
  getModerationLogs,
} = require('../controllers/adminController');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

router.use(requireAuth, requireAdmin);

router.get('/overview', getOverview);
router.get('/users', listUsers);
router.get('/moderation', getModerationLogs);

module.exports = router;
