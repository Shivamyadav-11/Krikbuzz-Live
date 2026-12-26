const mongoose = require('mongoose');

const FIXTURE_STATUSES = [
  'UPCOMING',
  'LIVE',
  'INNINGS_BREAK',
  'STUMPS',
  'DELAYED',
  'INTERRUPTED',
  'COMPLETED',
  'ABANDONED',
  'POSTPONED',
  'CANCELLED',
];

const FIXTURE_FORMATS = ['TEST', 'ODI', 'T20', 'THE_HUNDRED', 'FC', 'LIST_A'];

const fixtureTeamSubSchema = new mongoose.Schema(
  {
    teamId: { type: String, required: true, trim: true, lowercase: true },
    name: { type: String, required: true, trim: true },
    shortName: { type: String, default: 'TBA', trim: true, uppercase: true },
    logoUrl: { type: String, default: null },
    flagCode: { type: String, default: null },
    isPlaceholder: { type: Boolean, default: false },
    placeholderLabel: { type: String, default: null },
  },
  { _id: false }
);

const auditEntrySchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    changes: { type: mongoose.Schema.Types.Mixed, default: {} },
    reason: { type: String, default: '' },
    actorId: { type: String, default: null },
    actorEmail: { type: String, default: null },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const fixtureSchema = new mongoose.Schema(
  {
    fixtureId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    providerFixtureId: {
      type: String,
      default: null,
      trim: true,
    },
    sourceId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    dedupeKey: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    competitionId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    competitionName: {
      type: String,
      required: true,
      trim: true,
    },
    competitionCategory: {
      type: String,
      enum: ['INTERNATIONAL', 'FRANCHISE', 'DOMESTIC'],
      required: true,
      index: true,
    },
    competitionType: {
      type: String,
      enum: ['IPL', 'INTERNATIONAL', 'FRANCHISE', 'DOMESTIC'],
      default: null,
      index: true,
    },
    season: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    stage: {
      type: String,
      default: '',
      trim: true,
    },
    matchNumber: {
      type: String,
      default: '',
      trim: true,
    },
    teamA: {
      type: fixtureTeamSubSchema,
      required: true,
    },
    teamB: {
      type: fixtureTeamSubSchema,
      required: true,
    },
    format: {
      type: String,
      enum: FIXTURE_FORMATS,
      required: true,
      index: true,
    },
    gender: {
      type: String,
      enum: ['MEN', 'WOMEN'],
      required: true,
      index: true,
    },
    venue: {
      type: String,
      required: true,
      trim: true,
    },
    city: {
      type: String,
      default: '',
      trim: true,
    },
    country: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    startTimeUtc: {
      type: Date,
      required: true,
      index: true,
    },
    endDateUtc: {
      type: Date,
      default: null,
    },
    startTimeConfirmed: {
      type: Boolean,
      default: false,
    },
    displayTimezone: {
      type: String,
      default: 'Asia/Kolkata',
    },
    istDate: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    status: {
      type: String,
      enum: FIXTURE_STATUSES,
      default: 'UPCOMING',
      index: true,
    },
    statusNote: {
      type: String,
      default: null,
    },
    liveVerified: {
      type: Boolean,
      default: false,
    },
    currentScore: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    testContext: {
      type: new mongoose.Schema(
        {
          day: { type: Number, default: null },
          session: { type: String, default: null },
          followOn: { type: Boolean, default: false },
          inningsLabel: { type: String, default: null },
        },
        { _id: false }
      ),
      default: null,
    },
    result: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    sourceName: {
      type: String,
      required: true,
      trim: true,
    },
    sourceUrl: {
      type: String,
      default: null,
    },
    isDemo: {
      type: Boolean,
      default: false,
    },
    lastSyncedAt: {
      type: Date,
      default: Date.now,
    },
    auditLog: {
      type: [auditEntrySchema],
      default: [],
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

fixtureSchema.index(
  { sourceId: 1, providerFixtureId: 1 },
  {
    unique: true,
    partialFilterExpression: { providerFixtureId: { $type: 'string' } },
  }
);
fixtureSchema.index({ istDate: 1, startTimeUtc: 1 });
fixtureSchema.index({ status: 1, startTimeUtc: 1 });
fixtureSchema.index({ competitionId: 1, startTimeUtc: 1 });
fixtureSchema.index({ season: 1, competitionCategory: 1, gender: 1 });
fixtureSchema.index({ 'teamA.teamId': 1, 'teamB.teamId': 1 });
fixtureSchema.index({ country: 1, istDate: 1 });
fixtureSchema.index({ format: 1, gender: 1, status: 1 });

const Fixture = mongoose.model('Fixture', fixtureSchema);

module.exports = Fixture;
module.exports.FIXTURE_STATUSES = FIXTURE_STATUSES;
module.exports.FIXTURE_FORMATS = FIXTURE_FORMATS;
