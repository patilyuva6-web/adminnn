import React from 'react';

interface LoginLogoutCircleProps {
  loginCount: number;
  logoutCount: number;
  size?: number;
  strokeWidth?: number;
  showSublabel?: boolean;
}

export function LoginLogoutCircle({
  loginCount,
  logoutCount,
  size = 84,
  strokeWidth = 8,
  showSublabel = true,
}: LoginLogoutCircleProps) {
  const total = Math.max(0, loginCount + logoutCount);
  const center = size / 2;
  const radius = Math.max(4, center - strokeWidth / 2);
  const circumference = 2 * Math.PI * radius;
  const loginPct = total > 0 ? Math.round((loginCount / total) * 100) : 0;
  const loginArcLength = total > 0 ? (loginCount / total) * circumference : 0;

  return (
    <div
      role="img"
      aria-label={`${loginCount} logged in, ${logoutCount} logged out (${loginPct}% login rate)`}
      className="inline-grid place-items-center shrink-0"
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="col-start-1 row-start-1 block"
        aria-hidden="true"
      >
        {/* Base empty track or Logout segment */}
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className={
            total > 0 && logoutCount > 0
              ? 'text-amber-500 dark:text-amber-400 transition-colors duration-200'
              : 'text-slate-100 dark:text-slate-800 transition-colors duration-200'
          }
        />

        {/* Login segment */}
        {total > 0 && loginCount > 0 && (
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeDasharray={`${loginArcLength} ${circumference}`}
            strokeLinecap="butt"
            transform={`rotate(-90 ${center} ${center})`}
            className="text-emerald-600 dark:text-emerald-500 transition-all duration-300"
          />
        )}
      </svg>

      <div className="col-start-1 row-start-1 flex flex-col items-center justify-center pointer-events-none select-none">
        <span
          className={`font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100 leading-none ${
            size >= 76 ? 'text-base' : 'text-xs'
          }`}
        >
          {loginPct}%
        </span>
        {showSublabel && size >= 76 && (
          <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 mt-0.5 leading-none">
            Login
          </span>
        )}
      </div>
    </div>
  );
}
