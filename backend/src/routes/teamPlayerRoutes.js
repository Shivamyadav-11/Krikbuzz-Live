const express = require('express');
const {
  getIpl2027Meta,
  listTeams,
  getTeamDetail,
  listPlayers,
  getPlayerDetail,
} = require('../controllers/teamPlayerController');

const teamsRouter = express.Router();
teamsRouter.get('/ipl-2027/meta', getIpl2027Meta);
teamsRouter.get('/', listTeams);
teamsRouter.get('/:teamId', getTeamDetail);

const playersRouter = express.Router();
playersRouter.get('/', listPlayers);
playersRouter.get('/:playerId', getPlayerDetail);

module.exports = { teamsRouter, playersRouter };
