const env = require('./env');
const mongoose = require('mongoose');

function redactMongoUri(message) {
  return String(message || '').replace(/mongodb(?:\+srv)?:\/\/[^\s"'`]+/gi, 'mongodb://[REDACTED]');
}

/**
 * Classifies MongoDB connection errors into actionable categories without leaking secrets.
 */
function classifyMongoError(err) {
  const safeMessage = redactMongoUri(err?.message || 'Unknown MongoDB error');
  const code = err?.code || '';
  const shardErrors = [];
  if (err?.reason?.servers && typeof err.reason.servers.entries === 'function') {
    for (const [addr, desc] of err.reason.servers.entries()) {
      if (desc?.error?.message) {
        shardErrors.push(`${addr}: ${redactMongoUri(desc.error.message)}`);
      }
    }
  }
  const combined = `${safeMessage} ${shardErrors.join(' ')}`;

  if (/querySrv|ENOTFOUND|EAI_AGAIN|EREFUSED/i.test(combined)) {
    return {
      category: 'DNS_ERROR',
      hint: 'DNS SRV/A lookup failed. Check DNS_SERVERS or network DNS resolution.',
      message: safeMessage,
    };
  }
  if (code === 18 || /AuthenticationFailed|bad auth/i.test(combined)) {
    return {
      category: 'AUTH_ERROR',
      hint: 'MongoDB authentication failed. Verify username, URL-encoded password, and authSource in MONGODB_URI.',
      message: safeMessage,
    };
  }
  if (/ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR|SSL alert number 80|tlsv1 alert internal error/i.test(combined)) {
    return {
      category: 'TLS_REJECTED_OR_IP_NOT_ALLOWED',
      hint: 'Atlas rejected the TLS handshake (SSL alert 80). Verify your current public IP is allowed in Atlas Network Access and that the cluster is active (not paused).',
      message: safeMessage,
    };
  }
  if (/ETIMEDOUT|EHOSTUNREACH|ECONNREFUSED/i.test(combined)) {
    return {
      category: 'TCP_UNREACHABLE',
      hint: 'TCP connection to MongoDB port failed. Verify firewall/network rules and that MongoDB is running.',
      message: safeMessage,
    };
  }
  if (err?.name === 'MongooseServerSelectionError' || /ReplicaSetNoPrimary/i.test(combined)) {
    return {
      category: 'REPLICA_SET_SELECTION_FAILED',
      hint: 'Could not select a writable primary in the MongoDB replica set. Check cluster status and Network Access.',
      message: safeMessage,
    };
  }
  return {
    category: 'UNKNOWN_DB_ERROR',
    hint: 'Unexpected MongoDB connection error.',
    message: safeMessage,
  };
}

async function connectDB(uri = env.mongoUri) {
  mongoose.set('strictQuery', true);
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }
  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 10000,
      autoIndex: true,
    });
    console.log(`[DB] Connected to MongoDB: ${mongoose.connection.name}`);
    return mongoose.connection;
  } catch (err) {
    const diag = classifyMongoError(err);
    console.error(`[DB] Connection failed (${diag.category}): ${diag.hint}`);
    const safeErr = new Error(`[${diag.category}] ${diag.hint} (${diag.message})`);
    safeErr.category = diag.category;
    safeErr.name = err?.name || 'MongoConnectionError';
    throw safeErr;
  }
}

async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    console.log('[DB] Disconnected from MongoDB');
  }
}

module.exports = { connectDB, disconnectDB, classifyMongoError, redactMongoUri };
