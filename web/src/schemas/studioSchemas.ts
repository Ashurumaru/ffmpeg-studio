import { z } from 'zod';
import type { TranscribeConfig, WhisperFormat } from '../types/studio';

export const WHISPER_FORMATS: readonly WhisperFormat[] = ['txt', 'srt', 'vtt', 'json', 'lrc', 'csv'] as const;

export const GLOSSARY_MAX_TOKENS = 224;
export const GLOSSARY_SOFT_CHARS = 500;

export interface WhisperModelMeta {
  filename: string;
  label: string;
  diskGb: string;
  ramGb: number;
  ramLabel: string;
  speedNote: string;
  accuracyNote: string;
  recommended?: boolean;
}

export const WHISPER_MODEL_CATALOG: WhisperModelMeta[] = [
  {
    filename: 'ggml-large-v3.bin',
    label: 'Large v3 (F16 эталон)',
    diskGb: '2.95 ГБ',
    ramGb: 3.9,
    ramLabel: '~3.9 ГБ ОЗУ',
    speedNote: '~0.7x на Ryzen 5500U',
    accuracyNote: 'Максимальная точность (основная)',
    recommended: true,
  },
  {
    filename: 'ggml-large-v3-q8_0.bin',
    label: 'Large v3 Q8_0',
    diskGb: '1.58 ГБ',
    ramGb: 2.3,
    ramLabel: '~2.3 ГБ ОЗУ',
    speedNote: '~0.75x (чуть быстрее)',
    accuracyNote: 'Отличие от полной ~3.8% слов',
  },
  {
    filename: 'ggml-large-v3-q5_0.bin',
    label: 'Large v3 Q5_0',
    diskGb: '1.03 ГБ',
    ramGb: 2.0,
    ramLabel: '~2.0 ГБ ОЗУ',
    speedNote: '~0.8x (+10% к скорости)',
    accuracyNote: 'Самая лёгкая, отличие ~23% слов',
  },
  {
    filename: 'ggml-large-v3-turbo.bin',
    label: 'Large v3 Turbo',
    diskGb: '1.55 ГБ',
    ramGb: 2.2,
    ramLabel: '~2.2 ГБ ОЗУ',
    speedNote: 'Быстрый 4-слойный декодер',
    accuracyNote: 'Почти как large-v3, но быстрее',
  },
  {
    filename: 'ggml-large-v3-turbo-q8_0.bin',
    label: 'Large v3 Turbo Q8_0',
    diskGb: '834 МБ',
    ramGb: 1.4,
    ramLabel: '~1.4 ГБ ОЗУ',
    speedNote: 'Высокая скорость на CPU',
    accuracyNote: 'Мягкое квантование turbo',
  },
  {
    filename: 'ggml-large-v3-turbo-q5_0.bin',
    label: 'Large v3 Turbo Q5_0',
    diskGb: '547 МБ',
    ramGb: 1.1,
    ramLabel: '~1.1 ГБ ОЗУ',
    speedNote: 'Максимально быстрая на ноутбуке',
    accuracyNote: 'Подходит для черновиков и stream',
  },
];

export const COMMON_LANGUAGES = [
  { code: 'auto', label: 'auto (автоопределение, +~17с на файл)' },
  { code: 'ru', label: 'ru (Русский)' },
  { code: 'en', label: 'en (English)' },
  { code: 'uk', label: 'uk (Українська)' },
  { code: 'de', label: 'de (Deutsch)' },
  { code: 'fr', label: 'fr (Français)' },
  { code: 'es', label: 'es (Español)' },
  { code: 'zh', label: 'zh (中文)' },
  { code: 'ja', label: 'ja (日本語)' },
] as const;

export const DEFAULT_TRANSCRIBE_CONFIG: TranscribeConfig = {
  model: 'ggml-large-v3.bin',
  language: 'auto',
  formats: ['txt', 'srt'],
  translate: false,
  prompt: '',
  threads: 0,
  noVad: false,
  vadThreshold: 0.5,
  vadMinSpeechMs: 250,
  vadMinSilenceMs: 100,
  vadSpeechPadMs: 30,
  useContext: false,
  carryInitialPrompt: false,
  whisperArgs: '',
  recurse: false,
  force: false,
  keepWav: false,
  outputDir: 'export',
  dialogue: {
    trackThem: 0,
    trackMe: 1,
    nameThem: 'Собеседник',
    nameMe: 'Я',
    leakThreshold: 0.8,
  },
};

export const dialogueConfigSchema = z
  .object({
    trackThem: z.number().int('Номер дорожки должен быть целым').min(0, 'Минимум 0').max(99, 'Максимум 99'),
    trackMe: z.number().int('Номер дорожки должен быть целым').min(0, 'Минимум 0').max(99, 'Максимум 99'),
    nameThem: z.string().trim().min(1, 'Укажите имя собеседника').max(48, 'Слишком длинное имя'),
    nameMe: z.string().trim().min(1, 'Укажите своё имя').max(48, 'Слишком длинное имя'),
    leakThreshold: z
      .number()
      .min(0, 'Порог протечки не может быть меньше 0')
      .max(1, 'Порог протечки не может быть больше 1'),
  })
  .refine((data) => data.trackThem !== data.trackMe, {
    message: 'TrackThem и TrackMe не могут указывать на одну и ту же дорожку',
    path: ['trackMe'],
  });

export const transcribeConfigSchema = z.object({
  model: z.string().trim().min(1, 'Выберите модель Whisper'),
  language: z.string().trim().min(1, 'Укажите код языка или auto'),
  formats: z
    .array(z.enum(['txt', 'srt', 'vtt', 'json', 'lrc', 'csv']))
    .min(1, 'Выберите хотя бы один формат вывода'),
  translate: z.boolean(),
  prompt: z.string().max(4000, 'Подсказка слишком длинная'),
  threads: z.number().int().min(0, 'От 0 (авто)').max(128, 'Не более 128 потоков'),
  noVad: z.boolean(),
  vadThreshold: z.number().min(0, 'Порог VAD 0..1').max(1, 'Порог VAD 0..1'),
  vadMinSpeechMs: z.number().int().min(0).max(10000),
  vadMinSilenceMs: z.number().int().min(0).max(10000),
  vadSpeechPadMs: z.number().int().min(0).max(2000),
  useContext: z.boolean(),
  carryInitialPrompt: z.boolean(),
  whisperArgs: z.string().max(1000),
  recurse: z.boolean(),
  force: z.boolean(),
  keepWav: z.boolean(),
  outputDir: z.string().trim().min(1, 'Укажите папку вывода'),
  dialogue: dialogueConfigSchema,
});

export const presetFormSchema = z.object({
  name: z.string().trim().min(2, 'Название от 2 символов').max(64, 'Не длиннее 64 символов'),
  description: z.string().trim().max(160, 'Описание до 160 символов').optional(),
  config: transcribeConfigSchema,
});

export interface PromptBudgetStats {
  activeLines: string[];
  combinedText: string;
  chars: number;
  estimatedTokens: number;
  overTokenLimit: boolean;
  overCharLimit: boolean;
  nearLimit: boolean;
}

/**
 * Estimates Whisper prompt tokens and character count matching scripts/transcribe.ps1 rules:
 * - Comment lines starting with # and empty lines are ignored
 * - Remaining lines are joined with ", "
 * - Whisper prompt limit is 224 tokens (~500 Cyrillic characters)
 */
export function estimateGlossaryPromptStats(rawContent: string, extraPrompt = ''): PromptBudgetStats {
  const activeLines = rawContent
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  const glossaryJoined = activeLines.join(', ');
  const combinedText = [extraPrompt.trim(), glossaryJoined].filter(Boolean).join(' ');
  const chars = combinedText.length;

  // Cyrillic BPE in Whisper uses ~2.23 chars/token (500 chars ≈ 224 tokens);
  // Latin/ASCII averages ~3.8 chars/token. Compute per-character weighted estimate.
  let tokenWeight = 0;
  for (const ch of combinedText) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x0400 && code <= 0x04ff) {
      tokenWeight += 224 / 500; // ~0.448 tokens per Cyrillic char
    } else if (/\s/.test(ch)) {
      tokenWeight += 0.15;
    } else if (code > 0x7f) {
      tokenWeight += 0.65;
    } else {
      tokenWeight += 0.28;
    }
  }
  const estimatedTokens = combinedText.length === 0 ? 0 : Math.max(1, Math.ceil(tokenWeight));

  return {
    activeLines,
    combinedText,
    chars,
    estimatedTokens,
    overTokenLimit: estimatedTokens > GLOSSARY_MAX_TOKENS,
    overCharLimit: chars > GLOSSARY_SOFT_CHARS,
    nearLimit: estimatedTokens >= 185 || chars >= 420,
  };
}

export const glossarySchema = z
  .string()
  .superRefine((content, ctx) => {
    const stats = estimateGlossaryPromptStats(content);
    if (stats.overTokenLimit) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Превышен лимит Whisper: ~${stats.estimatedTokens} / ${GLOSSARY_MAX_TOKENS} токенов (${stats.chars} симв.). Часть терминов будет обрезана.`,
      });
    }
  });

export const EXPERIMENTAL_WHISPER_FILTER_SCHEMA = z.object({
  inputPath: z.string().trim().min(1, 'Укажите входной файл'),
  model: z.string().trim().min(1, 'Укажите путь к модели'),
  language: z.string().trim().min(1),
  queue: z.number().int().min(1).max(120),
  use_gpu: z.literal(false),
  vad_model: z.string().optional(),
  vad_threshold: z.number().min(0).max(1),
  destination: z.string().trim().min(1, 'Укажите выходной файл результата'),
  format: z.enum(['text', 'srt', 'json']),
  max_len: z.number().int().min(0).max(500),
});

// Characters supported in Windows-1251 (ASCII + Cyrillic + CP1251 0x80..0x9F specials)
const CP1251_EXTRA = new Set(
  'ЂЃ‚ѓ„…†‡€‰Љ‹ЊЌЋЏђ‘’“”•–—\u0098™љ›њќћџ\u00a0ЎўЈ¤Ґ¦§Ё©Є«¬\u00ad®Ї°±Ііґµ¶·ё№є»јЅѕї'
);

export function checkCp1251Compatibility(text: string): { valid: boolean; unsupportedChars: string[] } {
  const unsupported = new Set<string>();
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const isAscii = code <= 0x7f;
    const isCyrillicBasic = code >= 0x0410 && code <= 0x044f; // А-я
    if (!isAscii && !isCyrillicBasic && !CP1251_EXTRA.has(ch)) {
      unsupported.add(ch);
    }
  }
  return {
    valid: unsupported.size === 0,
    unsupportedChars: Array.from(unsupported),
  };
}

export function isAntiLoopProtectionActive(config: Pick<TranscribeConfig, 'useContext' | 'prompt'>): boolean {
  return !config.useContext && config.prompt.trim().length === 0;
}

export function buildWhisperArgsPreview(config: TranscribeConfig): string {
  const parts: string[] = [];
  parts.push(`-m models\\${config.model}`);
  parts.push(`-l ${config.language}`);
  parts.push(`-t ${config.threads}`);
  if (config.translate) parts.push('-tr');
  if (isAntiLoopProtectionActive(config)) {
    parts.push('-mc 0');
  }
  if (config.prompt.trim()) {
    parts.push(`--prompt "${config.prompt.trim()}"`);
    if (config.carryInitialPrompt) parts.push('--carry-initial-prompt');
  }
  if (!config.noVad) {
    parts.push('--vad -vm models\\ggml-silero-v6.2.0.bin');
    if (config.vadThreshold !== 0.5) parts.push(`-vt ${config.vadThreshold}`);
    if (config.vadMinSpeechMs !== 250) parts.push(`-vspd ${config.vadMinSpeechMs}`);
    if (config.vadMinSilenceMs !== 100) parts.push(`-vsd ${config.vadMinSilenceMs}`);
    if (config.vadSpeechPadMs !== 30) parts.push(`-vp ${config.vadSpeechPadMs}`);
  }
  for (const fmt of config.formats) {
    const map: Record<WhisperFormat, string> = {
      txt: '-otxt',
      srt: '-osrt',
      vtt: '-ovtt',
      json: '-oj',
      lrc: '-olrc',
      csv: '-ocsv',
    };
    parts.push(map[fmt]);
  }
  if (config.whisperArgs.trim()) {
    parts.push(config.whisperArgs.trim());
  }
  return parts.join(' ');
}
