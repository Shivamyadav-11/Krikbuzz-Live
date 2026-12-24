const mongoose = require('mongoose');

const competitionSchema = new mongoose.Schema(
  {
    competitionId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    providerCompetitionId: {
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
    },
    category: {
      type: String,
      enum: ['INTERNATIONAL', 'FRANCHISE', 'DOMESTIC'],
      required: true,
      index: true,
    },
    gender: {
      type: String,
      enum: ['MEN', 'WOMEN'],
      required: true,
      index: true,
    },
    formats: {
      type: [String],
      default: ['T20'],
    },
    hostCountries: {
      type: [String],
      default: [],
    },
    season: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    organizer: {
      type: String,
      default: '',
      trim: true,
    },
    scheduleStatus: {
      type: String,
      enum: ['ANNOUNCED', 'PARTIAL', 'PENDING', 'COMPLETED'],
      default: 'PENDING',
      index: true,
    },
    startDate: {
      type: Date,
      default: null,
    },
    endDate: {
      type: Date,
      default: null,
    },
    totalScheduledMatches: {
      type: Number,
      default: null,
    },
    importedFixturesCount: {
      type: Number,
      default: 0,
    },
    description: {
      type: String,
      default: '',
    },
    officialUrl: {
      type: String,
      default: null,
    },
    source: {
      type: String,
      default: 'official-verified-2027',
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

competitionSchema.index({ category: 1, gender: 1, season: 1 });

module.exports = mongoose.model('Competition', competitionSchema);
