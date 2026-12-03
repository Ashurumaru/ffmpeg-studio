import { describe, expect, it } from 'vitest';
import {
  parseCheckPs1Output,
  parseFfmpegProgressLine,
  parseGlossaryContent,
  parseWhisperDetectedLanguage,
  parseWhisperProgressLine,
} from '../src/utils/parsers.js';

describe('CLI output parsers', () => {
  it('parses real check.ps1 output into structured JSON', () => {
    const sample = `
Проверка окружения: C:\\tools\\ffmpeg
  [info] процессор       AMD Ryzen 5 5500U with Radeon Graphics, ядер: 6, потоков: 12
  [ OK ] ffmpeg          9.0.1-full_build-www.gyan.dev
  [ OK ] фильтр whisper  есть: ffmpeg -af whisper=...
  [ OK ] ffprobe         есть
  [ OK ] whisper-cli     1.9.4, бэкенд: BLAS (ggml-blas), CPU (ggml-cpu-haswell)
  [info] сборка          whisper.cpp v1.9.4 (сборка b5130); вариант: blas (whisper-blas-bin-x64.zip)
  [ OK ] модель          ggml-large-v3.bin (2\u00A0952 МБ)
  [ OK ] VAD-модель      ggml-silero-v6.2.0.bin
  [ OK ] папка import    C:\\tools\\ffmpeg\\import (файлов: 3)
  [ OK ] папка export    C:\\tools\\ffmpeg\\export (файлов: 17)

Всё готово. Положите файлы в import и запустите transcribe.cmd
`;

    const result = parseCheckPs1Output(sample, 0, [
      {
        name: 'ggml-large-v3.bin',
        path: 'C:\\tools\\ffmpeg\\models\\ggml-large-v3.bin',
        sizeBytes: 3095033483,
        sizeMb: 2952,
        isPrimary: true,
      },
    ]);

    expect(result.ok).toBe(true);
    expect(result.cpu).toEqual({
      name: 'AMD Ryzen 5 5500U with Radeon Graphics',
      cores: 6,
      threads: 12,
      raw: 'AMD Ryzen 5 5500U with Radeon Graphics, ядер: 6, потоков: 12',
    });
    expect(result.ffmpeg.ok).toBe(true);
    expect(result.ffmpeg.version).toBe('9.0.1-full_build-www.gyan.dev');
    expect(result.ffmpeg.hasWhisperFilter).toBe(true);
    expect(result.ffprobe.ok).toBe(true);
    expect(result.whisperCli.ok).toBe(true);
    expect(result.whisperCli.version).toBe('1.9.4');
    expect(result.whisperCli.backends).toEqual(['BLAS (ggml-blas)', 'CPU (ggml-cpu-haswell)']);
    expect(result.vadModel.ok).toBe(true);
    expect(result.vadModel.name).toBe('ggml-silero-v6.2.0.bin');
    expect(result.importFilesCount).toBe(3);
    expect(result.exportFilesCount).toBe(17);
    expect(result.issues).toEqual([]);
  });

  it('collects [FAIL] lines into issues', () => {
    const sample = `
  [FAIL] whisper-cli     не хватает DLL: установите Microsoft Visual C++ Redistributable 2015-2022 (x64)
  [ -- ] VAD-модель      нет (необязательно, без неё VAD выключен)
`;
    const result = parseCheckPs1Output(sample, 1, []);
    expect(result.ok).toBe(false);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toContain('whisper-cli');
  });

  it('parses whisper-cli -pp progress and auto-detected language', () => {
    expect(parseWhisperProgressLine('whisper_print_progress_callback: progress =  42%')).toBe(42);
    expect(parseWhisperProgressLine('whisper_print_progress_callback: progress = 100%')).toBe(100);
    expect(parseWhisperProgressLine('some other log line')).toBeNull();

    expect(
      parseWhisperDetectedLanguage('whisper_full_with_state: auto-detected language: ru (p = 0.9923)'),
    ).toEqual({ language: 'ru', probability: 0.9923 });
  });

  it('parses ffmpeg -progress pipe:1 output lines', () => {
    expect(parseFfmpegProgressLine('out_time_us=15000000', 30)).toEqual({
      outTimeMs: 15000,
      percent: 50,
    });
    expect(parseFfmpegProgressLine('out_time=00:00:07.500000', 15)).toEqual({
      outTimeMs: 7500,
      percent: 50,
    });
    expect(parseFfmpegProgressLine('speed=12.4x')).toEqual({ speed: 12.4 });
    expect(parseFfmpegProgressLine('progress=end')).toEqual({ ended: true, percent: 100 });
  });

  it('parses glossary content, ignores comments, and detects >224 token limit', () => {
    const short = parseGlossaryContent('# comment\nруминация, гиперанализ\n\nассертивный');
    expect(short.activeTerms).toEqual(['руминация', 'гиперанализ', 'ассертивный']);
    expect(short.exceeds224Tokens).toBe(false);

    const longContent = Array.from({ length: 80 }, (_, i) => `терминномер${i}`).join(', ');
    const longInfo = parseGlossaryContent(longContent);
    expect(longInfo.exceeds224Tokens).toBe(true);
  });
});
