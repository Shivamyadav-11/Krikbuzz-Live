import { Loader2 } from 'lucide-react';

export default function LoadingSpinner({ label = 'Loading live match data...' }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-slate-300" role="status">
      <Loader2 className="h-8 w-8 animate-spin text-live-bright" />
      <p className="text-sm text-slate-400">{label}</p>
    </div>
  );
}
