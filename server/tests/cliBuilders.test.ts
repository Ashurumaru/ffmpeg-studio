import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TranscribeJobSchema, FfmpegJobSchema } from '../src/schemas.js';
import {
  buildFfmpegArgs,
  buildTranscribePs1Args,
  buildWhisperCliArgs,
} from '../src/utils/cliBuilders.js';
import { encodeUtf8AsAnsiArgument, splitCliArgs } from '../src/utils/encoding.js';
import { resolveOutputDir } from '../src/utils/paths.js';

describe('encoding and CLI argument builders', () => {
  it('resolves relative outputDir from the tool root', () => {
    const rootDir = path.resolve('/repo/ffmpeg');
    expect(resolveOutputDir('export', rootDir)).toBe(path.resolve(rootDir, 'export'));
  });

  it('preserves an absolute outputDir unchanged', () => {
    const rootDir = path.resolve('/repo/ffmpeg');
    const absoluteOutputDir = path.resolve('/media/custom-export');
    expect(resolveOutputDir(absoluteOutputDir, rootDir)).toBe(absoluteOutputDir);
  });

  it('encodes UTF-8 prompt bytes into windows-1251 string round-trippable back to UTF-8', () => {
    const prompt = 'Иван Петров, руминация, FFmpeg.';
    const ansi = encodeUtf8AsAnsiArgument(prompt, 'windows-1251');
    // Verify it is different from raw UTF-16 Cyrillic and preserves byte count
    expect(ansi).not.toBe(prompt);
    expect(ansi.length).toBe(Buffer.from(prompt, 'utf8').length);
  });

  it('splits whisperArgs safely without invoking shell', () => {
    expect(splitCliArgs(`-ml 60 -sow --suppress-regex "foo bar" -vt 0.6`)).toEqual([
      '-ml',
      '60',
      '-sow',
      '--suppress-regex',
      'foo bar',
      '-vt',
      '0.6',
    ]);
  });

  it('builds whisper-cli args with -mc 0 when no prompt/context, and -pp enabled', () => {
    const rootDir = path.resolve('/repo/ffmpeg');
    const args = buildWhisperCliArgs({
      modelPath: path.join(rootDir, 'models', 'ggml-large-v3.bin'),
      inputRelWav: 'temp/job-1.wav',
      outputRelPrefix: 'temp/job-1',
      language: 'ru',
      threads: 6,
      translate: false,
      useContext: false,
      vadPath: path.join(rootDir, 'models', 'ggml-silero-v6.2.0.bin'),
      formats: ['txt', 'srt'],
      whisperArgs: '-ml 60 -sow',
      rootDir,
    });

    expect(args).toContain('-pp');
    expect(args).toContain('-mc');
    expect(args).toContain('0');
    expect(args).toContain('-otxt');
    expect(args).toContain('-osrt');
    expect(args).toContain('--vad');
    expect(args).toContain('-ml');
    expect(args).toContain('60');
    expect(args).toContain('-sow');
    expect(args).not.toContain('--prompt');
  });

  it('omits -mc 0 and encodes --prompt when prompt is supplied in dialogue mode', () => {
    const rootDir = path.resolve('/repo/ffmpeg');
    const args = buildWhisperCliArgs({
      modelPath: path.join(rootDir, 'models', 'ggml-large-v3.bin'),
      inputRelWav: 'temp/job-2.them.wav',
      outputRelPrefix: 'temp/job-2.them',
      language: 'ru',
      threads: 4,
      translate: false,
      prompt: 'руминация, гиперанализ',
      useContext: false,
      vadPath: path.join(rootDir, 'models', 'ggml-silero-v6.2.0.bin'),
      formats: ['srt'],
      dialogueMode: true,
      carryInitialPrompt: true,
      rootDir,
    });

    expect(args).toContain('-ojf');
    expect(args).toContain('--vad-max-speech-duration-s');
    expect(args).toContain('20');
    expect(args).toContain('--prompt');
    expect(args).toContain('--carry-initial-prompt');
    expect(args).not.toContain('-mc');
  });

  it('builds transcribe.ps1 args correctly', () => {
    const parsed = TranscribeJobSchema.parse({
      paths: ['import/call.mkv'],
      language: 'ru',
      formats: ['txt', 'srt', 'vtt'],
      force: true,
      trackThem: 1,
      trackMe: 0,
      leakThreshold: 0.75,
    });
    const args = buildTranscribePs1Args(parsed, 'scripts/transcribe.ps1');
    expect(args).toEqual([
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      'scripts/transcribe.ps1',
      '-Path',
      'import/call.mkv',
      '-Language',
      'ru',
      '-Formats',
      'txt,srt,vtt',
      '-Model',
      'ggml-large-v3.bin',
      '-Threads',
      '0',
      '-Force',
      '-TrackThem',
      '1',
      '-TrackMe',
      '0',
      '-NameThem',
      'Собеседник',
      '-NameMe',
      'Я',
      '-LeakThreshold',
      '0.75',
    ]);
  });

  it('builds ffmpeg-whisper filter args with use_gpu=false by default', () => {
    const rootDir = path.resolve('/repo/ffmpeg');
    const parsed = FfmpegJobSchema.parse({
      recipe: 'ffmpeg-whisper',
      inputPath: 'import/test.ogg',
      whisperModel: 'ggml-large-v3-q5_0.bin',
      whisperLanguage: 'ru',
      whisperVadModel: 'ggml-silero-v6.2.0.bin',
    });

    const { args, outputPath } = buildFfmpegArgs(parsed, {
      rootDir,
      exportDir: path.join(rootDir, 'export'),
      modelsDir: path.join(rootDir, 'models'),
    });

    expect(outputPath).toContain('test.ffmpeg_whisper.srt');
    const afIdx = args.indexOf('-af');
    expect(afIdx).toBeGreaterThan(-1);
    const filter = args[afIdx + 1];
    expect(filter).toContain('use_gpu=false');
    expect(filter).toContain('model=models/ggml-large-v3-q5_0.bin');
    expect(filter).toContain('vad_model=models/ggml-silero-v6.2.0.bin');
  });

  it('builds ffmpeg clean-speech and trim args with -progress pipe:1', () => {
    const rootDir = path.resolve('/repo/ffmpeg');
    const parsed = FfmpegJobSchema.parse({
      recipe: 'clean-speech',
      inputPath: 'import/noisy.m4a',
      audioTrack: 1,
    });
    const { args } = buildFfmpegArgs(parsed, {
      rootDir,
      exportDir: path.join(rootDir, 'export'),
      modelsDir: path.join(rootDir, 'models'),
    });

    expect(args).toContain('-progress');
    expect(args).toContain('pipe:1');
    expect(args).toContain('0:a:1');
    expect(args).toContain('highpass=f=100,lowpass=f=8000,afftdn=nf=-25');
  });
});
