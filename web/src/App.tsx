import { useCallback, useEffect, useState } from 'react';
import { BridgeProvider } from './bridge/BridgeContext';
import type { StudioBridge } from './bridge/StudioBridge';
import { StudioShell, type StudioScreenId } from './components/layout/StudioShell';
import { DialogueStudioScreen } from './components/screens/DialogueStudioScreen';
import { QueueStudioScreen } from './components/screens/QueueStudioScreen';
import { ToolboxEnvScreen } from './components/screens/ToolboxEnvScreen';
import { WhisperConfigScreen } from './components/screens/WhisperConfigScreen';
import { DEFAULT_TRANSCRIBE_CONFIG } from './schemas/studioSchemas';
import type { TranscribeConfig } from './types/studio';

const TEXT_ARTIFACT_RE = /\.(txt|srt|vtt|json|lrc|csv|log)$/i;

interface MosaicHostMessage {
  channel?: string;
  type?: string;
  theme?: unknown;
  accent?: string;
  style?: string;
  primaryColor?: string;
  paths?: unknown;
}

function isAllowedHostOrigin(origin: string): boolean {
  if (!origin || origin === 'null') return false;
  if (typeof window !== 'undefined' && origin === window.location.origin) return true;
  return /^https?:\/\/(127\.0\.0\.1|localhost|tauri\.localhost)(:\d+)?$/i.test(origin) || /^tauri:\/\/localhost$/i.test(origin);
}

function createInitialConfig(): TranscribeConfig {
  return {
    ...DEFAULT_TRANSCRIBE_CONFIG,
    formats: [...DEFAULT_TRANSCRIBE_CONFIG.formats],
    dialogue: { ...DEFAULT_TRANSCRIBE_CONFIG.dialogue },
  };
}

function StudioWorkspace() {
  const [activeScreen, setActiveScreen] = useState<StudioScreenId>('queue');
  const [activeConfig, setActiveConfig] = useState<TranscribeConfig>(createInitialConfig);
  const [dialogueFilePath, setDialogueFilePath] = useState<string | null>(null);
  const [externalPaths, setExternalPaths] = useState<{ seq: number; paths: string[] } | null>(null);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!isAllowedHostOrigin(ev.origin)) return;
      const data = ev.data as MosaicHostMessage | null;
      if (!data || data.channel !== 'mosaic-ffmpeg-studio') return;
      if (data.type === 'host:theme') {
        const root = document.documentElement;
        if (data.theme === 'paper' || data.theme === 'ink') {
          root.dataset.theme = data.theme;
          window.dispatchEvent(new CustomEvent('ffmpeg:host-theme', { detail: { theme: data.theme } }));
        }
        if (typeof data.accent === 'string' && data.accent) {
          root.dataset.mosaicAccent = data.accent;
        }
        if (typeof data.style === 'string' && data.style) {
          root.dataset.mosaicStyle = data.style;
        }
        if (typeof data.primaryColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(data.primaryColor)) {
          root.style.setProperty('--mosaic-primary', data.primaryColor);
        }
      } else if (data.type === 'host:files' && Array.isArray(data.paths)) {
        const paths = data.paths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0);
        if (paths.length > 0) {
          setExternalPaths((prev) => ({ seq: (prev?.seq ?? 0) + 1, paths }));
          setActiveScreen('queue');
        }
      }
    };
    window.addEventListener('message', onMessage);
    if (window.parent !== window) {
      window.parent.postMessage({ channel: 'mosaic-ffmpeg-studio', type: 'studio:ready' }, '*');
    }
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const handleOpenDialogueForFile = useCallback((filePath: string) => {
    const clean = filePath.trim();
    if (clean && !TEXT_ARTIFACT_RE.test(clean)) {
      setDialogueFilePath(clean);
    }
    setActiveScreen('dialogue');
  }, []);

  const handleRunWithWhisperConfig = useCallback(() => {
    setActiveScreen('queue');
  }, []);

  const handleApplyDialogueConfig = useCallback((dialogue: TranscribeConfig['dialogue']) => {
    setActiveConfig((prev) => ({
      ...prev,
      dialogue: { ...dialogue },
    }));
  }, []);

  return (
    <StudioShell
      activeScreen={activeScreen}
      onSelectScreen={setActiveScreen}
      activeConfig={activeConfig}
    >
      {activeScreen === 'queue' && (
        <QueueStudioScreen
          activeConfig={activeConfig}
          onConfigChange={setActiveConfig}
          onOpenDialogueForFile={handleOpenDialogueForFile}
          externalPaths={externalPaths}
        />
      )}
      {activeScreen === 'whisper' && (
        <WhisperConfigScreen
          config={activeConfig}
          onChange={setActiveConfig}
          onRunWithConfig={handleRunWithWhisperConfig}
        />
      )}
      {activeScreen === 'dialogue' && (
        <DialogueStudioScreen
          initialFilePath={dialogueFilePath}
          activeConfig={activeConfig}
          onApplyDialogueConfig={handleApplyDialogueConfig}
        />
      )}
      {activeScreen === 'toolbox' && <ToolboxEnvScreen initialTab="ffmpeg" />}
    </StudioShell>
  );
}

export interface AppProps {
  initialBridge?: StudioBridge;
}

export function App({ initialBridge }: AppProps) {
  return (
    <BridgeProvider initialBridge={initialBridge}>
      <StudioWorkspace />
    </BridgeProvider>
  );
}

export default App;
