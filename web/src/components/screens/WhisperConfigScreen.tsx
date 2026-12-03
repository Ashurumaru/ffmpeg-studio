import { useMemo } from 'react';
import { AudioWaveform, Cpu, Globe, Play, RotateCcw, Terminal } from 'lucide-react';
import {
  buildWhisperArgsPreview,
  COMMON_LANGUAGES,
  DEFAULT_TRANSCRIBE_CONFIG,
  transcribeConfigSchema,
  WHISPER_FORMATS,
  WHISPER_MODEL_CATALOG,
} from '../../schemas/studioSchemas';
import type { TranscribeConfig, WhisperFormat } from '../../types/studio';
import { StudioBadge, StudioPanel } from '../ui/StudioPrimitives';
import { PresetsPanel } from './whisper/PresetsPanel';
import { WhisperArgsBuilder } from './whisper/WhisperArgsBuilder';

export interface WhisperConfigScreenProps {
  config: TranscribeConfig;
  onChange: (next: TranscribeConfig) => void;
  onRunWithConfig?: () => void;
}

export function WhisperConfigScreen({ config, onChange, onRunWithConfig }: WhisperConfigScreenProps) {
  const validation = useMemo(() => transcribeConfigSchema.safeParse(config), [config]);
  const selectedModel = useMemo(
    () => WHISPER_MODEL_CATALOG.find((m) => m.filename === config.model) ?? WHISPER_MODEL_CATALOG[0],
    [config.model],
  );
  const cmdPreview = useMemo(() => buildWhisperArgsPreview(config), [config]);

  const update = (patch: Partial<TranscribeConfig>) => onChange({ ...config, ...patch });

  const toggleFormat = (fmt: WhisperFormat) => {
    const exists = config.formats.includes(fmt);
    const next = exists ? config.formats.filter((f) => f !== fmt) : [...config.formats, fmt];
    if (next.length > 0) update({ formats: next });
  };

  return (
    <div className="space-y-4">
      <StudioPanel
        title="Конфигурация Whisper и Silero VAD"
        subtitle="Модель, язык, форматы вывода, потоки CPU и параметры обнаружения речи"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StudioBadge tone={selectedModel.ramGb >= 3 ? 'amber' : 'neutral'}>
              <Cpu className="h-3 w-3" /> {selectedModel.ramLabel}
            </StudioBadge>
            <button
              type="button"
              onClick={() => onChange({ ...DEFAULT_TRANSCRIBE_CONFIG, dialogue: { ...DEFAULT_TRANSCRIBE_CONFIG.dialogue } })}
              className="studio-btn-secondary px-2.5 py-1.5 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Сбросить
            </button>
            {onRunWithConfig && (
              <button
                type="button"
                disabled={!validation.success}
                onClick={onRunWithConfig}
                className="studio-btn-primary px-3.5 py-1.5 text-xs"
              >
                <Play className="h-3.5 w-3.5" /> Запустить с этим конфигом
              </button>
            )}
          </div>
        }
      >
        {!validation.success && (
          <div className="mb-4 rounded-[10px] border border-[var(--studio-err-line)] bg-[var(--studio-err-bg)] px-3 py-2 text-xs text-[var(--studio-err)]">
            {validation.error.issues.map((iss) => iss.message).join(' · ')}
          </div>
        )}

        <div className="space-y-4">
          <div>
            <div className="mb-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-stone)]">
              Модель Whisper (ggml) и оценка ОЗУ
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {WHISPER_MODEL_CATALOG.map((m) => {
                const active = config.model === m.filename;
                return (
                  <button
                    key={m.filename}
                    type="button"
                    onClick={() => update({ model: m.filename })}
                    className={`rounded-[10px] border p-3 text-left transition-colors shadow-[var(--studio-shadow-soft)] ${
                      active
                        ? 'border-[var(--studio-red)]/65 bg-[var(--studio-surface-2)] ring-1 ring-[var(--studio-red)]/20'
                        : 'border-[var(--studio-line)] bg-[var(--studio-surface)] hover:border-[var(--studio-line-strong)] hover:bg-[var(--studio-surface-2)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--studio-ink)]">{m.label}</span>
                      {m.recommended && <StudioBadge tone="rose">Основная</StudioBadge>}
                    </div>
                    <div className="mt-1 font-mono text-[11px] font-medium text-[var(--studio-ink)] tabular-nums">
                      {m.ramLabel} · {m.diskGb}
                    </div>
                    <div className="mt-1 text-[11px] text-[var(--studio-stone)]">{m.accuracyNote}</div>
                    <div className="font-mono text-[10px] text-[var(--studio-muted)]">{m.speedNote}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] p-3 text-xs">
              <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--studio-ink)]">
                <Globe className="h-3.5 w-3.5 text-[var(--studio-red-text)]" /> Язык и перевод
              </div>
              <select
                value={COMMON_LANGUAGES.some((l) => l.code === config.language) ? config.language : 'custom'}
                onChange={(e) => {
                  if (e.target.value !== 'custom') update({ language: e.target.value });
                }}
                className="studio-input w-full px-2.5 py-1.5 text-xs"
              >
                {COMMON_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
                <option value="custom">Другой код ISO...</option>
              </select>
              <input
                type="text"
                value={config.language}
                onChange={(e) => update({ language: e.target.value })}
                placeholder="ru, en, auto..."
                className="studio-input mt-2 w-full px-2.5 py-1.5 font-mono text-xs"
              />
              <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[var(--studio-ink)]">
                <input
                  type="checkbox"
                  checked={config.translate}
                  onChange={(e) => update({ translate: e.target.checked })}
                  className="accent-[var(--studio-red)]"
                />
                <span>-Translate (перевод речи на английский)</span>
              </label>
            </div>

            <div className="rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] p-3 text-xs">
              <div className="mb-2 font-semibold text-[var(--studio-ink)]">Форматы вывода</div>
              <div className="grid grid-cols-3 gap-1.5">
                {WHISPER_FORMATS.map((fmt) => {
                  const active = config.formats.includes(fmt);
                  return (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => toggleFormat(fmt)}
                      className={`rounded-[10px] border px-2 py-1.5 font-mono text-xs uppercase transition-colors ${
                        active
                          ? 'border-[var(--studio-btn-ink-bg)] bg-[var(--studio-btn-ink-bg)] font-semibold text-[var(--studio-btn-ink-fg)]'
                          : 'border-[var(--studio-line)] bg-[var(--studio-surface-input)] text-[var(--studio-stone)] hover:border-[var(--studio-line-strong)] hover:text-[var(--studio-ink)]'
                      }`}
                    >
                      .{fmt}
                    </button>
                  );
                })}
              </div>
              <label className="mt-3 block">
                <span className="font-mono text-[11px] text-[var(--studio-stone)]">Потоки CPU (-t, 0 = авто по ядрам)</span>
                <input
                  type="number"
                  min={0}
                  max={128}
                  value={config.threads}
                  onChange={(e) => update({ threads: Math.max(0, Number(e.target.value) || 0) })}
                  className="studio-input mt-1 w-full px-2.5 py-1.5 font-mono text-xs tabular-nums"
                />
              </label>
            </div>

            <div className="rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] p-3 text-xs">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold text-[var(--studio-ink)]">
                  <AudioWaveform className="h-3.5 w-3.5 text-[var(--studio-red-text)]" /> Silero VAD
                </span>
                <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--studio-ink)]">
                  <input
                    type="checkbox"
                    checked={config.noVad}
                    onChange={(e) => update({ noVad: e.target.checked })}
                    className="accent-[var(--studio-red)]"
                  />
                  <span className="font-mono">-NoVad</span>
                </label>
              </div>
              <div className={`grid grid-cols-2 gap-2 ${config.noVad ? 'pointer-events-none opacity-40' : ''}`}>
                <label>
                  <span className="font-mono text-[10px] text-[var(--studio-stone)]">-vt (порог 0..1)</span>
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    max={1}
                    value={config.vadThreshold}
                    onChange={(e) => update({ vadThreshold: Number(e.target.value) || 0 })}
                    className="studio-input mt-0.5 w-full px-2 py-1 font-mono text-xs tabular-nums"
                  />
                </label>
                <label>
                  <span className="font-mono text-[10px] text-[var(--studio-stone)]">-vspd (речь мс)</span>
                  <input
                    type="number"
                    step={50}
                    min={0}
                    value={config.vadMinSpeechMs}
                    onChange={(e) => update({ vadMinSpeechMs: Number(e.target.value) || 0 })}
                    className="studio-input mt-0.5 w-full px-2 py-1 font-mono text-xs tabular-nums"
                  />
                </label>
                <label>
                  <span className="font-mono text-[10px] text-[var(--studio-stone)]">-vsd (пауза мс)</span>
                  <input
                    type="number"
                    step={50}
                    min={0}
                    value={config.vadMinSilenceMs}
                    onChange={(e) => update({ vadMinSilenceMs: Number(e.target.value) || 0 })}
                    className="studio-input mt-0.5 w-full px-2 py-1 font-mono text-xs tabular-nums"
                  />
                </label>
                <label>
                  <span className="font-mono text-[10px] text-[var(--studio-stone)]">-vp (отступ мс)</span>
                  <input
                    type="number"
                    step={10}
                    min={0}
                    value={config.vadSpeechPadMs}
                    onChange={(e) => update({ vadSpeechPadMs: Number(e.target.value) || 0 })}
                    className="studio-input mt-0.5 w-full px-2 py-1 font-mono text-xs tabular-nums"
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-console-bg)] px-3 py-2 font-mono text-[11px] text-[var(--studio-ink)]">
            <span className="mr-2 inline-flex items-center gap-1 font-semibold text-[var(--studio-red-text)]">
              <Terminal className="h-3 w-3" /> whisper-cli
            </span>
            <span className="break-all">{cmdPreview}</span>
          </div>
        </div>
      </StudioPanel>

      <WhisperArgsBuilder config={config} onUpdate={update} />
      <PresetsPanel config={config} onApplyPreset={onChange} />
    </div>
  );
}
