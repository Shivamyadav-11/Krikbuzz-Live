import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Users } from 'lucide-react';
import { adminAPI } from '../api/client';

export default function TeamPlayerAdminSection() {
  const [status, setStatus] = useState(null);
  const [seriesId, setSeriesId] = useState('');
  const [league, setLeague] = useState('IPL');
  const [format, setFormat] = useState('IPL');
  const [season, setSeason] = useState('2027');
  const [playerSearch, setPlayerSearch] = useState('');
  const [busy, setBusy] = useState('');
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  const loadStatus = useCallback(async () => {
    try {
      const res = await adminAPI.teamSyncStatus();
      setStatus(res);
    } catch (err) {
      setFeedback({ type: 'error', text: err.friendlyMessage || 'Failed to load team sync status.' });
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const runSync = async (action) => {
    setBusy(action);
    setFeedback({ type: '', text: '' });
    try {
      let res;
      if (action === 'teams') res = await adminAPI.syncTeams();
      else if (action === 'iplTeams') res = await adminAPI.syncIplTeams();
      else if (action === 'iplSquads') res = await adminAPI.syncIplSquads();
      else if (action === 'intlTeams') res = await adminAPI.syncInternationalTeams();
      else if (action === 't20iSquads') res = await adminAPI.syncT20iSquads({ seriesId, season });
      else if (action === 'testSquads') res = await adminAPI.syncTestSquads({ seriesId, season });
      else if (action === 'ipl2027') res = await adminAPI.syncIpl2027();
      else if (action === 'squads') res = await adminAPI.syncSquads({ seriesId, league, format, season });
      else res = await adminAPI.syncPlayers({ search: playerSearch, maxPlayers: 10 });
      const s = res.stats;
      const statsText = s
        ? ` (+${s.inserted ?? 0} ins / ~${s.updated ?? 0} upd / ${s.skipped ?? 0} skip / ${s.errors ?? 0} err)`
        : '';
      setFeedback({
        type: res.status === 'FAILED' ? 'error' : 'success',
        text: `${action.toUpperCase()} sync: ${res.status}${statsText}${res.reason ? ` — ${res.reason}` : ''}${res.error ? ` — ${res.error}` : ''}`,
      });
      await loadStatus();
    } catch (err) {
      setFeedback({ type: 'error', text: err.friendlyMessage || `${action} sync failed.` });
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-700 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold text-white">
            <Users className="h-4 w-4 text-live-glow" />
            Teams, Squads &amp; Player Profiles Sync
          </h2>
          <p className="text-[11px] text-slate-400">
            Teams: <strong className="text-white">{status?.counts?.teams ?? 0}</strong> •{' '}
            Players: <strong className="text-white">{status?.counts?.players ?? 0}</strong> •{' '}
            Provider:{' '}
            <strong className={status?.provider?.configured ? 'text-live-glow' : 'text-amber-300'}>
              {status?.provider?.configured ? 'Configured' : 'Not Configured'}
            </strong>
            {status?.provider?.configured && ` (${status.provider.hitsToday}/${status.provider.rateLimitPerDay} hits today)`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            disabled={Boolean(busy)}
            onClick={() => runSync('iplTeams')}
            className="btn-secondary !px-3 !py-1.5 !text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === 'iplTeams' ? 'animate-spin' : ''}`} />
            Sync IPL Teams
          </button>
          <button
            disabled={Boolean(busy)}
            onClick={() => runSync('iplSquads')}
            className="btn-primary !px-3 !py-1.5 !text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === 'iplSquads' ? 'animate-spin' : ''}`} />
            Sync IPL Squads
          </button>
          <button
            disabled={Boolean(busy)}
            onClick={() => runSync('intlTeams')}
            className="btn-secondary !px-3 !py-1.5 !text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === 'intlTeams' ? 'animate-spin' : ''}`} />
            Sync International Teams
          </button>
          <button
            disabled={Boolean(busy)}
            onClick={() => runSync('t20iSquads')}
            className="btn-secondary !px-3 !py-1.5 !text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === 't20iSquads' ? 'animate-spin' : ''}`} />
            Sync T20I Squads
          </button>
          <button
            disabled={Boolean(busy)}
            onClick={() => runSync('testSquads')}
            className="btn-secondary !px-3 !py-1.5 !text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === 'testSquads' ? 'animate-spin' : ''}`} />
            Sync Test Squads
          </button>
        </div>
      </div>

      {feedback.text && (
        <div
          className={`mx-5 mt-4 rounded-xl border px-3 py-2 text-xs ${
            feedback.type === 'success'
              ? 'border-live-bright/40 bg-live-bright/10 text-live-glow'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="grid gap-4 p-5 lg:grid-cols-2">
        <div className="space-y-2 rounded-xl border border-navy-700 bg-navy-950/60 p-4 text-xs">
          <div className="font-bold text-white">Sync Season Squads (CricketData.org)</div>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              placeholder="Series ID (from provider)"
              value={seriesId}
              onChange={(e) => setSeriesId(e.target.value)}
              className="input-field !py-1.5 !text-xs"
            />
            <input
              type="text"
              placeholder="Season (e.g. 2027)"
              value={season}
              onChange={(e) => setSeason(e.target.value)}
              className="input-field !py-1.5 !text-xs"
            />
            <select value={league} onChange={(e) => setLeague(e.target.value)} className="input-field !py-1.5 !text-xs">
              <option value="IPL">IPL</option>
              <option value="T20I">T20I</option>
              <option value="TEST">TEST</option>
            </select>
            <select value={format} onChange={(e) => setFormat(e.target.value)} className="input-field !py-1.5 !text-xs">
              <option value="IPL">IPL</option>
              <option value="T20I">T20I</option>
              <option value="TEST">TEST</option>
              <option value="ODI">ODI</option>
            </select>
          </div>
          <button
            disabled={Boolean(busy)}
            onClick={() => runSync('squads')}
            className="btn-secondary !px-3 !py-1.5 !text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === 'squads' ? 'animate-spin' : ''}`} />
            Sync Squads
          </button>
        </div>

        <div className="space-y-2 rounded-xl border border-navy-700 bg-navy-950/60 p-4 text-xs">
          <div className="font-bold text-white">Sync Player Profiles &amp; Career Stats</div>
          <input
            type="text"
            placeholder="Optional player search (blank syncs unsynced players)"
            value={playerSearch}
            onChange={(e) => setPlayerSearch(e.target.value)}
            className="input-field !py-1.5 !text-xs"
          />
          <button
            disabled={Boolean(busy)}
            onClick={() => runSync('players')}
            className="btn-secondary !px-3 !py-1.5 !text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === 'players' ? 'animate-spin' : ''}`} />
            Sync Player Profiles
          </button>
        </div>
      </div>

      {status?.recentLogs?.length > 0 && (
        <div className="border-t border-navy-800 px-5 py-3">
          <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Recent Team / Squad / Player Sync Logs
          </div>
          <div className="space-y-1 text-[11px]">
            {status.recentLogs.slice(0, 6).map((log) => (
              <div key={log._id} className="flex flex-wrap justify-between gap-2 rounded bg-navy-950/60 px-2.5 py-1">
                <span className="font-mono text-slate-300">{log.jobType} • {log.sourceId}</span>
                <span className="text-slate-400">
                  <strong className={log.status === 'FAILED' ? 'text-rose-300' : 'text-live-glow'}>{log.status}</strong>{' '}
                  • +{log.stats?.inserted ?? 0}/~{log.stats?.updated ?? 0}
                  {log.errorSummary ? ` • ${log.errorSummary}` : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
