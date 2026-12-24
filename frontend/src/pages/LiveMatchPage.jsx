import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Bot, ClipboardList, MessageSquare, RefreshCw, Sparkles, Target, Trophy } from 'lucide-react';
import { useMatch } from '../context/MatchContext';
import ScoreboardBanner from '../components/ScoreboardBanner';
import WinProbabilityCard from '../components/WinProbabilityCard';
import CommentaryFeed from '../components/CommentaryFeed';
import OverRunChart from '../components/OverRunChart';
import LoadingSpinner from '../components/LoadingSpinner';
import EmptyState from '../components/EmptyState';

export default function LiveMatchPage() {
  const { id = 'demo' } = useParams();
  const {
    activeMatchId,
    setActiveMatchId,
    match,
    balls,
    scorecard,
    inningsSummaries,
    winProbability,
    winProbHistory,
    loading,
    error,
    lastScorePulse,
    wicketAlertsEnabled,
    enableWicketAlerts,
    reloadMatch,
  } = useMatch();

  useEffect(() => {
    if (id && id !== activeMatchId) {
      setActiveMatchId(id);
    }
  }, [id, activeMatchId, setActiveMatchId]);

  if (loading && !match) {
    return <LoadingSpinner label={`Loading match ${id}...`} />;
  }

  if (!match) {
    return (
      <EmptyState
        icon={RefreshCw}
        title="Match Not Found"
        description={error || `Could not load match "${id}".`}
        action={
          <button onClick={reloadMatch} className="btn-primary">
            <RefreshCw className="h-4 w-4" />
            Retry
          </button>
        }
      />
    );
  }

  const tabs = [
    { label: 'Full Scorecard', to: `/match/${id}/scorecard`, icon: ClipboardList },
    { label: 'Predictions', to: `/match/${id}/predictions`, icon: Target },
    { label: 'Leaderboard', to: `/match/${id}/leaderboard`, icon: Trophy },
    { label: 'Fan Chat', to: `/match/${id}/chat`, icon: MessageSquare },
    { label: 'Ask AI', to: `/match/${id}/ask`, icon: Bot },
  ];

  const currentInnings = match.currentInnings || 1;
  const innData = scorecard?.innings?.find((i) => i.innings === currentInnings);

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
        >
          <span>{error}</span>
          <button type="button" onClick={reloadMatch} className="btn-secondary !px-3 !text-xs">
            Retry
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-white">
            {match.title || `${match.teams?.teamA} vs ${match.teams?.teamB}`}
          </h1>
          <p className="text-xs text-slate-400">
            Match ID: <span className="font-mono text-slate-300">{match.matchId}</span>
            {match.venue ? ` • ${match.venue}` : ''}
          </p>
        </div>
        <button onClick={reloadMatch} className="btn-secondary !px-3 !py-2 !text-xs">
          <RefreshCw className="h-3.5 w-3.5" />
          Sync Now
        </button>
      </div>

      <ScoreboardBanner
        match={match}
        balls={balls}
        scorecard={scorecard}
        lastScorePulse={lastScorePulse}
        wicketAlertsEnabled={wicketAlertsEnabled}
        onEnableAlerts={enableWicketAlerts}
      />

      <WinProbabilityCard
        match={match}
        winProbability={winProbability}
        history={winProbHistory}
      />

      <div className="flex flex-wrap gap-2">
        {tabs.map(({ label, to, icon: Icon }) => (
          <Link key={to} to={to} className="btn-secondary !px-3.5 !py-2 !text-xs">
            <Icon className="h-3.5 w-3.5 text-live-glow" />
            {label}
          </Link>
        ))}
      </div>

      {inningsSummaries.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          {inningsSummaries.map((s) => (
            <div key={`${s.cycle || 1}-${s.innings}`} className="card border-live-bright/30 p-5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-live-glow">
                <Sparkles className="h-4 w-4" />
                AI Innings {s.innings} Summary
              </div>
              <p className="mt-2 text-sm text-slate-200">{s.summary}</p>
              {Array.isArray(s.highlights) && s.highlights.length > 0 && (
                <ul className="mt-3 space-y-1.5 text-xs text-slate-300">
                  {s.highlights.map((h, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-live-bright/20 text-[10px] font-bold text-live-glow">
                        {idx + 1}
                      </span>
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <CommentaryFeed balls={balls} maxItems={50} />
        </div>
        <div className="space-y-6 lg:col-span-5">
          <OverRunChart balls={balls} innings={currentInnings} />

          <div className="card p-5">
            <h3 className="text-sm font-bold text-white">Innings Snapshot</h3>
            <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl bg-navy-950/70 p-3">
                <div className="text-slate-400">Extras</div>
                <div className="mt-1 text-lg font-bold text-white">
                  {innData?.extras?.total ?? 0}
                </div>
                <div className="text-[11px] text-slate-500">
                  Wd {innData?.extras?.wides ?? 0} • Nb {innData?.extras?.noBalls ?? 0}
                </div>
              </div>
              <div className="rounded-xl bg-navy-950/70 p-3">
                <div className="text-slate-400">Legal Balls Bowled</div>
                <div className="mt-1 text-lg font-bold text-white">
                  {innData?.legalBalls ?? 0}
                </div>
                <div className="text-[11px] text-slate-500">
                  Fours {innData?.fours ?? 0} • Sixes {innData?.sixes ?? 0}
                </div>
              </div>
            </div>

            {innData?.fallOfWickets?.length > 0 && (
              <div className="mt-4 border-t border-navy-700 pt-3">
                <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Fall of Wickets
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {innData.fallOfWickets.map((fow) => (
                    <span
                      key={fow.wicketNumber}
                      className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-200"
                    >
                      {fow.wicketNumber}-{fow.score} ({fow.batsman}, {fow.over})
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
