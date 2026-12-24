import { Link } from 'react-router-dom';
import { ArrowRight, Radio, Sparkles } from 'lucide-react';
import { statusColor } from '../utils/format';

export default function MatchCard({ match, onSelect }) {
  const oversDisplay = match.metadata?.oversDisplay || '0.0';
  const runRate = match.metadata?.runRate;
  const teamA = match.teams?.teamA || 'Team A';
  const teamB = match.teams?.teamB || 'Team B';
  const batting = match.teams?.batting || teamA;

  const isDemo = match.isDemo !== false && match.sourceType !== 'REAL';

  return (
    <div className="card-hover flex flex-col justify-between p-5">
      <div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${statusColor(
                match.status
              )}`}
            >
              {match.status === 'LIVE' && (
                <span className="h-1.5 w-1.5 rounded-full bg-live-bright animate-pulse-live" />
              )}
              <Radio className="h-3 w-3" />
              {match.status}
            </span>
            {isDemo && (
              <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold tracking-wide text-amber-300">
                {match.disclaimer || 'Simulated - not a real match'}
              </span>
            )}
          </div>
          <span className="text-xs font-medium text-slate-400">
            {match.format || 'T20'} • ID: {match.matchId}
          </span>
        </div>

        <h3 className="mt-3 text-lg font-bold text-white">
          {match.title || `${teamA} vs ${teamB}`}
        </h3>
        {match.venue && <p className="mt-0.5 text-xs text-slate-400">{match.venue}</p>}

        <div className="mt-4 space-y-2 rounded-xl border border-navy-700 bg-navy-950/60 p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-white">{batting}</span>
            <span className="text-base font-extrabold text-live-glow">
              {match.score ?? 0}/{match.wickets ?? 0}{' '}
              <span className="text-xs font-medium text-slate-400">({oversDisplay})</span>
            </span>
          </div>
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{batting === teamA ? teamB : teamA}</span>
            <span>
              {runRate != null ? `CRR ${Number(runRate).toFixed(2)}` : `Innings ${match.currentInnings || 1}`}
            </span>
          </div>
        </div>

        {match.metadata?.lastCommentary && (
          <p className="mt-3 line-clamp-2 flex items-start gap-1.5 text-xs text-slate-300">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-live-glow" />
            {match.metadata.lastCommentary}
          </p>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-2 border-t border-navy-700/80 pt-4">
        <Link
          to={`/match/${match.matchId}`}
          onClick={() => onSelect && onSelect(match.matchId)}
          className="btn-primary flex-1 !py-2 !text-xs"
        >
          Watch Live
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
        <Link
          to={`/match/${match.matchId}/scorecard`}
          onClick={() => onSelect && onSelect(match.matchId)}
          className="btn-secondary !py-2 !text-xs"
        >
          Scorecard
        </Link>
      </div>
    </div>
  );
}
