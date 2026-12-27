import { Link } from 'react-router-dom';
import { ArrowRight, MapPin, Radio } from 'lucide-react';
import { statusColor } from '../utils/format';

export default function MatchCard({ match, onSelect, compact = false }) {
  const oversDisplay = match.metadata?.oversDisplay || '0.0';
  const runRate = match.metadata?.runRate;
  const teamA = match.teams?.teamA || 'Team A';
  const teamB = match.teams?.teamB || 'Team B';
  const batting = match.teams?.batting || teamA;
  const bowling = batting === teamA ? teamB : teamA;
  const isDemo = match.isDemo !== false && match.sourceType !== 'REAL';

  return (
    <div className={`card-hover flex flex-col justify-between ${compact ? 'min-w-[270px] shrink-0 p-4' : 'p-5'}`}>
      <div>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${statusColor(
                match.status
              )}`}
            >
              {match.status === 'LIVE' && (
                <span className="h-1.5 w-1.5 rounded-full bg-live-bright animate-pulse-live" aria-hidden="true" />
              )}
              <Radio className="h-2.5 w-2.5" aria-hidden="true" />
              {match.status}
            </span>
            {isDemo &&
              !/simulated\s*[–—-]\s*not\s+official\s+ipl\s+result/i.test(
                match.disclaimer || 'Simulated - not a real match'
              ) && (
                <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                  {match.disclaimer || 'Simulated - not a real match'}
                </span>
              )}
          </div>
          <span className="text-[11px] font-semibold text-slate-300">{match.format || 'T20'}</span>
        </div>

        <h2 className="mt-2.5 truncate text-sm font-bold text-white sm:text-base">
          {match.title || `${teamA} vs ${teamB}`}
        </h2>

        <div className="mt-3 space-y-2 rounded-xl border border-navy-700/80 bg-navy-950/70 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-sm font-semibold text-white">{batting}</span>
            <span className="shrink-0 text-sm font-extrabold tabular-nums text-live-glow sm:text-base">
              {match.score ?? 0}/{match.wickets ?? 0}{' '}
              <span className="text-xs font-medium text-slate-300">({oversDisplay})</span>
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
            <span className="truncate">{bowling}</span>
            <span className="shrink-0 tabular-nums">
              {runRate != null ? `CRR ${Number(runRate).toFixed(2)}` : `Inn ${match.currentInnings || 1}`}
            </span>
          </div>
        </div>

        {!compact && match.venue && (
          <p className="mt-2.5 flex items-center gap-1 truncate text-xs text-slate-400">
            <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
            {match.venue}
          </p>
        )}
      </div>

      <div className="mt-3.5 flex gap-2 border-t border-navy-800 pt-3">
        <Link
          to={`/match/${match.matchId}`}
          onClick={() => onSelect && onSelect(match.matchId)}
          className="btn-primary flex-1 !min-h-[40px] !py-2 !text-xs"
        >
          Match Centre
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
        <Link
          to={`/match/${match.matchId}/scorecard`}
          onClick={() => onSelect && onSelect(match.matchId)}
          className="btn-secondary !min-h-[40px] !px-3 !py-2 !text-xs"
        >
          Scorecard
        </Link>
      </div>
    </div>
  );
}
