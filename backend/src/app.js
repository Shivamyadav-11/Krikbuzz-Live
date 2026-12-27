const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const env = require('./config/env');
const healthRoutes = require('./routes/healthRoutes');
const authRoutes = require('./routes/authRoutes');
const matchRoutes = require('./routes/matchRoutes');
const fixtureRoutes = require('./routes/fixtureRoutes');
const cricketHubRoutes = require('./routes/cricketHubRoutes');
const iplSimRoutes = require('./routes/iplSimRoutes');
const cwcRoutes = require('./routes/cwcRoutes');
const testSimRoutes = require('./routes/testSimRoutes');
const { teamsRouter, playersRouter } = require('./routes/teamPlayerRoutes');
const pushRoutes = require('./routes/pushRoutes');
const adminRoutes = require('./routes/adminRoutes');
const { getGlobalLeaderboard } = require('./controllers/predictionController');
const { AppError, notFoundHandler, errorHandler } = require('./middleware/errorHandler');

function createApp() {
  const app = express();

  if (env.isProduction) {
    app.set('trust proxy', 1);
  }

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  const allowedOrigins = env.corsOrigin
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const allowWildcard = !env.isProduction && allowedOrigins.includes('*');

  app.use(
    cors({
      origin: (origin, callback) => {
        if (
          !origin ||
          !env.isProduction ||
          allowWildcard ||
          allowedOrigins.includes(origin)
        ) {
          return callback(null, true);
        }
        return callback(new AppError(403, `Origin ${origin} not allowed by CORS`));
      },
      credentials: !allowWildcard,
    })
  );

  app.use(express.json({ limit: '1mb' }));

  app.use('/api', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.get('/api/leaderboard', getGlobalLeaderboard);
  app.use('/api/matches', matchRoutes);
  app.use('/api/fixtures', fixtureRoutes);
  app.use('/api/cricket', cricketHubRoutes);
  app.use('/api/ipl-sim', iplSimRoutes);
  app.use('/api/cwc-2027', cwcRoutes);
  app.use('/api/test-sim', testSimRoutes);
  app.use('/api/teams', teamsRouter);
  app.use('/api/players', playersRouter);
  app.use('/api/push', pushRoutes);
  app.use('/api/admin', adminRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = createApp;
