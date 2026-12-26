const express = require('express');
const iplTournamentService = require('../services/iplTournamentService');
const iplFixtureRunner = require('../services/iplFixtureRunner');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { AppError } = require('../middleware/errorHandler');

const router = express.Router();

// Public read-only endpoints (all tagged SIMULATED – NOT AN OFFICIAL IPL MATCH)
router.get('/overview', async (_req, res, next) => {
  try {
    return res.status(200).json(await iplTournamentService.getOverview());
  } catch (err) {
    return next(err);
  }
});

router.get('/fixtures', async (req, res, next) => {
  try {
    return res.status(200).json(
      await iplTournamentService.getFixtures({
        stage: req.query.stage || 'all',
        status: req.query.status || '',
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/points-table', async (_req, res, next) => {
  try {
    const ov = await iplTournamentService.getOverview();
    return res.status(200).json({
      competitionId: ov.competitionId,
      dataClassification: 'SIMULATED',
      label: ov.label,
      ...ov.pointsTable,
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/playoffs', async (_req, res, next) => {
  try {
    const ov = await iplTournamentService.getOverview();
    return res.status(200).json({
      competitionId: ov.competitionId,
      dataClassification: 'SIMULATED',
      label: ov.label,
      playoffs: ov.playoffs,
      champion: ov.champion,
      runnerUp: ov.runnerUp,
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/logs', async (_req, res, next) => {
  try {
    const ov = await iplTournamentService.getOverview();
    return res.status(200).json({
      competitionId: ov.competitionId,
      dataClassification: 'SIMULATED',
      label: ov.label,
      logs: ov.logs,
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/matches/:matchId', async (req, res, next) => {
  try {
    const detail = await iplTournamentService.getMatchDetail(String(req.params.matchId || '').trim());
    if (!detail) {
      throw new AppError(404, `Simulated match "${req.params.matchId}" not found`);
    }
    return res.status(200).json(detail);
  } catch (err) {
    return next(err);
  }
});

// Admin-only simulation controls
router.post('/start', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    return res.status(200).json(
      await iplTournamentService.startTournament({
        ballIntervalMs: req.body?.ballIntervalMs,
        allowFutureOverride: req.body?.allowFutureOverride,
        autoProgress: req.body?.autoProgress,
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.put('/auto-progress', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    return res.status(200).json(await iplTournamentService.setAutoProgress(req.body?.enabled));
  } catch (err) {
    return next(err);
  }
});

router.post('/pause', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    return res.status(200).json(await iplTournamentService.pauseSimulation());
  } catch (err) {
    return next(err);
  }
});

router.post('/resume', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    return res.status(200).json(await iplTournamentService.resumeSimulation());
  } catch (err) {
    return next(err);
  }
});

router.post('/next-match', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    return res.status(200).json(
      await iplTournamentService.startNextMatch({
        allowFutureOverride: req.body?.allowFutureOverride === true,
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.put('/interval', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    return res.status(200).json(await iplTournamentService.setBallInterval(req.body?.ballIntervalMs));
  } catch (err) {
    return next(err);
  }
});

router.post('/reset', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    return res.status(200).json(
      await iplTournamentService.resetSimulation({ confirm: req.body?.confirm === true })
    );
  } catch (err) {
    return next(err);
  }
});

// Connected Fixture-Collection Development Simulation Runner (reads real Fixture records!)
router.get('/dev-runner/state', (_req, res) => {
  return res.status(200).json(iplFixtureRunner.getState());
});

router.post('/dev-runner/start', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    return res.status(200).json(await iplFixtureRunner.startDevRun(req.body || {}));
  } catch (err) {
    return next(err);
  }
});

router.post('/dev-runner/pause', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    return res.status(200).json(await iplFixtureRunner.pause());
  } catch (err) {
    return next(err);
  }
});

router.post('/dev-runner/resume', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    return res.status(200).json(await iplFixtureRunner.resume());
  } catch (err) {
    return next(err);
  }
});

router.post('/dev-runner/next-match', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    return res.status(200).json(
      await iplFixtureRunner.claimAndStartNextFixture({
        allowFutureOverride: req.body?.allowFutureOverride === true,
        maxOvers: req.body?.maxOvers,
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/dev-runner/stop', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    return res.status(200).json(await iplFixtureRunner.stopSafely());
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
