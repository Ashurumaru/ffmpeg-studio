import type {
  ArtifactReadResponse,
  BridgeMode,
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
  ScannedMediaFile,
  StudioJob,
  StudioWsEvent,
  TranscribeConfig,
  TranscribeJobRequest,
  WhisperFormat,
  WhisperUtilJobRequest,
} from '../types/studio';
import { DEFAULT_TRANSCRIBE_CONFIG } from '../schemas/studioSchemas';

export class BridgeApiError extends Error {
  readonly status: number;
  readonly issues?: unknown;

  constructor(message: string, status: number, issues?: unknown) {
    super(message);
    this.name = 'BridgeApiError';
    this.status = status;
    this.issues = issues;
  }
}

export class BridgeNetworkError extends Error {
  constructor(message = 'Сервер FFmpeg Studio (127.0.0.1:4785) недоступен') {
    super(message);
    this.name = 'BridgeNetworkError';
  }
}

export interface ScanFilesResult {
  importDir: string;
  exportDir: string;
  importFiles: ScannedMediaFile[];
  exportFiles: ScannedMediaFile[];
  artifactGroups: Array<{
    baseKey: string;
    baseName: string;
    directory: string;
    isDialogue: boolean;
    hasLeakLog: boolean;
    updatedAt: string;
    artifacts: Record<string, ScannedMediaFile>;
  }>;
}

export type StudioEventListener = (event: StudioWsEvent) => void;

export interface StudioBridge {
  readonly mode: BridgeMode;
  readonly label: string;
  health(): Promise<HealthResponse>;
  checkEnv(): Promise<EnvCheckResponse>;
  startEnvSetup(req: EnvSetupRequest): Promise<StudioJob>;
  scanFiles(): Promise<ScanFilesResult>;
  browseFs(dir?: string): Promise<FsBrowseResponse>;
  ffprobe(filePath: string): Promise<FfprobeResponse>;
  getMediaStreamUrl(filePath: string): string;
  openFfplay(filePath: string, audioTrack?: number): Promise<{ ok: boolean; pid?: number | null }>;
  readArtifact(filePath: string): Promise<ArtifactReadResponse>;
  saveArtifact(filePath: string, content: string): Promise<{ ok: boolean; path: string }>;
  getGlossary(): Promise<GlossaryResponse>;
  saveGlossary(content: string): Promise<GlossaryResponse>;
  inspectDialogue(req: DialogueInspectRequest): Promise<DialogueInspectResponse>;
  listPresets(): Promise<PresetItem[]>;
  savePreset(preset: { id?: string; name: string; description?: string; config: TranscribeConfig }): Promise<PresetItem>;
  deletePreset(id: string): Promise<void>;
  listJobs(): Promise<{ jobs: StudioJob[]; activeWhisperJobId: string | null }>;
  startTranscribe(req: TranscribeJobRequest): Promise<StudioJob>;
  startFfmpeg(req: FfmpegJobRequest): Promise<StudioJob>;
  startWhisperUtil(req: WhisperUtilJobRequest): Promise<StudioJob>;
  cancelJob(jobId: string): Promise<StudioJob>;
  subscribe(listener: StudioEventListener): () => void;
  dispose?(): void;
}

export function normalizeServerJob(raw: Record<string, unknown>): StudioJob {
  const progress = (raw.progress ?? {}) as Record<string, unknown>;
  const rawLogs = Array.isArray(raw.logs) ? (raw.logs as Array<Record<string, unknown>>) : [];
  const rawOutputs = Array.isArray(raw.outputs) ? (raw.outputs as string[]) : [];
  const params = (raw.params ?? {}) as Record<string, unknown>;

  const logs = rawLogs.map((l, idx) => ({
    id: String(l.id ?? `${String(raw.id ?? 'job')}-log-${idx}`),
    ts: String(l.timestamp ?? l.ts ?? new Date().toISOString()),
    level: (l.stream === 'stderr'
      ? 'stderr'
      : l.stream === 'stdout'
        ? 'stdout'
        : l.level ?? 'info') as 'info' | 'warn' | 'error' | 'stdout' | 'stderr',
    message: String(l.text ?? l.message ?? ''),
  }));

  const artifacts = rawOutputs.map((outPath) => {
    const clean = String(outPath);
    const name = clean.split(/[\\/]/).pop() || clean;
    const lower = name.toLowerCase();
    let kind: StudioJob['artifacts'][number]['kind'] = 'other';
    if (lower.endsWith('.dialogue.txt')) kind = 'dialogue-txt';
    else if (lower.endsWith('.dialogue.srt')) kind = 'dialogue-srt';
    else if (lower.endsWith('.dialogue.log')) kind = 'dialogue-log';
    else if (lower.endsWith('.txt')) kind = 'txt';
    else if (lower.endsWith('.srt')) kind = 'srt';
    else if (lower.endsWith('.vtt')) kind = 'vtt';
    else if (lower.endsWith('.json')) kind = 'json';
    else if (lower.endsWith('.lrc')) kind = 'lrc';
    else if (lower.endsWith('.csv')) kind = 'csv';
    else if (lower.endsWith('.wav')) kind = 'wav';
    else if (/\.(mp4|mkv|mp3|m4a|ogg|webm|jpg|png)$/i.test(lower)) kind = 'media';
    return { name, path: clean, kind };
  });

  const rawKind = String(raw.kind ?? 'transcribe');
  const kind: StudioJob['kind'] =
    rawKind === 'env-setup' || rawKind === 'setup'
      ? 'setup'
      : rawKind === 'dialogue'
        ? 'dialogue'
        : rawKind === 'whisper-util'
          ? 'whisper-util'
          : rawKind === 'ffmpeg' || rawKind === 'ffmpeg-whisper'
            ? 'ffmpeg'
            : 'transcribe';

  const rawPhase = String(progress.phase ?? (raw.status === 'completed' ? 'done' : 'queued'));
  const phase: StudioJob['phase'] =
    rawPhase.includes('probe')
      ? 'probe'
      : rawPhase.includes('extract') || rawPhase.includes('audio')
        ? 'extract'
        : rawPhase.includes('dedup') || rawPhase.includes('leak')
          ? 'dedup'
          : rawPhase.includes('whisper')
            ? 'whisper'
            : rawPhase.includes('setup')
              ? 'setup'
              : rawPhase.includes('ffmpeg')
                ? 'ffmpeg'
                : raw.status === 'completed'
                  ? 'done'
                  : 'queued';

  const paths = Array.isArray(params.paths)
    ? (params.paths as string[])
    : params.inputPath
      ? [String(params.inputPath)]
      : [];

  return {
    id: String(raw.id ?? ''),
    kind,
    title: String(raw.title ?? 'Задача'),
    inputPaths: paths,
    status: (raw.status ?? 'queued') as StudioJob['status'],
    phase,
    progress: typeof progress.percent === 'number' ? progress.percent : raw.status === 'completed' ? 100 : 0,
    speedX: typeof progress.speed === 'number' ? progress.speed : undefined,
    detectedLanguage: typeof progress.detectedLanguage === 'string' ? progress.detectedLanguage : undefined,
    languageConfidence: typeof progress.detectedLanguageProb === 'number' ? progress.detectedLanguageProb : undefined,
    isDialogue: kind === 'dialogue',
    model: typeof params.model === 'string' ? params.model : undefined,
    createdAt: String(raw.createdAt ?? new Date().toISOString()),
    startedAt: typeof raw.startedAt === 'string' ? raw.startedAt : undefined,
    finishedAt: typeof raw.finishedAt === 'string' ? raw.finishedAt : undefined,
    error: typeof raw.error === 'string' ? raw.error : undefined,
    artifacts,
    logs,
  };
}

export function normalizeServerPreset(raw: Record<string, unknown>): PresetItem {
  const params = (raw.params ?? raw.config ?? {}) as Record<string, unknown>;
  const formats = Array.isArray(params.formats)
    ? (params.formats as WhisperFormat[])
    : DEFAULT_TRANSCRIBE_CONFIG.formats;
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? 'Пресет'),
    description: typeof raw.description === 'string' ? raw.description : undefined,
    builtin: Boolean(raw.builtIn ?? raw.builtin),
    updatedAt: typeof raw.createdAt === 'string' ? raw.createdAt : undefined,
    config: {
      ...DEFAULT_TRANSCRIBE_CONFIG,
      model: typeof params.model === 'string' ? params.model : DEFAULT_TRANSCRIBE_CONFIG.model,
      language: typeof params.language === 'string' ? params.language : DEFAULT_TRANSCRIBE_CONFIG.language,
      formats: formats.length > 0 ? formats : DEFAULT_TRANSCRIBE_CONFIG.formats,
      translate: Boolean(params.translate ?? false),
      prompt: typeof params.prompt === 'string' ? params.prompt : '',
      threads: typeof params.threads === 'number' ? params.threads : 0,
      noVad: Boolean(params.noVad ?? false),
      vadThreshold: typeof params.vadThreshold === 'number' ? params.vadThreshold : 0.5,
      vadMinSpeechMs: typeof params.vadMinSpeechMs === 'number' ? params.vadMinSpeechMs : 250,
      vadMinSilenceMs: typeof params.vadMinSilenceMs === 'number' ? params.vadMinSilenceMs : 100,
      vadSpeechPadMs: typeof params.vadSpeechPadMs === 'number' ? params.vadSpeechPadMs : 30,
      useContext: Boolean(params.useContext ?? false),
      carryInitialPrompt: Boolean(params.carryInitialPrompt ?? false),
      whisperArgs: typeof params.whisperArgs === 'string' ? params.whisperArgs : '',
      recurse: Boolean(params.recurse ?? false),
      force: Boolean(params.force ?? false),
      keepWav: Boolean(params.keepWav ?? false),
      outputDir: typeof params.outputDir === 'string' ? params.outputDir : 'export',
      dialogue: {
        trackThem: typeof params.trackThem === 'number' ? params.trackThem : 0,
        trackMe: typeof params.trackMe === 'number' ? params.trackMe : 1,
        nameThem: typeof params.nameThem === 'string' ? params.nameThem : 'Собеседник',
        nameMe: typeof params.nameMe === 'string' ? params.nameMe : 'Я',
        leakThreshold: typeof params.leakThreshold === 'number' ? params.leakThreshold : 0.8,
      },
    },
  };
}
