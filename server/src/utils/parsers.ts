import type { EnvCheckResult, GlossaryInfo } from '../types.js';

/**
 * Parses `scripts/check.ps1` stdout lines into structured environment status.
 */
export function parseCheckPs1Output(
  rawText: string,
  exitCode: number = 0,
  diskModels: EnvCheckResult['models'] = [],
): EnvCheckResult {
  const rawLines = rawText
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);

  let cpu: EnvCheckResult['cpu'] = null;
  const ffmpeg: EnvCheckResult['ffmpeg'] = {
    ok: false,
    version: null,
    detail: '',
    hasWhisperFilter: false,
    whisperFilterDetail: '',
  };
  const ffprobe: EnvCheckResult['ffprobe'] = {
    ok: false,
    detail: '',
  };
  const whisperCli: EnvCheckResult['whisperCli'] = {
    ok: false,
    version: null,
    backends: [],
    buildInfo: null,
    detail: '',
  };
  const vadModel: EnvCheckResult['vadModel'] = {
    ok: false,
    name: null,
    detail: '',
  };
  let importFilesCount = 0;
  let exportFilesCount = 0;
  const issues: string[] = [];

  const lineRe = /^\[(info|\s*OK\s*|\s*--\s*|FAIL)\]\s+(.+?)\s{2,}(.+)$/i;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    const m = lineRe.exec(trimmed);
    if (!m) continue;

    const status = m[1].trim().toUpperCase();
    const label = m[2].trim().toLowerCase();
    const detail = m[3].trim();

    if (status === 'FAIL') {
      issues.push(`${m[2].trim()}: ${detail}`);
    }

    if (label === 'процессор' || label === 'processor' || label === 'cpu') {
      const coresMatch = /ядер:\s*(\d+)/i.exec(detail) ?? /cores:\s*(\d+)/i.exec(detail);
      const threadsMatch = /потоков:\s*(\d+)/i.exec(detail) ?? /threads:\s*(\d+)/i.exec(detail);
      const namePart = detail.split(',')[0]?.trim() ?? detail;
      cpu = {
        name: namePart,
        cores: coresMatch ? Number(coresMatch[1]) : null,
        threads: threadsMatch ? Number(threadsMatch[1]) : null,
        raw: detail,
      };
    } else if (label === 'ffmpeg') {
      ffmpeg.ok = status === 'OK';
      ffmpeg.detail = detail;
      if (ffmpeg.ok) {
        ffmpeg.version = detail.split(/\s+/)[0] ?? detail;
      }
    } else if (label === 'фильтр whisper' || label === 'whisper filter') {
      ffmpeg.hasWhisperFilter = status === 'OK';
      ffmpeg.whisperFilterDetail = detail;
    } else if (label === 'ffprobe') {
      ffprobe.ok = status === 'OK';
      ffprobe.detail = detail;
    } else if (label === 'whisper-cli') {
      whisperCli.ok = status === 'OK';
      whisperCli.detail = detail;
      if (whisperCli.ok) {
        const verMatch = /^([^\s,]+)/.exec(detail);
        whisperCli.version = verMatch ? verMatch[1] : null;
        const backendPart = /бэкенд:\s*(.+)$/i.exec(detail)?.[1] ?? /backend:\s*(.+)$/i.exec(detail)?.[1];
        if (backendPart) {
          whisperCli.backends = backendPart
            .split(',')
            .map((b) => b.trim())
            .filter(Boolean);
        }
      }
    } else if (label === 'сборка' || label === 'build') {
      whisperCli.buildInfo = detail;
    } else if (label === 'vad-модель' || label === 'vad model') {
      vadModel.ok = status === 'OK';
      vadModel.detail = detail;
      if (vadModel.ok) {
        vadModel.name = detail.split(/\s+/)[0] ?? detail;
      }
    } else if (label === 'папка import' || label === 'import') {
      const cntMatch = /\((?:файлов|files):\s*(\d+)\)/i.exec(detail);
      if (cntMatch) importFilesCount = Number(cntMatch[1]);
    } else if (label === 'папка export' || label === 'export') {
      const cntMatch = /\((?:файлов|files):\s*(\d+)\)/i.exec(detail);
      if (cntMatch) exportFilesCount = Number(cntMatch[1]);
    }
  }

  return {
    ok: exitCode === 0 && issues.length === 0,
    exitCode,
    cpu,
    ffmpeg,
    ffprobe,
    whisperCli,
    models: diskModels,
    vadModel,
    importFilesCount,
    exportFilesCount,
    rawLines,
    issues,
  };
}

/**
 * Parses `whisper-cli -pp` progress output, e.g. `whisper_print_progress_callback: progress =  42%`.
 */
export function parseWhisperProgressLine(line: string): number | null {
  const m = /progress\s*=\s*(\d{1,3})\s*%/i.exec(line);
  if (!m) return null;
  const pct = Number(m[1]);
  if (!Number.isFinite(pct)) return null;
  return Math.max(0, Math.min(100, pct));
}

/**
 * Parses `auto-detected language: ru (p = 0.99)` from whisper-cli stderr.
 */
export function parseWhisperDetectedLanguage(
  line: string,
): { language: string; probability: number } | null {
  const m = /auto-detected language:\s*(\w+)\s*\(\s*p\s*=\s*([\d.]+)\s*\)/i.exec(line);
  if (!m) return null;
  const prob = Number(m[2]);
  return {
    language: m[1],
    probability: Number.isFinite(prob) ? prob : 0,
  };
}

export interface FfmpegProgressUpdate {
  outTimeMs?: number;
  speed?: number;
  percent?: number;
  ended?: boolean;
}

/**
 * Parses FFmpeg `-progress pipe:1` key=value lines.
 */
export function parseFfmpegProgressLine(
  line: string,
  durationSec?: number,
): FfmpegProgressUpdate | null {
  const eq = line.indexOf('=');
  if (eq === -1) return null;
  const key = line.slice(0, eq).trim();
  const val = line.slice(eq + 1).trim();

  if (key === 'out_time_us' || key === 'out_time_ms') {
    const us = Number(val);
    if (!Number.isFinite(us) || us < 0) return null;
    const outTimeMs = Math.round(us / 1000);
    const update: FfmpegProgressUpdate = { outTimeMs };
    if (durationSec && durationSec > 0) {
      update.percent = Math.max(0, Math.min(100, Math.round((outTimeMs / (durationSec * 1000)) * 100)));
    }
    return update;
  }

  if (key === 'out_time') {
    const m = /^(\d+):(\d{2}):(\d{2})(?:\.(\d+))?$/.exec(val);
    if (!m) return null;
    const hours = Number(m[1]);
    const mins = Number(m[2]);
    const secs = Number(m[3]);
    const fracStr = (m[4] ?? '0').slice(0, 3).padEnd(3, '0');
    const outTimeMs = ((hours * 3600 + mins * 60 + secs) * 1000) + Number(fracStr);
    const update: FfmpegProgressUpdate = { outTimeMs };
    if (durationSec && durationSec > 0) {
      update.percent = Math.max(0, Math.min(100, Math.round((outTimeMs / (durationSec * 1000)) * 100)));
    }
    return update;
  }

  if (key === 'speed') {
    const m = /([\d.]+)x/i.exec(val);
    if (!m) return null;
    const speed = Number(m[1]);
    return Number.isFinite(speed) ? { speed } : null;
  }

  if (key === 'progress' && val === 'end') {
    return { ended: true, percent: 100 };
  }

  return null;
}

/**
 * Estimates Whisper BPE token count for Cyrillic/Latin prompt text and checks the 224-token limit.
 * Consistent with scripts/transcribe.ps1 (~500 Cyrillic chars ≈ 224 tokens).
 */
export function estimateWhisperTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  // Split on whitespace and punctuation, counting sub-chunks of ~2.3 Cyrillic or ~4 Latin chars
  const parts = trimmed.match(/[\p{L}\p{Nd}]+|[^\s\p{L}\p{Nd}]/gu) ?? [];
  let tokens = 0;
  for (const part of parts) {
    if (/^[\x00-\x7F]+$/.test(part)) {
      tokens += Math.max(1, Math.ceil(part.length / 4));
    } else {
      tokens += Math.max(1, Math.ceil(part.length / 2.3));
    }
  }
  return tokens;
}

export function parseGlossaryContent(content: string): GlossaryInfo {
  const activeLines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  const activeTerms = activeLines
    .flatMap((line) => line.split(','))
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  const promptText = activeLines.join(', ');
  const charCount = promptText.length;
  const estimatedTokens = estimateWhisperTokens(promptText);
  const exceeds224Tokens = estimatedTokens > 224 || charCount > 500;

  return {
    content,
    activeTerms,
    promptText,
    charCount,
    estimatedTokens,
    exceeds224Tokens,
  };
}
