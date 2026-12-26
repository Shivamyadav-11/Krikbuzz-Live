import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Bot,
  CalendarDays,
  CheckCircle2,
  Clock,
  Globe,
  MessageSquare,
  RefreshCw,
  Shield,
  Target,
  Trophy,
  Users,
} from 'lucide-react';
import { useMatch } from '../context/MatchContext';
import { fixtureAPI, teamsAPI } from '../api/client';
import MatchCard from '../components/MatchCard';
import FixtureCard from '../components/FixtureCard';
import ScoreboardBanner from '../components/ScoreboardBanner';
import EmptyState from '../components/EmptyState';
import { MatchCardSkeleton, ScoreboardSkeleton } from '../components/SkeletonLoader';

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

  const [upcomingFixtures, setUpcomingFixtures] = useState([]);
  const [recentResults, setRecentResults] = useState([]);
  const [popularTeams, setPopularTeams] = useState([]);
  const [sectionsLoading, setSectionsLoading] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all([
      fixtureAPI.list({ view: 'upcoming', limit: 6 }).catch(() => ({ fixtures: [] })),
      fixtureAPI.list({ view: 'completed', limit: 4 }).catch(() => ({ fixtures: [] })),
      teamsAPI.list({ league: 'IPL', limit: 6 }).catch(() => ({ teams: [] })),
    ])
      .then(([upRes, compRes, teamRes]) => {
        if (!active) return;
        setUpcomingFixtures(Array.isArray(upRes?.fixtures) ? upRes.fixtures : []);
        setRecentResults(Array.isArray(compRes?.fixtures) ? compRes.fixtures : []);
        setPopularTeams(Array.isArray(teamRes?.teams) ? teamRes.teams : []);
      })
      .finally(() => {
        if (active) setSectionsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const hubs = [
    {
      title: 'IPL Franchises',
      desc: 'Explore all 10 IPL franchises and synced squads.',
      to: '/teams?tab=ipl',
      icon: Trophy,
      accent: 'text-amber-300 border-amber-400/30 bg-amber-500/10',
    },
    {
      title: 'International T20',
      desc: 'Men’s & Women’s T20I Full and Associate nations.',
      to: '/teams?tab=t20i',
      icon: Globe,
      accent: 'text-sky-300 border-sky-400/30 bg-sky-500/10',
    },
    {
      title: 'Test Cricket',
      desc: 'All 12 Test-playing nations and red-ball records.',
      to: '/teams?tab=test',
      icon: Shield,
      accent: 'text-emerald-300 border-emerald-400/30 bg-emerald-500/10',
    },
    {
      title: '2027 World Cup & Schedule',
      desc: 'Verified official 2027 fixtures in IST timezone.',
      to: '/fixtures',
      icon: CalendarDays,
      accent: 'text-live-glow border-live-bright/30 bg-live-bright/10',
    },
  ];

  const liveMatches = matches.filter((m) => m.status === 'LIVE');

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
            className="btn-secondary !min-h-[40px] !px-3 !text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* Horizontal Broadcast Score Strip */}
      <section aria-label="Featured live matches">
        <div className="mb-3 flex items-center justify-between">
          <h1 className="flex items-center gap-2 text-lg font-black tracking-tight text-white sm:text-xl">
            <span className="h-2.5 w-2.5 rounded-full bg-live-bright animate-pulse-live" aria-hidden="true" />
            Live Match Centre
          </h1>
          <Link to="/fixtures" className="inline-flex items-center gap-1 text-xs font-semibold text-live-glow hover:underline">
            All Fixtures
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {loading && matches.length === 0 ? (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            <MatchCardSkeleton />
            <MatchCardSkeleton />
            <MatchCardSkeleton />
          </div>
        ) : matches.length > 0 ? (
          <div className="no-scrollbar flex gap-4 overflow-x-auto pb-1 lg:grid lg:grid-cols-3 lg:overflow-visible">
            {matches.map((m) => (
              <MatchCard key={m.matchId} match={m} compact onSelect={(id) => setActiveMatchId(id)} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={Activity}
            title="No Live Matches Right Now"
            description="No verified live match is active right now. Start the backend or check upcoming 2027 fixtures."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    reloadMatch();
                    refreshMatches();
                  }}
                  className="btn-primary"
                >
                  Retry
                </button>
                <Link to="/fixtures" className="btn-secondary">
                  Browse 2027 Fixtures
                </Link>
              </div>
            }
          />
        )}
      </section>

      {/* Featured Hero Scoreboard */}
      <section aria-label="Featured match scoreboard">
        {loading && !match ? (
          <ScoreboardSkeleton />
        ) : match ? (
          <div className="space-y-3">
            <ScoreboardBanner
              match={match}
              balls={balls}
              scorecard={scorecard}
              lastScorePulse={lastScorePulse}
              wicketAlertsEnabled={wicketAlertsEnabled}
              onEnableAlerts={enableWicketAlerts}
            />
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <Link to={`/match/${match.matchId}`} className="btn-primary !text-xs">
                <Activity className="h-4 w-4" aria-hidden="true" />
                Live Centre
              </Link>
              <Link to={`/match/${match.matchId}/scorecard`} className="btn-secondary !text-xs">
                Full Scorecard
              </Link>
              <Link to={`/match/${match.matchId}/predictions`} className="btn-secondary !text-xs">
                <Target className="h-4 w-4 text-live-glow" aria-hidden="true" />
                Predict Over
              </Link>
              <Link to={`/match/${match.matchId}/ask`} className="btn-secondary !text-xs">
                <Bot className="h-4 w-4 text-sky-400" aria-hidden="true" />
                Ask the Match
              </Link>
            </div>
          </div>
        ) : null}
      </section>

      {/* Competition Hubs (IPL / T20I / Test / 2027 Fixtures) */}
      <section aria-label="Cricket categories">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">Explore Cricket</h2>
          <span className="text-xs text-slate-400">
            {liveMatches.length} active feed{liveMatches.length === 1 ? '' : 's'}
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {hubs.map(({ title, desc, to, icon: Icon, accent }) => (
            <Link key={title} to={to} className="card-hover flex items-start gap-3.5 p-4">
              <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${accent}`}>
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white">{title}</h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-300">{desc}</p>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* Upcoming Official Fixtures */}
      <section aria-label="Upcoming matches">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-bold text-white">
            <Clock className="h-5 w-5 text-sky-400" aria-hidden="true" />
            Upcoming Matches
          </h2>
          <Link to="/fixtures" className="inline-flex items-center gap-1 text-xs font-semibold text-live-glow hover:underline">
            Full Calendar
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {sectionsLoading ? (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            <MatchCardSkeleton />
            <MatchCardSkeleton />
            <MatchCardSkeleton />
          </div>
        ) : upcomingFixtures.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {upcomingFixtures.map((fix) => (
              <FixtureCard key={fix.fixtureId} fixture={fix} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={CalendarDays}
            title="No Upcoming Fixtures Loaded"
            description="Official 2027 fixtures will appear here once synced from the Admin Dashboard."
            action={
              <Link to="/fixtures" className="btn-secondary">
                View Fixtures Page
              </Link>
            }
          />
        )}
      </section>

      {/* Recent Results (only shown when verified completed fixtures exist) */}
      {recentResults.length > 0 && (
        <section aria-label="Recent results">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-lg font-bold text-white">
              <CheckCircle2 className="h-5 w-5 text-live-glow" aria-hidden="true" />
              Recent Results
            </h2>
            <Link to="/fixtures" className="text-xs font-semibold text-live-glow hover:underline">
              See All
            </Link>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {recentResults.map((fix) => (
              <FixtureCard key={fix.fixtureId} fixture={fix} />
            ))}
          </div>
        </section>
      )}

      {/* Popular Teams & Community */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="lg:col-span-8" aria-label="Popular teams">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-lg font-bold text-white">
              <Users className="h-5 w-5 text-live-glow" aria-hidden="true" />
              Popular Teams
            </h2>
            <Link to="/teams" className="text-xs font-semibold text-live-glow hover:underline">
              All Teams &amp; Players
            </Link>
          </div>
          {popularTeams.length > 0 ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {popularTeams.map((t) => (
                <Link key={t.teamId} to={`/teams/${t.teamId}`} className="card-hover flex items-center gap-3 p-3.5">
                  <div
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/15 text-xs font-black text-white"
                    style={{ backgroundColor: t.primaryColor || '#131e33' }}
                  >
                    {t.shortName}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-white">{t.name}</div>
                    <div className="text-[11px] text-slate-400">{t.league}</div>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="card p-5 text-xs text-slate-300">
              Sync teams from the Admin Dashboard to browse IPL, International T20, and Test squads.
            </div>
          )}
        </section>

        <section className="lg:col-span-4" aria-label="Fan community">
          <h2 className="mb-3 text-lg font-bold text-white">Fan Zone</h2>
          <div className="space-y-2.5">
            <Link to="/match/demo/predictions" className="card-hover flex items-center justify-between p-4">
              <div className="flex items-center gap-3">
                <Target className="h-5 w-5 text-live-glow" aria-hidden="true" />
                <div>
                  <div className="text-sm font-bold text-white">Over Predictions</div>
                  <div className="text-xs text-slate-400">Predict runs &amp; win points</div>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </Link>
            <Link to="/match/demo/chat" className="card-hover flex items-center justify-between p-4">
              <div className="flex items-center gap-3">
                <MessageSquare className="h-5 w-5 text-sky-400" aria-hidden="true" />
                <div>
                  <div className="text-sm font-bold text-white">Moderated Fan Chat</div>
                  <div className="text-xs text-slate-400">Live match reactions</div>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </Link>
            <Link to="/match/demo/leaderboard" className="card-hover flex items-center justify-between p-4">
              <div className="flex items-center gap-3">
                <Trophy className="h-5 w-5 text-amber-300" aria-hidden="true" />
                <div>
                  <div className="text-sm font-bold text-white">Leaderboard</div>
                  <div className="text-xs text-slate-400">Top match predictors</div>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
