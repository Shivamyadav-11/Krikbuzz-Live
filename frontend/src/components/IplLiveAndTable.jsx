import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  RefreshCw,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { iplSimAPI, WS_BASE } from '../api/client';
import { MatchCardSkeleton } from './SkeletonLoader';

const SIM_BADGE = 'SIMULATED – NOT OFFICIAL IPL RESULT';

function TeamBadge({ team, size = 'md' }) {
  const cls =
    size === 'lg'
      ? 'flex h-9 w-12 shrink-0 items-center justify-center rounded-xl border border-white/15 text-xs font-black text-white shadow-sm'
      : 'flex h-7 w-9 shrink-0 items-center justify-center rounded-lg border border-white/15 text-[10px] font-black text-white shadow-sm';
  if (team?.logoUrl) {
    return (
      <img
        src={team.logoUrl}
        alt={team.name}
        className={`${size === 'lg' ? 'h-9 w-9' : 'h-7 w-7'} shrink-0 rounded-lg object-cover`}
        loading="lazy"
      />
    );
  }
  return (
    <span className={cls} style={{ backgroundColor: team?.primaryColor || '#1f3661' }}>
      {team?.shortName || 'TBA'}
    </span>
  );
}

function ballChip(ball) {
  if (Number(ball.wickets) > 0) return { label: 'W', cls: 'bg-rose-500 text-white' };
  const ext = ball.extras || {};
  if (ext.wides > 0) return { label: `${ext.wides + (ball.runs || 0)}wd`, cls: 'bg-amber-500/25 text-amber-300' };
  if (ext.noBalls > 0) return { label: `${ext.noBalls + (ball.runs || 0)}nb`, cls: 'bg-amber-500/25 text-amber-300' };
  const r = Number(ball.runs || 0);
  if (r === 6) return { label: '6', cls: 'bg-emerald-500 text-navy-950' };
  if (r === 4) return { label: '4', cls: 'bg-sky-500 text-navy-950' };
  if (r === 0) return { label: '0', cls: 'bg-navy-800 text-slate-300' };
  return { label: String(r), cls: 'bg-navy-700 text-white' };
}

function LiveIplMatchCentre({ detail }) {
  const scores = Array.isArray(detail.scores) ? detail.scores : [];
  const activeScore = scores.find((s) => s.innings === detail.currentInnings) || scores[scores.length - 1];
  const batters = Array.isArray(detail.currentBatters) ? detail.currentBatters : [];
  const bowler = detail.currentBowler || null;
  const recentBalls = Array.isArray(detail.recentBalls) ? detail.recentBalls : [];
  const latestBall = recentBalls[0] || null;

  return (
    <article className="card overflow-hidden border-live-bright/40">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 bg-live-bright/10 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-live-bright/20 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-live-glow">
            <span className="h-1.5 w-1.5 rounded-full bg-live-bright animate-pulse-live" />
            LIVE
          </span>
          <span className="text-xs font-bold uppercase tracking-wider text-white">
            {detail.matchNumber ? `Match ${detail.matchNumber}` : 'IPL 2027'}
            {detail.stage && detail.stage !== 'League' ? ` • ${detail.stage}` : ''}
          </span>
          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-black uppercase text-amber-300">
            {SIM_BADGE}
          </span>
        </div>
        <div className="text-[11px] text-slate-300">{detail.venue}</div>
      </div>

      <div className="space-y-4 p-4 sm:p-5">
        {/* Teams & Main Score */}
        <div className="grid gap-3 sm:grid-cols-2">
          {[detail.teamA, detail.teamB].map((team, idx) => {
            const innScore = scores.find(
              (s) =>
                s.battingTeam === team?.name ||
                s.battingTeam === team?.shortName ||
                (!scores.some((x) => x.battingTeam === team?.name) && s.innings === idx + 1)
            );
            const isBatting = activeScore && innScore?.innings === activeScore.innings;
            return (
              <div
                key={team?.teamId || idx}
                className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 ${
                  isBatting
                    ? 'border-live-bright/40 bg-navy-950/90'
                    : 'border-navy-700/70 bg-navy-950/50'
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <TeamBadge team={team} size="lg" />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-black text-white">{team?.name || 'TBD'}</div>
                    <div className="text-[11px] text-slate-400">
                      {isBatting ? 'Batting' : innScore ? 'Innings completed' : 'Yet to bat'}
                    </div>
                  </div>
                </div>
                {innScore ? (
                  <div className="shrink-0 text-right">
                    <div className="font-mono text-2xl font-black leading-none text-live-glow sm:text-3xl">
                      {innScore.runs}/{innScore.wickets}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-slate-300">
                      ({innScore.oversDisplay} ov)
                    </div>
                  </div>
                ) : (
                  <span className="text-xs font-semibold text-slate-500">—</span>
                )}
              </div>
            );
          })}
        </div>

        {/* Live Match Situation Strip */}
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-navy-950/70 px-3.5 py-2.5 text-xs text-slate-200">
          {activeScore && (
            <span>
              CRR: <strong className="font-mono text-white">{activeScore.runRate || '0.00'}</strong>
            </span>
          )}
          {detail.target && (
            <span>
              Target: <strong className="font-mono text-amber-300">{detail.target}</strong>
            </span>
          )}
          {detail.runsRequired !== null && detail.currentInnings === 2 && (
            <span className="font-semibold text-live-glow">
              Need {detail.runsRequired} runs in {detail.ballsRemaining} balls
              {detail.requiredRunRate ? ` (RRR ${detail.requiredRunRate})` : ''}
            </span>
          )}
        </div>

        {/* Current Batters & Bowler */}
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-navy-700/70 bg-navy-950/50 p-3">
            <div className="mb-2 text-[10px] font-black uppercase tracking-wider text-slate-400">
              Current Batters
            </div>
            {batters.length > 0 ? (
              <div className="space-y-1.5 text-xs">
                {batters.map((b) => (
                  <div key={b.name} className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold text-white">
                      {b.name}
                      {b.onStrike && <span className="ml-1 text-live-glow">*</span>}
                    </span>
                    <span className="shrink-0 font-mono text-slate-200">
                      <strong>{b.runs}</strong> ({b.balls})
                      <span className="ml-2 text-[10px] text-slate-400">
                        4s:{b.fours} 6s:{b.sixes} SR:{b.strikeRate}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-400">Waiting for opening delivery...</p>
            )}
          </div>

          <div className="rounded-xl border border-navy-700/70 bg-navy-950/50 p-3">
            <div className="mb-2 text-[10px] font-black uppercase tracking-wider text-slate-400">
              Current Bowler
            </div>
            {bowler ? (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-semibold text-white">{bowler.name}</span>
                <span className="shrink-0 font-mono text-slate-200">
                  <strong>
                    {bowler.wickets}/{bowler.runs}
                  </strong>{' '}
                  ({bowler.overs} ov)
                  <span className="ml-2 text-[10px] text-slate-400">Econ:{bowler.economy}</span>
                </span>
              </div>
            ) : (
              <p className="text-xs text-slate-400">Bowler updating...</p>
            )}
          </div>
        </div>

        {/* Recent Deliveries */}
        <div className="space-y-2">
          <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
            Recent Deliveries
          </div>
          {recentBalls.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {recentBalls.map((b) => {
                const chip = ballChip(b);
                return (
                  <span
                    key={b.seq}
                    title={`${b.displayOver}: ${b.commentary}`}
                    className={`inline-flex min-w-[28px] items-center justify-center rounded-lg px-2 py-1 font-mono text-xs font-black ${chip.cls}`}
                  >
                    {chip.label}
                  </span>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-slate-400">No deliveries yet.</p>
          )}
        </div>

        {/* Latest Commentary */}
        {latestBall && (
          <div className="rounded-xl border border-navy-700/70 bg-navy-950/70 p-3 text-xs">
            <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-live-glow">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Latest Commentary • {latestBall.displayOver} ov
            </div>
            <p className="leading-relaxed text-slate-200">{latestBall.commentary}</p>
          </div>
        )}

        {/* Action Links */}
        <div className="flex flex-wrap gap-2 pt-1">
          <Link to={`/match/${encodeURIComponent(detail.matchId)}`} className="btn-primary !text-xs">
            <Activity className="h-4 w-4" aria-hidden="true" />
            Open Full Match Centre
          </Link>
          <Link
            to={`/match/${encodeURIComponent(detail.matchId)}/scorecard`}
            className="btn-secondary !text-xs"
          >
            <ClipboardList className="h-4 w-4" aria-hidden="true" />
            Full Scorecard
          </Link>
        </div>
      </div>
    </article>
  );
}

function CompletedMatchCard({ match }) {
  const scores = Array.isArray(match.currentScore?.scores) ? match.currentScore.scores : [];
  const matchId = match.matchId || match.fixtureId;
  return (
    <article className="card flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="truncate text-[11px] font-bold uppercase tracking-wider text-emerald-300">
            {match.matchNumber ? `Match ${match.matchNumber}` : 'IPL 2027'}
            {match.stage && match.stage !== 'League' ? ` • ${match.stage}` : ''}
          </span>
          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-black uppercase text-amber-300">
            {SIM_BADGE}
          </span>
        </div>
        <span className="shrink-0 rounded-full bg-slate-600/25 px-2.5 py-0.5 text-[10px] font-bold uppercase text-slate-200">
          COMPLETED
        </span>
      </div>

      <div className="space-y-2 rounded-xl border border-navy-700/70 bg-navy-950/60 p-3">
        {[match.teamA, match.teamB].map((team, idx) => (
          <div key={team?.teamId || idx} className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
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

      <div className="flex flex-wrap gap-2 pt-1">
        <Link
          to={`/match/${encodeURIComponent(matchId)}`}
          className="btn-primary !min-h-[36px] !px-3 !py-1.5 !text-xs"
        >
          <Activity className="h-3.5 w-3.5" aria-hidden="true" />
          Match Centre
        </Link>
        <Link
          to={`/match/${encodeURIComponent(matchId)}/scorecard`}
          className="btn-secondary !min-h-[36px] !px-3 !py-1.5 !text-xs"
        >
          <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
          Scorecard
        </Link>
      </div>
    </article>
  );
}

/**
 * Continuous Sequential IPL Live Page.
 * Displays ONLY: Currently LIVE match (with inline Match Centre), Completed Results, and live Points Table.
 * NO future schedule, NO upcoming matches list, NO calendar, NO Official/Simulated mode switch.
 */
export default function IplLiveAndTable({
  officialTeams = [],
  parentError = '',
  onRetryParent = null,
}) {
  const [overview, setOverview] = useState(null);
  const [completedMatches, setCompletedMatches] = useState([]);
  const [tableData, setTableData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [ovRes, doneRes, ptsRes] = await Promise.all([
        iplSimAPI.overview(),
        iplSimAPI.fixtures({ stage: 'all', status: 'COMPLETED' }),
        iplSimAPI.pointsTable(),
      ]);
      setOverview(ovRes);
      const completed = Array.isArray(doneRes?.fixtures) ? doneRes.fixtures : [];
      setCompletedMatches(completed.slice().reverse());
      setTableData(ptsRes);
      setError('');
    } catch (err) {
      setError(err.friendlyMessage || 'Failed to load live IPL matches and standings.');
    } finally {
      setLoading(false);
    }
  }, []);

  const handleRetry = useCallback(() => {
    setError('');
    loadAll();
    if (typeof onRetryParent === 'function') {
      onRetryParent();
    }
  }, [loadAll, onRetryParent]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Real-time updates via existing plain WebSocket (/ws?matchId=ipl-2027-sim) with debounce & auto-reconnect
  useEffect(() => {
    const wsUrl = WS_BASE.replace(/^http/, 'ws').replace(/\/$/, '') + '/ws?matchId=ipl-2027-sim';
    let socket = null;
    let closed = false;
    let reconnectTimer = null;
    let refreshTimer = null;
    let attempt = 0;

    const scheduleRefresh = () => {
      if (closed || refreshTimer) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        if (!closed) loadAll();
      }, 250);
    };

    const connect = () => {
      if (closed) return;
      try {
        socket = new WebSocket(wsUrl);
        socket.onopen = () => {
          attempt = 0;
        };
        socket.onmessage = scheduleRefresh;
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
      if (refreshTimer) clearTimeout(refreshTimer);
      try {
        socket?.close();
      } catch {
        // Ignore
      }
    };
  }, [loadAll]);

  const liveDetail = overview?.liveMatchDetail || null;
  const schedulerHealth = overview?.schedulerHealth || null;
  const combinedError = error || parentError || '';
  const hasStandings = Boolean(tableData?.standings?.length > 0);
  const displayRows = hasStandings
    ? tableData.standings
    : (officialTeams || []).map((t, idx) => ({
        position: idx + 1,
        teamId: t.teamId,
        name: t.name,
        shortName: t.shortName,
        primaryColor: t.primaryColor,
        logoUrl: t.logoUrl || null,
        played: 0,
        won: 0,
        lost: 0,
        noResult: 0,
        points: 0,
        nrrDisplay: '0.000',
      }));

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-black uppercase text-amber-300">
            {SIM_BADGE}
          </span>
          <span className="text-slate-300">
            Continuous sequential IPL live matches powered by verified post-auction franchise squads.
          </span>
        </div>
        <button type="button" onClick={handleRetry} className="btn-secondary !min-h-[34px] !px-2.5 !py-1 !text-[11px]">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh
        </button>
      </div>

      {combinedError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {combinedError}
          </span>
          <button type="button" onClick={handleRetry} className="btn-secondary !px-3 !text-xs">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* Side-by-side Live Match Centre + Results | Sticky Points Table */}
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <section aria-label="IPL Live Match and Results" className="space-y-6">
          {loading ? (
            <div className="space-y-4">
              <MatchCardSkeleton />
              <MatchCardSkeleton />
            </div>
          ) : (
            <>
              {/* CURRENTLY LIVE IPL MATCH */}
              <div className="space-y-3">
                <h2 className="flex items-center gap-2 text-lg font-black text-white">
                  <Activity className="h-5 w-5 text-live-glow" aria-hidden="true" />
                  Live IPL Match
                </h2>
                {liveDetail ? (
                  <LiveIplMatchCentre detail={liveDetail} />
                ) : (
                  <div className="card p-6 text-center">
                    <Activity className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
                    <p className="mt-2 text-sm font-bold text-white">No IPL match is currently live.</p>
                    {schedulerHealth?.safetyBlocked ? (
                      <div className="mx-auto mt-2 max-w-lg space-y-2 text-xs text-amber-200">
                        <p>
                          Simulated IPL writes are intentionally blocked while the backend is connected to MongoDB Atlas (
                          <strong className="font-mono text-white">
                            {overview?.databaseTarget?.db || 'krikbuzz_live'}
                          </strong>
                          ).
                        </p>
                        <p className="rounded-lg border border-navy-700 bg-navy-950/80 px-3 py-2 font-mono text-[11px] text-live-glow">
                          $env:MONGODB_URI=&quot;mongodb://127.0.0.1:27017/krikbuzz_live_sim&quot;; npm run dev --prefix backend
                        </p>
                      </div>
                    ) : (
                      <p className="mt-1 text-xs text-slate-400">
                        When the backend runner is active on a safe local database, the next IPL match starts automatically.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* COMPLETED MATCHES & RESULTS */}
              <div className="space-y-3">
                <h2 className="flex items-center gap-2 text-base font-black text-white">
                  <CheckCircle2 className="h-5 w-5 text-emerald-300" aria-hidden="true" />
                  Completed Matches ({completedMatches.length})
                </h2>
                {completedMatches.length > 0 ? (
                  <div className="space-y-3">
                    {completedMatches.map((m) => (
                      <CompletedMatchCard key={m.matchId} match={m} />
                    ))}
                  </div>
                ) : (
                  <div className="card p-5 text-xs text-slate-300">
                    Completed match scores and results will appear here automatically as matches finish.
                  </div>
                )}
              </div>
            </>
          )}
        </section>

        {/* RIGHT COLUMN: STICKY IPL POINTS TABLE */}
        <aside aria-label="IPL Points Table" className="lg:sticky lg:top-20 lg:self-start">
          <div className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 px-4 py-3.5">
              <div>
                <h2 className="flex items-center gap-2 text-base font-black text-white">
                  <Trophy className="h-4 w-4 text-live-glow" aria-hidden="true" />
                  IPL Points Table
                </h2>
                <p className="text-[10px] text-slate-400">
                  {SIM_BADGE} • Top 4 Qualify
                </p>
              </div>
              <span className="text-[11px] font-semibold text-live-glow">
                {tableData?.completedLeagueMatches || 0} Played
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[410px] text-left text-xs">
                <thead className="bg-navy-950/90 text-[10px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-2.5 py-2.5 text-center">#</th>
                    <th className="px-2 py-2.5">Team</th>
                    <th className="px-1.5 py-2.5 text-center">P</th>
                    <th className="px-1.5 py-2.5 text-center">W</th>
                    <th className="px-1.5 py-2.5 text-center">L</th>
                    <th className="px-1.5 py-2.5 text-center">NR</th>
                    <th className="px-1.5 py-2.5 text-center">Pts</th>
                    <th className="px-2.5 py-2.5 text-right">NRR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-800">
                  {displayRows.map((row) => {
                    const topFour = row.position <= 4;
                    return (
                      <tr
                        key={row.teamId}
                        className={`transition-colors hover:bg-navy-800/50 ${
                          topFour ? 'bg-live-bright/5' : ''
                        }`}
                      >
                        <td className="px-2.5 py-2.5 text-center font-black text-slate-200">
                          {row.position}
                        </td>
                        <td className="px-2 py-2.5">
                          <Link
                            to={`/teams/${row.teamId}`}
                            className="flex min-w-0 items-center gap-2 hover:underline"
                          >
                            <TeamBadge team={row} />
                            <span className="truncate font-bold text-white">{row.shortName}</span>
                            {topFour && row.played > 0 && (
                              <span className="rounded bg-live-bright/20 px-1 py-0.5 text-[9px] font-black text-live-glow">
                                Q
                              </span>
                            )}
                          </Link>
                        </td>
                        <td className="px-1.5 py-2.5 text-center text-slate-200">{row.played}</td>
                        <td className="px-1.5 py-2.5 text-center font-semibold text-emerald-300">
                          {row.won}
                        </td>
                        <td className="px-1.5 py-2.5 text-center text-rose-300">{row.lost}</td>
                        <td className="px-1.5 py-2.5 text-center text-slate-300">{row.noResult}</td>
                        <td className="px-1.5 py-2.5 text-center font-black text-live-glow">
                          {row.points}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-mono text-[11px] text-slate-200">
                          {row.nrrDisplay || '0.000'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
