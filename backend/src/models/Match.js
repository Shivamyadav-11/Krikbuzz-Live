const mongoose = require('mongoose');

const inningsSummarySchema = new mongoose.Schema(
  {
    cycle: { type: Number, required: true, default: 1, min: 1 },
    innings: { type: Number, required: true },
    battingTeam: { type: String, required: true },
    runs: { type: Number, default: 0 },
    wickets: { type: Number, default: 0 },
    overs: { type: String, default: '0.0' },
    summary: { type: String, required: true },
    highlights: [{ type: String }],
    source: { type: String, default: 'deterministic-grounded' },
    generatedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const matchSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    cycle: {
      type: Number,
      default: 1,
      min: 1,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    format: {
      type: String,
      default: 'T20',
    },
    venue: {
      type: String,
      default: 'Krikbuzz International Stadium',
    },
    teams: {
      teamA: { type: String, required: true },
      teamB: { type: String, required: true },
      teamAShort: { type: String, default: 'TMA' },
      teamBShort: { type: String, default: 'TMB' },
      batting: { type: String, required: true },
      bowling: { type: String, required: true },
    },
    status: {
      type: String,
      enum: ['UPCOMING', 'LIVE', 'INNINGS_BREAK', 'PAUSED', 'COMPLETED'],
      default: 'LIVE',
      index: true,
    },
    currentInnings: {
      type: Number,
      default: 1,
      min: 1,
      max: 2,
    },
    currentOver: {
      type: Number,
      default: 1,
      min: 1,
    },
    currentBall: {
      type: Number,
      default: 0,
      min: 0,
      max: 6,
    },
    lockedOver: {
      cycle: { type: Number, default: 1 },
      innings: { type: Number, default: 1 },
      over: { type: Number, default: 0 },
    },
    score: {
      type: Number,
      default: 0,
      min: 0,
    },
    wickets: {
      type: Number,
      default: 0,
      min: 0,
      max: 10,
    },
    target: {
      type: Number,
      default: null,
    },
    simulatorActive: {
      type: Boolean,
      default: false,
    },
    isDemo: {
      type: Boolean,
      default: true,
      index: true,
    },
    sourceType: {
      type: String,
      enum: ['DEMO', 'SIMULATED', 'REAL'],
      default: 'DEMO',
      index: true,
    },
    inningsSummaries: {
      type: [inningsSummarySchema],
      default: [],
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

module.exports = mongoose.model('Match', matchSchema);
