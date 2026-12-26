const mongoose = require('mongoose');

const teamSchema = new mongoose.Schema(
  {
    teamId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    providerTeamId: {
      type: String,
      default: null,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    shortName: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 8,
    },
    teamType: {
      type: String,
      enum: ['INTERNATIONAL', 'FRANCHISE', 'DOMESTIC', 'PLACEHOLDER'],
      default: 'INTERNATIONAL',
      index: true,
    },
    gender: {
      type: String,
      enum: ['MEN', 'WOMEN', 'MIXED'],
      default: 'MEN',
      index: true,
    },
    country: {
      type: String,
      default: 'International',
      trim: true,
      index: true,
    },
    flagCode: {
      type: String,
      default: null,
      trim: true,
      lowercase: true,
    },
    logoUrl: {
      type: String,
      default: null,
      trim: true,
    },
    isPlaceholder: {
      type: Boolean,
      default: false,
      index: true,
    },
    aliases: {
      type: [String],
      default: [],
    },
    league: {
      type: String,
      enum: ['IPL', 'T20I', 'TEST', 'WPL', 'SA20', 'BBL', 'OTHER'],
      default: 'OTHER',
      index: true,
    },
    supportedFormats: {
      type: [String],
      default: [],
    },
    memberStatus: {
      type: String,
      enum: ['FULL_MEMBER', 'ASSOCIATE', 'FRANCHISE', 'DOMESTIC', 'PLACEHOLDER'],
      default: 'FULL_MEMBER',
      index: true,
    },
    primaryColor: {
      type: String,
      default: null,
      trim: true,
    },
    squadStatus: {
      type: String,
      enum: ['SYNCED', 'PARTIAL', 'UNAVAILABLE'],
      default: 'UNAVAILABLE',
    },
    season: {
      type: String,
      default: null,
      trim: true,
    },
    captain: {
      type: String,
      default: null,
      trim: true,
    },
    headCoach: {
      type: String,
      default: null,
      trim: true,
    },
    mentor: {
      type: String,
      default: null,
      trim: true,
    },
    purseRemainingCr: {
      type: Number,
      default: null,
    },
    totalSquadSize: {
      type: Number,
      default: null,
    },
    overseasCount: {
      type: Number,
      default: null,
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
    lastSquadSyncAt: {
      type: Date,
      default: null,
    },
    source: {
      type: String,
      default: 'official-verified-2027',
    },
    sourceUrl: {
      type: String,
      default: null,
    },
    lastSyncedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

teamSchema.index({ teamType: 1, gender: 1 });
teamSchema.index({ providerTeamId: 1 }, { sparse: true });

module.exports = mongoose.model('Team', teamSchema);
