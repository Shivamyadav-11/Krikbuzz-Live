import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ListOrdered,
  PlayCircle,
  RefreshCw,
  Trophy,
} from 'lucide-react';
import { iplSimAPI, WS_BASE } from '../api/client';
import LoadingSpinner from '../components/LoadingSpinner';
import EmptyState from '../components/EmptyState';

const SIM_BADGE = 'SIMULATED – NOT AN OFFICIAL IPL MATCH';

const TABS = [
  { id: 'overview', label: 'Overview', icon: Trophy },
  { id: 'live', label: 'Live Match', icon: Activity },
  { id: 'fixtures', label: 'Fixtures & Results', icon: CalendarDays },
  { id: 'points', label: 'Points Table', icon: ListOrdered },
  { id: 'playoffs', label: 'Playoffs', icon: PlayCircle },
];

export default function IplSimulationPage() {
  const [tab, setTab] = useState('overview');
  const [overview, setOverview] = useState(null);
  const [fixtures, setFixtures] = useState([]);
  const [stageFilter, setStageFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('');
  const [matchDetail, setMatchDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadOverview = useCallback(async () => {
    try {
      const ov = await iplSimAPI.overview();
      setOverview(ov);
      if (ov?.liveMatch?.matchId) {
        const md = await iplSimAPI.match(ov.liveMatch.matchId).catch(() => null);
        setMatchDetail(md);
      }
      setError('');
    } catch (err) {
      setError(err.friendlyMessage || 'Failed to load simulated IPL 2027 tournament.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadFixtures = useCallback(async () => {
    try {
      const res = await iplSimAPI.fixtures({ stage: stageFilter, status: statusFilter || undefined });
      setFixtures(res?.fixtures || []);
    } catch {
      // Keep overview error primary
    }
  }, [stageFilter, statusFilter]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    loadFixtures();
  }, [loadFixtures]);

  // Live WebSocket subscription on plain ws /ws?matchId=ipl-2027-sim
  useEffect(() => {
    const wsUrl = WS_BASE.replace(/^http/, 'ws').replace(/\/$/, '') + '/ws?matchId=ipl-2027-sim';
    let socket;
    let closed = false;
    try {
      socket = new WebSocket(wsUrl);
      socket.onmessage = () => {
        if (!closed) {
          loadOverview();
          loadFixtures();
        }
      };
    } catch {
      // WS optional when backend unreachable
    }
    return () => {
      closed = true;
      try {
        socket?.close();
      } catch {
        // Ignore
      }
    };
  }, [loadOverview, loadFixtures]);

  const openMatch = async (matchId) => {
    try {
      const md = await iplSimAPI.match(matchId);
      setMatchDetail(md);
      setTab('live');
    } catch {
      // Ignore if match has not started yet
    }
  };

  if (loading && !overview) return <LoadingSpinner label="Loading IPL 2027 Simulation..." />;

  const pts = overview?.pointsTable || { standings: [], qualifiedTeams: [] };
  const progress = overview?.progress || { totalLeague: 70, completedLeague: 0, totalPlayoffs: 0, completedPlayoffs: 0 };

  return (
    <div className="space-y-6">
      <section className="scoreboard-surface card relative overflow-hidden p-5 sm:p-8">
        <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-amber-500/20 px-3 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-300">
              {SIM_BADGE}
            </span>
            <h1 className="mt-2.5 text-2xl font-black text-white sm:text-4xl">
              IPL 2027 Simulated Tournament
            </h1>
            <p className="mt-1 max-w-2xl text-xs text-slate-300 sm:text-sm">
              Automated 70-match league + 4-match playoffs using all 10 franchises and verified IPL 2027 squads.
              Every delivery is scored ball-by-ball via our cricket scoring engine.
            </p>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl border border-navy-700 bg-navy-950/70 px-3 py-2">
              <div className="text-[10px] uppercase text-slate-400">Status</div>
              <div className="text-xs font-black text-live-glow">{overview?.tournamentStatus || 'IDLE'}</div>
            </div>
            <div className="rounded-xl border border-navy-700 bg-navy-950/70 px-3 py-2">
              <div className="text-[10px] uppercase text-slate-400">League</div>
              <div className="text-sm font-black text-white">
                {progress.completedLeague}/{progress.totalLeague}
              </div>
            </div>
            <div className="rounded-xl border border-navy-700 bg-navy-950/70 px-3 py-2">
              <div className="text-[10px] uppercase text-slate-400">Playoffs</div>
              <div className="text-sm font-black text-amber-300">
                {progress.completedPlayoffs}/{progress.totalPlayoffs || 4}
              </div>
            </div>
          </div>
        </div>
      </section>

      {error && (
        <div role="alert" className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={loadOverview} className="btn-secondary !px-3 !text-xs">
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}

      {overview?.champion && (
        <div className="card border-amber-400/50 bg-amber-500/10 p-5 text-center">
          <div className="text-xs font-bold uppercase tracking-wider text-amber-300">{SIM_BADGE}</div>
          <h2 className="mt-1 text-2xl font-black text-white">
            Champion: {overview.champion.name}
          </h2>
          {overview.runnerUp && (
            <p className="mt-1 text-xs text-slate-300">Runner-up: {overview.runnerUp.name}</p>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="IPL simulation tabs">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition ${
              tab === id
                ? 'bg-live-bright text-navy-950'
                : 'border border-navy-700 bg-navy-900 text-slate-200 hover:border-navy-500'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="card p-5">
            <h2 className="text-sm font-bold uppercase tracking-wider text-live-glow">Current / Next Simulated Match</h2>
            {overview?.liveMatch ? (
              <div className="mt-3 space-y-2">
                <div className="text-xs font-bold text-amber-300">{SIM_BADGE}</div>
                <div className="text-lg font-black text-white">{overview.liveMatch.title}</div>
                <div className="font-mono text-2xl font-black text-live-glow">
                  {overview.liveMatch.score}/{overview.liveMatch.wickets}{' '}
                  <span className="text-sm text-slate-400">({overview.liveMatch.metadata?.oversDisplay || '0.0'} ov)</span>
                </div>
                <button type="button" onClick={() => openMatch(overview.liveMatch.matchId)} className="btn-primary !text-xs">
                  Open Live Scorecard
                </button>
              </div>
            ) : overview?.nextMatch ? (
              <div className="mt-3 space-y-1.5 text-sm">
                <div className="text-xs font-bold text-amber-300">{SIM_BADGE}</div>
                <div className="font-bold text-white">
                  Match {overview.nextMatch.matchNumber} ({overview.nextMatch.stage}): {overview.nextMatch.teamA.name} vs {overview.nextMatch.teamB.name}
                </div>
                <div className="text-xs text-slate-400">
                  {overview.nextMatch.venue}, {overview.nextMatch.city}
                </div>
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-400">All scheduled matches completed.</p>
            )}
          </section>

          <section className="card p-5">
            <h2 className="text-sm font-bold uppercase tracking-wider text-amber-300">Orange &amp; Purple Cap Leaders</h2>
            <div className="mt-3 grid gap-4 sm:grid-cols-2 text-xs">
              <div>
                <div className="mb-1.5 font-bold text-white">Orange Cap (Runs)</div>
                {(overview?.orangeCap || []).length === 0 ? (
                  <p className="text-slate-400">Stats populate after matches complete.</p>
                ) : (
                  overview.orangeCap.map((p) => (
                    <div key={p.name} className="flex justify-between py-0.5 text-slate-200">
                      <span className="truncate">{p.name}</span>
                      <strong className="font-mono text-amber-300">{p.runs}</strong>
                    </div>
                  ))
                )}
              </div>
              <div>
                <div className="mb-1.5 font-bold text-white">Purple Cap (Wickets)</div>
                {(overview?.purpleCap || []).length === 0 ? (
                  <p className="text-slate-400">Stats populate after matches complete.</p>
                ) : (
                  overview.purpleCap.map((p) => (
                    <div key={p.name} className="flex justify-between py-0.5 text-slate-200">
                      <span className="truncate">{p.name}</span>
                      <strong className="font-mono text-violet-300">{p.wickets}</strong>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {tab === 'live' && (
        matchDetail?.match ? (
          <div className="space-y-4">
            <section className="card p-5">
              <div className="text-[10px] font-black uppercase text-amber-300">{SIM_BADGE}</div>
              <h2 className="mt-1 text-xl font-black text-white">{matchDetail.match.title}</h2>
              <div className="mt-2 font-mono text-3xl font-black text-live-glow">
                {matchDetail.match.score}/{matchDetail.match.wickets} ({matchDetail.match.metadata?.oversDisplay || '0.0'} ov)
              </div>
              {matchDetail.match.metadata?.result?.description && (
                <div className="mt-2 text-sm font-bold text-emerald-300">
                  {matchDetail.match.metadata.result.description}
                </div>
              )}
            </section>
            <section className="card p-5">
              <h3 className="mb-3 text-sm font-bold text-white">Recent Deliveries</h3>
              <div className="space-y-2 text-xs">
                {(matchDetail.recentBalls || []).map((b) => (
                  <div key={b.seq} className="flex justify-between gap-2 rounded-lg bg-navy-950/70 px-3 py-2">
                    <span className="font-mono text-slate-400">{b.displayOver}</span>
                    <span className="flex-1 text-slate-200">{b.commentary}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        ) : (
          <EmptyState
            icon={Activity}
            title="No Live Simulated Match"
            description="Start the IPL 2027 simulated tournament from the Admin Dashboard or select a completed match from Fixtures & Results."
          />
        )
      )}

      {tab === 'fixtures' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {['all', 'league', 'playoffs'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStageFilter(st)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold capitalize ${
                  stageFilter === st ? 'bg-live-bright text-navy-950' : 'bg-navy-900 text-slate-300'
                }`}
              >
                {st}
              </button>
            ))}
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="input-field !w-auto !py-1.5 !text-xs"
              aria-label="Filter simulated fixture status"
            >
              <option value="">All Statuses</option>
              <option value="SCHEDULED">Scheduled</option>
              <option value="LIVE">Live</option>
              <option value="COMPLETED">Completed</option>
            </select>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {fixtures.map((fx) => (
              <article key={fx.matchId} className="card p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-amber-300">
                    M{fx.matchNumber} • {fx.stage} • SIMULATED
                  </span>
                  <span className="rounded-full bg-navy-800 px-2 py-0.5 text-[10px] font-bold text-slate-200">
                    {fx.status}
                  </span>
                </div>
                <div className="mt-2 text-sm font-black text-white">
                  {fx.teamA.name} vs {fx.teamB.name}
                </div>
                {fx.currentScore?.summary && (
                  <div className="mt-1 font-mono text-[11px] text-live-glow">{fx.currentScore.summary}</div>
                )}
                {fx.result?.description && (
                  <div className="mt-1 font-semibold text-emerald-300">{fx.result.description}</div>
                )}
                <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                  <span>{fx.venue}, {fx.city}</span>
                  {(fx.status === 'LIVE' || fx.status === 'COMPLETED') && (
                    <button type="button" onClick={() => openMatch(fx.matchId)} className="font-semibold text-live-glow hover:underline">
                      Scorecard
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {tab === 'points' && (
        <section className="card overflow-hidden">
          <div className="border-b border-navy-700 px-5 py-3 text-xs font-bold uppercase text-amber-300">
            {SIM_BADGE} — League Standings (Top 4 Qualify)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="bg-navy-950/90 text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-3 text-center">Pos</th>
                  <th className="px-4 py-3">Team</th>
                  <th className="px-2 py-3 text-center">P</th>
                  <th className="px-2 py-3 text-center">W</th>
                  <th className="px-2 py-3 text-center">L</th>
                  <th className="px-2 py-3 text-center">NR</th>
                  <th className="px-2 py-3 text-center">Pts</th>
                  <th className="px-3 py-3 text-right">NRR</th>
                  <th className="px-4 py-3">Form</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {(pts.standings || []).map((row) => (
                  <tr key={row.teamId} className={row.playoffZone ? 'bg-live-bright/5' : ''}>
                    <td className="px-4 py-3 text-center font-black text-white">{row.position}</td>
                    <td className="px-4 py-3 font-bold text-white">
                      {row.name}
                      {row.qualified && (
                        <span className="ml-2 rounded bg-live-bright/20 px-1.5 py-0.5 text-[9px] font-black text-live-glow">
                          Q
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-3 text-center">{row.played}</td>
                    <td className="px-2 py-3 text-center font-semibold text-emerald-300">{row.won}</td>
                    <td className="px-2 py-3 text-center text-rose-300">{row.lost}</td>
                    <td className="px-2 py-3 text-center">{row.noResult}</td>
                    <td className="px-2 py-3 text-center text-sm font-black text-live-glow">{row.points}</td>
                    <td className="px-3 py-3 text-right font-mono">{row.nrrDisplay}</td>
                    <td className="px-4 py-3 font-mono text-[10px] text-slate-300">
                      {(row.recentForm || []).join(' ') || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'playoffs' && (
        overview?.playoffs?.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2">
            {overview.playoffs.map((fx) => (
              <article key={fx.matchId} className="card p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black uppercase text-live-glow">{fx.stage}</span>
                  <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                    SIMULATED
                  </span>
                </div>
                <div className="mt-2 text-lg font-black text-white">
                  {fx.teamA.name} vs {fx.teamB.name}
                </div>
                {fx.currentScore?.summary && (
                  <div className="mt-1 font-mono text-xs text-live-glow">{fx.currentScore.summary}</div>
                )}
                {fx.result?.description && (
                  <div className="mt-2 flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    {fx.result.description}
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={PlayCircle}
            title="Playoffs Not Generated Yet"
            description="Qualifier 1, Eliminator, Qualifier 2, and Final are generated automatically after all 70 simulated league matches finish."
          />
        )
      )}
    </div>
  );
}
