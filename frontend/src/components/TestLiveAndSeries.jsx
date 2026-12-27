import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  LayoutDashboard,
  MapPin,
  RefreshCw,
  Shield,
  Sparkles,
} from 'lucide-react';
import { testSimAPI, WS_BASE } from '../api/client';
import LoadingSpinner from './LoadingSpinner';
import EmptyState from './EmptyState';

const SIM_BADGE = "SIMULATED – MEN'S TEST CRICKET (NOT OFFICIAL ICC RESULT)";

const TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'live', label: 'Live Match & Scorecard', icon: Activity },
  { id: 'series', label: 'Series & Schedule', icon: CalendarDays },
  { id: 'results', label: 'Results', icon: CheckCircle2 },
];

function formatDateRange(startIso, endIso) {
  if (!startIso) return 'Dates TBA';
  const fmt = new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const s = new Date(startIso);
  if (Number.isNaN(s.getTime())) return 'Dates TBA';
  if (!endIso) return fmt.format(s);
  const e = new Date(endIso);
  return Number.isNaN(e.getTime()) ? fmt.format(s) : `${fmt.format(s)} – ${fmt.format(e)}`;
}

const TeamFlag = memo(function TeamFlag({ team }) {
  if (team?.logoUrl) {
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
    <span className="flex h-5 w-8 shrink-0 items-center justify-center rounded bg-navy-800 text-[10px] font-black text-slate-200">
      {team?.shortName || 'TBA'}
    </span>
  );
});

const FullInningsCard = memo(function FullInningsCard({ inn }) {
  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 bg-navy-950/70 px-4 py-2.5">
        <div className="text-sm font-black text-white">
          {inn.label}: {inn.battingTeam}
        </div>
        <div className="font-mono text-sm font-black text-live-glow tabular-nums">
          {inn.scoreDisplay}{' '}
          <span className="text-xs font-medium text-slate-400">({inn.oversDisplay} ov • RR {inn.runRate})</span>
        </div>
      </div>

      {/* Batting */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[460px] text-left text-xs">
          <thead className="bg-navy-950/50 text-[10px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-4 py-2">Batter</th>
              <th className="px-2 py-2">Status</th>
              <th className="px-2 py-2 text-right">R</th>
              <th className="px-2 py-2 text-right">B</th>
              <th className="px-2 py-2 text-right">4s</th>
              <th className="px-2 py-2 text-right">6s</th>
              <th className="px-4 py-2 text-right">SR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-navy-800/70">
            {(inn.batting || []).map((b) => (
              <tr key={b.name}>
                <td className="px-4 py-2 font-bold text-white">{b.name}</td>
                <td className="px-2 py-2 text-slate-400">{b.isOut ? b.status : 'not out'}</td>
                <td className="px-2 py-2 text-right font-mono font-bold text-white tabular-nums">{b.runs}</td>
                <td className="px-2 py-2 text-right font-mono text-slate-300 tabular-nums">{b.balls}</td>
                <td className="px-2 py-2 text-right font-mono text-slate-300 tabular-nums">{b.fours}</td>
                <td className="px-2 py-2 text-right font-mono text-slate-300 tabular-nums">{b.sixes}</td>
                <td className="px-4 py-2 text-right font-mono text-slate-300 tabular-nums">{b.strikeRate}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Extras & Fall of Wickets */}
      <div className="space-y-1 border-t border-navy-800 bg-navy-950/40 px-4 py-2 text-[11px] text-slate-300">
        <div>
          <span className="font-bold text-slate-400">Extras:</span> {inn.extras?.total || 0}{' '}
          (wd {inn.extras?.wides || 0}, nb {inn.extras?.noBalls || 0}, b {inn.extras?.byes || 0}, lb {inn.extras?.legByes || 0})
        </div>
        {inn.fallOfWickets?.length > 0 && (
          <div>
            <span className="font-bold text-slate-400">Fall of Wickets:</span>{' '}
            {inn.fallOfWickets.map((f) => `${f.wicket}-${f.score} (${f.batter}, ${f.over} ov)`).join(', ')}
          </div>
        )}
      </div>

      {/* Bowling */}
      {inn.bowling?.length > 0 && (
        <div className="overflow-x-auto border-t border-navy-800">
          <table className="w-full min-w-[420px] text-left text-xs">
            <thead className="bg-navy-950/50 text-[10px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-2">Bowler</th>
                <th className="px-2 py-2 text-right">O</th>
                <th className="px-2 py-2 text-right">R</th>
                <th className="px-2 py-2 text-right">W</th>
                <th className="px-4 py-2 text-right">Econ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-800/70">
              {inn.bowling.map((bw) => (
                <tr key={bw.name}>
                  <td className="px-4 py-2 font-bold text-white">{bw.name}</td>
                  <td className="px-2 py-2 text-right font-mono text-slate-300 tabular-nums">{bw.overs}</td>
                  <td className="px-2 py-2 text-right font-mono text-slate-300 tabular-nums">{bw.runs}</td>
                  <td className="px-2 py-2 text-right font-mono font-bold text-live-glow tabular-nums">{bw.wickets}</td>
                  <td className="px-4 py-2 text-right font-mono text-slate-300 tabular-nums">{bw.economy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
});

const LiveTestBanner = memo(function LiveTestBanner({ detail }) {
  if (!detail) {
    return (
      <EmptyState
        icon={Shield}
        title="No Men's Test match is currently live."
        description="The sequential Test series scheduler runs automatically on the isolated local simulation database."
      />
    );
  }
  const latestBall = detail.recentBalls?.[0] || null;
  const scores = detail.currentScore?.scores || [];
  return (
    <article className="card space-y-4 border-emerald-400/40 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-live-bright/20 px-2.5 py-0.5 text-[10px] font-black uppercase text-live-glow">
            <span className="h-1.5 w-1.5 rounded-full bg-live-bright animate-pulse-live" />
            LIVE TEST
          </span>
          <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-bold uppercase text-sky-300">
            Day {detail.day} • {detail.session}
          </span>
          {detail.followOn && (
            <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-bold uppercase text-amber-300">
              Follow-on
            </span>
          )}
          <span className="text-xs font-bold text-slate-300">
            {detail.seriesName} • {detail.matchNumber}
          </span>
        </div>
        <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[9px] font-black uppercase text-amber-300">
          {SIM_BADGE}
        </span>
      </div>

      {/* Match Header + All Innings Scores */}
      <div className="rounded-xl border border-navy-700 bg-navy-950/75 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <TeamFlag team={detail.teamA} />
            <span className="text-base font-black text-white">{detail.teamA?.name}</span>
          </div>
          <span className="text-xs font-bold uppercase text-slate-500">vs</span>
          <div className="flex items-center gap-2.5">
            <TeamFlag team={detail.teamB} />
            <span className="text-base font-black text-white">{detail.teamB?.name}</span>
          </div>
        </div>
        <div className="mt-3 grid gap-2 border-t border-navy-800 pt-3 sm:grid-cols-2">
          {scores.map((inn) => (
            <div key={inn.innings} className="flex items-center justify-between gap-2 rounded-lg bg-navy-900/70 px-3 py-2 text-xs">
              <span className="font-semibold text-slate-300">{inn.label} • {inn.battingTeam}</span>
              <span className="font-mono text-sm font-black text-live-glow tabular-nums">
                {inn.scoreDisplay}{' '}
                <span className="text-[11px] font-medium text-slate-400">({inn.oversDisplay})</span>
              </span>
            </div>
          ))}
        </div>
      </div>

      {detail.statusText && (
        <div className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-300">
          {detail.statusText}
        </div>
      )}

      {/* Current Batters & Bowler */}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-navy-700 bg-navy-950/60 p-3 text-xs">
          <div className="mb-1.5 text-[10px] font-bold uppercase text-slate-400">Current Batters</div>
          {(detail.currentBatters || []).map((b) => (
            <div key={b.name} className="flex items-center justify-between py-1">
              <span className="font-bold text-white">{b.name}</span>
              <span className="font-mono tabular-nums text-slate-200">
                {b.runs} ({b.balls}) • {b.fours}×4 {b.sixes}×6
              </span>
            </div>
          ))}
        </div>
        <div className="rounded-xl border border-navy-700 bg-navy-950/60 p-3 text-xs">
          <div className="mb-1.5 text-[10px] font-bold uppercase text-slate-400">Current Bowler</div>
          {detail.currentBowler ? (
            <div className="flex items-center justify-between py-1">
              <span className="font-bold text-white">{detail.currentBowler.name}</span>
              <span className="font-mono tabular-nums text-slate-200">
                {detail.currentBowler.overs}-{detail.currentBowler.runs}-{detail.currentBowler.wickets} (E {detail.currentBowler.economy})
              </span>
            </div>
          ) : (
            <span className="text-slate-500">—</span>
          )}
        </div>
      </div>

      {latestBall && (
        <div className="rounded-xl border border-navy-700 bg-navy-950/70 p-3 text-xs">
          <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase text-live-glow">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Latest • Inn {latestBall.innings} • {latestBall.displayOver} ov
          </div>
          <p className="text-slate-200">{latestBall.commentary}</p>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Link to={`/match/${encodeURIComponent(detail.matchId)}`} className="btn-primary !text-xs">
          <Activity className="h-4 w-4" aria-hidden="true" />
          Open Match Centre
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

export default function TestLiveAndSeries() {
  const [tab, setTab] = useState('overview');
  const [overview, setOverview] = useState(null);
  const [fixtures, setFixtures] = useState([]);
  const [selectedMatchId, setSelectedMatchId] = useState(null);
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadOverviewOnly = useCallback(async () => {
    try {
      const ov = await testSimAPI.overview();
      setOverview(ov);
    } catch {
      // Keep smooth view
    }
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [ov, fx] = await Promise.all([
        testSimAPI.overview(),
        testSimAPI.fixtures({ seriesId: 'all' }),
      ]);
      setOverview(ov);
      setFixtures(Array.isArray(fx?.fixtures) ? fx.fixtures : []);
      setError('');
    } catch (err) {
      setError(err.friendlyMessage || "Failed to load Men's Test Cricket simulation data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!selectedMatchId) {
      setSelectedDetail(null);
      return;
    }
    testSimAPI.match(selectedMatchId).then(setSelectedDetail).catch(() => setSelectedDetail(null));
  }, [selectedMatchId]);

  // Smooth incremental WS updates on test-2027-sim channel
  useEffect(() => {
    const wsUrl = WS_BASE.replace(/^http/, 'ws').replace(/\/$/, '') + '/ws?matchId=test-2027-sim';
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
          if (msg?.type === 'match_started' || msg?.type === 'match_completed' || msg?.type === 'tournament_status') {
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

  const seriesList = overview?.series || [];
  const liveDetail = overview?.liveMatchDetail || null;
  const completedFixtures = useMemo(() => fixtures.filter((f) => f.status === 'COMPLETED').reverse(), [fixtures]);
  const prog = overview?.progress || { totalMatches: 16, completedMatches: 0, liveMatches: 0, totalSeries: 5 };

  if (loading && !overview) return <LoadingSpinner label="Loading Men's Test Cricket..." />;

  const scorecardDetail = selectedDetail || liveDetail;

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="card space-y-3 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-0.5 text-[10px] font-bold uppercase text-emerald-300">
                <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                5-Day Test • 4 Innings • Follow-on &amp; Declarations
              </span>
              <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-black uppercase text-amber-300">
                {SIM_BADGE}
              </span>
            </div>
            <h2 className="mt-2 text-2xl font-black text-white sm:text-3xl">
              Men&apos;s International Test Cricket
            </h2>
            <p className="mt-1 text-xs text-slate-300 sm:text-sm">
              {prog.totalSeries} Test Series • {prog.totalMatches} Matches • India, Australia, England, South Africa, New Zealand, Pakistan, Sri Lanka, Bangladesh &amp; West Indies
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
      </section>

      {error && (
        <div role="alert" className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <span className="flex items-center gap-2"><AlertCircle className="h-4 w-4" />{error}</span>
          <button type="button" onClick={loadAll} className="btn-secondary !px-3 !text-xs"><RefreshCw className="h-3.5 w-3.5" />Retry</button>
        </div>
      )}

      {/* Tabs */}
      <div role="tablist" aria-label="Test Cricket sections" className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={tab === id}
            onClick={() => { setTab(id); if (id === 'live') setSelectedMatchId(null); }}
            className={tab === id ? 'tab-pill-active' : 'tab-pill-idle'}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="space-y-6">
          <LiveTestBanner detail={liveDetail} />
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {seriesList.map((s) => (
              <div key={s.seriesId} className="card space-y-2.5 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="text-xs font-black text-white">{s.seriesName}</div>
                  <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-300">
                    {s.officialDateVerified ? 'Official Series' : 'Simulated Dev'}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-200">
                  <TeamFlag team={s.teamA} />
                  <span className="font-bold">{s.teamA?.shortName}</span>
                  <span className="text-slate-500">vs</span>
                  <TeamFlag team={s.teamB} />
                  <span className="font-bold">{s.teamB?.shortName}</span>
                </div>
                <div className="text-[11px] font-semibold text-emerald-300">{s.statusLine}</div>
                <div className="text-[10px] text-slate-400">
                  {s.completedMatches}/{s.totalMatches} completed • Draws: {s.draws} • Ties: {s.ties}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'live' && (
        <div className="space-y-4">
          {scorecardDetail ? (
            <>
              <LiveTestBanner detail={scorecardDetail} />
              {(scorecardDetail.innings || []).map((inn) => (
                <FullInningsCard key={inn.innings} inn={inn} />
              ))}
            </>
          ) : (
            <LiveTestBanner detail={null} />
          )}
        </div>
      )}

      {tab === 'series' && (
        <div className="space-y-6">
          {seriesList.map((s) => {
            const sFixtures = fixtures.filter((f) => f.seriesId === s.seriesId);
            return (
              <section key={s.seriesId} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 pb-2">
                  <div>
                    <h3 className="text-base font-black text-white">{s.seriesName}</h3>
                    <p className="text-[11px] text-emerald-300">{s.statusLine}</p>
                  </div>
                  <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[9px] font-bold uppercase text-amber-300">
                    {s.officialDateVerified ? 'Official Dates • Simulated Scores' : 'Simulated Dev Schedule'}
                  </span>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  {sFixtures.map((fx) => (
                    <article
                      key={fx.matchId}
                      className={`card space-y-2.5 p-4 ${fx.status === 'LIVE' ? 'border-emerald-400/50 bg-emerald-500/5' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black uppercase text-live-glow">{fx.matchNumber}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            fx.status === 'LIVE'
                              ? 'bg-live-bright/20 text-live-glow'
                              : fx.status === 'COMPLETED'
                                ? 'bg-slate-600/30 text-slate-200'
                                : 'bg-sky-500/15 text-sky-300'
                          }`}
                        >
                          {fx.status === 'SCHEDULED' ? 'UPCOMING' : fx.status}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs font-bold text-white">
                        <span className="flex items-center gap-2"><TeamFlag team={fx.teamA} />{fx.teamA.name}</span>
                        <span className="text-slate-500">vs</span>
                        <span className="flex items-center gap-2"><TeamFlag team={fx.teamB} />{fx.teamB.name}</span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                        <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" />{fx.venue}, {fx.city}</span>
                        <span>{formatDateRange(fx.scheduledAt, fx.endDateUtc)}</span>
                      </div>
                      {fx.result?.description && (
                        <div className="rounded bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300">
                          {fx.result.description}
                        </div>
                      )}
                      {(fx.status === 'LIVE' || fx.status === 'COMPLETED') && (
                        <button
                          type="button"
                          onClick={() => { setSelectedMatchId(fx.matchId); setTab('live'); }}
                          className="btn-secondary !min-h-[34px] !px-2.5 !text-[11px]"
                        >
                          <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                          View Full Scorecard
                        </button>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {tab === 'results' && (
        completedFixtures.length > 0 ? (
          <div className="grid gap-3 md:grid-cols-2">
            {completedFixtures.map((fx) => (
              <article key={fx.matchId} className="card space-y-2 p-4">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-live-glow">{fx.seriesName} • {fx.matchNumber}</span>
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-300">SIMULATED</span>
                </div>
                <div className="text-sm font-black text-white">{fx.result?.description}</div>
                {fx.currentScore?.summary && (
                  <div className="text-[11px] text-slate-300">{fx.currentScore.summary}</div>
                )}
                <button
                  type="button"
                  onClick={() => { setSelectedMatchId(fx.matchId); setTab('live'); }}
                  className="btn-secondary !min-h-[34px] !px-2.5 !text-[11px]"
                >
                  <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                  View 4-Innings Scorecard
                </button>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={CheckCircle2}
            title="No completed Test matches yet."
            description="Completed Test results with exact margins, draws, and ties appear here automatically."
          />
        )
      )}
    </div>
  );
}
