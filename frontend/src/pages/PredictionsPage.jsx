import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2, Lock, LogIn, Target, Trophy, AlertCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useMatch } from '../context/MatchContext';
import { matchAPI } from '../api/client';
import LoadingSpinner from '../components/LoadingSpinner';

const BUCKETS = [
  { id: '0-5', label: '0–5 runs', desc: 'Quiet / tight over' },
  { id: '6-10', label: '6–10 runs', desc: 'Balanced scoring over' },
  { id: '11+', label: '11+ runs', desc: 'Big hitting over' },
];

export default function PredictionsPage() {
  const { id = 'demo' } = useParams();
  const { isAuthenticated } = useAuth();
  const { activeMatchId, setActiveMatchId, match, balls, refreshLeaderboard } = useMatch();

  const [predictions, setPredictions] = useState([]);
  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [targetOver, setTargetOver] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  useEffect(() => {
    if (id && id !== activeMatchId) setActiveMatchId(id);
  }, [id, activeMatchId, setActiveMatchId]);

  const currentCycle = match?.cycle || match?.metadata?.cycle || 1;
  const currentInnings = match?.currentInnings || 1;
  const maxOvers = match?.metadata?.maxOvers || 20;

  // Determine atomic locked over from Match state OR recorded current-cycle balls
  const matchLockedOver =
    match?.lockedOver &&
    Number(match.lockedOver.cycle || 1) === currentCycle &&
    Number(match.lockedOver.innings || 1) === currentInnings
      ? Number(match.lockedOver.over || 0)
      : 0;
  const ballLockedOver = balls
    .filter((b) => b.innings === currentInnings && Number(b.cycle || 1) === currentCycle)
    .reduce((max, b) => Math.max(max, Number(b.over || 0)), 0);
  const lockedOver = Math.max(matchLockedOver, ballLockedOver);
  // ONLY the single next unstarted over is open!
  const nextOpenOver = lockedOver + 1;

  useEffect(() => {
    if (nextOpenOver <= maxOvers) {
      setTargetOver(nextOpenOver);
    }
  }, [nextOpenOver, maxOvers, currentInnings, currentCycle]);

  const loadPredictions = useCallback(async () => {
    if (!isAuthenticated) {
      setPredictions([]);
      return;
    }
    setLoading(true);
    setLoadError('');
    try {
      const data = await matchAPI.predictions(id);
      setPredictions(Array.isArray(data?.predictions) ? data.predictions : []);
    } catch (err) {
      setLoadError(err.friendlyMessage || 'Could not load your predictions.');
    } finally {
      setLoading(false);
    }
  }, [id, isAuthenticated]);

  useEffect(() => {
    loadPredictions();
  }, [loadPredictions, balls.length]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isAuthenticated) return;
    setSubmitting(true);
    setFeedback({ type: '', text: '' });
    try {
      await matchAPI.submitPrediction(id, {
        innings: currentInnings,
        over: Number(targetOver),
        bucket: selectedBucket,
      });
      setFeedback({
        type: 'success',
        text: `Prediction locked for Innings ${currentInnings}, Over ${targetOver}: ${selectedBucket} runs.`,
      });
      await loadPredictions();
      refreshLeaderboard();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.friendlyMessage || 'Could not submit prediction.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const openOvers = nextOpenOver <= maxOvers ? [nextOpenOver] : [];
  const alreadyPredictedOpenOver = predictions.some(
    (p) =>
      Number(p.cycle || 1) === currentCycle &&
      p.innings === currentInnings &&
      p.over === nextOpenOver
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black text-white">
            <Target className="h-6 w-6 text-live-glow" />
            Next-Over Predictions
          </h1>
          <p className="text-xs text-slate-400">
            Predict total runs before an over starts. Exact hit: 10 pts • Adjacent bucket: 3 pts •
            Miss: 0 pts.
          </p>
        </div>
        <Link to={`/match/${id}/leaderboard`} className="btn-secondary !text-xs">
          <Trophy className="h-3.5 w-3.5 text-amber-300" />
          View Leaderboard
        </Link>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="card p-6 lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-live-glow">
                Innings {currentInnings}
              </span>
              <h2 className="text-lg font-bold text-white">Lock Your Over Prediction</h2>
            </div>
            <div className="rounded-xl bg-navy-950/70 px-3 py-1.5 text-xs font-semibold text-slate-300">
              Current Score:{' '}
              <span className="text-white">
                {match?.score ?? 0}/{match?.wickets ?? 0}
              </span>{' '}
              ({match?.metadata?.oversDisplay || '0.0'})
            </div>
          </div>

          {!isAuthenticated ? (
            <div className="mt-6 rounded-2xl border border-navy-600 bg-navy-950/70 p-6 text-center">
              <Lock className="mx-auto h-8 w-8 text-slate-400" />
              <h3 className="mt-2 text-base font-bold text-white">Sign in to Predict</h3>
              <p className="mt-1 text-xs text-slate-400">
                Create a free fan account to compete on the live prediction leaderboard.
              </p>
              <div className="mt-4 flex justify-center gap-3">
                <Link to="/login" className="btn-primary !text-xs">
                  <LogIn className="h-3.5 w-3.5" />
                  Login
                </Link>
                <Link to="/signup" className="btn-secondary !text-xs">
                  Create Account
                </Link>
              </div>
            </div>
          ) : nextOpenOver > maxOvers ? (
            <div className="mt-6 rounded-2xl border border-navy-600 bg-navy-950/70 p-6 text-center text-sm text-slate-300">
              All overs in this innings have already started or finished.
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-5 space-y-5">
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="block text-xs font-bold uppercase tracking-wider text-slate-300">
                    Currently Open Over (Cycle {currentCycle})
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200">
                    <Lock className="h-3 w-3" />
                    Locks before first ball of Over {nextOpenOver}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {lockedOver > 0 && (
                    <span className="rounded-xl border border-navy-700 bg-navy-950/60 px-3 py-2 text-xs text-slate-400">
                      <Lock className="mr-1 inline h-3 w-3" />
                      Over {lockedOver} Locked
                    </span>
                  )}
                  {openOvers.map((ov) => (
                    <button
                      key={ov}
                      type="button"
                      onClick={() => setTargetOver(ov)}
                      className={`rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                        alreadyPredictedOpenOver
                          ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                          : 'border-live-bright bg-live-bright text-navy-950'
                      }`}
                    >
                      Over {ov} {alreadyPredictedOpenOver ? '— Submitted ✓' : '— OPEN'}
                    </button>
                  ))}
                </div>
              </div>

              <fieldset>
                <legend className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-300">
                  Predicted Runs Bucket
                </legend>
                <div className="grid gap-3 sm:grid-cols-3">
                  {BUCKETS.map((bucket) => (
                    <button
                      key={bucket.id}
                      type="button"
                      aria-pressed={selectedBucket === bucket.id}
                      onClick={() => setSelectedBucket(bucket.id)}
                      className={`min-h-[44px] rounded-2xl border p-4 text-left transition ${
                        selectedBucket === bucket.id
                          ? 'border-live-bright bg-live-bright/15 ring-1 ring-live-bright/40'
                          : 'border-navy-600 bg-navy-950/60 hover:border-navy-500'
                      }`}
                    >
                      <div className="text-lg font-extrabold text-white">{bucket.label}</div>
                      <div className="mt-1 text-xs text-slate-300">{bucket.desc}</div>
                    </button>
                  ))}
                </div>
              </fieldset>

              {feedback.text && (
                <div
                  role="alert"
                  className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
                    feedback.type === 'success'
                      ? 'border-live-bright/40 bg-live-bright/10 text-live-glow'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                  }`}
                >
                  {feedback.type === 'success' ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0" />
                  )}
                  {feedback.text}
                </div>
              )}

              <button type="submit" disabled={submitting} className="btn-primary w-full py-3">
                <Target className="h-4 w-4" />
                {submitting
                  ? 'Locking Prediction...'
                  : `Submit Prediction for Over ${targetOver} (${selectedBucket})`}
              </button>
            </form>
          )}
        </div>

        <div className="card p-6 lg:col-span-5">
          <h2 className="text-base font-bold text-white">Scoring Rules</h2>
          <div className="mt-3 space-y-2.5 text-xs">
            <div className="flex items-center justify-between rounded-xl border border-live-bright/30 bg-live-bright/10 px-4 py-3">
              <span className="font-semibold text-white">Exact Bucket Match</span>
              <span className="text-sm font-black text-live-glow">+10 pts</span>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3">
              <span className="font-semibold text-white">Adjacent Bucket</span>
              <span className="text-sm font-black text-amber-300">+3 pts</span>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-navy-600 bg-navy-950/60 px-4 py-3">
              <span className="font-semibold text-slate-300">Non-adjacent Miss</span>
              <span className="text-sm font-bold text-slate-400">0 pts</span>
            </div>
          </div>

          <h3 className="mt-6 text-sm font-bold text-white">Your Predictions</h3>
          {loading ? (
            <LoadingSpinner label="Loading your predictions..." />
          ) : loadError ? (
            <div
              role="alert"
              className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
            >
              <span>{loadError}</span>
              <button type="button" onClick={loadPredictions} className="btn-secondary !px-3 !text-xs">
                Retry
              </button>
            </div>
          ) : !isAuthenticated ? (
            <p className="mt-2 text-xs text-slate-400">Login to track your prediction history.</p>
          ) : predictions.length === 0 ? (
            <p className="mt-2 text-xs text-slate-400">
              No predictions submitted yet. Pick an upcoming over to start scoring!
            </p>
          ) : (
            <div className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
              {predictions.map((p) => (
                <div
                  key={p._id || `${p.innings}-${p.over}`}
                  className="flex items-center justify-between rounded-xl border border-navy-700 bg-navy-950/60 px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-semibold text-white">
                      Cycle {p.cycle || 1} • Inn {p.innings} • Over {p.over}
                    </div>
                    <div className="text-slate-400">
                      Picked <strong className="text-slate-200">{p.bucket}</strong>
                      {p.status === 'SCORED' && p.actualRuns != null && (
                        <span> • Actual: {p.actualRuns} runs</span>
                      )}
                    </div>
                  </div>
                  <div className="text-right">
                    {p.status === 'SCORED' ? (
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          p.points === 10
                            ? 'bg-live-bright/20 text-live-glow'
                            : p.points === 3
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-navy-700 text-slate-400'
                        }`}
                      >
                        +{p.points} pts
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
                        <Lock className="h-3 w-3" />
                        Pending
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
