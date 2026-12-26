import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ClipboardList, Sparkles, WifiOff } from 'lucide-react';
import { useMatch } from '../context/MatchContext';
import ScorecardTable from '../components/ScorecardTable';
import EmptyState from '../components/EmptyState';
import { ScoreboardSkeleton, TableSkeleton } from '../components/SkeletonLoader';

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

  if (loading && !scorecard) {
    return (
      <div className="space-y-5">
        <ScoreboardSkeleton />
        <TableSkeleton rows={6} />
      </div>
    );
  }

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
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Live Match
          </Link>
          <h1 className="flex items-center gap-2 text-2xl font-black text-white">
            <ClipboardList className="h-6 w-6 text-live-glow" aria-hidden="true" />
            Full Scorecard
          </h1>
          {match && (
            <p className="text-xs text-slate-300">
              {match.title} • Computed directly from stored MongoDB deliveries
            </p>
          )}
        </div>

        {inningsList.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {inningsList.map((inn) => (
              <button
                key={inn.innings}
                type="button"
                onClick={() => setSelectedInnings(inn.innings)}
                className={
                  activeInn?.innings === inn.innings ? 'tab-pill-active' : 'tab-pill-idle'
                }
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
          <button type="button" onClick={reloadMatch} className="btn-secondary !min-h-[40px] !px-3 !text-xs">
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
          <button type="button" onClick={reloadMatch} className="btn-secondary !min-h-[40px] !px-3 !text-xs">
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
          {summary && (
            <div className="card border-live-bright/30 p-5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-live-glow">
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                Innings {summary.innings} Summary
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

          <ScorecardTable innings={activeInn} />
        </>
      )}
    </div>
  );
}
