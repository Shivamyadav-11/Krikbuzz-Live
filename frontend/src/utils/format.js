export function formatTime(isoOrDate) {
  if (!isoOrDate) return '';
  const date = new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatTimeWithSeconds(isoOrDate) {
  if (!isoOrDate) return '';
  const date = new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function getBallBadge(ball) {
  if (!ball) return { label: '-', cls: 'bg-navy-700 text-slate-200 border-navy-500' };
  const isWicket = ball.wickets > 0 || ball.isWicket;
  const extras = ball.extras || {};
  if (isWicket) {
    return {
      label: ball.runs > 0 ? `${ball.runs}+W` : 'W',
      cls: 'bg-rose-500/20 text-rose-300 border-rose-500/50',
    };
  }
  if (extras.wides > 0) {
    const extraLabel = extras.wides > 1 ? `${extras.wides}Wd` : 'Wd';
    return {
      label: extraLabel,
      cls: 'bg-amber-500/20 text-amber-300 border-amber-500/50',
    };
  }
  if (extras.noBalls > 0) {
    const bat = ball.runs > 0 ? `+${ball.runs}` : '';
    return {
      label: `Nb${bat}`,
      cls: 'bg-orange-500/20 text-orange-300 border-orange-500/50',
    };
  }
  if (ball.runs === 6) {
    return {
      label: '6',
      cls: 'bg-emerald-500 text-navy-950 border-emerald-400 font-extrabold shadow-sm shadow-emerald-500/30',
    };
  }
  if (ball.runs === 4) {
    return {
      label: '4',
      cls: 'bg-sky-500/25 text-sky-300 border-sky-400/60 font-bold',
    };
  }
  if (ball.runs === 0) {
    return {
      label: '•',
      cls: 'bg-navy-700/80 text-slate-400 border-navy-600',
    };
  }
  return {
    label: String(ball.runs),
    cls: 'bg-navy-700 text-slate-100 border-navy-500',
  };
}

export function formatOverBall(ball) {
  if (!ball) return '0.0';
  if (ball.displayOver) return ball.displayOver;
  const completed = Math.max(0, Number(ball.over || 1) - 1);
  return `${completed}.${Number(ball.ball || 0)}`;
}

export function computeRunRate(runs, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return '0.00';
  return ((runs / legalBalls) * 6).toFixed(2);
}

export function groupBallsByOver(balls, innings = null) {
  const map = new Map();
  for (const b of balls) {
    if (innings != null && b.innings !== innings) continue;
    const key = `${b.innings}-${b.over}`;
    if (!map.has(key)) {
      map.set(key, {
        innings: b.innings,
        over: b.over,
        runs: 0,
        wickets: 0,
        balls: [],
      });
    }
    const entry = map.get(key);
    const total =
      typeof b.totalBallRuns === 'number'
        ? b.totalBallRuns
        : Number(b.runs || 0) + Number(b.extras?.total || 0);
    entry.runs += total;
    entry.wickets += Number(b.wickets || 0);
    entry.balls.push(b);
  }
  return Array.from(map.values()).sort((a, b) =>
    a.innings !== b.innings ? a.innings - b.innings : a.over - b.over
  );
}

export function statusColor(status) {
  switch (status) {
    case 'LIVE':
      return 'border-live-bright/40 bg-live-bright/15 text-live-glow';
    case 'PAUSED':
    case 'DELAYED':
    case 'INTERRUPTED':
    case 'POSTPONED':
      return 'border-amber-400/40 bg-amber-500/15 text-amber-300';
    case 'INNINGS_BREAK':
    case 'STUMPS':
      return 'border-sky-400/40 bg-sky-500/15 text-sky-300';
    case 'COMPLETED':
      return 'border-slate-500/40 bg-slate-500/15 text-slate-300';
    case 'ABANDONED':
    case 'CANCELLED':
      return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
    case 'UPCOMING':
      return 'border-indigo-400/40 bg-indigo-500/15 text-indigo-200';
    default:
      return 'border-navy-500 bg-navy-700 text-slate-300';
  }
}

export function formatFixtureDateIst(dateInput, startTimeConfirmed = true) {
  if (!dateInput) return 'Date TBC';
  const date = new Date(dateInput);
  if (Number.isNaN(date.getTime())) return 'Date TBC';
  const datePart = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
  if (!startTimeConfirmed) {
    return `${datePart} • Time TBC`;
  }
  const timePart = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
  return `${datePart} • ${timePart} IST`;
}

export function formatFixtureTimeOnlyIst(dateInput, startTimeConfirmed = true) {
  if (!startTimeConfirmed) return 'Time TBC';
  const date = new Date(dateInput);
  if (Number.isNaN(date.getTime())) return 'Time TBC';
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date) + ' IST'
  );
}

export function requestWicketNotification(ball, teams) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  if (!ball || !(ball.wickets > 0 || ball.isWicket)) return;
  try {
    const title = `WICKET! ${teams?.batting || 'Batting team'} loses a wicket`;
    const body = ball.commentary || `${ball.dismissedPlayer || ball.batsman} is out!`;
    new Notification(title, { body, icon: '/favicon.svg' });
  } catch {
    // Ignore notification errors on restricted browsers
  }
}
