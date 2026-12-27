import { memo, useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CalendarDays,
  ExternalLink,
  Globe2,
  MapPin,
  Search,
  Shield,
  Trophy,
  Users,
} from 'lucide-react';
import { cricketAPI, WS_BASE } from '../api/client';
import LoadingSpinner from '../components/LoadingSpinner';
import EmptyState from '../components/EmptyState';
import IplLiveAndTable from '../components/IplLiveAndTable';
import TestLiveAndSeries from '../components/TestLiveAndSeries';
import WorldCup2027Page from './WorldCup2027Page';
import { safeCloseWebSocket } from '../utils/safeCloseWebSocket';

const CATEGORIES = [
  { id: 'ipl', label: 'IPL', subtitle: 'Franchise T20', icon: Trophy },
  { id: 't20', label: 'T20', subtitle: "Men's T20 World Cup", icon: Globe2 },
  { id: 'test', label: 'Test Cricket', subtitle: "Men's 5-Day WTC & Bilaterals", icon: Shield },
];

const SECTIONS = [
  { id: 'matches', label: 'Matches', icon: CalendarDays },
  { id: 'teams', label: 'Teams', icon: Trophy },
  { id: 'players', label: 'Players', icon: Users },
];

const STATUS_STYLES = {
  LIVE: 'bg-live-bright/20 text-live-glow border-live-bright/40',
  INNINGS_BREAK: 'bg-amber-500/20 text-amber-300 border-amber-400/40',
  STUMPS: 'bg-sky-500/20 text-sky-300 border-sky-400/40',
  DELAYED: 'bg-amber-500/20 text-amber-300 border-amber-400/40',
  INTERRUPTED: 'bg-amber-500/20 text-amber-300 border-amber-400/40',
  COMPLETED: 'bg-slate-600/25 text-slate-200 border-slate-500/40',
  ABANDONED: 'bg-rose-500/20 text-rose-300 border-rose-400/40',
  CANCELLED: 'bg-rose-500/20 text-rose-300 border-rose-400/40',
  POSTPONED: 'bg-amber-500/20 text-amber-300 border-amber-400/40',
  UPCOMING: 'bg-navy-800 text-slate-200 border-navy-600',
};

const ACQ_BADGE = {
  RETAINED: 'bg-emerald-500/15 text-emerald-300',
  TRADED: 'bg-sky-500/15 text-sky-300',
  AUCTION: 'bg-amber-500/15 text-amber-300',
};

function formatDateIst(dateStr, confirmed = true) {
  if (!dateStr) return 'Date TBC';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return 'Date TBC';
  const formatted = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
  if (!confirmed) return `${formatted} • Time TBC`;
  const time = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
  return `${formatted} • ${time} IST`;
}

function formatTestRange(startStr, endStr) {
  if (!startStr) return 'Dates TBC';
  const fmt = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const start = fmt.format(new Date(startStr));
  if (!endStr) return start;
  return `${start} – ${fmt.format(new Date(endStr))}`;
}

function computeTestSituation(scores = [], testCtx = null, teamAName = 'Team A', teamBName = 'Team B') {
  if (testCtx?.statusText) return testCtx.statusText;
  if (!Array.isArray(scores) || scores.length < 2) return null;
  if (testCtx?.target && scores.length >= 4) {
    const needed = Math.max(0, Number(testCtx.target) - Number(scores[3].runs || 0));
    return needed === 0 ? 'Target reached' : `Need ${needed} runs to win (Target ${testCtx.target})`;
  }
  const totalsByTeam = new Map();
  scores.forEach((inn, idx) => {
    const key = inn.inning || (idx % 2 === 0 ? teamAName : teamBName);
    totalsByTeam.set(key, (totalsByTeam.get(key) || 0) + Number(inn.runs || 0));
  });
  const entries = Array.from(totalsByTeam.entries());
  if (entries.length >= 2) {
    const [t1, r1] = entries[0];
    const [t2, r2] = entries[1];
    if (scores.length === 4) {
      const target = r1 + 1;
      const needed = Math.max(0, target - r2);
      return needed === 0 ? `${t2} reached target ${target}` : `${t2} need ${needed} runs (Target ${target})`;
    }
    const diff = r1 - r2;
    if (diff > 0) return `${t1} lead by ${diff} runs`;
    if (diff < 0) return `${t2} lead by ${Math.abs(diff)} runs`;
    return 'Scores level';
  }
  return null;
}

const HubMatchCard = memo(function HubMatchCard({ match, category }) {
  const isTest = category === 'test';
  const statusClass = STATUS_STYLES[match.status] || STATUS_STYLES.UPCOMING;
  const scores = Array.isArray(match.currentScore?.scores) ? match.currentScore.scores : [];
  const testCtx = match.testContext || null;
  const testSituation = isTest
    ? computeTestSituation(scores, testCtx, match.teamA?.name, match.teamB?.name)
    : null;

  return (
    <article className="card flex flex-col justify-between gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[11px] font-bold uppercase tracking-wider text-live-glow">
            {match.competitionName}
          </div>
          {match.stage || match.matchNumber ? (
            <div className="text-[11px] text-slate-400">
              {[match.stage, match.matchNumber].filter(Boolean).join(' • ')}
            </div>
          ) : null}
        </div>
        <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase ${statusClass}`}>
          {match.status.replace('_', ' ')}
        </span>
      </div>

      {isTest && (testCtx?.day || testCtx?.session || testCtx?.followOn) && (
        <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
          {testCtx.day && (
            <span className="rounded bg-sky-500/20 px-2 py-0.5 text-sky-300">Day {testCtx.day}</span>
          )}
          {testCtx.session && (
            <span className="rounded bg-navy-800 px-2 py-0.5 text-slate-200">{testCtx.session}</span>
          )}
          {testCtx.followOn && (
            <span className="rounded bg-amber-500/20 px-2 py-0.5 text-amber-300">Follow-on</span>
          )}
        </div>
      )}

      <div className="space-y-2 rounded-xl border border-navy-700/70 bg-navy-950/60 p-3">
        {[match.teamA, match.teamB].map((team, idx) => (
          <div key={`${team?.teamId || idx}`} className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              {team?.logoUrl ? (
                <img
                  src={team.logoUrl}
                  alt={team.name}
                  className="h-5 w-7 shrink-0 rounded border border-navy-600 object-cover"
                  loading="lazy"
                />
              ) : (
                <div className="flex h-6 w-8 shrink-0 items-center justify-center rounded bg-navy-800 text-[10px] font-black text-slate-200">
                  {team?.shortName || 'TBA'}
                </div>
              )}
              <span className="truncate text-sm font-bold text-white">
                {team?.name || 'TBD'}
              </span>
            </div>
            {!isTest && scores[idx] ? (
              <span className="min-w-[5.5rem] shrink-0 text-right font-mono text-sm font-extrabold tabular-nums text-live-glow">
                {scores[idx].runs}/{scores[idx].wickets}
                <span className="ml-1 text-[11px] font-medium text-slate-400">({scores[idx].overs} ov)</span>
              </span>
            ) : null}
          </div>
        ))}

        {isTest && scores.length > 0 && (
          <div className="mt-2 grid gap-1.5 border-t border-navy-700/70 pt-2 text-[11px] sm:grid-cols-2">
            {scores.slice(0, 4).map((inn, i) => (
              <div key={`${match.fixtureId}-inn-${i + 1}`} className="flex items-center justify-between gap-2 rounded bg-navy-900 px-2 py-1">
                <span className="truncate text-slate-400">{inn.inning || `${i + 1} Inns`}</span>
                <strong className="shrink-0 font-mono tabular-nums text-white">
                  {inn.runs}/{inn.wickets}
                  {inn.overs ? <span className="ml-1 font-normal text-slate-400">({inn.overs})</span> : null}
                </strong>
              </div>
            ))}
          </div>
        )}
        {isTest && testSituation && (
          <div className="mt-1 rounded-lg bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-300">
            {testSituation}
          </div>
        )}
      </div>

      {match.result?.description && (
        <div className="rounded-lg bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300">
          {match.result.description}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <span className="inline-flex min-w-0 items-center gap-1 truncate">
          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">
            {[match.venue, match.city].filter(Boolean).join(', ')}
          </span>
        </span>
        <span className="shrink-0 font-medium text-slate-300">
          {isTest
            ? formatTestRange(match.startTimeUtc, match.endDateUtc)
            : formatDateIst(match.startTimeUtc, match.startTimeConfirmed)}
        </span>
      </div>
    </article>
  );
});

export default function CricketHubPage() {
  const { category: rawCategory } = useParams();
  const category = String(rawCategory || 'ipl').toLowerCase();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialSection = ['matches', 'teams', 'players'].includes(searchParams.get('section'))
    ? searchParams.get('section')
    : 'matches';
  const [section, setSectionState] = useState(initialSection);
  const isWorldCupView = category === 't20';
  const [status, setStatus] = useState('');
  const [season, setSeason] = useState(category === 'ipl' ? '2027' : '');
  const [team, setTeam] = useState('');
  const [date, setDate] = useState('');
  const [search, setSearch] = useState('');
  const [acquisitionType, setAcquisitionType] = useState('');
  const [overseas, setOverseas] = useState('');
  const [role, setRole] = useState('');

  const [summary, setSummary] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setSeason(category === 'ipl' ? '2027' : '');
    setStatus('');
    setTeam('');
    setDate('');
    setSearch('');
    setAcquisitionType('');
    setOverseas('');
    setRole('');
  }, [category]);

  useEffect(() => {
    const qSec = searchParams.get('section');
    if (qSec && ['matches', 'teams', 'players'].includes(qSec) && qSec !== section) {
      setSectionState(qSec);
    }
  }, [searchParams, section]);

  const setSection = (next) => {
    setSectionState(next);
    setSearchParams({ section: next }, { replace: true });
  };

  const loadSummary = useCallback(async () => {
    try {
      const res = await cricketAPI.summary();
      setSummary(res);
    } catch {
      // Non-fatal: category endpoint will surface primary error
    }
  }, []);

  const loadCategory = useCallback(async () => {
    if (!['ipl', 'test'].includes(category)) {
      setLoading(false);
      setError('');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await cricketAPI.category(category, {
        section,
        status: status || undefined,
        season: season || undefined,
        team: team || undefined,
        date: date || undefined,
        search: search || undefined,
        acquisitionType: acquisitionType || undefined,
        overseas: overseas || undefined,
        role: role || undefined,
      });
      setData(res);
    } catch (err) {
      setData(null);
      setError(err.friendlyMessage || 'Failed to load Cricket Hub data.');
    } finally {
      setLoading(false);
    }
  }, [category, section, status, season, team, date, search, acquisitionType, overseas, role]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    loadCategory();
  }, [loadCategory]);

  // Smooth incremental real-time updates for Men's Test matches via existing plain WS
  // (T20 World Cup opens its own cwc-2027-sim WS inside WorldCup2027Page.)
  // Updates ONLY the affected fixture card in place (no loading spinner, no full array churn!)
  useEffect(() => {
    if (category !== 'test') return undefined;
    const wsUrl = WS_BASE.replace(/^http/, 'ws').replace(/\/$/, '') + `/ws?matchId=hub-${category}`;
    let socket = null;
    let closed = false;
    let reconnectTimer = null;
    let syncTimer = null;
    let attempt = 0;

    const connect = () => {
      if (closed) return;
      try {
        socket = new WebSocket(wsUrl);
        socket.onopen = () => {
          attempt = 0;
        };
        socket.onmessage = (event) => {
          if (closed) return;
          let msg;
          try {
            msg = JSON.parse(event.data);
          } catch {
            return;
          }
          if (msg?.type === 'fixture_update' && msg.fixtureId) {
            // Never allow Women's records into Men's T20 / Test view via WS either
            if (String(msg.gender || 'MEN').toUpperCase() !== 'MEN') return;
            if (/\bwomen'?s?\b/i.test(String(msg.competitionName || ''))) return;
            setData((prev) => {
              if (!prev || !Array.isArray(prev.matches)) return prev;
              const idx = prev.matches.findIndex((m) => m.fixtureId === msg.fixtureId);
              if (idx < 0) return prev;
              const updatedMatches = [...prev.matches];
              updatedMatches[idx] = { ...updatedMatches[idx], ...msg };
              return { ...prev, matches: updatedMatches };
            });
          } else if (msg?.type === 'fixtures_synced' && !syncTimer) {
            syncTimer = setTimeout(() => {
              syncTimer = null;
              if (!closed) loadCategory();
            }, 500);
          }
        };
        socket.onclose = () => {
          if (closed) return;
          const delay = Math.min(1000 * Math.pow(2, attempt), 10000);
          attempt += 1;
          reconnectTimer = setTimeout(connect, delay);
        };
      } catch {
        // Optional when WS unavailable
      }
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (syncTimer) clearTimeout(syncTimer);
      safeCloseWebSocket(socket);
    };
  }, [category, loadCategory]);

  if (!['ipl', 't20', 'test'].includes(category)) {
    return <Navigate to="/cricket/ipl" replace />;
  }

  const hasFilters = Boolean(status || team || date || search || acquisitionType || overseas || role);
  const clearFilters = () => {
    setStatus('');
    setTeam('');
    setDate('');
    setSearch('');
    setAcquisitionType('');
    setOverseas('');
    setRole('');
  };

  const counts = data?.counts || {};
  const activeMeta = CATEGORIES.find((c) => c.id === category);
  const isRegistry =
    data?.dataSources &&
    (data.dataSources.matches === 'verified-catalog' ||
      data.dataSources.teams === 'verified-catalog' ||
      data.dataSources.players === 'verified-catalog');

  return (
    <div className="space-y-6">
      <section className="card relative overflow-hidden p-5 sm:p-8">
        <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-live-bright/10 blur-3xl" />
        <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-live-bright/40 bg-live-bright/10 px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-live-glow">
              <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
              Unified Cricket Hub
            </div>
            <h1 className="mt-2.5 text-2xl font-black tracking-tight text-white sm:text-4xl">
              CRICKET HUB
            </h1>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-300 sm:text-sm">
              Strictly separated views for IPL franchises, Men&apos;s T20 World Cup, and Test Cricket.
              Verified schedules, squads, and results only — zero invented matches or stats.
            </p>
          </div>
          {data?.dbStatus && (
            <span
              className={`rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-wider ${
                !isRegistry
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              {!isRegistry ? 'Database Synced' : 'Verified Registry • DB Sync Pending'}
            </span>
          )}
        </div>
      </section>

      {/* Primary Category Switcher */}
      <nav aria-label="Cricket Hub categories" className="grid gap-3 sm:grid-cols-3">
        {CATEGORIES.map(({ id, label, subtitle, icon: Icon }) => {
          const active = id === category;
          const catSum = summary?.categories?.[id];
          return (
            <button
              key={id}
              type="button"
              onClick={() => navigate(id === 't20' ? '/cricket/t20' : `/cricket/${id}?section=${section}`)}
              aria-current={active ? 'page' : undefined}
              className={`flex items-center justify-between gap-3 rounded-2xl border p-4 text-left transition-all ${
                active
                  ? 'border-live-bright bg-live-bright/15 text-white shadow-sm shadow-live/20'
                  : 'border-navy-700 bg-navy-900 text-slate-200 hover:border-navy-500 hover:bg-navy-800/80'
              }`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                    active ? 'bg-live-bright text-navy-950' : 'bg-navy-800 text-live-glow'
                  }`}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-sm font-black">{label}</div>
                  <div className="truncate text-[11px] text-slate-400">{subtitle}</div>
                </div>
              </div>
              {id === 't20' ? (
                <div className="shrink-0 text-right text-[10px] font-semibold text-slate-300">
                  <div>12 teams</div>
                  <div>54 matches</div>
                </div>
              ) : catSum ? (
                <div className="shrink-0 text-right text-[10px] font-semibold text-slate-300">
                  <div>{catSum.teams ?? '—'} teams</div>
                  <div>{catSum.matches ?? '—'} matches</div>
                </div>
              ) : null}
            </button>
          );
        })}
      </nav>

      {isWorldCupView ? (
        <WorldCup2027Page />
      ) : (
        <>
      {/* Sub-tabs: Live/Matches | Teams | Players */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={`${activeMeta.label} sections`}>
          {SECTIONS.map(({ id, label, icon: Icon }) => {
            const displayLabel = category === 'ipl' && id === 'matches' ? 'Live' : label;
            const count =
              id === 'matches'
                ? category === 'ipl'
                  ? undefined
                  : counts.matches
                : id === 'teams'
                  ? counts.teams
                  : counts.players;
            return (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={section === id}
                onClick={() => setSection(id)}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-all ${
                  section === id
                    ? 'bg-live-bright text-navy-950'
                    : 'border border-navy-700 bg-navy-900 text-slate-200 hover:border-navy-500'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {displayLabel}
                {typeof count === 'number' && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                      section === id ? 'bg-navy-950/20 text-navy-950' : 'bg-navy-800 text-slate-300'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {section === 'matches' && category !== 'ipl' && (
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: '', label: 'All' },
              { id: 'live', label: `Live (${counts.liveMatches ?? 0})` },
              { id: 'upcoming', label: `Upcoming (${counts.upcomingMatches ?? 0})` },
              { id: 'completed', label: `Completed (${counts.completedMatches ?? 0})` },
            ].map((s) => (
              <button
                key={s.id || 'all'}
                type="button"
                onClick={() => setStatus(s.id)}
                className={`min-h-[36px] rounded-lg px-3 py-1.5 text-[11px] font-bold transition ${
                  status === s.id
                    ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/40'
                    : 'bg-navy-900 text-slate-300 hover:bg-navy-800'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Filters (hidden for continuous IPL Live view — no schedule/calendar filters) */}
      {!(category === 'ipl' && section === 'matches') && (
      <div className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative">
          <label htmlFor="hub-search" className="sr-only">Search {activeMeta.label}</label>
          <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" aria-hidden="true" />
          <input
            id="hub-search"
            type="text"
            placeholder={`Search ${activeMeta.label}...`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input-field !pl-9 !text-xs"
          />
        </div>

        <div>
          <label htmlFor="hub-season" className="sr-only">Select season</label>
          <select
            id="hub-season"
            value={season}
            onChange={(e) => setSeason(e.target.value)}
            className="input-field !text-xs"
          >
            <option value="">All Seasons</option>
            {(data?.availableSeasons?.length ? data.availableSeasons : category === 'ipl' ? ['2027'] : ['2027', '2025-27']).map(
              (s) => (
                <option key={s} value={s}>Season {s}</option>
              )
            )}
          </select>
        </div>

        <div>
          <label htmlFor="hub-team" className="sr-only">Filter by team</label>
          <select
            id="hub-team"
            value={team}
            onChange={(e) => setTeam(e.target.value)}
            className="input-field !text-xs"
          >
            <option value="">All {activeMeta.label} Teams</option>
            {(data?.teamOptions || []).map((t) => (
              <option key={t.teamId} value={t.teamId}>
                {t.name} ({t.shortName})
              </option>
            ))}
          </select>
        </div>

        {section === 'matches' ? (
          <div>
            <label htmlFor="hub-date" className="sr-only">Filter by date</label>
            <input
              id="hub-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="input-field !text-xs"
            />
          </div>
        ) : section === 'players' ? (
          <div>
            <label htmlFor="hub-role" className="sr-only">Filter by role</label>
            <select
              id="hub-role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="input-field !text-xs"
            >
              <option value="">All Roles</option>
              <option value="BATTER">Batter</option>
              <option value="WICKETKEEPER">Wicketkeeper</option>
              <option value="ALL_ROUNDER">All-Rounder</option>
              <option value="BOWLER">Bowler</option>
            </select>
          </div>
        ) : (
          <div className="flex items-center">
            {hasFilters && (
              <button type="button" onClick={clearFilters} className="btn-secondary w-full !text-xs">
                Clear Filters
              </button>
            )}
          </div>
        )}

        {section === 'players' && category === 'ipl' && (
          <>
            <div>
              <label htmlFor="hub-acq" className="sr-only">Filter by acquisition type</label>
              <select
                id="hub-acq"
                value={acquisitionType}
                onChange={(e) => setAcquisitionType(e.target.value)}
                className="input-field !text-xs"
              >
                <option value="">All Acquisitions</option>
                <option value="RETAINED">Retained</option>
                <option value="TRADED">Traded</option>
                <option value="AUCTION">Auction</option>
              </select>
            </div>
            <div>
              <label htmlFor="hub-origin" className="sr-only">Filter domestic or overseas</label>
              <select
                id="hub-origin"
                value={overseas}
                onChange={(e) => setOverseas(e.target.value)}
                className="input-field !text-xs"
              >
                <option value="">All Players</option>
                <option value="false">Indian / Domestic</option>
                <option value="true">Overseas</option>
              </select>
            </div>
          </>
        )}

        {hasFilters && section !== 'teams' && (
          <div className="flex items-center sm:col-span-2 lg:col-span-4 lg:justify-end">
            <button type="button" onClick={clearFilters} className="btn-secondary !px-3 !py-1.5 !text-xs">
              Clear Filters
            </button>
          </div>
        )}
      </div>
      )}

      {error && !(category === 'ipl' && section === 'matches') && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </span>
          <button type="button" onClick={loadCategory} className="btn-secondary !px-3 !text-xs">
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <LoadingSpinner label={`Loading ${activeMeta.label} ${section}...`} />
      ) : category === 'ipl' && section === 'matches' ? (
        <IplLiveAndTable
          officialTeams={data?.teams?.length ? data.teams : data?.teamOptions || []}
          parentError={error}
          onRetryParent={() => {
            loadSummary();
            loadCategory();
          }}
        />
      ) : category === 'test' && section === 'matches' ? (
        <TestLiveAndSeries />
      ) : error ? null : section === 'matches' ? (
        <div className="space-y-4">
          {category === 't20' && data?.featuredMatch && (
            <article className="card space-y-4 border-live-bright/30 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-live-glow">
                    {data.featuredMatch.series}
                  </div>
                  <h2 className="mt-0.5 text-lg font-black text-white">
                    {data.featuredMatch.title}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {data.featuredMatch.venue} • {data.featuredMatch.startTimeDisplay}
                  </p>
                </div>
                <span
                  className={`rounded-full px-3 py-1 text-[10px] font-black uppercase ${
                    data.featuredMatch.tossCompleted &&
                    data.featuredMatch.confirmedPlayingXI?.teamA?.length === 11 &&
                    data.featuredMatch.confirmedPlayingXI?.teamB?.length === 11
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-amber-500/20 text-amber-300'
                  }`}
                >
                  {data.featuredMatch.tossCompleted &&
                  data.featuredMatch.confirmedPlayingXI?.teamA?.length === 11 &&
                  data.featuredMatch.confirmedPlayingXI?.teamB?.length === 11
                    ? 'Confirmed Playing XI'
                    : data.featuredMatch.label || 'Squad / Pre-Toss'}
                </span>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                {[
                  {
                    side: data.featuredMatch.teamA,
                    xi: data.featuredMatch.confirmedPlayingXI?.teamA || [],
                  },
                  {
                    side: data.featuredMatch.teamB,
                    xi: data.featuredMatch.confirmedPlayingXI?.teamB || [],
                  },
                ].map(({ side, xi }) => {
                  const isConfirmed = data.featuredMatch.tossCompleted && xi.length === 11;
                  const list = isConfirmed ? xi : side.squad || [];
                  return (
                    <div
                      key={side.teamId}
                      className="rounded-xl border border-navy-700/70 bg-navy-950/60 p-3.5"
                    >
                      <div className="mb-2 flex items-center justify-between">
                        <Link
                          to={`/teams/${side.teamId}`}
                          className="text-sm font-black text-white hover:underline"
                        >
                          {side.name} ({side.shortName})
                        </Link>
                        <span className="text-[10px] font-bold uppercase text-slate-400">
                          {isConfirmed ? 'Playing XI (11)' : `Squad (${list.length})`}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {list.map((pl) => (
                          <Link
                            key={pl.playerId}
                            to={`/players/${encodeURIComponent(pl.playerId)}`}
                            className="rounded-lg border border-navy-700 bg-navy-900 px-2 py-1 text-[11px] font-medium text-slate-200 hover:border-live-bright/50 hover:text-white"
                          >
                            {pl.name}
                            {pl.isCaptain && <span className="ml-1 font-black text-amber-300">(C)</span>}
                            {pl.isWicketkeeper && <span className="ml-1 font-black text-sky-300">(WK)</span>}
                          </Link>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </article>
          )}
          {data?.matches?.length ? (
          <div className="grid gap-4 md:grid-cols-2">
            {data.matches.map((m) => (
              <HubMatchCard key={m.fixtureId} match={m} category={category} />
            ))}
          </div>
          ) : (
          <EmptyState
            icon={CalendarDays}
            title={hasFilters ? 'No Matches Match Filters' : data?.schedule?.message || 'Not yet announced.'}
            description={
              hasFilters
                ? 'Try clearing your status, team, date, or search filters.'
                : `${activeMeta.label} fixtures for this season are not yet announced. No fictional schedules or scores are shown.`
            }
            action={
              hasFilters ? (
                <button type="button" onClick={clearFilters} className="btn-secondary">
                  Clear Filters
                </button>
              ) : data?.schedule?.officialUrl ? (
                <a
                  href={data.schedule.officialUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-secondary"
                >
                  Official Source
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              ) : null
            }
          />
          )}
        </div>
      ) : section === 'teams' ? (
        data?.teams?.length ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.teams.map((t) => (
              <Link
                key={t.teamId}
                to={`/teams/${t.teamId}`}
                className="card-hover flex flex-col justify-between p-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    {t.logoUrl ? (
                      <img
                        src={t.logoUrl}
                        alt={t.name}
                        className="h-8 w-11 shrink-0 rounded border border-navy-600 object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <div
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/15 text-xs font-black text-white shadow"
                        style={{ backgroundColor: t.primaryColor || '#1f3661' }}
                      >
                        {t.shortName}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-base font-bold text-white">{t.name}</div>
                      <div className="text-xs text-slate-400">
                        {t.shortName} • {t.country}
                      </div>
                    </div>
                  </div>
                  {t.syncedToDb === false && (
                    <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-300">
                      Registry
                    </span>
                  )}
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-navy-700/70 pt-3 text-xs">
                  <span className="text-slate-400">
                    Squad:{' '}
                    <strong className={t.squadCount > 0 ? 'text-live-glow' : 'text-amber-300'}>
                      {t.squadCount > 0 ? `${t.squadCount} available` : 'Not yet announced.'}
                    </strong>
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-live-glow">
                    View Squad
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={Trophy}
            title={hasFilters ? 'No Teams Match Filters' : 'No Teams Available'}
            description={
              hasFilters
                ? 'Clear your search or team filter to view all teams in this category.'
                : 'No verified teams are currently available for this category.'
            }
            action={
              hasFilters ? (
                <button type="button" onClick={clearFilters} className="btn-secondary">
                  Clear Filters
                </button>
              ) : null
            }
          />
        )
      ) : data?.players?.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.players.map((p) => {
            const mem =
              category === 'ipl'
                ? (p.teams || []).find((m) => m.league === 'IPL' && (!season || m.season === season))
                : (p.teams || []).find((m) => m.league !== 'IPL');
            return (
              <Link
                key={p.playerId}
                to={`/players/${encodeURIComponent(p.playerId)}`}
                className="card-hover flex items-start gap-3 p-4"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-navy-600 bg-navy-800 text-xs font-black text-live-glow">
                  {p.fullName.charAt(0)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-sm font-bold text-white">{p.fullName}</span>
                    {mem?.isCaptain && (
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-black text-amber-300">
                        C
                      </span>
                    )}
                    {mem?.isOverseas && (
                      <span className="rounded bg-violet-500/20 px-1.5 py-0.5 text-[9px] font-bold text-violet-300">
                        OS
                      </span>
                    )}
                  </div>
                  <div className="truncate text-xs text-slate-400">
                    {p.country} • {p.role.replace('_', ' ')}
                    {mem?.teamName ? ` • ${mem.teamName}` : ''}
                  </div>
                  {mem?.acquisitionType && mem.acquisitionType !== 'UNKNOWN' && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px]">
                      <span className={`rounded px-1.5 py-0.5 font-bold ${ACQ_BADGE[mem.acquisitionType] || 'bg-navy-800 text-slate-300'}`}>
                        {mem.acquisitionType}
                      </span>
                      {typeof mem.priceCr === 'number' && (
                        <span className="font-semibold text-slate-200">₹{mem.priceCr} Cr</span>
                      )}
                    </div>
                  )}
                </div>
                <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              </Link>
            );
          })}
        </div>
      ) : (
        <EmptyState
          icon={Users}
          title={hasFilters ? 'No Players Match Filters' : 'Not yet announced.'}
          description={
            hasFilters
              ? 'Try clearing your search, team, role, or acquisition filters.'
              : data?.playersUnavailableReason || 'No verified players available for this category yet.'
          }
          action={
            hasFilters ? (
              <button type="button" onClick={clearFilters} className="btn-secondary">
                Clear Filters
              </button>
            ) : null
          }
        />
      )}
        </>
      )}
    </div>
  );
}
