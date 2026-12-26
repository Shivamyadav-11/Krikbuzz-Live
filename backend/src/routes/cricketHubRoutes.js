const express = require('express');
const {
  getCricketHubSummary,
  getCricketCategory,
  getIplPointsTable,
} = require('../controllers/cricketHubController');

const router = express.Router();

router.get('/summary', getCricketHubSummary);
router.get('/ipl/points-table', getIplPointsTable);
router.get('/:category', getCricketCategory);

module.exports = router;
