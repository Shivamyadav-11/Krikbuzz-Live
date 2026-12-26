export default function ScorecardTable({ innings }) {
  if (!innings) return null;

  return (
    <div className="space-y-5">
      <div className="card flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-live-glow">
            Innings {innings.innings} • {innings.battingTeam}
          </div>
          <div className="mt-1 text-2xl font-black tabular-nums text-white sm:text-3xl">
            {innings.runs}/{innings.wickets}{' '}
            <span className="text-base font-semibold text-slate-300 sm:text-lg">
              ({innings.oversDisplay} ov)
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2.5 text-xs">
          <div className="rounded-xl border border-navy-700 bg-navy-950/70 px-3 py-2">
            <div className="text-slate-400">Run Rate</div>
            <div className="font-bold tabular-nums text-white">{innings.runRate}</div>
          </div>
          <div className="rounded-xl border border-navy-700 bg-navy-950/70 px-3 py-2">
            <div className="text-slate-400">Extras</div>
            <div className="font-bold tabular-nums text-white">{innings.extras?.total ?? 0}</div>
          </div>
          <div className="rounded-xl border border-navy-700 bg-navy-950/70 px-3 py-2">
            <div className="text-slate-400">4s / 6s</div>
            <div className="font-bold tabular-nums text-white">
              {innings.fours ?? 0} / {innings.sixes ?? 0}
            </div>
          </div>
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="border-b border-navy-700 px-4 py-3 sm:px-5">
          <h2 className="text-sm font-bold text-white">Batting</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[540px] text-left text-sm">
            <thead className="bg-navy-950/70 text-[11px] uppercase tracking-wider text-slate-300">
              <tr>
                <th className="px-4 py-3 sm:px-5">Batter</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3 text-right">R</th>
                <th className="px-3 py-3 text-right">B</th>
                <th className="px-3 py-3 text-right">4s</th>
                <th className="px-3 py-3 text-right">6s</th>
                <th className="px-4 py-3 text-right sm:px-5">SR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-800">
              {(innings.batting || []).map((bat) => (
                <tr key={bat.name} className="transition-colors hover:bg-navy-800/40">
                  <td className="px-4 py-3 font-semibold text-white sm:px-5">
                    {bat.name}
                    {bat.onStrike && <span className="ml-1 text-live-glow">*</span>}
                  </td>
                  <td className="px-3 py-3 text-xs text-slate-300">{bat.status}</td>
                  <td className="px-3 py-3 text-right font-bold tabular-nums text-white">{bat.runs}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-300">{bat.balls}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-300">{bat.fours}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-300">{bat.sixes}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-300 sm:px-5">
                    {bat.strikeRate}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-navy-700 bg-navy-950/60 px-4 py-3 text-xs text-slate-300 sm:px-5">
          <span>
            Extras: <strong className="text-white">{innings.extras?.total ?? 0}</strong> (Wd{' '}
            {innings.extras?.wides ?? 0}, Nb {innings.extras?.noBalls ?? 0}, B{' '}
            {innings.extras?.byes ?? 0}, Lb {innings.extras?.legByes ?? 0})
          </span>
          <span className="tabular-nums">
            Total: <strong className="text-white">{innings.runs}/{innings.wickets}</strong> (
            {innings.oversDisplay} ov, CRR {innings.runRate})
          </span>
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="border-b border-navy-700 px-4 py-3 sm:px-5">
          <h2 className="text-sm font-bold text-white">Bowling</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-left text-sm">
            <thead className="bg-navy-950/70 text-[11px] uppercase tracking-wider text-slate-300">
              <tr>
                <th className="px-4 py-3 sm:px-5">Bowler</th>
                <th className="px-3 py-3 text-right">O</th>
                <th className="px-3 py-3 text-right">R</th>
                <th className="px-3 py-3 text-right">W</th>
                <th className="px-3 py-3 text-right">Wd</th>
                <th className="px-3 py-3 text-right">Nb</th>
                <th className="px-4 py-3 text-right sm:px-5">Econ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-800">
              {(innings.bowling || []).map((bw) => (
                <tr key={bw.name} className="transition-colors hover:bg-navy-800/40">
                  <td className="px-4 py-3 font-semibold text-white sm:px-5">{bw.name}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-300">{bw.overs}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-300">{bw.runs}</td>
                  <td className="px-3 py-3 text-right font-bold tabular-nums text-live-glow">
                    {bw.wickets}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-300">{bw.wides}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-300">{bw.noBalls}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-300 sm:px-5">
                    {bw.economy}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {innings.fallOfWickets?.length > 0 && (
        <div className="card p-4 sm:p-5">
          <h2 className="mb-3 text-sm font-bold text-white">Fall of Wickets</h2>
          <div className="flex flex-wrap gap-2">
            {innings.fallOfWickets.map((fow) => (
              <div
                key={fow.wicketNumber}
                className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200"
              >
                <span className="font-bold tabular-nums">
                  {fow.wicketNumber}-{fow.score}
                </span>{' '}
                ({fow.batsman}, {fow.over} ov)
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
