import React from 'react';

interface SaptienLogoProps {
  variant?: 'full' | 'header' | 'mark';
  subtitle?: string;
  compact?: boolean;
  className?: string;
}

/**
 * Architectural crest & tracked editorial wordmark for
 * Sapthagiri NPS University Canteen (Saptien).
 */
export const SaptienLogoMark: React.FC<{ className?: string }> = ({
  className = 'h-7 w-7',
}) => (
  <svg
    viewBox="0 0 40 40"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    {/* Crisp outer architectural frame */}
    <rect
      x="1.5"
      y="1.5"
      width="37"
      height="37"
      rx="2"
      className="fill-[#0d0d0e] dark:fill-[#f4f4f5]"
    />
    {/* Minimal inner diamond-crest monogram */}
    <path
      d="M20 7.5L31.5 20L20 32.5L8.5 20L20 7.5Z"
      strokeWidth="1.5"
      className="stroke-[#f9f9fa] dark:stroke-[#0a0a0b]"
    />
    {/* Sharp stylized 'S' structural bar */}
    <path
      d="M24 15.2H17.6C16.2 15.2 15.4 16 15.4 17.2C15.4 18.4 16.2 19.2 17.6 19.2H22.4C23.8 19.2 24.6 20 24.6 21.2C24.6 22.4 23.8 23.2 22.4 23.2H16"
      strokeWidth="2"
      strokeLinecap="square"
      className="stroke-[#f9f9fa] dark:stroke-[#0a0a0b]"
    />
    {/* Subtle cherry-rose apex signature point */}
    <rect
      x="18.2"
      y="27"
      width="3.6"
      height="3.6"
      className="fill-[#c42b4e] dark:fill-[#d9627a]"
    />
  </svg>
);

export const SaptienLogo: React.FC<SaptienLogoProps> = ({
  variant = 'header',
  subtitle = 'Sapthagiri NPS University Canteen',
  compact = false,
  className = '',
}) => {
  if (variant === 'mark') {
    return <SaptienLogoMark className={className || 'h-8 w-8'} />;
  }

  if (variant === 'full') {
    return (
      <div className={`inline-flex items-center gap-3.5 ${className}`}>
        <SaptienLogoMark className="h-11 w-11" />
        <div className="flex flex-col leading-none">
          <div className="flex items-center gap-2">
            <span className="font-display text-2xl font-bold uppercase tracking-[0.22em] text-[#0d0d0e] dark:text-[#f4f4f5]">
              Saptien
            </span>
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 bg-[#9e1f3a] dark:bg-[#d9627a]"
            />
          </div>
          <span className="mt-1.5 font-mono text-[9px] font-semibold uppercase tracking-[0.08em] text-[#66666d] dark:text-[#9898a1] sm:text-[9.5px] sm:tracking-[0.17em]">
            {subtitle}
          </span>
        </div>
      </div>
    );
  }

  return (
    <span className={`inline-flex min-w-0 items-center gap-2.5 ${className}`}>
      <SaptienLogoMark className={compact ? 'h-6 w-6' : 'h-7 w-7'} />
      <span className="flex min-w-0 items-center gap-2 leading-none">
        <span
          className={`font-display font-bold uppercase tracking-[0.2em] text-[#0d0d0e] dark:text-[#f4f4f5] ${
            compact ? 'text-[13px]' : 'text-sm'
          }`}
        >
          Saptien
        </span>
        {!compact && (
          <>
            <span
              aria-hidden="true"
              className="hidden h-3 w-px bg-[#0d0d0e]/20 dark:bg-white/20 lg:inline-block"
            />
            <span className="hidden truncate font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-[#66666d] dark:text-[#9898a1] lg:inline">
              {subtitle}
            </span>
          </>
        )}
      </span>
    </span>
  );
};
