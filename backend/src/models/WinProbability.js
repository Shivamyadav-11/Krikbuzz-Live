const mongoose = require('mongoose');

const winProbabilitySchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
    },
    stateKey: {
      type: String,
      required: true,
    },
    seq: {
      type: Number,
      default: 0,
      min: 0,
    },
    innings: {
      type: Number,
      default: 1,
      min: 1,
    },
    over: {
      type: Number,
      default: 1,
      min: 0,
    },
    ball: {
      type: Number,
      default: 0,
      min: 0,
      max: 6,
    },
    displayOver: {
      type: String,
      default: '0.0',
    },
    isSuperOver: {
      type: Boolean,
      default: false,
    },
    teamAName: {
      type: String,
      required: true,
    },
    teamBName: {
      type: String,
      required: true,
    },
    teamAProbability: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    teamBProbability: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    favoredTeam: {
      type: String,
      default: 'Even',
    },
    phase: {
      type: String,
      default: 'Pre-Match',
    },
    situation: {
      type: String,
      default: '',
    },
    insight: {
      type: String,
      default: '',
    },
    insightSource: {
      type: String,
      default: 'deterministic',
    },
    factors: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    timestamp: {
      type: Date,
      default: Date.now,
    },
  },
  {
    versionKey: false,
  }
);

winProbabilitySchema.index({ matchId: 1, stateKey: 1 }, { unique: true });
winProbabilitySchema.index({ matchId: 1, seq: 1 });

module.exports = mongoose.model('WinProbability', winProbabilitySchema);
