import { Link } from 'react-router-dom';
import Navbar from './Navbar';

export default function Layout({ children }) {
  return (
    <div className="flex min-h-screen flex-col bg-navy-950 text-slate-100">
      <div
        className="pointer-events-none fixed inset-0 -z-10"
        style={{
          background:
            'radial-gradient(ellipse 80% 45% at 50% -10%, rgba(16, 185, 129, 0.12), transparent 60%), radial-gradient(ellipse 60% 40% at 85% 20%, rgba(30, 64, 175, 0.14), transparent 55%)',
        }}
      />
      <Navbar />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">{children}</main>
      <footer className="border-t border-navy-800 bg-navy-950/90 py-5 text-xs text-slate-400">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-4 sm:flex-row sm:px-6">
          <p>
            <span className="font-semibold text-slate-200">Krikbuzz Live</span> — Real-Time
            AI-Powered Cricket Match Centre
          </p>
          <div className="flex items-center gap-4">
            <Link to="/match/demo" className="hover:text-live-glow">
              Live Demo
            </Link>
            <Link to="/match/demo/ask" className="hover:text-live-glow">
              Ask AI
            </Link>
            <Link to="/match/demo/predictions" className="hover:text-live-glow">
              Predictions
            </Link>
            <Link to="/admin" className="hover:text-live-glow">
              Admin
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
