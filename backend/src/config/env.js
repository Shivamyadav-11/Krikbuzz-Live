const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';

if (isProduction) {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.trim().length < 32) {
    throw new Error(
      'Fatal configuration error: JWT_SECRET must be set and at least 32 characters in production.'
    );
  }
  if (!process.env.MONGODB_URI) {
    throw new Error('Fatal configuration error: MONGODB_URI must be set in production.');
  }
}

const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv,
  isProduction,
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/krikbuzz_live',
  jwtSecret: process.env.JWT_SECRET || 'krikbuzz_dev_secret_change_me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  redisUrl: process.env.REDIS_URL || '',
  redisConnectTimeoutMs: Math.max(1000, Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 3000),
  redisMaxReconnectAttempts: Math.max(0, Number(process.env.REDIS_MAX_RECONNECT_ATTEMPTS ?? 3)),
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite',
  geminiTimeoutMs: Math.max(1000, Number(process.env.GEMINI_TIMEOUT_MS) || 6000),
  geminiMaxRetries: Math.min(3, Math.max(0, Number(process.env.GEMINI_MAX_RETRIES ?? 1))),
  simulatorEnabled: process.env.SIMULATOR_ENABLED !== 'false',
  simulatorIntervalMs: Math.max(1000, Number(process.env.SIMULATOR_INTERVAL_MS) || 3000),
  adminName: process.env.ADMIN_NAME || 'Match Admin',
  adminEmail: process.env.ADMIN_EMAIL || 'admin@krikbuzz.live',
  adminPassword: process.env.ADMIN_PASSWORD || '',
};

module.exports = env;
