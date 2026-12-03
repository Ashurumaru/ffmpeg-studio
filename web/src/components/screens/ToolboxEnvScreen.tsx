import { useEffect, useState } from 'react';
import { Cpu, Wrench } from 'lucide-react';
import { EnvModelsTab } from './toolbox/EnvModelsTab';
import { FfmpegRecipesTab } from './toolbox/FfmpegRecipesTab';

export interface ToolboxEnvScreenProps {
  initialTab?: 'ffmpeg' | 'env';
}

export function ToolboxEnvScreen({ initialTab = 'ffmpeg' }: ToolboxEnvScreenProps) {
  const [tab, setTab] = useState<'ffmpeg' | 'env'>(initialTab);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="Разделы тулбокса и окружения"
        className="inline-flex rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] p-0.5 shadow-[var(--studio-shadow-soft)]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'ffmpeg'}
          onClick={() => setTab('ffmpeg')}
          className={`inline-flex items-center gap-2 rounded-[8px] px-3.5 py-1.5 text-xs font-semibold transition-colors ${
            tab === 'ffmpeg'
              ? 'bg-[var(--studio-btn-ink-bg)] text-[var(--studio-btn-ink-fg)]'
              : 'text-[var(--studio-stone)] hover:text-[var(--studio-ink)]'
          }`}
        >
          <Wrench className="h-3.5 w-3.5" /> Тулбокс FFmpeg-рецептов
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'env'}
          onClick={() => setTab('env')}
          className={`inline-flex items-center gap-2 rounded-[8px] px-3.5 py-1.5 text-xs font-semibold transition-colors ${
            tab === 'env'
              ? 'bg-[var(--studio-btn-ink-bg)] text-[var(--studio-btn-ink-fg)]'
              : 'text-[var(--studio-stone)] hover:text-[var(--studio-ink)]'
          }`}
        >
          <Cpu className="h-3.5 w-3.5" /> Окружение и модели
        </button>
      </div>

      {tab === 'ffmpeg' ? <FfmpegRecipesTab /> : <EnvModelsTab />}
    </div>
  );
}
