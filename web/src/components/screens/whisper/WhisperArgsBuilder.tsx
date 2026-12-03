import { useMemo } from 'react';
import { AlertTriangle, ShieldAlert, ShieldCheck, SlidersHorizontal, Wrench } from 'lucide-react';
import {
  checkCp1251Compatibility,
  isAntiLoopProtectionActive,
} from '../../../schemas/studioSchemas';
import type { TranscribeConfig } from '../../../types/studio';
import { StudioBadge, StudioPanel } from '../../ui/StudioPrimitives';

interface WhisperArgsBuilderProps {
  config: TranscribeConfig;
  onUpdate: (patch: Partial<TranscribeConfig>) => void;
}

const WHISPER_FLAG_CHIPS: Array<{ flag: string; hint: string }> = [
  { flag: '-ml 60', hint: 'макс. длина сегмента 60 симв.' },
  { flag: '-sow', hint: 'перенос только по словам' },
  { flag: '-bs 1', hint: 'beam size 1 (быстрее)' },
  { flag: '-bo 1', hint: 'best-of 1 (меньше проходов)' },
  { flag: '-sns', hint: 'подавление неречевых токенов' },
  { flag: '-ot 30000', hint: 'смещение начала (мс)' },
  { flag: '-d 60000', hint: 'длительность фрагмента (мс)' },
  { flag: '-di', hint: 'диаризация стерео (tdrz/stereo)' },
];

export function WhisperArgsBuilder({ config, onUpdate }: WhisperArgsBuilderProps) {
  const cp1251 = useMemo(() => checkCp1251Compatibility(config.prompt), [config.prompt]);
  const antiLoopOn = isAntiLoopProtectionActive(config);

  const toggleFlag = (flag: string) => {
    const tokens = config.whisperArgs.trim().split(/\s+/).filter(Boolean);
    const key = flag.split(' ')[0];
    const hasKey = tokens.includes(key);
    let next: string[];
    if (hasKey) {
      const idx = tokens.indexOf(key);
      const hasVal = flag.includes(' ') && idx + 1 < tokens.length && !tokens[idx + 1].startsWith('-');
      next = [...tokens.slice(0, idx), ...tokens.slice(idx + (hasVal ? 2 : 1))];
    } else {
      next = [...tokens, ...flag.split(' ')];
    }
    onUpdate({ whisperArgs: next.join(' ') });
  };

  return (
    <StudioPanel
      title="Контекст, подсказка (--prompt) и конструктор -WhisperArgs"
      subtitle="Защита от зацикливания (-mc 0), совместимость Windows-1251/UTF-8 и дополнительные флаги whisper-cli"
      actions={
        <StudioBadge tone={antiLoopOn ? 'emerald' : 'amber'}>
          {antiLoopOn ? <ShieldCheck className="h-3 w-3" /> : <ShieldAlert className="h-3 w-3" />}
          {antiLoopOn ? 'Анти-петля активна (-mc 0)' : 'Контекст включён (-mc 0 отключён)'}
        </StudioBadge>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 md:grid-cols-2">
          <label className="flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] p-3 text-xs">
            <input
              type="checkbox"
              checked={config.useContext}
              onChange={(e) => onUpdate({ useContext: e.target.checked })}
              className="mt-0.5 accent-[var(--studio-red)]"
            />
            <div>
              <div className="font-semibold text-[var(--studio-ink)]">-UseContext (передавать предыдущий текст)</div>
              <div className="mt-0.5 text-[11px] text-[var(--studio-stone)]">
                Когда выключено и пуст --prompt, подставляется <code className="font-mono font-semibold text-[var(--studio-ok)]">-mc 0</code> против повторов
              </div>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] p-3 text-xs">
            <input
              type="checkbox"
              checked={config.carryInitialPrompt}
              onChange={(e) => onUpdate({ carryInitialPrompt: e.target.checked })}
              className="mt-0.5 accent-[var(--studio-red)]"
            />
            <div>
              <div className="font-semibold text-[var(--studio-ink)]">--carry-initial-prompt</div>
              <div className="mt-0.5 text-[11px] text-[var(--studio-stone)]">
                Сохранять начальную подсказку во всех окнах декодирования (имеет смысл при заполненном --prompt)
              </div>
            </div>
          </label>
        </div>

        <div>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-1.5 font-semibold text-[var(--studio-ink)]">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--studio-red-text)]" /> Начальная подсказка (--prompt)
            </span>
            <span className="text-[11px] text-[var(--studio-stone)]">
              При запуске через cmd/PowerShell без UTF-8 учитывайте кодировку cp1251
            </span>
          </div>
          <textarea
            rows={2}
            value={config.prompt}
            onChange={(e) => onUpdate({ prompt: e.target.value })}
            placeholder="Термины, имена, аббревиатуры для более точного распознавания..."
            className="studio-input w-full px-3 py-2 text-xs"
          />
          {!cp1251.valid && (
            <div className="mt-1.5 flex items-start gap-2 rounded-[10px] border border-[var(--studio-warn-line)] bg-[var(--studio-warn-bg)] px-3 py-2 text-[11px] text-[var(--studio-warn)]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Символы вне Windows-1251 ({cp1251.unsupportedChars.join(' ')}): при передаче через BAT/cp1251 могут исказиться, используйте UTF-8 сервер FFmpeg Studio.
              </span>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--studio-ink)]">
            <Wrench className="h-3.5 w-3.5 text-[var(--studio-red-text)]" /> Конструктор -WhisperArgs
          </div>
          <div className="flex flex-wrap gap-1.5">
            {WHISPER_FLAG_CHIPS.map((item) => {
              const key = item.flag.split(' ')[0];
              const active = config.whisperArgs.split(/\s+/).includes(key);
              return (
                <button
                  key={item.flag}
                  type="button"
                  title={item.hint}
                  onClick={() => toggleFlag(item.flag)}
                  className={`rounded-[8px] border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                    active
                      ? 'border-[var(--studio-btn-ink-bg)] bg-[var(--studio-btn-ink-bg)] text-[var(--studio-btn-ink-fg)]'
                      : 'border-[var(--studio-line)] bg-[var(--studio-surface-2)] text-[var(--studio-ink)] hover:border-[var(--studio-line-strong)]'
                  }`}
                >
                  {item.flag}{' '}
                  <span className={`font-sans text-[10px] ${active ? 'opacity-75' : 'text-[var(--studio-stone)]'}`}>
                    · {item.hint}
                  </span>
                </button>
              );
            })}
          </div>
          <input
            type="text"
            value={config.whisperArgs}
            onChange={(e) => onUpdate({ whisperArgs: e.target.value })}
            placeholder="-ml 60 -sow -bs 1 -bo 1 -sns"
            className="studio-input w-full px-3 py-2 font-mono text-xs"
          />
        </div>
      </div>
    </StudioPanel>
  );
}
