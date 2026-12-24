import { Wifi, WifiOff, RefreshCw } from 'lucide-react';

export default function ConnectionBadge({ state }) {
  if (state === 'connected') {
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-live-bright/40 bg-live-bright/10 px-2.5 py-1 text-xs font-medium text-live-glow"
        title="Connected to live ball stream"
      >
        <span className="h-2 w-2 rounded-full bg-live-bright animate-pulse-live" aria-hidden="true" />
        <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="sr-only">Live feed connected</span>
        <span className="hidden 2xl:inline" aria-hidden="true">Live Feed</span>
      </span>
    );
  }
  if (state === 'reconnecting' || state === 'connecting') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-200">
        <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        <span className="sr-only">Syncing live feed</span>
        <span className="hidden sm:inline" aria-hidden="true">Syncing...</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/40 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-200">
      <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="sr-only">Live feed offline</span>
      <span className="hidden sm:inline" aria-hidden="true">Offline</span>
    </span>
  );
}
