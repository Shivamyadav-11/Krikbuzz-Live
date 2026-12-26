export function ScoreboardSkeleton() {
  return (
    <div className="card space-y-5 p-5 sm:p-6" role="status" aria-label="Loading scoreboard">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="skeleton-bar h-6 w-32" />
        <div className="skeleton-bar h-9 w-36" />
      </div>
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-6">
          <div className="skeleton-bar h-4 w-48" />
          <div className="skeleton-bar h-12 w-56" />
          <div className="flex gap-2">
            <div className="skeleton-bar h-7 w-24" />
            <div className="skeleton-bar h-7 w-24" />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:col-span-6">
          <div className="skeleton-bar h-24 w-full" />
          <div className="skeleton-bar h-24 w-full" />
        </div>
      </div>
    </div>
  );
}

export function MatchCardSkeleton() {
  return (
    <div className="card space-y-3 p-5" role="status" aria-label="Loading match card">
      <div className="flex items-center justify-between">
        <div className="skeleton-bar h-5 w-20" />
        <div className="skeleton-bar h-4 w-24" />
      </div>
      <div className="skeleton-bar h-6 w-3/4" />
      <div className="skeleton-bar h-20 w-full" />
      <div className="flex gap-2 pt-2">
        <div className="skeleton-bar h-11 flex-1" />
        <div className="skeleton-bar h-11 w-24" />
      </div>
    </div>
  );
}

export function TableSkeleton({ rows = 5 }) {
  return (
    <div className="card space-y-3 p-5" role="status" aria-label="Loading table">
      <div className="skeleton-bar h-5 w-32" />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton-bar h-9 w-full" />
      ))}
    </div>
  );
}

export function FeedSkeleton({ items = 4 }) {
  return (
    <div className="card space-y-3 p-5" role="status" aria-label="Loading feed">
      {Array.from({ length: items }).map((_, i) => (
        <div key={i} className="flex gap-3">
          <div className="skeleton-bar h-12 w-10 shrink-0" />
          <div className="flex-1 space-y-2">
            <div className="skeleton-bar h-4 w-1/2" />
            <div className="skeleton-bar h-5 w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}
