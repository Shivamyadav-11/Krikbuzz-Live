const express = require('express');
const {
  getCricketHubSummary,
  getCricketCategory,
} = require('../controllers/cricketHubController');

const router = express.Router();

router.get('/summary', getCricketHubSummary);
router.get('/:category', getCricketCategory);

module.exports = router;
