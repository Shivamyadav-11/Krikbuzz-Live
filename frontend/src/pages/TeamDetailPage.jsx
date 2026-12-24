import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, ArrowRight, Users } from 'lucide-react';
import { teamsAPI } from '../api/client';
import LoadingSpinner from '../components/LoadingSpinner';
import EmptyState from '../components/EmptyState';

function SquadSection({ title, players }) {
  if (!players || players.length === 0) return null;
  return (
    <section className="card p-5">
      <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-live-glow">
        {title} ({players.length})
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {players.map((p) => (
          <Link
            key={p.playerId}
            to={`/players/${encodeURIComponent(p.playerId)}`}
            className="flex items-center gap-3 rounded-xl border border-navy-700 bg-navy-950/60 p-3 transition-colors hover:border-live-bright/50"
          >
            {p.imageUrl ? (
              <img
                src={p.imageUrl}
                alt={p.fullName}
                className="h-10 w-10 shrink-0 rounded-lg object-cover"
                loading="lazy"
              />
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-navy-800 text-xs font-black text-slate-200">
                {p.fullName.charAt(0)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold text-white">{p.fullName}</div>
              <div className="truncate text-[11px] text-slate-400">
                {p.country}
                {p.battingStyle ? ` • ${p.battingStyle}` : ''}
              </div>
            </div>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          </Link>
        ))}
      </div>
    </section>
  );
}

export default function TeamDetailPage() {
  const { teamId } = useParams();
  const [data, setData] = useState(null);
  const [season, setSeason] = useState('');
  const [squadStatus, setSquadStatus] = useState('CURRENT');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await teamsAPI.get(teamId, {
        season: season || undefined,
        squadStatus: squadStatus || undefined,
      });
      setData(res);
    } catch (err) {
      setError(err.friendlyMessage || 'Failed to load team details.');
    } finally {
      setLoading(false);
    }
  }, [teamId, season, squadStatus]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <LoadingSpinner label="Loading team squad..." />;
  if (error || !data?.team) {
    return (
      <EmptyState
        icon={Users}
        title="Team Not Found"
        description={error || `Could not find team "${teamId}".`}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" onClick={load} className="btn-primary">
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

  const { team, squad, totalPlayers, availableSeasons, squadUnavailableReason } = data;

  return (
    <div className="space-y-6">
      <Link to="/teams" className="inline-flex items-center gap-1.5 text-xs font-semibold text-live-glow hover:underline">
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Teams Explorer
      </Link>

      <section className="card p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            {team.logoUrl ? (
              <img src={team.logoUrl} alt={team.name} className="h-12 w-16 rounded border border-navy-600 object-cover" />
            ) : (
              <div
                className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/15 text-base font-black text-white shadow"
                style={{ backgroundColor: team.primaryColor || '#1f3661' }}
              >
                {team.shortName}
              </div>
            )}
            <div>
              <h1 className="text-2xl font-black text-white">{team.name}</h1>
              <p className="text-xs text-slate-400">
                {team.shortName} • {team.country} • {(team.supportedFormats || []).join(', ')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {availableSeasons?.length > 0 && (
              <div>
                <label htmlFor="team-season-select" className="sr-only">Filter by season</label>
                <select
                  id="team-season-select"
                  value={season}
                  onChange={(e) => setSeason(e.target.value)}
                  className="input-field !w-auto !text-xs"
                >
                  <option value="">All Seasons</option>
                  {availableSeasons.map((s) => (
                    <option key={s} value={s}>Season {s}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label htmlFor="team-squad-status" className="sr-only">Filter by squad status</label>
              <select
                id="team-squad-status"
                value={squadStatus}
                onChange={(e) => setSquadStatus(e.target.value)}
                className="input-field !w-auto !text-xs"
              >
                <option value="CURRENT">Current Squad</option>
                <option value="HISTORICAL">Historical</option>
                <option value="">All Statuses</option>
              </select>
            </div>
          </div>
        </div>
      </section>

      {totalPlayers === 0 ? (
        <div className="card border-amber-400/30 p-6">
          <div className="flex items-start gap-3 text-amber-200">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <h2 className="text-sm font-bold">Squad Data Currently Unavailable</h2>
              <p className="mt-1 text-xs text-slate-300">{squadUnavailableReason}</p>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <SquadSection title="Batters" players={squad.batters} />
          <SquadSection title="Wicketkeepers" players={squad.wicketkeepers} />
          <SquadSection title="All-Rounders" players={squad.allRounders} />
          <SquadSection title="Bowlers" players={squad.bowlers} />
          <SquadSection title="Other / Role Unspecified" players={squad.unknown} />
        </div>
      )}
    </div>
  );
}
