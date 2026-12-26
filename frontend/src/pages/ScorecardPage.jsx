import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ClipboardList, Sparkles, WifiOff } from 'lucide-react';
import { useMatch } from '../context/MatchContext';
import LoadingSpinner from '../components/LoadingSpinner';
import EmptyState from '../components/EmptyState';

export default function ScorecardPage() {
  const { id = 'demo' } = useParams();
  const {
    activeMatchId,
    setActiveMatchId,
    match,
    scorecard,
    inningsSummaries,
    loading,
    error,
    isOffline,
    offlineUpdatedAt,
    lastUpdatedAt,
    reloadMatch,
  } = useMatch();
  const [selectedInnings, setSelectedInnings] = useState(1);

  useEffect(() => {
    if (id && id !== activeMatchId) setActiveMatchId(id);
  }, [id, activeMatchId, setActiveMatchId]);

  useEffect(() => {
    if (scorecard?.innings?.length > 0) {
      setSelectedInnings(match?.currentInnings || scorecard.innings[scorecard.innings.length - 1].innings);
    }
  }, [scorecard?.innings?.length, match?.currentInnings]);

  if (loading && !scorecard) return <LoadingSpinner label="Calculating full scorecard..." />;

  const inningsList = scorecard?.innings || [];
  const activeInn = inningsList.find((i) => i.innings === selectedInnings) || inningsList[0];
  const summary = inningsSummaries.find((s) => s.innings === activeInn?.innings);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            to={`/match/${id}`}
            className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold text-live-glow hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Live Match
          </Link>
          <h1 className="flex items-center gap-2 text-2xl font-black text-white">
            <ClipboardList className="h-6 w-6 text-live-glow" />
            Full Scorecard
          </h1>
          {match && (
            <p className="text-xs text-slate-400">
              {match.title} • Computed directly from stored MongoDB deliveries
            </p>
          )}
        </div>

        {inningsList.length > 0 && (
          <div className="flex rounded-xl border border-navy-600 bg-navy-900 p-1">
            {inningsList.map((inn) => (
              <button
                key={inn.innings}
                type="button"
                onClick={() => setSelectedInnings(inn.innings)}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                  activeInn?.innings === inn.innings
                    ? 'bg-live-bright text-navy-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {inn.battingTeam} ({inn.runs}/{inn.wickets})
              </button>
            ))}
          </div>
        )}
      </div>

      {isOffline && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
        >
          <span className="flex items-center gap-2 font-semibold">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            offline, last updated at{' '}
            {offlineUpdatedAt || lastUpdatedAt
              ? new Date(offlineUpdatedAt || lastUpdatedAt).toLocaleString()
              : 'unknown time'}
          </span>
          <button type="button" onClick={reloadMatch} className="btn-secondary !px-3 !text-xs">
            Retry
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button type="button" onClick={reloadMatch} className="btn-secondary !px-3 !text-xs">
            Retry
          </button>
        </div>
      )}

      {!activeInn ? (
        <EmptyState
          icon={ClipboardList}
          title="No Scorecard Yet"
          description="Deliveries haven't been bowled yet for this match. Wait a few seconds for the live simulator."
          action={
            <button type="button" onClick={reloadMatch} className="btn-secondary">
              Retry
            </button>
          }
        />
      ) : (
        <>
          <div className="card flex flex-wrap items-center justify-between gap-4 p-5">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-live-glow">
                Innings {activeInn.innings} • {activeInn.battingTeam}
              </div>
              <div className="mt-1 text-3xl font-black text-white">
                {activeInn.runs}/{activeInn.wickets}{' '}
                <span className="text-lg font-semibold text-slate-400">
                  ({activeInn.oversDisplay} ov)
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-3 text-xs">
              <div className="rounded-xl bg-navy-950/70 px-3.5 py-2">
                <div className="text-slate-400">Run Rate</div>
                <div className="font-bold text-white">{activeInn.runRate}</div>
              </div>
              <div className="rounded-xl bg-navy-950/70 px-3.5 py-2">
                <div className="text-slate-400">Extras</div>
                <div className="font-bold text-white">{activeInn.extras?.total ?? 0}</div>
              </div>
              <div className="rounded-xl bg-navy-950/70 px-3.5 py-2">
                <div className="text-slate-400">4s / 6s</div>
                <div className="font-bold text-white">
                  {activeInn.fours ?? 0} / {activeInn.sixes ?? 0}
                </div>
              </div>
            </div>
          </div>

          {summary && (
            <div className="card border-live-bright/30 p-5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-live-glow">
                <Sparkles className="h-4 w-4" />
                Innings {summary.innings} AI Summary
              </div>
              <p className="mt-2 text-sm text-slate-200">{summary.summary}</p>
              <ul className="mt-3 grid gap-2 sm:grid-cols-3">
                {(summary.highlights || []).map((h, i) => (
                  <li
                    key={i}
                    className="rounded-xl border border-navy-600 bg-navy-950/60 p-3 text-xs text-slate-300"
                  >
                    <span className="font-bold text-live-glow">Highlight {i + 1}:</span> {h}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="card overflow-hidden">
            <div className="border-b border-navy-700 px-5 py-3.5">
              <h2 className="text-sm font-bold text-white">Batting</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] text-left text-sm">
                <thead className="bg-navy-950/70 text-[11px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-5 py-3">Batter</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3 text-right">R</th>
                    <th className="px-3 py-3 text-right">B</th>
                    <th className="px-3 py-3 text-right">4s</th>
                    <th className="px-3 py-3 text-right">6s</th>
                    <th className="px-5 py-3 text-right">SR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-800">
                  {(activeInn.batting || []).map((bat) => (
                    <tr key={bat.name} className="hover:bg-navy-800/40">
                      <td className="px-5 py-3 font-semibold text-white">
                        {bat.name}
                        {bat.onStrike && <span className="ml-1 text-live-glow">*</span>}
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-400">{bat.status}</td>
                      <td className="px-3 py-3 text-right font-bold text-white">{bat.runs}</td>
                      <td className="px-3 py-3 text-right text-slate-300">{bat.balls}</td>
                      <td className="px-3 py-3 text-right text-slate-300">{bat.fours}</td>
                      <td className="px-3 py-3 text-right text-slate-300">{bat.sixes}</td>
                      <td className="px-5 py-3 text-right text-slate-300">{bat.strikeRate}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-navy-700 bg-navy-950/50 px-5 py-3 text-xs text-slate-400">
              <span>
                Extras: <strong className="text-white">{activeInn.extras?.total ?? 0}</strong> (Wd{' '}
                {activeInn.extras?.wides ?? 0}, Nb {activeInn.extras?.noBalls ?? 0}, B{' '}
                {activeInn.extras?.byes ?? 0}, Lb {activeInn.extras?.legByes ?? 0})
              </span>
              <span>
                Total: <strong className="text-white">{activeInn.runs}/{activeInn.wickets}</strong>{' '}
                ({activeInn.oversDisplay} ov, CRR {activeInn.runRate})
              </span>
            </div>
          </div>

          <div className="card overflow-hidden">
            <div className="border-b border-navy-700 px-5 py-3.5">
              <h2 className="text-sm font-bold text-white">Bowling</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px] text-left text-sm">
                <thead className="bg-navy-950/70 text-[11px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-5 py-3">Bowler</th>
                    <th className="px-3 py-3 text-right">O</th>
                    <th className="px-3 py-3 text-right">R</th>
                    <th className="px-3 py-3 text-right">W</th>
                    <th className="px-3 py-3 text-right">Wd</th>
                    <th className="px-3 py-3 text-right">Nb</th>
                    <th className="px-5 py-3 text-right">Econ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-800">
                  {(activeInn.bowling || []).map((bw) => (
                    <tr key={bw.name} className="hover:bg-navy-800/40">
                      <td className="px-5 py-3 font-semibold text-white">{bw.name}</td>
                      <td className="px-3 py-3 text-right text-slate-300">{bw.overs}</td>
                      <td className="px-3 py-3 text-right text-slate-300">{bw.runs}</td>
                      <td className="px-3 py-3 text-right font-bold text-live-glow">{bw.wickets}</td>
                      <td className="px-3 py-3 text-right text-slate-400">{bw.wides}</td>
                      <td className="px-3 py-3 text-right text-slate-400">{bw.noBalls}</td>
                      <td className="px-5 py-3 text-right text-slate-300">{bw.economy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {activeInn.fallOfWickets?.length > 0 && (
            <div className="card p-5">
              <h2 className="mb-3 text-sm font-bold text-white">Fall of Wickets</h2>
              <div className="flex flex-wrap gap-2">
                {activeInn.fallOfWickets.map((fow) => (
                  <div
                    key={fow.wicketNumber}
                    className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200"
                  >
                    <span className="font-bold">
                      {fow.wicketNumber}-{fow.score}
                    </span>{' '}
                    ({fow.batsman}, {fow.over} ov)
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
