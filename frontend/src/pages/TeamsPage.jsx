import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Globe2,
  Search,
  Shield,
  Trophy,
  Users,
} from 'lucide-react';
import { playersAPI, teamsAPI } from '../api/client';
import LoadingSpinner from '../components/LoadingSpinner';
import EmptyState from '../components/EmptyState';

const TABS = [
  { id: 'ipl', label: 'IPL', icon: Trophy },
  { id: 't20i', label: 'International T20', icon: Globe2 },
  { id: 'test', label: 'Test Cricket', icon: Shield },
  { id: 'players', label: 'Players Search', icon: Users },
];

export default function TeamsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = ['ipl', 't20i', 'test', 'players'].includes(searchParams.get('tab'))
    ? searchParams.get('tab')
    : 'ipl';
  const [tab, setTabState] = useState(initialTab);

  useEffect(() => {
    const qTab = searchParams.get('tab');
    if (qTab && ['ipl', 't20i', 'test', 'players'].includes(qTab) && qTab !== tab) {
      setTabState(qTab);
    }
  }, [searchParams, tab]);

  const setTab = (nextTab) => {
    setTabState(nextTab);
    setSearchParams({ tab: nextTab }, { replace: true });
  };
  const [search, setSearch] = useState('');
  const [format, setFormat] = useState('');
  const [country, setCountry] = useState('');
  const [role, setRole] = useState('');
  const [teams, setTeams] = useState([]);
  const [players, setPlayers] = useState([]);
  const [providerConfigured, setProviderConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (tab === 'players') {
        const res = await playersAPI.list({
          search: search || undefined,
          format: format || undefined,
          country: country || undefined,
          role: role || undefined,
          limit: 60,
        });
        setPlayers(res?.players || []);
        setProviderConfigured(Boolean(res?.providerConfigured));
      } else {
        const res = await teamsAPI.list({
          tab,
          search: search || undefined,
          country: country || undefined,
          limit: 100,
        });
        setTeams(res?.teams || []);
        setProviderConfigured(Boolean(res?.providerConfigured));
      }
    } catch (err) {
      setError(err.friendlyMessage || 'Failed to load teams and players.');
    } finally {
      setLoading(false);
    }
  }, [tab, search, format, country, role]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  return (
    <div className="space-y-6">
      <section className="card relative overflow-hidden p-6 sm:p-8">
        <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-live-bright/10 blur-3xl" />
        <div className="relative z-10">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-live-bright/40 bg-live-bright/10 px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-live-glow">
            <Users className="h-3.5 w-3.5" />
            Authentic Teams, Squads &amp; Player Profiles
          </div>
          <h1 className="mt-3 text-2xl font-black text-white sm:text-4xl">
            Cricket Teams &amp; Players Explorer
          </h1>
          <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-slate-300 sm:text-sm">
            Explore all 10 IPL franchises, Men&apos;s International T20I teams (Full &amp; Associate
            Members), and all 12 Test-playing Full Member nations. Zero invented players or stats.
          </p>
        </div>
      </section>

      {!providerConfigured && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <strong>Live player &amp; squad provider not configured:</strong> Set{' '}
            <code className="rounded bg-navy-950/80 px-1 py-0.5">CRICKET_API_KEY</code>{' '}
            (CricketData.org) in backend environment variables and run{' '}
            <strong>Admin → Sync Teams / Squads / Players</strong> to populate authentic season squads
            and career statistics. No fabricated players are shown.
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-all ${
              tab === id
                ? 'bg-live-bright text-navy-950 shadow-sm shadow-live/25'
                : 'border border-navy-700 bg-navy-900 text-slate-300 hover:border-navy-500 hover:text-white'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      <div className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative">
          <label htmlFor="teams-search" className="sr-only">
            {tab === 'players' ? 'Search player or team' : 'Search team or country'}
          </label>
          <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" aria-hidden="true" />
          <input
            id="teams-search"
            type="text"
            placeholder={tab === 'players' ? 'Search player or team...' : 'Search team or country...'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input-field !pl-9 !text-xs"
          />
        </div>
        <div>
          <label htmlFor="teams-country" className="sr-only">Filter nationality or country</label>
          <input
            id="teams-country"
            type="text"
            placeholder="Filter nationality / country"
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            className="input-field !text-xs"
          />
        </div>
        {tab === 'players' && (
          <>
            <div>
              <label htmlFor="teams-format" className="sr-only">Filter by format</label>
              <select
                id="teams-format"
                value={format}
                onChange={(e) => setFormat(e.target.value)}
                className="input-field !text-xs"
              >
                <option value="">All Formats</option>
                <option value="TEST">Test</option>
                <option value="ODI">ODI</option>
                <option value="T20I">T20I</option>
                <option value="IPL">IPL</option>
              </select>
            </div>
            <div>
              <label htmlFor="teams-role" className="sr-only">Filter by playing role</label>
              <select
                id="teams-role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                className="input-field !text-xs"
              >
                <option value="">All Roles</option>
                <option value="BATTER">Batter</option>
                <option value="WICKETKEEPER">Wicketkeeper</option>
                <option value="ALL_ROUNDER">All-Rounder</option>
                <option value="BOWLER">Bowler</option>
              </select>
            </div>
          </>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button type="button" onClick={loadData} className="btn-secondary !px-3 !text-xs">
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <LoadingSpinner label={`Loading ${tab.toUpperCase()} data...`} />
      ) : tab === 'players' ? (
        players.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No Players Synced Yet"
            description="Authentic player profiles are loaded strictly from CricketData.org. Configure CRICKET_API_KEY and sync squads or player profiles from the Admin Dashboard."
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {players.map((p) => (
              <Link
                key={p.playerId}
                to={`/players/${encodeURIComponent(p.playerId)}`}
                className="card-hover flex items-center gap-3 p-4"
              >
                {p.imageUrl ? (
                  <img
                    src={p.imageUrl}
                    alt={p.fullName}
                    className="h-12 w-12 shrink-0 rounded-xl border border-navy-600 object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-navy-600 bg-navy-800 text-sm font-black text-live-glow">
                    {p.fullName.charAt(0)}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold text-white">{p.fullName}</div>
                  <div className="text-xs text-slate-400">
                    {p.country} • {p.role.replace('_', ' ')}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {(p.supportedFormats || []).slice(0, 4).map((f) => (
                      <span
                        key={f}
                        className="rounded bg-navy-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300"
                      >
                        {f}
                      </span>
                    ))}
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              </Link>
            ))}
          </div>
        )
      ) : teams.length === 0 ? (
        <EmptyState
          icon={Trophy}
          title="No Teams Found"
          description="Sync the official team registry from Admin → Sync Teams to populate all 10 IPL franchises, Test Full Members, and T20I nations."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {teams.map((t) => (
            <Link
              key={t.teamId}
              to={`/teams/${t.teamId}`}
              className="card-hover flex flex-col justify-between p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  {t.logoUrl ? (
                    <img
                      src={t.logoUrl}
                      alt={t.name}
                      className="h-8 w-11 shrink-0 rounded border border-navy-600 object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/15 text-xs font-black text-white shadow"
                      style={{ backgroundColor: t.primaryColor || '#1f3661' }}
                    >
                      {t.shortName}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-base font-bold text-white">{t.name}</div>
                    <div className="text-xs text-slate-400">
                      {t.shortName} • {t.country}
                    </div>
                  </div>
                </div>
                <span className="shrink-0 rounded-md bg-navy-800 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                  {t.memberStatus === 'FULL_MEMBER'
                    ? 'Full Member'
                    : t.memberStatus === 'FRANCHISE'
                      ? 'IPL'
                      : 'Associate'}
                </span>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-navy-700/70 pt-3 text-xs">
                <span className="text-slate-400">
                  Squad:{' '}
                  <strong className={t.squadCount > 0 ? 'text-live-glow' : 'text-amber-300'}>
                    {t.squadCount > 0 ? `${t.squadCount} players` : 'Unavailable'}
                  </strong>
                </span>
                <span className="inline-flex items-center gap-1 font-semibold text-live-glow">
                  View Squad
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
