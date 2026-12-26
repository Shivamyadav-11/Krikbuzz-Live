import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  BarChart2,
  ClipboardList,
  LayoutDashboard,
  MessageSquare,
  RefreshCw,
  Send,
  Sparkles,
  Target,
  Trophy,
  AlertCircle,
  LogIn,
} from 'lucide-react';
import { useMatch } from '../context/MatchContext';
import { useAuth } from '../context/AuthContext';
import { matchAPI } from '../api/client';
import ScoreboardBanner from '../components/ScoreboardBanner';
import WinProbabilityCard from '../components/WinProbabilityCard';
import CommentaryFeed from '../components/CommentaryFeed';
import OverRunChart from '../components/OverRunChart';
import ScorecardTable from '../components/ScorecardTable';
import EmptyState from '../components/EmptyState';
import { FeedSkeleton, ScoreboardSkeleton } from '../components/SkeletonLoader';
import { formatTime } from '../utils/format';

const TABS = [
  { id: 'summary', label: 'Summary', icon: LayoutDashboard },
  { id: 'scorecard', label: 'Scorecard', icon: ClipboardList },
  { id: 'commentary', label: 'Commentary', icon: Sparkles },
  { id: 'stats', label: 'Stats', icon: BarChart2 },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'predictions', label: 'Predictions', icon: Target },
];

export default function LiveMatchPage() {
  const { id } = useParams();
  const { isAuthenticated, user } = useAuth();
  const {
    activeMatchId,
    setActiveMatchId,
    match,
    balls,
    scorecard,
    inningsSummaries,
    winProbability,
    winProbHistory,
    chatMessages,
    appendChat,
    loading,
    error,
    lastScorePulse,
    wicketAlertsEnabled,
    enableWicketAlerts,
    reloadMatch,
  } = useMatch();

  const [tab, setTab] = useState('summary');
  const [selectedInnings, setSelectedInnings] = useState(1);
  const [chatText, setChatText] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState('');

  useEffect(() => {
    if (id && id !== activeMatchId) {
      setActiveMatchId(id);
    }
  }, [id, activeMatchId, setActiveMatchId]);

  useEffect(() => {
    if (scorecard?.innings?.length > 0) {
      setSelectedInnings(match?.currentInnings || scorecard.innings[scorecard.innings.length - 1].innings);
    }
  }, [scorecard?.innings?.length, match?.currentInnings]);

  const currentInnings = match?.currentInnings || 1;
  const innData = useMemo(
    () => scorecard?.innings?.find((i) => i.innings === currentInnings) || null,
    [scorecard, currentInnings]
  );
  const activeScorecardInn = useMemo(
    () => scorecard?.innings?.find((i) => i.innings === selectedInnings) || scorecard?.innings?.[0] || null,
    [scorecard, selectedInnings]
  );

  // Partnership calculated from current-innings balls since last wicket
  const partnership = useMemo(() => {
    const innBalls = balls
      .filter((b) => b.innings === currentInnings)
      .sort((a, b) => a.seq - b.seq);
    let runs = 0;
    let count = 0;
    for (const b of innBalls) {
      if (Number(b.wickets) > 0) {
        runs = 0;
        count = 0;
      } else {
        runs += Number(b.totalBallRuns ?? b.runs ?? 0);
        if (!b.extras?.wides) count += 1;
      }
    }
    return { runs, balls: count };
  }, [balls, currentInnings]);

  const handleTabKeyDown = (e, idx) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setTab(TABS[(idx + 1) % TABS.length].id);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setTab(TABS[(idx - 1 + TABS.length) % TABS.length].id);
    }
  };

  const handleInlineChat = async (e) => {
    e.preventDefault();
    const trimmed = chatText.trim();
    if (!trimmed || chatSending) return;
    setChatSending(true);
    setChatError('');
    try {
      const data = await matchAPI.sendChat(id, trimmed);
      if (data?.message) appendChat(data.message);
      setChatText('');
    } catch (err) {
      const status = err?.response?.status;
      setChatError(
        status === 429
          ? 'Slow down! Max 5 messages per 10 seconds.'
          : err.friendlyMessage || 'Message rejected.'
      );
    } finally {
      setChatSending(false);
    }
  };

  if (!id) {
    return (
      <EmptyState
        icon={RefreshCw}
        title="No Match Selected"
        description="Choose a live IPL match from the schedule to open the Match Centre."
        action={
          <Link to="/cricket/ipl" className="btn-primary">
            View IPL Schedule
          </Link>
        }
      />
    );
  }

  if (loading && !match) {
    return (
      <div className="space-y-5">
        <ScoreboardSkeleton />
        <FeedSkeleton items={4} />
      </div>
    );
  }

  if (!match) {
    return (
      <EmptyState
        icon={RefreshCw}
        title="Match Not Found"
        description={error || `Could not load match "${id}".`}
        action={
          <button type="button" onClick={reloadMatch} className="btn-primary">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        }
      />
    );
  }

  return (
    <div className="space-y-5">
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
        >
          <span>{error}</span>
          <button type="button" onClick={reloadMatch} className="btn-secondary !min-h-[40px] !px-3 !text-xs">
            Retry
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black tracking-tight text-white sm:text-2xl">
            {match.title || `${match.teams?.teamA} vs ${match.teams?.teamB}`}
          </h1>
          <p className="text-xs text-slate-300">
            {match.format || 'T20'}
            {match.venue ? ` • ${match.venue}` : ''}
            {` • ID: ${match.matchId}`}
          </p>
        </div>
        <button type="button" onClick={reloadMatch} className="btn-secondary !min-h-[40px] !px-3 !text-xs">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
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

      {/* Accessible Match Centre Tab Bar */}
      <div
        role="tablist"
        aria-label="Live match sections"
        className="no-scrollbar flex gap-2 overflow-x-auto pb-1"
      >
        {TABS.map(({ id: tabId, label, icon: Icon }, idx) => {
          const active = tab === tabId;
          return (
            <button
              key={tabId}
              id={`tab-${tabId}`}
              role="tab"
              type="button"
              aria-selected={active}
              aria-controls={`panel-${tabId}`}
              tabIndex={active ? 0 : -1}
              onClick={() => setTab(tabId)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={active ? 'tab-pill-active' : 'tab-pill-idle'}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </div>

      {/* Tab Panels */}
      <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className="space-y-6">
        {tab === 'summary' && (
          <>
            {inningsSummaries.length > 0 && (
              <div className="grid gap-4 md:grid-cols-2">
                {inningsSummaries.map((s) => (
                  <div key={`${s.cycle || 1}-${s.innings}`} className="card border-live-bright/30 p-5">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-live-glow">
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                      Innings {s.innings} Summary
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
              <div className="space-y-6 lg:col-span-7">
                <CommentaryFeed balls={balls} maxItems={20} />
              </div>
              <div className="space-y-6 lg:col-span-5">
                <WinProbabilityCard
                  match={match}
                  winProbability={winProbability}
                  history={winProbHistory}
                />

                <div className="card p-5">
                  <h2 className="text-sm font-bold text-white">Innings Snapshot</h2>
                  <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded-xl bg-navy-950/70 p-3">
                      <div className="text-slate-400">Partnership</div>
                      <div className="mt-1 text-lg font-bold tabular-nums text-live-glow">
                        {partnership.runs} <span className="text-xs font-normal text-slate-300">({partnership.balls})</span>
                      </div>
                    </div>
                    <div className="rounded-xl bg-navy-950/70 p-3">
                      <div className="text-slate-400">Extras</div>
                      <div className="mt-1 text-lg font-bold tabular-nums text-white">
                        {innData?.extras?.total ?? 0}
                      </div>
                    </div>
                    <div className="rounded-xl bg-navy-950/70 p-3">
                      <div className="text-slate-400">Fours / Sixes</div>
                      <div className="mt-1 text-lg font-bold tabular-nums text-white">
                        {innData?.fours ?? 0} / {innData?.sixes ?? 0}
                      </div>
                    </div>
                    <div className="rounded-xl bg-navy-950/70 p-3">
                      <div className="text-slate-400">Wickets Lost</div>
                      <div className="mt-1 text-lg font-bold tabular-nums text-white">
                        {match.wickets ?? 0} / 10
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}

        {tab === 'scorecard' && (
          <div className="space-y-4">
            {scorecard?.innings?.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {scorecard.innings.map((inn) => (
                  <button
                    key={inn.innings}
                    type="button"
                    onClick={() => setSelectedInnings(inn.innings)}
                    className={
                      activeScorecardInn?.innings === inn.innings ? 'tab-pill-active' : 'tab-pill-idle'
                    }
                  >
                    {inn.battingTeam} ({inn.runs}/{inn.wickets})
                  </button>
                ))}
              </div>
            )}
            {activeScorecardInn ? (
              <ScorecardTable innings={activeScorecardInn} />
            ) : (
              <EmptyState
                icon={ClipboardList}
                title="No Scorecard Yet"
                description="Scorecard tables appear once deliveries are recorded."
              />
            )}
          </div>
        )}

        {tab === 'commentary' && <CommentaryFeed balls={balls} maxItems={120} />}

        {tab === 'stats' && (
          <div className="grid gap-6 lg:grid-cols-2">
            <WinProbabilityCard
              match={match}
              winProbability={winProbability}
              history={winProbHistory}
            />
            <OverRunChart balls={balls} innings={currentInnings} />
          </div>
        )}

        {tab === 'chat' && (
          <div className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-navy-700 px-4 py-3 sm:px-5">
              <h2 className="text-sm font-bold text-white">Live Fan Chat</h2>
              <Link to={`/match/${id}/chat`} className="text-xs font-semibold text-live-glow hover:underline">
                Open Full Chat
              </Link>
            </div>
            {/* Intentionally NO aria-live on chat messages */}
            <div className="max-h-96 space-y-2.5 overflow-y-auto p-4">
              {chatMessages.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-400">
                  No messages yet. Start the match discussion!
                </p>
              ) : (
                chatMessages.slice(-40).map((msg, idx) => {
                  const mine = user && (msg.userId === user.id || msg.userId === user._id);
                  return (
                    <div key={msg._id || msg.id || `${msg.timestamp}-${idx}`} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs ${mine ? 'bg-live-bright/20 text-white' : 'bg-navy-800 text-slate-100'}`}>
                        <div className="mb-0.5 flex items-center justify-between gap-3 text-[10px]">
                          <span className="font-bold text-live-glow">{msg.userName || 'Fan'}</span>
                          <span className="text-slate-400">{formatTime(msg.timestamp)}</span>
                        </div>
                        <p className="break-words">{msg.text}</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            <div className="border-t border-navy-700 bg-navy-950/70 p-3">
              {chatError && (
                <div role="alert" className="mb-2 flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {chatError}
                </div>
              )}
              {isAuthenticated ? (
                <form onSubmit={handleInlineChat} className="flex gap-2">
                  <label htmlFor="inline-chat-input" className="sr-only">
                    Chat message
                  </label>
                  <input
                    id="inline-chat-input"
                    type="text"
                    value={chatText}
                    onChange={(e) => setChatText(e.target.value)}
                    maxLength={500}
                    placeholder="React to the latest ball..."
                    className="input-field min-w-0 flex-1"
                  />
                  <button type="submit" disabled={chatSending || !chatText.trim()} className="btn-primary !px-4" aria-label="Send message">
                    <Send className="h-4 w-4" aria-hidden="true" />
                  </button>
                </form>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                  <span>Sign in to post in live fan chat.</span>
                  <Link to="/login" className="btn-primary !min-h-[40px] !px-3 !text-xs">
                    <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                    Login
                  </Link>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'predictions' && (
          <div className="card flex flex-col items-center justify-center gap-3 p-8 text-center">
            <Target className="h-10 w-10 text-live-glow" aria-hidden="true" />
            <h2 className="text-lg font-bold text-white">Predict the Next Over</h2>
            <p className="max-w-md text-xs text-slate-300">
              Lock in 0–5, 6–10, or 11+ runs before the next over starts. Earn 10 pts for an exact
              hit or 3 pts for an adjacent bucket!
            </p>
            <div className="mt-2 flex flex-wrap justify-center gap-3">
              <Link to={`/match/${id}/predictions`} className="btn-primary">
                <Target className="h-4 w-4" aria-hidden="true" />
                Open Predictions
              </Link>
              <Link to={`/match/${id}/leaderboard`} className="btn-secondary">
                <Trophy className="h-4 w-4 text-amber-300" aria-hidden="true" />
                View Leaderboard
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
