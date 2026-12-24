const env = require('./env');
const mongoose = require('mongoose');

async function connectDB(uri = env.mongoUri) {
  mongoose.set('strictQuery', true);
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10000,
    autoIndex: true,
  });
  console.log(`[DB] Connected to MongoDB: ${mongoose.connection.name}`);
  return mongoose.connection;
}

async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    console.log('[DB] Disconnected from MongoDB');
  }
}

module.exports = { connectDB, disconnectDB };
