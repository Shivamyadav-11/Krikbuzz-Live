const express = require('express');
const {
  getOverview,
  listUsers,
  getModerationLogs,
  getDemoTeams,
  setDemoTeams,
} = require('../controllers/adminController');
const {
  adminListFixtures,
  adminTriggerSync,
  adminGetSyncStatus,
  adminUpdateFixture,
} = require('../controllers/fixtureController');
const {
  adminGetTeamPlayerSyncStatus,
  adminSyncTeams,
  adminSyncSquads,
  adminSyncPlayers,
  adminSyncIpl2027,
  adminSyncIplTeams,
  adminSyncInternationalTeams,
  adminSyncT20iSquads,
  adminSyncTestSquads,
} = require('../controllers/teamPlayerController');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

router.use(requireAuth, requireAdmin);

router.get('/overview', getOverview);
router.get('/users', listUsers);
router.get('/moderation', getModerationLogs);

// Demo match team selection (ADMIN only; applies from next cycle)
router.get('/demo/teams', getDemoTeams);
router.put('/demo/teams', setDemoTeams);

// Fixture sync & management (ADMIN only)
router.get('/fixtures', adminListFixtures);
router.get('/fixtures/sync-status', adminGetSyncStatus);
router.post('/fixtures/sync', adminTriggerSync);
router.patch('/fixtures/:id', adminUpdateFixture);

// Team, squad & player sync (ADMIN only)
router.get('/teams/sync-status', adminGetTeamPlayerSyncStatus);
router.post('/teams/sync', adminSyncTeams);
router.post('/squads/sync', adminSyncSquads);
router.post('/players/sync', adminSyncPlayers);
router.post('/ipl-2027/sync', adminSyncIpl2027);

// Unified Cricket Hub granular sync actions (ADMIN only)
router.post('/sync/ipl-teams', adminSyncIplTeams);
router.post('/sync/ipl-squads', adminSyncIpl2027);
router.post('/sync/international-teams', adminSyncInternationalTeams);
router.post('/sync/t20i-squads', adminSyncT20iSquads);
router.post('/sync/test-squads', adminSyncTestSquads);

module.exports = router;
