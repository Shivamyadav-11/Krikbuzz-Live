const dotenv = require('dotenv');
const path = require('path');
const { configureDns } = require('./dns');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';

// Apply DNS configuration before any Mongoose/SRV connection initializes
const dnsResult = configureDns({
  rawServers: process.env.DNS_SERVERS,
  isProduction,
});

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
  dnsServers: dnsResult.servers,
  dnsSource: dnsResult.source,
  jwtSecret: process.env.JWT_SECRET || 'krikbuzz_dev_secret_change_me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  redisUrl: process.env.REDIS_URL || '',
  redisConnectTimeoutMs: Math.max(1000, Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 3000),
  redisMaxReconnectAttempts: Math.max(0, Number(process.env.REDIS_MAX_RECONNECT_ATTEMPTS ?? 3)),
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite',
  geminiTimeoutMs: Math.min(30000, Math.max(1000, Number(process.env.GEMINI_TIMEOUT_MS) || 6000)),
  geminiMaxRetries: Math.min(3, Math.max(0, Number(process.env.GEMINI_MAX_RETRIES ?? 1))),
  geminiMaxRpm: Math.max(1, Number(process.env.GEMINI_MAX_RPM) || 12),
  geminiMaxTpm: Math.max(1000, Number(process.env.GEMINI_MAX_TPM) || 120000),
  geminiMaxConcurrent: Math.max(1, Math.min(10, Number(process.env.GEMINI_MAX_CONCURRENT) || 2)),
  groqApiKey: process.env.GROQ_API_KEY || '',
  groqModel: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
  commentaryBatchSize: Math.min(6, Math.max(1, Number(process.env.COMMENTARY_BATCH_SIZE) || 3)),
  commentaryBatchMaxWaitMs: Math.max(500, Number(process.env.COMMENTARY_BATCH_MAX_WAIT_MS) || 8000),
  simulatorEnabled: process.env.SIMULATOR_ENABLED !== 'false',
  simulatorIntervalMs: Math.max(1000, Number(process.env.SIMULATOR_INTERVAL_MS) || 3000),
  iplSimAutoStart:
    process.env.IPL_SIM_AUTO_START === 'true'
      ? true
      : process.env.IPL_SIM_AUTO_START === 'false'
        ? false
        : !isProduction,
  iplSimAllowProd: process.env.IPL_SIM_ALLOW_PROD === 'true',
  iplSimIntervalMs: Math.max(200, Number(process.env.IPL_SIM_INTERVAL_MS) || 3000),
  iplSimMongoUri: process.env.IPL_SIM_MONGODB_URI || '',
  adminName: process.env.ADMIN_NAME || 'Match Admin',
  adminEmail: process.env.ADMIN_EMAIL || 'admin@krikbuzz.live',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  cricketApiKey: process.env.CRICKET_API_KEY || '',
  cricketApiBaseUrl: (process.env.CRICKET_API_BASE_URL || 'https://api.cricapi.com/v1').replace(/\/$/, ''),
  cricketApiDailyLimit: Math.max(10, Number(process.env.CRICKET_API_DAILY_LIMIT) || 90),
  fixtureSyncEnabled: process.env.FIXTURE_SYNC_ENABLED !== 'false',
  fixtureSyncIntervalMs: Math.max(60000, Number(process.env.FIXTURE_SYNC_INTERVAL_MS) || 6 * 60 * 60 * 1000),
  liveSyncIntervalMs: Math.max(15000, Number(process.env.LIVE_SYNC_INTERVAL_MS) || 60000),
  fixtureDisplayTimezone: process.env.FIXTURE_DISPLAY_TIMEZONE || 'Asia/Kolkata',
  instanceId: process.env.INSTANCE_ID || `krikbuzz-${process.pid}`,
  leaderLockTtlMs: Math.max(2000, Number(process.env.LEADER_LOCK_TTL_MS) || 10000),
  leaderRenewIntervalMs: Math.max(500, Number(process.env.LEADER_RENEW_INTERVAL_MS) || 3000),
  leaderRetryIntervalMs: Math.max(500, Number(process.env.LEADER_RETRY_INTERVAL_MS) || 2000),
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || '',
  vapidSubject: process.env.VAPID_SUBJECT || 'mailto:admin@krikbuzz.live',
  demoPushCooldownMs: Math.max(1000, Number(process.env.DEMO_PUSH_COOLDOWN_MS) || 60000),
};

module.exports = env;
