import os from 'node:os';
import path from 'node:path';
import type {
  EnvSetupInput,
  FfmpegJobInput,
  TranscribeJobInput,
  WhisperUtilJobInput,
} from '../schemas.js';
import { convertToAnsiArgument, splitCliArgs } from './encoding.js';
import { getToolPath } from './paths.js';

export const FORMAT_FLAGS: Record<string, string> = {
  txt: '-otxt',
  srt: '-osrt',
  vtt: '-ovtt',
  json: '-oj',
  lrc: '-olrc',
  csv: '-ocsv',
};

export interface WhisperCliArgsOptions {
  modelPath: string;
  inputRelWav: string;
  outputRelPrefix: string;
  language: string;
  threads: number;
  translate: boolean;
  prompt?: string;
  useContext: boolean;
  vadPath?: string | null;
  formats: string[];
  whisperArgs?: string;
  dialogueMode?: boolean;
  carryInitialPrompt?: boolean;
  rootDir: string;
  printProgress?: boolean;
}

/**
 * Builds argument array for direct `whisper-cli.exe` execution with `-pp` progress,
 * relative paths inside `rootDir`, and cp1251-encoded `--prompt`.
 */
export function buildWhisperCliArgs(opts: WhisperCliArgsOptions): string[] {
  const threads = opts.threads > 0 ? opts.threads : os.cpus().length;
  const args: string[] = [
    '-m',
    getToolPath(opts.modelPath, opts.rootDir),
    '-f',
    opts.inputRelWav,
    '-of',
    opts.outputRelPrefix,
    '-l',
    opts.language,
    '-t',
    String(threads),
  ];

  if (opts.printProgress !== false) {
    args.push('-pp');
  }

  if (opts.dialogueMode) {
    args.push('-ojf', '-osrt', '-ml', '180', '-sow', '-bo', '5', '-bs', '5');
  } else {
    for (const fmt of opts.formats) {
      const flag = FORMAT_FLAGS[fmt];
      if (flag) args.push(flag);
    }
  }

  if (opts.translate) {
    args.push('-tr');
  }

  if (opts.prompt && opts.prompt.trim()) {
    args.push('--prompt', convertToAnsiArgument(opts.prompt.trim()));
    if (opts.dialogueMode && opts.carryInitialPrompt) {
      args.push('--carry-initial-prompt');
    }
  }

  if (!(opts.useContext || (opts.prompt && opts.prompt.trim()))) {
    args.push('-mc', '0');
  }

  if (opts.vadPath) {
    args.push('--vad', '-vm', getToolPath(opts.vadPath, opts.rootDir));
    if (opts.dialogueMode) {
      args.push('--vad-max-speech-duration-s', '20');
    }
  }

  if (opts.whisperArgs) {
    args.push(...splitCliArgs(opts.whisperArgs));
  }

  return args;
}

/**
 * Builds argument array for `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/transcribe.ps1 ...`.
 */
export function buildTranscribePs1Args(
  input: TranscribeJobInput,
  scriptPath: string,
): string[] {
  const args: string[] = [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    scriptPath,
  ];

  if (input.paths && input.paths.length > 0) {
    args.push('-Path', ...input.paths);
  }
  if (input.outputDir) {
    args.push('-OutputDir', input.outputDir);
  }
  args.push('-Language', input.language);
  args.push('-Formats', input.formats.join(','));
  if (input.translate) args.push('-Translate');
  if (input.prompt) args.push('-Prompt', input.prompt);
  args.push('-Model', input.model);
  args.push('-Threads', String(input.threads));
  if (input.noVad) args.push('-NoVad');
  if (input.useContext) args.push('-UseContext');
  if (input.recurse) args.push('-Recurse');
  if (input.force) args.push('-Force');
  if (input.keepWav) args.push('-KeepWav');
  if (input.whisperArgs) args.push('-WhisperArgs', input.whisperArgs);
  args.push('-TrackThem', String(input.trackThem));
  args.push('-TrackMe', String(input.trackMe));
  args.push('-NameThem', input.nameThem);
  args.push('-NameMe', input.nameMe);
  args.push('-LeakThreshold', String(input.leakThreshold));

  return args;
}

/**
 * Escapes paths for FFmpeg filter graphs (like `whisper=model=...` or `subtitles='...'`).
 */
export function toFfmpegFilterPath(p: string, rootDir: string): string {
  const rel = getToolPath(p, rootDir).replace(/\\/g, '/');
  // In FFmpeg filter syntax, ':' and "'" must be escaped if present (e.g. drive letters C\:/...)
  return rel.replace(/:/g, '\\:').replace(/'/g, "\\'");
}

/**
 * Derives default output path when caller omits `outputPath`.
 */
export function deriveDefaultFfmpegOutput(input: FfmpegJobInput, exportDir: string): string {
  if (input.outputPath) return input.outputPath;
  if (input.recipe === 'concat' && input.concatPaths?.length) {
    const first = input.concatPaths[0];
    const ext = path.extname(first) || '.mp4';
    return path.join(exportDir, `${path.basename(first, ext)}_joined${ext}`);
  }
  const src = input.inputPath ?? 'output.mp4';
  const ext = path.extname(src) || '.mp4';
  const base = path.basename(src, ext);

  switch (input.recipe) {
    case 'extract-audio': {
      const outExt =
        input.audioCodec === 'mp3'
          ? '.mp3'
          : input.audioCodec === 'aac'
            ? '.m4a'
            : input.audioCodec === 'copy'
              ? '.m4a'
              : '.wav';
      return path.join(exportDir, `${base}_audio${outExt}`);
    }
    case 'clean-speech':
      return path.join(exportDir, `${base}_clean.wav`);
    case 'loudnorm':
      return path.join(exportDir, `${base}_normalized.wav`);
    case 'trim':
      return path.join(exportDir, `${base}_trim${ext}`);
    case 'compress-h264':
      return path.join(exportDir, `${base}_h264.mp4`);
    case 'compress-h265':
      return path.join(exportDir, `${base}_hevc.mp4`);
    case 'scale':
      return path.join(exportDir, `${base}_${input.height ?? 720}p.mp4`);
    case 'embed-subtitles':
      return path.join(exportDir, `${base}_subs${ext === '.mkv' ? '.mkv' : '.mp4'}`);
    case 'burn-subtitles':
      return path.join(exportDir, `${base}_burned.mp4`);
    case 'segment':
      return path.join(exportDir, `${base}_part_%03d${ext}`);
    case 'replace-audio':
      return path.join(exportDir, `${base}_new_audio.mp4`);
    case 'thumbnail':
      return path.join(exportDir, `${base}_preview.jpg`);
    case 'ffmpeg-whisper': {
      const fext = input.whisperFormat === 'text' ? '.txt' : `.${input.whisperFormat}`;
      return path.join(exportDir, `${base}.ffmpeg_whisper${fext}`);
    }
    default:
      return path.join(exportDir, `${base}_out${ext}`);
  }
}

/**
 * Builds CLI argument array for `ffmpeg.exe` with `-hide_banner -nostdin -progress pipe:1`.
 */
export function buildFfmpegArgs(
  input: FfmpegJobInput,
  opts: {
    rootDir: string;
    exportDir: string;
    concatListPath?: string;
    modelsDir: string;
  },
): { args: string[]; outputPath: string } {
  const outputPath = deriveDefaultFfmpegOutput(input, opts.exportDir);
  const basePrefix = ['-hide_banner', '-nostdin', '-loglevel', 'warning', '-progress', 'pipe:1', '-y'];

  if (input.recipe === 'custom') {
    return {
      args: ['-hide_banner', '-nostdin', '-progress', 'pipe:1', ...(input.customArgs ?? [])],
      outputPath,
    };
  }

  const src = input.inputPath!;

  switch (input.recipe) {
    case 'extract-audio': {
      const codecArgs =
        input.audioCodec === 'copy'
          ? ['-c:a', 'copy']
          : input.audioCodec === 'mp3'
            ? ['-c:a', 'libmp3lame', '-q:a', '2']
            : input.audioCodec === 'aac'
              ? ['-c:a', 'aac', '-b:a', '192k']
              : ['-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le'];
      return {
        args: [...basePrefix, '-i', src, '-vn', '-map', `0:a:${input.audioTrack}`, ...codecArgs, outputPath],
        outputPath,
      };
    }

    case 'clean-speech':
      return {
        args: [
          ...basePrefix,
          '-i',
          src,
          '-vn',
          '-map',
          `0:a:${input.audioTrack}`,
          '-af',
          'highpass=f=100,lowpass=f=8000,afftdn=nf=-25',
          '-ac',
          '1',
          '-ar',
          '16000',
          '-c:a',
          'pcm_s16le',
          outputPath,
        ],
        outputPath,
      };

    case 'loudnorm':
      return {
        args: [
          ...basePrefix,
          '-i',
          src,
          '-vn',
          '-map',
          `0:a:${input.audioTrack}`,
          '-af',
          'loudnorm=I=-16:TP=-1.5:LRA=11',
          '-ac',
          '1',
          '-ar',
          '16000',
          '-c:a',
          'pcm_s16le',
          outputPath,
        ],
        outputPath,
      };

    case 'trim': {
      const trimArgs: string[] = [...basePrefix];
      if (input.startTime) trimArgs.push('-ss', input.startTime);
      if (input.endTime) trimArgs.push('-to', input.endTime);
      trimArgs.push('-i', src);
      if (input.exactCut) {
        trimArgs.push('-c:v', 'libx264', '-crf', String(input.crf ?? 20), '-c:a', 'aac');
      } else {
        trimArgs.push('-c', 'copy');
      }
      trimArgs.push(outputPath);
      return { args: trimArgs, outputPath };
    }

    case 'compress-h264':
      return {
        args: [
          ...basePrefix,
          '-i',
          src,
          '-c:v',
          'libx264',
          '-preset',
          input.preset ?? 'slow',
          '-crf',
          String(input.crf ?? 23),
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          outputPath,
        ],
        outputPath,
      };

    case 'compress-h265':
      return {
        args: [
          ...basePrefix,
          '-i',
          src,
          '-c:v',
          'libx265',
          '-preset',
          input.preset ?? 'medium',
          '-crf',
          String(input.crf ?? 26),
          '-c:a',
          'copy',
          outputPath,
        ],
        outputPath,
      };

    case 'scale': {
      const w = input.width ?? -2;
      const h = input.height ?? 720;
      return {
        args: [
          ...basePrefix,
          '-i',
          src,
          '-vf',
          `scale=${w}:${h}`,
          '-c:v',
          'libx264',
          '-crf',
          String(input.crf ?? 23),
          '-c:a',
          'copy',
          outputPath,
        ],
        outputPath,
      };
    }

    case 'embed-subtitles': {
      const lang = input.subtitleLang ?? 'rus';
      const isMp4 = outputPath.toLowerCase().endsWith('.mp4');
      const args = [...basePrefix, '-i', src, '-i', input.secondaryInputPath!, '-map', '0', '-map', '1', '-c', 'copy'];
      if (isMp4) args.push('-c:s', 'mov_text');
      args.push(`-metadata:s:s:0`, `language=${lang}`, outputPath);
      return { args, outputPath };
    }

    case 'burn-subtitles': {
      const subPath = toFfmpegFilterPath(input.secondaryInputPath!, opts.rootDir);
      const style = input.forceStyle ?? 'FontSize=22';
      return {
        args: [
          ...basePrefix,
          '-i',
          src,
          '-vf',
          `subtitles='${subPath}':force_style='${style}'`,
          '-c:a',
          'copy',
          outputPath,
        ],
        outputPath,
      };
    }

    case 'concat':
      return {
        args: [
          ...basePrefix,
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          opts.concatListPath ?? 'temp/concat.txt',
          '-c',
          'copy',
          outputPath,
        ],
        outputPath,
      };

    case 'segment':
      return {
        args: [
          ...basePrefix,
          '-i',
          src,
          '-f',
          'segment',
          '-segment_time',
          String(input.segmentTime ?? 600),
          '-c',
          'copy',
          outputPath,
        ],
        outputPath,
      };

    case 'replace-audio':
      return {
        args: [
          ...basePrefix,
          '-i',
          src,
          '-i',
          input.secondaryInputPath!,
          '-map',
          '0:v',
          '-map',
          '1:a',
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-shortest',
          outputPath,
        ],
        outputPath,
      };

    case 'thumbnail':
      return {
        args: [
          ...basePrefix,
          '-ss',
          input.startTime ?? '10',
          '-i',
          src,
          '-frames:v',
          '1',
          outputPath,
        ],
        outputPath,
      };

    case 'ffmpeg-whisper': {
      const modelFull = path.isAbsolute(input.whisperModel)
        ? input.whisperModel
        : path.join(opts.modelsDir, input.whisperModel);
      const filterParts = [
        `model=${toFfmpegFilterPath(modelFull, opts.rootDir)}`,
        `language=${input.whisperLanguage}`,
        `queue=${input.whisperQueue}`,
        `use_gpu=${input.whisperUseGpu ? 'true' : 'false'}`,
        `destination=${toFfmpegFilterPath(outputPath, opts.rootDir)}`,
        `format=${input.whisperFormat}`,
      ];
      if (input.whisperTranslate) {
        filterParts.push('translate=true');
      }
      if (input.whisperMaxLen > 0) {
        filterParts.push(`max_len=${input.whisperMaxLen}`);
      }
      if (input.whisperVadModel) {
        const vadFull = path.isAbsolute(input.whisperVadModel)
          ? input.whisperVadModel
          : path.join(opts.modelsDir, input.whisperVadModel);
        filterParts.push(`vad_model=${toFfmpegFilterPath(vadFull, opts.rootDir)}`);
      }
      return {
        args: [
          ...basePrefix,
          '-i',
          src,
          '-vn',
          '-af',
          `whisper=${filterParts.join(':')}`,
          '-f',
          'null',
          '-',
        ],
        outputPath,
      };
    }
  }
}

export function buildEnvSetupArgs(input: EnvSetupInput, scriptPath: string): string[] {
  const args = [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    scriptPath,
    '-WhisperVariant',
    input.whisperVariant,
    '-WhisperRelease',
    input.whisperRelease,
    '-FFmpegBuild',
    input.ffmpegBuild,
    '-Model',
    input.model,
    '-VadModel',
    input.vadModel,
  ];
  if (input.skipFfmpeg) args.push('-SkipFFmpeg');
  if (input.skipWhisper) args.push('-SkipWhisper');
  if (input.skipModels) args.push('-SkipModels');
  if (input.force) args.push('-Force');
  return args;
}

export function buildWhisperUtilArgs(
  input: WhisperUtilJobInput,
  opts: { rootDir: string; modelsDir: string },
): string[] {
  const resolveModel = (m: string) =>
    path.isAbsolute(m) ? getToolPath(m, opts.rootDir) : getToolPath(path.join(opts.modelsDir, m), opts.rootDir);

  if (input.util === 'quantize') {
    if (!input.model || !input.outputModel || !input.quantType) {
      throw new Error('quantize requires model, outputModel, and quantType');
    }
    return [resolveModel(input.model), resolveModel(input.outputModel), input.quantType];
  }

  if (input.util === 'bench') {
    const args: string[] = [];
    if (input.model) args.push('-m', resolveModel(input.model));
    if (input.threads) args.push('-t', String(input.threads));
    if (input.what !== undefined) args.push('-w', String(input.what));
    if (input.noGpu) args.push('-ng');
    return args;
  }

  // vad-segments
  if (!input.inputPath) {
    throw new Error('vad-segments requires inputPath');
  }
  const args: string[] = ['-f', getToolPath(input.inputPath, opts.rootDir)];
  if (input.vadModel) args.push('-vm', resolveModel(input.vadModel));
  if (input.vadThreshold !== undefined) args.push('-vt', String(input.vadThreshold));
  if (input.threads) args.push('-t', String(input.threads));
  if (!input.noGpu) args.push('-ug');
  return args;
}
