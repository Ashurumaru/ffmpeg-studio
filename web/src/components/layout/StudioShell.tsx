import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useStudioBridge } from '../../bridge/BridgeContext';
import type { TranscribeConfig } from '../../types/studio';
import { cn } from '../../utils/format';

export type StudioScreenId = 'queue' | 'whisper' | 'dialogue' | 'toolbox';
export type StudioTheme = 'paper' | 'ink';

const THEME_STORAGE_KEY = 'ffmpeg-studio-theme';

function readStoredTheme(): StudioTheme {
  if (typeof window === 'undefined') return 'paper';
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'ink' ? 'ink' : 'paper';
  } catch {
    return 'paper';
  }
}

export interface StudioShellProps {
  activeScreen: StudioScreenId;
  onSelectScreen: (screen: StudioScreenId) => void;
  activeConfig: TranscribeConfig;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{
  id: StudioScreenId;
  code: string;
  label: string;
  srSuffix?: string;
}> = [
  { id: 'queue', code: '01', label: 'Очередь' },
  { id: 'whisper', code: '02', label: 'Whisper + VAD' },
  { id: 'dialogue', code: '03', label: 'Студия диалогов' },
  { id: 'toolbox', code: '04', label: 'Тулбокс', srSuffix: ' и окружение' },
];

const STATUS_DISPLAY: Record<
  'checking' | 'connected' | 'disconnected' | 'reconnecting',
  { label: string; colorClass: string }
> = {
  checking: { label: 'Проверка...', colorClass: 'text-[var(--studio-stone)]' },
  connected: { label: 'Локально подключено', colorClass: 'text-[var(--studio-ok)]' },
  reconnecting: { label: 'Переподключение...', colorClass: 'text-[var(--studio-warn)]' },
  disconnected: { label: 'Нет связи', colorClass: 'text-[var(--studio-err)]' },
};

export function StudioShell({
  activeScreen,
  onSelectScreen,
  activeConfig,
  children,
}: StudioShellProps) {
  const { mode, connectionStatus, fallbackReason, reconnectHttp } = useStudioBridge();
  const [theme, setTheme] = useState<StudioTheme>(() => readStoredTheme());
  const statusMeta = STATUS_DISPLAY[connectionStatus];
  const hostLabel = mode === 'mosaic' ? 'Mosaic RPC · Local' : mode === 'demo' ? 'Demo · Offline' : '127.0.0.1 · Local';

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = theme;
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage quota/sandbox errors
    }
  }, [theme]);

  useEffect(() => {
    const onHostTheme = (ev: Event) => {
      const nextTheme = (ev as CustomEvent<{ theme?: unknown }>).detail?.theme;
      if (nextTheme === 'paper' || nextTheme === 'ink') {
        setTheme(nextTheme);
      }
    };
    window.addEventListener('ffmpeg:host-theme', onHostTheme);
    return () => window.removeEventListener('ffmpeg:host-theme', onHostTheme);
  }, []);

  return (
    <div className="studio-grid-bg min-h-screen overflow-x-hidden">
      <header className="sticky top-0 z-30 border-b border-[var(--studio-line)] bg-[var(--studio-header-bg)] backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3 py-2.5">
            <span className="inline-block h-3.5 w-1 shrink-0 rounded-full bg-[var(--studio-red)]" aria-hidden="true" />
            <h1 className="truncate text-sm font-bold tracking-tight text-[var(--studio-ink)]">
              FFmpeg Studio
            </h1>
            <span className="border-l border-[var(--studio-line)] pl-3 font-mono text-[11px] tracking-tight text-[var(--studio-stone)]">
              {hostLabel}
            </span>
          </div>

          <nav
            aria-label="Экраны FFmpeg Studio"
            className="flex flex-wrap items-stretch gap-1"
          >
            {NAV_ITEMS.map((item) => {
              const active = activeScreen === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onSelectScreen(item.id)}
                  className={cn(
                    'relative inline-flex items-center gap-1.5 border-b-2 px-2.5 py-2.5 text-xs font-medium whitespace-nowrap transition-colors',
                    active
                      ? 'border-[var(--studio-red)] font-semibold text-[var(--studio-ink)]'
                      : 'border-transparent text-[var(--studio-stone)] hover:text-[var(--studio-ink)]',
                  )}
                >
                  <span
                    className={cn(
                      'font-mono text-[11px] tabular-nums',
                      active ? 'text-[var(--studio-red-text)]' : 'text-[var(--studio-muted)]',
                    )}
                  >
                    {item.code}
                  </span>
                  <span>
                    {item.label}
                    {item.srSuffix && <span className="sr-only">{item.srSuffix}</span>}
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 py-2">
            {(mode === 'demo' || connectionStatus === 'disconnected') && (
              <button
                type="button"
                onClick={() => void reconnectHttp()}
                className="studio-btn-secondary px-2 py-1 font-mono text-[11px]"
              >
                <RefreshCw className="h-3 w-3" />
                Подключить
              </button>
            )}
            <div
              role="group"
              aria-label="Тема оформления"
              className="inline-flex rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] p-0.5 shadow-[var(--studio-shadow-soft)]"
            >
              <button
                type="button"
                aria-pressed={theme === 'paper'}
                onClick={() => setTheme('paper')}
                className={cn(
                  'rounded-[8px] px-2.5 py-0.5 font-mono text-[11px] font-medium transition-colors',
                  theme === 'paper'
                    ? 'bg-[var(--studio-btn-ink-bg)] text-[var(--studio-btn-ink-fg)]'
                    : 'text-[var(--studio-stone)] hover:text-[var(--studio-ink)]',
                )}
              >
                Paper
              </button>
              <button
                type="button"
                aria-pressed={theme === 'ink'}
                onClick={() => setTheme('ink')}
                className={cn(
                  'rounded-[8px] px-2.5 py-0.5 font-mono text-[11px] font-medium transition-colors',
                  theme === 'ink'
                    ? 'bg-[var(--studio-btn-ink-bg)] text-[var(--studio-btn-ink-fg)]'
                    : 'text-[var(--studio-stone)] hover:text-[var(--studio-ink)]',
                )}
              >
                Ink
              </button>
            </div>
          </div>
        </div>

        <div className="border-t border-[var(--studio-line-subtle)] bg-[var(--studio-surface-2)]/80">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-1 font-mono text-[11px] text-[var(--studio-stone)] sm:px-6">
            <p className="truncate">
              ПРОФИЛЬ: <span className="font-semibold text-[var(--studio-ink)]">{activeConfig.model}</span> · ЯЗЫК{' '}
              <span className="text-[var(--studio-ink)]">{activeConfig.language}</span> ·{' '}
              <span className="text-[var(--studio-ink)]">{activeConfig.formats.join(', ')}</span>
            </p>
            <span className={cn('font-medium', mode === 'demo' ? 'text-[var(--studio-warn)]' : statusMeta.colorClass)}>
              {mode === 'demo' ? 'Предпросмотр (офлайн)' : statusMeta.label}
            </span>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-[1440px] space-y-4 px-4 py-4 sm:px-6">
        {fallbackReason && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--studio-warn-line)] bg-[var(--studio-warn-bg)] px-3.5 py-2 text-xs text-[var(--studio-ink)] shadow-[var(--studio-shadow-soft)]"
          >
            <span>{fallbackReason}</span>
            <button
              type="button"
              onClick={() => void reconnectHttp()}
              className="studio-btn-secondary px-2.5 py-1 text-[11px]"
            >
              <RefreshCw className="h-3 w-3" /> Повторить подключение
            </button>
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
