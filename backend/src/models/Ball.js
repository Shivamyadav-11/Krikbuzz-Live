const mongoose = require('mongoose');

const ballSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
    },
    cycle: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
    },
    seq: {
      type: Number,
      required: true,
      min: 1,
    },
    innings: {
      type: Number,
      required: true,
      min: 1,
      max: 2,
    },
    over: {
      type: Number,
      required: true,
      min: 1,
    },
    ball: {
      type: Number,
      required: true,
      min: 0,
      max: 6,
    },
    displayOver: {
      type: String,
      required: true,
    },
    batsman: {
      type: String,
      required: true,
    },
    nonStriker: {
      type: String,
      default: '',
    },
    bowler: {
      type: String,
      required: true,
    },
    runs: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    totalBallRuns: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    wickets: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      max: 1,
    },
    wicketType: {
      type: String,
      default: null,
    },
    dismissedPlayer: {
      type: String,
      default: null,
    },
    extras: {
      wides: { type: Number, default: 0, min: 0 },
      noBalls: { type: Number, default: 0, min: 0 },
      byes: { type: Number, default: 0, min: 0 },
      legByes: { type: Number, default: 0, min: 0 },
      total: { type: Number, default: 0, min: 0 },
    },
    isLegal: {
      type: Boolean,
      required: true,
      default: true,
    },
    commentary: {
      type: String,
      default: '',
    },
    aiEnhanced: {
      type: Boolean,
      default: false,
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

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, cycle: 1, seq: 1 });
ballSchema.index({ matchId: 1, innings: 1, over: 1 });
ballSchema.index({ matchId: 1, innings: 1, seq: 1 });

function buildCycleFilter(matchId, cycle = 1) {
  const safeCycle = Math.max(1, Number(cycle) || 1);
  if (safeCycle === 1) {
    return {
      matchId,
      $or: [{ cycle: 1 }, { cycle: { $exists: false } }],
    };
  }
  return { matchId, cycle: safeCycle };
}

const Ball = mongoose.model('Ball', ballSchema);
Ball.buildCycleFilter = buildCycleFilter;

module.exports = Ball;
