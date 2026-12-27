import { Link } from 'react-router-dom';
import Navbar from './Navbar';
import MobileBottomNav from './MobileBottomNav';
import KrikbuzzLogo from './KrikbuzzLogo';

export default function Layout({ children }) {
  return (
    <div className="flex min-h-screen flex-col bg-navy-950 text-slate-100">
      <div
        className="pointer-events-none fixed inset-0 -z-10 opacity-80"
        style={{
          background:
            'radial-gradient(ellipse 75% 40% at 50% -12%, rgba(16, 185, 129, 0.12), transparent 60%), radial-gradient(ellipse 55% 35% at 90% 15%, rgba(30, 64, 175, 0.12), transparent 55%)',
        }}
      />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-xl focus:bg-live-bright focus:px-4 focus:py-2.5 focus:text-sm focus:font-bold focus:text-navy-950"
      >
        Skip to main content
      </a>
      <Navbar />
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-7xl flex-1 px-3 py-5 pb-24 sm:px-6 sm:py-6 lg:pb-8"
      >
        {children}
      </main>
      <footer className="mb-14 border-t border-navy-800 bg-navy-950/90 py-5 text-xs text-slate-300 lg:mb-0">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-3 sm:flex-row sm:px-6">
          <div className="flex items-center gap-2.5">
            <KrikbuzzLogo variant="icon" className="h-7 w-7" />
            <p className="text-center sm:text-left">
              <span className="font-semibold text-white">Krikbuzz Live</span> — Real-Time Cricket
              Match Centre
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-1 sm:gap-2">
            <Link to="/live" className="inline-flex min-h-[44px] items-center px-2 hover:text-live-glow">
              Live Match
            </Link>
            <Link to="/fixtures" className="inline-flex min-h-[44px] items-center px-2 hover:text-live-glow">
              Fixtures
            </Link>
            <Link to="/teams" className="inline-flex min-h-[44px] items-center px-2 hover:text-live-glow">
              Teams
            </Link>
            <Link to="/cricket/ipl" className="inline-flex min-h-[44px] items-center px-2 hover:text-live-glow">
              IPL 2027
            </Link>
            <Link to="/admin" className="inline-flex min-h-[44px] items-center px-2 hover:text-live-glow">
              Admin
            </Link>
          </div>
        </div>
      </footer>
      <MobileBottomNav />
    </div>
  );
}
