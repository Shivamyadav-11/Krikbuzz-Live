import { memo, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Globe,
  Globe2,
  MapPin,
  RefreshCw,
  Shield,
  Trophy,
  Users,
} from 'lucide-react';
import { cricketAPI, cwcAPI, iplSimAPI, testSimAPI, WS_BASE } from '../api/client';
import EmptyState from '../components/EmptyState';
import { MatchCardSkeleton } from '../components/SkeletonLoader';
import KrikbuzzLogo from '../components/KrikbuzzLogo';

const IPL_SIM_BADGE = 'SIMULATED – NOT OFFICIAL IPL RESULT';
const CWC_SIM_BADGE = "SIMULATED – MEN'S T20 WORLD CUP (NOT OFFICIAL ICC RESULT)";

function TeamBadge({ team, isFlag = false }) {
  if (team?.logoUrl && !team.isPlaceholder) {
    return (
      <img
        src={team.logoUrl}
        alt={team.name || team.shortName || 'Team'}
        className={`${
          isFlag ? 'h-5 w-7 border border-navy-600' : 'h-6 w-6'
        } shrink-0 rounded object-cover`}
        loading="lazy"
      />
    );
  }
  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-lg border border-white/15 text-[10px] font-black text-white ${
        isFlag ? 'h-5 w-8' : 'h-7 w-9'
      }`}
      style={{ backgroundColor: team?.primaryColor || '#1f3661' }}
    >
      {team?.shortName || 'TBA'}
    </div>
  );
}

function formatCwcStage(match) {
  if (!match) return 'World Cup';
  const stage = match.stage || '';
  const group = match.group || '';
  if (stage === 'Group Stage' && group) return group;
  if (stage === 'Semi-Final 1' || stage === 'Semi-Final 2' || stage === 'Final') {
    return `Knockout • ${stage}`;
  }
  if (group && group !== stage) return `${stage} • ${group}`;
  return stage || group || 'World Cup';
}

const LiveScoreBlock = memo(function LiveScoreBlock({ detail, isFlag = false, stageLabel = null }) {
  const matchPath = `/match/${encodeURIComponent(detail.matchId)}`;
  return (
    <div className="space-y-3 rounded-xl border border-live-bright/40 bg-live-bright/5 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-live-bright/20 px-2.5 py-0.5 text-[10px] font-black uppercase text-live-glow">
            <span className="h-1.5 w-1.5 rounded-full bg-live-bright animate-pulse-live" />
            LIVE
          </span>
          {stageLabel && (
            <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-300">
              {stageLabel}
            </span>
          )}
          {detail.matchNumber && (
            <span className="text-[10px] font-bold uppercase text-slate-400">
              Match {detail.matchNumber}
            </span>
          )}
        </div>
        {detail.venue && (
          <span className="inline-flex min-w-0 items-center gap-1 text-[10px] text-slate-400">
            <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{detail.venue}</span>
          </span>
        )}
      </div>

      <Link
        to={matchPath}
        className="block space-y-2 rounded-xl border border-navy-700/70 bg-navy-950/75 p-3 transition-colors hover:border-live-bright/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-live-glow"
        aria-label={`Open live match centre for ${detail.title}`}
      >
        {[detail.teamA, detail.teamB].map((team, idx) => {
          const innScore = (detail.scores || []).find(
            (s) => s.battingTeam === team?.name || s.battingTeam === team?.shortName
          );
          return (
            <div key={team?.teamId || idx} className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <TeamBadge team={team} isFlag={isFlag} />
                <span className="truncate text-sm font-bold text-white">{team?.name || 'TBD'}</span>
              </div>
              {innScore ? (
                <span className="shrink-0 font-mono text-base font-black text-live-glow tabular-nums sm:text-lg">
                  {innScore.runs}/{innScore.wickets}{' '}
                  <span className="text-xs font-medium text-slate-300">({innScore.oversDisplay})</span>
                </span>
              ) : (
                <span className="shrink-0 text-xs text-slate-500">Yet to bat</span>
              )}
            </div>
          );
        })}
      </Link>

      <div className="flex flex-wrap gap-2">
        <Link to={matchPath} className="btn-primary !min-h-[40px] !text-xs">
          <Activity className="h-3.5 w-3.5" aria-hidden="true" />
          Open Match Centre
        </Link>
        <Link to={`${matchPath}/scorecard`} className="btn-secondary !min-h-[40px] !text-xs">
          Scorecard
        </Link>
      </div>
    </div>
  );
});

const TEST_LIVE_STATUSES = new Set(['LIVE', 'INNINGS_BREAK', 'STUMPS', 'DELAYED', 'INTERRUPTED']);

function isMensTestMatch(m) {
  if (!m) return false;
  if (String(m.format || '').toUpperCase() !== 'TEST') return false;
  if (String(m.gender || 'MEN').toUpperCase() !== 'MEN') return false;
  if (/\bwomen'?s?\b/i.test(String(m.competitionName || ''))) return false;
  return true;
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
    const key = inn.inning || inn.battingTeam || (idx % 2 === 0 ? teamAName : teamBName);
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

const LiveTestMatchBlock = memo(function LiveTestMatchBlock({ match }) {
  const scores = Array.isArray(match.currentScore?.scores) ? match.currentScore.scores : [];
  const testCtx = match.testContext || null;
  const situation = computeTestSituation(scores, testCtx, match.teamA?.name, match.teamB?.name);
  const statusLabel = String(match.status || 'LIVE').replace(/_/g, ' ');
  const targetUrl = match.matchId
    ? `/match/${encodeURIComponent(match.matchId)}`
    : '/cricket/test';
  const scorecardUrl = match.matchId
    ? `/match/${encodeURIComponent(match.matchId)}/scorecard`
    : '/cricket/test';

  return (
    <div className="space-y-3 rounded-xl border border-emerald-400/35 bg-emerald-500/5 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-live-bright/20 px-2.5 py-0.5 text-[10px] font-black uppercase text-live-glow">
            <span className="h-1.5 w-1.5 rounded-full bg-live-bright animate-pulse-live" />
            {statusLabel}
          </span>
          {testCtx?.day && (
            <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-300">
              Day {testCtx.day}
            </span>
          )}
          {testCtx?.session && (
            <span className="rounded bg-navy-800 px-1.5 py-0.5 text-[9px] font-bold text-slate-200">
              {testCtx.session}
            </span>
          )}
          {testCtx?.followOn && (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-300">
              Follow-on
            </span>
          )}
        </div>
        {match.venue && (
          <span className="inline-flex min-w-0 items-center gap-1 text-[10px] text-slate-400">
            <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{match.venue}</span>
          </span>
        )}
      </div>

      <Link
        to={targetUrl}
        className="block space-y-2 rounded-xl border border-navy-700/70 bg-navy-950/75 p-3 transition-colors hover:border-emerald-400/40"
        aria-label={`Open live Test match for ${match.teamA?.name || 'Team A'} vs ${match.teamB?.name || 'Team B'}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1 text-xs font-bold text-slate-200">
          <div className="flex min-w-0 items-center gap-1.5">
            <TeamBadge team={match.teamA} isFlag />
            <span className="truncate text-white">{match.teamA?.name || 'TBD'}</span>
          </div>
          <span className="text-[10px] uppercase text-slate-500">vs</span>
          <div className="flex min-w-0 items-center gap-1.5">
            <TeamBadge team={match.teamB} isFlag />
            <span className="truncate text-white">{match.teamB?.name || 'TBD'}</span>
          </div>
        </div>

        {/* All 4 innings support */}
        {scores.length > 0 ? (
          <div className="space-y-1 border-t border-navy-800/80 pt-2">
            {scores.slice(0, 4).map((inn, idx) => (
              <div key={`${inn.inning || inn.battingTeam || idx}-${idx}`} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="truncate text-slate-300">
                  {idx + 1}{idx === 0 ? 'st' : idx === 1 ? 'nd' : idx === 2 ? 'rd' : 'th'} inn • {inn.battingTeam || inn.inning || 'Team'}
                </span>
                <span className="shrink-0 font-mono font-bold text-live-glow tabular-nums">
                  {inn.runs}/{inn.wickets}
                  <span className="ml-1 text-[10px] font-medium text-slate-400">
                    ({inn.overs ?? inn.oversDisplay ?? '0.0'} ov)
                  </span>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="border-t border-navy-800/80 pt-2 text-[11px] text-slate-400">
            Innings scorecard updating…
          </div>
        )}
      </Link>

      {situation && (
        <p className="rounded-lg bg-navy-950/70 px-3 py-1.5 text-xs font-semibold text-emerald-300">
          {situation}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Link to={targetUrl} className="btn-primary !min-h-[38px] !text-xs">
          <Activity className="h-3.5 w-3.5" aria-hidden="true" />
          Open Test Match
        </Link>
        <Link to={scorecardUrl} className="btn-secondary !min-h-[38px] !text-xs">
          Scorecard
        </Link>
      </div>
    </div>
  );
});

export default function HomePage() {
  // Independent IPL state
  const [overview, setOverview] = useState(null);
  const [iplTeams, setIplTeams] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Independent Men's T20 World Cup state
  const [cwcOverview, setCwcOverview] = useState(null);
  const [cwcLoading, setCwcLoading] = useState(true);
  const [cwcError, setCwcError] = useState('');

  // Independent Men's Test Cricket state (strictly Men's International Test ONLY)
  const [testLiveMatches, setTestLiveMatches] = useState([]);
  const [testCounts, setTestCounts] = useState(null);
  const [testLoading, setTestLoading] = useState(true);
  const [testError, setTestError] = useState('');

  const loadIplOverviewOnly = useCallback(async () => {
    try {
      const ovRes = await iplSimAPI.overview();
      setOverview(ovRes);
      setError('');
    } catch {
      // Keep current smooth view on transient error
    }
  }, []);

  const loadDashboard = useCallback(async () => {
    try {
      const [ovRes, iplRes] = await Promise.all([
        iplSimAPI.overview(),
        cricketAPI.category('ipl', { section: 'teams', season: '2027' }).catch(() => ({ teams: [] })),
      ]);
      setOverview(ovRes);
      setIplTeams(Array.isArray(iplRes?.teams) ? iplRes.teams : []);
      setError('');
    } catch (err) {
      setError(err.friendlyMessage || 'Failed to load IPL live dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCwcOverviewOnly = useCallback(async () => {
    try {
      const ovRes = await cwcAPI.overview();
      setCwcOverview(ovRes);
      setCwcError('');
    } catch {
      // Keep current smooth view on transient error
    }
  }, []);

  const loadCwcDashboard = useCallback(async () => {
    try {
      const ovRes = await cwcAPI.overview();
      setCwcOverview(ovRes);
      setCwcError('');
    } catch (err) {
      setCwcError(err.friendlyMessage || 'Failed to load World Cup live data.');
    } finally {
      setCwcLoading(false);
    }
  }, []);

  const loadTestDashboard = useCallback(async () => {
    try {
      const ov = await testSimAPI.overview();
      const liveDetail = ov?.liveMatchDetail || null;
      setTestLiveMatches(liveDetail && isMensTestMatch(liveDetail) ? [liveDetail] : []);
      setTestCounts({
        matches: ov?.progress?.totalMatches ?? 0,
        teams: 9,
      });
      setTestError('');
    } catch (err) {
      setTestError(err.friendlyMessage || "Failed to load Men's Test live data.");
    } finally {
      setTestLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
    loadCwcDashboard();
    loadTestDashboard();
  }, [loadDashboard, loadCwcDashboard, loadTestDashboard]);

  // Independent WebSocket updates for IPL (plain ws library, debounced, auto-reconnect)
  useEffect(() => {
    const wsUrl = WS_BASE.replace(/^http/, 'ws').replace(/\/$/, '') + '/ws?matchId=ipl-2027-sim';
    let socket = null;
    let closed = false;
    let reconnectTimer = null;
    let overviewTimer = null;
    let fullTimer = null;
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
          if (
            msg?.type === 'match_started' ||
            msg?.type === 'match_completed' ||
            msg?.type === 'points_table_updated' ||
            msg?.type === 'tournament_status'
          ) {
            if (!fullTimer) {
              fullTimer = setTimeout(() => {
                fullTimer = null;
                if (!closed) loadDashboard();
              }, 250);
            }
          } else if (!overviewTimer) {
            overviewTimer = setTimeout(() => {
              overviewTimer = null;
              if (!closed) loadIplOverviewOnly();
            }, 400);
          }
        };
        socket.onclose = () => {
          if (closed) return;
          const delay = Math.min(1000 * Math.pow(2, attempt), 10000);
          attempt += 1;
          reconnectTimer = setTimeout(connect, delay);
        };
      } catch {
        // Optional
      }
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (overviewTimer) clearTimeout(overviewTimer);
      if (fullTimer) clearTimeout(fullTimer);
      try {
        socket?.close();
      } catch {
        // Ignore
      }
    };
  }, [loadDashboard, loadIplOverviewOnly]);

  // Independent WebSocket updates for ICC Men's Cricket World Cup 2027
  useEffect(() => {
    const wsUrl = WS_BASE.replace(/^http/, 'ws').replace(/\/$/, '') + '/ws?matchId=cwc-2027-sim';
    let socket = null;
    let closed = false;
    let reconnectTimer = null;
    let overviewTimer = null;
    let fullTimer = null;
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
          if (
            msg?.type === 'match_started' ||
            msg?.type === 'match_completed' ||
            msg?.type === 'points_table_updated' ||
            msg?.type === 'tournament_status'
          ) {
            if (!fullTimer) {
              fullTimer = setTimeout(() => {
                fullTimer = null;
                if (!closed) loadCwcDashboard();
              }, 250);
            }
          } else if (!overviewTimer) {
            overviewTimer = setTimeout(() => {
              overviewTimer = null;
              if (!closed) loadCwcOverviewOnly();
            }, 400);
          }
        };
        socket.onclose = () => {
          if (closed) return;
          const delay = Math.min(1000 * Math.pow(2, attempt), 10000);
          attempt += 1;
          reconnectTimer = setTimeout(connect, delay);
        };
      } catch {
        // Optional
      }
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (overviewTimer) clearTimeout(overviewTimer);
      if (fullTimer) clearTimeout(fullTimer);
      try {
        socket?.close();
      } catch {
        // Ignore
      }
    };
  }, [loadCwcDashboard, loadCwcOverviewOnly]);

  // Independent WebSocket updates for Men's Test Cricket (plain ws, test-2027-sim channel)
  useEffect(() => {
    const wsUrl = WS_BASE.replace(/^http/, 'ws').replace(/\/$/, '') + '/ws?matchId=test-2027-sim';
    let socket = null;
    let closed = false;
    let reconnectTimer = null;
    let refreshTimer = null;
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
          if (!refreshTimer) {
            refreshTimer = setTimeout(() => {
              refreshTimer = null;
              if (!closed) loadTestDashboard();
            }, 400);
          }
        };
        socket.onclose = () => {
          if (closed) return;
          const delay = Math.min(1000 * Math.pow(2, attempt), 10000);
          attempt += 1;
          reconnectTimer = setTimeout(connect, delay);
        };
      } catch {
        // Optional
      }
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (refreshTimer) clearTimeout(refreshTimer);
      try {
        socket?.close();
      } catch {
        // Ignore
      }
    };
  }, [loadTestDashboard]);

  const liveDetail = overview?.liveMatchDetail || null;
  const iplHasError = Boolean(error) && !overview;
  const iplLiveCount = iplHasError ? null : liveDetail ? 1 : 0;
  const iplTotalMatches =
    iplHasError || loading
      ? null
      : (overview?.progress?.totalLeague || 0) + (overview?.progress?.totalPlayoffs || 0);
  const iplTeamCount = iplTeams.length > 0 ? iplTeams.length : null;

  const cwcLiveDetail = cwcOverview?.liveMatchDetail || null;
  const cwcHasError = Boolean(cwcError) && !cwcOverview;
  const cwcLiveCount = cwcHasError ? null : cwcLiveDetail ? 1 : 0;
  const cwcTotalMatches =
    cwcHasError || cwcLoading ? null : cwcOverview?.progress?.totalMatches ?? null;

  const testHasError = Boolean(testError) && !testCounts;
  const testLiveCount = testHasError ? null : testLiveMatches.length;
  const testTeamsCount = testHasError ? null : testCounts?.teams ?? null;
  const testTotalMatches = testHasError ? null : testCounts?.matches ?? null;

  const totalLiveCount = (iplLiveCount || 0) + (cwcLiveCount || 0) + (testLiveCount || 0);
  const anyLoading = loading && cwcLoading && testLoading;

  const hubs = [
    {
      title: 'IPL 2027 Live',
      desc: 'Continuous live match centre, results & points table.',
      to: '/cricket/ipl',
      icon: Trophy,
      accent: 'text-amber-300 border-amber-400/30 bg-amber-500/10',
    },
    {
      title: "Men's T20 World Cup",
      desc: '20-over T20 World Cup live matches, Group A/B & standings.',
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
    <div className="space-y-8 overflow-x-clip">
      {/* Compact Hero */}
      <section aria-label="Krikbuzz Live Dashboard" className="scoreboard-surface card relative overflow-hidden p-5 sm:p-7">
        <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-live-bright/10 blur-3xl" />
        <div className="relative z-10 flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-live-bright/40 bg-live-bright/15 px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-live-glow">
                <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                {totalLiveCount > 0 ? 'Live Now' : 'Continuous Live Mode'}
              </span>
              <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                Simulated Dev Data
              </span>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <KrikbuzzLogo variant="icon" className="h-9 w-9 sm:h-10 sm:w-10" />
              <h1 className="text-3xl font-black tracking-tight text-white sm:text-4xl">
                IPL, World Cup &amp; Test Live
              </h1>
            </div>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-300 sm:text-sm">
              Track live matches from IPL 2027, Men&apos;s T20 World Cup, and Men&apos;s International
              Test Cricket side-by-side with independent real-time score updates.
            </p>
          </div>

          <div className="min-w-[120px] rounded-2xl border border-navy-700 bg-navy-950/70 px-5 py-3 text-center">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Live Now</div>
            <div className="mt-1 text-2xl font-black text-live-glow sm:text-3xl tabular-nums">
              {anyLoading ? '—' : totalLiveCount}
            </div>
          </div>
        </div>
      </section>

      {/* Three Competition Cards Side-by-Side: IPL | Men's T20 World Cup | Men's Test Cricket */}
      <section aria-label="IPL, T20 World Cup, and Test Cricket Live">
        <div className="grid grid-cols-1 items-stretch gap-5 md:grid-cols-2 lg:grid-cols-3">
          {/* LEFT SIDE – IPL */}
          <article
            aria-label="IPL 2027 Live Card"
            className="card flex h-full min-w-0 flex-col gap-4 overflow-hidden p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-navy-800 pb-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Trophy className="h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
                  <h2 className="truncate text-lg font-black text-white">IPL 2027</h2>
                </div>
                <span className="mt-1 inline-block rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-300">
                  {IPL_SIM_BADGE}
                </span>
              </div>
              <Link
                to="/cricket/ipl"
                className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-live-glow hover:underline"
              >
                Live Hub
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            {error && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
              >
                <span className="min-w-0">{error}</span>
                <button
                  type="button"
                  onClick={loadDashboard}
                  className="btn-secondary !min-h-[36px] !px-2.5 !text-[11px]"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  Retry
                </button>
              </div>
            )}

            <div className="flex flex-1 flex-col gap-3">
              {loading ? (
                <MatchCardSkeleton />
              ) : liveDetail ? (
                <LiveScoreBlock detail={liveDetail} />
              ) : (
                <EmptyState
                  icon={Activity}
                  title="No IPL match is currently live."
                  description="Check back when the next IPL match begins."
                />
              )}
            </div>

            <div className="mt-auto flex items-center justify-between border-t border-navy-800 pt-3">
              <span className="text-[11px] text-slate-400">
                {loading
                  ? 'Loading IPL summary...'
                  : iplHasError
                    ? 'IPL counts unavailable'
                    : `${iplTeamCount ?? '—'} teams • ${iplTotalMatches ?? '—'} matches`}
              </span>
              <Link to="/cricket/ipl" className="btn-secondary !min-h-[38px] !px-3 !text-xs">
                Open IPL Hub
              </Link>
            </div>
          </article>

          {/* RIGHT SIDE – MEN'S T20 WORLD CUP */}
          <article
            aria-label="Men's T20 World Cup Live Card"
            className="card flex h-full min-w-0 flex-col gap-4 overflow-hidden p-4 sm:p-5"
          >
            <div className="space-y-1.5 border-b border-navy-800 pb-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Globe2 className="h-5 w-5 shrink-0 text-sky-300" aria-hidden="true" />
                  <h2 className="truncate text-lg font-black text-white">
                    Men&apos;s T20 World Cup
                  </h2>
                </div>
                <Link
                  to="/cricket/t20"
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold text-live-glow hover:underline"
                >
                  World Cup
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
              <span className="inline-block rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-300">
                {CWC_SIM_BADGE}
              </span>
            </div>

            {cwcError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
              >
                <span className="min-w-0">{cwcError}</span>
                <button
                  type="button"
                  onClick={loadCwcDashboard}
                  className="btn-secondary !min-h-[36px] !px-2.5 !text-[11px]"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  Retry
                </button>
              </div>
            )}

            <div className="flex flex-1 flex-col gap-3">
              {cwcLoading ? (
                <MatchCardSkeleton />
              ) : cwcLiveDetail ? (
                <LiveScoreBlock
                  detail={cwcLiveDetail}
                  isFlag
                  stageLabel={formatCwcStage(cwcLiveDetail)}
                />
              ) : (
                <EmptyState
                  icon={Globe2}
                  title="No World Cup match is currently live."
                  description="Check back when the next Men's T20 World Cup match begins."
                />
              )}
            </div>

            <div className="mt-auto flex items-center justify-between border-t border-navy-800 pt-3">
              <span className="text-[11px] text-slate-400">
                {cwcLoading
                  ? 'Loading World Cup summary...'
                  : cwcHasError
                    ? 'World Cup counts unavailable'
                    : `12 teams • ${cwcTotalMatches ?? '—'} matches • 20-over T20`}
              </span>
              <Link to="/cricket/t20" className="btn-secondary !min-h-[38px] !px-3 !text-xs">
                Open World Cup
              </Link>
            </div>
          </article>

          {/* CARD 3 – MEN'S TEST CRICKET */}
          <article
            aria-label="Men's Test Cricket Live Card"
            className="card flex h-full min-w-0 flex-col gap-4 overflow-hidden p-4 sm:p-5 md:col-span-2 lg:col-span-1"
          >
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-navy-800 pb-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Shield className="h-5 w-5 shrink-0 text-emerald-300" aria-hidden="true" />
                  <h2 className="truncate text-lg font-black text-white">
                    Men&apos;s Test Cricket
                  </h2>
                </div>
                <span className="mt-1 inline-block rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-300">
                  International Test • 4 Innings
                </span>
              </div>
              <Link
                to="/cricket/test"
                className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-live-glow hover:underline"
              >
                Test Hub
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            {testError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
              >
                <span className="min-w-0">{testError}</span>
                <button
                  type="button"
                  onClick={loadTestDashboard}
                  className="btn-secondary !min-h-[36px] !px-2.5 !text-[11px]"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  Retry
                </button>
              </div>
            )}

            <div className="flex flex-1 flex-col gap-3">
              {testLoading ? (
                <MatchCardSkeleton />
              ) : testLiveMatches.length > 0 ? (
                testLiveMatches.slice(0, 2).map((m) => (
                  <LiveTestMatchBlock key={m.fixtureId || m.matchId} match={m} />
                ))
              ) : (
                <EmptyState
                  icon={Shield}
                  title="No Men's Test match is currently live."
                  description="Only live Men's International Test matches appear here."
                />
              )}
            </div>

            <div className="mt-auto flex items-center justify-between border-t border-navy-800 pt-3">
              <span className="text-[11px] text-slate-400">
                {testLoading
                  ? 'Loading Test summary...'
                  : testHasError
                    ? 'Test counts unavailable'
                    : `${testTeamsCount ?? '—'} nations • ${testTotalMatches ?? '—'} matches • Men's Test`}
              </span>
              <Link to="/cricket/test" className="btn-secondary !min-h-[38px] !px-3 !text-xs">
                Open Test Hub
              </Link>
            </div>
          </article>
        </div>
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
