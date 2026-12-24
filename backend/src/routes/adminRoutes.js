const express = require('express');
const {
  getOverview,
  listUsers,
  getModerationLogs,
} = require('../controllers/adminController');
const {
  adminListFixtures,
  adminTriggerSync,
  adminGetSyncStatus,
  adminUpdateFixture,
} = require('../controllers/fixtureController');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

router.use(requireAuth, requireAdmin);

router.get('/overview', getOverview);
router.get('/users', listUsers);
router.get('/moderation', getModerationLogs);

// Fixture sync & management (ADMIN only)
router.get('/fixtures', adminListFixtures);
router.get('/fixtures/sync-status', adminGetSyncStatus);
router.post('/fixtures/sync', adminTriggerSync);
router.patch('/fixtures/:id', adminUpdateFixture);

module.exports = router;
