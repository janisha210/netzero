import React from 'react';

/** Two arcs closing a zero: one obligation meeting its offset, with a single payment left over. */
export const LogoMark: React.FC<{ size?: number; className?: string }> = ({ size = 28, className }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
    <path d="M23.8 8.2A11 11 0 1 0 16 27" stroke="#0B1324" strokeWidth="4.6" />
    <path d="M27 16A11 11 0 0 1 16 27" stroke="#2455F5" strokeWidth="4.6" />
    <circle cx="26" cy="11.4" r="2.5" fill="#2455F5" />
  </svg>
);

export const NetZeroLogo: React.FC<{ size?: number; showWordmark?: boolean; subtitle?: string }> = ({
  size = 28,
  showWordmark = true,
  subtitle,
}) => (
  <span className="inline-flex min-w-0 items-center gap-2.5">
    <LogoMark size={size} className="shrink-0" />
    {showWordmark && (
      <span className="min-w-0 leading-none">
        <span className="block text-[15px] font-semibold tracking-[0.06em] text-ink">NETZERO</span>
        {subtitle && <span className="mt-1 block truncate text-xs text-muted">{subtitle}</span>}
      </span>
    )}
  </span>
);
