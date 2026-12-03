import { useEffect, useState } from 'react';
import { ArrowUp, Check, FileAudio, Folder, FolderOpen, RefreshCw, X } from 'lucide-react';
import { useStudioBridge } from '../../bridge/BridgeContext';
import type { FsBrowseResponse } from '../../types/studio';
import { formatBytes, formatError } from '../../utils/format';

interface FileBrowserModalProps {
  open: boolean;
  title?: string;
  multiSelect?: boolean;
  initialDir?: string;
  onClose: () => void;
  onConfirm: (selectedPaths: string[]) => void;
}

export function FileBrowserModal({
  open,
  title = 'Выбор файлов или папки',
  multiSelect = true,
  initialDir,
  onClose,
  onConfirm,
}: FileBrowserModalProps) {
  const { bridge } = useStudioBridge();
  const [data, setData] = useState<FsBrowseResponse | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDir = async (dir?: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await bridge.browseFs(dir);
      setData(res);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      setSelected(new Set());
      void loadDir(initialDir);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialDir]);

  if (!open) return null;

  const togglePath = (filePath: string) => {
    setSelected((prev) => {
      const next = new Set(multiSelect ? prev : []);
      if (prev.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-[14px] border border-[var(--studio-line-strong)] bg-[var(--studio-surface)] shadow-[var(--studio-shadow-modal)]">
        <div className="flex items-center justify-between border-b border-[var(--studio-line)] bg-[var(--studio-surface-2)] px-4 py-3">
          <div className="flex items-center gap-2">
            <FolderOpen className="h-4 w-4 text-[var(--studio-red-text)]" />
            <h3 className="text-sm font-semibold text-[var(--studio-ink)]">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[10px] p-1 text-[var(--studio-stone)] hover:bg-[var(--studio-surface)] hover:text-[var(--studio-ink)]"
            aria-label="Закрыть"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--studio-line)] bg-[var(--studio-surface-2)] px-4 py-2">
          <button
            type="button"
            disabled={!data?.parentPath || loading}
            onClick={() => data?.parentPath && void loadDir(data.parentPath)}
            className="studio-btn-secondary px-2.5 py-1 text-xs"
          >
            <ArrowUp className="h-3.5 w-3.5" /> Вверх
          </button>
          <div className="studio-input min-w-0 flex-1 truncate px-2.5 py-1 font-mono text-xs">
            {data?.currentPath ?? '...'}
          </div>
          <button
            type="button"
            onClick={() => void loadDir(data?.currentPath)}
            className="studio-btn-secondary p-1.5"
            aria-label="Обновить каталог"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {data?.roots && data.roots.length > 0 && (
          <div className="flex flex-wrap gap-1.5 border-b border-[var(--studio-line-subtle)] px-4 py-2">
            {data.roots.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => void loadDir(r)}
                className="rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] px-2 py-0.5 font-mono text-[11px] text-[var(--studio-ink)] hover:border-[var(--studio-line-strong)]"
              >
                {r}
              </button>
            ))}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-2">
          {error && (
            <div className="m-2 rounded-[10px] border border-[var(--studio-err-line)] bg-[var(--studio-err-bg)] p-3 text-xs text-[var(--studio-err)]">
              {error}
            </div>
          )}
          <div className="divide-y divide-[var(--studio-line-subtle)]">
            {data?.entries.map((entry) => {
              const isSelected = selected.has(entry.path);
              return (
                <div
                  key={entry.path}
                  className={`flex items-center justify-between px-2.5 py-1.5 text-xs transition-colors ${
                    isSelected
                      ? 'bg-[var(--studio-red-soft)] text-[var(--studio-ink)]'
                      : 'text-[var(--studio-ink)] hover:bg-[var(--studio-surface-2)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (entry.isDirectory) void loadDir(entry.path);
                      else togglePath(entry.path);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    {entry.isDirectory ? (
                      <Folder className="h-4 w-4 shrink-0 text-[var(--studio-red-text)]" />
                    ) : (
                      <FileAudio
                        className={`h-4 w-4 shrink-0 ${
                          entry.isMedia ? 'text-[var(--studio-ink)]' : 'text-[var(--studio-muted)]'
                        }`}
                      />
                    )}
                    <span className="truncate font-medium">{entry.name}</span>
                  </button>
                  <div className="ml-3 flex items-center gap-3">
                    {entry.sizeBytes !== undefined && !entry.isDirectory && (
                      <span className="font-mono text-[11px] text-[var(--studio-stone)] tabular-nums">
                        {formatBytes(entry.sizeBytes)}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => togglePath(entry.path)}
                      className={`flex h-4 w-4 items-center justify-center rounded-[5px] border ${
                        isSelected
                          ? 'border-[var(--studio-red)] bg-[var(--studio-red)] text-[#f6f5f3]'
                          : 'border-[var(--studio-line-strong)] bg-[var(--studio-surface-input)] text-transparent hover:border-[var(--studio-ink)]'
                      }`}
                      aria-label={`Выбрать ${entry.name}`}
                    >
                      <Check className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
            {!loading && data?.entries.length === 0 && (
              <div className="py-10 text-center text-xs text-[var(--studio-stone)]">Каталог пуст</div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-[var(--studio-line)] bg-[var(--studio-surface-2)] px-4 py-3">
          <button
            type="button"
            onClick={() => data?.currentPath && onConfirm([data.currentPath])}
            className="studio-btn-secondary px-3 py-1.5 text-xs"
          >
            Выбрать текущую папку
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs text-[var(--studio-stone)] hover:text-[var(--studio-ink)]"
            >
              Отмена
            </button>
            <button
              type="button"
              disabled={selected.size === 0}
              onClick={() => {
                onConfirm(Array.from(selected));
                onClose();
              }}
              className="studio-btn-primary px-3.5 py-1.5 text-xs"
            >
              Добавить ({selected.size})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
