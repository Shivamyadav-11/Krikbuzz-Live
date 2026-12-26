const mongoose = require('mongoose');

const PLAYER_ROLES = ['BATTER', 'BOWLER', 'ALL_ROUNDER', 'WICKETKEEPER', 'UNKNOWN'];
const PLAYER_FORMATS = ['TEST', 'ODI', 'T20I', 'IPL', 'T20'];
const ACQUISITION_TYPES = ['RETAINED', 'TRADED', 'AUCTION', 'UNKNOWN'];

const teamMembershipSchema = new mongoose.Schema(
  {
    teamId: { type: String, required: true, trim: true, lowercase: true },
    teamName: { type: String, required: true, trim: true },
    league: {
      type: String,
      enum: ['IPL', 'T20I', 'TEST', 'WPL', 'SA20', 'BBL', 'OTHER'],
      default: 'OTHER',
    },
    format: {
      type: String,
      enum: PLAYER_FORMATS,
      default: 'T20I',
    },
    season: { type: String, required: true, trim: true },
    squadStatus: {
      type: String,
      enum: ['CURRENT', 'HISTORICAL', 'RELEASED'],
      default: 'CURRENT',
    },
    acquisitionType: {
      type: String,
      enum: ACQUISITION_TYPES,
      default: 'UNKNOWN',
    },
    priceCr: { type: Number, default: null },
    isOverseas: { type: Boolean, default: false },
    isWicketkeeper: { type: Boolean, default: false },
    isCaptain: { type: Boolean, default: false },
    tradedFrom: { type: String, default: null, trim: true },
    roleInTeam: { type: String, default: null, trim: true },
    seriesId: { type: String, default: null, trim: true },
    sourceName: { type: String, default: null, trim: true },
    sourceUrl: { type: String, default: null, trim: true },
    verifiedAt: { type: Date, default: null },
  },
  { _id: false }
);

const playerSchema = new mongoose.Schema(
  {
    playerId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    providerPlayerId: {
      type: String,
      default: null,
      trim: true,
    },
    sourceId: {
      type: String,
      required: true,
      default: 'cricketdata-api',
      trim: true,
      index: true,
    },
    fullName: {
      type: String,
      required: true,
      trim: true,
    },
    displayName: {
      type: String,
      required: true,
      trim: true,
    },
    country: {
      type: String,
      default: 'Unknown',
      trim: true,
      index: true,
    },
    dateOfBirth: {
      type: Date,
      default: null,
    },
    role: {
      type: String,
      enum: PLAYER_ROLES,
      default: 'UNKNOWN',
      index: true,
    },
    rawRole: {
      type: String,
      default: null,
      trim: true,
    },
    battingStyle: {
      type: String,
      default: null,
      trim: true,
    },
    bowlingStyle: {
      type: String,
      default: null,
      trim: true,
    },
    imageUrl: {
      type: String,
      default: null,
      trim: true,
    },
    teams: {
      type: [teamMembershipSchema],
      default: [],
    },
    supportedFormats: {
      type: [String],
      default: [],
    },
    careerStats: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    profileSynced: {
      type: Boolean,
      default: false,
    },
    sourceName: {
      type: String,
      default: 'CricketData.org (CricAPI)',
      trim: true,
    },
    sourceUrl: {
      type: String,
      default: 'https://cricketdata.org',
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

playerSchema.index(
  { sourceId: 1, providerPlayerId: 1 },
  {
    unique: true,
    partialFilterExpression: { providerPlayerId: { $type: 'string' } },
  }
);
playerSchema.index({ 'teams.teamId': 1, 'teams.season': 1 });
playerSchema.index({ 'teams.league': 1, 'teams.format': 1 });
playerSchema.index({ 'teams.acquisitionType': 1, 'teams.season': 1 });
playerSchema.index({ supportedFormats: 1, role: 1 });
playerSchema.index({ fullName: 1 });

const Player = mongoose.model('Player', playerSchema);

module.exports = Player;
module.exports.PLAYER_ROLES = PLAYER_ROLES;
module.exports.PLAYER_FORMATS = PLAYER_FORMATS;
module.exports.ACQUISITION_TYPES = ACQUISITION_TYPES;
