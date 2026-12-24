const { FIXTURE_STATUSES, FIXTURE_FORMATS } = require('../models/Fixture');

const DEFAULT_DISPLAY_TIMEZONE = 'Asia/Kolkata';

const STATUS_SET = new Set(FIXTURE_STATUSES);
const FORMAT_SET = new Set(FIXTURE_FORMATS);

/**
 * Convert a UTC Date / ISO string to YYYY-MM-DD in Asia/Kolkata (IST).
 */
function toIstDateString(dateInput, timeZone = DEFAULT_DISPLAY_TIMEZONE) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date for IST conversion: ${dateInput}`);
  }
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date); // YYYY-MM-DD
}

function getIstTodayAndTomorrow(now = new Date(), timeZone = DEFAULT_DISPLAY_TIMEZONE) {
  const todayIst = toIstDateString(now, timeZone);
  const [y, m, d] = todayIst.split('-').map(Number);
  const tomorrowDate = new Date(Date.UTC(y, m - 1, d + 1, 12, 0, 0));
  const tomorrowIst = toIstDateString(tomorrowDate, timeZone);
  return { todayIst, tomorrowIst };
}

function formatIstDateTime(dateInput, { startTimeConfirmed = true, timeZone = DEFAULT_DISPLAY_TIMEZONE } = {}) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return '';
  const dateStr = new Intl.DateTimeFormat('en-IN', {
    timeZone,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
  if (!startTimeConfirmed) {
    return `${dateStr} • Time TBC`;
  }
  const timeStr = new Intl.DateTimeFormat('en-IN', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
  return `${dateStr} • ${timeStr} IST`;
}

/**
 * Normalize free-text provider match status to strict enum.
 * NEVER promotes an UPCOMING fixture to LIVE purely from clock time.
 */
function normalizeStatus(rawStatus, fallback = 'UPCOMING') {
  if (!rawStatus || typeof rawStatus !== 'string') return fallback;
  const s = rawStatus.trim().toLowerCase();

  if (STATUS_SET.has(rawStatus.trim().toUpperCase())) {
    return rawStatus.trim().toUpperCase();
  }
  if (/\b(abandon\w*|no\s*result|washed\s*out)\b/.test(s)) return 'ABANDONED';
  if (/\bcancel\w*/.test(s)) return 'CANCELLED';
  if (/\b(postpon\w*|reschedul\w*)/.test(s)) return 'POSTPONED';
  if (/\binnings\s*break|tea|lunch|dinner\b/.test(s)) return 'INNINGS_BREAK';
  if (/\bstumps\b/.test(s)) return 'STUMPS';
  if (/\bdelay\w*/.test(s)) return 'DELAYED';
  if (/\b(interrupt\w*|rain|bad\s*light|halt\w*)/.test(s)) return 'INTERRUPTED';
  if (/\b(won\s+by|match\s+tied|tied|draw|drawn|complet\w*|ended|finished|final\s+result)\b/.test(s)) {
    return 'COMPLETED';
  }
  if (/\b(live|in\s*progress|batting|opt\s+to\s+bat|opt\s+to\s+bowl|need\s+\d+\s+runs|trail\s+by|lead\s+by)\b/.test(s)) {
    return 'LIVE';
  }
  if (/\b(upcoming|not\s+started|scheduled|preview|fixture)\b/.test(s)) return 'UPCOMING';
  return fallback;
}

function normalizeFormat(rawFormat) {
  if (!rawFormat || typeof rawFormat !== 'string') return 'T20';
  const s = rawFormat.trim().toLowerCase();
  if (s.includes('test')) return 'TEST';
  if (s.includes('odi') || s.includes('one day')) return 'ODI';
  if (s.includes('hundred')) return 'THE_HUNDRED';
  if (s.includes('first class') || s === 'fc') return 'FC';
  if (s.includes('list a') || s === 'list_a') return 'LIST_A';
  if (FORMAT_SET.has(rawFormat.trim().toUpperCase())) return rawFormat.trim().toUpperCase();
  return 'T20';
}

function buildSlug(input) {
  return String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/**
 * Deterministic deduplication key so repeated syncs or overlapping providers
 * cannot insert duplicate fixtures.
 */
function buildDedupeKey(fixture) {
  const comp = buildSlug(fixture.competitionId || fixture.competitionName);
  const utcDay = new Date(fixture.startTimeUtc).toISOString().slice(0, 10);
  const a = buildSlug(fixture.teamA?.teamId || fixture.teamA?.name || 'tba');
  const b = buildSlug(fixture.teamB?.teamId || fixture.teamB?.name || 'tba');
  const pair = [a, b].sort().join('__');
  const discriminator = buildSlug(fixture.matchNumber || fixture.stage || fixture.format || 'match');
  return `${comp}|${utcDay}|${pair}|${discriminator}`;
}

/**
 * Validate a fixture object before database insertion.
 * Rejects invalid dates, missing teams/venues, or fake scores on UPCOMING matches.
 */
function validateFixtureInput(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object') {
    return { valid: false, errors: ['Fixture must be an object'], normalized: null };
  }

  const requiredStrings = [
    ['competitionId', raw.competitionId],
    ['competitionName', raw.competitionName],
    ['season', raw.season],
    ['venue', raw.venue],
    ['country', raw.country],
    ['sourceId', raw.sourceId],
    ['sourceName', raw.sourceName],
  ];
  for (const [field, value] of requiredStrings) {
    if (!value || typeof value !== 'string' || !value.trim()) {
      errors.push(`Missing or empty ${field}`);
    }
  }

  if (!raw.teamA?.name || !raw.teamA?.teamId) {
    errors.push('teamA.teamId and teamA.name are required');
  }
  if (!raw.teamB?.name || !raw.teamB?.teamId) {
    errors.push('teamB.teamId and teamB.name are required');
  }

  const startDate = raw.startTimeUtc ? new Date(raw.startTimeUtc) : null;
  if (!startDate || Number.isNaN(startDate.getTime())) {
    errors.push('Valid startTimeUtc is required');
  }

  let endDate = null;
  if (raw.endDateUtc) {
    endDate = new Date(raw.endDateUtc);
    if (Number.isNaN(endDate.getTime())) {
      errors.push('endDateUtc must be a valid date');
    } else if (startDate && endDate < startDate) {
      errors.push('endDateUtc cannot be before startTimeUtc');
    }
  }

  const format = normalizeFormat(raw.format);
  if (!FORMAT_SET.has(format)) {
    errors.push(`Unsupported format: ${raw.format}`);
  }

  const gender = raw.gender === 'WOMEN' ? 'WOMEN' : raw.gender === 'MEN' ? 'MEN' : null;
  if (!gender) {
    errors.push('gender must be MEN or WOMEN');
  }

  const category = ['INTERNATIONAL', 'FRANCHISE', 'DOMESTIC'].includes(raw.competitionCategory)
    ? raw.competitionCategory
    : null;
  if (!category) {
    errors.push('competitionCategory must be INTERNATIONAL, FRANCHISE, or DOMESTIC');
  }

  const status = normalizeStatus(raw.status, 'UPCOMING');
  if (!STATUS_SET.has(status)) {
    errors.push(`Unsupported status: ${raw.status}`);
  }

  // Safety guard: never store scores/results on unplayed future fixtures
  const isUnplayed = status === 'UPCOMING' || status === 'POSTPONED' || status === 'CANCELLED';
  const currentScore = isUnplayed ? null : raw.currentScore || null;
  const result = status === 'COMPLETED' || status === 'ABANDONED' ? raw.result || null : null;
  const liveVerified = isUnplayed ? false : Boolean(raw.liveVerified);

  if (errors.length > 0) {
    return { valid: false, errors, normalized: null };
  }

  const displayTimezone = raw.displayTimezone || DEFAULT_DISPLAY_TIMEZONE;
  const istDate = toIstDateString(startDate, displayTimezone);
  const dedupeKey = raw.dedupeKey || buildDedupeKey({ ...raw, startTimeUtc: startDate, format });
  const fixtureId =
    raw.fixtureId ||
    `${buildSlug(raw.competitionId)}-${istDate.replace(/-/g, '')}-${buildSlug(
      raw.matchNumber || raw.stage || `${raw.teamA.shortName}-${raw.teamB.shortName}`
    )}`;

  return {
    valid: true,
    errors: [],
    normalized: {
      fixtureId: fixtureId.slice(0, 120),
      providerFixtureId: raw.providerFixtureId ? String(raw.providerFixtureId).trim() : null,
      sourceId: raw.sourceId.trim(),
      dedupeKey,
      competitionId: raw.competitionId.trim().toLowerCase(),
      competitionName: raw.competitionName.trim(),
      competitionCategory: category,
      season: String(raw.season).trim(),
      stage: String(raw.stage || '').trim(),
      matchNumber: String(raw.matchNumber || '').trim(),
      teamA: {
        teamId: raw.teamA.teamId.trim().toLowerCase(),
        name: raw.teamA.name.trim(),
        shortName: (raw.teamA.shortName || raw.teamA.name.slice(0, 3)).trim().toUpperCase().slice(0, 8),
        logoUrl: raw.teamA.logoUrl || null,
        flagCode: raw.teamA.flagCode || null,
        isPlaceholder: Boolean(raw.teamA.isPlaceholder),
        placeholderLabel: raw.teamA.placeholderLabel || null,
      },
      teamB: {
        teamId: raw.teamB.teamId.trim().toLowerCase(),
        name: raw.teamB.name.trim(),
        shortName: (raw.teamB.shortName || raw.teamB.name.slice(0, 3)).trim().toUpperCase().slice(0, 8),
        logoUrl: raw.teamB.logoUrl || null,
        flagCode: raw.teamB.flagCode || null,
        isPlaceholder: Boolean(raw.teamB.isPlaceholder),
        placeholderLabel: raw.teamB.placeholderLabel || null,
      },
      format,
      gender,
      venue: raw.venue.trim(),
      city: String(raw.city || '').trim(),
      country: raw.country.trim(),
      startTimeUtc: startDate,
      endDateUtc: endDate,
      startTimeConfirmed: Boolean(raw.startTimeConfirmed),
      displayTimezone,
      istDate,
      status,
      statusNote: raw.statusNote || null,
      liveVerified,
      currentScore,
      result,
      sourceName: raw.sourceName.trim(),
      sourceUrl: raw.sourceUrl || null,
      isDemo: false,
      lastSyncedAt: new Date(),
    },
  };
}

function buildDateRangeFilter({ view, date, from, to }, now = new Date(), timeZone = DEFAULT_DISPLAY_TIMEZONE) {
  const { todayIst, tomorrowIst } = getIstTodayAndTomorrow(now, timeZone);

  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { istDate: date };
  }

  if (from || to) {
    const range = {};
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) range.$gte = from;
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) range.$lte = to;
    if (Object.keys(range).length > 0) return { istDate: range };
  }

  switch (view) {
    case 'today':
      return { istDate: todayIst };
    case 'tomorrow':
      return { istDate: tomorrowIst };
    case 'upcoming':
      return {
        status: { $in: ['UPCOMING', 'POSTPONED', 'DELAYED'] },
        istDate: { $gte: todayIst },
      };
    case 'live':
      return {
        status: { $in: ['LIVE', 'INNINGS_BREAK', 'STUMPS', 'DELAYED', 'INTERRUPTED'] },
      };
    case 'completed':
      return {
        status: { $in: ['COMPLETED', 'ABANDONED', 'CANCELLED'] },
      };
    default:
      return {};
  }
}

module.exports = {
  DEFAULT_DISPLAY_TIMEZONE,
  toIstDateString,
  getIstTodayAndTomorrow,
  formatIstDateTime,
  normalizeStatus,
  normalizeFormat,
  buildSlug,
  buildDedupeKey,
  validateFixtureInput,
  buildDateRangeFilter,
};
