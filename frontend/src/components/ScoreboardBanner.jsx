import { memo, useEffect, useRef, useState } from 'react';
import { Flame, MapPin, Radio, TrendingUp } from 'lucide-react';
import { getBallBadge, statusColor } from '../utils/format';
import PushNotificationButton from './PushNotificationButton';

function ScoreboardBanner({
  match,
  balls = [],
  scorecard = null,
  wicketAlertsEnabled = false,
  onEnableAlerts = null,
}) {
  if (!match) return null;

  const recentBalls = balls.slice(-6);
  const currentInn = match.currentInnings || 1;
  const innData = scorecard?.innings?.find((i) => i.innings === currentInn);
  const batters = innData?.currentBatters || [];
  const currentBowler = innData?.currentBowler || null;
  const target = match.target || innData?.target || null;
  const oversDisplay = match.metadata?.oversDisplay || innData?.oversDisplay || '0.0';
  const runRate = match.metadata?.runRate ?? innData?.runRate ?? '0.00';
  const maxOvers = match.metadata?.maxOvers || 20;

  const battingTeam =
    match.teams?.batting || (currentInn === 1 ? match.teams?.teamA : match.teams?.teamB) || 'Team A';
  const bowlingTeam =
    match.teams?.bowling || (currentInn === 1 ? match.teams?.teamB : match.teams?.teamA) || 'Team B';

  const runsNeeded = target ? Math.max(0, target - Number(match.score || 0)) : null;
  const legalBowled = innData?.legalBalls || 0;
  const ballsLeft = Math.max(0, maxOvers * 6 - legalBowled);
  const reqRate =
    target && ballsLeft > 0 && runsNeeded > 0 ? ((runsNeeded / ballsLeft) * 6).toFixed(2) : null;

  const firstInnSummary = scorecard?.innings?.find((i) => i.innings === 1);
  const prevScoreRef = useRef({ score: match.score ?? 0, wickets: match.wickets ?? 0 });
  const [scoreAnnouncement, setScoreAnnouncement] = useState('');
  const [wicketAnnouncement, setWicketAnnouncement] = useState('');

  useEffect(() => {
    const score = match.score ?? 0;
    const wickets = match.wickets ?? 0;
    const prev = prevScoreRef.current;
    if (wickets > prev.wickets) {
      setWicketAnnouncement(
        `Wicket! ${battingTeam} are now ${score} for ${wickets} after ${oversDisplay} overs.`
      );
    }
    if (score !== prev.score || wickets !== prev.wickets) {
      setScoreAnnouncement(`${battingTeam} ${score} for ${wickets} in ${oversDisplay} overs`);
    }
    prevScoreRef.current = { score, wickets };
  }, [match.score, match.wickets, battingTeam, oversDisplay]);

  return (
    <section
      className="card scoreboard-surface relative overflow-hidden border-navy-600/80 bg-gradient-to-br from-navy-900 via-navy-800/95 to-navy-900 p-4 sm:p-6"
      aria-label="Live scoreboard"
    >
      {/* Screen-reader live regions ONLY for score and wickets (not chat messages) */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {scoreAnnouncement}
      </div>
      <div className="sr-only" role="alert" aria-live="assertive" aria-atomic="true">
        {wicketAnnouncement}
      </div>
      <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-live-bright/10 blur-3xl" />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider ${statusColor(
              match.status
            )}`}
          >
            {match.status === 'LIVE' && (
              <span className="h-2 w-2 rounded-full bg-live-bright animate-pulse-live" />
            )}
            <Radio className="h-3 w-3" />
            {match.status || 'LIVE'}
          </span>
          <span className="rounded-full border border-navy-600 bg-navy-950/60 px-2.5 py-0.5 text-xs font-medium text-slate-300">
            {match.format || 'T20'} • Innings {currentInn}
          </span>
          {(() => {
            if (match.isDemo === false || match.sourceType === 'REAL') return null;
            const disclaimerText =
              match.disclaimer || match.metadata?.disclaimer || 'Simulated - not a real match';
            if (/simulated\s*[–—-]\s*not\s+official\s+ipl\s+result/i.test(disclaimerText)) {
              return null;
            }
            return (
              <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-300">
                {disclaimerText}
              </span>
            );
          })()}
          {match.venue && (
            <span className="hidden items-center gap-1 text-xs text-slate-400 sm:inline-flex">
              <MapPin className="h-3.5 w-3.5" />
              {match.venue}
            </span>
          )}
        </div>

        <PushNotificationButton
          matchId={match.matchId || 'demo'}
          fallbackOnClick={onEnableAlerts}
          fallbackEnabled={wicketAlertsEnabled}
        />
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-12 lg:items-center">
        <div className="lg:col-span-6">
          <div className="text-xs font-semibold uppercase tracking-widest text-live-glow">
            {battingTeam} batting vs {bowlingTeam}
          </div>
          <div className="mt-2 flex flex-wrap items-baseline gap-3">
            <div className="min-w-[7.5rem] text-4xl font-black tabular-nums tracking-tight text-slate-900 dark:text-white sm:min-w-[9rem] sm:text-5xl">
              <span>{match.score ?? 0}</span>
              <span className="mx-0.5 text-slate-500 dark:text-slate-400">/</span>
              <span className="text-live dark:text-live-glow">{match.wickets ?? 0}</span>
            </div>
            <div className="min-w-[5.5rem] text-lg font-bold tabular-nums text-slate-700 dark:text-slate-200 sm:text-xl">
              ({oversDisplay} <span className="text-sm font-semibold text-slate-600 dark:text-slate-300">ov</span>)
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs sm:text-sm">
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-navy-950/70 px-2.5 py-1 font-semibold text-slate-200 ring-1 ring-navy-700">
              <TrendingUp className="h-3.5 w-3.5 text-live-glow" />
              CRR: <span className="text-white">{Number(runRate || 0).toFixed(2)}</span>
            </span>
            {reqRate && (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1 font-semibold text-amber-300 ring-1 ring-amber-500/30">
                RRR: {reqRate}
              </span>
            )}
            {target && currentInn === 2 && (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/10 px-2.5 py-1 font-semibold text-sky-300 ring-1 ring-sky-500/30">
                Need {runsNeeded} off {ballsLeft} balls (Target {target})
              </span>
            )}
            {currentInn === 2 && firstInnSummary && (
              <span className="text-xs text-slate-400">
                1st Inn: {firstInnSummary.battingTeam} {firstInnSummary.runs}/
                {firstInnSummary.wickets} ({firstInnSummary.oversDisplay})
              </span>
            )}
          </div>
          {match.metadata?.result && (
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-live-bright/40 bg-live-bright/15 px-3 py-1.5 text-xs font-bold text-live-glow">
              <Flame className="h-3.5 w-3.5" />
              {match.metadata.result}
            </div>
          )}
          {String(match.format || '').toUpperCase() === 'TEST' &&
            Array.isArray(scorecard?.innings) &&
            scorecard.innings.length > 0 && (
              <div className="mt-3 space-y-1.5">
                <div className="flex flex-wrap gap-2">
                  {scorecard.innings.slice(0, 4).map((inn) => (
                    <span
                      key={`test-inn-${inn.innings}`}
                      className="rounded-lg bg-navy-950/70 px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums text-slate-200 ring-1 ring-navy-700"
                    >
                      {inn.innings === 1 ? '1st' : inn.innings === 2 ? '2nd' : inn.innings === 3 ? '3rd' : '4th'}:{' '}
                      <strong className="text-white">
                        {inn.battingTeam} {inn.runs}/{inn.wickets}
                      </strong>{' '}
                      ({inn.oversDisplay})
                    </span>
                  ))}
                  {(match.metadata?.followOn || match.testContext?.followOn) && (
                    <span className="rounded-lg bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-300 ring-1 ring-amber-400/30">
                      Follow-on
                    </span>
                  )}
                </div>
                {scorecard.innings.length >= 2 && (() => {
                  const totals = new Map();
                  for (const inn of scorecard.innings) {
                    totals.set(inn.battingTeam, (totals.get(inn.battingTeam) || 0) + Number(inn.runs || 0));
                  }
                  const entries = Array.from(totals.entries());
                  if (entries.length < 2) return null;
                  const [t1, r1] = entries[0];
                  const [t2, r2] = entries[1];
                  const diff = r1 - r2;
                  const msg =
                    scorecard.innings.length === 4 && target
                      ? `${t2} need ${Math.max(0, target - Number(scorecard.innings[3].runs || 0))} runs (Target ${target})`
                      : diff > 0
                        ? `${t1} lead by ${diff} runs`
                        : diff < 0
                          ? `${t2} lead by ${Math.abs(diff)} runs`
                          : 'Scores level';
                  return (
                    <div className="text-xs font-semibold text-sky-300">
                      {msg}
                    </div>
                  );
                })()}
              </div>
            )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:col-span-6">
          <div className="rounded-xl border border-navy-600/60 bg-navy-950/60 p-3.5">
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              At the Crease
            </div>
            {batters.length > 0 ? (
              <div className="space-y-2">
                {batters.slice(0, 2).map((b) => (
                  <div key={b.name} className="flex items-center justify-between text-xs sm:text-sm">
                    <span className="truncate font-semibold text-white">
                      {b.name}
                      {b.onStrike && <span className="ml-1 text-live-glow">*</span>}
                    </span>
                    <span className="shrink-0 font-bold text-slate-200">
                      {b.runs} <span className="font-normal text-slate-400">({b.balls})</span>
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-400">Waiting for first delivery...</p>
            )}
          </div>

          <div className="rounded-xl border border-navy-600/60 bg-navy-950/60 p-3.5">
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Current Bowler
            </div>
            {currentBowler ? (
              <div>
                <div className="flex items-center justify-between text-xs sm:text-sm">
                  <span className="truncate font-semibold text-white">{currentBowler.name}</span>
                  <span className="shrink-0 font-bold text-live-glow">
                    {currentBowler.wickets}-{currentBowler.runs}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-xs text-slate-400">
                  <span>{currentBowler.overs} ov</span>
                  <span>Econ {currentBowler.economy}</span>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-400">Waiting for bowler...</p>
            )}
          </div>
        </div>
      </div>

      {recentBalls.length > 0 && (
        <div className="mt-5 border-t border-navy-700/80 pt-4">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-semibold uppercase tracking-wider text-slate-300">
              Recent Deliveries
            </span>
            <span className="text-slate-400">Seq #{recentBalls[recentBalls.length - 1]?.seq}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {recentBalls.map((b) => {
              const badge = getBallBadge(b);
              return (
                <div
                  key={b.seq}
                  title={`${b.displayOver || `${b.over}.${b.ball}`} • ${b.commentary || ''}`}
                  className={`flex h-9 min-w-[2.25rem] items-center justify-center rounded-full border px-2 text-xs font-bold transition-transform hover:scale-105 ${badge.cls}`}
                >
                  {badge.label}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {match.metadata?.teamSources?.teamA && match.metadata?.teamSources?.teamB && (
        <div className="mt-3 text-[11px] text-slate-400">
          Verified squad names source:{' '}
          <span className="text-slate-300">
            {match.metadata.teamSources.teamA.source}
          </span>
          {match.metadata.teamSources.teamA.verifiedAt && (
            <span>
              {' '}
              (synced{' '}
              {new Date(match.metadata.teamSources.teamA.verifiedAt).toLocaleDateString()})
            </span>
          )}
          {' • '}
          <span className="text-slate-300">
            {match.metadata.teamSources.teamB.source}
          </span>
          {match.metadata.teamSources.teamB.verifiedAt && (
            <span>
              {' '}
              (synced{' '}
              {new Date(match.metadata.teamSources.teamB.verifiedAt).toLocaleDateString()})
            </span>
          )}
        </div>
      )}

      {match.metadata?.lastCommentary && (
        <div className="mt-4 rounded-xl border border-navy-600/60 bg-navy-950/60 px-4 py-2.5 text-xs text-slate-200 sm:text-sm">
          <span className="mr-2 font-bold uppercase tracking-wider text-live-glow">Latest:</span>
          {match.metadata.lastCommentary}
        </div>
      )}
    </section>
  );
}

export default memo(ScoreboardBanner);
