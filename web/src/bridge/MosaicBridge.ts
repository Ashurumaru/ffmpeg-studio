import type {
  ArtifactReadResponse,
  DialogueInspectRequest,
  DialogueInspectResponse,
  EnvCheckResponse,
  EnvSetupRequest,
  FfmpegJobRequest,
  FfprobeResponse,
  FsBrowseResponse,
  GlossaryResponse,
  HealthResponse,
  PresetItem,
  StudioJob,
  StudioWsEvent,
  TranscribeConfig,
  TranscribeJobRequest,
  WhisperUtilJobRequest,
} from '../types/studio';
import { BridgeApiError, type ScanFilesResult, type StudioBridge, type StudioEventListener } from './StudioBridge';

interface TauriInternalsLike {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

interface MosaicRpcEnvelope {
  channel: 'mosaic-ffmpeg-studio';
  id: string;
  method: string;
  params?: unknown;
}

interface MosaicRpcReply {
  channel: 'mosaic-ffmpeg-studio';
  id?: string;
  ok?: boolean;
  result?: unknown;
  error?: string;
  event?: StudioWsEvent;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternalsLike;
    __MOSAIC_PLUGIN__?: {
      id: string;
      transport?: 'iframe' | 'tauri';
    };
  }
}

export class MosaicBridge implements StudioBridge {
  readonly mode = 'mosaic' as const;
  readonly label = 'Mosaic RPC';
  private listeners = new Set<StudioEventListener>();
  private pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: number }>();
  private messageHandler: ((ev: MessageEvent) => void) | null = null;
  private disposed = false;

  static isAvailable(): boolean {
    if (typeof window === 'undefined') return false;
    if (window.__TAURI_INTERNALS__ && window.__MOSAIC_PLUGIN__) return true;
    const params = new URLSearchParams(window.location.search);
    return window.parent !== window && (params.has('mosaic') || Boolean(window.__MOSAIC_PLUGIN__));
  }

  constructor(private readonly targetOrigin = '*') {
    if (typeof window !== 'undefined') {
      this.messageHandler = (ev: MessageEvent) => {
        const data = ev.data as MosaicRpcReply | null;
        if (!data || data.channel !== 'mosaic-ffmpeg-studio') return;
        if (data.event) {
          for (const l of this.listeners) l(data.event);
          return;
        }
        if (data.id && this.pending.has(data.id)) {
          const entry = this.pending.get(data.id)!;
          clearTimeout(entry.timer);
          this.pending.delete(data.id);
          if (data.ok === false) {
            entry.reject(new BridgeApiError(data.error || 'Mosaic RPC error', 500));
          } else {
            entry.resolve(data.result);
          }
        }
      };
      window.addEventListener('message', this.messageHandler);
    }
  }

  private async rpc<T>(method: string, params?: unknown): Promise<T> {
    if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
      return window.__TAURI_INTERNALS__.invoke<T>(`plugin:ffmpeg_studio:${method}`, {
        payload: params,
      });
    }

    if (typeof window === 'undefined' || window.parent === window) {
      throw new BridgeApiError('Mosaic host (iframe parent или Tauri IPC) не обнаружен', 503);
    }

    const id = `rpc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const envelope: MosaicRpcEnvelope = {
      channel: 'mosaic-ffmpeg-studio',
      id,
      method,
      params,
    };

    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new BridgeApiError(`Таймаут Mosaic RPC: ${method}`, 504));
      }, 15000);

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });
      window.parent.postMessage(envelope, this.targetOrigin);
    });
  }

  health(): Promise<HealthResponse> {
    return this.rpc('health');
  }
  checkEnv(): Promise<EnvCheckResponse> {
    return this.rpc('env.check');
  }
  startEnvSetup(req: EnvSetupRequest): Promise<StudioJob> {
    return this.rpc('env.setup', req);
  }
  scanFiles(): Promise<ScanFilesResult> {
    return this.rpc('files.scan');
  }
  browseFs(dir?: string): Promise<FsBrowseResponse> {
    return this.rpc('fs.browse', { dir });
  }
  ffprobe(filePath: string): Promise<FfprobeResponse> {
    return this.rpc('ffprobe', { path: filePath });
  }
  getMediaStreamUrl(filePath: string): string {
    return `/api/media/stream?path=${encodeURIComponent(filePath)}`;
  }
  openFfplay(filePath: string, audioTrack?: number): Promise<{ ok: boolean; pid?: number | null }> {
    return this.rpc('media.ffplay', { path: filePath, audioTrack });
  }
  readArtifact(filePath: string): Promise<ArtifactReadResponse> {
    return this.rpc('artifacts.read', { path: filePath });
  }
  saveArtifact(filePath: string, content: string): Promise<{ ok: boolean; path: string }> {
    return this.rpc('artifacts.save', { path: filePath, content });
  }
  getGlossary(): Promise<GlossaryResponse> {
    return this.rpc('glossary.get');
  }
  saveGlossary(content: string): Promise<GlossaryResponse> {
    return this.rpc('glossary.save', { content });
  }
  inspectDialogue(req: DialogueInspectRequest): Promise<DialogueInspectResponse> {
    return this.rpc('dialogue.inspect', req);
  }
  listPresets(): Promise<PresetItem[]> {
    return this.rpc('presets.list');
  }
  savePreset(preset: { id?: string; name: string; description?: string; config: TranscribeConfig }): Promise<PresetItem> {
    return this.rpc('presets.save', preset);
  }
  deletePreset(id: string): Promise<void> {
    return this.rpc('presets.delete', { id });
  }
  listJobs(): Promise<{ jobs: StudioJob[]; activeWhisperJobId: string | null }> {
    return this.rpc('jobs.list');
  }
  startTranscribe(req: TranscribeJobRequest): Promise<StudioJob> {
    return this.rpc('jobs.transcribe', req);
  }
  startFfmpeg(req: FfmpegJobRequest): Promise<StudioJob> {
    return this.rpc('jobs.ffmpeg', req);
  }
  startWhisperUtil(req: WhisperUtilJobRequest): Promise<StudioJob> {
    return this.rpc('jobs.whisperUtil', req);
  }
  cancelJob(jobId: string): Promise<StudioJob> {
    return this.rpc('jobs.cancel', { jobId });
  }

  subscribe(listener: StudioEventListener): () => void {
    this.listeners.add(listener);
    if (!this.disposed) {
      listener({ type: 'connection', status: 'connected' });
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.disposed = true;
    if (this.messageHandler && typeof window !== 'undefined') {
      window.removeEventListener('message', this.messageHandler);
    }
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
    }
    this.pending.clear();
  }
}
