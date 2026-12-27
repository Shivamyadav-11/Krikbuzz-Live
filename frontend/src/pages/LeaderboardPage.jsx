import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle,
  Award,
  Globe2,
  Medal,
  RefreshCw,
  Target,
  Trophy,
} from 'lucide-react';
import { cwcAPI, iplSimAPI, matchAPI, WS_BASE } from '../api/client';
import LoadingSpinner from '../components/LoadingSpinner';
import EmptyState from '../components/EmptyState';

function sortStandings(rows = []) {
  return [...rows]
    .sort((a, b) => {
      if ((b.points ?? 0) !== (a.points ?? 0)) return (b.points ?? 0) - (a.points ?? 0);
      const nrrDiff = Number(b.nrr ?? 0) - Number(a.nrr ?? 0);
      if (Math.abs(nrrDiff) > 1e-9) return nrrDiff;
      if ((b.won ?? 0) !== (a.won ?? 0)) return (b.won ?? 0) - (a.won ?? 0);
      return String(a.name || '').localeCompare(String(b.name || ''));
    })
    .map((r, idx) => ({ ...r, position: idx + 1 }));
}

const TeamBadge = memo(function TeamBadge({ team, isFlag = false }) {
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
    <span
      className={`flex shrink-0 items-center justify-center rounded-md border border-white/15 text-[10px] font-black text-white ${
        isFlag ? 'h-5 w-8' : 'h-6 w-8'
      }`}
      style={{ backgroundColor: team?.primaryColor || '#1f3661' }}
    >
      {team?.shortName || 'TBA'}
    </span>
  );
});

const TournamentPointsTable = memo(function TournamentPointsTable({
  title,
  subtitle = '',
  badge = null,
  accentClass = 'border-navy-700',
  headerAccent = 'text-white',
  rows = [],
  loading = false,
  error = '',
  onRetry,
  qualifyCount = 0,
  isFlag = false,
  emptyTitle = 'No standings data available yet.',
  emptyNote = 'Standings update automatically as matches complete.',
}) {
  return (
    <div className={`card overflow-hidden border ${accentClass}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700/80 px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <h3 className={`text-base font-black ${headerAccent}`}>{title}</h3>
          {subtitle && <p className="mt-0.5 text-[11px] text-slate-400">{subtitle}</p>}
        </div>
        {badge && (
          <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[9px] font-bold uppercase text-amber-300">
            {badge}
          </span>
        )}
      </div>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs text-rose-200"
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </span>
          {onRetry && (
            <button type="button" onClick={onRetry} className="btn-secondary !min-h-[36px] !px-3 !text-xs">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          )}
        </div>
      ) : loading ? (
        <div className="p-6">
          <LoadingSpinner label={`Loading ${title}...`} />
        </div>
      ) : rows.length === 0 ? (
        <div className="p-6 text-center">
          <p className="text-sm font-bold text-white">{emptyTitle}</p>
          <p className="mt-1 text-xs text-slate-400">{emptyNote}</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[540px] text-left text-xs">
            <thead className="bg-navy-950/90 text-[10px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-3 py-2.5 text-center sm:px-4">Pos</th>
                <th className="px-3 py-2.5 sm:px-4">Team</th>
                <th className="px-2.5 py-2.5 text-center">P</th>
                <th className="px-2.5 py-2.5 text-center">W</th>
                <th className="px-2.5 py-2.5 text-center">L</th>
                <th className="px-2.5 py-2.5 text-center">NR</th>
                <th className="px-2.5 py-2.5 text-center">Pts</th>
                <th className="px-3 py-2.5 text-right sm:px-4">NRR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-800/80">
              {rows.map((row) => (
                <tr
                  key={row.teamId}
                  className={`transition-colors hover:bg-navy-800/45 ${
                    qualifyCount > 0 && row.position <= qualifyCount ? 'bg-live-bright/5' : ''
                  }`}
                >
                  <td className="px-3 py-2.5 text-center font-black text-slate-200 tabular-nums sm:px-4">
                    {row.position}
                  </td>
                  <td className="px-3 py-2.5 sm:px-4">
                    <Link
                      to={`/teams/${row.teamId}`}
                      className="flex min-w-0 items-center gap-2 hover:underline"
                    >
                      <TeamBadge team={row} isFlag={isFlag} />
                      <span className="truncate font-bold text-white">{row.name}</span>
                      <span className="shrink-0 text-[10px] font-semibold text-slate-400">
                        {row.shortName}
                      </span>
                    </Link>
                  </td>
                  <td className="px-2.5 py-2.5 text-center text-slate-200 tabular-nums">{row.played ?? 0}</td>
                  <td className="px-2.5 py-2.5 text-center font-semibold text-emerald-300 tabular-nums">{row.won ?? 0}</td>
                  <td className="px-2.5 py-2.5 text-center text-rose-300 tabular-nums">{row.lost ?? 0}</td>
                  <td className="px-2.5 py-2.5 text-center text-slate-300 tabular-nums">{row.noResult ?? 0}</td>
                  <td className="px-2.5 py-2.5 text-center text-sm font-black text-live-glow tabular-nums">{row.points ?? 0}</td>
                  <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-200 tabular-nums sm:px-4">
                    {row.nrrDisplay || '+0.000'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
});

export default function LeaderboardPage() {
  const { id = 'demo' } = useParams();

  // Overall prediction leaderboard state (across all completed matches & competitions)
  const [leaderboard, setLeaderboard] = useState([]);
  const [completedMatchesCount, setCompletedMatchesCount] = useState(0);
  const [lbLoading, setLbLoading] = useState(true);
  const [lbError, setLbError] = useState('');

  // Independent tournament standings state
  const [iplRows, setIplRows] = useState([]);
  const [iplMeta, setIplMeta] = useState(null);
  const [iplLoading, setIplLoading] = useState(true);
  const [iplError, setIplError] = useState('');

  const [cwcGroupA, setCwcGroupA] = useState([]);
  const [cwcGroupB, setCwcGroupB] = useState([]);
  const [cwcLabel, setCwcLabel] = useState(null);
  const [cwcLoading, setCwcLoading] = useState(true);
  const [cwcError, setCwcError] = useState('');

  const loadOverallLeaderboard = useCallback(async () => {
    try {
      const res = await matchAPI.overallLeaderboard();
      setLeaderboard(Array.isArray(res?.leaderboard) ? res.leaderboard : []);
      setCompletedMatchesCount(Number(res?.completedMatchesCount || 0));
      setLbError('');
    } catch (err) {
      setLbError(err.friendlyMessage || 'Failed to load overall prediction leaderboard.');
    } finally {
      setLbLoading(false);
    }
  }, []);

  const loadIplTable = useCallback(async () => {
    try {
      const res = await iplSimAPI.pointsTable();
      const sorted = sortStandings(Array.isArray(res?.standings) ? res.standings : []);
      setIplRows(sorted);
      setIplMeta(res);
      setIplError('');
    } catch (err) {
      setIplError(err.friendlyMessage || 'Failed to load IPL points table.');
    } finally {
      setIplLoading(false);
    }
  }, []);

  const loadCwcTables = useCallback(async () => {
    try {
      const res = await cwcAPI.standings();
      const st = res?.standings || {};
      setCwcGroupA(sortStandings(Array.isArray(st.groupA) ? st.groupA : []));
      setCwcGroupB(sortStandings(Array.isArray(st.groupB) ? st.groupB : []));
      setCwcLabel(res?.label || null);
      setCwcError('');
    } catch (err) {
      setCwcError(err.friendlyMessage || "Failed to load Men's T20 World Cup points tables.");
    } finally {
      setCwcLoading(false);
    }
  }, []);

  useEffect(() => {
    loadIplTable();
    loadCwcTables();
    loadOverallLeaderboard();
  }, [loadIplTable, loadCwcTables, loadOverallLeaderboard]);

  // Live auto-refresh via existing plain ws server when matches complete or standings update
  useEffect(() => {
    const base = WS_BASE.replace(/^http/, 'ws').replace(/\/$/, '');
    const sockets = [];
    let closed = false;

    const watch = (room, eventTypes, onRefresh) => {
      try {
        const ws = new WebSocket(`${base}/ws?matchId=${room}`);
        sockets.push(ws);
        ws.onmessage = (event) => {
          if (closed) return;
          try {
            const msg = JSON.parse(event.data);
            if (eventTypes.includes(msg?.type)) onRefresh();
          } catch {
            // Ignore malformed frames
          }
        };
      } catch {
        // Optional when WS unavailable
      }
    };

    watch('ipl-2027-sim', ['match_completed', 'points_table_updated'], () => {
      loadIplTable();
      loadOverallLeaderboard();
    });
    watch('cwc-2027-sim', ['match_completed', 'standings_updated'], () => {
      loadCwcTables();
      loadOverallLeaderboard();
    });

    return () => {
      closed = true;
      sockets.forEach((ws) => {
        try {
          ws.close();
        } catch {
          // Ignore
        }
      });
    };
  }, [loadIplTable, loadCwcTables, loadOverallLeaderboard]);

  const refreshAllTables = useCallback(() => {
    loadIplTable();
    loadCwcTables();
    loadOverallLeaderboard();
  }, [loadIplTable, loadCwcTables, loadOverallLeaderboard]);

  const iplSubtitle = useMemo(() => {
    const done = iplMeta?.completedMatchesCount ?? iplMeta?.completedLeagueMatches ?? 0;
    return `${iplRows.length || 0} teams • ${done} completed match${done === 1 ? '' : 'es'} • Top 4 qualify • Win: 2, NR: 1, Loss: 0`;
  }, [iplMeta, iplRows.length]);

  const rankBadge = (rank) => {
    if (rank === 1) return 'bg-amber-400/20 text-amber-300 border-amber-400/50';
    if (rank === 2) return 'bg-slate-300/20 text-slate-200 border-slate-300/50';
    if (rank === 3) return 'bg-orange-400/20 text-orange-300 border-orange-400/50';
    return 'bg-navy-800 text-slate-300 border-navy-600';
  };

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black text-white">
            <Trophy className="h-6 w-6 text-amber-300" aria-hidden="true" />
            Tournament Standings &amp; Leaderboard
          </h1>
          <p className="text-xs text-slate-400">
            Separate live points tables for IPL and Men&apos;s T20 World Cup, plus fan prediction rankings.
          </p>
        </div>
        <button type="button" onClick={refreshAllTables} className="btn-secondary !text-xs">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh All
        </button>
      </div>

      {/* Section 1: IPL Points Table */}
      <section aria-label="IPL Points Table" className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-black text-white">
          <Trophy className="h-5 w-5 text-amber-300" aria-hidden="true" />
          IPL Points Table
        </h2>
        <TournamentPointsTable
          title="IPL 2027 Standings"
          subtitle={iplSubtitle}
          badge={iplMeta?.label || 'SIMULATED – NOT OFFICIAL IPL RESULT'}
          accentClass="border-amber-400/25"
          headerAccent="text-amber-300"
          rows={iplRows}
          loading={iplLoading}
          error={iplError}
          onRetry={loadIplTable}
          qualifyCount={4}
          emptyTitle="No IPL standings available yet."
        />
      </section>

      {/* Section 2: Men's T20 World Cup Points Table (Group A & Group B separate) */}
      <section aria-label="Men's T20 World Cup Points Table" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-black text-white">
            <Globe2 className="h-5 w-5 text-live-glow" aria-hidden="true" />
            Men&apos;s T20 World Cup Points Table
          </h2>
          {cwcLabel && (
            <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[9px] font-bold uppercase text-amber-300">
              {cwcLabel}
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <TournamentPointsTable
            title="Group A"
            subtitle="6 teams • Top 3 + best 4th advance to Super 7"
            accentClass="border-sky-400/35"
            headerAccent="text-sky-300"
            rows={cwcGroupA}
            loading={cwcLoading}
            error={cwcError}
            onRetry={loadCwcTables}
            qualifyCount={3}
            isFlag
            emptyTitle="No Group A standings available yet."
          />
          <TournamentPointsTable
            title="Group B"
            subtitle="6 teams • Top 3 + best 4th advance to Super 7"
            accentClass="border-emerald-400/35"
            headerAccent="text-emerald-300"
            rows={cwcGroupB}
            loading={cwcLoading}
            error={cwcError}
            onRetry={loadCwcTables}
            qualifyCount={3}
            isFlag
            emptyTitle="No Group B standings available yet."
          />
        </div>
      </section>

      {/* Separate Section: Overall Prediction Leaderboard Across All Completed Matches */}
      <section aria-label="Overall Prediction Leaderboard" className="space-y-4 border-t border-navy-800 pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-xl font-black text-white">
              <Award className="h-5 w-5 text-amber-300" aria-hidden="true" />
              Overall Prediction Leaderboard
            </h2>
            <p className="text-xs text-slate-400">
              Combined prediction scores across all completed matches and competitions
              {completedMatchesCount > 0 ? ` (${completedMatchesCount} completed)` : ''} • 10 exact / 3 adjacent / 0 miss
            </p>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={loadOverallLeaderboard} className="btn-secondary !text-xs">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh
            </button>
            <Link to={`/match/${id}/predictions`} className="btn-primary !text-xs">
              <Target className="h-3.5 w-3.5" aria-hidden="true" />
              Make Prediction
            </Link>
          </div>
        </div>

        {lbError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
          >
            <span>{lbError}</span>
            <button
              type="button"
              onClick={loadOverallLeaderboard}
              className="btn-secondary !px-3 !text-xs"
            >
              Retry
            </button>
          </div>
        )}

        {lbLoading && leaderboard.length === 0 ? (
          <LoadingSpinner label="Loading overall prediction leaderboard..." />
        ) : leaderboard.length === 0 ? (
          <EmptyState
            icon={Award}
            title="No Finalized Predictions Yet"
            description="Predictions from completed IPL, Men's T20 World Cup, Test, and other matches appear here once finalized."
            action={
              <Link to={`/match/${id}/predictions`} className="btn-primary">
                Make a Prediction
              </Link>
            }
          />
        ) : (
          <>
            {leaderboard.length >= 1 && (
              <div className="grid gap-4 sm:grid-cols-3">
                {leaderboard.slice(0, 3).map((entry) => (
                  <div
                    key={entry.userId}
                    className={`card flex items-center justify-between p-5 ${
                      entry.rank === 1 ? 'border-amber-400/40 bg-amber-500/5' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${rankBadge(
                          entry.rank
                        )}`}
                      >
                        <Medal className="h-3 w-3" aria-hidden="true" />
                        Rank #{entry.rank}
                      </span>
                      <div className="mt-2 truncate text-lg font-bold text-white">{entry.name}</div>
                      <div className="text-xs text-slate-400">
                        {entry.correctPredictions} / {entry.totalPredictions} exact ({Number(entry.accuracy ?? 0).toFixed(1)}%)
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-3xl font-black text-live-glow tabular-nums">{entry.totalPoints}</div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-400">pts</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="bg-navy-950/80 text-[11px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-4 py-3.5 text-center">Rank</th>
                      <th className="px-4 py-3.5">User Name</th>
                      <th className="px-4 py-3.5 text-right">Total Prediction Points</th>
                      <th className="px-4 py-3.5 text-right">Total Predictions</th>
                      <th className="px-4 py-3.5 text-right">Correct Predictions</th>
                      <th className="px-4 py-3.5 text-right">Accuracy (%)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-navy-800">
                    {leaderboard.map((entry) => (
                      <tr key={entry.userId} className="hover:bg-navy-800/40">
                        <td className="px-4 py-3.5 text-center">
                          <span
                            className={`inline-flex h-7 w-7 items-center justify-center rounded-full border text-xs font-extrabold tabular-nums ${rankBadge(
                              entry.rank
                            )}`}
                          >
                            {entry.rank}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 font-semibold text-white">{entry.name}</td>
                        <td className="px-4 py-3.5 text-right text-base font-black text-live-glow tabular-nums">
                          {entry.totalPoints}
                        </td>
                        <td className="px-4 py-3.5 text-right text-slate-300 tabular-nums">
                          {entry.totalPredictions}
                        </td>
                        <td className="px-4 py-3.5 text-right text-slate-300 tabular-nums">
                          {entry.correctPredictions}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono font-semibold text-sky-300 tabular-nums">
                          {Number(entry.accuracy ?? 0).toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
