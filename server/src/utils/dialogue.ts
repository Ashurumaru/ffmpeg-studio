import fs from 'node:fs/promises';
import path from 'node:path';
import type { DialogueReplica, LeakEntry } from '../types.js';

export const MAX_REPLICA_GAP_MS = 1500;

export interface WhisperJsonToken {
  text: string;
  p: number;
}

export interface WhisperJsonSegment {
  offsets: { from: number; to: number };
  text: string;
  tokens?: WhisperJsonToken[];
}

export interface WhisperJsonFile {
  transcription?: WhisperJsonSegment[];
  result?: { language?: string };
}

export interface DialogueSegment {
  role: 'them' | 'me';
  name: string;
  start: number;
  end: number;
  text: string;
  norm: string;
  p: number;
  dropped: boolean;
}

export interface RemovedLeakPair {
  dropped: DialogueSegment;
  kept: DialogueSegment;
  similarity: number;
}

export interface MergedReplica {
  role: 'them' | 'me';
  name: string;
  start: number;
  end: number;
  text: string;
}

export function formatClock(ms: number): string {
  const totalSec = Math.floor(Math.max(0, ms) / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatSrtTime(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms));
  const totalSec = Math.floor(clamped / 1000);
  const milli = clamped % 1000;
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(milli).padStart(3, '0')}`;
}

export function parseSrtTimeToMs(srtTime: string): number {
  const m = /^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/.exec(srtTime.trim());
  if (!m) return 0;
  return (
    (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 +
    Number(m[4])
  );
}

/**
 * Exact equivalent of TranscribeTextSimilarity.Ratio from scripts/transcribe.ps1:
 * 1 - Levenshtein distance / length of the longer string.
 */
export function levenshteinSimilarity(a: string, b: string): number {
  if (a.length < b.length) {
    [a, b] = [b, a];
  }
  if (a.length === 0) return 1.0;

  let prev = new Int32Array(b.length + 1);
  let cur = new Int32Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    const swap = prev;
    prev = cur;
    cur = swap;
  }

  return 1.0 - prev[b.length] / a.length;
}

export function normalizeForComparison(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{Nd}]+/gu, ' ')
    .trim();
}

export function readWhisperSegmentsFromJson(
  json: WhisperJsonFile,
  track: { role: 'them' | 'me'; name: string },
): DialogueSegment[] {
  const result: DialogueSegment[] = [];
  for (const seg of json.transcription ?? []) {
    const text = String(seg.text ?? '').trim();
    const norm = normalizeForComparison(text);
    if (!norm) continue;

    let sum = 0;
    let count = 0;
    for (const token of seg.tokens ?? []) {
      const tokenText = String(token.text ?? '');
      if (tokenText.startsWith('[_')) continue;
      sum += Number(token.p ?? 0);
      count++;
    }

    result.push({
      role: track.role,
      name: track.name,
      start: Number(seg.offsets?.from ?? 0),
      end: Number(seg.offsets?.to ?? 0),
      text,
      norm,
      p: count > 0 ? sum / count : 0,
      dropped: false,
    });
  }
  return result;
}

export function removeLeaks(
  segments: DialogueSegment[],
  threshold: number,
): RemovedLeakPair[] {
  const them = segments
    .filter((s) => s.role === 'them')
    .sort((a, b) => a.start - b.start);
  const me = segments
    .filter((s) => s.role === 'me')
    .sort((a, b) => a.start - b.start);

  const leaks: RemovedLeakPair[] = [];
  let lo = 0;

  for (const t of them) {
    while (lo < me.length && me[lo].end <= t.start) {
      lo++;
    }
    for (let j = lo; j < me.length && me[j].start < t.end; j++) {
      const m = me[j];
      if (m.dropped || m.end <= t.start) continue;

      const maxLen = Math.max(t.norm.length, m.norm.length);
      const minLen = Math.min(t.norm.length, m.norm.length);
      if (maxLen > 0 && minLen / maxLen < threshold) continue;

      const similarity = levenshteinSimilarity(t.norm, m.norm);
      if (similarity < threshold) continue;

      const [kept, lost] = t.p >= m.p ? [t, m] : [m, t];
      lost.dropped = true;
      leaks.push({ dropped: lost, kept, similarity });
      if (t.dropped) break;
    }
  }

  return leaks;
}

export function mergeReplicas(segments: DialogueSegment[]): MergedReplica[] {
  const replicas: MergedReplica[] = [];
  let last: MergedReplica | null = null;

  for (const seg of segments) {
    if (last && last.role === seg.role && seg.start - last.end < MAX_REPLICA_GAP_MS) {
      last.text += ' ' + seg.text;
      last.end = Math.max(last.end, seg.end);
      continue;
    }
    if (last) replicas.push(last);
    last = {
      role: seg.role,
      name: seg.name,
      start: seg.start,
      end: seg.end,
      text: seg.text,
    };
  }
  if (last) replicas.push(last);
  return replicas;
}

export function buildDialogueOutputs(
  segments: DialogueSegment[],
  leakThreshold: number,
) {
  const leaks = removeLeaks(segments, leakThreshold);
  const kept = segments
    .filter((s) => !s.dropped)
    .sort((a, b) => {
      if (a.start !== b.start) return a.start - b.start;
      return (a.role === 'them' ? 0 : 1) - (b.role === 'them' ? 0 : 1);
    });
  const replicas = mergeReplicas(kept);

  const txtLines = replicas.map((r) => `[${formatClock(r.start)}] ${r.name}: ${r.text}`);
  const dialogueTxt = txtLines.length > 0 ? `${txtLines.join('\n\n')}\n` : '';

  const srtBlocks = kept.map(
    (seg, idx) => `${idx + 1}\n${formatSrtTime(seg.start)} --> ${formatSrtTime(seg.end)}\n${seg.name}: ${seg.text}\n`,
  );
  const dialogueSrt = srtBlocks.join('\n');

  let dialogueLog: string | null = null;
  if (leaks.length > 0) {
    const sortedLeaks = [...leaks].sort((a, b) => a.dropped.start - b.dropped.start);
    const lines: string[] = [
      `Протечка каналов: выброшено фраз ${sortedLeaks.length}, порог сходства ${leakThreshold}`,
      '',
    ];
    for (const leak of sortedLeaks) {
      lines.push(`[${formatClock(leak.dropped.start)}] сходство ${leak.similarity.toFixed(2)}`);
      for (const [label, s] of [
        ['выброшено', leak.dropped],
        ['оставлено', leak.kept],
      ] as const) {
        lines.push(
          `  ${label}: ${s.name}, ${formatSrtTime(s.start)} --> ${formatSrtTime(s.end)}, вероятность ${s.p.toFixed(2)}: ${s.text}`,
        );
      }
      lines.push('');
    }
    dialogueLog = lines.join('\n');
  }

  return { leaks, kept, replicas, dialogueTxt, dialogueSrt, dialogueLog };
}

/**
 * Parses `.dialogue.log` generated by `transcribe.ps1` or `buildDialogueOutputs`.
 */
export function parseDialogueLog(content: string): {
  headerCount: number | null;
  threshold: number | null;
  leaks: LeakEntry[];
} {
  const lines = content.split(/\r?\n/);
  let headerCount: number | null = null;
  let threshold: number | null = null;
  const leaks: LeakEntry[] = [];

  const headerRe = /выброшено фраз\s+(\d+),\s*порог сходства\s+([\d.,]+)/i;
  const blockRe = /^\[(\d{2}:\d{2}:\d{2})\]\s+сходство\s+([\d.,]+)/i;
  const itemRe = /^\s*(выброшено|оставлено):\s*(.+?),\s*(\d{2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,.]\d{3}),\s*вероятность\s+([\d.,]+):\s*(.*)$/i;

  let current: Partial<LeakEntry> | null = null;

  for (const line of lines) {
    const hm = headerRe.exec(line);
    if (hm) {
      headerCount = Number(hm[1]);
      threshold = Number(hm[2].replace(',', '.'));
      continue;
    }

    const bm = blockRe.exec(line);
    if (bm) {
      if (current?.dropped && current?.kept) {
        leaks.push(current as LeakEntry);
      }
      current = {
        timestamp: bm[1],
        similarity: Number(bm[2].replace(',', '.')),
      };
      continue;
    }

    const im = itemRe.exec(line);
    if (im && current) {
      const kind = im[1].toLowerCase();
      const entry = {
        speaker: im[2].trim(),
        start: im[3],
        end: im[4],
        startMs: parseSrtTimeToMs(im[3]),
        endMs: parseSrtTimeToMs(im[4]),
        probability: Number(im[5].replace(',', '.')),
        text: im[6],
      };
      if (kind === 'выброшено') {
        current.dropped = entry;
      } else {
        current.kept = entry;
      }
    }
  }

  if (current?.dropped && current?.kept) {
    leaks.push(current as LeakEntry);
  }

  return { headerCount, threshold, leaks };
}

export function parseDialogueTxt(content: string): DialogueReplica[] {
  const blocks = content.split(/\r?\n\r?\n/);
  const replicas: DialogueReplica[] = [];
  const lineRe = /^\[(\d{2}:\d{2}:\d{2})\]\s+([^:]+):\s*([\s\S]*)$/;

  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    const m = lineRe.exec(trimmed);
    if (m) {
      replicas.push({
        index: replicas.length + 1,
        timestamp: m[1],
        speaker: m[2].trim(),
        text: m[3].trim(),
      });
    }
  }
  return replicas;
}

export async function inspectDialogueArtifacts(opts: {
  logPath?: string;
  basePath?: string;
  dialogueTxtPath?: string;
}) {
  let base = opts.basePath;
  if (!base && opts.logPath) {
    base = opts.logPath.replace(/\.dialogue\.log$/i, '');
  } else if (!base && opts.dialogueTxtPath) {
    base = opts.dialogueTxtPath.replace(/\.dialogue\.txt$/i, '');
  }

  const logFile = opts.logPath ?? (base ? `${base}.dialogue.log` : undefined);
  const txtFile = opts.dialogueTxtPath ?? (base ? `${base}.dialogue.txt` : undefined);
  const srtFile = base ? `${base}.dialogue.srt` : undefined;
  const themSrtFile = base ? `${base}.them.srt` : undefined;
  const meSrtFile = base ? `${base}.me.srt` : undefined;

  const readIfExists = async (p?: string) => {
    if (!p) return null;
    try {
      return await fs.readFile(p, 'utf8');
    } catch {
      return null;
    }
  };

  const [logContent, txtContent] = await Promise.all([
    readIfExists(logFile),
    readIfExists(txtFile),
  ]);

  const parsedLog = logContent
    ? parseDialogueLog(logContent)
    : { headerCount: 0, threshold: null, leaks: [] };
  const replicas = txtContent ? parseDialogueTxt(txtContent) : [];

  const existingFiles: Record<string, string> = {};
  for (const [k, p] of Object.entries({
    dialogueLog: logFile,
    dialogueTxt: txtFile,
    dialogueSrt: srtFile,
    themSrt: themSrtFile,
    meSrt: meSrtFile,
  })) {
    if (!p) continue;
    try {
      await fs.access(p);
      existingFiles[k] = path.resolve(p);
    } catch {
      // absent
    }
  }

  return {
    basePath: base ?? null,
    files: existingFiles,
    leakCount: parsedLog.leaks.length,
    threshold: parsedLog.threshold,
    leaks: parsedLog.leaks,
    replicaCount: replicas.length,
    replicas,
  };
}
