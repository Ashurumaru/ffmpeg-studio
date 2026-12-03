import { z } from 'zod';

export const OutputFormatEnum = z.enum(['txt', 'srt', 'vtt', 'json', 'lrc', 'csv']);

export const TranscribeJobSchema = z
  .object({
    paths: z.array(z.string().min(1)).optional(),
    outputDir: z.string().min(1).optional(),
    language: z.string().min(1).default('auto'),
    formats: z
      .array(OutputFormatEnum)
      .min(1, 'At least one output format is required')
      .default(['txt', 'srt']),
    translate: z.boolean().default(false),
    prompt: z.string().optional(),
    model: z.string().min(1).default('ggml-large-v3.bin'),
    threads: z.number().int().min(0).max(256).default(0),
    noVad: z.boolean().default(false),
    useContext: z.boolean().default(false),
    recurse: z.boolean().default(false),
    force: z.boolean().default(false),
    keepWav: z.boolean().default(false),
    whisperArgs: z.string().optional(),
    trackThem: z.number().int().min(0).max(99).default(0),
    trackMe: z.number().int().min(0).max(99).default(1),
    nameThem: z.string().min(1).default('Собеседник'),
    nameMe: z.string().min(1).default('Я'),
    leakThreshold: z.number().min(0).max(1).default(0.8),
    mode: z.enum(['auto', 'single', 'dialogue']).default('auto'),
    engine: z.enum(['native', 'ps1']).default('native'),
  })
  .refine((data) => data.trackThem !== data.trackMe, {
    message: 'trackThem and trackMe must point to different audio tracks',
    path: ['trackMe'],
  });

export type TranscribeJobInput = z.infer<typeof TranscribeJobSchema>;

export const FfmpegRecipeEnum = z.enum([
  'extract-audio',
  'clean-speech',
  'loudnorm',
  'trim',
  'compress-h264',
  'compress-h265',
  'scale',
  'embed-subtitles',
  'burn-subtitles',
  'concat',
  'segment',
  'replace-audio',
  'thumbnail',
  'ffmpeg-whisper',
  'custom',
]);

export const FfmpegJobSchema = z
  .object({
    recipe: FfmpegRecipeEnum,
    inputPath: z.string().min(1).optional(),
    secondaryInputPath: z.string().min(1).optional(),
    concatPaths: z.array(z.string().min(1)).optional(),
    outputPath: z.string().min(1).optional(),
    audioTrack: z.number().int().min(0).max(99).default(0),
    audioCodec: z.enum(['copy', 'mp3', 'aac', 'wav16k']).default('wav16k'),
    startTime: z.string().optional(),
    endTime: z.string().optional(),
    exactCut: z.boolean().default(false),
    crf: z.number().int().min(0).max(51).optional(),
    preset: z
      .enum(['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower'])
      .optional(),
    width: z.number().int().min(-2).max(7680).optional(),
    height: z.number().int().min(-2).max(4320).optional(),
    segmentTime: z.number().int().min(1).max(86400).optional(),
    subtitleLang: z.string().min(1).max(16).optional(),
    forceStyle: z.string().optional(),
    whisperModel: z.string().min(1).default('ggml-large-v3.bin'),
    whisperLanguage: z.string().min(1).default('ru'),
    whisperTranslate: z.boolean().default(false),
    whisperQueue: z.number().int().min(1).max(120).default(30),
    whisperUseGpu: z.boolean().default(false),
    whisperVadModel: z.string().optional(),
    whisperFormat: z.enum(['text', 'srt', 'json']).default('srt'),
    whisperMaxLen: z.number().int().min(0).max(1000).default(0),
    customArgs: z.array(z.string()).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.recipe === 'custom') {
      if (!data.customArgs || data.customArgs.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'customArgs must be non-empty for custom recipe',
          path: ['customArgs'],
        });
      }
      return;
    }
    if (data.recipe === 'concat') {
      if (!data.concatPaths || data.concatPaths.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'concat requires at least 2 concatPaths',
          path: ['concatPaths'],
        });
      }
      return;
    }
    if (!data.inputPath) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'inputPath is required for this recipe',
        path: ['inputPath'],
      });
    }
    if (
      (data.recipe === 'embed-subtitles' ||
        data.recipe === 'burn-subtitles' ||
        data.recipe === 'replace-audio') &&
      !data.secondaryInputPath
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'secondaryInputPath is required for this recipe',
        path: ['secondaryInputPath'],
      });
    }
  });

export type FfmpegJobInput = z.infer<typeof FfmpegJobSchema>;

export const WhisperUtilJobSchema = z
  .object({
    util: z.enum(['quantize', 'bench', 'vad-segments']),
    model: z.string().min(1).optional(),
    outputModel: z.string().min(1).optional(),
    quantType: z
      .enum(['q2_k', 'q3_k', 'q4_0', 'q4_1', 'q4_k', 'q5_0', 'q5_1', 'q5_k', 'q6_k', 'q8_0'])
      .optional(),
    threads: z.number().int().min(1).max(256).optional(),
    what: z.number().int().min(0).max(2).optional(),
    noGpu: z.boolean().default(true),
    inputPath: z.string().min(1).optional(),
    vadModel: z.string().min(1).optional(),
    vadThreshold: z.number().min(0).max(1).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.util === 'quantize') {
      if (!data.model || !data.outputModel || !data.quantType) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'quantize requires model, outputModel, and quantType',
        });
      }
    } else if (data.util === 'vad-segments' && !data.inputPath) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'vad-segments requires inputPath',
        path: ['inputPath'],
      });
    }
  });

export type WhisperUtilJobInput = z.infer<typeof WhisperUtilJobSchema>;

export const EnvSetupSchema = z.object({
  whisperVariant: z.enum(['cpu', 'blas', 'cuda12', 'cuda11']).default('blas'),
  whisperRelease: z.string().min(1).default('latest'),
  ffmpegBuild: z.enum(['full', 'essentials']).default('full'),
  model: z.string().default('ggml-large-v3.bin'),
  vadModel: z.string().default('ggml-silero-v6.2.0.bin'),
  skipFfmpeg: z.boolean().default(false),
  skipWhisper: z.boolean().default(false),
  skipModels: z.boolean().default(false),
  force: z.boolean().default(false),
});

export type EnvSetupInput = z.infer<typeof EnvSetupSchema>;

export const FfprobeSchema = z.object({
  path: z.string().min(1),
});

export const FfplaySchema = z.object({
  path: z.string().min(1),
  audioTrack: z.number().int().min(0).max(99).optional(),
});

export const ArtifactSaveSchema = z.object({
  path: z.string().min(1),
  content: z.string(),
});

export const GlossaryPutSchema = z.object({
  content: z.string(),
});

export const DialogueInspectSchema = z
  .object({
    logPath: z.string().min(1).optional(),
    basePath: z.string().min(1).optional(),
    dialogueTxtPath: z.string().min(1).optional(),
  })
  .refine((d) => Boolean(d.logPath || d.basePath || d.dialogueTxtPath), {
    message: 'One of logPath, basePath, or dialogueTxtPath is required',
  });

export const PresetCreateSchema = z.object({
  id: z.string().min(1).max(80).optional(),
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  params: z.record(z.unknown()),
});
