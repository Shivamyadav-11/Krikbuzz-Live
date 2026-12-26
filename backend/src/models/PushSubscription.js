const mongoose = require('mongoose');

const pushSubscriptionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    endpoint: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    keys: {
      p256dh: { type: String, required: true, trim: true },
      auth: { type: String, required: true, trim: true },
    },
    matchId: {
      type: String,
      default: 'demo',
      trim: true,
      index: true,
    },
    userAgent: {
      type: String,
      default: '',
      maxlength: 250,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

pushSubscriptionSchema.index({ userId: 1, matchId: 1 });

module.exports = mongoose.model('PushSubscription', pushSubscriptionSchema);
