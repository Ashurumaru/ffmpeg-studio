import { useEffect, useState } from 'react';
import { FileText, Filter, RefreshCw, Save, ShieldAlert } from 'lucide-react';
import { useStudioBridge } from '../../../bridge/BridgeContext';
import type { DialogueInspectResponse, LeakPair } from '../../../types/studio';
import { formatError } from '../../../utils/format';
import { StudioBadge, StudioPanel } from '../../ui/StudioPrimitives';

export interface LeakInspectorPanelProps {
  leakThreshold: number;
  initialLogPath?: string;
  initialTxtPath?: string;
}

export function LeakInspectorPanel({
  leakThreshold,
  initialLogPath = 'export/2026-09-27_22-00-17.dialogue.log',
  initialTxtPath = 'export/2026-09-27_22-00-17.dialogue.txt',
}: LeakInspectorPanelProps) {
  const { bridge } = useStudioBridge();
  const [logPath, setLogPath] = useState(initialLogPath);
  const [txtPath, setTxtPath] = useState(initialTxtPath);
  const [srtPath, setSrtPath] = useState('');
  const [inspectResult, setInspectResult] = useState<DialogueInspectResponse | null>(null);
  const [pairs, setPairs] = useState<LeakPair[]>([]);
  const [activeArtifactTab, setActiveArtifactTab] = useState<'txt' | 'srt'>('txt');
  const [txtContent, setTxtContent] = useState('');
  const [srtContent, setSrtContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const runInspect = async () => {
    setLoading(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await bridge.inspectDialogue({
        logPath: logPath.trim() || undefined,
        dialogueTxtPath: txtPath.trim() || undefined,
        leakThreshold,
      });
      setInspectResult(res);
      setPairs(res.pairs);
      if (res.logPath) setLogPath(res.logPath);
      if (res.dialogueTxtPath) setTxtPath(res.dialogueTxtPath);
      if (res.dialogueSrtPath) setSrtPath(res.dialogueSrtPath);

      if (res.dialogueTxtContent !== undefined) {
        setTxtContent(res.dialogueTxtContent);
      } else if (res.dialogueTxtPath) {
        const txt = await bridge.readArtifact(res.dialogueTxtPath).catch(() => null);
        if (txt) setTxtContent(txt.content);
      }

      if (res.dialogueSrtContent !== undefined) {
        setSrtContent(res.dialogueSrtContent);
      } else if (res.dialogueSrtPath) {
        const srt = await bridge.readArtifact(res.dialogueSrtPath).catch(() => null);
        if (srt) setSrtContent(srt.content);
      }
    } catch (err) {
      setErrorMsg(formatError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runInspect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleDecision = (id: string, next: LeakPair['decision']) => {
    setPairs((prev) => prev.map((p) => (p.id === id ? { ...p, decision: next } : p)));
  };

  const handleSaveArtifact = async () => {
    const targetPath = activeArtifactTab === 'txt' ? txtPath : srtPath || txtPath.replace(/\.txt$/i, '.srt');
    const content = activeArtifactTab === 'txt' ? txtContent : srtContent;
    if (!targetPath) return;
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await bridge.saveArtifact(targetPath, content);
      setStatusMsg(`Сохранено: ${res.path}`);
    } catch (err) {
      setErrorMsg(formatError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <StudioPanel
      title={
        <span className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-[var(--studio-red-text)]" />
          Инспектор протечек (Remove-Leaks) и редактор субтитров
        </span>
      }
      subtitle="Разбор .dialogue.log (выброшенные vs оставленные реплики) и правка .dialogue.txt / .dialogue.srt"
      actions={
        inspectResult && (
          <div className="flex items-center gap-2">
            <StudioBadge tone="amber">Порог: {inspectResult.threshold.toFixed(2)}</StudioBadge>
            <StudioBadge tone="neutral">Выброшено: {inspectResult.totalDropped}</StudioBadge>
          </div>
        )
      }
    >
      <div className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <input
            type="text"
            aria-label="Путь к dialogue.log"
            value={logPath}
            onChange={(e) => setLogPath(e.target.value)}
            placeholder="export/name.dialogue.log"
            className="studio-input px-3 py-1.5 font-mono text-xs"
          />
          <input
            type="text"
            aria-label="Путь к dialogue.txt"
            value={txtPath}
            onChange={(e) => setTxtPath(e.target.value)}
            placeholder="export/name.dialogue.txt"
            className="studio-input px-3 py-1.5 font-mono text-xs"
          />
          <button
            type="button"
            disabled={loading}
            onClick={() => void runInspect()}
            className="studio-btn-primary px-3.5 py-1.5 text-xs"
          >
            <Filter className="h-3.5 w-3.5" />
            {loading ? 'Анализ...' : 'Проверить протечки'}
          </button>
        </div>

        {errorMsg && (
          <div role="alert" className="rounded-[10px] border border-[var(--studio-err-line)] bg-[var(--studio-err-bg)] p-2.5 text-xs text-[var(--studio-err)]">
            {errorMsg}
          </div>
        )}

        <div className="space-y-2">
          {pairs.length === 0 ? (
            <div className="rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] p-4 text-center text-xs text-[var(--studio-stone)]">
              Пар протечек не найдено
            </div>
          ) : (
            pairs.map((pair) => (
              <div
                key={pair.id}
                className="rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] p-3 text-xs"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[var(--studio-ink)]">[{pair.timestamp}]</span>
                    <StudioBadge tone="amber">сходство {pair.similarity.toFixed(2)}</StudioBadge>
                    <StudioBadge tone={pair.decision === 'restored' ? 'emerald' : 'neutral'}>
                      {pair.decision === 'restored' ? 'восстановлено' : 'выброшено'}
                    </StudioBadge>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      toggleDecision(pair.id, pair.decision === 'restored' ? 'dropped' : 'restored')
                    }
                    className="studio-btn-secondary px-2 py-0.5 text-[11px]"
                  >
                    {pair.decision === 'restored' ? 'Вернуть в выброшенные' : 'Пометить к возврату'}
                  </button>
                </div>

                <div className="grid gap-2 md:grid-cols-2">
                  <div className="rounded-[10px] border border-[var(--studio-err-line)] bg-[var(--studio-surface)] p-2.5 shadow-[var(--studio-shadow-soft)]">
                    <div className="mb-1 flex items-center justify-between font-mono text-[11px] text-[var(--studio-err)]">
                      <span>Выброшено: {pair.dropped.name} ({pair.dropped.role})</span>
                      <span className="tabular-nums">
                        p={pair.dropped.probability.toFixed(2)} · {pair.dropped.start}
                      </span>
                    </div>
                    <p className="text-[var(--studio-stone)] line-through decoration-[var(--studio-err)]/60">{pair.dropped.text}</p>
                  </div>

                  <div className="rounded-[10px] border border-[var(--studio-ok-line)] bg-[var(--studio-surface)] p-2.5 shadow-[var(--studio-shadow-soft)]">
                    <div className="mb-1 flex items-center justify-between font-mono text-[11px] text-[var(--studio-ok)]">
                      <span>Оставлено: {pair.kept.name} ({pair.kept.role})</span>
                      <span className="tabular-nums">
                        p={pair.kept.probability.toFixed(2)} · {pair.kept.start}
                      </span>
                    </div>
                    <p className="text-[var(--studio-ink)]">{pair.kept.text}</p>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="border-t border-[var(--studio-line)] pt-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <FileText className="h-3.5 w-3.5 text-[var(--studio-red-text)]" />
              <button
                type="button"
                onClick={() => setActiveArtifactTab('txt')}
                className={`rounded-[10px] border px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                  activeArtifactTab === 'txt'
                    ? 'border-[var(--studio-btn-ink-bg)] bg-[var(--studio-btn-ink-bg)] text-[var(--studio-btn-ink-fg)]'
                    : 'border-[var(--studio-line)] bg-[var(--studio-surface)] text-[var(--studio-stone)] hover:text-[var(--studio-ink)]'
                }`}
              >
                .dialogue.txt
              </button>
              <button
                type="button"
                onClick={() => setActiveArtifactTab('srt')}
                className={`rounded-[10px] border px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                  activeArtifactTab === 'srt'
                    ? 'border-[var(--studio-btn-ink-bg)] bg-[var(--studio-btn-ink-bg)] text-[var(--studio-btn-ink-fg)]'
                    : 'border-[var(--studio-line)] bg-[var(--studio-surface)] text-[var(--studio-stone)] hover:text-[var(--studio-ink)]'
                }`}
              >
                .dialogue.srt
              </button>
            </div>
            <button
              type="button"
              onClick={() => void runInspect()}
              className="inline-flex items-center gap-1 text-xs text-[var(--studio-stone)] hover:text-[var(--studio-ink)]"
            >
              <RefreshCw className="h-3 w-3" /> Перечитать файлы
            </button>
          </div>

          <textarea
            aria-label="Редактор итоговых субтитров диалога"
            value={activeArtifactTab === 'txt' ? txtContent : srtContent}
            onChange={(e) => {
              if (activeArtifactTab === 'txt') setTxtContent(e.target.value);
              else setSrtContent(e.target.value);
              setStatusMsg(null);
            }}
            rows={8}
            spellCheck={false}
            className="studio-input w-full p-3 font-mono text-xs leading-5"
          />

          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--studio-ok)]">{statusMsg ?? ''}</span>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveArtifact()}
              className="studio-btn-primary px-3.5 py-1.5 text-xs"
            >
              <Save className="h-3.5 w-3.5" /> Сохранить {activeArtifactTab === 'txt' ? '.dialogue.txt' : '.dialogue.srt'}
            </button>
          </div>
        </div>
      </div>
    </StudioPanel>
  );
}
