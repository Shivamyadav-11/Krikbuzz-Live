import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { groupBallsByOver } from '../utils/format';
import { useTheme } from '../context/ThemeContext';

export default function OverRunChart({ balls = [], innings = 1 }) {
  const { isDark } = useTheme();
  const gridColor = isDark ? '#1f3661' : '#cbd5e1';
  const tickColor = isDark ? '#94a3b8' : '#475569';
  const tooltipStyle = isDark
    ? { backgroundColor: '#0a1428', border: '1px solid #1f3661', borderRadius: '12px', color: '#f8fafc', fontSize: '12px' }
    : { backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '12px', color: '#0f172a', fontSize: '12px' };
  const overData = groupBallsByOver(balls, innings).map((o) => ({
    name: `Ov ${o.over}`,
    runs: o.runs,
    wickets: o.wickets,
  }));

  if (overData.length === 0) {
    return (
      <div className="card p-5 text-center text-xs text-slate-400">
        Runs-per-over chart will appear once deliveries are bowled.
      </div>
    );
  }

  return (
    <div className="card p-5">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-bold text-white">Runs per Over (Innings {innings})</h3>
          <p className="text-xs text-slate-400">Highlighted bars indicate overs with wickets</p>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-slate-400">
          <span className="flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-live-bright" /> Runs
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-rose-500" /> Wicket over
          </span>
        </div>
      </div>

      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={overData} margin={{ top: 5, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
            <XAxis dataKey="name" tick={{ fill: tickColor, fontSize: 11 }} axisLine={false} />
            <YAxis tick={{ fill: tickColor, fontSize: 11 }} axisLine={false} allowDecimals={false} />
            <Tooltip
              cursor={{ fill: isDark ? 'rgba(31, 54, 97, 0.35)' : 'rgba(148, 163, 184, 0.25)' }}
              contentStyle={tooltipStyle}
              formatter={(value, _name, item) => [
                `${value} runs${item.payload.wickets > 0 ? ` (${item.payload.wickets}W)` : ''}`,
                item.payload.name,
              ]}
            />
            <Bar dataKey="runs" radius={[6, 6, 0, 0]} maxBarSize={36}>
              {overData.map((entry) => (
                <Cell key={entry.name} fill={entry.wickets > 0 ? '#f43f5e' : '#22c55e'} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
