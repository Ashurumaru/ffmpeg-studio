import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import { Check, FileAudio, FolderOpen, Play, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import { useStudioBridge } from '../../bridge/BridgeContext';
import type { ScannedMediaFile, StudioJob, StudioWsEvent, TranscribeConfig } from '../../types/studio';
import { formatBytes, formatDurationSec, formatError } from '../../utils/format';
import { FileBrowserModal } from '../ui/FileBrowserModal';
import { StudioBadge, StudioPanel } from '../ui/StudioPrimitives';
import { ArtifactInspector } from './queue/ArtifactInspector';
import { QueueMonitorPanel } from './queue/QueueMonitorPanel';

export interface QueueStudioScreenProps {
  activeConfig: TranscribeConfig;
  onConfigChange: (next: TranscribeConfig) => void;
  onOpenDialogueForFile?: (filePath: string) => void;
  externalPaths?: { seq: number; paths: string[] } | null;
}

export function QueueStudioScreen({
  activeConfig,
  onConfigChange,
  onOpenDialogueForFile,
  externalPaths,
}: QueueStudioScreenProps) {
  const { bridge } = useStudioBridge();
  const [importFiles, setImportFiles] = useState<ScannedMediaFile[]>([]);
  const [exportFiles, setExportFiles] = useState<ScannedMediaFile[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [manualInput, setManualInput] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [jobs, setJobs] = useState<StudioJob[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [inspectMediaPath, setInspectMediaPath] = useState<string | null>(null);
  const [loadingScan, setLoadingScan] = useState(false);
  const [starting, setStarting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshData = useCallback(async () => {
    setLoadingScan(true);
    try {
      const [scan, jobRes] = await Promise.all([bridge.scanFiles(), bridge.listJobs()]);
      setImportFiles(scan.importFiles);
      setExportFiles(scan.exportFiles);
      setJobs(jobRes.jobs);
      if (jobRes.jobs.length > 0 && !selectedJobId) setSelectedJobId(jobRes.jobs[0].id);
      if (!inspectMediaPath && scan.importFiles[0]) setInspectMediaPath(scan.importFiles[0].path);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setLoadingScan(false);
    }
  }, [bridge, inspectMediaPath, selectedJobId]);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  useEffect(() => {
    return bridge.subscribe((ev: StudioWsEvent) => {
      if (ev.type === 'jobs:snapshot') {
        setJobs(ev.jobs);
      } else if (ev.type === 'job:created') {
        setJobs((prev) => [ev.job, ...prev.filter((j) => j.id !== ev.job.id)]);
        setSelectedJobId(ev.job.id);
      } else if (ev.type === 'job:updated') {
        setJobs((prev) => prev.map((j) => (j.id === ev.job.id ? { ...j, ...ev.job } : j)));
      } else if (ev.type === 'job:log') {
        setJobs((prev) =>
          prev.map((j) => (j.id === ev.jobId ? { ...j, logs: [...j.logs.slice(-399), ev.entry] } : j)),
        );
      }
    });
  }, [bridge]);

  const addPaths = useCallback((incoming: string[]) => {
    const clean = incoming.map((p) => p.trim().replace(/^"|"$/g, '')).filter(Boolean);
    if (clean.length === 0) return;
    setSelectedPaths((prev) => Array.from(new Set([...prev, ...clean])));
    setInspectMediaPath(clean[0]);
  }, []);

  useEffect(() => {
    if (externalPaths && externalPaths.paths.length > 0) {
      addPaths(externalPaths.paths);
    }
  }, [externalPaths, addPaths]);

  const toggleScanned = (filePath: string) => {
    setInspectMediaPath(filePath);
    setSelectedPaths((prev) =>
      prev.includes(filePath) ? prev.filter((p) => p !== filePath) : [...prev, filePath],
    );
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const text = e.dataTransfer.getData('text/plain');
    const droppedPaths: string[] = [];
    if (text) droppedPaths.push(...text.split(/\r?\n/));
    if (e.dataTransfer.files.length > 0) {
      for (const f of Array.from(e.dataTransfer.files)) {
        const withPath = (f as File & { path?: string }).path || f.name;
        droppedPaths.push(withPath);
      }
    }
    addPaths(droppedPaths);
  };

  const handleStart = async () => {
    setError(null);
    setStarting(true);
    try {
      const targets = selectedPaths.length > 0 ? selectedPaths : importFiles.map((f) => f.path);
      const job = await bridge.startTranscribe({ paths: targets, config: activeConfig });
      setJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
      setSelectedJobId(job.id);
      if (targets[0]) setInspectMediaPath(targets[0]);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setStarting(false);
    }
  };

  const handleCancel = async (jobId: string) => {
    setCancellingId(jobId);
    try {
      await bridge.cancelJob(jobId);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setCancellingId(null);
    }
  };

  const selectedJob = useMemo(() => jobs.find((j) => j.id === selectedJobId) ?? jobs[0] ?? null, [jobs, selectedJobId]);

  return (
    <div className="space-y-4">
      <StudioPanel
        title="Очередь распознавания и пакетная обработка"
        subtitle="Выбор медиа из import/, произвольных папок или перетаскиванием; запуск по активному профилю Whisper"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden border-r border-[var(--studio-line)] pr-2.5 font-mono text-[11px] text-[var(--studio-stone)] sm:inline">
              {activeConfig.model} · язык: {activeConfig.language}
            </span>
            <button
              type="button"
              onClick={() => void refreshData()}
              className="studio-btn-secondary px-2.5 py-1.5 text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingScan ? 'animate-spin' : ''}`} /> Обновить
            </button>
            <button
              type="button"
              disabled={starting}
              onClick={() => void handleStart()}
              className="studio-btn-primary px-3.5 py-1.5 text-xs"
            >
              <Play className="h-3.5 w-3.5" />
              {selectedPaths.length > 0 ? `Запустить (${selectedPaths.length})` : 'Распознать весь import/'}
            </button>
          </div>
        }
      >
        {error && (
          <div className="mb-3 rounded-[10px] border border-[var(--studio-err-line)] bg-[var(--studio-err-bg)] px-3 py-2 text-xs text-[var(--studio-err)]">
            {error}
          </div>
        )}
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="space-y-2.5 lg:col-span-7">
            <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-[var(--studio-stone)]">
              <span>Файлы в import/ ({importFiles.length})</span>
              <span>Готовые в export/: {exportFiles.length}</span>
            </div>
            <div className="max-h-56 divide-y divide-[var(--studio-line-subtle)] overflow-y-auto rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-input)] shadow-[var(--studio-shadow-soft)]">
              {importFiles.map((file) => {
                const checked = selectedPaths.includes(file.path);
                return (
                  <div
                    key={file.path}
                    onClick={() => toggleScanned(file.path)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === 'Enter' && toggleScanned(file.path)}
                    className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs transition-colors ${
                      checked
                        ? 'bg-[var(--studio-red-soft)]'
                        : 'hover:bg-[var(--studio-surface-2)]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border ${
                          checked
                            ? 'border-[var(--studio-red)] bg-[var(--studio-red)] text-[#f6f5f3]'
                            : 'border-[var(--studio-line-strong)] bg-[var(--studio-surface)] text-transparent'
                        }`}
                      >
                        <Check className="h-3 w-3" />
                      </span>
                      <FileAudio className="h-4 w-4 shrink-0 text-[var(--studio-stone)]" />
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[var(--studio-ink)]">{file.name}</div>
                        <div className="flex flex-wrap gap-2 font-mono text-[11px] text-[var(--studio-stone)] tabular-nums">
                          <span>{formatBytes(file.sizeBytes)}</span>
                          {file.durationSec ? <span>{formatDurationSec(file.durationSec)}</span> : null}
                          {file.audioTracks ? <span>дорожек: {file.audioTracks}</span> : null}
                        </div>
                      </div>
                    </div>
                    {file.alreadyTranscribed && <StudioBadge tone="emerald">Уже расшифрован</StudioBadge>}
                  </div>
                );
              })}
              {importFiles.length === 0 && (
                <div className="py-6 text-center text-xs text-[var(--studio-stone)]">
                  В import/ пока нет медиафайлов
                </div>
              )}
            </div>
          </div>

          <div className="space-y-3 lg:col-span-5">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              className={`rounded-[10px] border border-dashed p-3 transition-colors ${
                dragActive
                  ? 'border-[var(--studio-red)] bg-[var(--studio-red-soft)]'
                  : 'border-[var(--studio-line-strong)] bg-[var(--studio-surface-2)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--studio-ink)]">
                  <Upload className="h-3.5 w-3.5 text-[var(--studio-red-text)]" /> Drag & Drop или обзор ФС
                </span>
                <button
                  type="button"
                  onClick={() => setBrowserOpen(true)}
                  className="studio-btn-secondary px-2.5 py-1 text-xs"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-[var(--studio-stone)]" /> Обзор...
                </button>
              </div>
              <div className="mt-2 flex gap-1.5">
                <input
                  type="text"
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  placeholder="Вставьте путь к файлу или папке..."
                  className="studio-input min-w-0 flex-1 px-2.5 py-1.5 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    addPaths(manualInput.split(/\r?\n/));
                    setManualInput('');
                  }}
                  aria-label="Добавить путь"
                  className="studio-btn-secondary px-2.5 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              {selectedPaths.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {selectedPaths.map((p) => (
                    <span
                      key={p}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--studio-ink)]"
                    >
                      <span className="truncate">{p}</span>
                      <button
                        type="button"
                        onClick={() => setSelectedPaths((prev) => prev.filter((item) => item !== p))}
                        className="text-[var(--studio-stone)] hover:text-[var(--studio-err)]"
                        aria-label={`Удалить ${p}`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] p-3 text-xs">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-stone)]">
                  Параметры запуска скрипта
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['recurse', '-Recurse'],
                    ['force', '-Force'],
                    ['keepWav', '-KeepWav'],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-center gap-1.5 rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-input)] px-2 py-1.5 text-[var(--studio-ink)] shadow-[var(--studio-shadow-soft)] hover:border-[var(--studio-line-strong)]"
                  >
                    <input
                      type="checkbox"
                      checked={activeConfig[key]}
                      onChange={(e) => onConfigChange({ ...activeConfig, [key]: e.target.checked })}
                      className="accent-[var(--studio-red)]"
                    />
                    <span className="font-mono text-[11px]">{label}</span>
                  </label>
                ))}
              </div>
              <label className="mt-2.5 block">
                <span className="font-mono text-[11px] text-[var(--studio-stone)]">-OutputDir (папка результатов)</span>
                <input
                  type="text"
                  value={activeConfig.outputDir}
                  onChange={(e) => onConfigChange({ ...activeConfig, outputDir: e.target.value })}
                  className="studio-input mt-1 w-full px-2.5 py-1.5 font-mono text-xs"
                />
              </label>
            </div>
          </div>
        </div>
      </StudioPanel>

      <QueueMonitorPanel
        jobs={jobs}
        selectedJobId={selectedJobId}
        onSelectJob={(id) => {
          setSelectedJobId(id);
          const found = jobs.find((j) => j.id === id);
          if (found?.inputPaths[0]) setInspectMediaPath(found.inputPaths[0]);
        }}
        onCancelJob={(id) => void handleCancel(id)}
        cancellingId={cancellingId}
      />

      <ArtifactInspector
        selectedMediaPath={inspectMediaPath}
        artifacts={selectedJob?.artifacts ?? []}
        exportFiles={exportFiles}
        onOpenDialogueForFile={onOpenDialogueForFile}
      />

      <FileBrowserModal
        open={browserOpen}
        onClose={() => setBrowserOpen(false)}
        onConfirm={(paths) => addPaths(paths)}
      />
    </div>
  );
}
