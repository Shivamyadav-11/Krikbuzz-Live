const Fixture = require('../models/Fixture');
const Competition = require('../models/Competition');
const Team = require('../models/Team');
const SyncLog = require('../models/SyncLog');
const { AppError } = require('../middleware/errorHandler');
const {
  DEFAULT_DISPLAY_TIMEZONE,
  getIstTodayAndTomorrow,
  toIstDateString,
  buildDateRangeFilter,
} = require('../services/fixtureUtils');
const fixtureSyncService = require('../services/fixtureSyncService');

function buildFixtureFilter(query = {}) {
  const filter = { isDemo: { $ne: true } };

  const dateFilter = buildDateRangeFilter(
    {
      view: query.view,
      date: query.date,
      from: query.from,
      to: query.to,
    },
    new Date(),
    DEFAULT_DISPLAY_TIMEZONE
  );
  Object.assign(filter, dateFilter);

  if (query.competition) filter.competitionId = String(query.competition).trim().toLowerCase();
  if (query.category && ['INTERNATIONAL', 'FRANCHISE', 'DOMESTIC'].includes(query.category.toUpperCase())) {
    filter.competitionCategory = query.category.toUpperCase();
  }
  if (query.gender && ['MEN', 'WOMEN'].includes(query.gender.toUpperCase())) {
    filter.gender = query.gender.toUpperCase();
  }
  if (query.format) {
    filter.format = String(query.format).trim().toUpperCase();
  }
  if (query.status) {
    const statuses = String(query.status)
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (statuses.length === 1) filter.status = statuses[0];
    else if (statuses.length > 1) filter.status = { $in: statuses };
  }
  if (query.country) {
    filter.country = { $regex: String(query.country).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  }
  if (query.season) {
    filter.season = String(query.season).trim();
  }
  if (query.year && /^\d{4}$/.test(String(query.year))) {
    const y = String(query.year);
    filter.istDate = { ...(filter.istDate && typeof filter.istDate === 'object' ? filter.istDate : {}), $gte: `${y}-01-01`, $lte: `${y}-12-31` };
  }
  if (query.team) {
    const safe = String(query.team).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = { $regex: safe, $options: 'i' };
    filter.$or = [
      { 'teamA.teamId': safe.toLowerCase() },
      { 'teamB.teamId': safe.toLowerCase() },
      { 'teamA.name': regex },
      { 'teamB.name': regex },
      { 'teamA.shortName': regex },
      { 'teamB.shortName': regex },
    ];
  }
  if (query.search) {
    const safe = String(query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = { $regex: safe, $options: 'i' };
    filter.$and = [
      {
        $or: [
          { competitionName: regex },
          { 'teamA.name': regex },
          { 'teamB.name': regex },
          { venue: regex },
          { city: regex },
          { country: regex },
          { stage: regex },
        ],
      },
    ];
  }

  return filter;
}

async function listFixtures(req, res, next) {
  try {
    const { todayIst, tomorrowIst } = getIstTodayAndTomorrow();
    const filter = buildFixtureFilter(req.query);

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const skip = (page - 1) * limit;

    const sortDir = req.query.view === 'completed' ? -1 : 1;

    const [fixtures, total] = await Promise.all([
      Fixture.find(filter)
        .sort({ startTimeUtc: sortDir, matchNumber: 1 })
        .skip(skip)
        .limit(limit)
        .select({ auditLog: 0 })
        .lean(),
      Fixture.countDocuments(filter),
    ]);

    return res.status(200).json({
      fixtures,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      timezone: DEFAULT_DISPLAY_TIMEZONE,
      todayIst,
      tomorrowIst,
    });
  } catch (err) {
    return next(err);
  }
}

async function getFixtureSummary(_req, res, next) {
  try {
    const { todayIst, tomorrowIst } = getIstTodayAndTomorrow();
    const [
      todayCount,
      tomorrowCount,
      liveCount,
      upcomingCount,
      completedCount,
      totalFixtures,
      totalCompetitions,
      pendingCompetitions,
      totalRealTeams,
      lastSync,
      calendarCounts,
    ] = await Promise.all([
      Fixture.countDocuments({ isDemo: { $ne: true }, istDate: todayIst }),
      Fixture.countDocuments({ isDemo: { $ne: true }, istDate: tomorrowIst }),
      Fixture.countDocuments({
        isDemo: { $ne: true },
        status: { $in: ['LIVE', 'INNINGS_BREAK', 'STUMPS', 'DELAYED', 'INTERRUPTED'] },
      }),
      Fixture.countDocuments({
        isDemo: { $ne: true },
        status: { $in: ['UPCOMING', 'POSTPONED', 'DELAYED'] },
        istDate: { $gte: todayIst },
      }),
      Fixture.countDocuments({
        isDemo: { $ne: true },
        status: { $in: ['COMPLETED', 'ABANDONED', 'CANCELLED'] },
      }),
      Fixture.countDocuments({ isDemo: { $ne: true } }),
      Competition.countDocuments(),
      Competition.countDocuments({ scheduleStatus: { $in: ['PENDING', 'PARTIAL'] } }),
      Team.countDocuments({ isPlaceholder: { $ne: true } }),
      SyncLog.findOne({ status: { $in: ['SUCCESS', 'PARTIAL'] } }).sort({ startedAt: -1 }).lean(),
      Fixture.aggregate([
        { $match: { isDemo: { $ne: true } } },
        { $group: { _id: '$istDate', count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
    ]);

    return res.status(200).json({
      timezone: DEFAULT_DISPLAY_TIMEZONE,
      todayIst,
      tomorrowIst,
      counts: {
        today: todayCount,
        tomorrow: tomorrowCount,
        live: liveCount,
        upcoming: upcomingCount,
        completed: completedCount,
        totalFixtures,
        totalCompetitions,
        pendingCompetitions,
        totalRealTeams,
      },
      calendarByDate: calendarCounts.map((c) => ({ date: c._id, count: c.count })),
      lastSync: lastSync
        ? {
            sourceId: lastSync.sourceId,
            status: lastSync.status,
            startedAt: lastSync.startedAt,
            finishedAt: lastSync.finishedAt,
            stats: lastSync.stats,
          }
        : null,
    });
  } catch (err) {
    return next(err);
  }
}

async function listCompetitions(req, res, next) {
  try {
    const filter = {};
    if (req.query.category) filter.category = String(req.query.category).toUpperCase();
    if (req.query.gender) filter.gender = String(req.query.gender).toUpperCase();
    if (req.query.scheduleStatus) filter.scheduleStatus = String(req.query.scheduleStatus).toUpperCase();
    const competitions = await Competition.find(filter)
      .sort({ scheduleStatus: 1, category: 1, startDate: 1, name: 1 })
      .lean();
    return res.status(200).json({ competitions });
  } catch (err) {
    return next(err);
  }
}

async function listTeams(req, res, next) {
  try {
    const filter = {};
    if (req.query.includePlaceholders !== 'true') {
      filter.isPlaceholder = { $ne: true };
    }
    if (req.query.teamType) filter.teamType = String(req.query.teamType).toUpperCase();
    if (req.query.gender) filter.gender = String(req.query.gender).toUpperCase();
    const teams = await Team.find(filter).sort({ teamType: 1, name: 1 }).lean();
    return res.status(200).json({ teams });
  } catch (err) {
    return next(err);
  }
}

async function getFixtureById(req, res, next) {
  try {
    const fixture = await Fixture.findOne({ fixtureId: req.params.id, isDemo: { $ne: true } })
      .select({ auditLog: 0 })
      .lean();
    if (!fixture) {
      throw new AppError(404, `Fixture "${req.params.id}" not found`);
    }
    return res.status(200).json({ fixture });
  } catch (err) {
    return next(err);
  }
}

// --- ADMIN FIXTURE ENDPOINTS ---

async function adminListFixtures(req, res, next) {
  try {
    const filter = buildFixtureFilter(req.query);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const [fixtures, total] = await Promise.all([
      Fixture.find(filter)
        .sort({ startTimeUtc: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Fixture.countDocuments(filter),
    ]);
    return res.status(200).json({
      fixtures,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (err) {
    return next(err);
  }
}

async function adminTriggerSync(req, res, next) {
  try {
    const mode = ['upcoming', 'live'].includes(req.body?.mode) ? req.body.mode : 'upcoming';
    const sourceId = req.body?.sourceId ? String(req.body.sourceId).trim() : null;
    const triggeredBy = req.user?.email || req.user?._id?.toString() || 'admin';
    const results = await fixtureSyncService.syncAll({
      mode,
      sourceId,
      triggeredBy,
      fromDate: req.body?.fromDate,
      toDate: req.body?.toDate,
    });
    return res.status(200).json({ mode, results });
  } catch (err) {
    return next(err);
  }
}

async function adminGetSyncStatus(_req, res, next) {
  try {
    const status = await fixtureSyncService.getSyncStatus();
    return res.status(200).json(status);
  } catch (err) {
    return next(err);
  }
}

async function adminUpdateFixture(req, res, next) {
  try {
    const fixture = await Fixture.findOne({ fixtureId: req.params.id });
    if (!fixture) {
      throw new AppError(404, `Fixture "${req.params.id}" not found`);
    }

    const allowed = [
      'status',
      'statusNote',
      'venue',
      'city',
      'country',
      'startTimeUtc',
      'startTimeConfirmed',
      'stage',
      'matchNumber',
      'teamA',
      'teamB',
    ];
    const changes = {};
    const updateSet = {};

    for (const field of allowed) {
      if (req.body[field] === undefined) continue;
      if (field === 'startTimeUtc') {
        const dt = new Date(req.body.startTimeUtc);
        if (Number.isNaN(dt.getTime())) {
          throw new AppError(400, 'Invalid startTimeUtc');
        }
        changes.startTimeUtc = { from: fixture.startTimeUtc, to: dt };
        updateSet.startTimeUtc = dt;
        updateSet.istDate = toIstDateString(dt, fixture.displayTimezone || DEFAULT_DISPLAY_TIMEZONE);
        continue;
      }
      if (field === 'status') {
        if (!Fixture.FIXTURE_STATUSES.includes(req.body.status)) {
          throw new AppError(400, `Invalid status: ${req.body.status}`);
        }
      }
      changes[field] = { from: fixture[field], to: req.body[field] };
      updateSet[field] = req.body[field];
    }

    if (Object.keys(updateSet).length === 0) {
      throw new AppError(400, 'No valid fixture fields supplied for update');
    }

    const auditEntry = {
      action: 'ADMIN_UPDATE',
      changes,
      reason: String(req.body.reason || 'Admin metadata correction').slice(0, 300),
      actorId: req.user?._id?.toString() || null,
      actorEmail: req.user?.email || null,
      at: new Date(),
    };

    const updated = await Fixture.findOneAndUpdate(
      { _id: fixture._id },
      { $set: updateSet, $push: { auditLog: auditEntry } },
      { new: true }
    ).lean();

    if (fixtureSyncService.hooks.onFixtureUpdate) {
      fixtureSyncService.hooks.onFixtureUpdate(updated);
    }

    return res.status(200).json({ fixture: updated });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  buildFixtureFilter,
  listFixtures,
  getFixtureSummary,
  listCompetitions,
  listTeams,
  getFixtureById,
  adminListFixtures,
  adminTriggerSync,
  adminGetSyncStatus,
  adminUpdateFixture,
};
