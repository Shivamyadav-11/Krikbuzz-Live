const express = require('express');
const testMatchService = require('../services/testMatchService');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

// Public read endpoints
router.get('/overview', async (_req, res, next) => {
  try {
    return res.status(200).json(await testMatchService.getOverview());
  } catch (err) {
    return next(err);
  }
});

router.get('/fixtures', async (req, res, next) => {
  try {
    return res.status(200).json(
      await testMatchService.getFixtures({
        seriesId: req.query.seriesId || '',
        status: req.query.status || '',
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/series', async (_req, res, next) => {
  try {
    const ov = await testMatchService.getOverview();
    return res.status(200).json({
      competitionId: ov.competitionId,
      format: ov.format,
      dataClassification: 'SIMULATED',
      label: ov.label,
      series: ov.series,
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/matches/:matchId', async (req, res, next) => {
  try {
    const detail = await testMatchService.getMatchDetail(req.params.matchId);
    if (!detail) return res.status(404).json({ error: `Test match "${req.params.matchId}" not found.` });
    return res.status(200).json(detail);
  } catch (err) {
    return next(err);
  }
});

// Admin-only controls
router.post('/start', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    return res.status(200).json(
      await testMatchService.startTournament({
        ballIntervalMs: req.body?.ballIntervalMs,
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/pause', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    return res.status(200).json(await testMatchService.pauseSimulation());
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
