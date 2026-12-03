import React from 'react';
import { cn } from '../../utils/format';

export type Tone = 'neutral' | 'amber' | 'cyan' | 'emerald' | 'rose';

const TONE_MAP: Record<Tone, string> = {
  neutral: 'border-[var(--studio-line)] bg-transparent text-[var(--studio-stone)]',
  amber: 'border-[var(--studio-warn-line)] bg-[var(--studio-warn-bg)] text-[var(--studio-warn)]',
  cyan: 'border-[var(--studio-line-strong)] bg-[var(--studio-surface-2)] text-[var(--studio-ink)]',
  emerald: 'border-[var(--studio-ok-line)] bg-[var(--studio-ok-bg)] text-[var(--studio-ok)]',
  rose: 'border-[var(--studio-err-line)] bg-[var(--studio-err-bg)] text-[var(--studio-err)]',
};

export function StudioBadge({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: Tone;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-[8px] border px-2 py-0.5 font-mono text-[11px] font-medium leading-tight tracking-tight',
        TONE_MAP[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function StudioPanel({
  title,
  subtitle,
  actions,
  className,
  children,
}: {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={cn(
        'overflow-hidden rounded-[14px] border border-[var(--studio-line)] bg-[var(--studio-surface)] shadow-[var(--studio-shadow-card)]',
        className,
      )}
    >
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--studio-line)] bg-[var(--studio-surface-2)] px-4 py-2.5">
          <div className="min-w-0">
            {title && <h2 className="text-[13px] font-semibold tracking-tight text-[var(--studio-ink)]">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-[var(--studio-stone)]">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}
