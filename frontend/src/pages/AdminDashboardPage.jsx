import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  StepForward,
  Users,
} from 'lucide-react';
import { adminAPI } from '../api/client';
import { useMatch } from '../context/MatchContext';
import FixtureAdminSection from '../components/FixtureAdminSection';
import TeamPlayerAdminSection from '../components/TeamPlayerAdminSection';
import IplSimAdminSection from '../components/IplSimAdminSection';
import DemoTeamSelectorSection from '../components/DemoTeamSelectorSection';
import LoadingSpinner from '../components/LoadingSpinner';
import { formatTimeWithSeconds } from '../utils/format';

export default function AdminDashboardPage() {
  const { reloadMatch, refreshMatches } = useMatch();
  const [overview, setOverview] = useState(null);
  const [users, setUsers] = useState([]);
  const [moderation, setModeration] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState('');
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, us, mod] = await Promise.all([
        adminAPI.overview(),
        adminAPI.users(),
        adminAPI.moderation(),
      ]);
      setOverview(ov);
      setUsers(ov?.users || us?.users || []);
      setModeration(mod?.logs || []);
    } catch (err) {
      setFeedback({ type: 'error', text: err.friendlyMessage || 'Failed to load admin data.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const runAction = async (matchId, action, label) => {
    setActionBusy(`${matchId}-${action}`);
    setFeedback({ type: '', text: '' });
    try {
      const res = await adminAPI.simulate(matchId, action);
      setFeedback({ type: 'success', text: res?.message || `${label} executed for ${matchId}.` });
      await loadAll();
      refreshMatches();
      if (action === 'reset') reloadMatch();
    } catch (err) {
      setFeedback({ type: 'error', text: err.friendlyMessage || `${label} failed.` });
    } finally {
      setActionBusy('');
    }
  };

  if (loading && !overview) return <LoadingSpinner label="Loading Admin Dashboard..." />;

  const stats = overview?.stats || {};
  const matches = overview?.matches || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black text-white">
            <Shield className="h-6 w-6 text-amber-300" />
            Admin Dashboard
          </h1>
          <p className="text-xs text-slate-400">
            Manage live simulation, users, match statistics, and AI moderation logs.
          </p>
        </div>
        <button onClick={loadAll} className="btn-secondary !text-xs">
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Data
        </button>
      </div>

      {feedback.text && (
        <div
          role="alert"
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            feedback.type === 'success'
              ? 'border-live-bright/40 bg-live-bright/10 text-live-glow'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
          }`}
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {feedback.text}
          </span>
          {feedback.type === 'error' && (
            <button type="button" onClick={loadAll} className="btn-secondary !px-3 !text-xs">
              Retry
            </button>
          )}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Total Users</span>
            <Users className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 text-3xl font-black text-white">{stats.totalUsers ?? 0}</div>
        </div>
        <div className="card p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Matches</span>
            <Activity className="h-4 w-4 text-live-glow" />
          </div>
          <div className="mt-2 text-3xl font-black text-white">{stats.totalMatches ?? 0}</div>
        </div>
        <div className="card p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Balls Stored</span>
            <StepForward className="h-4 w-4 text-emerald-300" />
          </div>
          <div className="mt-2 text-3xl font-black text-white">{stats.totalBalls ?? 0}</div>
        </div>
        <div className="card p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Blocked Chats</span>
            <ShieldAlert className="h-4 w-4 text-rose-400" />
          </div>
          <div className="mt-2 text-3xl font-black text-rose-300">{stats.rejectedChats ?? 0}</div>
        </div>
      </div>

      <section className="card overflow-hidden">
        <div className="border-b border-navy-700 px-5 py-3.5">
          <h2 className="text-sm font-bold text-white">Matches & Simulator Controls</h2>
        </div>
        <div className="divide-y divide-navy-800">
          {matches.map((m) => (
            <div
              key={m.matchId}
              className="flex flex-col gap-4 px-5 py-4 lg:flex-row lg:items-center lg:justify-between"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-white">{m.title}</span>
                  <span className="rounded bg-navy-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                    {m.matchId}
                  </span>
                  <span className="rounded-full bg-live-bright/15 px-2.5 py-0.5 text-[11px] font-bold text-live-glow">
                    {m.status}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-400">
                  Score: <strong className="text-white">{m.score}/{m.wickets}</strong> (
                  {m.metadata?.oversDisplay || '0.0'} ov) • Simulator:{' '}
                  <strong className={m.simulatorActive ? 'text-live-glow' : 'text-amber-300'}>
                    {m.simulatorActive ? 'Running' : 'Paused'}
                  </strong>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  disabled={Boolean(actionBusy)}
                  onClick={() => runAction(m.matchId, 'step', 'Simulate Ball')}
                  className="btn-primary !px-3 !py-1.5 !text-xs"
                >
                  <StepForward className="h-3.5 w-3.5" />
                  Simulate 1 Ball
                </button>
                {m.simulatorActive ? (
                  <button
                    disabled={Boolean(actionBusy)}
                    onClick={() => runAction(m.matchId, 'pause', 'Pause Simulator')}
                    className="btn-secondary !px-3 !py-1.5 !text-xs"
                  >
                    <Pause className="h-3.5 w-3.5 text-amber-300" />
                    Pause
                  </button>
                ) : (
                  <button
                    disabled={Boolean(actionBusy)}
                    onClick={() => runAction(m.matchId, 'start', 'Start Simulator')}
                    className="btn-secondary !px-3 !py-1.5 !text-xs"
                  >
                    <Play className="h-3.5 w-3.5 text-live-glow" />
                    Start / Resume
                  </button>
                )}
                <button
                  disabled={Boolean(actionBusy)}
                  onClick={() => runAction(m.matchId, 'reset', 'Reset Match')}
                  className="btn-danger !px-3 !py-1.5 !text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <DemoTeamSelectorSection onUpdated={loadAll} />

      <FixtureAdminSection />

      <IplSimAdminSection />

      <TeamPlayerAdminSection />

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card overflow-hidden">
          <div className="border-b border-navy-700 px-5 py-3.5">
            <h2 className="text-sm font-bold text-white">Registered Users ({users.length})</h2>
          </div>
          <div className="max-h-80 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-navy-950 text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">Name</th>
                  <th className="px-4 py-2.5">Email</th>
                  <th className="px-4 py-2.5 text-right">Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {users.map((u) => (
                  <tr key={u._id || u.id}>
                    <td className="px-4 py-2.5 font-semibold text-white">{u.name}</td>
                    <td className="px-4 py-2.5 text-slate-400">{u.email}</td>
                    <td className="px-4 py-2.5 text-right">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                          String(u.role || '').toLowerCase() === 'admin'
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-navy-700 text-slate-300'
                        }`}
                      >
                        {u.role}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card overflow-hidden">
          <div className="border-b border-navy-700 px-5 py-3.5">
            <h2 className="text-sm font-bold text-white">Chat Moderation Log</h2>
          </div>
          <div className="max-h-80 divide-y divide-navy-800 overflow-y-auto">
            {moderation.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                No rejected or moderated messages recorded yet.
              </div>
            ) : (
              moderation.map((m) => (
                <div key={m._id} className="px-4 py-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">{m.userName || 'Fan'}</span>
                    <span className="rounded bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                      {m.moderationStatus}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-300">{m.text}</p>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                    <span>{m.moderationReason || 'Policy violation'}</span>
                    <span>{formatTimeWithSeconds(m.timestamp)}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
