import { describe, expect, it } from 'vitest';
import {
  FfmpegJobSchema,
  TranscribeJobSchema,
  WhisperUtilJobSchema,
} from '../src/schemas.js';

describe('Zod validation schemas', () => {
  it('rejects equal trackThem and trackMe', () => {
    const res = TranscribeJobSchema.safeParse({
      trackThem: 1,
      trackMe: 1,
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues[0].message).toContain('different');
    }
  });

  it('rejects leakThreshold outside [0, 1]', () => {
    expect(TranscribeJobSchema.safeParse({ leakThreshold: -0.1 }).success).toBe(false);
    expect(TranscribeJobSchema.safeParse({ leakThreshold: 1.05 }).success).toBe(false);
    expect(TranscribeJobSchema.safeParse({ leakThreshold: 0.8 }).success).toBe(true);
  });

  it('rejects empty formats list or out-of-range track numbers', () => {
    expect(TranscribeJobSchema.safeParse({ formats: [] }).success).toBe(false);
    expect(TranscribeJobSchema.safeParse({ trackThem: 100 }).success).toBe(false);
  });

  it('requires inputPath / secondaryInputPath for specific ffmpeg recipes', () => {
    expect(FfmpegJobSchema.safeParse({ recipe: 'trim' }).success).toBe(false);
    expect(
      FfmpegJobSchema.safeParse({ recipe: 'embed-subtitles', inputPath: 'a.mp4' }).success,
    ).toBe(false);
    expect(
      FfmpegJobSchema.safeParse({
        recipe: 'embed-subtitles',
        inputPath: 'a.mp4',
        secondaryInputPath: 'a.srt',
      }).success,
    ).toBe(true);
  });

  it('defaults ffmpeg-whisper whisperUseGpu to false', () => {
    const parsed = FfmpegJobSchema.parse({
      recipe: 'ffmpeg-whisper',
      inputPath: 'a.ogg',
    });
    expect(parsed.whisperUseGpu).toBe(false);
  });

  it('validates whisper-util parameters per util type', () => {
    expect(WhisperUtilJobSchema.safeParse({ util: 'quantize' }).success).toBe(false);
    expect(
      WhisperUtilJobSchema.safeParse({
        util: 'quantize',
        model: 'ggml-large-v3.bin',
        outputModel: 'ggml-large-v3-q5_0.bin',
        quantType: 'q5_0',
      }).success,
    ).toBe(true);
    expect(WhisperUtilJobSchema.safeParse({ util: 'vad-segments' }).success).toBe(false);
  });
});
