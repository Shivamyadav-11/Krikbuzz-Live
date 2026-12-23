import { Wifi, WifiOff, RefreshCw } from 'lucide-react';

export default function ConnectionBadge({ state }) {
  if (state === 'connected') {
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-live-bright/40 bg-live-bright/10 px-2.5 py-1 text-xs font-medium text-live-glow"
        title="Connected to live ball stream"
      >
        <span className="h-2 w-2 rounded-full bg-live-bright animate-pulse-live" />
        <Wifi className="h-3.5 w-3.5" />
        <span className="hidden 2xl:inline">Live Feed</span>
      </span>
    );
  }
  if (state === 'reconnecting' || state === 'connecting') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300">
        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
        <span className="hidden sm:inline">Syncing...</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/40 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300">
      <WifiOff className="h-3.5 w-3.5" />
      <span className="hidden sm:inline">Offline</span>
    </span>
  );
}
