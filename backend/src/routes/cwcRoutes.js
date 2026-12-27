const express = require('express');
const cwc2027Service = require('../services/cwc2027Service');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

// Public read endpoints
router.get('/overview', async (_req, res, next) => {
  try {
    return res.status(200).json(await cwc2027Service.getOverview());
  } catch (err) {
    return next(err);
  }
});

router.get('/fixtures', async (req, res, next) => {
  try {
    return res.status(200).json(
      await cwc2027Service.getFixtures({
        stage: req.query.stage || '',
        status: req.query.status || '',
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/standings', async (_req, res, next) => {
  try {
    const ov = await cwc2027Service.getOverview();
    return res.status(200).json({
      competitionId: ov.competitionId,
      dataClassification: 'SIMULATED',
      label: ov.label,
      standings: ov.standings,
    });
  } catch (err) {
    return next(err);
  }
});

// Admin-only controls
router.post('/start', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    return res.status(200).json(
      await cwc2027Service.startTournament({
        ballIntervalMs: req.body?.ballIntervalMs,
        maxOvers: req.body?.maxOvers ? Math.min(20, Number(req.body.maxOvers) || 20) : 20,
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/pause', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    return res.status(200).json(await cwc2027Service.pauseSimulation());
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
