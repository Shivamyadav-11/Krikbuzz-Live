import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Filter,
  Globe2,
  Radio,
  RefreshCw,
  Search,
  Trophy,
  X,
} from 'lucide-react';
import { fixtureAPI, WS_BASE } from '../api/client';
import FixtureCard from '../components/FixtureCard';
import LoadingSpinner from '../components/LoadingSpinner';
import EmptyState from '../components/EmptyState';

const VIEW_TABS = [
  { id: 'today', label: 'Today' },
  { id: 'tomorrow', label: 'Tomorrow' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'live', label: 'Live' },
  { id: 'completed', label: 'Completed' },
  { id: 'calendar', label: 'Full Calendar' },
  { id: 'competitions', label: '2027 Competitions' },
];

const INITIAL_FILTERS = {
  competition: '',
  country: '',
  gender: '',
  format: '',
  team: '',
  status: '',
  from: '',
  to: '',
  date: '',
  search: '',
};

export default function FixturesPage() {
  const [view, setView] = useState('upcoming');
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [fixtures, setFixtures] = useState([]);
  const [competitions, setCompetitions] = useState([]);
  const [summary, setSummary] = useState(null);
  const [page, setPage] = useState(1);
  const [meta, setMeta] = useState({ total: 0, totalPages: 1, todayIst: '', tomorrowIst: '' });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [calendarMonth, setCalendarMonth] = useState({ year: 2027, month: 0 }); // Jan 2027

  const loadSummaryAndCompetitions = useCallback(async () => {
    try {
      const [sumRes, compRes] = await Promise.all([
        fixtureAPI.summary(),
        fixtureAPI.competitions(),
      ]);
      setSummary(sumRes);
      setCompetitions(compRes?.competitions || []);
    } catch {
      // Keep UI usable on transient errors
    }
  }, []);

  const loadFixtures = useCallback(async () => {
    if (view === 'competitions') return;
    setLoading(true);
    setError('');
    try {
      const params = {
        view: view === 'calendar' ? undefined : view,
        page,
        limit: view === 'calendar' ? 100 : 30,
      };
      for (const [k, v] of Object.entries(filters)) {
        if (v) params[k] = v;
      }
      const data = await fixtureAPI.list(params);
      setFixtures(data?.fixtures || []);
      setMeta({
        total: data?.total || 0,
        totalPages: data?.totalPages || 1,
        todayIst: data?.todayIst || '',
        tomorrowIst: data?.tomorrowIst || '',
      });
    } catch (err) {
      setError(err.friendlyMessage || 'Failed to load cricket fixtures.');
    } finally {
      setLoading(false);
    }
  }, [view, page, filters]);

  useEffect(() => {
    loadSummaryAndCompetitions();
  }, [loadSummaryAndCompetitions]);

  useEffect(() => {
    loadFixtures();
  }, [loadFixtures]);

  // Real-time fixture status / live score updates via native WebSocket
  useEffect(() => {
    let closed = false;
    let timer = null;
    let attempt = 0;
    let ws = null;

    const connect = () => {
      if (closed) return;
      const origin = WS_BASE || window.location.origin;
      const wsUrl = `${origin.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:').replace(/\/$/, '')}/ws?matchId=fixtures`;
      ws = new WebSocket(wsUrl);
      ws.onopen = () => {
        attempt = 0;
      };
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg?.type === 'fixture_update' && msg.fixtureId) {
            setFixtures((prev) =>
              prev.map((f) => (f.fixtureId === msg.fixtureId ? { ...f, ...msg } : f))
            );
            loadSummaryAndCompetitions();
          } else if (msg?.type === 'fixtures_synced') {
            loadSummaryAndCompetitions();
            loadFixtures();
          }
        } catch {
          // Ignore malformed frames
        }
      };
      ws.onclose = () => {
        if (closed) return;
        const delay = Math.min(1000 * Math.pow(2, attempt), 10000) + Math.floor(Math.random() * 400);
        attempt += 1;
        timer = setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      if (ws) ws.close();
    };
  }, [loadFixtures, loadSummaryAndCompetitions]);

  const calendarCountMap = useMemo(() => {
    const m = new Map();
    for (const item of summary?.calendarByDate || []) {
      m.set(item.date, item.count);
    }
    return m;
  }, [summary]);

  const monthCells = useMemo(() => {
    const { year, month } = calendarMonth;
    const firstDay = new Date(Date.UTC(year, month, 1));
    const startWeekday = firstDay.getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < startWeekday; i += 1) cells.push(null);
    for (let d = 1; d <= daysInMonth; d += 1) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ day: d, dateStr, count: calendarCountMap.get(dateStr) || 0 });
    }
    return cells;
  }, [calendarMonth, calendarCountMap]);

  const shiftMonth = (delta) => {
    setCalendarMonth((prev) => {
      const next = new Date(Date.UTC(prev.year, prev.month + delta, 1));
      return { year: next.getUTCFullYear(), month: next.getUTCMonth() };
    });
  };

  const updateFilter = (key, val) => {
    setPage(1);
    setFilters((prev) => ({ ...prev, [key]: val }));
  };

  const clearFilters = () => {
    setPage(1);
    setFilters(INITIAL_FILTERS);
  };

  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  const monthLabel = new Intl.DateTimeFormat('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(calendarMonth.year, calendarMonth.month, 1)));

  const counts = summary?.counts || {};

  return (
    <div className="space-y-6">
      <section className="card relative overflow-hidden p-6 sm:p-8">
        <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-live-bright/10 blur-3xl" />
        <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-live-bright/40 bg-live-bright/10 px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-live-glow">
              <Globe2 className="h-3.5 w-3.5" />
              All Official 2027 Cricket • Asia/Kolkata (IST)
            </div>
            <h1 className="mt-3 text-2xl font-black text-white sm:text-4xl">
              2027 Cricket Fixtures & Calendar
            </h1>
            <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-slate-300 sm:text-sm">
              International tests, ODIs, T20Is, ICC Men&apos;s Cricket World Cup 2027, franchise leagues
              (WPL, SA20, BBL, IPL, PSL, CPL, The Hundred) &amp; domestic tournaments. Verified schedules
              only — unannounced tournaments are clearly marked pending.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="rounded-xl border border-navy-700 bg-navy-950/70 px-3 py-2 text-center">
              <div className="text-lg font-black text-white">{counts.totalFixtures ?? 0}</div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Fixtures</div>
            </div>
            <div className="rounded-xl border border-navy-700 bg-navy-950/70 px-3 py-2 text-center">
              <div className="text-lg font-black text-live-glow">{counts.totalRealTeams ?? 0}</div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Teams</div>
            </div>
            <div className="rounded-xl border border-navy-700 bg-navy-950/70 px-3 py-2 text-center">
              <div className="text-lg font-black text-amber-300">{counts.pendingCompetitions ?? 0}</div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Pending / Partial</div>
            </div>
            <button
              onClick={() => {
                loadSummaryAndCompetitions();
                loadFixtures();
              }}
              className="btn-secondary !px-3 !py-2 !text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {VIEW_TABS.map(({ id, label }) => {
            const countBadge =
              id === 'today'
                ? counts.today
                : id === 'tomorrow'
                  ? counts.tomorrow
                  : id === 'live'
                    ? counts.live
                    : null;
            return (
              <button
                key={id}
                onClick={() => {
                  setView(id);
                  setPage(1);
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-all ${
                  view === id
                    ? 'bg-live-bright text-navy-950 shadow-sm shadow-live/25'
                    : 'border border-navy-700 bg-navy-900 text-slate-300 hover:border-navy-500 hover:text-white'
                }`}
              >
                {id === 'live' && <Radio className="h-3.5 w-3.5" />}
                {id === 'calendar' && <CalendarDays className="h-3.5 w-3.5" />}
                {id === 'competitions' && <Trophy className="h-3.5 w-3.5" />}
                {label}
                {typeof countBadge === 'number' && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                      view === id ? 'bg-navy-950/20 text-navy-950' : 'bg-navy-800 text-slate-300'
                    }`}
                  >
                    {countBadge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {view !== 'competitions' && (
          <button
            onClick={() => setShowFilters((v) => !v)}
            className="btn-secondary !px-3 !py-2 !text-xs"
          >
            <Filter className="h-3.5 w-3.5" />
            Filters
            {activeFilterCount > 0 && (
              <span className="rounded-full bg-live-bright/20 px-1.5 text-[10px] text-live-glow">
                {activeFilterCount}
              </span>
            )}
          </button>
        )}
      </div>

      {view !== 'competitions' && (showFilters || activeFilterCount > 0) && (
        <div className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <label htmlFor="fixtures-search" className="sr-only">
              Search fixtures by team, venue, or city
            </label>
            <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" aria-hidden="true" />
            <input
              id="fixtures-search"
              type="text"
              placeholder="Search team, venue, city..."
              value={filters.search}
              onChange={(e) => updateFilter('search', e.target.value)}
              className="input-field !pl-9 !text-xs"
            />
          </div>
          <div>
            <label htmlFor="fixtures-competition" className="sr-only">Filter by competition</label>
            <select
              id="fixtures-competition"
              value={filters.competition}
              onChange={(e) => updateFilter('competition', e.target.value)}
              className="input-field !text-xs"
            >
              <option value="">All Competitions</option>
              {competitions.map((c) => (
                <option key={c.competitionId} value={c.competitionId}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="fixtures-gender" className="sr-only">Filter by category</label>
            <select
              id="fixtures-gender"
              value={filters.gender}
              onChange={(e) => updateFilter('gender', e.target.value)}
              className="input-field !text-xs"
            >
              <option value="">Men&apos;s &amp; Women&apos;s</option>
              <option value="MEN">Men&apos;s Cricket</option>
              <option value="WOMEN">Women&apos;s Cricket</option>
            </select>
          </div>
          <div>
            <label htmlFor="fixtures-format" className="sr-only">Filter by format</label>
            <select
              id="fixtures-format"
              value={filters.format}
              onChange={(e) => updateFilter('format', e.target.value)}
              className="input-field !text-xs"
            >
              <option value="">All Formats</option>
              <option value="TEST">Test</option>
              <option value="ODI">ODI</option>
              <option value="T20">T20</option>
              <option value="THE_HUNDRED">The Hundred</option>
              <option value="FC">First-Class</option>
              <option value="LIST_A">List A</option>
            </select>
          </div>
          <div>
            <label htmlFor="fixtures-country" className="sr-only">Filter by country</label>
            <input
              id="fixtures-country"
              type="text"
              placeholder="Country (e.g. India, South Africa)"
              value={filters.country}
              onChange={(e) => updateFilter('country', e.target.value)}
              className="input-field !text-xs"
            />
          </div>
          <div>
            <label htmlFor="fixtures-team" className="sr-only">Filter by team</label>
            <input
              id="fixtures-team"
              type="text"
              placeholder="Team (e.g. Australia, RCB)"
              value={filters.team}
              onChange={(e) => updateFilter('team', e.target.value)}
              className="input-field !text-xs"
            />
          </div>
          <div>
            <label htmlFor="fixtures-status" className="sr-only">Filter by match status</label>
            <select
              id="fixtures-status"
              value={filters.status}
              onChange={(e) => updateFilter('status', e.target.value)}
              className="input-field !text-xs"
            >
              <option value="">All Statuses</option>
              {['UPCOMING', 'LIVE', 'INNINGS_BREAK', 'STUMPS', 'DELAYED', 'INTERRUPTED', 'COMPLETED', 'ABANDONED', 'POSTPONED', 'CANCELLED'].map((st) => (
                <option key={st} value={st}>
                  {st.replace('_', ' ')}
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-2">
            <label htmlFor="fixtures-date-from" className="sr-only">From date</label>
            <input
              id="fixtures-date-from"
              type="date"
              value={filters.from}
              onChange={(e) => updateFilter('from', e.target.value)}
              className="input-field min-w-0 !px-2 !text-xs"
            />
            <label htmlFor="fixtures-date-to" className="sr-only">To date</label>
            <input
              id="fixtures-date-to"
              type="date"
              value={filters.to}
              onChange={(e) => updateFilter('to', e.target.value)}
              className="input-field min-w-0 !px-2 !text-xs"
            />
          </div>
          {activeFilterCount > 0 && (
            <button onClick={clearFilters} className="btn-secondary !py-1.5 !text-xs sm:col-span-2 lg:col-span-4">
              <X className="h-3.5 w-3.5" />
              Clear All Filters
            </button>
          )}
        </div>
      )}

      {view === 'calendar' && (
        <section className="card p-4 sm:p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-bold text-white">{monthLabel}</h2>
            <div className="flex items-center gap-2">
              <button onClick={() => shiftMonth(-1)} className="btn-secondary !p-2" aria-label="Previous month">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button onClick={() => shiftMonth(1)} className="btn-secondary !p-2" aria-label="Next month">
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase tracking-wider text-slate-400">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="py-1.5">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {monthCells.map((cell, idx) =>
              !cell ? (
                <div key={`empty-${idx}`} className="h-14 rounded-lg bg-navy-950/30 sm:h-16" />
              ) : (
                <button
                  key={cell.dateStr}
                  onClick={() => updateFilter('date', filters.date === cell.dateStr ? '' : cell.dateStr)}
                  className={`flex h-14 flex-col items-center justify-center rounded-lg border text-xs transition-all sm:h-16 ${
                    filters.date === cell.dateStr
                      ? 'border-live-bright bg-live-bright/20 text-white'
                      : cell.count > 0
                        ? 'border-live-bright/30 bg-navy-800/80 text-white hover:border-live-bright'
                        : 'border-navy-800 bg-navy-950/40 text-slate-500 hover:border-navy-600'
                  }`}
                >
                  <span className="font-bold">{cell.day}</span>
                  {cell.count > 0 && (
                    <span className="mt-1 rounded-full bg-live-bright/20 px-1.5 text-[10px] font-bold text-live-glow">
                      {cell.count} {cell.count === 1 ? 'match' : 'matches'}
                    </span>
                  )}
                </button>
              )
            )}
          </div>
          {filters.date && (
            <div className="mt-3 flex items-center justify-between text-xs text-slate-300">
              <span>
                Showing all matches scheduled on <strong className="text-live-glow">{filters.date}</strong> (IST)
              </span>
              <button onClick={() => updateFilter('date', '')} className="text-live-glow hover:underline">
                Show all dates
              </button>
            </div>
          )}
        </section>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => {
              loadSummaryAndCompetitions();
              loadFixtures();
            }}
            className="btn-secondary !px-3 !text-xs"
          >
            Retry
          </button>
        </div>
      )}

      {view === 'competitions' ? (
        <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {competitions.map((comp) => (
            <div key={comp.competitionId} className="card flex flex-col justify-between p-5">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                      comp.scheduleStatus === 'ANNOUNCED'
                        ? 'border-live-bright/40 bg-live-bright/15 text-live-glow'
                        : comp.scheduleStatus === 'PARTIAL'
                          ? 'border-sky-400/40 bg-sky-500/15 text-sky-300'
                          : 'border-amber-400/40 bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {comp.scheduleStatus === 'PENDING' ? 'Schedule Pending' : comp.scheduleStatus}
                  </span>
                  <span className="text-[10px] font-semibold uppercase text-slate-400">
                    {comp.category} • {comp.gender === 'WOMEN' ? "Women's" : "Men's"}
                  </span>
                </div>
                <h3 className="mt-3 text-base font-bold text-white">{comp.name}</h3>
                <p className="mt-1 text-xs text-slate-400">
                  {comp.organizer} • Season {comp.season}
                  {comp.hostCountries?.length ? ` • ${comp.hostCountries.join(', ')}` : ''}
                </p>
                {comp.description && (
                  <p className="mt-2.5 text-xs leading-relaxed text-slate-300">{comp.description}</p>
                )}
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-navy-700/70 pt-3 text-xs">
                <span className="text-slate-400">
                  Imported: <strong className="text-white">{comp.importedFixturesCount ?? 0}</strong>
                  {comp.totalScheduledMatches ? ` / ${comp.totalScheduledMatches}` : ''}
                </span>
                <div className="flex items-center gap-3">
                  {comp.importedFixturesCount > 0 && (
                    <button
                      onClick={() => {
                        setFilters({ ...INITIAL_FILTERS, competition: comp.competitionId });
                        setView('calendar');
                      }}
                      className="font-semibold text-live-glow hover:underline"
                    >
                      View Fixtures
                    </button>
                  )}
                  {comp.officialUrl && (
                    <a
                      href={comp.officialUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-slate-400 hover:text-white"
                    >
                      Official
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
            </div>
          ))}
        </section>
      ) : loading ? (
        <LoadingSpinner label="Loading official 2027 cricket fixtures..." />
      ) : fixtures.length === 0 ? (
        <EmptyState
          icon={Calendar}
          title={
            view === 'live'
              ? 'No Verified Live Matches Right Now'
              : view === 'today'
                ? 'No Official Matches Scheduled Today'
                : 'No Fixtures Found'
          }
          description={
            view === 'live'
              ? 'Real matches only become LIVE when a verified cricket data provider confirms live play. Check the Live Demo Match on Home for the interactive simulator.'
              : 'No officially verified fixtures match the current filter. Try Full Calendar or 2027 Competitions to explore announced and pending tournaments.'
          }
        />
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>
              Showing <strong className="text-white">{fixtures.length}</strong> of{' '}
              <strong className="text-white">{meta.total}</strong> verified fixture(s)
              {summary?.lastSync?.finishedAt && (
                <span className="ml-2 inline-flex items-center gap-1 text-slate-500">
                  <Clock className="h-3 w-3" />
                  Synced {new Date(summary.lastSync.finishedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                </span>
              )}
            </span>
            <span>All times displayed in IST</span>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {fixtures.map((fixture) => (
              <FixtureCard key={fixture.fixtureId} fixture={fixture} />
            ))}
          </div>

          {meta.totalPages > 1 && (
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="btn-secondary !px-3 !py-1.5 !text-xs"
              >
                Previous
              </button>
              <span className="text-xs text-slate-300">
                Page {page} of {meta.totalPages}
              </span>
              <button
                disabled={page >= meta.totalPages}
                onClick={() => setPage((p) => Math.min(meta.totalPages, p + 1))}
                className="btn-secondary !px-3 !py-1.5 !text-xs"
              >
                Next
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
