import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Globe,
  RefreshCw,
  Shield,
  Trophy,
  Users,
} from 'lucide-react';
import { cricketAPI, iplSimAPI, WS_BASE } from '../api/client';
import EmptyState from '../components/EmptyState';
import { MatchCardSkeleton } from '../components/SkeletonLoader';

const SIM_BADGE = 'SIMULATED – NOT OFFICIAL IPL RESULT';

function TeamBadge({ team }) {
  if (team?.logoUrl) {
    return (
      <img
        src={team.logoUrl}
        alt={team.name}
        className="h-6 w-6 shrink-0 rounded object-cover"
        loading="lazy"
      />
    );
  }
  return (
    <div
      className="flex h-7 w-9 shrink-0 items-center justify-center rounded-lg border border-white/15 text-[10px] font-black text-white"
      style={{ backgroundColor: team?.primaryColor || '#1f3661' }}
    >
      {team?.shortName || 'TBA'}
    </div>
  );
}

function CompletedResultCard({ match }) {
  const scores = Array.isArray(match.currentScore?.scores) ? match.currentScore.scores : [];
  const matchId = match.matchId || match.fixtureId;
  return (
    <article className="card flex flex-col justify-between gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="truncate text-[11px] font-bold uppercase tracking-wider text-emerald-300">
          {match.matchNumber ? `Match ${match.matchNumber}` : 'IPL 2027'}
        </span>
        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-black uppercase text-amber-300">
          {SIM_BADGE}
        </span>
      </div>
      <div className="space-y-2 rounded-xl border border-navy-700/70 bg-navy-950/60 p-3">
        {[match.teamA, match.teamB].map((team, idx) => (
          <div key={team?.teamId || idx} className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <TeamBadge team={team} />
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
      <Link
        to={`/match/${encodeURIComponent(matchId)}/scorecard`}
        className="btn-secondary w-full !py-2 !text-xs"
      >
        View Scorecard
      </Link>
    </article>
  );
}

export default function HomePage() {
  const [overview, setOverview] = useState(null);
  const [completedMatches, setCompletedMatches] = useState([]);
  const [iplTeams, setIplTeams] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async () => {
    try {
      const [ovRes, doneRes, iplRes] = await Promise.all([
        iplSimAPI.overview(),
        iplSimAPI.fixtures({ stage: 'all', status: 'COMPLETED' }),
        cricketAPI.category('ipl', { section: 'teams', season: '2027' }).catch(() => ({ teams: [] })),
      ]);
      setOverview(ovRes);
      const completed = Array.isArray(doneRes?.fixtures) ? doneRes.fixtures : [];
      setCompletedMatches(completed.slice(-6).reverse());
      setIplTeams(Array.isArray(iplRes?.teams) ? iplRes.teams : []);
      setError('');
    } catch (err) {
      setError(err.friendlyMessage || 'Failed to load IPL live dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  // Real-time updates via existing plain WebSocket
  useEffect(() => {
    const wsUrl = WS_BASE.replace(/^http/, 'ws').replace(/\/$/, '') + '/ws?matchId=ipl-2027-sim';
    let socket;
    let closed = false;
    try {
      socket = new WebSocket(wsUrl);
      socket.onmessage = () => {
        if (!closed) loadDashboard();
      };
    } catch {
      // Optional
    }
    return () => {
      closed = true;
      try {
        socket?.close();
      } catch {
        // Ignore
      }
    };
  }, [loadDashboard]);

  const liveDetail = overview?.liveMatchDetail || null;
  const completedCount = overview?.progress?.completedLeague || 0;
  const liveCount = liveDetail ? 1 : 0;
  const standings = Array.isArray(overview?.pointsTable?.standings)
    ? overview.pointsTable.standings
    : [];

  const hubs = [
    {
      title: 'IPL 2027 Live',
      desc: 'Continuous live match centre, results & points table.',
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
      title: 'Teams & Squads',
      desc: 'Explore verified IPL franchise & international squads.',
      to: '/teams',
      icon: Users,
      accent: 'text-live-glow border-live-bright/30 bg-live-bright/10',
    },
  ];

  return (
    <div className="space-y-8">
      {/* IPL 2027 Live Hero */}
      <section aria-label="IPL 2027 Live Dashboard" className="scoreboard-surface card relative overflow-hidden p-5 sm:p-8">
        <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-live-bright/10 blur-3xl" />
        <div className="relative z-10 flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-live-bright/40 bg-live-bright/15 px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-live-glow">
                <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                {liveCount > 0 ? 'Live Now' : 'Continuous Live Mode'}
              </span>
              <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                {SIM_BADGE}
              </span>
            </div>
            <h1 className="mt-3 text-3xl font-black tracking-tight text-white sm:text-4xl">
              IPL 2027 Live
            </h1>
            <p className="mt-1 max-w-xl text-xs leading-relaxed text-slate-300 sm:text-sm">
              One continuous sequential IPL live match at a time with real franchise squads, ball-by-ball
              scoring, completed results, and automatic points table updates.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:min-w-[240px]">
            <div className="rounded-2xl border border-navy-700 bg-navy-950/70 p-3 text-center">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Live</div>
              <div className="mt-1 text-2xl font-black text-live-glow sm:text-3xl">
                {loading ? '—' : liveCount}
              </div>
            </div>
            <div className="rounded-2xl border border-navy-700 bg-navy-950/70 p-3 text-center">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Completed</div>
              <div className="mt-1 text-2xl font-black text-white sm:text-3xl">
                {loading ? '—' : completedCount}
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

      {/* Currently LIVE IPL Match */}
      <section aria-label="Live IPL Match">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-black text-white">
            <Activity className="h-5 w-5 text-live-glow" aria-hidden="true" />
            Live IPL Match
          </h2>
          <Link to="/cricket/ipl" className="inline-flex items-center gap-1 text-xs font-semibold text-live-glow hover:underline">
            Open Live Hub
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {loading ? (
          <MatchCardSkeleton />
        ) : liveDetail ? (
          <article className="card border-live-bright/40 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-live-bright/20 px-2.5 py-0.5 text-[10px] font-black uppercase text-live-glow">
                  <span className="h-1.5 w-1.5 rounded-full bg-live-bright animate-pulse-live" />
                  LIVE
                </span>
                <span className="text-sm font-black text-white">{liveDetail.title}</span>
              </div>
              <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[9px] font-black uppercase text-amber-300">
                {SIM_BADGE}
              </span>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {[liveDetail.teamA, liveDetail.teamB].map((team, idx) => {
                const innScore = (liveDetail.scores || []).find(
                  (s) => s.battingTeam === team?.name || s.battingTeam === team?.shortName
                );
                return (
                  <div key={team?.teamId || idx} className="flex items-center justify-between gap-3 rounded-xl border border-navy-700/70 bg-navy-950/60 p-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <TeamBadge team={team} />
                      <span className="truncate text-sm font-bold text-white">{team?.name}</span>
                    </div>
                    {innScore ? (
                      <span className="shrink-0 font-mono text-lg font-black text-live-glow">
                        {innScore.runs}/{innScore.wickets}{' '}
                        <span className="text-xs font-medium text-slate-400">({innScore.oversDisplay})</span>
                      </span>
                    ) : (
                      <span className="text-xs text-slate-500">—</span>
                    )}
                  </div>
                );
              })}
            </div>

            {liveDetail.lastCommentary && (
              <p className="mt-3 rounded-lg bg-navy-950/70 px-3 py-2 text-xs text-slate-200">
                {liveDetail.lastCommentary}
              </p>
            )}

            <div className="mt-4 flex flex-wrap gap-2">
              <Link to={`/match/${encodeURIComponent(liveDetail.matchId)}`} className="btn-primary !text-xs">
                <Activity className="h-4 w-4" aria-hidden="true" />
                Open Match Centre
              </Link>
              <Link to={`/match/${encodeURIComponent(liveDetail.matchId)}/scorecard`} className="btn-secondary !text-xs">
                View Scorecard
              </Link>
            </div>
          </article>
        ) : (
          <EmptyState
            icon={Activity}
            title="No IPL match is currently live."
            description="Only active IPL match records appear here. Start the backend runner on a safe local database to begin continuous sequential live matches."
            action={
              <Link to="/cricket/ipl" className="btn-primary !text-xs">
                Open IPL Live Hub
              </Link>
            }
          />
        )}
      </section>

      {/* Completed Matches */}
      {completedMatches.length > 0 && (
        <section aria-label="Completed IPL Matches">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-lg font-bold text-white">
              <CheckCircle2 className="h-5 w-5 text-emerald-300" aria-hidden="true" />
              Recent Completed Results
            </h2>
            <Link to="/cricket/ipl" className="text-xs font-semibold text-live-glow hover:underline">
              View All Results
            </Link>
          </div>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {completedMatches.map((m) => (
              <CompletedResultCard key={m.matchId} match={m} />
            ))}
          </div>
        </section>
      )}

      {/* IPL 2027 Points Table */}
      <section aria-label="IPL 2027 Points Table" className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-black text-white">
              <Trophy className="h-5 w-5 text-live-glow" aria-hidden="true" />
              IPL Points Table
            </h2>
            <p className="text-[11px] text-slate-400">
              {SIM_BADGE} • Win: 2, NR: 1, Loss: 0 • Top 4 qualify.
            </p>
          </div>
          <Link to="/cricket/ipl" className="inline-flex items-center gap-1 text-xs font-semibold text-live-glow hover:underline">
            View Full Table
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {standings.length > 0 ? (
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
                {standings.map((row) => (
                  <tr
                    key={row.teamId}
                    className={`transition-colors hover:bg-navy-800/50 ${
                      row.position <= 4 ? 'bg-live-bright/5' : ''
                    }`}
                  >
                    <td className="px-4 py-3 text-center font-black text-slate-200">{row.position}</td>
                    <td className="px-4 py-3">
                      <Link to={`/teams/${row.teamId}`} className="flex items-center gap-2.5 hover:underline">
                        <TeamBadge team={row} />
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
              Standings update automatically after each completed IPL match.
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
    </div>
  );
}
