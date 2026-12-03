import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from '../config.js';
import type { TranscribeJobInput } from '../schemas.js';
import { buildTranscribePs1Args, buildWhisperCliArgs } from '../utils/cliBuilders.js';
import { buildDialogueOutputs, readWhisperSegmentsFromJson, type WhisperJsonFile } from '../utils/dialogue.js';
import {
  parseFfmpegProgressLine,
  parseGlossaryContent,
  parseWhisperDetectedLanguage,
  parseWhisperProgressLine,
} from '../utils/parsers.js';
import { MEDIA_EXTENSIONS, getToolPath, resolveOutputDir } from '../utils/paths.js';
import type { JobExecutionContext } from './jobManager.js';
import { cleanupJobTempFiles, spawnCliProcess } from './processRunner.js';

interface DiscoveredTarget {
  filePath: string;
  targetBase: string;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    const st = await fs.stat(p);
    return st.isFile();
  } catch {
    return false;
  }
}

async function findLatestVadModel(modelsDir: string): Promise<string | null> {
  try {
    const entries = await fs.readdir(modelsDir, { withFileTypes: true });
    const vads = entries
      .filter((e) => e.isFile() && /^ggml-silero-.*\.bin$/i.test(e.name))
      .map((e) => e.name)
      .sort((a, b) => b.localeCompare(a));
    return vads.length > 0 ? path.join(modelsDir, vads[0]) : null;
  } catch {
    return null;
  }
}

async function discoverInputFiles(
  pathsInput: string[] | undefined,
  outputDir: string,
  recurse: boolean,
  importDir: string,
): Promise<DiscoveredTarget[]> {
  const inputs = pathsInput && pathsInput.length > 0 ? pathsInput : [importDir];
  const results: DiscoveredTarget[] = [];
  const usedTargets = new Set<string>();

  const addFile = (filePath: string, baseDir: string) => {
    const dirName = path.dirname(filePath);
    const relDir = path.relative(baseDir, dirName);
    const destDir = relDir && relDir !== '.' ? path.join(outputDir, relDir) : outputDir;
    const ext = path.extname(filePath);
    const baseName = path.basename(filePath, ext);
    let targetBase = path.join(destDir, baseName);
    if (usedTargets.has(targetBase.toLowerCase())) {
      targetBase = `${targetBase}_${ext.replace(/^\./, '')}`;
    }
    usedTargets.add(targetBase.toLowerCase());
    results.push({ filePath, targetBase });
  };

  const scanDir = async (dir: string, baseDir: string) => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (recurse) await scanDir(full, baseDir);
      } else if (entry.isFile()) {
        if (MEDIA_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
          addFile(full, baseDir);
        }
      }
    }
  };

  for (const p of inputs) {
    const resolved = path.resolve(p);
    let st;
    try {
      st = await fs.stat(resolved);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      await scanDir(resolved, resolved);
    } else if (st.isFile()) {
      addFile(resolved, path.dirname(resolved));
    }
  }

  return results;
}

async function probeAudioTracks(
  ffprobeExe: string,
  filePath: string,
  cwd: string,
): Promise<{ trackCount: number; durationSec: number }> {
  const res = await spawnCliProcess({
    exe: ffprobeExe,
    args: [
      '-v',
      'error',
      '-select_streams',
      'a',
      '-show_entries',
      'format=duration:stream=index',
      '-of',
      'json',
      filePath,
    ],
    cwd,
  });
  if (res.exitCode !== 0) {
    throw new Error(`ffprobe failed (${res.exitCode}): ${res.stderr.trim()}`);
  }
  const parsed = JSON.parse(res.stdout) as {
    streams?: unknown[];
    format?: { duration?: string };
  };
  const trackCount = Array.isArray(parsed.streams) ? parsed.streams.length : 0;
  const dur = Number(parsed.format?.duration ?? 0);
  return {
    trackCount,
    durationSec: Number.isFinite(dur) ? dur : 0,
  };
}

export async function runTranscribeJob(
  ctx: JobExecutionContext,
  input: TranscribeJobInput,
  config: AppConfig,
): Promise<void> {
  const resolvedInput =
    input.outputDir
      ? { ...input, outputDir: resolveOutputDir(input.outputDir, config.rootDir) }
      : input;

  if (input.engine === 'ps1') {
    const psArgs = buildTranscribePs1Args(resolvedInput, getToolPath(config.tools.transcribePs1, config.rootDir));
    ctx.updateProgress({ phase: 'running transcribe.ps1', percent: 5 });
    const res = await spawnCliProcess({
      exe: 'powershell.exe',
      args: psArgs,
      cwd: config.rootDir,
      signal: ctx.signal,
      registerChild: ctx.registerChild,
      onStdoutLine: (line) => {
        ctx.appendLog('stdout', line);
        const pct = parseWhisperProgressLine(line);
        if (pct !== null) ctx.updateProgress({ percent: pct });
      },
      onStderrLine: (line) => {
        ctx.appendLog('stderr', line);
        const pct = parseWhisperProgressLine(line);
        if (pct !== null) ctx.updateProgress({ percent: pct });
      },
    });
    if (res.cancelled) return;
    if (res.exitCode !== 0) {
      throw new Error(`transcribe.ps1 exited with code ${res.exitCode}`);
    }
    return;
  }

  // Native pipeline (exact parity with transcribe.ps1 + live -pp & -progress pipe:1)
  for (const exe of [config.tools.ffmpeg, config.tools.ffprobe, config.tools.whisperCli]) {
    if (!(await fileExists(exe))) {
      throw new Error(`Required binary not found: ${exe}`);
    }
  }

  const modelCandidate = (await fileExists(input.model))
    ? path.resolve(input.model)
    : path.join(config.dirs.modelsDir, input.model);
  if (!(await fileExists(modelCandidate))) {
    throw new Error(`Model not found: ${input.model}`);
  }

  const vadPath = resolvedInput.noVad ? null : await findLatestVadModel(config.dirs.modelsDir);
  const outputDir = resolvedInput.outputDir ?? config.dirs.exportDir;
  await fs.mkdir(outputDir, { recursive: true });
  await fs.mkdir(config.dirs.tempDir, { recursive: true });

  const targets = await discoverInputFiles(
    input.paths,
    outputDir,
    input.recurse,
    config.dirs.importDir,
  );
  if (targets.length === 0) {
    ctx.appendLog('system', `No media files found to transcribe.`);
    return;
  }

  let glossaryPrompt = '';
  if (await fileExists(config.tools.glossaryTxt)) {
    const rawGlossary = await fs.readFile(config.tools.glossaryTxt, 'utf8');
    glossaryPrompt = parseGlossaryContent(rawGlossary).promptText;
  }
  const dialoguePrompt = [input.prompt?.trim(), glossaryPrompt].filter(Boolean).join(' ');

  let carryInitialPrompt = false;
  if (dialoguePrompt) {
    const helpRes = await spawnCliProcess({
      exe: config.tools.whisperCli,
      args: ['-h'],
      cwd: config.rootDir,
    });
    carryInitialPrompt = `${helpRes.stdout}${helpRes.stderr}`.includes('--carry-initial-prompt');
  }

  const jobRel = `temp/${ctx.tempPrefix}`;

  for (let i = 0; i < targets.length; i++) {
    if (ctx.signal.aborted) return;
    const item = targets[i];
    const fileLabel = path.basename(item.filePath);
    ctx.appendLog('system', `[${i + 1}/${targets.length}] ${item.filePath}`);
    ctx.updateProgress({
      currentFile: fileLabel,
      fileIndex: i + 1,
      fileCount: targets.length,
      phase: 'probing',
      percent: Math.round((i / targets.length) * 100),
    });

    try {
      const { trackCount, durationSec } = await probeAudioTracks(
        config.tools.ffprobe,
        item.filePath,
        config.rootDir,
      );
      if (trackCount === 0) {
        ctx.appendLog('system', `  No audio streams found, skipping.`);
        continue;
      }

      const isDialogue =
        input.mode === 'dialogue' || (input.mode === 'auto' && trackCount >= 2);
      const expectedOutputs = isDialogue
        ? ['dialogue.txt', 'dialogue.srt', 'them.srt', 'me.srt']
        : input.formats;

      if (!input.force) {
        const checks = await Promise.all(
          expectedOutputs.map((ext) => fileExists(`${item.targetBase}.${ext}`)),
        );
        if (checks.every(Boolean)) {
          ctx.appendLog('system', `  Already transcribed, skipping (use force=true to overwrite).`);
          continue;
        }
      }

      await fs.mkdir(path.dirname(item.targetBase), { recursive: true });

      const mapFileProgress = (localPct: number) =>
        Math.round(((i + localPct / 100) / targets.length) * 100);

      if (isDialogue) {
        const tracks: Array<{ role: 'them' | 'me'; name: string; index: number }> = [
          { role: 'them', name: input.nameThem, index: input.trackThem },
          { role: 'me', name: input.nameMe, index: input.trackMe },
        ];
        for (const t of tracks) {
          if (t.index >= trackCount) {
            throw new Error(
              `File has ${trackCount} audio track(s) (0..${trackCount - 1}), but role "${t.name}" requested track ${t.index}`,
            );
          }
        }
        if (!vadPath && !input.noVad) {
          throw new Error('Silero VAD model is required for dialogue mode (or enable noVad)');
        }

        ctx.updateProgress({ phase: 'extracting audio (dialogue)', percent: mapFileProgress(2) });
        const ffArgs = [
          '-hide_banner',
          '-nostdin',
          '-loglevel',
          'error',
          '-progress',
          'pipe:1',
          '-y',
          '-i',
          item.filePath,
        ];
        for (const t of tracks) {
          ffArgs.push(
            '-map',
            `0:a:${t.index}`,
            '-ac',
            '1',
            '-ar',
            '16000',
            '-af',
            'loudnorm',
            '-c:a',
            'pcm_s16le',
            `${jobRel}.${t.role}.wav`,
          );
        }

        const convRes = await spawnCliProcess({
          exe: config.tools.ffmpeg,
          args: ffArgs,
          cwd: config.rootDir,
          signal: ctx.signal,
          registerChild: ctx.registerChild,
          onStdoutLine: (line) => {
            const p = parseFfmpegProgressLine(line, durationSec);
            if (p?.percent !== undefined) {
              ctx.updateProgress({
                phase: 'extracting audio (dialogue)',
                percent: mapFileProgress(Math.round(p.percent * 0.1)),
                outTimeMs: p.outTimeMs,
                speed: p.speed,
              });
            }
          },
          onStderrLine: (line) => ctx.appendLog('stderr', line),
        });
        if (convRes.cancelled) return;
        if (convRes.exitCode !== 0) {
          throw new Error(`ffmpeg failed (${convRes.exitCode}): ${convRes.stderr.trim()}`);
        }

        const dialogueLang = input.language === 'auto' ? 'ru' : input.language;
        const allSegments = [];

        for (let ti = 0; ti < tracks.length; ti++) {
          if (ctx.signal.aborted) return;
          const t = tracks[ti];
          ctx.appendLog('system', `  [${ti + 1}/2] ${t.name} (0:a:${t.index}): transcribing...`);
          ctx.updateProgress({
            phase: `transcribing (${t.role})`,
            track: t.role,
            percent: mapFileProgress(ti === 0 ? 10 : 54),
          });

          const wArgs = buildWhisperCliArgs({
            modelPath: modelCandidate,
            inputRelWav: `${jobRel}.${t.role}.wav`,
            outputRelPrefix: `${jobRel}.${t.role}`,
            language: dialogueLang,
            threads: input.threads,
            translate: input.translate,
            prompt: dialoguePrompt || undefined,
            useContext: input.useContext,
            vadPath,
            formats: ['srt'],
            whisperArgs: input.whisperArgs,
            dialogueMode: true,
            carryInitialPrompt,
            rootDir: config.rootDir,
          });

          const wRes = await spawnCliProcess({
            exe: config.tools.whisperCli,
            args: wArgs,
            cwd: config.rootDir,
            signal: ctx.signal,
            registerChild: ctx.registerChild,
            onStdoutLine: (line) => ctx.appendLog('stdout', line),
            onStderrLine: (line) => {
              const pct = parseWhisperProgressLine(line);
              if (pct !== null) {
                const base = ti === 0 ? 10 : 54;
                ctx.updateProgress({
                  phase: `transcribing (${t.role})`,
                  track: t.role,
                  percent: mapFileProgress(base + Math.round(pct * 0.43)),
                });
              } else {
                const lang = parseWhisperDetectedLanguage(line);
                if (lang) {
                  ctx.updateProgress({
                    detectedLanguage: lang.language,
                    detectedLanguageProb: lang.probability,
                  });
                }
                ctx.appendLog('stderr', line);
              }
            },
          });
          if (wRes.cancelled) return;
          if (wRes.exitCode !== 0) {
            throw new Error(`whisper-cli (${t.name}) exited with code ${wRes.exitCode}`);
          }

          const jsonFull = path.join(config.rootDir, `${jobRel}.${t.role}.json`);
          const jsonRaw = await fs.readFile(jsonFull, 'utf8');
          const parsedJson = JSON.parse(jsonRaw) as WhisperJsonFile;
          allSegments.push(...readWhisperSegmentsFromJson(parsedJson, { role: t.role, name: t.name }));
        }

        ctx.updateProgress({ phase: 'deduplicating leaks', percent: mapFileProgress(98) });
        const out = buildDialogueOutputs(allSegments, input.leakThreshold);

        for (const t of tracks) {
          const tmpSrt = path.join(config.rootDir, `${jobRel}.${t.role}.srt`);
          if (await fileExists(tmpSrt)) {
            const dest = `${item.targetBase}.${t.role}.srt`;
            await fs.rename(tmpSrt, dest);
            ctx.addOutput(dest);
          }
          if (input.keepWav) {
            const tmpWav = path.join(config.rootDir, `${jobRel}.${t.role}.wav`);
            if (await fileExists(tmpWav)) {
              const destWav = `${item.targetBase}.${t.role}.wav`;
              await fs.rename(tmpWav, destWav);
              ctx.addOutput(destWav);
            }
          }
        }

        const txtDest = `${item.targetBase}.dialogue.txt`;
        await fs.writeFile(txtDest, out.dialogueTxt, 'utf8');
        ctx.addOutput(txtDest);

        const srtDest = `${item.targetBase}.dialogue.srt`;
        await fs.writeFile(srtDest, out.dialogueSrt, 'utf8');
        ctx.addOutput(srtDest);

        const logDest = `${item.targetBase}.dialogue.log`;
        if (out.dialogueLog) {
          await fs.writeFile(logDest, out.dialogueLog, 'utf8');
          ctx.addOutput(logDest);
        } else if (await fileExists(logDest)) {
          await fs.unlink(logDest);
        }

        ctx.appendLog(
          'system',
          `  Dialogue complete: ${out.replicas.length} replicas, ${out.leaks.length} leak(s) removed.`,
        );
      } else {
        // Single-track mode
        ctx.updateProgress({ phase: 'extracting audio', percent: mapFileProgress(2) });
        const convRes = await spawnCliProcess({
          exe: config.tools.ffmpeg,
          args: [
            '-hide_banner',
            '-nostdin',
            '-loglevel',
            'error',
            '-progress',
            'pipe:1',
            '-y',
            '-i',
            item.filePath,
            '-map',
            '0:a:0',
            '-ac',
            '1',
            '-ar',
            '16000',
            '-c:a',
            'pcm_s16le',
            `${jobRel}.wav`,
          ],
          cwd: config.rootDir,
          signal: ctx.signal,
          registerChild: ctx.registerChild,
          onStdoutLine: (line) => {
            const p = parseFfmpegProgressLine(line, durationSec);
            if (p?.percent !== undefined) {
              ctx.updateProgress({
                phase: 'extracting audio',
                percent: mapFileProgress(Math.round(p.percent * 0.12)),
                outTimeMs: p.outTimeMs,
                speed: p.speed,
              });
            }
          },
          onStderrLine: (line) => ctx.appendLog('stderr', line),
        });
        if (convRes.cancelled) return;
        if (convRes.exitCode !== 0) {
          throw new Error(`ffmpeg failed (${convRes.exitCode}): ${convRes.stderr.trim()}`);
        }

        ctx.updateProgress({ phase: 'transcribing', percent: mapFileProgress(15) });
        const wArgs = buildWhisperCliArgs({
          modelPath: modelCandidate,
          inputRelWav: `${jobRel}.wav`,
          outputRelPrefix: jobRel,
          language: input.language,
          threads: input.threads,
          translate: input.translate,
          prompt: input.prompt,
          useContext: input.useContext,
          vadPath,
          formats: input.formats,
          whisperArgs: input.whisperArgs,
          dialogueMode: false,
          rootDir: config.rootDir,
        });

        const wRes = await spawnCliProcess({
          exe: config.tools.whisperCli,
          args: wArgs,
          cwd: config.rootDir,
          signal: ctx.signal,
          registerChild: ctx.registerChild,
          onStdoutLine: (line) => ctx.appendLog('stdout', line),
          onStderrLine: (line) => {
            const pct = parseWhisperProgressLine(line);
            if (pct !== null) {
              ctx.updateProgress({
                phase: 'transcribing',
                percent: mapFileProgress(15 + Math.round(pct * 0.83)),
              });
            } else {
              const lang = parseWhisperDetectedLanguage(line);
              if (lang) {
                ctx.updateProgress({
                  detectedLanguage: lang.language,
                  detectedLanguageProb: lang.probability,
                });
              }
              ctx.appendLog('stderr', line);
            }
          },
        });
        if (wRes.cancelled) return;
        if (wRes.exitCode !== 0) {
          throw new Error(`whisper-cli exited with code ${wRes.exitCode}`);
        }

        for (const fmt of input.formats) {
          const tmpOut = path.join(config.rootDir, `${jobRel}.${fmt}`);
          if (await fileExists(tmpOut)) {
            const dest = `${item.targetBase}.${fmt}`;
            await fs.rename(tmpOut, dest);
            ctx.addOutput(dest);
          }
        }
        if (input.keepWav) {
          const tmpWav = path.join(config.rootDir, `${jobRel}.wav`);
          if (await fileExists(tmpWav)) {
            const destWav = `${item.targetBase}.wav`;
            await fs.rename(tmpWav, destWav);
            ctx.addOutput(destWav);
          }
        }
      }
    } finally {
      await cleanupJobTempFiles(config.dirs.tempDir, ctx.tempPrefix);
    }
  }
}
