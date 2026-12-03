import { useEffect, useMemo, useState } from 'react';
import { AudioLines, CheckCircle2, FolderSearch, Play, SlidersHorizontal } from 'lucide-react';
import { useStudioBridge } from '../../bridge/BridgeContext';
import { dialogueConfigSchema } from '../../schemas/studioSchemas';
import type { FfprobeResponse, TranscribeConfig } from '../../types/studio';
import { formatBytes, formatDurationSec, formatError } from '../../utils/format';
import { FileBrowserModal } from '../ui/FileBrowserModal';
import { StudioBadge, StudioPanel } from '../ui/StudioPrimitives';
import { GlossaryPanel } from './dialogue/GlossaryPanel';
import { LeakInspectorPanel } from './dialogue/LeakInspectorPanel';

export interface DialogueStudioScreenProps {
  initialFilePath?: string | null;
  activeConfig: TranscribeConfig;
  onApplyDialogueConfig?: (dialogue: TranscribeConfig['dialogue']) => void;
}

export function DialogueStudioScreen({
  initialFilePath,
  activeConfig,
  onApplyDialogueConfig,
}: DialogueStudioScreenProps) {
  const { bridge } = useStudioBridge();
  const [filePath, setFilePath] = useState(initialFilePath || 'import/2026-11-26_12-29-27.mkv');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [probe, setProbe] = useState<FfprobeResponse | null>(null);
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);

  const [dialogue, setDialogue] = useState<TranscribeConfig['dialogue']>(activeConfig.dialogue);
  const [appliedNote, setAppliedNote] = useState<string | null>(null);
  const [jobNote, setJobNote] = useState<string | null>(null);

  useEffect(() => {
    setDialogue(activeConfig.dialogue);
  }, [activeConfig.dialogue]);

  useEffect(() => {
    if (initialFilePath) {
      setFilePath(initialFilePath);
      void inspectFile(initialFilePath);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFilePath]);

  const inspectFile = async (target = filePath) => {
    const clean = target.trim();
    if (!clean) return;
    setProbing(true);
    setProbeError(null);
    try {
      const res = await bridge.ffprobe(clean);
      setProbe(res);
    } catch (err) {
      setProbe(null);
      setProbeError(formatError(err));
    } finally {
      setProbing(false);
    }
  };

  useEffect(() => {
    if (filePath) void inspectFile(filePath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isDialogueCandidate = (probe?.audioTrackCount ?? 0) >= 2;
  const validation = useMemo(() => dialogueConfigSchema.safeParse(dialogue), [dialogue]);
  const fieldErrors = useMemo(() => {
    const map: Record<string, string> = {};
    if (!validation.success) {
      for (const issue of validation.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!map[key]) map[key] = issue.message;
      }
    }
    return map;
  }, [validation]);

  const handleApply = () => {
    if (!validation.success) return;
    onApplyDialogueConfig?.(validation.data);
    setAppliedNote('Настройки диалога применены к активному профилю');
  };

  const handleStartDialogue = async () => {
    if (!validation.success || !filePath.trim()) return;
    setJobNote(null);
    try {
      const job = await bridge.startTranscribe({
        paths: [filePath.trim()],
        config: { ...activeConfig, dialogue: validation.data },
      });
      setJobNote(`Запущена задача: ${job.title}`);
    } catch (err) {
      setProbeError(formatError(err));
    }
  };

  return (
    <div className="space-y-4">
      <StudioPanel
        title={
          <span className="flex items-center gap-2">
            <AudioLines className="h-4 w-4 text-[var(--studio-red-text)]" />
            Студия диалога (2+ звуковые дорожки OBS)
          </span>
        }
        subtitle="Инспекция потоков ffprobe, назначение дорожек TrackThem / TrackMe и порог протечек"
        actions={
          probe && (
            <StudioBadge tone={isDialogueCandidate ? 'emerald' : 'amber'}>
              {isDialogueCandidate
                ? `Кандидат для диалога: ${probe.audioTrackCount} аудиодорожки`
                : `Аудиодорожек: ${probe.audioTrackCount} (нужно 2+)`}
            </StudioBadge>
          )
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="Путь к медиафайлу"
              value={filePath}
              onChange={(e) => setFilePath(e.target.value)}
              placeholder="import/2026-11-26_12-29-27.mkv"
              className="studio-input min-w-[240px] flex-1 px-3 py-1.5 font-mono text-xs"
            />
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="studio-btn-secondary px-3 py-1.5 text-xs"
            >
              <FolderSearch className="h-3.5 w-3.5" /> Выбрать файл
            </button>
            <button
              type="button"
              disabled={probing}
              onClick={() => void inspectFile(filePath)}
              className="studio-btn-ink px-3 py-1.5 text-xs"
            >
              {probing ? 'ffprobe...' : 'Проверить ffprobe'}
            </button>
          </div>

          {probeError && (
            <div role="alert" className="rounded-[10px] border border-[var(--studio-err-line)] bg-[var(--studio-err-bg)] p-2.5 text-xs text-[var(--studio-err)]">
              {probeError}
            </div>
          )}

          {probe && (
            <div className="overflow-x-auto rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface)] shadow-[var(--studio-shadow-soft)]">
              <div className="flex flex-wrap items-center gap-4 border-b border-[var(--studio-line)] bg-[var(--studio-surface-2)] px-3 py-2 font-mono text-[11px] text-[var(--studio-stone)] tabular-nums">
                <span>
                  ФОРМАТ: <strong className="text-[var(--studio-ink)]">{probe.formatName}</strong>
                </span>
                <span>
                  ДЛИТЕЛЬНОСТЬ: <strong className="text-[var(--studio-ink)]">{formatDurationSec(probe.durationSec)}</strong>
                </span>
                <span>
                  РАЗМЕР: <strong className="text-[var(--studio-ink)]">{formatBytes(probe.sizeBytes)}</strong>
                </span>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--studio-line)] bg-[var(--studio-surface-2)] font-mono text-[11px] uppercase tracking-wider text-[var(--studio-stone)]">
                  <tr>
                    <th className="px-3 py-2 font-medium">Поток</th>
                    <th className="px-3 py-2 font-medium">Тип</th>
                    <th className="px-3 py-2 font-medium">Кодек</th>
                    <th className="px-3 py-2 font-medium">Параметры</th>
                    <th className="px-3 py-2 font-medium">Название / Язык</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--studio-line-subtle)]">
                  {probe.streams.map((s) => (
                    <tr key={s.index} className="text-[var(--studio-ink)] hover:bg-[var(--studio-surface-2)]">
                      <td className="px-3 py-2 font-mono tabular-nums">
                        #{s.index}
                        {s.audioIndex !== undefined && (
                          <span className="ml-1.5 font-semibold text-[var(--studio-red-text)]">(0:a:{s.audioIndex})</span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono">{s.codecType}</td>
                      <td className="px-3 py-2 font-mono font-medium">{s.codecName}</td>
                      <td className="px-3 py-2 font-mono text-[var(--studio-stone)] tabular-nums">
                        {s.codecType === 'audio'
                          ? `${s.channels ?? '?'} ch · ${s.sampleRate ?? '?'} Гц`
                          : s.width && s.height
                            ? `${s.width}×${s.height}${s.fps ? ` @ ${s.fps}` : ''}`
                            : '—'}
                      </td>
                      <td className="px-3 py-2 text-[var(--studio-ink)]">{s.title || s.language || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="grid gap-3 rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] p-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="block text-xs">
              <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">TrackThem (Собеседник)</span>
              <input
                type="number"
                aria-label="TrackThem"
                min={0}
                max={99}
                value={dialogue.trackThem}
                onChange={(e) => {
                  setDialogue((d) => ({ ...d, trackThem: Number(e.target.value) }));
                  setAppliedNote(null);
                }}
                className="studio-input w-full px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
              {fieldErrors.trackThem && <span className="mt-1 block text-[11px] text-[var(--studio-err)]">{fieldErrors.trackThem}</span>}
            </label>

            <label className="block text-xs">
              <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">TrackMe (Мой микрофон)</span>
              <input
                type="number"
                aria-label="TrackMe"
                min={0}
                max={99}
                value={dialogue.trackMe}
                onChange={(e) => {
                  setDialogue((d) => ({ ...d, trackMe: Number(e.target.value) }));
                  setAppliedNote(null);
                }}
                className="studio-input w-full px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
              {fieldErrors.trackMe && <span className="mt-1 block text-[11px] text-[var(--studio-err)]">{fieldErrors.trackMe}</span>}
            </label>

            <label className="block text-xs">
              <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">NameThem</span>
              <input
                type="text"
                aria-label="NameThem"
                value={dialogue.nameThem}
                onChange={(e) => {
                  setDialogue((d) => ({ ...d, nameThem: e.target.value }));
                  setAppliedNote(null);
                }}
                className="studio-input w-full px-2.5 py-1.5 text-xs"
              />
              {fieldErrors.nameThem && <span className="mt-1 block text-[11px] text-[var(--studio-err)]">{fieldErrors.nameThem}</span>}
            </label>

            <label className="block text-xs">
              <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">NameMe</span>
              <input
                type="text"
                aria-label="NameMe"
                value={dialogue.nameMe}
                onChange={(e) => {
                  setDialogue((d) => ({ ...d, nameMe: e.target.value }));
                  setAppliedNote(null);
                }}
                className="studio-input w-full px-2.5 py-1.5 text-xs"
              />
              {fieldErrors.nameMe && <span className="mt-1 block text-[11px] text-[var(--studio-err)]">{fieldErrors.nameMe}</span>}
            </label>

            <label className="block text-xs">
              <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">LeakThreshold (0..1)</span>
              <input
                type="number"
                aria-label="LeakThreshold"
                step="0.05"
                min={0}
                max={1}
                value={dialogue.leakThreshold}
                onChange={(e) => {
                  setDialogue((d) => ({ ...d, leakThreshold: Number(e.target.value) }));
                  setAppliedNote(null);
                }}
                className="studio-input w-full px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
              {fieldErrors.leakThreshold && (
                <span className="mt-1 block text-[11px] text-[var(--studio-err)]">{fieldErrors.leakThreshold}</span>
              )}
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs">
              {appliedNote && (
                <span className="inline-flex items-center gap-1 font-medium text-[var(--studio-ok)]">
                  <CheckCircle2 className="h-3.5 w-3.5" /> {appliedNote}
                </span>
              )}
              {jobNote && <span className="ml-3 font-mono text-[var(--studio-ink)]">{jobNote}</span>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!validation.success}
                onClick={handleApply}
                className="studio-btn-secondary px-3.5 py-1.5 text-xs"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" /> Применить параметры диалога
              </button>
              <button
                type="button"
                disabled={!validation.success || !filePath.trim()}
                onClick={() => void handleStartDialogue()}
                className="studio-btn-primary px-3.5 py-1.5 text-xs"
              >
                <Play className="h-3.5 w-3.5" /> Запустить диалог
              </button>
            </div>
          </div>
        </div>
      </StudioPanel>

      <GlossaryPanel extraPrompt={activeConfig.prompt} />
      <LeakInspectorPanel leakThreshold={dialogue.leakThreshold} />

      <FileBrowserModal
        open={pickerOpen}
        multiSelect={false}
        title="Выбор медиафайла для диалога"
        onClose={() => setPickerOpen(false)}
        onConfirm={(paths) => {
          if (paths[0]) {
            setFilePath(paths[0]);
            void inspectFile(paths[0]);
          }
        }}
      />
    </div>
  );
}
