import { memo, useMemo } from 'react';
import { Sparkles } from 'lucide-react';
import { formatOverBall, formatTimeWithSeconds, getBallBadge } from '../utils/format';

function CommentaryFeed({ balls = [], maxItems = 40 }) {
  const displayBalls = useMemo(
    () => [...balls].sort((a, b) => b.seq - a.seq).slice(0, maxItems),
    [balls, maxItems]
  );

  if (displayBalls.length === 0) {
    return (
      <div className="card p-8 text-center text-sm text-slate-400">
        No deliveries recorded yet. Live ball-by-ball commentary will appear here automatically.
      </div>
    );
  }

  return (
    <div className="card overflow-hidden">
      <div className="flex items-center justify-between border-b border-navy-700 px-5 py-3.5">
        <h2 className="flex items-center gap-2 text-sm font-bold text-white">
          <Sparkles className="h-4 w-4 text-live-glow" aria-hidden="true" />
          Ball-by-Ball Commentary
        </h2>
        <span className="text-xs text-slate-400">{balls.length} deliveries</span>
      </div>
      <div className="max-h-[540px] divide-y divide-navy-800 overflow-y-auto" style={{ overflowAnchor: 'auto' }}>
        {displayBalls.map((ball) => {
          const badge = getBallBadge(ball);
          const isHighlight = ball.wickets > 0 || ball.runs === 4 || ball.runs === 6;
          return (
            <article
              key={`${ball.matchId}-${ball.seq}`}
              className={`flex items-start gap-3.5 px-5 py-3.5 transition-colors hover:bg-navy-800/50 ${
                isHighlight ? 'bg-navy-800/35' : ''
              }`}
            >
              <div className="flex shrink-0 flex-col items-center gap-1 pt-0.5">
                <span className="text-xs font-extrabold tabular-nums text-slate-200">
                  {formatOverBall(ball)}
                </span>
                <span
                  className={`flex h-7 min-w-[2rem] items-center justify-center rounded-full border px-1.5 text-[11px] font-bold ${badge.cls}`}
                >
                  {badge.label}
                </span>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                  <span className="font-semibold text-slate-300">
                    {ball.bowler} to <span className="text-white">{ball.batsman}</span>
                  </span>
                  <div className="flex items-center gap-2 text-[11px] text-slate-400">
                    {ball.aiEnhanced && (
                      <span className="rounded bg-live-bright/10 px-1.5 py-0.5 font-semibold text-live-glow">
                        AI
                      </span>
                    )}
                    <span>#{ball.seq}</span>
                    <span>{formatTimeWithSeconds(ball.timestamp)}</span>
                  </div>
                </div>
                <p className="mt-1 text-sm leading-relaxed text-slate-200">
                  {ball.commentary || 'Delivery bowled.'}
                </p>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

export default memo(CommentaryFeed);
