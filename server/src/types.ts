export type JobKind =
  | 'transcribe'
  | 'dialogue'
  | 'ffmpeg'
  | 'ffmpeg-whisper'
  | 'whisper-util'
  | 'env-setup';

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface JobLogEntry {
  timestamp: string;
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
}

export interface JobProgress {
  percent: number;
  phase: string;
  currentFile?: string;
  fileIndex?: number;
  fileCount?: number;
  track?: 'them' | 'me';
  outTimeMs?: number;
  speed?: number;
  detectedLanguage?: string;
  detectedLanguageProb?: number;
}

export interface JobRecord {
  id: string;
  kind: JobKind;
  heavyWhisper: boolean;
  title: string;
  status: JobStatus;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  progress: JobProgress;
  params: Record<string, unknown>;
  logs: JobLogEntry[];
  outputs: string[];
  error?: string;
}

export type WsEventType =
  | 'job:created'
  | 'job:updated'
  | 'job:log'
  | 'job:progress'
  | 'job:completed'
  | 'job:failed'
  | 'job:cancelled';

export interface WsEvent {
  type: WsEventType;
  jobId: string;
  timestamp: string;
  payload: unknown;
}

export interface EnvCheckResult {
  ok: boolean;
  exitCode: number;
  cpu: {
    name: string;
    cores: number | null;
    threads: number | null;
    raw: string;
  } | null;
  ffmpeg: {
    ok: boolean;
    version: string | null;
    detail: string;
    hasWhisperFilter: boolean;
    whisperFilterDetail: string;
  };
  ffprobe: {
    ok: boolean;
    detail: string;
  };
  whisperCli: {
    ok: boolean;
    version: string | null;
    backends: string[];
    buildInfo: string | null;
    detail: string;
  };
  models: Array<{
    name: string;
    path: string;
    sizeBytes: number;
    sizeMb: number;
    isPrimary: boolean;
  }>;
  vadModel: {
    ok: boolean;
    name: string | null;
    detail: string;
  };
  importFilesCount: number;
  exportFilesCount: number;
  rawLines: string[];
  issues: string[];
}

export interface GlossaryInfo {
  content: string;
  activeTerms: string[];
  promptText: string;
  charCount: number;
  estimatedTokens: number;
  exceeds224Tokens: boolean;
}

export interface LeakEntry {
  timestamp: string;
  similarity: number;
  dropped: {
    speaker: string;
    start: string;
    end: string;
    startMs: number;
    endMs: number;
    probability: number;
    text: string;
  };
  kept: {
    speaker: string;
    start: string;
    end: string;
    startMs: number;
    endMs: number;
    probability: number;
    text: string;
  };
}

export interface DialogueReplica {
  index: number;
  timestamp: string;
  speaker: string;
  text: string;
}

export interface PresetRecord {
  id: string;
  name: string;
  description?: string;
  builtIn?: boolean;
  params: Record<string, unknown>;
  createdAt: string;
}
