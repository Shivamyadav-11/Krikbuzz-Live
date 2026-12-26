import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, User } from 'lucide-react';
import { playersAPI } from '../api/client';
import LoadingSpinner from '../components/LoadingSpinner';
import EmptyState from '../components/EmptyState';

export default function PlayerProfilePage() {
  const { playerId } = useParams();
  const [player, setPlayer] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadPlayer = useCallback(() => {
    setLoading(true);
    setError('');
    playersAPI
      .get(playerId)
      .then((res) => setPlayer(res?.player || null))
      .catch((err) => setError(err.friendlyMessage || 'Player not found.'))
      .finally(() => setLoading(false));
  }, [playerId]);

  useEffect(() => {
    loadPlayer();
  }, [loadPlayer]);

  if (loading) return <LoadingSpinner label="Loading player profile..." />;
  if (error || !player) {
    return (
      <EmptyState
        icon={User}
        title="Player Not Found"
        description={error || `Could not load player "${playerId}".`}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" onClick={loadPlayer} className="btn-primary">
              Retry
            </button>
            <Link to="/teams" className="btn-secondary">
              Back to Teams
            </Link>
          </div>
        }
      />
    );
  }

  const statFormats = player.careerStats ? Object.entries(player.careerStats) : [];

  return (
    <div className="space-y-6">
      <Link to="/teams" className="inline-flex items-center gap-1.5 text-xs font-semibold text-live-glow hover:underline">
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Teams Explorer
      </Link>

      <section className="card p-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          {player.imageUrl ? (
            <img src={player.imageUrl} alt={player.fullName} className="h-24 w-24 rounded-2xl border border-navy-600 object-cover" />
          ) : (
            <div className="flex h-24 w-24 items-center justify-center rounded-2xl border border-navy-600 bg-navy-800 text-3xl font-black text-live-glow">
              {player.fullName.charAt(0)}
            </div>
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-3xl font-black text-white">{player.fullName}</h1>
              {player.dataSource === 'verified-catalog' && (
                <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                  Verified Registry • DB Sync Pending
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-slate-300">
              {player.country} • {player.rawRole || player.role.replace('_', ' ')}
            </p>
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              {player.battingStyle && (
                <span className="rounded-lg bg-navy-800 px-2.5 py-1 text-slate-200">
                  Bat: {player.battingStyle}
                </span>
              )}
              {player.bowlingStyle && (
                <span className="rounded-lg bg-navy-800 px-2.5 py-1 text-slate-200">
                  Bowl: {player.bowlingStyle}
                </span>
              )}
              {player.dateOfBirth && (
                <span className="rounded-lg bg-navy-800 px-2.5 py-1 text-slate-200">
                  DOB: {new Date(player.dateOfBirth).toISOString().slice(0, 10)}
                </span>
              )}
              <span className="rounded-lg bg-navy-950 px-2.5 py-1 font-mono text-[11px] text-slate-400">
                ID: {player.providerPlayerId || player.playerId}
              </span>
            </div>
          </div>
        </div>
      </section>

      {player.teams?.length > 0 && (
        <section className="card p-5">
          <h2 className="mb-3 text-sm font-bold text-white">Team &amp; Franchise Associations</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {player.teams.map((m, i) => (
              <Link
                key={`${m.teamId}-${m.season}-${m.format}-${i}`}
                to={`/teams/${m.teamId}`}
                className="rounded-xl border border-navy-700 bg-navy-950/60 p-3 text-xs hover:border-live-bright/50"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white">{m.teamName}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                      m.squadStatus === 'CURRENT'
                        ? 'bg-live-bright/20 text-live-glow'
                        : 'bg-slate-600/30 text-slate-300'
                    }`}
                  >
                    {m.squadStatus}
                  </span>
                </div>
                <div className="mt-1 text-slate-400">
                  {m.league} • {m.format} • Season {m.season}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px]">
                  {m.acquisitionType && m.acquisitionType !== 'UNKNOWN' && (
                    <span className="rounded bg-navy-800 px-1.5 py-0.5 font-bold text-slate-200">
                      {m.acquisitionType}
                      {m.tradedFrom ? ` from ${m.tradedFrom}` : ''}
                    </span>
                  )}
                  {typeof m.priceCr === 'number' && (
                    <span className="rounded bg-navy-800 px-1.5 py-0.5 font-semibold text-live-glow">
                      ₹{m.priceCr} Cr
                    </span>
                  )}
                  {m.isCaptain && (
                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-bold text-amber-300">
                      Captain
                    </span>
                  )}
                  {m.isOverseas && (
                    <span className="rounded bg-violet-500/20 px-1.5 py-0.5 font-bold text-violet-300">
                      Overseas
                    </span>
                  )}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="card p-5">
        <h2 className="mb-3 text-sm font-bold text-white">Career Statistics</h2>
        {statFormats.length === 0 ? (
          <div className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 text-xs text-amber-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            Career statistics have not been synced from the data provider yet.
          </div>
        ) : (
          <div className="space-y-4">
            {statFormats.map(([fmt, categories]) => (
              <div key={fmt} className="rounded-xl border border-navy-700 bg-navy-950/60 p-4">
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-live-glow">
                  {fmt.toUpperCase()}
                </h3>
                {Object.entries(categories).map(([cat, stats]) => (
                  <div key={cat} className="mb-2">
                    <div className="mb-1 text-[11px] font-semibold uppercase text-slate-400">
                      {cat}
                    </div>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                      {Object.entries(stats).map(([k, v]) => (
                        <div key={k} className="rounded-lg bg-navy-900 p-2 text-center">
                          <div className="text-[10px] uppercase text-slate-400">{k}</div>
                          <div className="text-sm font-bold text-white">{v}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
        <div className="mt-4 text-[10px] text-slate-400">
          Source: {player.sourceName} • Last updated:{' '}
          {new Date(player.lastSyncedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
        </div>
      </section>
    </div>
  );
}
