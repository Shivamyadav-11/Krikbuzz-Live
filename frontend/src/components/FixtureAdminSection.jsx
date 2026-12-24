import { useCallback, useEffect, useState } from 'react';
import { Calendar, Edit3, RefreshCw, Save, X } from 'lucide-react';
import { adminAPI } from '../api/client';
import { formatFixtureDateIst } from '../utils/format';

export default function FixtureAdminSection() {
  const [syncStatus, setSyncStatus] = useState(null);
  const [fixtures, setFixtures] = useState([]);
  const [filterYear, setFilterYear] = useState('2027');
  const [filterStatus, setFilterStatus] = useState('');
  const [busy, setBusy] = useState('');
  const [feedback, setFeedback] = useState({ type: '', text: '' });
  const [editing, setEditing] = useState(null); // fixture object being edited
  const [editForm, setEditForm] = useState({ status: '', venue: '', statusNote: '', reason: '' });

  const loadData = useCallback(async () => {
    try {
      const [statusRes, listRes] = await Promise.all([
        adminAPI.fixtureSyncStatus(),
        adminAPI.fixtures({
          year: filterYear || undefined,
          status: filterStatus || undefined,
          limit: 100,
        }),
      ]);
      setSyncStatus(statusRes);
      setFixtures(listRes?.fixtures || []);
    } catch (err) {
      setFeedback({ type: 'error', text: err.friendlyMessage || 'Failed to load fixture admin data.' });
    }
  }, [filterYear, filterStatus]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSync = async (mode) => {
    setBusy(mode);
    setFeedback({ type: '', text: '' });
    try {
      const res = await adminAPI.syncFixtures({ mode });
      const summary = (res?.results || [])
        .map((r) => `${r.sourceId}: ${r.status}${r.stats ? ` (+${r.stats.inserted}/~${r.stats.updated})` : ''}`)
        .join(' | ');
      setFeedback({ type: 'success', text: `Sync complete — ${summary}` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', text: err.friendlyMessage || 'Sync failed.' });
    } finally {
      setBusy('');
    }
  };

  const openEdit = (f) => {
    setEditing(f);
    setEditForm({
      status: f.status,
      venue: f.venue,
      statusNote: f.statusNote || '',
      reason: '',
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    setBusy('save');
    try {
      await adminAPI.updateFixture(editing.fixtureId, editForm);
      setFeedback({ type: 'success', text: `Updated ${editing.fixtureId} (audit logged).` });
      setEditing(null);
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', text: err.friendlyMessage || 'Failed to update fixture.' });
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-700 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold text-white">
            <Calendar className="h-4 w-4 text-live-glow" />
            2027 Cricket Fixtures &amp; Sync Management
          </h2>
          <p className="text-[11px] text-slate-400">
            Lock backend: <strong className="text-slate-200">{syncStatus?.lockBackend || '—'}</strong> •{' '}
            Scheduler: <strong className="text-slate-200">{syncStatus?.schedulerEnabled ? 'Active' : 'Disabled'}</strong>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            disabled={Boolean(busy)}
            onClick={() => handleSync('upcoming')}
            className="btn-primary !px-3 !py-1.5 !text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === 'upcoming' ? 'animate-spin' : ''}`} />
            Sync Fixtures
          </button>
          <button
            disabled={Boolean(busy)}
            onClick={() => handleSync('live')}
            className="btn-secondary !px-3 !py-1.5 !text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === 'live' ? 'animate-spin' : ''}`} />
            Sync Live Scores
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

      {syncStatus?.providers?.length > 0 && (
        <div className="grid gap-3 border-b border-navy-800 px-5 py-4 md:grid-cols-2">
          {syncStatus.providers.map((p) => (
            <div key={p.sourceId} className="rounded-xl border border-navy-700 bg-navy-950/60 p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-white">{p.name}</span>
                <span
                  className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                    p.configured ? 'bg-live-bright/20 text-live-glow' : 'bg-amber-500/20 text-amber-300'
                  }`}
                >
                  {p.configured ? 'CONFIGURED' : 'NOT CONFIGURED'}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-400">{p.coverageNotes}</p>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-navy-800 px-5 py-3 text-xs">
        <select
          value={filterYear}
          onChange={(e) => setFilterYear(e.target.value)}
          className="input-field !w-auto !py-1.5 !text-xs"
        >
          <option value="">All Years</option>
          <option value="2027">2027</option>
          <option value="2026">2026</option>
        </select>
        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="input-field !w-auto !py-1.5 !text-xs"
        >
          <option value="">All Statuses</option>
          {['UPCOMING', 'LIVE', 'INNINGS_BREAK', 'STUMPS', 'DELAYED', 'INTERRUPTED', 'COMPLETED', 'ABANDONED', 'POSTPONED', 'CANCELLED'].map((st) => (
            <option key={st} value={st}>{st}</option>
          ))}
        </select>
        <span className="text-slate-400">{fixtures.length} fixture(s) loaded</span>
      </div>

      <div className="max-h-96 overflow-y-auto">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 bg-navy-950 text-[11px] uppercase text-slate-400">
            <tr>
              <th className="px-4 py-2.5">Match</th>
              <th className="px-4 py-2.5">Competition</th>
              <th className="px-4 py-2.5">Date (IST)</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-right">Edit</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-navy-800">
            {fixtures.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                  No fixtures imported yet. Click &quot;Sync Fixtures&quot; to import verified 2027 schedules.
                </td>
              </tr>
            ) : (
              fixtures.map((f) => (
                <tr key={f.fixtureId}>
                  <td className="px-4 py-2.5 font-semibold text-white">
                    {f.teamA?.name} vs {f.teamB?.name}
                  </td>
                  <td className="px-4 py-2.5 text-slate-400">{f.competitionName}</td>
                  <td className="px-4 py-2.5 text-slate-300">
                    {formatFixtureDateIst(f.startTimeUtc, f.startTimeConfirmed)}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="rounded bg-navy-800 px-2 py-0.5 text-[10px] font-bold text-slate-200">
                      {f.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      onClick={() => openEdit(f)}
                      className="inline-flex items-center gap-1 text-live-glow hover:underline"
                    >
                      <Edit3 className="h-3 w-3" />
                      Edit
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="border-t border-navy-700 bg-navy-950/90 p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
              Audit-Logged Correction: {editing.teamA?.name} vs {editing.teamB?.name}
            </h3>
            <button onClick={() => setEditing(null)} className="text-slate-400 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <select
              value={editForm.status}
              onChange={(e) => setEditForm((p) => ({ ...p, status: e.target.value }))}
              className="input-field !py-2 !text-xs"
            >
              {['UPCOMING', 'LIVE', 'INNINGS_BREAK', 'STUMPS', 'DELAYED', 'INTERRUPTED', 'COMPLETED', 'ABANDONED', 'POSTPONED', 'CANCELLED'].map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
            <input
              type="text"
              value={editForm.venue}
              onChange={(e) => setEditForm((p) => ({ ...p, venue: e.target.value }))}
              placeholder="Venue"
              className="input-field !py-2 !text-xs"
            />
            <input
              type="text"
              value={editForm.statusNote}
              onChange={(e) => setEditForm((p) => ({ ...p, statusNote: e.target.value }))}
              placeholder="Status note (e.g. Rain delay)"
              className="input-field !py-2 !text-xs"
            />
            <input
              type="text"
              value={editForm.reason}
              onChange={(e) => setEditForm((p) => ({ ...p, reason: e.target.value }))}
              placeholder="Audit reason"
              className="input-field !py-2 !text-xs"
            />
          </div>
          <button
            disabled={busy === 'save'}
            onClick={saveEdit}
            className="btn-primary mt-3 !px-4 !py-1.5 !text-xs"
          >
            <Save className="h-3.5 w-3.5" />
            Save With Audit Log
          </button>
        </div>
      )}

      {syncStatus?.recentLogs?.length > 0 && (
        <div className="border-t border-navy-800 px-5 py-4">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-400">
            Recent Sync History
          </h3>
          <div className="max-h-48 space-y-1.5 overflow-y-auto text-[11px]">
            {syncStatus.recentLogs.slice(0, 8).map((log) => (
              <div key={log._id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-navy-950/60 px-3 py-1.5">
                <span className="font-mono text-slate-300">{log.sourceId} • {log.jobType}</span>
                <span className="text-slate-400">
                  <strong className={log.status === 'FAILED' ? 'text-rose-300' : 'text-live-glow'}>{log.status}</strong>{' '}
                  • +{log.stats?.inserted ?? 0}/~{log.stats?.updated ?? 0} • {log.lockBackend}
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
