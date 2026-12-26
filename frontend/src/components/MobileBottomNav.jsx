import { NavLink } from 'react-router-dom';
import { Activity, Bot, CalendarDays, Home, Trophy } from 'lucide-react';
import { useMatch } from '../context/MatchContext';

export default function MobileBottomNav() {
  const { activeMatchId } = useMatch();
  const mid = activeMatchId && activeMatchId !== 'demo' && activeMatchId !== 'ind-aus-t20'
    ? activeMatchId
    : null;

  const items = [
    { to: '/', label: 'Home', icon: Home, end: true },
    { to: '/live', label: 'Live', icon: Activity },
    { to: '/cricket/ipl', label: 'Hub', icon: Trophy },
    { to: '/fixtures', label: 'Fixtures', icon: CalendarDays },
    { to: mid ? `/match/${mid}/ask` : '/live', label: 'Ask AI', icon: Bot },
  ];

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className="fixed bottom-0 left-0 right-0 z-40 border-t border-navy-700/90 bg-navy-950/95 backdrop-blur-md lg:hidden"
    >
      <div className="mx-auto grid max-w-lg grid-cols-5">
        {items.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              `flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                isActive ? 'text-live-glow' : 'text-slate-300 hover:text-white'
              }`
            }
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
            <span>{label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
