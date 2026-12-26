import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Clock,
  ExternalLink,
  Globe,
  MapPin,
  RefreshCw,
  Shield,
  Trophy,
  Users,
} from 'lucide-react';
import { cricketAPI, fixtureAPI } from '../api/client';
import FixtureCard from '../components/FixtureCard';
import EmptyState from '../components/EmptyState';
import { MatchCardSkeleton } from '../components/SkeletonLoader';

const MATCH_TABS = [
  { id: 'live', label: 'LIVE', icon: Activity },
  { id: 'upcoming', label: 'UPCOMING', icon: Clock },
  { id: 'completed', label: 'RESULTS', icon: CheckCircle2 },
];

const STATUS_BADGE = {
  LIVE: 'bg-live-bright/20 text-live-glow border-live-bright/40',
  INNINGS_BREAK: 'bg-amber-500/20 text-amber-300 border-amber-400/40',
  DELAYED: 'bg-amber-500/20 text-amber-300 border-amber-400/40',
  INTERRUPTED: 'bg-amber-500/20 text-amber-300 border-amber-400/40',
  COMPLETED: 'bg-slate-600/25 text-slate-200 border-slate-500/40',
  ABANDONED: 'bg-rose-500/20 text-rose-300 border-rose-400/40',
  POSTPONED: 'bg-amber-500/20 text-amber-300 border-amber-400/40',
  UPCOMING: 'bg-navy-800 text-slate-200 border-navy-600',
};

function formatIst(dateStr, confirmed = true) {
  if (!dateStr) return 'Date TBC';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return 'Date TBC';
  const datePart = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
  if (!confirmed) return `${datePart} • Time TBC`;
  const timePart = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
  return `${datePart} • ${timePart} IST`;
}

function IplMatchCard({ match }) {
  const scores = Array.isArray(match.currentScore?.scores) ? match.currentScore.scores : [];
  const badgeClass = STATUS_BADGE[match.status] || STATUS_BADGE.UPCOMING;
  const isLive = ['LIVE', 'INNINGS_BREAK', 'DELAYED', 'INTERRUPTED'].includes(match.status);

  return (
    <article className="card flex flex-col justify-between gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[11px] font-bold uppercase tracking-wider text-live-glow">
            {match.competitionName || 'IPL 2027'}
          </div>
          {(match.matchNumber || match.stage) && (
            <div className="text-[11px] text-slate-400">
              {[match.matchNumber, match.stage].filter(Boolean).join(' • ')}
            </div>
          )}
        </div>
        <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase ${badgeClass}`}>
          {match.status.replace('_', ' ')}
        </span>
      </div>

      <div className="space-y-2 rounded-xl border border-navy-700/70 bg-navy-950/60 p-3">
        {[match.teamA, match.teamB].map((team, idx) => (
          <div key={team?.teamId || idx} className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              {team?.logoUrl ? (
                <img
                  src={team.logoUrl}
                  alt={team.name}
                  className="h-6 w-6 shrink-0 rounded object-cover"
                  loading="lazy"
                />
              ) : (
                <div className="flex h-7 w-9 shrink-0 items-center justify-center rounded-lg bg-navy-800 text-[10px] font-black text-white">
                  {team?.shortName || 'TBA'}
                </div>
              )}
              <span className="truncate text-sm font-bold text-white">{team?.name || 'TBD'}</span>
            </div>
            {scores[idx] && (
              <span className="shrink-0 font-mono text-sm font-extrabold text-live-glow">
                {scores[idx].runs}/{scores[idx].wickets}
                <span className="ml-1 text-[11px] font-medium text-slate-400">
                  ({scores[idx].overs} ov)
                </span>
              </span>
            )}
          </div>
        ))}
      </div>

      {match.result?.description && (
        <div className="rounded-lg bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300">
          {match.result.description}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <span className="inline-flex min-w-0 items-center gap-1 truncate">
          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{[match.venue, match.city].filter(Boolean).join(', ')}</span>
        </span>
        <span className="shrink-0 font-medium text-slate-300">
          {formatIst(match.startTimeUtc, match.startTimeConfirmed)}
        </span>
      </div>

      {isLive && (
        <div className="pt-1">
          <Link to={`/cricket/ipl?section=matches`} className="btn-primary w-full !py-2 !text-xs">
            View Match Centre
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      )}
    </article>
  );
}

export default function HomePage() {
  const [matchTab, setMatchTab] = useState('live');
  const [iplData, setIplData] = useState(null);
  const [pointsData, setPointsData] = useState(null);
  const [upcomingOfficial, setUpcomingOfficial] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [iplRes, ptsRes, upRes] = await Promise.all([
        cricketAPI.category('ipl', { section: 'all', season: '2027' }),
        cricketAPI.iplPointsTable('2027'),
        fixtureAPI.list({ view: 'upcoming', limit: 6 }).catch(() => ({ fixtures: [] })),
      ]);
      setIplData(iplRes);
      setPointsData(ptsRes);
      setUpcomingOfficial(Array.isArray(upRes?.fixtures) ? upRes.fixtures : []);
    } catch (err) {
      setError(err.friendlyMessage || 'Failed to load IPL 2027 dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const counts = iplData?.counts || { liveMatches: 0, upcomingMatches: 0, completedMatches: 0, teams: 0 };
  const allMatches = Array.isArray(iplData?.matches) ? iplData.matches : [];
  const filteredMatches = allMatches.filter((m) => {
    if (matchTab === 'live') return ['LIVE', 'INNINGS_BREAK', 'DELAYED', 'INTERRUPTED'].includes(m.status);
    if (matchTab === 'upcoming') return ['UPCOMING', 'POSTPONED', 'DELAYED'].includes(m.status);
    return ['COMPLETED', 'ABANDONED', 'CANCELLED'].includes(m.status);
  });

  const seasonStatus =
    counts.liveMatches > 0
      ? 'Live Now'
      : counts.completedMatches > 0 || counts.upcomingMatches > 0
        ? 'Season Active'
        : 'Schedule Pending Announcement';

  const iplTeams = Array.isArray(iplData?.teams) ? iplData.teams : [];
  const isRegistry =
    iplData?.dataSources?.teams === 'verified-catalog' ||
    iplData?.dataSources?.matches === 'verified-catalog';

  const hubs = [
    {
      title: 'IPL 2027 Hub',
      desc: 'All 10 franchises, post-auction squads & fixtures.',
      to: '/cricket/ipl',
      icon: Trophy,
      accent: 'text-amber-300 border-amber-400/30 bg-amber-500/10',
    },
    {
      title: 'International T20',
      desc: "Men's & Women's T20I Full & Associate nations.",
      to: '/cricket/t20',
      icon: Globe,
      accent: 'text-sky-300 border-sky-400/30 bg-sky-500/10',
    },
    {
      title: 'Test Cricket',
      desc: 'All 12 Test nations, BGT, Ashes & WTC Final.',
      to: '/cricket/test',
      icon: Shield,
      accent: 'text-emerald-300 border-emerald-400/30 bg-emerald-500/10',
    },
    {
      title: '2027 Schedule',
      desc: 'Verified official cricket calendar in IST.',
      to: '/fixtures',
      icon: CalendarDays,
      accent: 'text-live-glow border-live-bright/30 bg-live-bright/10',
    },
  ];

  return (
    <div className="space-y-8">
      {/* IPL 2027 Dashboard Hero */}
      <section aria-label="IPL 2027 Dashboard" className="scoreboard-surface card relative overflow-hidden p-5 sm:p-8">
        <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-live-bright/10 blur-3xl" />
        <div className="relative z-10 flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-live-bright/40 bg-live-bright/15 px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-live-glow">
                <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                {seasonStatus}
              </span>
              {isRegistry && (
                <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                  Verified Registry • DB Sync Pending
                </span>
              )}
            </div>
            <h1 className="mt-3 text-3xl font-black tracking-tight text-white sm:text-4xl">
              IPL 2027
            </h1>
            <p className="mt-1 max-w-xl text-xs leading-relaxed text-slate-300 sm:text-sm">
              Official post-auction franchises, verified fixtures, live scores, and real standings.
              Only genuine IPL matches appear here — zero simulated games.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2.5 sm:gap-3 lg:min-w-[320px]">
            <div className="rounded-2xl border border-navy-700 bg-navy-950/70 p-3 text-center">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Live</div>
              <div className="mt-1 text-2xl font-black text-live-glow sm:text-3xl">
                {loading ? '—' : counts.liveMatches}
              </div>
            </div>
            <div className="rounded-2xl border border-navy-700 bg-navy-950/70 p-3 text-center">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Upcoming</div>
              <div className="mt-1 text-2xl font-black text-sky-300 sm:text-3xl">
                {loading ? '—' : counts.upcomingMatches}
              </div>
            </div>
            <div className="rounded-2xl border border-navy-700 bg-navy-950/70 p-3 text-center">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Completed</div>
              <div className="mt-1 text-2xl font-black text-white sm:text-3xl">
                {loading ? '—' : counts.completedMatches}
              </div>
            </div>
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button type="button" onClick={loadDashboard} className="btn-secondary !min-h-[40px] !px-3 !text-xs">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* IPL Matches: LIVE | UPCOMING | RESULTS */}
      <section aria-label="IPL 2027 Matches">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="IPL match status tabs">
            {MATCH_TABS.map(({ id, label, icon: Icon }) => {
              const count =
                id === 'live'
                  ? counts.liveMatches
                  : id === 'upcoming'
                    ? counts.upcomingMatches
                    : counts.completedMatches;
              return (
                <button
                  key={id}
                  role="tab"
                  type="button"
                  aria-selected={matchTab === id}
                  onClick={() => setMatchTab(id)}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-all ${
                    matchTab === id
                      ? 'bg-live-bright text-navy-950'
                      : 'border border-navy-700 bg-navy-900 text-slate-200 hover:border-navy-500'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {label}
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                      matchTab === id ? 'bg-navy-950/20 text-navy-950' : 'bg-navy-800 text-slate-300'
                    }`}
                  >
                    {loading ? '—' : count}
                  </span>
                </button>
              );
            })}
          </div>
          <Link to="/cricket/ipl" className="inline-flex items-center gap-1 text-xs font-semibold text-live-glow hover:underline">
            Open IPL Hub
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {loading ? (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            <MatchCardSkeleton />
            <MatchCardSkeleton />
            <MatchCardSkeleton />
          </div>
        ) : error ? null : filteredMatches.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredMatches.map((m) => (
              <IplMatchCard key={m.fixtureId} match={m} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={matchTab === 'live' ? Activity : matchTab === 'upcoming' ? CalendarDays : CheckCircle2}
            title={
              matchTab === 'live'
                ? 'No IPL matches are currently live.'
                : matchTab === 'upcoming'
                  ? 'IPL 2027 schedule not yet announced.'
                  : 'No completed IPL 2027 matches yet.'
            }
            description={
              matchTab === 'live'
                ? 'Only genuinely live IPL matches appear here. Check back once the official IPL 2027 season begins.'
                : matchTab === 'upcoming'
                  ? 'Verified IPL 2027 fixtures will appear here as soon as BCCI announces the official schedule.'
                  : 'Completed match scores and results will populate automatically once the season starts.'
            }
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Link to="/cricket/ipl?section=teams" className="btn-primary !text-xs">
                  View All 10 Franchises
                </Link>
                <a
                  href="https://www.iplt20.com"
                  target="_blank"
                  rel="noreferrer"
                  className="btn-secondary !text-xs"
                >
                  Official IPL Site
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
            }
          />
        )}
      </section>

      {/* IPL 2027 Points Table */}
      <section aria-label="IPL 2027 Points Table" className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-black text-white">
              <Trophy className="h-5 w-5 text-live-glow" aria-hidden="true" />
              IPL 2027 Points Table
            </h2>
            <p className="text-[11px] text-slate-400">
              Official IPL points system (Win: 2, NR/Tie: 1, Loss: 0) &amp; Net Run Rate (NRR).
            </p>
          </div>
          <Link to="/cricket/ipl" className="inline-flex items-center gap-1 text-xs font-semibold text-live-glow hover:underline">
            View Full Points Table
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {loading ? (
          <div className="space-y-2 p-5">
            <div className="h-8 animate-pulse rounded bg-navy-800" />
            <div className="h-8 animate-pulse rounded bg-navy-800" />
            <div className="h-8 animate-pulse rounded bg-navy-800" />
          </div>
        ) : pointsData?.hasMatches && pointsData.standings?.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead className="bg-navy-950/90 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-3 text-center">Pos</th>
                  <th className="px-4 py-3">Team</th>
                  <th className="px-3 py-3 text-center">P</th>
                  <th className="px-3 py-3 text-center">W</th>
                  <th className="px-3 py-3 text-center">L</th>
                  <th className="px-3 py-3 text-center">NR</th>
                  <th className="px-3 py-3 text-center">Pts</th>
                  <th className="px-4 py-3 text-right">NRR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {pointsData.standings.map((row) => (
                  <tr
                    key={row.teamId}
                    className={`transition-colors hover:bg-navy-800/50 ${
                      row.position <= 4 ? 'bg-live-bright/5' : ''
                    }`}
                  >
                    <td className="px-4 py-3 text-center font-black text-slate-200">{row.position}</td>
                    <td className="px-4 py-3">
                      <Link to={`/teams/${row.teamId}`} className="flex items-center gap-2.5 hover:underline">
                        {row.logoUrl ? (
                          <img src={row.logoUrl} alt={row.name} className="h-6 w-6 rounded object-cover" loading="lazy" />
                        ) : (
                          <span
                            className="flex h-7 w-9 shrink-0 items-center justify-center rounded-lg border border-white/15 text-[10px] font-black text-white"
                            style={{ backgroundColor: row.primaryColor || '#1f3661' }}
                          >
                            {row.shortName}
                          </span>
                        )}
                        <span className="font-bold text-white">{row.name}</span>
                      </Link>
                    </td>
                    <td className="px-3 py-3 text-center text-slate-200">{row.played}</td>
                    <td className="px-3 py-3 text-center font-semibold text-emerald-300">{row.won}</td>
                    <td className="px-3 py-3 text-center text-rose-300">{row.lost}</td>
                    <td className="px-3 py-3 text-center text-slate-300">{row.noResult}</td>
                    <td className="px-3 py-3 text-center text-sm font-black text-live-glow">{row.points}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-slate-200">
                      {row.nrrDisplay}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-8 text-center">
            <p className="text-sm font-bold text-white">
              {pointsData?.message || 'IPL 2027 points table will appear when official matches begin.'}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              No simulated or fabricated rankings are displayed. Standings calculate automatically from verified IPL match results.
            </p>
          </div>
        )}
      </section>

      {/* Unified Cricket Hub Links */}
      <section aria-label="Cricket Hub categories">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">Cricket Hub</h2>
          <Link to="/cricket/ipl" className="text-xs font-semibold text-live-glow hover:underline">
            Explore All
          </Link>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {hubs.map(({ title, desc, to, icon: Icon, accent }) => (
            <Link key={title} to={to} className="card-hover flex items-start gap-3.5 p-4">
              <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${accent}`}>
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white">{title}</h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-300">{desc}</p>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* IPL 2027 Franchises Strip */}
      {iplTeams.length > 0 && (
        <section aria-label="IPL 2027 Franchises">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-lg font-bold text-white">
              <Users className="h-5 w-5 text-live-glow" aria-hidden="true" />
              IPL 2027 Franchises ({iplTeams.length})
            </h2>
            <Link to="/cricket/ipl?section=teams" className="text-xs font-semibold text-live-glow hover:underline">
              View All Squads
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {iplTeams.map((t) => (
              <Link
                key={t.teamId}
                to={`/teams/${t.teamId}`}
                className="card-hover flex items-center gap-2.5 p-3"
              >
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/15 text-[10px] font-black text-white"
                  style={{ backgroundColor: t.primaryColor || '#131e33' }}
                >
                  {t.shortName}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-xs font-bold text-white">{t.shortName}</div>
                  <div className="truncate text-[10px] text-slate-400">
                    {t.squadCount > 0 ? `${t.squadCount} players` : 'Squad pending'}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Official Upcoming 2027 Schedule (only when real fixtures exist in DB) */}
      {upcomingOfficial.length > 0 && (
        <section aria-label="Upcoming official fixtures">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-lg font-bold text-white">
              <Clock className="h-5 w-5 text-sky-400" aria-hidden="true" />
              Upcoming Official Fixtures
            </h2>
            <Link to="/fixtures" className="inline-flex items-center gap-1 text-xs font-semibold text-live-glow hover:underline">
              Full Calendar
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {upcomingOfficial.map((fix) => (
              <FixtureCard key={fix.fixtureId} fixture={fix} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
