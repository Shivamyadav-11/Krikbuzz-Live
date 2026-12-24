import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Award, Medal, RefreshCw, Target, Trophy } from 'lucide-react';
import { useMatch } from '../context/MatchContext';
import LoadingSpinner from '../components/LoadingSpinner';
import EmptyState from '../components/EmptyState';

export default function LeaderboardPage() {
  const { id = 'demo' } = useParams();
  const { activeMatchId, setActiveMatchId, leaderboard, loading, error, refreshLeaderboard, reloadMatch } = useMatch();

  useEffect(() => {
    if (id && id !== activeMatchId) setActiveMatchId(id);
  }, [id, activeMatchId, setActiveMatchId]);

  useEffect(() => {
    refreshLeaderboard();
  }, [id]);

  const rankBadge = (rank) => {
    if (rank === 1) return 'bg-amber-400/20 text-amber-300 border-amber-400/50';
    if (rank === 2) return 'bg-slate-300/20 text-slate-200 border-slate-300/50';
    if (rank === 3) return 'bg-orange-400/20 text-orange-300 border-orange-400/50';
    return 'bg-navy-800 text-slate-300 border-navy-600';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black text-white">
            <Trophy className="h-6 w-6 text-amber-300" />
            Live Prediction Leaderboard
          </h1>
          <p className="text-xs text-slate-400">
            Updated automatically as each over finishes in match <span className="font-mono">{id}</span>
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={refreshLeaderboard} className="btn-secondary !text-xs">
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <Link to={`/match/${id}/predictions`} className="btn-primary !text-xs">
            <Target className="h-3.5 w-3.5" />
            Make Prediction
          </Link>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => {
              reloadMatch();
              refreshLeaderboard();
            }}
            className="btn-secondary !px-3 !text-xs"
          >
            Retry
          </button>
        </div>
      )}

      {loading && leaderboard.length === 0 ? (
        <LoadingSpinner label="Loading prediction leaderboard..." />
      ) : leaderboard.length === 0 ? (
        <EmptyState
          icon={Award}
          title="No Leaderboard Entries Yet"
          description="Submit an over prediction before the next over starts. Points are awarded right after each over finishes."
          action={
            <Link to={`/match/${id}/predictions`} className="btn-primary">
              Predict Next Over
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
                  <div>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${rankBadge(
                        entry.rank
                      )}`}
                    >
                      <Medal className="h-3 w-3" />
                      Rank #{entry.rank}
                    </span>
                    <div className="mt-2 text-lg font-bold text-white">{entry.name}</div>
                    <div className="text-xs text-slate-400">
                      {entry.correctPredictions} exact / {entry.totalPredictions} predictions
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-3xl font-black text-live-glow">{entry.totalPoints}</div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">pts</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="bg-navy-950/80 text-[11px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-5 py-3.5">Rank</th>
                    <th className="px-4 py-3.5">Fan</th>
                    <th className="px-4 py-3.5 text-right">Exact Hits</th>
                    <th className="px-4 py-3.5 text-right">Total Predictions</th>
                    <th className="px-5 py-3.5 text-right">Total Points</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-800">
                  {leaderboard.map((entry) => (
                    <tr key={entry.userId} className="hover:bg-navy-800/40">
                      <td className="px-5 py-3.5">
                        <span
                          className={`inline-flex h-7 w-7 items-center justify-center rounded-full border text-xs font-extrabold ${rankBadge(
                            entry.rank
                          )}`}
                        >
                          {entry.rank}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 font-semibold text-white">{entry.name}</td>
                      <td className="px-4 py-3.5 text-right text-slate-300">
                        {entry.correctPredictions}
                      </td>
                      <td className="px-4 py-3.5 text-right text-slate-300">
                        {entry.totalPredictions}
                      </td>
                      <td className="px-5 py-3.5 text-right text-base font-black text-live-glow">
                        {entry.totalPoints}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
