import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, CheckCircle2, RotateCcw, Save } from 'lucide-react';
import { useStudioBridge } from '../../../bridge/BridgeContext';
import {
  GLOSSARY_MAX_TOKENS,
  GLOSSARY_SOFT_CHARS,
  estimateGlossaryPromptStats,
  glossarySchema,
} from '../../../schemas/studioSchemas';
import { formatError } from '../../../utils/format';
import { StudioBadge, StudioPanel } from '../../ui/StudioPrimitives';

export interface GlossaryPanelProps {
  extraPrompt?: string;
}

export function GlossaryPanel({ extraPrompt = '' }: GlossaryPanelProps) {
  const { bridge } = useStudioBridge();
  const [content, setContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [pathLabel, setPathLabel] = useState('scripts/glossary.txt');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadGlossary = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await bridge.getGlossary();
      setPathLabel(res.path || 'scripts/glossary.txt');
      setContent(res.content);
      setSavedContent(res.content);
    } catch (err) {
      setErrorMsg(formatError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadGlossary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);

  const stats = useMemo(
    () => estimateGlossaryPromptStats(content, extraPrompt),
    [content, extraPrompt],
  );
  const validation = useMemo(() => glossarySchema.safeParse(content), [content]);
  const lines = useMemo(() => content.split(/\r?\n/), [content]);
  const isDirty = content !== savedContent;

  const handleSave = async () => {
    setSaving(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await bridge.saveGlossary(content);
      setContent(res.content);
      setSavedContent(res.content);
      setStatusMsg(`Сохранено (${res.activeTermsCount} активных строк)`);
    } catch (err) {
      setErrorMsg(formatError(err));
    } finally {
      setSaving(false);
    }
  };

  const tokenTone = stats.overTokenLimit
    ? 'rose'
    : stats.nearLimit || stats.overCharLimit
      ? 'amber'
      : 'emerald';

  const progressPct = Math.min(100, Math.round((stats.estimatedTokens / GLOSSARY_MAX_TOKENS) * 100));

  return (
    <StudioPanel
      title={
        <span className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-[var(--studio-red-text)]" />
          Глоссарий диалога ({pathLabel})
        </span>
      }
      subtitle="Термины и имена для whisper-cli (--carry-initial-prompt). Строки с # игнорируются."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <StudioBadge tone={tokenTone}>
            ~{stats.estimatedTokens} / {GLOSSARY_MAX_TOKENS} токенов
          </StudioBadge>
          <StudioBadge tone={stats.overCharLimit ? 'amber' : 'neutral'}>
            {stats.chars} / ~{GLOSSARY_SOFT_CHARS} симв.
          </StudioBadge>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between font-mono text-[11px] text-[var(--studio-stone)] tabular-nums">
            <span>Активных строк: {stats.activeLines.length}</span>
            <span>Лимит Whisper: {GLOSSARY_MAX_TOKENS} токенов (~{GLOSSARY_SOFT_CHARS} симв.)</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--studio-line-subtle)]">
            <div
              className={`h-full rounded-full transition-all ${
                stats.overTokenLimit
                  ? 'bg-[var(--studio-err)]'
                  : stats.nearLimit
                    ? 'bg-[var(--studio-warn)]'
                    : 'bg-[var(--studio-ok)]'
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {!validation.success && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[10px] border border-[var(--studio-err-line)] bg-[var(--studio-err-bg)] p-2.5 text-xs text-[var(--studio-err)]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{validation.error.issues[0]?.message}</span>
          </div>
        )}

        {stats.activeLines.length > 0 && (
          <div className="rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] px-3 py-2 text-[11px] text-[var(--studio-stone)]">
            Непустой глоссарий включает контекст Whisper для сохранения имён и терминов.
          </div>
        )}

        <div className="grid gap-3 lg:grid-cols-2">
          <div>
            <label htmlFor="glossary-editor" className="mb-1 block font-mono text-[11px] font-semibold text-[var(--studio-stone)]">
              Редактор scripts/glossary.txt
            </label>
            <textarea
              id="glossary-editor"
              aria-label="Редактор глоссария"
              value={content}
              disabled={loading}
              onChange={(e) => {
                setContent(e.target.value);
                setStatusMsg(null);
              }}
              rows={11}
              spellCheck={false}
              className="studio-input w-full p-3 font-mono text-xs leading-5"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between font-mono text-[11px] font-semibold text-[var(--studio-stone)]">
              <span>Подсветка комментариев (#) и терминов</span>
              <span className="font-normal text-[var(--studio-muted)]">{lines.length} строк</span>
            </div>
            <div
              aria-label="Предпросмотр глоссария"
              className="max-h-[246px] min-h-[246px] overflow-y-auto rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-console-bg)] p-2.5 font-mono text-xs leading-5 shadow-[var(--studio-shadow-soft)]"
            >
              {lines.map((line, i) => {
                const trimmed = line.trim();
                const isComment = trimmed.startsWith('#');
                const isEmpty = trimmed.length === 0;
                return (
                  <div
                    key={i}
                    data-line-kind={isComment ? 'comment' : isEmpty ? 'empty' : 'term'}
                    className={`flex gap-2 rounded-[6px] px-1.5 ${
                      isComment
                        ? 'text-[var(--studio-muted)] italic'
                        : isEmpty
                          ? 'text-[var(--studio-muted)]'
                          : 'bg-[var(--studio-surface)] font-medium text-[var(--studio-ink)]'
                    }`}
                  >
                    <span className="w-6 shrink-0 select-none text-right text-[var(--studio-muted)] tabular-nums">
                      {i + 1}
                    </span>
                    <span className="break-all whitespace-pre-wrap">{line || ' '}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="text-xs">
            {errorMsg && <span className="text-[var(--studio-err)]">{errorMsg}</span>}
            {statusMsg && (
              <span className="inline-flex items-center gap-1 font-medium text-[var(--studio-ok)]">
                <CheckCircle2 className="h-3.5 w-3.5" /> {statusMsg}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!isDirty || saving}
              onClick={() => setContent(savedContent)}
              className="studio-btn-secondary px-3 py-1.5 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Сбросить
            </button>
            <button
              type="button"
              disabled={saving || loading}
              onClick={() => void handleSave()}
              className="studio-btn-primary px-3.5 py-1.5 text-xs"
            >
              <Save className="h-3.5 w-3.5" /> Сохранить глоссарий
            </button>
          </div>
        </div>
      </div>
    </StudioPanel>
  );
}
