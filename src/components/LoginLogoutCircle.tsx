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
  size = 112,
  strokeWidth = 10,
  showSublabel = true,
}: LoginLogoutCircleProps) {
  const total = Math.max(0, loginCount + logoutCount);
  const center = size / 2;
  const radius = Math.max(6, center - strokeWidth / 2);
  const circumference = 2 * Math.PI * radius;
  const loginPct = total > 0 ? Math.round((loginCount / total) * 100) : 0;
  const loginArcLength = total > 0 ? (loginCount / total) * circumference : 0;

  const pctTextClass =
    size >= 104 ? 'text-xl' : size >= 72 ? 'text-base' : size >= 56 ? 'text-sm' : 'text-xs';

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
        {/* Outer frame ring so the white/black Logout segment stays crisp against the card */}
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-neutral-300 dark:text-neutral-700 transition-colors duration-200"
        />

        {/* Logout segment (White in Light mode, Black in Dark mode) */}
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={Math.max(2, strokeWidth - 2)}
          className="text-white dark:text-black transition-colors duration-200"
        />

        {/* Login segment (Black in Light mode, White in Dark mode) */}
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
            className="text-black dark:text-white transition-all duration-300"
          />
        )}
      </svg>

      <div className="col-start-1 row-start-1 flex flex-col items-center justify-center pointer-events-none select-none">
        <span
          className={`font-mono tabular-nums font-bold text-black dark:text-white leading-none ${pctTextClass}`}
        >
          {loginPct}%
        </span>
        {showSublabel && size >= 72 && (
          <span
            className={`font-medium text-black dark:text-white mt-1 leading-none ${
              size >= 104 ? 'text-xs' : 'text-[10px]'
            }`}
          >
            Login
          </span>
        )}
      </div>
    </div>
  );
}
