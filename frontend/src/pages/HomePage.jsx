import { Link } from 'react-router-dom';
import {
  Activity,
  Bot,
  CalendarDays,
  ClipboardList,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
  Zap,
} from 'lucide-react';
import { useMatch } from '../context/MatchContext';
import MatchCard from '../components/MatchCard';
import ScoreboardBanner from '../components/ScoreboardBanner';
import LoadingSpinner from '../components/LoadingSpinner';
import EmptyState from '../components/EmptyState';

export default function HomePage() {
  const {
    matches,
    match,
    balls,
    scorecard,
    loading,
    error,
    setActiveMatchId,
    reloadMatch,
    refreshMatches,
    lastScorePulse,
    wicketAlertsEnabled,
    enableWicketAlerts,
  } = useMatch();

  const features = [
    {
      icon: Zap,
      title: 'Live Ball-by-Ball Engine',
      desc: 'Persistent demo match delivering every 3 seconds with WebSocket replay & zero lost balls.',
      to: '/match/demo',
      cta: 'Open Live Centre',
    },
    {
      icon: Target,
      title: 'Over Predictions',
      desc: 'Predict 0–5, 6–10, or 11+ runs before every over locks and climb the live leaderboard.',
      to: '/match/demo/predictions',
      cta: 'Make a Prediction',
    },
    {
      icon: MessageSquare,
      title: 'Moderated Fan Chat',
      desc: 'Real-time fan discussion with spam protection and AI toxicity moderation.',
      to: '/match/demo/chat',
      cta: 'Join Fan Chat',
    },
    {
      icon: Bot,
      title: 'Ask the Match (AI)',
      desc: 'Ask any question grounded strictly in stored MongoDB match data—no hallucinations.',
      to: '/match/demo/ask',
      cta: 'Ask AI Analyst',
    },
  ];

  return (
    <div className="space-y-8">
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => {
              reloadMatch();
              refreshMatches();
            }}
            className="btn-secondary !min-h-[44px] !px-3 !text-xs"
          >
            Retry
          </button>
        </div>
      )}

      <section className="relative overflow-hidden rounded-3xl border border-navy-600/70 bg-gradient-to-br from-navy-900 via-navy-800 to-navy-950 p-5 sm:p-10">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-live-bright/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-12 h-64 w-64 rounded-full bg-sky-500/10 blur-3xl" />

        <div className="relative z-10 max-w-3xl">
          <div className="badge-live">
            <span className="h-2 w-2 rounded-full bg-live-bright animate-pulse-live" />
            Always-Live AI Match Centre
          </div>
          <h1 className="mt-4 text-3xl font-black tracking-tight text-white sm:text-5xl">
            Every Ball. Every Stat.{' '}
            <span className="bg-gradient-to-r from-live-glow to-emerald-300 bg-clip-text text-transparent">
              Powered by AI.
            </span>
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-300 sm:text-base">
            Follow live cricket scores with instant WebSocket replay, AI-generated ball-by-ball
            commentary, next-over run predictions, moderated fan chat, and data-grounded match Q&A.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link to="/fixtures" className="btn-primary">
              <CalendarDays className="h-4 w-4" />
              2027 Cricket Fixtures
            </Link>
            <Link to="/match/demo" className="btn-secondary">
              <Activity className="h-4 w-4" />
              Watch Demo Match Live
            </Link>
            <Link to="/match/demo/scorecard" className="btn-secondary">
              <ClipboardList className="h-4 w-4" />
              Full Scorecard
            </Link>
            <Link to="/match/demo/leaderboard" className="btn-secondary">
              <Trophy className="h-4 w-4" />
              Leaderboard
            </Link>
          </div>
        </div>
      </section>

      {loading && !match ? (
        <LoadingSpinner label="Connecting to Krikbuzz Live match engine..." />
      ) : match ? (
        <ScoreboardBanner
          match={match}
          balls={balls}
          scorecard={scorecard}
          lastScorePulse={lastScorePulse}
          wicketAlertsEnabled={wicketAlertsEnabled}
          onEnableAlerts={enableWicketAlerts}
        />
      ) : null}

      <section>
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-white">Live & Featured Matches</h2>
            <p className="text-xs text-slate-400">Select any match to stream live commentary</p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-live-glow">
            <ShieldCheck className="h-4 w-4" />
            Real-time MongoDB backed
          </span>
        </div>

        {matches.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {matches.map((m) => (
              <MatchCard key={m.matchId} match={m} onSelect={(id) => setActiveMatchId(id)} />
            ))}
          </div>
        ) : loading ? (
          <LoadingSpinner label="Loading matches..." />
        ) : (
          <EmptyState
            icon={Activity}
            title="No Matches Available"
            description="Start the backend server and MongoDB to automatically launch the always-live demo match."
            action={
              <button
                type="button"
                onClick={() => {
                  reloadMatch();
                  refreshMatches();
                }}
                className="btn-primary"
              >
                Retry Loading Matches
              </button>
            }
          />
        )}
      </section>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {features.map(({ icon: Icon, title, desc, to, cta }) => (
          <Link key={title} to={to} className="card-hover flex flex-col justify-between p-5">
            <div>
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-live-bright/30 bg-live-bright/10 text-live-glow">
                <Icon className="h-5 w-5" />
              </div>
              <h3 className="mt-3 text-base font-bold text-white">{title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{desc}</p>
            </div>
            <div className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-live-glow">
              <Sparkles className="h-3.5 w-3.5" />
              {cta}
            </div>
          </Link>
        ))}
      </section>
    </div>
  );
}
