import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock,
  ExternalLink,
  MapPin,
  RefreshCw,
  Trophy,
  X,
} from 'lucide-react';
import { cricketAPI, iplSimAPI, WS_BASE } from '../api/client';
import { MatchCardSkeleton } from './SkeletonLoader';

const SIM_BADGE = 'SIMULATED – NOT OFFICIAL IPL MATCH/RESULT';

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

function TeamBadge({ team }) {
  if (team?.logoUrl) {
    return (
      <img
        src={team.logoUrl}
        alt={team.name}
        className="h-7 w-7 shrink-0 rounded-lg object-cover"
        loading="lazy"
      />
    );
  }
  return (
    <span
      className="flex h-7 w-9 shrink-0 items-center justify-center rounded-lg border border-white/15 text-[10px] font-black text-white shadow-sm"
      style={{ backgroundColor: team?.primaryColor || '#1f3661' }}
    >
      {team?.shortName || 'TBA'}
    </span>
  );
}

function IplScheduleCard({ match, group, isSimulated, onOpenDetail }) {
  const scores = Array.isArray(match.currentScore?.scores) ? match.currentScore.scores : [];
  const matchId = match.matchId || match.fixtureId;
  const venueText = [match.venue, match.city].filter(Boolean).join(', ');
  const dateVal = match.startTimeUtc || match.scheduledAt;

  return (
    <article className="card flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="truncate text-[11px] font-bold uppercase tracking-wider text-live-glow">
            {match.matchNumber ? `Match ${match.matchNumber}` : match.competitionName || 'IPL 2027'}
            {match.stage && match.stage !== 'League' ? ` • ${match.stage}` : ''}
          </span>
          {isSimulated && (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-black uppercase text-amber-300">
              {SIM_BADGE}
            </span>
          )}
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
            group === 'LIVE'
              ? 'bg-live-bright/20 text-live-glow'
              : group === 'COMPLETED'
                ? 'bg-slate-600/25 text-slate-200'
                : 'bg-sky-500/15 text-sky-300'
          }`}
        >
          {group === 'LIVE' && (
            <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-live-bright animate-pulse-live" />
          )}
          {String(match.status || group).replace('_', ' ')}
        </span>
      </div>

      <div className="space-y-2 rounded-xl border border-navy-700/70 bg-navy-950/60 p-3">
        {[match.teamA, match.teamB].map((team, idx) => (
          <div key={team?.teamId || idx} className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <TeamBadge team={team} />
              <span className="truncate text-sm font-bold text-white">{team?.name || 'TBD'}</span>
            </div>
            {(group === 'LIVE' || group === 'COMPLETED') && scores[idx] ? (
              <span className="shrink-0 font-mono text-sm font-extrabold text-live-glow">
                {scores[idx].runs}/{scores[idx].wickets}
                <span className="ml-1 text-[11px] font-medium text-slate-400">
                  ({scores[idx].overs} ov)
                </span>
              </span>
            ) : null}
          </div>
        ))}
      </div>

      {group === 'COMPLETED' && match.result?.description && (
        <div className="rounded-lg bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300">
          {match.result.description}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <span className="inline-flex min-w-0 items-center gap-1 truncate">
          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{venueText || 'Venue TBC'}</span>
        </span>
        <span className="shrink-0 font-medium text-slate-300">
          {formatIst(dateVal, isSimulated ? true : match.startTimeConfirmed)}
        </span>
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        {isSimulated ? (
          <>
            <button
              type="button"
              disabled={group === 'UPCOMING'}
              onClick={() => onOpenDetail(matchId, 'centre')}
              className="btn-primary !min-h-[36px] !px-3 !py-1.5 !text-xs disabled:opacity-40"
            >
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              Match Centre
            </button>
            <button
              type="button"
              disabled={group === 'UPCOMING'}
              onClick={() => onOpenDetail(matchId, 'scorecard')}
              className="btn-secondary !min-h-[36px] !px-3 !py-1.5 !text-xs disabled:opacity-40"
            >
              <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
              Scorecard
            </button>
          </>
        ) : (
          <>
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
          </>
        )}
      </div>
    </article>
  );
}

export default function IplScheduleAndTable({
  season = '2027',
  officialMatches = [],
  officialTeams = [],
  officialLoading = false,
  officialError = '',
  onRetryOfficial,
}) {
  const [mode, setMode] = useState('official'); // 'official' | 'simulated'
  const [officialTable, setOfficialTable] = useState(null);
  const [simFixtures, setSimFixtures] = useState([]);
  const [simTable, setSimTable] = useState(null);
  const [simHealth, setSimHealth] = useState(null);
  const [simLoading, setSimLoading] = useState(false);
  const [simError, setSimError] = useState('');
  const [showAllUpcoming, setShowAllUpcoming] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailMode, setDetailMode] = useState('centre');

  const loadOfficialTable = useCallback(async () => {
    try {
      const res = await cricketAPI.iplPointsTable(season || '2027');
      setOfficialTable(res);
    } catch {
      // Keep officialMatches error primary
    }
  }, [season]);

  const loadSim = useCallback(async () => {
    setSimLoading(true);
    setSimError('');
    try {
      const [fxRes, ptsRes, ovRes] = await Promise.all([
        iplSimAPI.fixtures({ stage: 'all' }),
        iplSimAPI.pointsTable(),
        iplSimAPI.overview().catch(() => null),
      ]);
      setSimFixtures(fxRes?.fixtures || []);
      setSimTable(ptsRes);
      setSimHealth(ovRes?.schedulerHealth || null);
    } catch (err) {
      setSimError(err.friendlyMessage || 'Failed to load simulated IPL fixtures.');
    } finally {
      setSimLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOfficialTable();
  }, [loadOfficialTable]);

  useEffect(() => {
    if (mode === 'simulated') {
      loadSim();
    }
  }, [mode, loadSim]);

  // Live updates via existing plain WebSocket (/ws?matchId=ipl-2027-sim)
  useEffect(() => {
    if (mode !== 'simulated') return;
    const wsUrl = WS_BASE.replace(/^http/, 'ws').replace(/\/$/, '') + '/ws?matchId=ipl-2027-sim';
    let socket;
    let closed = false;
    try {
      socket = new WebSocket(wsUrl);
      socket.onmessage = () => {
        if (!closed) loadSim();
      };
    } catch {
      // Optional when WS unavailable
    }
    return () => {
      closed = true;
      try {
        socket?.close();
      } catch {
        // Ignore
      }
    };
  }, [mode, loadSim]);

  const openSimDetail = async (matchId, tabMode) => {
    try {
      const res = await iplSimAPI.match(matchId);
      setDetail(res);
      setDetailMode(tabMode);
    } catch {
      // Match not started yet
    }
  };

  const isSimulated = mode === 'simulated';
  const activeMatches = isSimulated ? simFixtures : officialMatches;
  const activeLoading = isSimulated ? simLoading : officialLoading;
  const activeError = isSimulated ? simError : officialError;

  const liveMatches = activeMatches.filter((m) =>
    ['LIVE', 'INNINGS_BREAK', 'DELAYED', 'INTERRUPTED'].includes(m.status)
  );
  const upcomingMatches = activeMatches.filter((m) =>
    ['UPCOMING', 'SCHEDULED', 'POSTPONED'].includes(m.status)
  );
  const completedMatches = activeMatches.filter((m) =>
    ['COMPLETED', 'ABANDONED', 'CANCELLED'].includes(m.status)
  );

  // Build all 10 IPL franchises for Points Table even before matches start
  const tableData = isSimulated ? simTable : officialTable;
  const hasRealStandings = Boolean(tableData?.hasMatches && tableData?.standings?.length > 0);
  const displayRows = hasRealStandings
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
      {/* Mode toggle: Official vs Simulated (Dev) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-navy-700 bg-navy-900 p-1">
          <button
            type="button"
            onClick={() => setMode('official')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
              !isSimulated ? 'bg-live-bright text-navy-950' : 'text-slate-300 hover:text-white'
            }`}
          >
            Official IPL {season || '2027'}
          </button>
          <button
            type="button"
            onClick={() => setMode('simulated')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
              isSimulated ? 'bg-amber-400 text-navy-950' : 'text-slate-300 hover:text-white'
            }`}
          >
            Simulated IPL (Dev)
          </button>
        </div>

        {isSimulated && (
          <span className="rounded-full border border-amber-400/50 bg-amber-500/15 px-3 py-1 text-[10px] font-black uppercase tracking-wider text-amber-300">
            {SIM_BADGE}
          </span>
        )}
      </div>

      {isSimulated && simHealth && (
        <div className="card flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-[11px] text-slate-300">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Scheduler: <strong className={simHealth.running ? 'text-live-glow' : 'text-amber-300'}>{simHealth.status}</strong>
            </span>
            <span>
              Current Match: <strong className="font-mono text-white">{simHealth.currentMatchId || 'None'}</strong>
            </span>
            <span>
              Queue: <strong className="text-white">{simHealth.queuePosition}/{simHealth.totalQueue}</strong>
            </span>
            <span>
              Interval: <strong className="text-white">{Math.round((simHealth.ballIntervalMs || 3000) / 1000)}s/ball</strong>
            </span>
          </div>
          {simHealth.lastError && (
            <span className="font-semibold text-rose-300">Error: {simHealth.lastError}</span>
          )}
        </div>
      )}

      {/* Side-by-side 60% / 40% Desktop Layout */}
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        {/* LEFT COLUMN (~60%): IPL MATCH SCHEDULE */}
        <section aria-label="IPL Match Schedule" className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-lg font-black text-white">
              <CalendarDays className="h-5 w-5 text-live-glow" aria-hidden="true" />
              IPL Match Schedule
            </h2>
            <span className="text-xs text-slate-400">
              {activeMatches.length} match{activeMatches.length === 1 ? '' : 'es'}
            </span>
          </div>

          {activeError && (
            <div role="alert" className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
              <span>{activeError}</span>
              <button
                type="button"
                onClick={() => (isSimulated ? loadSim() : onRetryOfficial?.())}
                className="btn-secondary !px-3 !text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry
              </button>
            </div>
          )}

          {activeLoading ? (
            <div className="space-y-4">
              <MatchCardSkeleton />
              <MatchCardSkeleton />
            </div>
          ) : (
            <>
              {/* LIVE */}
              <div className="space-y-3">
                <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-live-glow">
                  <Activity className="h-4 w-4" aria-hidden="true" />
                  LIVE ({liveMatches.length})
                </h3>
                {liveMatches.length > 0 ? (
                  <div className="space-y-3">
                    {liveMatches.map((m) => (
                      <IplScheduleCard
                        key={m.matchId || m.fixtureId}
                        match={m}
                        group="LIVE"
                        isSimulated={isSimulated}
                        onOpenDetail={openSimDetail}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="card p-5 text-xs text-slate-300">
                    No IPL matches are currently live.
                  </div>
                )}
              </div>

              {/* UPCOMING */}
              <div className="space-y-3">
                <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-sky-300">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                  UPCOMING ({upcomingMatches.length})
                </h3>
                {upcomingMatches.length > 0 ? (
                  <div className="space-y-3">
                    {(showAllUpcoming ? upcomingMatches : upcomingMatches.slice(0, 12)).map((m) => (
                      <IplScheduleCard
                        key={m.matchId || m.fixtureId}
                        match={m}
                        group="UPCOMING"
                        isSimulated={isSimulated}
                        onOpenDetail={openSimDetail}
                      />
                    ))}
                    {upcomingMatches.length > 12 && (
                      <div className="text-center text-xs text-slate-400">
                        {showAllUpcoming
                          ? `Showing all ${upcomingMatches.length} upcoming matches.`
                          : `Showing first 12 of ${upcomingMatches.length} upcoming matches.`}{' '}
                        <button
                          type="button"
                          onClick={() => setShowAllUpcoming((v) => !v)}
                          className="font-semibold text-live-glow hover:underline"
                        >
                          {showAllUpcoming ? 'Show Less' : 'Show All'}
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="card flex flex-col gap-2 p-5 text-xs text-slate-300 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="font-bold text-white">TBA — Match-by-match schedule not yet announced.</div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        Official window: Mar 27 – May 30, 2027 (74 matches) • Opening Venue: M. Chinnaswamy Stadium, Bengaluru.
                      </div>
                    </div>
                    <a
                      href="https://www.iplt20.com"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 font-semibold text-live-glow hover:underline"
                    >
                      iplt20.com
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  </div>
                )}
              </div>

              {/* COMPLETED */}
              <div className="space-y-3">
                <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-300">
                  <CheckCircle2 className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                  COMPLETED ({completedMatches.length})
                </h3>
                {completedMatches.length > 0 ? (
                  <div className="space-y-3">
                    {completedMatches.slice(-10).reverse().map((m) => (
                      <IplScheduleCard
                        key={m.matchId || m.fixtureId}
                        match={m}
                        group="COMPLETED"
                        isSimulated={isSimulated}
                        onOpenDetail={openSimDetail}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="card p-5 text-xs text-slate-300">
                    No completed IPL matches yet.
                  </div>
                )}
              </div>
            </>
          )}
        </section>

        {/* RIGHT COLUMN (~40%): STICKY IPL POINTS TABLE */}
        <aside aria-label="IPL Points Table" className="lg:sticky lg:top-20 lg:self-start">
          <div className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 px-4 py-3.5">
              <div>
                <h2 className="flex items-center gap-2 text-base font-black text-white">
                  <Trophy className="h-4 w-4 text-live-glow" aria-hidden="true" />
                  IPL Points Table
                </h2>
                <p className="text-[10px] text-slate-400">
                  {isSimulated
                    ? `${SIM_BADGE} • Top 4 Qualify`
                    : `Season ${season || '2027'} • Top 4 Qualify`}
                </p>
              </div>
              <Link
                to="/cricket/ipl"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-live-glow hover:underline"
              >
                Full IPL Hub
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </Link>
            </div>

            {!hasRealStandings && !isSimulated && (
              <div className="border-b border-navy-800 bg-navy-950/60 px-4 py-2 text-[11px] text-slate-400">
                IPL {season || '2027'} points table will appear when official matches begin.
              </div>
            )}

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
                            {topFour && hasRealStandings && (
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

      {/* Inline Match Centre / Scorecard Modal for simulated matches */}
      {detail?.match && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Simulated match details"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="card max-h-[85vh] w-full max-w-2xl overflow-y-auto p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-black uppercase text-amber-300">
                  {SIM_BADGE}
                </span>
                <h2 className="mt-1.5 text-lg font-black text-white">{detail.match.title}</h2>
                <div className="font-mono text-xl font-black text-live-glow">
                  {detail.match.score}/{detail.match.wickets} ({detail.match.metadata?.oversDisplay || '0.0'} ov)
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                aria-label="Close match details"
                className="btn-secondary !min-h-[36px] !p-2"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {detailMode === 'scorecard' ? (
              <div className="mt-4 space-y-4 text-xs">
                {(detail.innings || []).map((inn) => (
                  <div key={inn.innings} className="rounded-xl border border-navy-700 bg-navy-950/60 p-3">
                    <div className="mb-2 flex justify-between font-bold text-white">
                      <span>{inn.battingTeam}</span>
                      <span className="font-mono text-live-glow">
                        {inn.runs}/{inn.wickets} ({inn.oversDisplay} ov)
                      </span>
                    </div>
                    <div className="space-y-1">
                      {(inn.batting || []).map((b) => (
                        <div key={b.name} className="flex justify-between gap-2 text-slate-300">
                          <span className="truncate">{b.name}</span>
                          <span className="shrink-0 font-mono">
                            {b.runs} ({b.balls})
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-4 space-y-2 text-xs">
                {(detail.recentBalls || []).map((b) => (
                  <div key={b.seq} className="flex gap-2 rounded-lg bg-navy-950/70 px-3 py-2">
                    <span className="font-mono text-slate-400">{b.displayOver}</span>
                    <span className="flex-1 text-slate-200">{b.commentary}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
