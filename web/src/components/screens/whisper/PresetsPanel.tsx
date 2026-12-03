import { useCallback, useEffect, useState } from 'react';
import { Bookmark, Check, Plus, Terminal, Trash2 } from 'lucide-react';
import { useStudioBridge } from '../../../bridge/BridgeContext';
import { presetFormSchema } from '../../../schemas/studioSchemas';
import type { PresetItem, TranscribeConfig } from '../../../types/studio';
import { formatError } from '../../../utils/format';
import { StudioBadge, StudioPanel } from '../../ui/StudioPrimitives';

interface PresetsPanelProps {
  config: TranscribeConfig;
  onApplyPreset: (next: TranscribeConfig) => void;
}

export function PresetsPanel({ config, onApplyPreset }: PresetsPanelProps) {
  const { bridge } = useStudioBridge();
  const [presets, setPresets] = useState<PresetItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadPresets = useCallback(async () => {
    try {
      const list = await bridge.listPresets();
      setPresets(list);
    } catch (err) {
      setError(formatError(err));
    }
  }, [bridge]);

  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  const handleSave = async () => {
    setError(null);
    const parsed = presetFormSchema.safeParse({
      name,
      description: description || undefined,
      config,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Проверьте название пресета');
      return;
    }
    setSaving(true);
    try {
      const saved = await bridge.savePreset({
        name: parsed.data.name,
        description: parsed.data.description,
        config: parsed.data.config,
      });
      setPresets((prev) => [...prev.filter((p) => p.id !== saved.id), saved]);
      setActiveId(saved.id);
      setName('');
      setDescription('');
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await bridge.deletePreset(id);
      setPresets((prev) => prev.filter((p) => p.id !== id));
      if (activeId === id) setActiveId(null);
    } catch (err) {
      setError(formatError(err));
    }
  };

  return (
    <StudioPanel
      title="Пресеты и профили запуска"
      subtitle="Встроенные профили transcribe.cmd / transcribe-ru.cmd и пользовательские пресеты"
    >
      {error && (
        <div className="mb-3 rounded-[10px] border border-[var(--studio-err-line)] bg-[var(--studio-err-bg)] px-3 py-2 text-xs text-[var(--studio-err)]">
          {error}
        </div>
      )}
      <div className="grid gap-2.5 md:grid-cols-2">
        {presets.map((preset) => {
          const isActive = activeId === preset.id;
          return (
            <div
              key={preset.id}
              className={`flex flex-col justify-between rounded-[10px] border p-3 transition-colors shadow-[var(--studio-shadow-soft)] ${
                isActive
                  ? 'border-[var(--studio-red)]/65 bg-[var(--studio-surface-2)] ring-1 ring-[var(--studio-red)]/20'
                  : 'border-[var(--studio-line)] bg-[var(--studio-surface)]'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--studio-ink)]">
                    <Bookmark className="h-3.5 w-3.5 text-[var(--studio-red-text)]" />
                    <span>{preset.name}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {preset.sourceCmd && (
                      <StudioBadge tone="cyan">
                        <Terminal className="h-3 w-3" /> {preset.sourceCmd}
                      </StudioBadge>
                    )}
                    {preset.builtin && !preset.sourceCmd && <StudioBadge tone="neutral">Встроенный</StudioBadge>}
                  </div>
                </div>
                {preset.description && <p className="mt-1.5 text-[11px] text-[var(--studio-stone)]">{preset.description}</p>}
              </div>
              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] text-[var(--studio-muted)]">
                  {preset.config.model} · -l {preset.config.language}
                </span>
                <div className="flex items-center gap-1.5">
                  {!preset.builtin && (
                    <button
                      type="button"
                      onClick={() => void handleDelete(preset.id)}
                      className="rounded-[10px] border border-[var(--studio-line)] p-1 text-[var(--studio-stone)] hover:border-[var(--studio-err-line)] hover:text-[var(--studio-err)]"
                      aria-label={`Удалить пресет ${preset.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveId(preset.id);
                      onApplyPreset({ ...preset.config, dialogue: { ...preset.config.dialogue } });
                    }}
                    className="studio-btn-secondary px-2.5 py-1 text-[11px]"
                  >
                    <Check className="h-3 w-3 text-[var(--studio-red-text)]" /> Применить
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-2 rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] p-3">
        <label className="min-w-[180px] flex-1">
          <span className="font-mono text-[11px] text-[var(--studio-stone)]">Название нового пресета</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Например: Интервью q8_0"
            className="studio-input mt-1 w-full px-2.5 py-1.5 text-xs"
          />
        </label>
        <label className="min-w-[220px] flex-[1.5]">
          <span className="font-mono text-[11px] text-[var(--studio-stone)]">Описание (необязательно)</span>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Кратко о параметрах"
            className="studio-input mt-1 w-full px-2.5 py-1.5 text-xs"
          />
        </label>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="studio-btn-ink px-3 py-1.5 text-xs"
        >
          <Plus className="h-3.5 w-3.5" /> Сохранить пресет
        </button>
      </div>
    </StudioPanel>
  );
}
