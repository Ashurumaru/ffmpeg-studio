export type BridgeMode = 'http' | 'mosaic' | 'demo';

export type WhisperFormat = 'txt' | 'srt' | 'vtt' | 'json' | 'lrc' | 'csv';

export type JobKind = 'transcribe' | 'dialogue' | 'ffmpeg' | 'whisper-util' | 'setup';

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export type JobPhase = 'queued' | 'probe' | 'extract' | 'whisper' | 'dedup' | 'ffmpeg' | 'setup' | 'done';

export interface DialogueConfig {
  trackThem: number;
  trackMe: number;
  nameThem: string;
  nameMe: string;
  leakThreshold: number;
}

export interface WhisperVadConfig {
  noVad: boolean;
  vadThreshold: number;
  vadMinSpeechMs: number;
  vadMinSilenceMs: number;
  vadSpeechPadMs: number;
}

export interface TranscribeConfig {
  model: string;
  language: string;
  formats: WhisperFormat[];
  translate: boolean;
  prompt: string;
  threads: number;
  noVad: boolean;
  vadThreshold: number;
  vadMinSpeechMs: number;
  vadMinSilenceMs: number;
  vadSpeechPadMs: number;
  useContext: boolean;
  carryInitialPrompt: boolean;
  whisperArgs: string;
  recurse: boolean;
  force: boolean;
  keepWav: boolean;
  outputDir: string;
  dialogue: DialogueConfig;
}

export interface PresetItem {
  id: string;
  name: string;
  description?: string;
  builtin?: boolean;
  sourceCmd?: string;
  config: TranscribeConfig;
  updatedAt?: string;
}

export interface HealthResponse {
  ok: boolean;
  service?: string;
  version?: string;
  rootDir?: string;
  activeWhisperJobId?: string | null;
  queueLength?: number;
}

export interface EnvCheckComponent {
  id: string;
  name: string;
  ok: boolean;
  optional?: boolean;
  detail: string;
  version?: string;
  backends?: string[];
  exitCode?: number;
  vcRedistMissing?: boolean;
}

export interface EnvModelInfo {
  name: string;
  path: string;
  sizeBytes: number;
  exists: boolean;
  kind: 'whisper' | 'vad';
  ramEstimateGb?: number;
}

export interface EnvFolderInfo {
  name: string;
  path: string;
  exists: boolean;
  fileCount: number;
}

export interface EnvCheckResponse {
  ok: boolean;
  rootDir: string;
  problems: number;
  vcRedistOk: boolean;
  cpu: {
    name: string;
    cores: number;
    logicalProcessors: number;
  };
  components: EnvCheckComponent[];
  models: EnvModelInfo[];
  folders: EnvFolderInfo[];
  whisperBuildInfo?: string[];
}

export interface EnvSetupRequest {
  whisperVariant: 'blas' | 'cpu' | 'cuda12' | 'cuda11';
  whisperRelease: string;
  ffmpegBuild: 'full' | 'essentials';
  model: string;
  vadModel: string;
  skipFFmpeg: boolean;
  skipWhisper: boolean;
  skipModels: boolean;
  force: boolean;
}

export interface ScannedMediaFile {
  path: string;
  relativePath: string;
  name: string;
  ext: string;
  sizeBytes: number;
  modifiedAt: string;
  alreadyTranscribed?: boolean;
  existingOutputs?: string[];
  audioTracks?: number;
  durationSec?: number;
}

export interface FsEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  sizeBytes?: number;
  isMedia?: boolean;
}

export interface FsBrowseResponse {
  currentPath: string;
  parentPath: string | null;
  roots?: string[];
  entries: FsEntry[];
}

export interface FfprobeStream {
  index: number;
  audioIndex?: number;
  codecType: 'video' | 'audio' | 'subtitle' | 'data' | string;
  codecName: string;
  channels?: number;
  channelLayout?: string;
  sampleRate?: number;
  bitRate?: number;
  width?: number;
  height?: number;
  fps?: string;
  language?: string;
  title?: string;
}

export interface FfprobeResponse {
  path: string;
  formatName: string;
  durationSec: number;
  sizeBytes: number;
  bitRate?: number;
  audioTrackCount: number;
  streams: FfprobeStream[];
  raw?: unknown;
}

export interface JobLogEntry {
  id: string;
  ts: string;
  level: 'info' | 'warn' | 'error' | 'stdout' | 'stderr';
  message: string;
}

export interface JobArtifact {
  name: string;
  path: string;
  kind: 'txt' | 'srt' | 'vtt' | 'json' | 'lrc' | 'csv' | 'dialogue-txt' | 'dialogue-srt' | 'dialogue-log' | 'wav' | 'media' | 'other';
  sizeBytes?: number;
}

export interface StudioJob {
  id: string;
  kind: JobKind;
  title: string;
  inputPaths: string[];
  status: JobStatus;
  phase: JobPhase;
  progress: number; // 0..100
  speedX?: number;
  detectedLanguage?: string;
  languageConfidence?: number;
  trackCount?: number;
  isDialogue?: boolean;
  model?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  artifacts: JobArtifact[];
  logs: JobLogEntry[];
  commandPreview?: string;
}

export interface TranscribeJobRequest {
  paths: string[];
  config: TranscribeConfig;
}

export type FfmpegRecipeId =
  | 'extract-audio-copy'
  | 'extract-mp3'
  | 'whisper-wav'
  | 'clean-speech'
  | 'loudnorm'
  | 'trim'
  | 'compress-h264'
  | 'compress-h265'
  | 'scale-720p'
  | 'mux-subtitles'
  | 'burn-subtitles'
  | 'concat'
  | 'segment'
  | 'replace-audio'
  | 'preview-frame'
  | 'dshow-list'
  | 'dshow-record'
  | 'af-whisper';

export interface FfmpegJobRequest {
  recipe: FfmpegRecipeId;
  inputPath?: string;
  secondaryInputPath?: string;
  outputPath?: string;
  params: Record<string, string | number | boolean>;
  customArgs?: string[];
}

export type WhisperUtilCommand = 'whisper-bench' | 'whisper-quantize' | 'whisper-vad-speech-segments';

export interface WhisperUtilJobRequest {
  util: WhisperUtilCommand;
  model: string;
  outputModel?: string;
  quantType?: 'q8_0' | 'q5_0' | 'q5_1' | 'q4_0' | 'q4_1';
  inputPath?: string;
  vadModel?: string;
  threads?: number;
  extraArgs?: string;
}

export interface ArtifactReadResponse {
  path: string;
  name: string;
  content: string;
  encoding?: string;
  sizeBytes?: number;
}

export interface GlossaryResponse {
  path: string;
  content: string;
  activeTermsCount: number;
}

export interface LeakUtterance {
  role: 'them' | 'me';
  name: string;
  start: string;
  end: string;
  probability: number;
  text: string;
}

export interface LeakPair {
  id: string;
  timestamp: string;
  similarity: number;
  dropped: LeakUtterance;
  kept: LeakUtterance;
  decision?: 'dropped' | 'restored' | 'swapped';
}

export interface DialogueInspectRequest {
  logPath?: string;
  dialogueTxtPath?: string;
  dialogueSrtPath?: string;
  rawLogContent?: string;
  leakThreshold?: number;
}

export interface DialogueInspectResponse {
  logPath?: string;
  dialogueTxtPath?: string;
  dialogueSrtPath?: string;
  threshold: number;
  totalDropped: number;
  pairs: LeakPair[];
  dialogueTxtContent?: string;
  dialogueSrtContent?: string;
}

export type StudioWsEvent =
  | { type: 'jobs:snapshot'; jobs: StudioJob[] }
  | { type: 'job:created'; job: StudioJob }
  | { type: 'job:updated'; job: Partial<StudioJob> & { id: string } }
  | { type: 'job:log'; jobId: string; entry: JobLogEntry }
  | { type: 'env:setup-log'; entry: JobLogEntry }
  | { type: 'connection'; status: 'connected' | 'disconnected' | 'reconnecting' };
