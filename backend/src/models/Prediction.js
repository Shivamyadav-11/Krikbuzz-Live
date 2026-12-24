const mongoose = require('mongoose');

const predictionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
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
    bucket: {
      type: String,
      required: true,
      enum: ['0-5', '6-10', '11+'],
    },
    points: {
      type: Number,
      default: 0,
    },
    actualRuns: {
      type: Number,
      default: null,
    },
    status: {
      type: String,
      enum: ['PENDING', 'SCORED'],
      default: 'PENDING',
      index: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
    scoredAt: {
      type: Date,
      default: null,
    },
  },
  {
    versionKey: false,
  }
);

predictionSchema.index(
  { userId: 1, matchId: 1, cycle: 1, innings: 1, over: 1 },
  { unique: true }
);
predictionSchema.index({ matchId: 1, cycle: 1, innings: 1, over: 1, status: 1 });

module.exports = mongoose.model('Prediction', predictionSchema);
