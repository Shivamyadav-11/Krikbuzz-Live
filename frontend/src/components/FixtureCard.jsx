import { Calendar, ExternalLink, MapPin, Radio } from 'lucide-react';
import { formatFixtureDateIst, statusColor } from '../utils/format';

function TeamBadge({ team }) {
  const isPlaceholder = Boolean(team?.isPlaceholder);
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {team?.logoUrl ? (
        <img
          src={team.logoUrl}
          alt={team.name}
          loading="lazy"
          className="h-6 w-8 shrink-0 rounded border border-navy-600 object-cover"
          onError={(e) => {
            e.currentTarget.style.display = 'none';
          }}
        />
      ) : (
        <div
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-[10px] font-black ${
            isPlaceholder
              ? 'border-dashed border-amber-400/50 bg-amber-500/10 text-amber-200'
              : 'border-navy-600 bg-navy-800 text-slate-200'
          }`}
        >
          {(team?.shortName || 'TB').slice(0, 3)}
        </div>
      )}
      <div className="min-w-0">
        <div
          className={`truncate text-sm font-bold ${
            isPlaceholder ? 'italic text-amber-200/90' : 'text-white'
          }`}
        >
          {team?.name || 'TBD'}
        </div>
        {isPlaceholder && (
          <div className="text-[10px] font-medium uppercase tracking-wider text-amber-300/80">
            Qualification / Seed Pending
          </div>
        )}
      </div>
    </div>
  );
}

export default function FixtureCard({ fixture }) {
  const isLive = ['LIVE', 'INNINGS_BREAK', 'STUMPS', 'DELAYED', 'INTERRUPTED'].includes(
    fixture.status
  );
  const isCompleted = fixture.status === 'COMPLETED';
  const showVerifiedScore = Boolean(fixture.liveVerified && fixture.currentScore);
  const showResult = Boolean(isCompleted && fixture.result?.description);

  const dateLabel = formatFixtureDateIst(fixture.startTimeUtc, fixture.startTimeConfirmed);
  const endDateStr = fixture.endDateUtc
    ? new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
      }).format(new Date(fixture.endDateUtc))
    : null;

  return (
    <article className="card-hover flex h-full flex-col justify-between p-4 sm:p-5">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${statusColor(
                fixture.status
              )}`}
            >
              {fixture.status === 'LIVE' && (
                <span className="h-1.5 w-1.5 rounded-full bg-live-bright animate-pulse-live" />
              )}
              {isLive && <Radio className="h-3 w-3" />}
              {fixture.status.replace('_', ' ')}
            </span>
            <span className="rounded-md bg-navy-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
              {fixture.format === 'THE_HUNDRED' ? '100-BALL' : fixture.format}
            </span>
            <span
              className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                fixture.gender === 'WOMEN'
                  ? 'bg-pink-500/15 text-pink-200'
                  : 'bg-sky-500/15 text-sky-200'
              }`}
            >
              {fixture.gender === 'WOMEN' ? "Women's" : "Men's"}
            </span>
          </div>
          <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
            {fixture.competitionCategory}
          </span>
        </div>

        <div className="mt-2.5">
          <div className="text-xs font-semibold text-live-glow">{fixture.competitionName}</div>
          {(fixture.stage || fixture.matchNumber) && (
            <div className="text-[11px] text-slate-400">
              {[fixture.stage, fixture.matchNumber].filter(Boolean).join(' • ')}
            </div>
          )}
        </div>

        <div className="mt-3.5 space-y-2.5 rounded-xl border border-navy-700/80 bg-navy-950/60 p-3">
          <TeamBadge team={fixture.teamA} />
          <div className="flex items-center gap-2">
            <div className="h-px flex-1 bg-navy-800" />
            <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">vs</span>
            <div className="h-px flex-1 bg-navy-800" />
          </div>
          <TeamBadge team={fixture.teamB} />

          {showVerifiedScore && (
            <div className="mt-2 rounded-lg border border-live-bright/30 bg-live-bright/10 px-2.5 py-1.5 text-xs font-semibold text-live-glow">
              {fixture.currentScore.summary ||
                `${fixture.currentScore.runs ?? 0}/${fixture.currentScore.wickets ?? 0} (${fixture.currentScore.overs ?? '0.0'} ov)`}
            </div>
          )}

          {showResult && (
            <div className="mt-2 rounded-lg border border-slate-600/50 bg-navy-900 px-2.5 py-1.5 text-xs font-semibold text-slate-200">
              {fixture.result.description}
            </div>
          )}
        </div>

        {fixture.statusNote && !showResult && (
          <p className="mt-2 text-[11px] text-amber-200/80">{fixture.statusNote}</p>
        )}
      </div>

      <div className="mt-4 space-y-1.5 border-t border-navy-700/70 pt-3 text-[11px] text-slate-400">
        <div className="flex items-center gap-1.5 text-slate-200">
          <Calendar className="h-3.5 w-3.5 shrink-0 text-live-glow" />
          <span>
            {dateLabel}
            {endDateStr ? ` – ${endDateStr}` : ''}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          <span className="truncate">
            {[fixture.venue, fixture.city, fixture.country].filter(Boolean).join(', ')}
          </span>
        </div>
        <div className="flex items-center justify-between pt-1 text-[10px] text-slate-500">
          <span className="truncate">Source: {fixture.sourceName}</span>
          {fixture.sourceUrl && (
            <a
              href={fixture.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1 text-slate-400 hover:text-live-glow"
            >
              Official
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      </div>
    </article>
  );
}
