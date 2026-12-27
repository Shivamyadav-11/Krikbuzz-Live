import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Globe2,
  LayoutDashboard,
  MapPin,
  RefreshCw,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import { cricketAPI, cwcAPI, WS_BASE } from '../api/client';
import LoadingSpinner from '../components/LoadingSpinner';
import EmptyState from '../components/EmptyState';

const SIM_BADGE = "SIMULATED – MEN'S T20 WORLD CUP (NOT OFFICIAL ICC RESULT)";

const TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'schedule', label: 'Schedule', icon: CalendarDays },
  { id: 'live', label: 'Live Match', icon: Activity },
  { id: 'table', label: 'Points Table', icon: Trophy },
  { id: 'teams', label: 'Teams', icon: Globe2 },
  { id: 'players', label: 'Players', icon: Users },
  { id: 'results', label: 'Results', icon: CheckCircle2 },
];

function formatDate(iso) {
  if (!iso) return 'TBA';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'TBA';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

const TeamChip = memo(function TeamChip({ team }) {
  if (team?.logoUrl && !team.isPlaceholder) {
    return (
      <img
        src={team.logoUrl}
        alt={team.name}
        className="h-5 w-7 shrink-0 rounded border border-navy-600 object-cover"
        loading="lazy"
      />
    );
  }
  return (
    <span className="flex h-6 w-9 shrink-0 items-center justify-center rounded bg-navy-800 text-[10px] font-black text-slate-200">
      {team?.shortName || 'TBD'}
    </span>
  );
});

const StandingsTable = memo(function StandingsTable({ title, rows = [], qualifyCount = 0, subtitle = '' }) {
  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 px-4 py-3">
        <div>
          <h3 className="text-sm font-black text-white">{title}</h3>
          {subtitle && <p className="text-[10px] text-slate-400">{subtitle}</p>}
        </div>
        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-300">
          {SIM_BADGE}
        </span>
      </div>
      {rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[460px] text-left text-xs">
            <thead className="bg-navy-950/90 text-[10px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-2.5 py-2 text-center">#</th>
                <th className="px-2 py-2">Team</th>
                <th className="px-1.5 py-2 text-center">P</th>
                <th className="px-1.5 py-2 text-center">W</th>
                <th className="px-1.5 py-2 text-center">L</th>
                <th className="px-1.5 py-2 text-center">T</th>
                <th className="px-1.5 py-2 text-center">NR</th>
                <th className="px-1.5 py-2 text-center">Pts</th>
                <th className="px-2.5 py-2 text-right">NRR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-800">
              {rows.map((r) => (
                <tr key={r.teamId} className={qualifyCount > 0 && r.position <= qualifyCount ? 'bg-live-bright/5' : ''}>
                  <td className="px-2.5 py-2 text-center font-black text-slate-200">{r.position}</td>
                  <td className="px-2 py-2">
                    <div className="flex items-center gap-2">
                      <TeamChip team={r} />
                      <span className="truncate font-bold text-white">{r.name}</span>
                      {r.isPlaceholder && (
                        <span className="rounded bg-amber-500/15 px-1 text-[9px] font-bold text-amber-300">TBD</span>
                      )}
                    </div>
                  </td>
                  <td className="px-1.5 py-2 text-center text-slate-200">{r.played}</td>
                  <td className="px-1.5 py-2 text-center font-semibold text-emerald-300">{r.won}</td>
                  <td className="px-1.5 py-2 text-center text-rose-300">{r.lost}</td>
                  <td className="px-1.5 py-2 text-center text-slate-300">{r.tied || 0}</td>
                  <td className="px-1.5 py-2 text-center text-slate-300">{r.noResult}</td>
                  <td className="px-1.5 py-2 text-center font-black text-live-glow">{r.points}</td>
                  <td className="px-2.5 py-2 text-right font-mono text-[11px] tabular-nums text-slate-200">
                    {r.nrrDisplay || '+0.000'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="p-5 text-center text-xs text-slate-400">
          Standings will populate once this stage begins.
        </div>
      )}
    </div>
  );
});

const CwcFixtureCard = memo(function CwcFixtureCard({ fx, liveDetail }) {
  const isLive = fx.status === 'LIVE' && liveDetail?.matchId === fx.matchId;
  const isDone = fx.status === 'COMPLETED';
  const scores = isLive ? liveDetail.scores || [] : fx.currentScore?.scores || [];
  const labelStatus =
    fx.status === 'LIVE'
      ? 'LIVE'
      : fx.status === 'COMPLETED'
        ? 'COMPLETED'
        : fx.status === 'WAITING_QUALIFICATION'
          ? 'TBD'
          : 'UPCOMING';

  return (
    <article
      className={`card space-y-2.5 p-4 ${
        isLive ? 'border-live-bright/50 bg-live-bright/5' : ''
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="font-black uppercase tracking-wider text-live-glow">
            Match {fx.matchNumber} • {fx.stage}
          </span>
          {fx.group && fx.group !== fx.stage && (
            <span className="rounded bg-navy-800 px-1.5 py-0.5 text-[10px] font-bold text-slate-300">
              {fx.group}
            </span>
          )}
          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-300">
            {fx.officialDateVerified ? 'Official Date' : 'Simulated Dev'}
          </span>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
            labelStatus === 'LIVE'
              ? 'bg-live-bright/20 text-live-glow'
              : labelStatus === 'COMPLETED'
                ? 'bg-slate-600/30 text-slate-200'
                : 'bg-sky-500/15 text-sky-300'
          }`}
        >
          {labelStatus}
        </span>
      </div>

      <div className="space-y-1.5 rounded-xl border border-navy-700/70 bg-navy-950/60 p-3">
        {[fx.teamA, fx.teamB].map((team, idx) => {
          const sc = isLive
            ? scores.find((s) => s.battingTeam === team?.name)
            : scores[idx];
          return (
            <div key={team?.teamId || idx} className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <TeamChip team={team} />
                <span className="truncate text-xs font-bold text-white sm:text-sm">{team?.name}</span>
              </div>
              {sc && (
                <span className="min-w-[5.5rem] shrink-0 text-right font-mono text-xs font-black tabular-nums text-live-glow sm:text-sm">
                  {sc.runs}/{sc.wickets}{' '}
                  <span className="text-[10px] font-normal text-slate-400">({sc.oversDisplay || sc.overs})</span>
                </span>
              )}
            </div>
          );
        })}
      </div>

      {isDone && fx.result?.description && (
        <div className="rounded-lg bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-300">
          {fx.result.description}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <span className="inline-flex min-w-0 items-center gap-1 truncate">
          <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{[fx.venue, fx.city].filter(Boolean).join(', ')}</span>
        </span>
        <span className="shrink-0 font-medium text-slate-300">
          {formatDate(fx.scheduledAt)} • {fx.localTime || 'Local'}
        </span>
      </div>

      {(labelStatus === 'LIVE' || labelStatus === 'COMPLETED') && (
        <div className="flex flex-wrap gap-2 pt-1">
          <Link to={`/match/${encodeURIComponent(fx.matchId)}`} className="btn-primary !min-h-[34px] !px-3 !py-1 !text-xs">
            <Activity className="h-3.5 w-3.5" aria-hidden="true" />
            Match Centre
          </Link>
          <Link to={`/match/${encodeURIComponent(fx.matchId)}/scorecard`} className="btn-secondary !min-h-[34px] !px-3 !py-1 !text-xs">
            <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
            Scorecard
          </Link>
        </div>
      )}
    </article>
  );
});

const LiveCwcCard = memo(function LiveCwcCard({ detail }) {
  if (!detail) {
    return (
      <EmptyState
        icon={Activity}
        title="No World Cup match is currently live."
        description="The sequential 20-over T20 scheduler starts automatically on the isolated local simulation database."
      />
    );
  }
  const latestBall = detail.recentBalls?.[0] || null;
  return (
    <article className="card space-y-4 border-live-bright/40 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-live-bright/20 px-2.5 py-0.5 text-[10px] font-black uppercase text-live-glow">
            <span className="h-1.5 w-1.5 rounded-full bg-live-bright animate-pulse-live" />
            LIVE T20
          </span>
          <span className="text-sm font-black text-white">
            Match {detail.matchNumber} • {detail.stage}
          </span>
        </div>
        <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[9px] font-black uppercase text-amber-300">
          {SIM_BADGE}
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {[detail.teamA, detail.teamB].map((team, idx) => {
          const sc = (detail.scores || []).find((s) => s.battingTeam === team?.name);
          return (
            <div key={team?.teamId || idx} className="flex items-center justify-between gap-2 rounded-xl border border-navy-700 bg-navy-950/70 p-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <TeamChip team={team} />
                <span className="truncate text-sm font-black text-white">{team?.name}</span>
              </div>
              {sc ? (
                <div className="min-w-[6.5rem] shrink-0 text-right font-mono tabular-nums">
                  <div className="text-2xl font-black leading-none text-live-glow">
                    {sc.runs}/{sc.wickets}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-300">({sc.oversDisplay} ov)</div>
                </div>
              ) : (
                <span className="text-xs text-slate-500">—</span>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl bg-navy-950/70 px-3.5 py-2 text-xs text-slate-200">
        {detail.target && <span>Target: <strong className="font-mono text-amber-300">{detail.target}</strong></span>}
        {detail.runsRequired !== null && detail.currentInnings === 2 && (
          <span className="font-semibold text-live-glow">
            Need {detail.runsRequired} in {detail.ballsRemaining} balls (RRR {detail.requiredRunRate})
          </span>
        )}
        <span className="text-slate-400">{detail.venue}</span>
      </div>

      <div className="grid gap-3 md:grid-cols-2 text-xs">
        <div className="rounded-xl border border-navy-700/70 bg-navy-950/50 p-3">
          <div className="mb-1.5 text-[10px] font-black uppercase text-slate-400">Batters</div>
          {(detail.currentBatters || []).map((b) => (
            <div key={b.name} className="flex justify-between gap-2 py-0.5">
              <span className="truncate font-semibold text-white">{b.name}{b.onStrike ? '*' : ''}</span>
              <span className="font-mono tabular-nums text-slate-200"><strong>{b.runs}</strong> ({b.balls})</span>
            </div>
          ))}
        </div>
        <div className="rounded-xl border border-navy-700/70 bg-navy-950/50 p-3">
          <div className="mb-1.5 text-[10px] font-black uppercase text-slate-400">Bowler</div>
          {detail.currentBowler ? (
            <div className="flex justify-between gap-2">
              <span className="truncate font-semibold text-white">{detail.currentBowler.name}</span>
              <span className="font-mono tabular-nums text-slate-200">
                <strong>{detail.currentBowler.wickets}/{detail.currentBowler.runs}</strong> ({detail.currentBowler.overs} ov)
              </span>
            </div>
          ) : (
            <span className="text-slate-400">Updating...</span>
          )}
        </div>
      </div>

      {latestBall && (
        <div className="rounded-xl border border-navy-700/70 bg-navy-950/70 p-3 text-xs">
          <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase text-live-glow">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Latest • {latestBall.displayOver} ov
          </div>
          <p className="text-slate-200">{latestBall.commentary}</p>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Link to={`/match/${encodeURIComponent(detail.matchId)}`} className="btn-primary !text-xs">
          <Activity className="h-4 w-4" aria-hidden="true" />
          Open Full Match Centre
        </Link>
        <Link to={`/match/${encodeURIComponent(detail.matchId)}/scorecard`} className="btn-secondary !text-xs">
          Scorecard
        </Link>
        <Link to={`/match/${encodeURIComponent(detail.matchId)}/chat`} className="btn-secondary !text-xs">
          Chat
        </Link>
        <Link to={`/match/${encodeURIComponent(detail.matchId)}/predictions`} className="btn-secondary !text-xs">
          Predictions
        </Link>
      </div>
    </article>
  );
});

export default function WorldCup2027Page() {
  const [tab, setTab] = useState('overview');
  const [scheduleFilter, setScheduleFilter] = useState('all');
  const [overview, setOverview] = useState(null);
  const [fixtures, setFixtures] = useState([]);
  const [players, setPlayers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadOverviewOnly = useCallback(async () => {
    try {
      const ov = await cwcAPI.overview();
      setOverview(ov);
    } catch {
      // Keep current smooth view
    }
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [ov, fx, plRes] = await Promise.all([
        cwcAPI.overview(),
        cwcAPI.fixtures({ stage: 'all' }),
        cricketAPI.category('t20', { section: 'players' }).catch(() => ({ players: [] })),
      ]);
      setOverview(ov);
      setFixtures(Array.isArray(fx?.fixtures) ? fx.fixtures : []);
      setPlayers(Array.isArray(plRes?.players) ? plRes.players : []);
      setError('');
    } catch (err) {
      setError(err.friendlyMessage || 'Failed to load ICC CWC 2027 data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Smooth incremental WS updates on cwc-2027-sim channel (no full-page flicker!)
  useEffect(() => {
    const wsUrl = WS_BASE.replace(/^http/, 'ws').replace(/\/$/, '') + '/ws?matchId=cwc-2027-sim';
    let socket = null;
    let closed = false;
    let reconnectTimer = null;
    let ovTimer = null;
    let fullTimer = null;
    let attempt = 0;

    const connect = () => {
      if (closed) return;
      try {
        socket = new WebSocket(wsUrl);
        socket.onopen = () => { attempt = 0; };
        socket.onmessage = (event) => {
          if (closed) return;
          let msg;
          try { msg = JSON.parse(event.data); } catch { return; }
          if (
            msg?.type === 'match_started' ||
            msg?.type === 'match_completed' ||
            msg?.type === 'standings_updated' ||
            msg?.type === 'tournament_status'
          ) {
            if (!fullTimer) {
              fullTimer = setTimeout(() => { fullTimer = null; if (!closed) loadAll(); }, 250);
            }
          } else if (!ovTimer) {
            ovTimer = setTimeout(() => { ovTimer = null; if (!closed) loadOverviewOnly(); }, 400);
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
      if (ovTimer) clearTimeout(ovTimer);
      if (fullTimer) clearTimeout(fullTimer);
      try { socket?.close(); } catch { /* ignore */ }
    };
  }, [loadAll, loadOverviewOnly]);

  const liveDetail = overview?.liveMatchDetail || null;
  const completedFixtures = useMemo(() => fixtures.filter((f) => f.status === 'COMPLETED').reverse(), [fixtures]);
  const filteredSchedule = useMemo(() => {
    if (scheduleFilter === 'live') return fixtures.filter((f) => f.status === 'LIVE');
    if (scheduleFilter === 'upcoming') return fixtures.filter((f) => f.status === 'SCHEDULED' || f.status === 'WAITING_QUALIFICATION');
    if (scheduleFilter === 'completed') return fixtures.filter((f) => f.status === 'COMPLETED');
    return fixtures;
  }, [fixtures, scheduleFilter]);

  if (loading && !overview) return <LoadingSpinner label="Loading Men's T20 World Cup..." />;

  const prog = overview?.progress || { totalMatches: 54, completedMatches: 0, liveMatches: 0, currentStage: 'Group Stage' };
  const standings = overview?.standings || { superSeries: [], groupA: [], groupB: [], super7: [] };

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="card space-y-3 p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-live-bright/40 bg-live-bright/15 px-3 py-0.5 text-[10px] font-bold uppercase text-live-glow">
                <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                20-Over T20 • {prog.currentStage}
              </span>
              <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-black uppercase text-amber-300">
                {SIM_BADGE}
              </span>
            </div>
            <h1 className="mt-2.5 text-2xl font-black text-white sm:text-4xl">
              Men&apos;s T20 World Cup
            </h1>
            <p className="mt-1 text-xs text-slate-300 sm:text-sm">
              12 Teams • {prog.totalMatches} T20 Matches • 20 overs/innings • Powerplay: 1–6 ov • Max 4 overs/bowler
            </p>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-xl border border-navy-700 bg-navy-950/70 px-3 py-2">
              <div className="text-[10px] text-slate-400">Live</div>
              <div className="text-lg font-black text-live-glow">{prog.liveMatches}</div>
            </div>
            <div className="rounded-xl border border-navy-700 bg-navy-950/70 px-3 py-2">
              <div className="text-[10px] text-slate-400">Done</div>
              <div className="text-lg font-black text-white">{prog.completedMatches}</div>
            </div>
            <div className="rounded-xl border border-navy-700 bg-navy-950/70 px-3 py-2">
              <div className="text-[10px] text-slate-400">Total</div>
              <div className="text-lg font-black text-sky-300">{prog.totalMatches}</div>
            </div>
          </div>
        </div>
        {overview?.champion && (
          <div className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-4 py-2 text-sm font-black text-emerald-300">
            Simulated Champion: {overview.champion.name}
          </div>
        )}
      </section>

      {error && (
        <div role="alert" className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <span className="flex items-center gap-2"><AlertCircle className="h-4 w-4" />{error}</span>
          <button type="button" onClick={loadAll} className="btn-secondary !px-3 !text-xs"><RefreshCw className="h-3.5 w-3.5" />Retry</button>
        </div>
      )}

      {/* Tabs */}
      <div role="tablist" aria-label="World Cup 2027 sections" className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={tab === id ? 'tab-pill-active' : 'tab-pill-idle'}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="space-y-6">
          <LiveCwcCard detail={liveDetail} />
          <div className="grid gap-6 lg:grid-cols-2">
            <StandingsTable title="Group A Standings" subtitle="Top 3 + best 4th qualify for Super 7" rows={standings.groupA} qualifyCount={3} />
            <StandingsTable title="Group B Standings" subtitle="Top 3 + best 4th qualify for Super 7" rows={standings.groupB} qualifyCount={3} />
          </div>
          {completedFixtures.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-base font-black text-white">Recent Completed Matches</h2>
              <div className="grid gap-3 md:grid-cols-2">
                {completedFixtures.slice(0, 4).map((fx) => (
                  <CwcFixtureCard key={fx.matchId} fx={fx} liveDetail={null} />
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {tab === 'schedule' && (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2">
            {['all', 'live', 'upcoming', 'completed'].map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setScheduleFilter(f)}
                className={scheduleFilter === f ? 'tab-pill-active' : 'tab-pill-idle'}
              >
                {f.toUpperCase()}
              </button>
            ))}
          </div>
          {[
            { label: 'Super Series', match: (fx) => fx.stage === 'Super Series' },
            { label: 'Group A', match: (fx) => fx.stage === 'Group Stage' && fx.group === 'Group A' },
            { label: 'Group B', match: (fx) => fx.stage === 'Group Stage' && fx.group === 'Group B' },
            { label: 'Super 7', match: (fx) => fx.stage === 'Super 7' },
            { label: 'Knockout Stage', match: (fx) => ['Semi-Final 1', 'Semi-Final 2', 'Final'].includes(fx.stage) },
          ].map(({ label, match }) => {
            const items = filteredSchedule.filter(match);
            if (items.length === 0) return null;
            return (
              <section key={label} className="space-y-3">
                <h3 className="border-b border-navy-700 pb-1.5 text-sm font-black uppercase tracking-wider text-live-glow">
                  {label} ({items.length})
                </h3>
                <div className="grid gap-3 md:grid-cols-2">
                  {items.map((fx) => (
                    <CwcFixtureCard
                      key={fx.matchId}
                      fx={fx}
                      liveDetail={liveDetail?.matchId === fx.matchId ? liveDetail : null}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {tab === 'live' && <LiveCwcCard detail={liveDetail} />}

      {tab === 'table' && (
        <div className="space-y-6">
          {standings.superSeries?.length > 0 && (
            <StandingsTable title="Super Series (Play-In)" subtitle="Winner qualifies for Group B" rows={standings.superSeries} qualifyCount={1} />
          )}
          <div className="grid gap-6 lg:grid-cols-2">
            <StandingsTable title="Group A" subtitle="Top 3 + best 4th overall advance to Super 7" rows={standings.groupA} qualifyCount={3} />
            <StandingsTable title="Group B" subtitle="Top 3 + best 4th overall advance to Super 7" rows={standings.groupB} qualifyCount={3} />
          </div>
          <StandingsTable title="Super 7 (Points Reset)" subtitle="Top 4 qualify for Semi-Finals (1v4, 2v3)" rows={standings.super7} qualifyCount={4} />
        </div>
      )}

      {tab === 'teams' && (
        <div className="grid gap-5 md:grid-cols-2">
          {[
            { label: 'Group A (6 Teams)', list: overview?.teams?.groupA || [] },
            { label: 'Group B (6 Teams)', list: overview?.teams?.groupB || [] },
          ].map(({ label, list }) => (
            <div key={label} className="card space-y-2.5 p-4">
              <h3 className="text-sm font-black text-white">{label}</h3>
              {list.map((t) => (
                <div key={t.teamId} className="flex items-center justify-between gap-2 rounded-lg bg-navy-950/70 px-3 py-2 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <TeamChip team={t} />
                    <span className="truncate font-bold text-white">{t.name}</span>
                  </div>
                  {!t.isPlaceholder && (
                    <Link to={`/teams/${t.teamId}`} className="text-[11px] font-semibold text-live-glow hover:underline">
                      Squad
                    </Link>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {tab === 'players' && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {players.slice(0, 90).map((pl) => (
            <Link key={pl.playerId} to={`/players/${encodeURIComponent(pl.playerId)}`} className="card-hover p-3.5 text-xs">
              <div className="font-bold text-white">{pl.fullName}</div>
              <div className="mt-0.5 text-[11px] text-slate-400">{pl.country} • {pl.role}</div>
            </Link>
          ))}
        </div>
      )}

      {tab === 'results' && (
        completedFixtures.length > 0 ? (
          <div className="grid gap-3 md:grid-cols-2">
            {completedFixtures.map((fx) => (
              <CwcFixtureCard key={fx.matchId} fx={fx} liveDetail={null} />
            ))}
          </div>
        ) : (
          <EmptyState icon={CheckCircle2} title="No completed World Cup matches yet." description="Results appear automatically as matches conclude." />
        )
      )}
    </div>
  );
}
