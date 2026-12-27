import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  LogIn,
  LogOut,
  Moon,
  Search,
  Sun,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useMatch } from '../context/MatchContext';
import { useTheme } from '../context/ThemeContext';
import ConnectionBadge from './ConnectionBadge';
import KrikbuzzLogo from './KrikbuzzLogo';

export default function Navbar() {
  const { user, isAuthenticated, isAdmin, logout } = useAuth();
  const { activeMatchId, connectionState } = useMatch();
  const { isDark, toggleTheme } = useTheme();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const mid = activeMatchId && activeMatchId !== 'demo' && activeMatchId !== 'ind-aus-t20'
    ? activeMatchId
    : null;

  const navLinks = [
    {
      to: '/',
      label: 'Home',
      active: pathname === '/',
    },
    {
      to: '/cricket/ipl',
      label: 'Cricket Hub',
      active: pathname.startsWith('/cricket'),
    },
    {
      to: mid ? `/match/${mid}/leaderboard` : '/cricket/ipl',
      label: 'Leaderboard',
      active: /\/leaderboard$/.test(pathname),
    },
  ];

  const handleLogout = () => {
    logout();
    navigate('/');
  };

  return (
    <header className="sticky top-0 z-40 border-b border-navy-700/80 bg-navy-950/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-2 sm:px-4 md:h-16 md:flex-nowrap md:px-5 md:py-0">
        {/* Logo */}
        <Link to="/" className="order-1 flex min-h-[40px] shrink-0 items-center" aria-label="Krikbuzz Live home">
          <KrikbuzzLogo variant="navbar" />
        </Link>

        {/* Exactly 3 navigation links: Home | Cricket Hub | Leaderboard */}
        <nav
          aria-label="Main navigation"
          className="order-3 flex w-full items-center justify-center gap-1.5 border-t border-navy-800/80 pt-1.5 md:order-2 md:w-auto md:flex-1 md:border-t-0 md:pt-0 md:gap-2"
        >
          {navLinks.map(({ to, label, active }) => (
            <Link
              key={label}
              to={to}
              aria-current={active ? 'page' : undefined}
              className={`inline-flex min-h-[36px] shrink-0 items-center whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold leading-none transition-colors sm:min-h-[38px] sm:px-3.5 ${
                active
                  ? 'bg-live-bright/15 text-live-glow ring-1 ring-live-bright/30'
                  : 'text-slate-200 hover:bg-navy-800 hover:text-white'
              }`}
            >
              {label}
            </Link>
          ))}
        </nav>

        {/* Header Controls */}
        <div className="order-2 flex shrink-0 items-center gap-1.5 md:order-3">
          <Link
            to="/teams?tab=players"
            aria-label="Search teams and players"
            className="hidden h-9 w-9 items-center justify-center rounded-xl border border-navy-700 bg-navy-900 text-slate-200 transition hover:border-navy-500 hover:text-white sm:inline-flex md:h-10 md:w-10"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </Link>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-navy-700 bg-navy-900 text-slate-200 transition hover:border-navy-500 hover:text-white md:h-10 md:w-10"
          >
            {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
          </button>

          {pathname !== '/login' && <ConnectionBadge state={connectionState} />}

          <div className="flex shrink-0 items-center gap-1.5">
            {isAuthenticated ? (
              <>
                <div className="hidden items-center gap-1.5 rounded-xl border border-navy-700 bg-navy-900 px-2.5 py-1.5 sm:flex">
                  <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-live-bright/20 text-xs font-bold text-live-glow">
                    {(user?.name || 'U').charAt(0).toUpperCase()}
                  </div>
                  <span className="hidden max-w-[88px] truncate text-xs font-semibold text-slate-100 lg:inline">
                    {user?.name}
                  </span>
                  {isAdmin && (
                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                      admin
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="btn-secondary !min-h-[36px] !px-2.5 !py-1 !text-xs md:!min-h-[40px]"
                  aria-label="Logout"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </>
            ) : (
              <>
                <Link to="/login" className="btn-secondary !min-h-[36px] !px-2.5 !py-1 !text-xs md:!min-h-[40px] md:!px-3">
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Login</span>
                </Link>
                <Link to="/signup" className="btn-primary !min-h-[36px] !px-2.5 !py-1 !text-xs md:!min-h-[40px] md:!px-3">
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Sign Up</span>
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
