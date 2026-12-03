import { useEffect, useState } from 'react';
import { ExternalLink, FileText, Film, MessageSquareText, Play, Volume2 } from 'lucide-react';
import { useStudioBridge } from '../../../bridge/BridgeContext';
import type { ArtifactReadResponse, JobArtifact, ScannedMediaFile } from '../../../types/studio';
import { formatBytes, formatError } from '../../../utils/format';
import { StudioBadge, StudioPanel } from '../../ui/StudioPrimitives';

interface ArtifactInspectorProps {
  selectedMediaPath: string | null;
  artifacts: JobArtifact[];
  exportFiles: ScannedMediaFile[];
  onOpenDialogueForFile?: (filePath: string) => void;
}

const VIDEO_EXT = /\.(mp4|mkv|webm|mov|avi)$/i;
const AUDIO_EXT = /\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i;
const TEXT_EXT = /\.(txt|srt|vtt|json|lrc|csv|log)$/i;

export function ArtifactInspector({
  selectedMediaPath,
  artifacts,
  exportFiles,
  onOpenDialogueForFile,
}: ArtifactInspectorProps) {
  const { bridge } = useStudioBridge();
  const [activePath, setActivePath] = useState<string | null>(null);
  const [doc, setDoc] = useState<ArtifactReadResponse | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [ffplayStatus, setFfplayStatus] = useState<string | null>(null);

  const textCandidates = [
    ...artifacts.filter((a) => TEXT_EXT.test(a.name)).map((a) => ({ name: a.name, path: a.path })),
    ...exportFiles
      .filter((f) => TEXT_EXT.test(f.name) && !artifacts.some((a) => a.path === f.path))
      .slice(0, 12)
      .map((f) => ({ name: f.name, path: f.path })),
  ];

  useEffect(() => {
    const candidates = [
      ...artifacts.filter((a) => TEXT_EXT.test(a.name)).map((a) => ({ name: a.name, path: a.path })),
      ...exportFiles
        .filter((f) => TEXT_EXT.test(f.name) && !artifacts.some((a) => a.path === f.path))
        .slice(0, 12)
        .map((f) => ({ name: f.name, path: f.path })),
    ];

    setActivePath((current) =>
      candidates.some((candidate) => candidate.path === current)
        ? current
        : (candidates[0]?.path ?? null),
    );
  }, [artifacts, exportFiles]);

  useEffect(() => {
    if (!activePath) {
      setDoc(null);
      return;
    }
    let cancelled = false;
    setLoadingDoc(true);
    setDocError(null);
    bridge
      .readArtifact(activePath)
      .then((res) => {
        if (!cancelled) setDoc(res);
      })
      .catch((err) => {
        if (!cancelled) setDocError(formatError(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingDoc(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activePath, bridge]);

  const streamUrl = selectedMediaPath ? bridge.getMediaStreamUrl(selectedMediaPath) : '';
  const isVideo = selectedMediaPath ? VIDEO_EXT.test(selectedMediaPath) : false;
  const isAudio = selectedMediaPath ? AUDIO_EXT.test(selectedMediaPath) : false;
  const hasDialogueArtifact =
    activePath?.toLowerCase().includes('.dialogue.') ||
    artifacts.some((a) => a.kind.startsWith('dialogue-'));

  const handleFfplay = async () => {
    if (!selectedMediaPath) return;
    setFfplayStatus(null);
    try {
      const res = await bridge.openFfplay(selectedMediaPath);
      setFfplayStatus(res.ok ? `ffplay запущен${res.pid ? ` (PID ${res.pid})` : ''}` : 'ffplay не запустился');
    } catch (err) {
      setFfplayStatus(formatError(err));
    }
  };

  return (
    <StudioPanel
      title="Инспектор медиа и артефактов"
      subtitle="Предпросмотр расшифровок .txt/.srt/.dialogue.txt и воспроизведение через локальный поток"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {selectedMediaPath && (
            <button
              type="button"
              onClick={() => void handleFfplay()}
              className="studio-btn-secondary px-2.5 py-1 text-xs"
            >
              <Play className="h-3.5 w-3.5" /> Открыть в ffplay
            </button>
          )}
          {onOpenDialogueForFile && (selectedMediaPath || hasDialogueArtifact) && (
            <button
              type="button"
              onClick={() => onOpenDialogueForFile(selectedMediaPath || activePath || '')}
              className="studio-btn-secondary px-2.5 py-1 text-xs"
            >
              <MessageSquareText className="h-3.5 w-3.5 text-[var(--studio-red-text)]" /> Студия диалогов
              <ExternalLink className="h-3 w-3 text-[var(--studio-stone)]" />
            </button>
          )}
        </div>
      }
    >
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-[var(--studio-stone)]">
            <span className="flex items-center gap-1.5 font-medium text-[var(--studio-ink)]">
              {isVideo ? (
                <Film className="h-3.5 w-3.5 text-[var(--studio-red-text)]" />
              ) : (
                <Volume2 className="h-3.5 w-3.5 text-[var(--studio-ink)]" />
              )}
              Локальный плеер
            </span>
            {selectedMediaPath && (
              <span className="max-w-[260px] truncate font-mono text-[11px] text-[var(--studio-stone)]" title={selectedMediaPath}>
                {selectedMediaPath}
              </span>
            )}
          </div>
          {ffplayStatus && (
            <div className="rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] px-3 py-1.5 font-mono text-xs text-[var(--studio-ink)]">
              {ffplayStatus}
            </div>
          )}
          {!selectedMediaPath ? (
            <div className="flex h-36 items-center justify-center rounded-[10px] border border-dashed border-[var(--studio-line)] bg-[var(--studio-surface-2)] text-xs text-[var(--studio-stone)]">
              Выберите медиафайл в списке или задаче для воспроизведения
            </div>
          ) : !streamUrl ? (
            <div className="flex h-36 flex-col items-center justify-center gap-1.5 rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] p-3 text-center text-xs text-[var(--studio-stone)]">
              <span>Поток недоступен в автономном демо-режиме</span>
              <span className="font-mono text-[11px] text-[var(--studio-muted)]">Подключите локальный сервер 127.0.0.1:4785</span>
            </div>
          ) : isVideo ? (
            <video key={streamUrl} controls preload="metadata" src={streamUrl} className="max-h-56 w-full rounded-[10px] border border-[var(--studio-line)] bg-black" />
          ) : (
            <div className="rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] p-3">
              <audio key={streamUrl} controls preload="metadata" src={streamUrl} className="w-full" />
              {!isAudio && (
                <p className="mt-2 text-[11px] text-[var(--studio-stone)]">Поток открыт в режиме аудио-превью</p>
              )}
            </div>
          )}
        </div>

        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--studio-ink)]">
              <FileText className="h-3.5 w-3.5 text-[var(--studio-red-text)]" /> Артефакты ({textCandidates.length})
            </span>
            {doc?.sizeBytes !== undefined && (
              <StudioBadge tone="neutral">{formatBytes(doc.sizeBytes)}</StudioBadge>
            )}
          </div>
          <div className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto">
            {textCandidates.map((item) => (
              <button
                key={item.path}
                type="button"
                onClick={() => setActivePath(item.path)}
                className={`rounded-[10px] border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                  activePath === item.path
                    ? 'border-[var(--studio-btn-ink-bg)] bg-[var(--studio-btn-ink-bg)] text-[var(--studio-btn-ink-fg)]'
                    : 'border-[var(--studio-line)] bg-[var(--studio-surface)] text-[var(--studio-stone)] hover:border-[var(--studio-line-strong)] hover:text-[var(--studio-ink)]'
                }`}
              >
                {item.name}
              </button>
            ))}
            {textCandidates.length === 0 && (
              <span className="text-xs text-[var(--studio-stone)]">Нет текстовых артефактов для предпросмотра</span>
            )}
          </div>
          <div className="h-44 overflow-auto rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-console-bg)] p-3 font-mono text-xs leading-relaxed text-[var(--studio-ink)]">
            {loadingDoc && <span className="text-[var(--studio-stone)]">Загрузка артефакта...</span>}
            {docError && <span className="text-[var(--studio-err)]">{docError}</span>}
            {!loadingDoc && !docError && doc && <pre className="whitespace-pre-wrap break-words">{doc.content}</pre>}
            {!loadingDoc && !docError && !doc && (
              <span className="text-[var(--studio-stone)]">Выберите .txt, .srt или .dialogue.txt выше</span>
            )}
          </div>
        </div>
      </div>
    </StudioPanel>
  );
}
