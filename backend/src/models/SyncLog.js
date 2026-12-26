const mongoose = require('mongoose');

const syncLogSchema = new mongoose.Schema(
  {
    jobType: {
      type: String,
      enum: [
        'UPCOMING_SYNC',
        'LIVE_SYNC',
        'MANUAL_ADMIN_SYNC',
        'TEAM_SYNC',
        'SQUAD_SYNC',
        'PLAYER_SYNC',
        'IPL_2027_SYNC',
      ],
      required: true,
      index: true,
    },
    sourceId: {
      type: String,
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED', 'SKIPPED'],
      required: true,
      index: true,
    },
    startedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    finishedAt: {
      type: Date,
      default: null,
    },
    durationMs: {
      type: Number,
      default: 0,
    },
    instanceId: {
      type: String,
      default: 'default',
    },
    lockBackend: {
      type: String,
      enum: ['redis', 'in-memory'],
      default: 'in-memory',
    },
    stats: {
      fetched: { type: Number, default: 0 },
      validated: { type: Number, default: 0 },
      inserted: { type: Number, default: 0 },
      updated: { type: Number, default: 0 },
      skipped: { type: Number, default: 0 },
      duplicatesPrevented: { type: Number, default: 0 },
      errors: { type: Number, default: 0 },
    },
    errorSummary: {
      type: String,
      default: null,
    },
    triggeredBy: {
      type: String,
      default: 'scheduler',
    },
  },
  {
    versionKey: false,
  }
);

syncLogSchema.index({ startedAt: -1 });
syncLogSchema.index({ sourceId: 1, status: 1 });

module.exports = mongoose.model('SyncLog', syncLogSchema);
