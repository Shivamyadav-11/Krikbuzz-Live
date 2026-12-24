const express = require('express');
const {
  listFixtures,
  getFixtureSummary,
  listCompetitions,
  listTeams,
  getFixtureById,
} = require('../controllers/fixtureController');

const router = express.Router();

router.get('/', listFixtures);
router.get('/summary', getFixtureSummary);
router.get('/competitions', listCompetitions);
router.get('/teams', listTeams);
router.get('/:id', getFixtureById);

module.exports = router;
