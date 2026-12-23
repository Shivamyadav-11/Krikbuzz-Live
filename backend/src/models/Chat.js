const mongoose = require('mongoose');

const chatSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    userName: {
      type: String,
      required: true,
      trim: true,
    },
    matchId: {
      type: String,
      required: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: [500, 'Message cannot exceed 500 characters'],
    },
    moderationStatus: {
      type: String,
      enum: ['APPROVED', 'REJECTED'],
      default: 'APPROVED',
      index: true,
    },
    moderationReason: {
      type: String,
      default: null,
    },
    timestamp: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    versionKey: false,
  }
);

chatSchema.index({ matchId: 1, moderationStatus: 1, timestamp: -1 });

module.exports = mongoose.model('Chat', chatSchema);
