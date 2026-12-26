import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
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
import { iplSimAPI, WS_BASE } from '../api/client';
import { MatchCardSkeleton } from './SkeletonLoader';

const SIM_BADGE = 'SIMULATED – NOT OFFICIAL IPL RESULT';

function formatDate(dateStr) {
  if (!dateStr) return 'TBA';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return 'TBA';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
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

function IplMatchCard({ match, group, onOpenDetail }) {
  const scores = Array.isArray(match.currentScore?.scores) ? match.currentScore.scores : [];
  const matchId = match.matchId || match.fixtureId;
  const venueText = [match.venue, match.city].filter(Boolean).join(', ');
  const isLive = group === 'LIVE';
  const isCompleted = group === 'COMPLETED';

  return (
    <article className="card flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="truncate text-[11px] font-bold uppercase tracking-wider text-live-glow">
            {match.matchNumber ? `Match ${match.matchNumber}` : 'IPL 2027'}
            {match.stage && match.stage !== 'League' ? ` • ${match.stage}` : ''}
          </span>
          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-black uppercase text-amber-300">
            {SIM_BADGE}
          </span>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
            isLive
              ? 'bg-live-bright/20 text-live-glow'
              : isCompleted
                ? 'bg-slate-600/25 text-slate-200'
                : 'bg-sky-500/15 text-sky-300'
          }`}
        >
          {isLive && (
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
            {(isLive || isCompleted) && scores[idx] ? (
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

      {isCompleted && match.result?.description && (
        <div className="rounded-lg bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300">
          {match.result.description}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <span className="inline-flex min-w-0 items-center gap-1 truncate">
          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{venueText || 'Venue TBA'}</span>
        </span>
        <span className="shrink-0 font-medium text-slate-300">
          {formatDate(match.scheduledAt || match.startTimeUtc)}
        </span>
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        {group === 'UPCOMING' ? (
          <>
            <button type="button" disabled className="btn-primary !min-h-[36px] !px-3 !py-1.5 !text-xs opacity-40">
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              Match Centre
            </button>
            <button type="button" disabled className="btn-secondary !min-h-[36px] !px-3 !py-1.5 !text-xs opacity-40">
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

/**
 * Single Unified IPL 2027 Matches Page (NO Official/Simulated mode switch).
 * Left column (~60%): Live, Upcoming & Completed IPL Schedule (stays visible while matches run).
 * Right column (~40%): Sticky IPL Points Table for all 10 franchises, updating live via WebSocket.
 */
export default function IplScheduleAndTable({ officialTeams = [] }) {
  const [fixtures, setFixtures] = useState([]);
  const [overview, setOverview] = useState(null);
  const [tableData, setTableData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showAllUpcoming, setShowAllUpcoming] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailMode, setDetailMode] = useState('centre');

  const loadAll = useCallback(async () => {
    try {
      const [ovRes, fxRes, ptsRes] = await Promise.all([
        iplSimAPI.overview(),
        iplSimAPI.fixtures({ stage: 'all' }),
        iplSimAPI.pointsTable(),
      ]);
      setOverview(ovRes);
      setFixtures(Array.isArray(fxRes?.fixtures) ? fxRes.fixtures : []);
      setTableData(ptsRes);
      setError('');
    } catch (err) {
      setError(err.friendlyMessage || 'Failed to load IPL schedule and points table.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Real-time updates via existing plain WebSocket (/ws?matchId=ipl-2027-sim)
  useEffect(() => {
    const wsUrl = WS_BASE.replace(/^http/, 'ws').replace(/\/$/, '') + '/ws?matchId=ipl-2027-sim';
    let socket;
    let closed = false;
    try {
      socket = new WebSocket(wsUrl);
      socket.onmessage = () => {
        if (!closed) {
          loadAll();
          if (detail?.match?.matchId) {
            iplSimAPI.match(detail.match.matchId).then(setDetail).catch(() => {});
          }
        }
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
  }, [loadAll, detail?.match?.matchId]);

  const openDetail = async (matchId, mode) => {
    try {
      const res = await iplSimAPI.match(matchId);
      setDetail(res);
      setDetailMode(mode);
    } catch {
      // Match has not started yet
    }
  };

  // Overlay live score from overview.liveMatch onto the LIVE fixture card
  const liveMatchDoc = overview?.liveMatch || null;
  const enrichedFixtures = fixtures.map((fx) => {
    if (liveMatchDoc && fx.matchId === liveMatchDoc.matchId && fx.status === 'LIVE') {
      return {
        ...fx,
        currentScore: {
          scores: [
            {
              inning: fx.teamA.shortName,
              runs: liveMatchDoc.score,
              wickets: liveMatchDoc.wickets,
              overs: liveMatchDoc.metadata?.oversDisplay || '0.0',
            },
          ],
        },
      };
    }
    return fx;
  });

  const liveMatches = enrichedFixtures.filter((m) =>
    ['LIVE', 'INNINGS_BREAK', 'DELAYED', 'INTERRUPTED'].includes(m.status)
  );
  const upcomingMatches = enrichedFixtures.filter((m) =>
    ['UPCOMING', 'SCHEDULED', 'POSTPONED'].includes(m.status)
  );
  const completedMatches = enrichedFixtures.filter((m) =>
    ['COMPLETED', 'ABANDONED', 'CANCELLED'].includes(m.status)
  );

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

  const health = overview?.schedulerHealth || null;

  return (
    <div className="space-y-4">
      {/* Transparent Classification & Official Schedule Notice */}
      <div className="card flex flex-col gap-2 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-black uppercase text-amber-300">
            {SIM_BADGE}
          </span>
          <span className="text-slate-300">
            Full official BCCI match-by-match IPL 2027 schedule not yet announced (window: Mar 27 – May 30, 2027 • Opening venue: M. Chinnaswamy Stadium, Bengaluru).
          </span>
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

      {/* Live Scheduler Health Bar */}
      {health && (
        <div className="card flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-[11px] text-slate-300">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Scheduler:{' '}
              <strong className={health.running ? 'text-live-glow' : 'text-amber-300'}>
                {health.status}
              </strong>
            </span>
            <span>
              Current Match:{' '}
              <strong className="font-mono text-white">{health.currentMatchId || 'None'}</strong>
            </span>
            <span>
              Queue:{' '}
              <strong className="text-white">
                {health.queuePosition}/{health.totalQueue}
              </strong>
            </span>
            <span>
              Interval:{' '}
              <strong className="text-white">
                {Math.round((health.ballIntervalMs || 3000) / 1000)}s/ball
              </strong>
            </span>
            {health.lastBallTimestamp && (
              <span>
                Last Ball:{' '}
                <strong className="text-white">
                  {new Date(health.lastBallTimestamp).toLocaleTimeString('en-IN', {
                    timeZone: 'Asia/Kolkata',
                  })}
                </strong>
              </span>
            )}
          </div>
          {health.lastError && (
            <span className="font-semibold text-rose-300">Error: {health.lastError}</span>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </span>
          <button type="button" onClick={loadAll} className="btn-secondary !px-3 !text-xs">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* Side-by-side 60% / 40% Desktop Layout */}
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        {/* LEFT COLUMN (~60%): UNIFIED IPL SCHEDULE & CALENDAR */}
        <section aria-label="IPL Match Schedule" className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-lg font-black text-white">
              <CalendarDays className="h-5 w-5 text-live-glow" aria-hidden="true" />
              IPL Match Schedule
            </h2>
            <span className="text-xs text-slate-400">
              {enrichedFixtures.length} fixtures • LIVE ({liveMatches.length}) • UPCOMING ({upcomingMatches.length}) • COMPLETED ({completedMatches.length})
            </span>
          </div>

          {loading ? (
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
                      <IplMatchCard key={m.matchId} match={m} group="LIVE" onOpenDetail={openDetail} />
                    ))}
                  </div>
                ) : (
                  <div className="card p-5 text-xs text-slate-300">
                    No IPL match is currently live. Start the backend scheduler on a local non-Atlas database (or click Start Auto in Admin Dashboard).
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
                      <IplMatchCard key={m.matchId} match={m} group="UPCOMING" onOpenDetail={openDetail} />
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
                  <div className="card p-5 text-xs text-slate-300">
                    All scheduled fixtures have started or completed.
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
                      <IplMatchCard key={m.matchId} match={m} group="COMPLETED" onOpenDetail={openDetail} />
                    ))}
                  </div>
                ) : (
                  <div className="card p-5 text-xs text-slate-300">
                    Completed match scores and results will appear here automatically.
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
                  {SIM_BADGE} • Top 4 Qualify
                </p>
              </div>
              <span className="text-[11px] font-semibold text-live-glow">
                {tableData?.completedLeagueMatches || 0}/70 League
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

      {/* Inline Match Centre / Scorecard Modal */}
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
