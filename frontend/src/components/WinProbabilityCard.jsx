import { useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChevronDown, ChevronUp, Clock, Shield, Sparkles, TrendingUp } from 'lucide-react';
import { formatTimeWithSeconds } from '../utils/format';
import { useTheme } from '../context/ThemeContext';

function getInitials(name, shortCode) {
  if (shortCode && shortCode.length <= 4) return shortCode.toUpperCase();
  if (!name) return 'TM';
  const words = name.trim().split(/\s+/);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  return name.slice(0, 3).toUpperCase();
}

function phaseBadgeStyle(phase) {
  switch (phase) {
    case 'Powerplay':
      return 'border-sky-400/40 bg-sky-500/15 text-sky-300';
    case 'Death Overs':
      return 'border-rose-400/40 bg-rose-500/15 text-rose-300';
    case 'Super Over':
      return 'border-purple-400/40 bg-purple-500/15 text-purple-300';
    case 'Match Complete':
      return 'border-live-bright/40 bg-live-bright/15 text-live-glow';
    case 'Match Tied':
      return 'border-amber-400/40 bg-amber-500/15 text-amber-300';
    case 'Innings Break':
      return 'border-amber-400/40 bg-amber-500/15 text-amber-300';
    default:
      return 'border-navy-500 bg-navy-800 text-slate-200';
  }
}

export default function WinProbabilityCard({ match, winProbability, history = [] }) {
  const { isDark } = useTheme();
  const [showTrend, setShowTrend] = useState(true);
  const gridColor = isDark ? '#1f3661' : '#cbd5e1';
  const tickColor = isDark ? '#94a3b8' : '#475569';
  const tooltipStyle = isDark
    ? { backgroundColor: '#0a1428', border: '1px solid #1f3661', borderRadius: '12px', color: '#f8fafc', fontSize: '12px' }
    : { backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '12px', color: '#0f172a', fontSize: '12px' };

  if (!winProbability) return null;

  const teamAName = winProbability.teamAName || match?.teams?.teamA || 'Team A';
  const teamBName = winProbability.teamBName || match?.teams?.teamB || 'Team B';
  const teamAShort = getInitials(teamAName, match?.teams?.teamAShort);
  const teamBShort = getInitials(teamBName, match?.teams?.teamBShort);

  const rawA = Number(winProbability.teamAProbability ?? 50);
  const teamAPct = Math.min(100, Math.max(0, Math.round(rawA)));
  const teamBPct = 100 - teamAPct;
  const factors = winProbability.factors || {};

  const chartData = history.map((pt) => {
    const a = Math.min(100, Math.max(0, Math.round(Number(pt.teamAProbability ?? 50))));
    const b = 100 - a;
    return {
      label: pt.isSuperOver ? `SO ${pt.displayOver}` : `I${pt.innings} ${pt.displayOver}`,
      teamA: a,
      teamB: b,
      seq: pt.seq,
    };
  });

  return (
    <section
      className="card scoreboard-surface overflow-hidden border-navy-600/80 bg-gradient-to-br from-navy-900 via-navy-800/90 to-navy-900 p-5 sm:p-6"
      aria-label="Live Win Probability"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-sm font-bold text-white">
            <TrendingUp className="h-4 w-4 text-live-glow" />
            Live Win Probability
          </span>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${phaseBadgeStyle(
              winProbability.phase
            )}`}
          >
            {winProbability.phase || 'Live'}
          </span>
          {factors.format && (
            <span className="rounded-full border border-navy-600 bg-navy-950/70 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
              {factors.format}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
          <Clock className="h-3.5 w-3.5" />
          <span>
            Updated {formatTimeWithSeconds(winProbability.timestamp)}
            {winProbability.seq > 0 ? ` • Seq #${winProbability.seq}` : ''}
          </span>
        </div>
      </div>

      {/* Team logos, names & large percentages */}
      <div className="mt-5 grid grid-cols-2 items-center gap-3 sm:gap-6">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-live-bright/50 bg-gradient-to-br from-emerald-500/25 to-emerald-700/20 text-xs font-black tracking-tight text-live-glow shadow-lg shadow-emerald-500/10 sm:h-12 sm:w-12 sm:text-sm">
            {teamAShort}
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-slate-300 sm:text-sm">
              {teamAName}
            </div>
            <div className="text-2xl font-black tabular-nums text-live-glow sm:text-4xl">
              {teamAPct}%
            </div>
          </div>
        </div>

        <div className="flex min-w-0 items-center justify-end gap-2.5 text-right sm:gap-3.5">
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-slate-300 sm:text-sm">
              {teamBName}
            </div>
            <div className="text-2xl font-black tabular-nums text-sky-400 sm:text-4xl">
              {teamBPct}%
            </div>
          </div>
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-sky-400/50 bg-gradient-to-br from-sky-500/25 to-blue-700/20 text-xs font-black tracking-tight text-sky-300 shadow-lg shadow-sky-500/10 sm:h-12 sm:w-12 sm:text-sm">
            {teamBShort}
          </div>
        </div>
      </div>

      {/* Animated Horizontal Probability Bar */}
      <div
        className="mt-4 flex h-4 w-full overflow-hidden rounded-full border border-navy-600/80 bg-navy-950 p-0.5"
        role="progressbar"
        aria-label={`${teamAName} ${teamAPct}% vs ${teamBName} ${teamBPct}%`}
        aria-valuenow={teamAPct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className="h-full rounded-l-full bg-gradient-to-r from-emerald-500 to-live-glow transition-all duration-700 ease-out"
          style={{ width: `${teamAPct}%` }}
        />
        <div
          className="h-full rounded-r-full bg-gradient-to-r from-sky-400 to-blue-600 transition-all duration-700 ease-out"
          style={{ width: `${teamBPct}%` }}
        />
      </div>

      {/* Match Situation & Key Factors */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium text-slate-200">{winProbability.situation}</span>
        <div className="flex flex-wrap gap-1.5">
          {factors.currentRunRate != null && (
            <span className="rounded-lg bg-navy-950/70 px-2 py-0.5 text-[11px] text-slate-300 ring-1 ring-navy-700">
              CRR {Number(factors.currentRunRate).toFixed(2)}
            </span>
          )}
          {factors.requiredRunRate != null && (
            <span className="rounded-lg bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300 ring-1 ring-amber-500/30">
              RRR {Number(factors.requiredRunRate).toFixed(2)}
            </span>
          )}
          {factors.wicketsRemaining != null && (
            <span className="rounded-lg bg-navy-950/70 px-2 py-0.5 text-[11px] text-slate-300 ring-1 ring-navy-700">
              {factors.wicketsRemaining} Wkts Left
            </span>
          )}
          {factors.partnershipRuns > 0 && (
            <span className="rounded-lg bg-navy-950/70 px-2 py-0.5 text-[11px] text-slate-300 ring-1 ring-navy-700">
              Stand {factors.partnershipRuns} ({factors.partnershipBalls})
            </span>
          )}
        </div>
      </div>

      {/* AI / Grounded Insight */}
      {winProbability.insight && (
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-live-bright/25 bg-navy-950/70 px-3.5 py-2.5 text-xs leading-relaxed text-slate-200 sm:text-sm">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-live-glow" />
          <div className="min-w-0 flex-1">
            <span>{winProbability.insight}</span>
            <span className="ml-2 inline-flex items-center gap-1 rounded bg-navy-800 px-1.5 py-0.5 align-middle text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              <Shield className="h-2.5 w-2.5" />
              {winProbability.insightSource === 'gemini-grounded' ? 'AI Insight' : 'Model Insight'}
            </span>
          </div>
        </div>
      )}

      {/* Prediction Trend Chart */}
      {chartData.length >= 2 && (
        <div className="mt-4 border-t border-navy-700/80 pt-3">
          <button
            type="button"
            onClick={() => setShowTrend((v) => !v)}
            className="flex w-full items-center justify-between text-xs font-semibold text-slate-300 hover:text-white"
            aria-expanded={showTrend}
          >
            <span>Probability Trend ({chartData.length} snapshots)</span>
            {showTrend ? (
              <ChevronUp className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            )}
          </button>

          {showTrend && (
            <div className="mt-3 h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="wpTeamAGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#22c55e" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#22c55e" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="wpTeamBGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#38bdf8" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: tickColor, fontSize: 10 }}
                    axisLine={false}
                    minTickGap={22}
                  />
                  <YAxis
                    domain={[0, 100]}
                    ticks={[0, 25, 50, 75, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fill: tickColor, fontSize: 10 }}
                    axisLine={false}
                  />
                  <ReferenceLine y={50} stroke={isDark ? '#475569' : '#94a3b8'} strokeDasharray="4 4" />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(val, key) => [
                      `${val}%`,
                      key === 'teamA' ? teamAName : teamBName,
                    ]}
                  />
                  <Area
                    type="monotone"
                    dataKey="teamA"
                    stroke="#22c55e"
                    strokeWidth={2}
                    fill="url(#wpTeamAGrad)"
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="teamB"
                    stroke="#38bdf8"
                    strokeWidth={2}
                    fill="url(#wpTeamBGrad)"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}

      <p className="mt-3 text-[10px] text-slate-400">
        Estimated probabilistically from live match factors (score, wickets, overs, run rates,
        momentum, format); not historically validated for wagering.
      </p>
    </section>
  );
}
