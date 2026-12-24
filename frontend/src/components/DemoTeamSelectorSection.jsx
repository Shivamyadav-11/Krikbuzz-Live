import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, RotateCcw, Users } from 'lucide-react';
import { adminAPI } from '../api/client';

export default function DemoTeamSelectorSection({ onUpdated }) {
  const [data, setData] = useState(null);
  const [teamAId, setTeamAId] = useState('');
  const [teamBId, setTeamBId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminAPI.demoTeams();
      setData(res);
      if (!teamAId && res?.teams?.length >= 2) {
        const eligible = res.teams.filter((t) => t.eligible);
        if (eligible.length >= 2) {
          setTeamAId(eligible[0].teamId);
          setTeamBId(eligible[1].teamId);
        }
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err.friendlyMessage || 'Failed to load demo team options.' });
    } finally {
      setLoading(false);
    }
  }, [teamAId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSave = async (e) => {
    e.preventDefault();
    if (!teamAId || !teamBId || teamAId === teamBId) {
      setFeedback({ type: 'error', text: 'Select two different teams.' });
      return;
    }
    setSaving(true);
    setFeedback({ type: '', text: '' });
    try {
      const res = await adminAPI.setDemoTeams({ teamAId, teamBId });
      setFeedback({
        type: res.fallback ? 'warning' : 'success',
        text: res.message || 'Demo teams scheduled for the next cycle.',
      });
      await load();
      if (onUpdated) onUpdated();
    } catch (err) {
      setFeedback({ type: 'error', text: err.friendlyMessage || 'Failed to schedule demo teams.' });
    } finally {
      setSaving(false);
    }
  };

  const handleUseFictional = async () => {
    setSaving(true);
    setFeedback({ type: '', text: '' });
    try {
      const res = await adminAPI.setDemoTeams({ useFictional: true });
      setFeedback({ type: 'success', text: res.message || 'Fictional teams scheduled for the next cycle.' });
      await load();
      if (onUpdated) onUpdated();
    } catch (err) {
      setFeedback({ type: 'error', text: err.friendlyMessage || 'Failed to reset to fictional teams.' });
    } finally {
      setSaving(false);
    }
  };

  const teams = data?.teams || [];
  const active = data?.activeMatch;
  const pending = data?.pendingDemoTeams;

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 px-5 py-3.5">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold text-white">
            <Users className="h-4 w-4 text-live-glow" />
            Demo Match Team Selection
          </h2>
          <p className="mt-0.5 text-[11px] text-slate-400">
            Choose two teams from verified Team/Player squads. Changes apply from the next cycle. No
            official logos are displayed.
          </p>
        </div>
        <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-bold text-amber-300">
          {data?.disclaimer || 'Simulated - not a real match'}
        </span>
      </div>

      <div className="space-y-4 p-5 text-xs">
        {feedback.text && (
          <div
            role="alert"
            className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 ${
              feedback.type === 'success'
                ? 'border-live-bright/40 bg-live-bright/10 text-live-glow'
                : feedback.type === 'warning'
                  ? 'border-amber-400/40 bg-amber-500/10 text-amber-200'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            {feedback.text}
            {feedback.type === 'error' && (
              <button
                type="button"
                onClick={load}
                className="btn-secondary ml-auto !px-3 !text-xs"
              >
                Retry
              </button>
            )}
          </div>
        )}

        {active && (
          <div className="grid gap-3 rounded-xl border border-navy-700 bg-navy-950/60 p-3.5 sm:grid-cols-2">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Active Cycle #{data?.currentCycle ?? 1}
              </div>
              <div className="mt-1 font-bold text-white">{active.title}</div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {active.useRealSquads ? 'Verified real squads' : 'Fictional fallback teams'}
                {active.fallbackReason ? ` • ${active.fallbackReason}` : ''}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Next Cycle Queue
              </div>
              {pending ? (
                <div className="mt-1 text-slate-200">
                  <div className="font-semibold">
                    {pending.useRealSquads
                      ? `${pending.title} (from cycle ${pending.effectiveFromCycle})`
                      : `Fictional teams (from cycle ${pending.effectiveFromCycle})`}
                  </div>
                  {pending.fallbackReason && (
                    <div className="mt-0.5 text-[11px] text-amber-300">{pending.fallbackReason}</div>
                  )}
                </div>
              ) : (
                <div className="mt-1 text-slate-400">No change staged (keeps current teams).</div>
              )}
            </div>
          </div>
        )}

        <form onSubmit={handleSave} className="grid gap-3 sm:grid-cols-12 sm:items-end">
          <div className="sm:col-span-5">
            <label htmlFor="demo-team-a" className="mb-1 block text-[11px] font-semibold text-slate-200">
              Team A
            </label>
            <select
              id="demo-team-a"
              value={teamAId}
              disabled={loading || saving}
              onChange={(e) => setTeamAId(e.target.value)}
              className="input-field !text-xs"
            >
              <option value="">Select Team A...</option>
              {teams.map((t) => (
                <option key={t.teamId} value={t.teamId}>
                  {t.name} ({t.short}) — {t.eligible ? `${t.squadCount} verified` : `Incomplete (${t.squadCount}/11)`}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-5">
            <label htmlFor="demo-team-b" className="mb-1 block text-[11px] font-semibold text-slate-200">
              Team B
            </label>
            <select
              id="demo-team-b"
              value={teamBId}
              disabled={loading || saving}
              onChange={(e) => setTeamBId(e.target.value)}
              className="input-field !text-xs"
            >
              <option value="">Select Team B...</option>
              {teams.map((t) => (
                <option key={t.teamId} value={t.teamId}>
                  {t.name} ({t.short}) — {t.eligible ? `${t.squadCount} verified` : `Incomplete (${t.squadCount}/11)`}
                </option>
              ))}
            </select>
          </div>

          <div className="flex gap-2 sm:col-span-2">
            <button
              type="submit"
              disabled={loading || saving || !teamAId || !teamBId}
              className="btn-primary w-full !px-3 !py-2 !text-xs"
            >
              Queue
            </button>
          </div>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-400">
          <span>
            Eligible teams with complete verified squads:{' '}
            <strong className="text-white">
              {data?.eligibleCount ?? 0} / {data?.totalCount ?? 0}
            </strong>
          </span>
          <button
            type="button"
            disabled={saving}
            onClick={handleUseFictional}
            className="btn-secondary !px-3 !py-1.5 !text-[11px]"
          >
            <RotateCcw className="h-3 w-3" />
            Use Fictional Teams Next Cycle
          </button>
        </div>
      </div>
    </section>
  );
}
