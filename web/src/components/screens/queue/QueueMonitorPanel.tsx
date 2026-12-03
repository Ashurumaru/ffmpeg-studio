import { useEffect, useRef } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Clock, Cpu, Gauge, Languages, Square, Terminal } from 'lucide-react';
import type { JobPhase, JobStatus, StudioJob } from '../../../types/studio';
import { StudioBadge, StudioPanel, type Tone } from '../../ui/StudioPrimitives';

interface QueueMonitorPanelProps {
  jobs: StudioJob[];
  selectedJobId: string | null;
  onSelectJob: (jobId: string) => void;
  onCancelJob: (jobId: string) => void;
  cancellingId: string | null;
}

const STATUS_META: Record<JobStatus, { label: string; tone: Tone }> = {
  queued: { label: 'В очереди', tone: 'neutral' },
  running: { label: 'Выполняется', tone: 'amber' },
  completed: { label: 'Готово', tone: 'emerald' },
  failed: { label: 'Ошибка', tone: 'rose' },
  cancelled: { label: 'Отменено', tone: 'neutral' },
};

const PHASE_LABEL: Record<JobPhase, string> = {
  queued: 'Ожидание слота',
  probe: 'Анализ дорожек (ffprobe)',
  extract: 'Извлечение WAV 16 кГц',
  whisper: 'Распознавание Whisper',
  dedup: 'Дедупликация протечек',
  ffmpeg: 'Обработка FFmpeg',
  setup: 'Подготовка окружения',
  done: 'Завершено',
};

export function QueueMonitorPanel({
  jobs,
  selectedJobId,
  onSelectJob,
  onCancelJob,
  cancellingId,
}: QueueMonitorPanelProps) {
  const logEndRef = useRef<HTMLDivElement | null>(null);
  const runningWhisper = jobs.filter(
    (j) => j.status === 'running' && (j.kind === 'transcribe' || j.kind === 'dialogue'),
  );
  const queuedWhisper = jobs.filter(
    (j) => j.status === 'queued' && (j.kind === 'transcribe' || j.kind === 'dialogue'),
  );
  const selectedJob = jobs.find((j) => j.id === selectedJobId) ?? jobs[0] ?? null;

  useEffect(() => {
    logEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }, [selectedJob?.id, selectedJob?.logs.length]);

  return (
    <StudioPanel
      title="Живая очередь и консоль Whisper"
      subtitle="Параллельность ограничена 1 активным процессом Whisper (~3.9 ГБ ОЗУ на large-v3), остальные ожидают в очереди"
      actions={
        <StudioBadge tone={runningWhisper.length > 0 ? 'amber' : 'emerald'}>
          <Cpu className="h-3 w-3" />
          {runningWhisper.length > 0
            ? `1 активная Whisper-задача / в очереди: ${queuedWhisper.length}`
            : `Слот Whisper свободен / в очереди: ${queuedWhisper.length}`}
        </StudioBadge>
      }
    >
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-2 lg:col-span-5">
          {jobs.length === 0 && (
            <div className="rounded-[10px] border border-dashed border-[var(--studio-line)] bg-[var(--studio-surface-2)] px-4 py-8 text-center text-xs text-[var(--studio-stone)]">
              Очередь пуста. Выберите файлы слева и запустите распознавание.
            </div>
          )}
          <div className="max-h-72 divide-y divide-[var(--studio-line-subtle)] overflow-y-auto rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-input)] shadow-[var(--studio-shadow-soft)]">
            {jobs.map((job) => {
              const meta = STATUS_META[job.status];
              const active = selectedJob?.id === job.id;
              const canCancel = job.status === 'running' || job.status === 'queued';
              return (
                <div
                  key={job.id}
                  onClick={() => onSelectJob(job.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && onSelectJob(job.id)}
                  className={`cursor-pointer border-l-2 p-3 transition-colors ${
                    active
                      ? 'border-l-[var(--studio-red)] bg-[var(--studio-surface-2)]'
                      : 'border-l-transparent hover:bg-[var(--studio-surface-2)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[var(--studio-ink)]">{job.title}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--studio-stone)]">
                        <StudioBadge tone={meta.tone}>{meta.label}</StudioBadge>
                        <span>{PHASE_LABEL[job.phase]}</span>
                        {job.detectedLanguage && (
                          <span className="inline-flex items-center gap-1 rounded-[8px] border border-[var(--studio-line)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--studio-ink)]">
                            <Languages className="h-3 w-3" /> {job.detectedLanguage}
                          </span>
                        )}
                        {job.speedX !== undefined && (
                          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--studio-ok)] tabular-nums">
                            <Gauge className="h-3 w-3" /> {job.speedX.toFixed(2)}x
                          </span>
                        )}
                      </div>
                    </div>
                    {canCancel && (
                      <button
                        type="button"
                        disabled={cancellingId === job.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          onCancelJob(job.id);
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-[10px] border border-[var(--studio-err-line)] bg-[var(--studio-err-bg)] px-2 py-1 text-[11px] font-medium text-[var(--studio-err)] hover:opacity-85 disabled:opacity-50"
                      >
                        <Square className="h-3 w-3" /> Отмена
                      </button>
                    )}
                  </div>
                  <div className="mt-2.5">
                    <div className="mb-1 flex items-center justify-between font-mono text-[11px] text-[var(--studio-stone)] tabular-nums">
                      <span>{job.model || 'whisper'}</span>
                      <span>{Math.round(job.progress)}%</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-[var(--studio-line-subtle)]">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          job.status === 'failed'
                            ? 'bg-[var(--studio-err)]'
                            : job.status === 'completed'
                              ? 'bg-[var(--studio-ok)]'
                              : 'bg-[var(--studio-red)]'
                        }`}
                        style={{ width: `${Math.max(2, Math.min(100, job.progress))}%` }}
                      />
                    </div>
                  </div>
                  {job.error && (
                    <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[var(--studio-err)]">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{job.error}</span>
                    </div>
                  )}
                </div>
              );
            })}
            {jobs.length === 0 && null}
          </div>
        </div>

        <div className="flex flex-col overflow-hidden rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-console-bg)] shadow-[var(--studio-shadow-soft)] lg:col-span-7">
          <div className="flex items-center justify-between border-b border-[var(--studio-line)] bg-[var(--studio-surface-2)] px-3 py-2 text-xs">
            <span className="flex items-center gap-1.5 font-mono text-[var(--studio-ink)]">
              <Terminal className="h-3.5 w-3.5 text-[var(--studio-red-text)]" />
              {selectedJob ? selectedJob.title : 'Лог задачи'}
            </span>
            {selectedJob && (
              <span className="flex items-center gap-2 font-mono text-[11px] text-[var(--studio-stone)] tabular-nums">
                {selectedJob.status === 'running' ? (
                  <Activity className="h-3.5 w-3.5 animate-pulse text-[var(--studio-red-text)]" />
                ) : selectedJob.status === 'completed' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[var(--studio-ok)]" />
                ) : (
                  <Clock className="h-3.5 w-3.5 text-[var(--studio-muted)]" />
                )}
                {selectedJob.logs.length} строк
              </span>
            )}
          </div>
          <div className="h-64 overflow-y-auto p-3 font-mono text-[11px] leading-5">
            {!selectedJob && (
              <div className="text-[var(--studio-stone)]">Выберите задачу слева для просмотра логов</div>
            )}
            {selectedJob?.logs.map((entry) => (
              <div
                key={entry.id}
                className={
                  entry.level === 'error' || entry.level === 'stderr'
                    ? 'text-[var(--studio-err)]'
                    : entry.level === 'warn'
                      ? 'text-[var(--studio-warn)]'
                      : entry.level === 'info'
                        ? 'text-[var(--studio-ink)] font-medium'
                        : 'text-[var(--studio-stone)]'
                }
              >
                <span className="mr-2 text-[var(--studio-muted)]">{entry.ts.slice(11, 19)}</span>
                <span className="break-all">{entry.message}</span>
              </div>
            ))}
            <div ref={logEndRef} />
          </div>
        </div>
      </div>
    </StudioPanel>
  );
}
