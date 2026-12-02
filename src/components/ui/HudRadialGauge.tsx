import React from 'react';

interface HudRadialGaugeProps {
  percent: number;
  size?: number;
  strokeWidth?: number;
  tone?: 'gold' | 'cyan' | 'emerald';
  centerLabel: string;
  centerSublabel?: string;
  ariaLabel?: string;
}

export const HudRadialGauge: React.FC<HudRadialGaugeProps> = ({
  percent,
  size = 104,
  strokeWidth = 6,
  tone = 'gold',
  centerLabel,
  centerSublabel,
  ariaLabel,
}) => {
  const clamped = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0));
  const center = size / 2;
  const outerRadius = center - 2.5;
  const radius = center - strokeWidth - 5;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  const strokeColor =
    tone === 'cyan'
      ? '#38BDF8'
      : tone === 'emerald'
        ? '#10B981'
        : '#E5C158';

  const trackColor =
    tone === 'cyan'
      ? 'rgba(56, 189, 248, 0.16)'
      : tone === 'emerald'
        ? 'rgba(16, 185, 129, 0.16)'
        : 'rgba(212, 175, 55, 0.18)';

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={ariaLabel || `${centerLabel} (${clamped}%)`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        {/* Precision outer segmented reticle ring */}
        <circle
          cx={center}
          cy={center}
          r={outerRadius}
          fill="none"
          stroke={trackColor}
          strokeWidth={1}
          strokeDasharray="3 5"
        />
        {/* Inner base track */}
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={trackColor}
          strokeWidth={strokeWidth}
        />
        {/* Dynamic progress arc */}
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-[stroke-dashoffset] duration-500 ease-out"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-1">
        <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white leading-none text-sm">
          {centerLabel}
        </span>
        {centerSublabel && (
          <span className="mt-1 text-[10px] font-medium text-slate-500 dark:text-slate-400 leading-none truncate max-w-[80%]">
            {centerSublabel}
          </span>
        )}
      </div>
    </div>
  );
};
