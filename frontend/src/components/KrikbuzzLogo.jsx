import { useTheme } from '../context/ThemeContext';

/**
 * Krikbuzz Live brand mark — modern geometric sports-tech emblem:
 * Three crisp cricket stumps + subtle flying bail + live cricket ball seam.
 * Uses transparent outer background and adapts cleanly to Dark & Bright Mode.
 */
export function KrikbuzzMark({ className = 'h-9 w-9' }) {
  const { isDark } = useTheme();
  const bg = isDark ? '#0b1424' : '#ffffff';
  const ring = isDark ? '#10b981' : '#059669';
  const stumpColor = isDark ? '#f8fafc' : '#0f172a';
  const bailAccent = isDark ? '#34d399' : '#059669';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      fill="none"
      role="img"
      aria-label="Krikbuzz Live"
      className={`shrink-0 ${className}`}
    >
      {/* Crisp rounded sports emblem frame */}
      <rect
        x="2"
        y="2"
        width="44"
        height="44"
        rx="12"
        fill={bg}
        stroke={ring}
        strokeWidth="2.5"
      />

      {/* Dynamic diagonal motion arc (subtle live broadcast energy) */}
      <path
        d="M11 33 C17 20, 27 14, 38 12"
        stroke={bailAccent}
        strokeWidth="2"
        strokeLinecap="round"
        strokeOpacity={isDark ? '0.45' : '0.35'}
      />

      {/* Three minimal geometric cricket stumps */}
      <rect x="13" y="18" width="3.8" height="19" rx="1.9" fill={stumpColor} />
      <rect x="20.1" y="15" width="3.8" height="22" rx="1.9" fill={stumpColor} />
      <rect x="27.2" y="18" width="3.8" height="19" rx="1.9" fill={stumpColor} />

      {/* Minimal interlocking bail bar */}
      <rect x="13" y="13.5" width="10.2" height="2.6" rx="1.3" fill={bailAccent} />
      <rect x="24.2" y="15.2" width="7.2" height="2.4" rx="1.2" transform="rotate(-12 24.2 15.2)" fill={bailAccent} />

      {/* Crisp cricket ball with subtle white seam + live signal accent */}
      <circle cx="35.5" cy="14" r="5.5" fill={ring} />
      <path
        d="M32.4 11.4 C34.3 13.1, 36.2 14.9, 38.4 16.5"
        stroke="#ffffff"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeDasharray="1.6 1.4"
      />
    </svg>
  );
}

/**
 * Full / Navbar / Icon logo variations for Krikbuzz Live.
 * @param {'full' | 'navbar' | 'icon'} variant
 */
export default function KrikbuzzLogo({
  variant = 'navbar',
  showSubtitle = false,
  className = '',
}) {
  if (variant === 'icon') {
    return <KrikbuzzMark className={className || 'h-9 w-9'} />;
  }

  const isNavbar = variant === 'navbar';

  return (
    <span className={`inline-flex items-center gap-2 sm:gap-2.5 ${className}`}>
      <KrikbuzzMark className={isNavbar ? 'h-8 w-8 sm:h-9 sm:w-9' : 'h-11 w-11'} />
      <span className="leading-none">
        <span
          className={`flex items-center gap-1.5 font-black tracking-tight text-white ${
            isNavbar ? 'text-sm sm:text-[17px]' : 'text-xl sm:text-2xl'
          }`}
        >
          <span>Krikbuzz</span>
          <span
            className={`inline-flex items-center gap-1 rounded-md bg-emerald-600 px-1.5 py-0.5 font-extrabold uppercase tracking-wider text-white ${
              isNavbar ? 'text-[9px] sm:text-[10px]' : 'text-[10px]'
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse-live" aria-hidden="true" />
            LIVE
          </span>
        </span>
        {(showSubtitle || (isNavbar && false)) && (
          <span className="mt-1 block text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
            Cricket Match Centre
          </span>
        )}
      </span>
    </span>
  );
}
