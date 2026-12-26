import { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Bot,
  CalendarDays,
  ClipboardList,
  Home,
  LogIn,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Search,
  Shield,
  Sun,
  Target,
  Trophy,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useMatch } from '../context/MatchContext';
import { useTheme } from '../context/ThemeContext';
import ConnectionBadge from './ConnectionBadge';

export default function Navbar() {
  const { user, isAuthenticated, isAdmin, logout } = useAuth();
  const { activeMatchId, connectionState } = useMatch();
  const { isDark, toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const navigate = useNavigate();

  const mid = activeMatchId && activeMatchId !== 'demo' && activeMatchId !== 'ind-aus-t20'
    ? activeMatchId
    : null;

  const desktopNav = [
    { to: '/', label: 'Home', end: true },
    { to: '/live', label: 'Live' },
    { to: '/cricket/ipl', label: 'Cricket Hub' },
    { to: '/fixtures', label: 'Fixtures' },
    { to: '/teams', label: 'Teams', end: true },
    { to: mid ? `/match/${mid}/ask` : '/live', label: 'Ask AI' },
  ];

  const mobileNav = [
    { to: '/', label: 'Home', icon: Home, end: true },
    { to: '/live', label: 'Live Matches', icon: Activity },
    { to: '/cricket/ipl', label: 'Cricket Hub', icon: Trophy },
    { to: '/fixtures', label: 'Fixtures', icon: CalendarDays },
    { to: '/teams', label: 'Teams', icon: Users },
    { to: mid ? `/match/${mid}/scorecard` : '/cricket/ipl', label: 'Scorecard', icon: ClipboardList },
    { to: mid ? `/match/${mid}/predictions` : '/cricket/ipl', label: 'Predictions', icon: Target },
    { to: mid ? `/match/${mid}/leaderboard` : '/cricket/ipl', label: 'Leaderboard', icon: Trophy },
    { to: mid ? `/match/${mid}/chat` : '/cricket/ipl', label: 'Fan Chat', icon: MessageSquare },
    { to: mid ? `/match/${mid}/ask` : '/live', label: 'Ask AI', icon: Bot },
  ];

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const handleLogout = () => {
    logout();
    setMobileOpen(false);
    navigate('/');
  };

  return (
    <header className="sticky top-0 z-40 border-b border-navy-700/80 bg-navy-950/95 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-3 sm:px-4 lg:px-5">
        <Link to="/" className="flex min-h-[44px] shrink-0 items-center gap-2 sm:gap-2.5">
          <div className="logo-badge flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-live-bright/50 bg-gradient-to-br from-navy-800 to-navy-950 shadow-sm">
            <BarChart3 className="h-5 w-5 text-live-glow" aria-hidden="true" />
          </div>
          <div className="leading-none">
            <div className="flex items-center gap-1 text-base font-extrabold tracking-tight text-white sm:text-lg">
              Krikbuzz <span className="text-live-glow">Live</span>
            </div>
            <div className="hidden text-[10px] font-medium uppercase tracking-widest text-slate-300 sm:block">
              Cricket Match Centre
            </div>
          </div>
        </Link>

        <nav className="hidden items-center gap-0.5 lg:flex xl:gap-1" aria-label="Main navigation">
          {desktopNav.map(({ to, label, end }) => (
            <NavLink
              key={label}
              to={to}
              end={end}
              className={({ isActive }) =>
                `inline-flex min-h-[40px] shrink-0 items-center whitespace-nowrap rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors xl:px-3 ${
                  isActive
                    ? 'bg-live-bright/15 text-live-glow ring-1 ring-live-bright/30'
                    : 'text-slate-200 hover:bg-navy-800 hover:text-white'
                }`
              }
            >
              {label}
            </NavLink>
          ))}
          {isAdmin && (
            <NavLink
              to="/admin"
              className={({ isActive }) =>
                `inline-flex min-h-[40px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors ${
                  isActive
                    ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/30'
                    : 'text-amber-300 hover:bg-navy-800 hover:text-amber-200'
                }`
              }
            >
              <Shield className="h-3.5 w-3.5" aria-hidden="true" />
              Admin
            </NavLink>
          )}
        </nav>

        <div className="flex shrink-0 items-center gap-1.5">
          <Link
            to="/teams?tab=players"
            aria-label="Search teams and players"
            className="hidden h-10 w-10 items-center justify-center rounded-xl border border-navy-700 bg-navy-900 text-slate-200 transition hover:border-navy-500 hover:text-white md:inline-flex"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </Link>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-navy-700 bg-navy-900 text-slate-200 transition hover:border-navy-500 hover:text-white lg:h-10 lg:w-10 lg:min-h-[40px] lg:min-w-[40px]"
          >
            {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
          </button>

          <ConnectionBadge state={connectionState} />

          <div className="hidden shrink-0 items-center gap-1.5 md:flex">
            {isAuthenticated ? (
              <>
                <div className="flex items-center gap-1.5 rounded-xl border border-navy-700 bg-navy-900 px-2.5 py-1.5">
                  <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-live-bright/20 text-xs font-bold text-live-glow">
                    {(user?.name || 'U').charAt(0).toUpperCase()}
                  </div>
                  <span className="hidden max-w-[92px] truncate text-xs font-semibold text-slate-100 xl:inline">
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
                  className="btn-secondary !min-h-[40px] !px-2.5 !py-1.5 !text-xs"
                  aria-label="Logout"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </>
            ) : (
              <>
                <Link to="/login" className="btn-secondary !min-h-[40px] !px-3 !py-1.5 !text-xs">
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  Login
                </Link>
                <Link to="/signup" className="btn-primary !min-h-[40px] !px-3 !py-1.5 !text-xs">
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign Up
                </Link>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-navy-600 bg-navy-900 text-slate-100 hover:bg-navy-800 lg:hidden"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            aria-controls="mobile-navigation-menu"
          >
            {mobileOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          id="mobile-navigation-menu"
          aria-label="Mobile navigation"
          className="border-t border-navy-700 bg-navy-900/98 px-3 pb-4 pt-3 lg:hidden"
        >
          <div className="grid grid-cols-2 gap-2">
            {mobileNav.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={label}
                to={to}
                end={end}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `flex min-h-[44px] items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold ${
                    isActive
                      ? 'bg-live-bright/15 text-live-glow ring-1 ring-live-bright/30'
                      : 'bg-navy-800/70 text-slate-100'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {label}
              </NavLink>
            ))}
            {isAdmin && (
              <NavLink
                to="/admin"
                onClick={() => setMobileOpen(false)}
                className="col-span-2 flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500/15 px-3 py-2.5 text-sm font-semibold text-amber-200 ring-1 ring-amber-400/30"
              >
                <Shield className="h-4 w-4 shrink-0" aria-hidden="true" />
                Admin Dashboard
              </NavLink>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-navy-700 pt-3">
            {isAuthenticated ? (
              <div className="flex w-full items-center justify-between gap-2">
                <div className="text-sm text-slate-200">
                  <span className="font-semibold text-white">{user?.name}</span>
                  <span className="ml-2 rounded bg-navy-700 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-200">
                    {user?.role}
                  </span>
                </div>
                <button type="button" onClick={handleLogout} className="btn-secondary !px-3 !text-xs">
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  Logout
                </button>
              </div>
            ) : (
              <div className="grid w-full grid-cols-2 gap-2">
                <Link to="/login" onClick={() => setMobileOpen(false)} className="btn-secondary !text-sm">
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  Login
                </Link>
                <Link to="/signup" onClick={() => setMobileOpen(false)} className="btn-primary !text-sm">
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  Sign Up
                </Link>
              </div>
            )}
          </div>
        </nav>
      )}
    </header>
  );
}
