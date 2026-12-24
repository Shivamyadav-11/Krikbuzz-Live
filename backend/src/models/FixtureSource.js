const mongoose = require('mongoose');

const fixtureSourceSchema = new mongoose.Schema(
  {
    sourceId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    type: {
      type: String,
      enum: ['OFFICIAL_SCHEDULE', 'REST_API', 'MANUAL_ADMIN'],
      required: true,
    },
    baseUrl: {
      type: String,
      default: null,
    },
    termsUrl: {
      type: String,
      default: null,
    },
    enabled: {
      type: Boolean,
      default: true,
    },
    rateLimitPerDay: {
      type: Number,
      default: null,
    },
    lastSyncedAt: {
      type: Date,
      default: null,
    },
    lastStatus: {
      type: String,
      enum: ['IDLE', 'SUCCESS', 'PARTIAL', 'FAILED', 'SKIPPED'],
      default: 'IDLE',
    },
    lastError: {
      type: String,
      default: null,
    },
    coverageNotes: {
      type: String,
      default: '',
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

module.exports = mongoose.model('FixtureSource', fixtureSourceSchema);
