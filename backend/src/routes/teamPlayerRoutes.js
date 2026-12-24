const express = require('express');
const {
  listTeams,
  getTeamDetail,
  listPlayers,
  getPlayerDetail,
} = require('../controllers/teamPlayerController');

const teamsRouter = express.Router();
teamsRouter.get('/', listTeams);
teamsRouter.get('/:teamId', getTeamDetail);

const playersRouter = express.Router();
playersRouter.get('/', listPlayers);
playersRouter.get('/:playerId', getPlayerDetail);

module.exports = { teamsRouter, playersRouter };
