import { useCallback, useEffect, useState } from 'react';
import { Pause, Play, RotateCcw, StepForward, Trophy } from 'lucide-react';
import { iplSimAPI } from '../api/client';

export default function IplSimAdminSection() {
  const [ov, setOv] = useState(null);
  const [intervalMs, setIntervalMs] = useState(1000);
  const [allowFutureOverride, setAllowFutureOverride] = useState(false);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    try {
      const data = await iplSimAPI.overview();
      setOv(data);
      if (data?.ballIntervalMs) setIntervalMs(data.ballIntervalMs);
    } catch {
      // Ignore transient
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (name, fn) => {
    setBusy(name);
    setMsg('');
    try {
      const res = await fn();
      setMsg(`${name}: ${res?.status || 'OK'}${res?.message ? ` — ${res.message}` : ''}${res?.reason ? ` — ${res.reason}` : ''}`);
      await load();
    } catch (err) {
      setMsg(err.friendlyMessage || `${name} failed`);
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-700 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold text-white">
            <Trophy className="h-4 w-4 text-amber-300" />
            IPL 2027 Simulated Tournament Controls
          </h2>
          <p className="text-[11px] text-slate-400">
            Status: <strong className="text-live-glow">{ov?.tournamentStatus || 'IDLE'}</strong> • League:{' '}
            <strong className="text-white">
              {ov?.progress?.completedLeague ?? 0}/{ov?.progress?.totalLeague ?? 70}
            </strong>{' '}
            • SIMULATED ONLY (never modifies official fixtures)
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button disabled={Boolean(busy)} onClick={() => act('Start', () => iplSimAPI.start({ ballIntervalMs: intervalMs, allowFutureOverride }))} className="btn-primary !px-3 !py-1.5 !text-xs">
            <Play className="h-3.5 w-3.5" /> Start Auto
          </button>
          <button disabled={Boolean(busy)} onClick={() => act('Pause', () => iplSimAPI.pause())} className="btn-secondary !px-3 !py-1.5 !text-xs">
            <Pause className="h-3.5 w-3.5" /> Pause
          </button>
          <button disabled={Boolean(busy)} onClick={() => act('Resume', () => iplSimAPI.resume())} className="btn-secondary !px-3 !py-1.5 !text-xs">
            <Play className="h-3.5 w-3.5" /> Resume
          </button>
          <button disabled={Boolean(busy)} onClick={() => act('Next Match', () => iplSimAPI.nextMatch(allowFutureOverride))} className="btn-secondary !px-3 !py-1.5 !text-xs">
            <StepForward className="h-3.5 w-3.5" /> Start Next Match
          </button>
          <button disabled={Boolean(busy)} onClick={() => act('Auto-Progress On', () => iplSimAPI.setAutoProgress(true))} className="btn-secondary !px-3 !py-1.5 !text-xs">
            Enable Auto-Progress
          </button>
          <button disabled={Boolean(busy)} onClick={() => act('Auto-Progress Off', () => iplSimAPI.setAutoProgress(false))} className="btn-secondary !px-3 !py-1.5 !text-xs">
            Disable Auto-Progress
          </button>
          <button
            disabled={Boolean(busy)}
            onClick={() => {
              if (window.confirm('Reset the simulated IPL 2027 tournament? Official fixtures and user data are NOT affected.')) {
                act('Reset', () => iplSimAPI.reset());
              }
            }}
            className="btn-danger !px-3 !py-1.5 !text-xs"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset Simulation
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 p-5 text-xs">
        <label htmlFor="ipl-sim-interval" className="text-slate-300">Ball Interval (ms):</label>
        <input
          id="ipl-sim-interval"
          type="number"
          min={200}
          max={10000}
          step={100}
          value={intervalMs}
          onChange={(e) => setIntervalMs(Number(e.target.value))}
          className="input-field !w-28 !py-1.5 !text-xs"
        />
        <button
          disabled={Boolean(busy)}
          onClick={() => act('Interval', () => iplSimAPI.setInterval(intervalMs))}
          className="btn-secondary !px-3 !py-1.5 !text-xs"
        >
          Apply Interval
        </button>
        <label className="inline-flex items-center gap-1.5 text-slate-300">
          <input
            type="checkbox"
            checked={allowFutureOverride}
            onChange={(e) => setAllowFutureOverride(e.target.checked)}
          />
          Allow future dates (dev/testing override)
        </label>
        {msg && <span className="text-live-glow">{msg}</span>}
      </div>

      {ov?.logs?.length > 0 && (
        <div className="max-h-40 overflow-y-auto border-t border-navy-800 px-5 py-3 text-[11px] text-slate-300">
          {ov.logs.slice(0, 8).map((l, i) => (
            <div key={i} className="truncate py-0.5">{l.message}</div>
          ))}
        </div>
      )}
    </section>
  );
}
