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
import { DEFAULT_TRANSCRIBE_CONFIG, estimateGlossaryPromptStats } from '../schemas/studioSchemas';
import { BridgeApiError, type ScanFilesResult, type StudioBridge, type StudioEventListener } from './StudioBridge';

const INITIAL_GLOSSARY = `# Глоссарий для режима диалога (записи с двумя звуковыми дорожками).
# Термины, которые Whisper должен писать именно так.
# По одному или несколько через запятую на строку; строки с # не учитываются.
# Лимит подсказки — 224 токена (примерно 500 символов русского текста).

# Ключевой термин; слышалось как «рули нации», «разминация»
руминация, руминации, руминацию

# Состояние клиента
гиперанализ, зацикленность, самобичевание, привязанности
отдалилась, отдаление, отказ, закомплексованный

# Термины консультации
когнитивные искажения, доминанта, ассертивный, форма близости
рациональная часть, эмоциональная близость, романтическая территория`;

const INITIAL_DIALOGUE_TXT = `[00:00:09] Я: Привет, слышно меня хорошо?

[00:00:14] Собеседник: Да, привет! Отлично слышно. Давай пройдёмся по архитектуре FFmpeg Studio.

[00:00:26] Я: Хорошо, я проверил две дорожки в OBS: первая — колонки, вторая — микрофон.

[00:00:35] Собеседник: Отлично, порог протечки 0.80 убрал эхо из колонок, проверь лог.`;

const INITIAL_DIALOGUE_SRT = `1
00:00:09,200 --> 00:00:12,400
Я: Привет, слышно меня хорошо?

2
00:00:14,100 --> 00:00:21,800
Собеседник: Да, привет! Отлично слышно. Давай пройдёмся по архитектуре FFmpeg Studio.

3
00:00:26,000 --> 00:00:33,500
Я: Хорошо, я проверил две дорожки в OBS: первая — колонки, вторая — микрофон.`;

const INITIAL_DIALOGUE_LOG = `Протечка каналов: выброшено фраз 2, порог сходства 0.8

[00:00:14] сходство 0.91
  выброшено: Я, 00:00:14,150 --> 00:00:16,800, вероятность 0.62: Да привет отлично слышно
  оставлено: Собеседник, 00:00:14,100 --> 00:00:16,850, вероятность 0.94: Да, привет! Отлично слышно.

[00:00:35] сходство 0.84
  выброшено: Я, 00:00:35,400 --> 00:00:38,100, вероятность 0.58: Отлично порог протечки 0 80 убрал эхо
  оставлено: Собеседник, 00:00:35,200 --> 00:00:38,200, вероятность 0.91: Отлично, порог протечки 0.80 убрал эхо из колонок, проверь лог.`;

export class DemoFallbackBridge implements StudioBridge {
  readonly mode = 'demo' as const;
  readonly label = 'Демо-режим (автономный)';
  private listeners = new Set<StudioEventListener>();
  private timers: number[] = [];
  private glossaryContent = INITIAL_GLOSSARY;
  private artifacts = new Map<string, string>([
    ['export/2026-09-27_22-00-17.dialogue.txt', INITIAL_DIALOGUE_TXT],
    ['export/2026-09-27_22-00-17.dialogue.srt', INITIAL_DIALOGUE_SRT],
    ['export/2026-09-27_22-00-17.dialogue.log', INITIAL_DIALOGUE_LOG],
    [
      'export/audio_2026-11-26_15-58-04.txt',
      'Демонстрационная расшифровка голосовой заметки.\nСервер 127.0.0.1:4785 не запущен, поэтому показан предпросмотр артефакта.',
    ],
    [
      'export/audio_2026-11-26_15-58-04.srt',
      '1\n00:00:00,400 --> 00:00:04,200\nДемонстрационная расшифровка голосовой заметки.\n',
    ],
  ]);

  private presets: PresetItem[] = [
    {
      id: 'builtin-transcribe-default',
      name: 'transcribe.cmd (По умолчанию)',
      description: 'Автоопределение языка, large-v3, Silero VAD, защита от зацикливания (-mc 0)',
      builtin: true,
      sourceCmd: 'transcribe.cmd',
      config: { ...DEFAULT_TRANSCRIBE_CONFIG },
    },
    {
      id: 'builtin-transcribe-ru',
      name: 'transcribe-ru.cmd (Русский профиль)',
      description: 'Без автоопределения (-Language ru): быстрее на коротких файлах, без лишнего прохода кодировщика',
      builtin: true,
      sourceCmd: 'transcribe-ru.cmd',
      config: { ...DEFAULT_TRANSCRIBE_CONFIG, language: 'ru' },
    },
    {
      id: 'builtin-fast-draft',
      name: 'Быстрый черновик (q5_0 + greedy)',
      description: 'Модель q5_0 (~2.0 ГБ ОЗУ) + -bs 1 -bo 1 (-25% времени)',
      builtin: true,
      config: {
        ...DEFAULT_TRANSCRIBE_CONFIG,
        model: 'ggml-large-v3-q5_0.bin',
        language: 'ru',
        whisperArgs: '-bs 1 -bo 1',
      },
    },
    {
      id: 'builtin-clean-subs',
      name: 'Чистые субтитры (-ml 60 -sow -sns)',
      description: 'Короткие строки до 60 символов, перенос по словам, подавление неречевых токенов',
      builtin: true,
      config: {
        ...DEFAULT_TRANSCRIBE_CONFIG,
        language: 'ru',
        formats: ['srt', 'vtt', 'txt'],
        whisperArgs: '-ml 60 -sow -sns',
      },
    },
  ];

  private jobs: StudioJob[] = [
    {
      id: 'demo-job-1',
      kind: 'dialogue',
      title: 'Диалог: 2026-09-27_22-00-17.mkv (демо)',
      inputPaths: ['import/2026-09-27_22-00-17.mkv'],
      status: 'completed',
      phase: 'done',
      progress: 100,
      speedX: 0.72,
      detectedLanguage: 'ru',
      languageConfidence: 0.98,
      trackCount: 2,
      isDialogue: true,
      model: 'ggml-large-v3.bin',
      createdAt: new Date(Date.now() - 3600_000).toISOString(),
      finishedAt: new Date(Date.now() - 3300_000).toISOString(),
      artifacts: [
        { name: '2026-09-27_22-00-17.dialogue.txt', path: 'export/2026-09-27_22-00-17.dialogue.txt', kind: 'dialogue-txt' },
        { name: '2026-09-27_22-00-17.dialogue.srt', path: 'export/2026-09-27_22-00-17.dialogue.srt', kind: 'dialogue-srt' },
        { name: '2026-09-27_22-00-17.dialogue.log', path: 'export/2026-09-27_22-00-17.dialogue.log', kind: 'dialogue-log' },
      ],
      logs: [
        { id: 'dl-1', ts: new Date(Date.now() - 3590_000).toISOString(), level: 'info', message: '[1/1] import/2026-09-27_22-00-17.mkv — звуковых дорожек: 2 (режим диалога)' },
        { id: 'dl-2', ts: new Date(Date.now() - 3520_000).toISOString(), level: 'stdout', message: '[дорожка 1/2] Собеседник (0:a:0): фраз 48' },
        { id: 'dl-3', ts: new Date(Date.now() - 3380_000).toISOString(), level: 'stdout', message: '[дорожка 2/2] Я (0:a:1): фраз 29' },
        { id: 'dl-4', ts: new Date(Date.now() - 3300_000).toISOString(), level: 'info', message: 'протечка каналов: выброшено фраз 2, скорость 0.7x от реального времени' },
      ],
    },
  ];

  private emit(event: StudioWsEvent) {
    for (const l of this.listeners) l(event);
  }

  async health(): Promise<HealthResponse> {
    return {
      ok: true,
      service: 'demo-fallback',
      version: 'demo',
      rootDir: 'C:\\Users\\ashura\\Desktop\\work\\development\\tools\\ffmpeg',
      activeWhisperJobId: this.jobs.find((j) => j.status === 'running')?.id ?? null,
      queueLength: this.jobs.filter((j) => j.status === 'queued').length,
    };
  }

  async checkEnv(): Promise<EnvCheckResponse> {
    return {
      ok: true,
      rootDir: 'C:\\Users\\ashura\\Desktop\\work\\development\\tools\\ffmpeg',
      problems: 0,
      vcRedistOk: true,
      cpu: {
        name: 'AMD Ryzen 5 5500U with Radeon Graphics (демо-снимок)',
        cores: 6,
        logicalProcessors: 12,
      },
      components: [
        { id: 'ffmpeg', name: 'ffmpeg', ok: true, detail: '9.0.1-full_build-www.gyan.dev', version: '9.0.1' },
        { id: 'ffmpeg-whisper', name: 'Фильтр whisper', ok: true, optional: true, detail: 'есть: ffmpeg -af whisper=...' },
        { id: 'ffprobe', name: 'ffprobe', ok: true, detail: 'есть' },
        {
          id: 'whisper-cli',
          name: 'whisper-cli',
          ok: true,
          detail: '1.9.4, бэкенд: BLAS (ggml-blas), CPU (ggml-cpu-haswell)',
          version: '1.9.4',
          backends: ['BLAS (ggml-blas)', 'CPU (ggml-cpu-haswell)'],
        },
        { id: 'vad-model', name: 'VAD Silero', ok: true, optional: true, detail: 'ggml-silero-v6.2.0.bin' },
      ],
      models: [
        { name: 'ggml-large-v3.bin', path: 'models\\ggml-large-v3.bin', sizeBytes: 3095033483, exists: true, kind: 'whisper', ramEstimateGb: 3.9 },
        { name: 'ggml-large-v3-q8_0.bin', path: 'models\\ggml-large-v3-q8_0.bin', sizeBytes: 1656538283, exists: true, kind: 'whisper', ramEstimateGb: 2.3 },
        { name: 'ggml-large-v3-q5_0.bin', path: 'models\\ggml-large-v3-q5_0.bin', sizeBytes: 1081140203, exists: true, kind: 'whisper', ramEstimateGb: 2.0 },
        { name: 'ggml-silero-v6.2.0.bin', path: 'models\\ggml-silero-v6.2.0.bin', sizeBytes: 885098, exists: true, kind: 'vad' },
      ],
      folders: [
        { name: 'import', path: 'import', exists: true, fileCount: 3 },
        { name: 'export', path: 'export', exists: true, fileCount: 13 },
      ],
      whisperBuildInfo: ['whisper.cpp v1.9.4 (сборка b5130); вариант: blas (whisper-blas-bin-x64.zip)'],
    };
  }

  async startEnvSetup(req: EnvSetupRequest): Promise<StudioJob> {
    return this.spawnSimulatedJob({
      kind: 'setup',
      title: `Setup (${req.whisperVariant}, ${req.ffmpegBuild}) [демо]`,
      inputPaths: [req.model],
      finalArtifacts: [],
      sampleLogs: [
        `==> Проверка SHA256 и подготовка ${req.whisperVariant} / ${req.model}`,
        '    [ OK ] Компоненты синхронизированы (демо-симуляция)',
      ],
    });
  }

  async scanFiles(): Promise<ScanFilesResult> {
    return {
      importDir: 'import',
      exportDir: 'export',
      importFiles: [
        {
          path: 'import/2026-11-26_12-29-27.mkv',
          relativePath: '2026-11-26_12-29-27.mkv',
          name: '2026-11-26_12-29-27.mkv',
          ext: '.mkv',
          sizeBytes: 3199913440,
          modifiedAt: '2026-11-26T13:16:00Z',
          audioTracks: 2,
          durationSec: 2140,
        },
        {
          path: 'import/audio_2026-11-26_15-58-04.ogg',
          relativePath: 'audio_2026-11-26_15-58-04.ogg',
          name: 'audio_2026-11-26_15-58-04.ogg',
          ext: '.ogg',
          sizeBytes: 2565738,
          modifiedAt: '2026-11-26T15:58:00Z',
          alreadyTranscribed: true,
          audioTracks: 1,
          durationSec: 184,
        },
        {
          path: 'import/audio_2026-11-26_15-58-22.ogg',
          relativePath: 'audio_2026-11-26_15-58-22.ogg',
          name: 'audio_2026-11-26_15-58-22.ogg',
          ext: '.ogg',
          sizeBytes: 516333,
          modifiedAt: '2026-11-26T15:58:00Z',
          alreadyTranscribed: true,
          audioTracks: 1,
          durationSec: 38,
        },
      ],
      exportFiles: Array.from(this.artifacts.keys()).map((p) => ({
        path: p,
        relativePath: p.replace(/^export\//, ''),
        name: p.split('/').pop() || p,
        ext: `.${p.split('.').pop()}`,
        sizeBytes: (this.artifacts.get(p) ?? '').length,
        modifiedAt: new Date().toISOString(),
      })),
      artifactGroups: [],
    };
  }

  async browseFs(dir?: string): Promise<FsBrowseResponse> {
    const current = dir || 'import';
    if (current === 'export') {
      return {
        currentPath: 'export',
        parentPath: '.',
        roots: ['import', 'export', '.'],
        entries: Array.from(this.artifacts.keys()).map((p) => ({
          name: p.split('/').pop() || p,
          path: p,
          isDirectory: false,
          sizeBytes: (this.artifacts.get(p) ?? '').length,
          isMedia: false,
        })),
      };
    }
    return {
      currentPath: 'import',
      parentPath: '.',
      roots: ['import', 'export', '.'],
      entries: [
        { name: 'export', path: 'export', isDirectory: true },
        { name: '2026-11-26_12-29-27.mkv', path: 'import/2026-11-26_12-29-27.mkv', isDirectory: false, sizeBytes: 3199913440, isMedia: true },
        { name: 'audio_2026-11-26_15-58-04.ogg', path: 'import/audio_2026-11-26_15-58-04.ogg', isDirectory: false, sizeBytes: 2565738, isMedia: true },
        { name: 'audio_2026-11-26_15-58-22.ogg', path: 'import/audio_2026-11-26_15-58-22.ogg', isDirectory: false, sizeBytes: 516333, isMedia: true },
      ],
    };
  }

  async ffprobe(filePath: string): Promise<FfprobeResponse> {
    const isMkv = filePath.toLowerCase().endsWith('.mkv');
    if (isMkv) {
      return {
        path: filePath,
        formatName: 'matroska,webm',
        durationSec: 2142.5,
        sizeBytes: 3199913440,
        bitRate: 11948000,
        audioTrackCount: 2,
        streams: [
          { index: 0, codecType: 'video', codecName: 'h264', width: 1920, height: 1080, fps: '60/1' },
          { index: 1, audioIndex: 0, codecType: 'audio', codecName: 'aac', channels: 2, channelLayout: 'stereo', sampleRate: 48000, bitRate: 192000, title: 'Desktop / Собеседник' },
          { index: 2, audioIndex: 1, codecType: 'audio', codecName: 'aac', channels: 1, channelLayout: 'mono', sampleRate: 48000, bitRate: 128000, title: 'Mic / Я' },
        ],
      };
    }
    return {
      path: filePath,
      formatName: 'ogg',
      durationSec: 184.2,
      sizeBytes: 2565738,
      bitRate: 112000,
      audioTrackCount: 1,
      streams: [
        { index: 0, audioIndex: 0, codecType: 'audio', codecName: 'opus', channels: 1, sampleRate: 48000 },
      ],
    };
  }

  getMediaStreamUrl(): string {
    return '';
  }

  async openFfplay(): Promise<{ ok: boolean; pid?: number | null }> {
    throw new BridgeApiError('ffplay недоступен в автономном демо-режиме: запустите сервер 127.0.0.1:4785', 503);
  }

  async readArtifact(filePath: string): Promise<ArtifactReadResponse> {
    const normalized = filePath.replace(/\\/g, '/');
    const content = this.artifacts.get(normalized);
    if (content === undefined) {
      throw new BridgeApiError(`Демо-артефакт не найден: ${filePath}`, 404);
    }
    return {
      path: normalized,
      name: normalized.split('/').pop() || normalized,
      content,
      sizeBytes: content.length,
      encoding: 'utf-8',
    };
  }

  async saveArtifact(filePath: string, content: string): Promise<{ ok: boolean; path: string }> {
    const normalized = filePath.replace(/\\/g, '/');
    this.artifacts.set(normalized, content);
    return { ok: true, path: normalized };
  }

  async getGlossary(): Promise<GlossaryResponse> {
    const stats = estimateGlossaryPromptStats(this.glossaryContent);
    return {
      path: 'scripts/glossary.txt',
      content: this.glossaryContent,
      activeTermsCount: stats.activeLines.length,
    };
  }

  async saveGlossary(content: string): Promise<GlossaryResponse> {
    this.glossaryContent = content;
    const stats = estimateGlossaryPromptStats(content);
    return {
      path: 'scripts/glossary.txt',
      content,
      activeTermsCount: stats.activeLines.length,
    };
  }

  async inspectDialogue(req: DialogueInspectRequest): Promise<DialogueInspectResponse> {
    const threshold = req.leakThreshold ?? 0.8;
    return {
      logPath: req.logPath || 'export/2026-09-27_22-00-17.dialogue.log',
      dialogueTxtPath: req.dialogueTxtPath || 'export/2026-09-27_22-00-17.dialogue.txt',
      dialogueSrtPath: 'export/2026-09-27_22-00-17.dialogue.srt',
      threshold,
      totalDropped: 2,
      dialogueTxtContent: this.artifacts.get('export/2026-09-27_22-00-17.dialogue.txt'),
      dialogueSrtContent: this.artifacts.get('export/2026-09-27_22-00-17.dialogue.srt'),
      pairs: [
        {
          id: 'demo-leak-1',
          timestamp: '00:00:14',
          similarity: 0.91,
          dropped: {
            role: 'me',
            name: 'Я',
            start: '00:00:14,150',
            end: '00:00:16,800',
            probability: 0.62,
            text: 'Да привет отлично слышно',
          },
          kept: {
            role: 'them',
            name: 'Собеседник',
            start: '00:00:14,100',
            end: '00:00:16,850',
            probability: 0.94,
            text: 'Да, привет! Отлично слышно.',
          },
          decision: 'dropped',
        },
        {
          id: 'demo-leak-2',
          timestamp: '00:00:35',
          similarity: 0.84,
          dropped: {
            role: 'me',
            name: 'Я',
            start: '00:00:35,400',
            end: '00:00:38,100',
            probability: 0.58,
            text: 'Отлично порог протечки 0 80 убрал эхо',
          },
          kept: {
            role: 'them',
            name: 'Собеседник',
            start: '00:00:35,200',
            end: '00:00:38,200',
            probability: 0.91,
            text: 'Отлично, порог протечки 0.80 убрал эхо из колонок, проверь лог.',
          },
          decision: 'dropped',
        },
      ],
    };
  }

  async listPresets(): Promise<PresetItem[]> {
    return [...this.presets];
  }

  async savePreset(preset: { id?: string; name: string; description?: string; config: TranscribeConfig }): Promise<PresetItem> {
    const saved: PresetItem = {
      id: preset.id || `custom-${Date.now()}`,
      name: preset.name,
      description: preset.description,
      builtin: false,
      config: preset.config,
      updatedAt: new Date().toISOString(),
    };
    this.presets = [...this.presets.filter((p) => p.id !== saved.id), saved];
    return saved;
  }

  async deletePreset(id: string): Promise<void> {
    const target = this.presets.find((p) => p.id === id);
    if (!target) throw new BridgeApiError('Пресет не найден', 404);
    if (target.builtin) throw new BridgeApiError('Встроенный пресет нельзя удалить', 400);
    this.presets = this.presets.filter((p) => p.id !== id);
  }

  async listJobs(): Promise<{ jobs: StudioJob[]; activeWhisperJobId: string | null }> {
    const active = this.jobs.find((j) => j.status === 'running' && (j.kind === 'transcribe' || j.kind === 'dialogue'));
    return {
      jobs: [...this.jobs],
      activeWhisperJobId: active?.id ?? null,
    };
  }

  private spawnSimulatedJob(opts: {
    kind: StudioJob['kind'];
    title: string;
    inputPaths: string[];
    model?: string;
    finalArtifacts: StudioJob['artifacts'];
    sampleLogs: string[];
  }): StudioJob {
    const job: StudioJob = {
      id: `demo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: opts.kind,
      title: opts.title,
      inputPaths: opts.inputPaths,
      status: 'running',
      phase: opts.kind === 'ffmpeg' ? 'ffmpeg' : opts.kind === 'setup' ? 'setup' : 'probe',
      progress: 8,
      model: opts.model,
      createdAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      artifacts: [],
      logs: [
        { id: `l-${Date.now()}`, ts: new Date().toISOString(), level: 'info', message: opts.sampleLogs[0] ?? 'Запуск демо-задачи...' },
      ],
    };
    this.jobs = [job, ...this.jobs];
    this.emit({ type: 'job:created', job });

    const t1 = window.setTimeout(() => {
      const cur = this.jobs.find((j) => j.id === job.id);
      if (!cur || cur.status === 'cancelled') return;
      cur.phase = opts.kind === 'ffmpeg' ? 'ffmpeg' : 'whisper';
      cur.progress = 58;
      cur.detectedLanguage = 'ru';
      cur.languageConfidence = 0.97;
      this.emit({ type: 'job:updated', job: { ...cur } });
      this.emit({
        type: 'job:log',
        jobId: job.id,
        entry: { id: `l2-${Date.now()}`, ts: new Date().toISOString(), level: 'stdout', message: opts.sampleLogs[1] ?? 'whisper_full: progress 58%' },
      });
    }, 650);

    const t2 = window.setTimeout(() => {
      const cur = this.jobs.find((j) => j.id === job.id);
      if (!cur || cur.status === 'cancelled') return;
      cur.status = 'completed';
      cur.phase = 'done';
      cur.progress = 100;
      cur.speedX = 0.82;
      cur.finishedAt = new Date().toISOString();
      cur.artifacts = opts.finalArtifacts;
      this.emit({ type: 'job:updated', job: { ...cur } });
    }, 1400);

    this.timers.push(t1, t2);
    return job;
  }

  async startTranscribe(req: TranscribeJobRequest): Promise<StudioJob> {
    const name = req.paths[0]?.split(/[\\/]/).pop() || 'import/';
    return this.spawnSimulatedJob({
      kind: 'transcribe',
      title: `Transcribe: ${name} [демо]`,
      inputPaths: req.paths,
      model: req.config.model,
      finalArtifacts: [
        { name: `${name}.txt`, path: 'export/audio_2026-11-26_15-58-04.txt', kind: 'txt' },
        { name: `${name}.srt`, path: 'export/audio_2026-11-26_15-58-04.srt', kind: 'srt' },
      ],
      sampleLogs: [
        `[демо] Извлечение аудио 16 кГц моно (модель ${req.config.model})`,
        `[демо] whisper-cli -l ${req.config.language} — 58%`,
      ],
    });
  }

  async startFfmpeg(req: FfmpegJobRequest): Promise<StudioJob> {
    return this.spawnSimulatedJob({
      kind: 'ffmpeg',
      title: `FFmpeg (${req.recipe}) [демо]`,
      inputPaths: req.inputPath ? [req.inputPath] : [],
      finalArtifacts: [],
      sampleLogs: [`[демо] Выполнение рецепта ${req.recipe}`, `[демо] frame=420 speed=3.4x`],
    });
  }

  async startWhisperUtil(req: WhisperUtilJobRequest): Promise<StudioJob> {
    return this.spawnSimulatedJob({
      kind: 'whisper-util',
      title: `${req.util} (${req.model}) [демо]`,
      inputPaths: [req.model],
      finalArtifacts: [],
      sampleLogs: [`[демо] Запуск ${req.util}`, `[демо] Итог encoder=11.8s decoder=11.1s total=24.4s`],
    });
  }

  async cancelJob(jobId: string): Promise<StudioJob> {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) throw new BridgeApiError('Задача не найдена', 404);
    job.status = 'cancelled';
    job.finishedAt = new Date().toISOString();
    this.emit({ type: 'job:updated', job: { ...job } });
    return { ...job };
  }

  subscribe(listener: StudioEventListener): () => void {
    this.listeners.add(listener);
    listener({ type: 'connection', status: 'connected' });
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }
}
