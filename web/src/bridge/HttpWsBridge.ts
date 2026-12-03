import type {
  ArtifactReadResponse,
  DialogueInspectRequest,
  DialogueInspectResponse,
  EnvCheckResponse,
  EnvSetupRequest,
  FfmpegJobRequest,
  FfprobeResponse,
  FfprobeStream,
  FsBrowseResponse,
  GlossaryResponse,
  HealthResponse,
  LeakPair,
  PresetItem,
  ScannedMediaFile,
  StudioJob,
  StudioWsEvent,
  TranscribeConfig,
  TranscribeJobRequest,
  WhisperUtilJobRequest,
} from '../types/studio';
import {
  BridgeApiError,
  BridgeNetworkError,
  normalizeServerJob,
  normalizeServerPreset,
  type ScanFilesResult,
  type StudioBridge,
  type StudioEventListener,
} from './StudioBridge';

const RECIPE_MAP: Record<FfmpegJobRequest['recipe'], string> = {
  'extract-audio-copy': 'extract-audio',
  'extract-mp3': 'extract-audio',
  'whisper-wav': 'extract-audio',
  'clean-speech': 'clean-speech',
  loudnorm: 'loudnorm',
  trim: 'trim',
  'compress-h264': 'compress-h264',
  'compress-h265': 'compress-h265',
  'scale-720p': 'scale',
  'mux-subtitles': 'embed-subtitles',
  'burn-subtitles': 'burn-subtitles',
  concat: 'concat',
  segment: 'segment',
  'replace-audio': 'replace-audio',
  'preview-frame': 'thumbnail',
  'dshow-list': 'custom',
  'dshow-record': 'custom',
  'af-whisper': 'ffmpeg-whisper',
};

const UTIL_MAP: Record<WhisperUtilJobRequest['util'], 'bench' | 'quantize' | 'vad-segments'> = {
  'whisper-bench': 'bench',
  'whisper-quantize': 'quantize',
  'whisper-vad-speech-segments': 'vad-segments',
};

export class HttpWsBridge implements StudioBridge {
  readonly mode = 'http' as const;
  readonly label = 'HTTP/WS :4785';
  private readonly apiBase: string;
  private readonly wsUrl: string;
  private listeners = new Set<StudioEventListener>();
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private disposed = false;

  constructor(options?: { apiBase?: string; wsUrl?: string }) {
    this.apiBase = options?.apiBase ?? '';
    if (options?.wsUrl) {
      this.wsUrl = options.wsUrl;
    } else if (typeof window !== 'undefined') {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      this.wsUrl = `${proto}//${window.location.host}/ws`;
    } else {
      this.wsUrl = 'ws://127.0.0.1:4785/ws';
    }
  }

  private async requestJson<T>(url: string, init?: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.apiBase}${url}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(init?.headers ?? {}),
        },
      });
    } catch {
      throw new BridgeNetworkError();
    }

    // Vite dev proxy returns 502/504 with empty/HTML body when target :4785 is offline
    const contentType = response.headers.get('content-type') ?? '';
    if ((response.status === 502 || response.status === 503 || response.status === 504) && !contentType.includes('application/json')) {
      throw new BridgeNetworkError();
    }

    let payload: unknown = null;
    const text = await response.text();
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { error: text };
      }
    }

    if (!response.ok) {
      const obj = (payload ?? {}) as { error?: string; detail?: string; message?: string; issues?: unknown };
      const msg = obj.detail || obj.error || obj.message || `HTTP ${response.status}`;
      throw new BridgeApiError(msg, response.status, obj.issues);
    }

    return payload as T;
  }

  async health(): Promise<HealthResponse> {
    return this.requestJson<HealthResponse>('/api/health');
  }

  async checkEnv(): Promise<EnvCheckResponse> {
    const raw = await this.requestJson<Record<string, unknown>>('/api/env/check');
    const cpuRaw = (raw.cpu ?? null) as Record<string, unknown> | null;
    const ffmpegRaw = (raw.ffmpeg ?? {}) as Record<string, unknown>;
    const ffprobeRaw = (raw.ffprobe ?? {}) as Record<string, unknown>;
    const whisperRaw = (raw.whisperCli ?? {}) as Record<string, unknown>;
    const vadRaw = (raw.vadModel ?? {}) as Record<string, unknown>;
    const rawModels = Array.isArray(raw.models) ? (raw.models as Array<Record<string, unknown>>) : [];
    const issues = Array.isArray(raw.issues) ? (raw.issues as string[]) : [];
    const vcRedistMissing = issues.some((i) => i.includes('-1073741515') || i.toLowerCase().includes('redistributable'));

    const components: EnvCheckResponse['components'] = [
      {
        id: 'ffmpeg',
        name: 'ffmpeg',
        ok: Boolean(ffmpegRaw.ok),
        detail: String(ffmpegRaw.detail ?? 'не найден'),
        version: typeof ffmpegRaw.version === 'string' ? ffmpegRaw.version : undefined,
      },
      {
        id: 'ffmpeg-whisper',
        name: 'Фильтр whisper',
        ok: Boolean(ffmpegRaw.hasWhisperFilter),
        optional: true,
        detail: String(ffmpegRaw.whisperFilterDetail ?? 'недоступен'),
      },
      {
        id: 'ffprobe',
        name: 'ffprobe',
        ok: Boolean(ffprobeRaw.ok),
        detail: String(ffprobeRaw.detail ?? 'не найден'),
      },
      {
        id: 'whisper-cli',
        name: 'whisper-cli',
        ok: Boolean(whisperRaw.ok),
        detail: String(whisperRaw.detail ?? 'не найден'),
        version: typeof whisperRaw.version === 'string' ? whisperRaw.version : undefined,
        backends: Array.isArray(whisperRaw.backends) ? (whisperRaw.backends as string[]) : [],
        vcRedistMissing,
      },
      {
        id: 'vad-model',
        name: 'VAD Silero',
        ok: Boolean(vadRaw.ok),
        optional: true,
        detail: String(vadRaw.detail ?? 'не найдена'),
      },
    ];

    const models: EnvCheckResponse['models'] = rawModels.map((m) => {
      const name = String(m.name ?? '');
      const ramMap: Record<string, number> = {
        'ggml-large-v3.bin': 3.9,
        'ggml-large-v3-q8_0.bin': 2.3,
        'ggml-large-v3-q5_0.bin': 2.0,
        'ggml-large-v3-turbo.bin': 2.2,
        'ggml-large-v3-turbo-q8_0.bin': 1.4,
        'ggml-large-v3-turbo-q5_0.bin': 1.1,
      };
      return {
        name,
        path: String(m.path ?? `models/${name}`),
        sizeBytes: Number(m.sizeBytes ?? 0),
        exists: true,
        kind: name.includes('silero') ? 'vad' : 'whisper',
        ramEstimateGb: ramMap[name],
      };
    });

    return {
      ok: Boolean(raw.ok),
      rootDir: String(raw.rootDir ?? ''),
      problems: issues.length,
      vcRedistOk: !vcRedistMissing,
      cpu: {
        name: String(cpuRaw?.name ?? 'x64 CPU'),
        cores: Number(cpuRaw?.cores ?? 6),
        logicalProcessors: Number(cpuRaw?.threads ?? 12),
      },
      components,
      models,
      folders: [
        { name: 'import', path: 'import', exists: true, fileCount: Number(raw.importFilesCount ?? 0) },
        { name: 'export', path: 'export', exists: true, fileCount: Number(raw.exportFilesCount ?? 0) },
      ],
      whisperBuildInfo: typeof whisperRaw.buildInfo === 'string' ? [whisperRaw.buildInfo] : [],
    };
  }

  async startEnvSetup(req: EnvSetupRequest): Promise<StudioJob> {
    const res = await this.requestJson<{ job: Record<string, unknown> }>('/api/env/setup', {
      method: 'POST',
      body: JSON.stringify({
        whisperVariant: req.whisperVariant,
        whisperRelease: req.whisperRelease,
        ffmpegBuild: req.ffmpegBuild,
        model: req.model,
        vadModel: req.vadModel,
        skipFfmpeg: req.skipFFmpeg,
        skipWhisper: req.skipWhisper,
        skipModels: req.skipModels,
        force: req.force,
      }),
    });
    return normalizeServerJob(res.job);
  }

  async scanFiles(): Promise<ScanFilesResult> {
    const raw = await this.requestJson<{
      importDir: string;
      exportDir: string;
      importFiles: Array<Record<string, unknown>>;
      exportFiles: Array<Record<string, unknown>>;
      artifactGroups?: Array<Record<string, unknown>>;
    }>('/api/files/scan');

    const mapFile = (f: Record<string, unknown>): ScannedMediaFile => ({
      path: String(f.fullPath ?? f.path ?? ''),
      relativePath: String(f.relativePath ?? f.name ?? ''),
      name: String(f.name ?? ''),
      ext: String(f.ext ?? ''),
      sizeBytes: Number(f.size ?? f.sizeBytes ?? 0),
      modifiedAt: String(f.mtime ?? f.modifiedAt ?? ''),
    });

    const exportFiles = (raw.exportFiles ?? []).map(mapFile);
    const exportBaseSet = new Set(exportFiles.map((e) => e.name.replace(/\.(dialogue\.(txt|srt|log)|txt|srt|vtt|json|lrc|csv|them\.srt|me\.srt)$/i, '')));

    const importFiles = (raw.importFiles ?? [])
      .map(mapFile)
      .filter((f) => /\.(wav|mp3|m4a|aac|flac|ogg|oga|opus|wma|amr|aif|aiff|ac3|mka|caf|mp4|m4v|mkv|mov|avi|webm|wmv|flv|mpg|mpeg|ts|mts|m2ts|3gp|ogv|vob)$/i.test(f.ext))
      .map((f) => {
        const base = f.name.replace(/\.[^.]+$/, '');
        return {
          ...f,
          alreadyTranscribed: exportBaseSet.has(base),
        };
      });

    return {
      importDir: raw.importDir,
      exportDir: raw.exportDir,
      importFiles,
      exportFiles,
      artifactGroups: (raw.artifactGroups ?? []) as ScanFilesResult['artifactGroups'],
    };
  }

  async browseFs(dir?: string): Promise<FsBrowseResponse> {
    const qs = dir ? `?dir=${encodeURIComponent(dir)}` : '';
    const raw = await this.requestJson<{
      currentDir: string;
      parentDir: string | null;
      quickRoots?: Array<{ label: string; path: string }>;
      directories: Array<{ name: string; fullPath: string }>;
      files: Array<{ name: string; fullPath: string; size: number; isMedia: boolean }>;
    }>(`/api/fs/browse${qs}`);

    return {
      currentPath: raw.currentDir,
      parentPath: raw.parentDir,
      roots: raw.quickRoots?.map((r) => r.path),
      entries: [
        ...(raw.directories ?? []).map((d) => ({
          name: d.name,
          path: d.fullPath,
          isDirectory: true,
        })),
        ...(raw.files ?? []).map((f) => ({
          name: f.name,
          path: f.fullPath,
          isDirectory: false,
          sizeBytes: f.size,
          isMedia: f.isMedia,
        })),
      ],
    };
  }

  async ffprobe(filePath: string): Promise<FfprobeResponse> {
    const raw = await this.requestJson<{
      path: string;
      format: Record<string, unknown> | null;
      streams: Array<Record<string, unknown>>;
      audioStreams: Array<Record<string, unknown>>;
    }>('/api/ffprobe', {
      method: 'POST',
      body: JSON.stringify({ path: filePath }),
    });

    let audioCounter = 0;
    const streams: FfprobeStream[] = (raw.streams ?? []).map((s) => {
      const codecType = String(s.codec_type ?? 'data');
      const tags = (s.tags ?? {}) as Record<string, unknown>;
      const audioIndex = codecType === 'audio' ? audioCounter++ : undefined;
      return {
        index: Number(s.index ?? 0),
        audioIndex,
        codecType,
        codecName: String(s.codec_name ?? 'unknown'),
        channels: typeof s.channels === 'number' ? s.channels : undefined,
        channelLayout: typeof s.channel_layout === 'string' ? s.channel_layout : undefined,
        sampleRate: s.sample_rate ? Number(s.sample_rate) : undefined,
        bitRate: s.bit_rate ? Number(s.bit_rate) : undefined,
        width: typeof s.width === 'number' ? s.width : undefined,
        height: typeof s.height === 'number' ? s.height : undefined,
        fps: typeof s.r_frame_rate === 'string' ? s.r_frame_rate : undefined,
        language: typeof tags.language === 'string' ? tags.language : undefined,
        title: typeof tags.title === 'string' ? tags.title : undefined,
      };
    });

    const fmt = raw.format ?? {};
    return {
      path: raw.path,
      formatName: String(fmt.format_name ?? 'unknown'),
      durationSec: Number(fmt.duration ?? 0),
      sizeBytes: Number(fmt.size ?? 0),
      bitRate: fmt.bit_rate ? Number(fmt.bit_rate) : undefined,
      audioTrackCount: audioCounter,
      streams,
      raw,
    };
  }

  getMediaStreamUrl(filePath: string): string {
    return `${this.apiBase}/api/media/stream?path=${encodeURIComponent(filePath)}`;
  }

  async openFfplay(filePath: string, audioTrack?: number): Promise<{ ok: boolean; pid?: number | null }> {
    return this.requestJson('/api/media/ffplay', {
      method: 'POST',
      body: JSON.stringify({ path: filePath, ...(audioTrack !== undefined ? { audioTrack } : {}) }),
    });
  }

  async readArtifact(filePath: string): Promise<ArtifactReadResponse> {
    const raw = await this.requestJson<{
      path: string;
      name: string;
      size: number;
      content: string;
    }>(`/api/artifacts/read?path=${encodeURIComponent(filePath)}`);
    return {
      path: raw.path,
      name: raw.name,
      content: raw.content,
      sizeBytes: raw.size,
      encoding: 'utf-8',
    };
  }

  async saveArtifact(filePath: string, content: string): Promise<{ ok: boolean; path: string }> {
    return this.requestJson('/api/artifacts/save', {
      method: 'POST',
      body: JSON.stringify({ path: filePath, content }),
    });
  }

  async getGlossary(): Promise<GlossaryResponse> {
    const raw = await this.requestJson<{ content: string; activeTerms?: string[] }>('/api/glossary');
    return {
      path: 'scripts/glossary.txt',
      content: raw.content ?? '',
      activeTermsCount: raw.activeTerms?.length ?? 0,
    };
  }

  async saveGlossary(content: string): Promise<GlossaryResponse> {
    const raw = await this.requestJson<{ content: string; activeTerms?: string[] }>('/api/glossary', {
      method: 'PUT',
      body: JSON.stringify({ content }),
    });
    return {
      path: 'scripts/glossary.txt',
      content: raw.content ?? content,
      activeTermsCount: raw.activeTerms?.length ?? 0,
    };
  }

  async inspectDialogue(req: DialogueInspectRequest): Promise<DialogueInspectResponse> {
    const raw = await this.requestJson<{
      files?: Record<string, string>;
      threshold: number | null;
      leakCount: number;
      leaks: Array<{
        timestamp: string;
        similarity: number;
        dropped: { speaker: string; start: string; end: string; probability: number; text: string };
        kept: { speaker: string; start: string; end: string; probability: number; text: string };
      }>;
    }>('/api/dialogue/inspect', {
      method: 'POST',
      body: JSON.stringify({
        logPath: req.logPath,
        dialogueTxtPath: req.dialogueTxtPath,
      }),
    });

    const files = raw.files ?? {};
    let dialogueTxtContent: string | undefined;
    let dialogueSrtContent: string | undefined;

    if (files.dialogueTxt) {
      try {
        const txt = await this.readArtifact(files.dialogueTxt);
        dialogueTxtContent = txt.content;
      } catch {
        // optional
      }
    }
    if (files.dialogueSrt) {
      try {
        const srt = await this.readArtifact(files.dialogueSrt);
        dialogueSrtContent = srt.content;
      } catch {
        // optional
      }
    }

    const pairs: LeakPair[] = (raw.leaks ?? []).map((l, idx) => ({
      id: `leak-${idx}`,
      timestamp: l.timestamp,
      similarity: l.similarity,
      dropped: {
        role: l.dropped.speaker === 'Я' ? 'me' : 'them',
        name: l.dropped.speaker,
        start: l.dropped.start,
        end: l.dropped.end,
        probability: l.dropped.probability,
        text: l.dropped.text,
      },
      kept: {
        role: l.kept.speaker === 'Я' ? 'me' : 'them',
        name: l.kept.speaker,
        start: l.kept.start,
        end: l.kept.end,
        probability: l.kept.probability,
        text: l.kept.text,
      },
      decision: 'dropped',
    }));

    return {
      logPath: files.dialogueLog ?? req.logPath,
      dialogueTxtPath: files.dialogueTxt ?? req.dialogueTxtPath,
      dialogueSrtPath: files.dialogueSrt ?? req.dialogueSrtPath,
      threshold: raw.threshold ?? req.leakThreshold ?? 0.8,
      totalDropped: raw.leakCount ?? pairs.length,
      pairs,
      dialogueTxtContent,
      dialogueSrtContent,
    };
  }

  async listPresets(): Promise<PresetItem[]> {
    const raw = await this.requestJson<{ presets: Array<Record<string, unknown>> }>('/api/presets');
    return (raw.presets ?? []).map(normalizeServerPreset);
  }

  async savePreset(preset: {
    id?: string;
    name: string;
    description?: string;
    config: TranscribeConfig;
  }): Promise<PresetItem> {
    const c = preset.config;
    const raw = await this.requestJson<{ preset: Record<string, unknown> }>('/api/presets', {
      method: 'POST',
      body: JSON.stringify({
        id: preset.id,
        name: preset.name,
        description: preset.description,
        params: {
          model: c.model,
          language: c.language,
          formats: c.formats,
          translate: c.translate,
          prompt: c.prompt,
          threads: c.threads,
          noVad: c.noVad,
          useContext: c.useContext,
          recurse: c.recurse,
          force: c.force,
          keepWav: c.keepWav,
          outputDir: c.outputDir,
          whisperArgs: c.whisperArgs,
          trackThem: c.dialogue.trackThem,
          trackMe: c.dialogue.trackMe,
          nameThem: c.dialogue.nameThem,
          nameMe: c.dialogue.nameMe,
          leakThreshold: c.dialogue.leakThreshold,
        },
      }),
    });
    return normalizeServerPreset(raw.preset);
  }

  async deletePreset(id: string): Promise<void> {
    await this.requestJson(`/api/presets/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async listJobs(): Promise<{ jobs: StudioJob[]; activeWhisperJobId: string | null }> {
    const raw = await this.requestJson<{ jobs: Array<Record<string, unknown>>; activeWhisperJobId: string | null }>(
      '/api/jobs',
    );
    return {
      jobs: (raw.jobs ?? []).map(normalizeServerJob),
      activeWhisperJobId: raw.activeWhisperJobId ?? null,
    };
  }

  async startTranscribe(req: TranscribeJobRequest): Promise<StudioJob> {
    const c = req.config;
    const extraVadArgs = [
      !c.noVad && c.vadThreshold !== 0.5 ? `-vt ${c.vadThreshold}` : '',
      !c.noVad && c.vadMinSpeechMs !== 250 ? `-vspd ${c.vadMinSpeechMs}` : '',
      !c.noVad && c.vadMinSilenceMs !== 100 ? `-vsd ${c.vadMinSilenceMs}` : '',
      !c.noVad && c.vadSpeechPadMs !== 30 ? `-vp ${c.vadSpeechPadMs}` : '',
      c.carryInitialPrompt ? '--carry-initial-prompt' : '',
      c.whisperArgs.trim(),
    ]
      .filter(Boolean)
      .join(' ');

    const res = await this.requestJson<{ job: Record<string, unknown> }>('/api/jobs/transcribe', {
      method: 'POST',
      body: JSON.stringify({
        paths: req.paths.length > 0 ? req.paths : undefined,
        outputDir: c.outputDir || 'export',
        language: c.language || 'auto',
        formats: c.formats,
        translate: c.translate,
        prompt: c.prompt || undefined,
        model: c.model,
        threads: c.threads,
        noVad: c.noVad,
        useContext: c.useContext,
        recurse: c.recurse,
        force: c.force,
        keepWav: c.keepWav,
        whisperArgs: extraVadArgs || undefined,
        trackThem: c.dialogue.trackThem,
        trackMe: c.dialogue.trackMe,
        nameThem: c.dialogue.nameThem,
        nameMe: c.dialogue.nameMe,
        leakThreshold: c.dialogue.leakThreshold,
        mode: 'auto',
        engine: 'native',
      }),
    });
    return normalizeServerJob(res.job);
  }

  async startFfmpeg(req: FfmpegJobRequest): Promise<StudioJob> {
    const serverRecipe = RECIPE_MAP[req.recipe] ?? 'custom';
    const p = req.params;
    let customArgs = req.customArgs;

    if (req.recipe === 'dshow-list') {
      customArgs = ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'];
    } else if (req.recipe === 'dshow-record') {
      const device = String(p.deviceName || 'Микрофон (Realtek(R) Audio)');
      const dur = Number(p.durationSec || 30);
      const out = req.outputPath || 'export/mic.wav';
      customArgs = ['-hide_banner', '-y', '-f', 'dshow', '-t', String(dur), '-i', `audio=${device}`, '-ac', '1', '-ar', '16000', out];
    }

    const body: Record<string, unknown> = {
      recipe: serverRecipe,
      inputPath: req.inputPath,
      secondaryInputPath: req.secondaryInputPath,
      outputPath: req.outputPath,
      customArgs,
      audioTrack: typeof p.audioTrack === 'number' ? p.audioTrack : 0,
      audioCodec:
        req.recipe === 'extract-audio-copy'
          ? 'copy'
          : req.recipe === 'extract-mp3'
            ? 'mp3'
            : req.recipe === 'whisper-wav'
              ? 'wav16k'
              : (p.audioCodec ?? 'wav16k'),
      startTime: p.startTime ? String(p.startTime) : undefined,
      endTime: p.endTime ? String(p.endTime) : undefined,
      exactCut: Boolean(p.exactCut ?? false),
      crf: typeof p.crf === 'number' ? p.crf : undefined,
      preset: typeof p.preset === 'string' ? p.preset : undefined,
      width: typeof p.width === 'number' ? p.width : req.recipe === 'scale-720p' ? -2 : undefined,
      height: typeof p.height === 'number' ? p.height : req.recipe === 'scale-720p' ? 720 : undefined,
      segmentTime: typeof p.segmentTime === 'number' ? p.segmentTime : undefined,
      subtitleLang: typeof p.subtitleLang === 'string' ? p.subtitleLang : undefined,
      forceStyle: typeof p.forceStyle === 'string' ? p.forceStyle : undefined,
      concatPaths: typeof p.concatList === 'string'
        ? String(p.concatList)
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined,
      whisperModel: typeof p.model === 'string' ? p.model : 'ggml-large-v3.bin',
      whisperLanguage: typeof p.language === 'string' ? p.language : 'ru',
      whisperQueue: typeof p.queue === 'number' ? p.queue : 30,
      whisperUseGpu: false, // Forced CPU mode to avoid Radeon Vulkan hallucinations
      whisperVadModel: typeof p.vad_model === 'string' ? p.vad_model : 'ggml-silero-v6.2.0.bin',
      whisperFormat: typeof p.format === 'string' ? p.format : 'srt',
      whisperMaxLen: typeof p.max_len === 'number' ? p.max_len : 0,
    };

    const res = await this.requestJson<{ job: Record<string, unknown> }>('/api/jobs/ffmpeg', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return normalizeServerJob(res.job);
  }

  async startWhisperUtil(req: WhisperUtilJobRequest): Promise<StudioJob> {
    const res = await this.requestJson<{ job: Record<string, unknown> }>('/api/jobs/whisper-util', {
      method: 'POST',
      body: JSON.stringify({
        util: UTIL_MAP[req.util],
        model: req.model,
        outputModel: req.outputModel,
        quantType: req.quantType,
        threads: req.threads && req.threads > 0 ? req.threads : undefined,
        noGpu: true,
        inputPath: req.inputPath,
        vadModel: req.vadModel,
      }),
    });
    return normalizeServerJob(res.job);
  }

  async cancelJob(jobId: string): Promise<StudioJob> {
    const res = await this.requestJson<{ job: Record<string, unknown> }>(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
    });
    return normalizeServerJob(res.job);
  }

  subscribe(listener: StudioEventListener): () => void {
    this.listeners.add(listener);
    if (!this.ws && typeof WebSocket !== 'undefined' && !this.disposed) {
      this.connectWs();
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: StudioWsEvent) {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private connectWs() {
    if (this.disposed) return;
    try {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        this.emit({ type: 'connection', status: 'connected' });
      };

      ws.onmessage = (msg) => {
        try {
          const data = JSON.parse(String(msg.data)) as Record<string, unknown>;
          const type = String(data.type ?? '');
          const jobId = String(data.jobId ?? '');
          const payload = (data.payload ?? {}) as Record<string, unknown>;

          if (type === 'job:created' && payload) {
            this.emit({ type: 'job:created', job: normalizeServerJob(payload) });
          } else if (type === 'job:updated' || type === 'job:completed' || type === 'job:failed' || type === 'job:cancelled') {
            this.emit({ type: 'job:updated', job: normalizeServerJob(payload) });
          } else if (type === 'job:progress') {
            const p = payload;
            this.emit({
              type: 'job:updated',
              job: {
                id: jobId,
                progress: typeof p.percent === 'number' ? p.percent : 0,
                speedX: typeof p.speed === 'number' ? p.speed : undefined,
                detectedLanguage: typeof p.detectedLanguage === 'string' ? p.detectedLanguage : undefined,
                languageConfidence: typeof p.detectedLanguageProb === 'number' ? p.detectedLanguageProb : undefined,
              },
            });
          } else if (type === 'job:log') {
            this.emit({
              type: 'job:log',
              jobId,
              entry: {
                id: `${jobId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                ts: String(payload.timestamp ?? data.timestamp ?? new Date().toISOString()),
                level: payload.stream === 'stderr' ? 'stderr' : payload.stream === 'stdout' ? 'stdout' : 'info',
                message: String(payload.text ?? ''),
              },
            });
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        this.ws = null;
        this.emit({ type: 'connection', status: 'disconnected' });
        if (!this.disposed && this.listeners.size > 0) {
          this.reconnectTimer = window.setTimeout(() => {
            this.emit({ type: 'connection', status: 'reconnecting' });
            this.connectWs();
          }, 3000);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    } catch {
      this.emit({ type: 'connection', status: 'disconnected' });
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }
}
