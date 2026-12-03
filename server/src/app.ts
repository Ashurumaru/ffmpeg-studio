import { spawn } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express, { type Request, type Response, type NextFunction } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import type { AppConfig } from './config.js';
import {
  ArtifactSaveSchema,
  DialogueInspectSchema,
  EnvSetupSchema,
  FfmpegJobSchema,
  FfplaySchema,
  FfprobeSchema,
  GlossaryPutSchema,
  PresetCreateSchema,
  TranscribeJobSchema,
  WhisperUtilJobSchema,
} from './schemas.js';
import { runEnvCheck } from './services/envService.js';
import { readGlossary, writeGlossary } from './services/glossaryService.js';
import { JobManager } from './services/jobManager.js';
import { PresetsService } from './services/presetsService.js';
import { spawnCliProcess } from './services/processRunner.js';
import { runTranscribeJob } from './services/transcribeRunner.js';
import type { WsEvent } from './types.js';
import {
  buildEnvSetupArgs,
  buildFfmpegArgs,
  buildWhisperUtilArgs,
} from './utils/cliBuilders.js';
import { inspectDialogueArtifacts } from './utils/dialogue.js';
import {
  parseFfmpegProgressLine,
  parseWhisperProgressLine,
} from './utils/parsers.js';
import {
  browseDirectory,
  getToolPath,
  isPathInside,
  resolveSafePath,
  scanWorkspaceFiles,
} from './utils/paths.js';

const MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/opus',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
};

export interface StudioServer {
  app: express.Express;
  server: http.Server;
  wss: WebSocketServer;
  jobManager: JobManager;
  presetsService: PresetsService;
  config: AppConfig;
  close: () => Promise<void>;
}

export function createStudioServer(config: AppConfig): StudioServer {
  const app = express();
  const jobManager = new JobManager(config.dirs.tempDir);
  const presetsService = new PresetsService(config.presetsFile);

  app.use(cors());
  app.use(express.json({ limit: '10mb' }));

  // 1. Health
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      rootDir: config.rootDir,
      version: config.version,
      activeWhisperJobId: jobManager.getActiveWhisperJobId(),
    });
  });

  // 2. Environment check & setup
  app.get('/api/env/check', async (_req, res, next) => {
    try {
      const result = await runEnvCheck(config);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/env/setup', (req, res, next) => {
    try {
      const parsed = EnvSetupSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
        return;
      }
      const input = parsed.data;
      const job = jobManager.enqueueJob({
        kind: 'env-setup',
        heavyWhisper: false,
        title: `Setup (${input.whisperVariant}, ${input.ffmpegBuild})`,
        params: input,
        runner: async (ctx) => {
          const psArgs = buildEnvSetupArgs(
            input,
            getToolPath(config.tools.setupPs1, config.rootDir),
          );
          ctx.updateProgress({ phase: 'running setup.ps1', percent: 5 });
          const result = await spawnCliProcess({
            exe: 'powershell.exe',
            args: psArgs,
            cwd: config.rootDir,
            signal: ctx.signal,
            registerChild: ctx.registerChild,
            onStdoutLine: (line) => ctx.appendLog('stdout', line),
            onStderrLine: (line) => ctx.appendLog('stderr', line),
          });
          if (result.cancelled) return;
          if (result.exitCode !== 0) {
            throw new Error(`setup.ps1 exited with code ${result.exitCode}`);
          }
        },
      });
      res.status(202).json({ job });
    } catch (err) {
      next(err);
    }
  });

  // 3. Workspace scan & FS browse
  app.get('/api/files/scan', async (_req, res, next) => {
    try {
      const result = await scanWorkspaceFiles(config);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/fs/browse', async (req, res, next) => {
    try {
      const dir = typeof req.query.dir === 'string' ? req.query.dir : undefined;
      const result = await browseDirectory(dir, config);
      res.json(result);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        res.status(404).json({ error: 'Directory not found' });
        return;
      }
      next(err);
    }
  });

  // 4. FFprobe inspection
  app.post('/api/ffprobe', async (req, res, next) => {
    try {
      const parsed = FfprobeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
        return;
      }
      const targetPath = path.isAbsolute(parsed.data.path)
        ? path.resolve(parsed.data.path)
        : path.resolve(config.rootDir, parsed.data.path);

      try {
        await fs.access(targetPath);
      } catch {
        res.status(404).json({ error: `File not found: ${targetPath}` });
        return;
      }

      const probe = await spawnCliProcess({
        exe: config.tools.ffprobe,
        args: ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', targetPath],
        cwd: config.rootDir,
      });
      if (probe.exitCode !== 0) {
        res.status(422).json({ error: 'ffprobe failed', detail: probe.stderr.trim() });
        return;
      }

      const data = JSON.parse(probe.stdout) as {
        format?: Record<string, unknown>;
        streams?: Array<Record<string, unknown>>;
      };
      const streams = Array.isArray(data.streams) ? data.streams : [];
      const audioStreams = streams.filter((s) => s.codec_type === 'audio');

      res.json({
        path: targetPath,
        format: data.format ?? null,
        streams,
        audioStreams,
        isDialogueCandidate: audioStreams.length >= 2,
      });
    } catch (err) {
      next(err);
    }
  });

  // 5. Media HTTP Range streaming & ffplay
  app.get('/api/media/stream', async (req, res, next) => {
    try {
      const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
      if (!rawPath) {
        res.status(400).json({ error: 'Query parameter "path" is required' });
        return;
      }
      const targetPath = path.isAbsolute(rawPath)
        ? path.resolve(rawPath)
        : path.resolve(config.rootDir, rawPath);

      let st;
      try {
        st = await fs.stat(targetPath);
      } catch {
        res.status(404).json({ error: 'Media file not found' });
        return;
      }
      if (!st.isFile()) {
        res.status(400).json({ error: 'Target is not a file' });
        return;
      }

      const fileSize = st.size;
      const ext = path.extname(targetPath).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
      const rangeHeader = req.headers.range;

      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', contentType);

      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
          res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
          return;
        }
        const startStr = match[1];
        const endStr = match[2];

        let start = startStr ? Number(startStr) : 0;
        let end = endStr ? Number(endStr) : fileSize - 1;

        if (!startStr && endStr) {
          // Suffix-byte-range-spec: bytes=-500
          const suffixLen = Number(endStr);
          start = Math.max(0, fileSize - suffixLen);
          end = fileSize - 1;
        }

        if (
          !Number.isFinite(start) ||
          !Number.isFinite(end) ||
          start < 0 ||
          start >= fileSize ||
          end < start
        ) {
          res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
          return;
        }

        end = Math.min(end, fileSize - 1);
        const chunkSize = end - start + 1;

        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
        res.setHeader('Content-Length', String(chunkSize));

        const stream = fsSync.createReadStream(targetPath, { start, end });
        req.on('close', () => stream.destroy());
        stream.pipe(res);
      } else {
        res.status(200);
        res.setHeader('Content-Length', String(fileSize));
        const stream = fsSync.createReadStream(targetPath);
        req.on('close', () => stream.destroy());
        stream.pipe(res);
      }
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/media/ffplay', async (req, res, next) => {
    try {
      const parsed = FfplaySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
        return;
      }
      const targetPath = path.isAbsolute(parsed.data.path)
        ? path.resolve(parsed.data.path)
        : path.resolve(config.rootDir, parsed.data.path);

      try {
        await fs.access(targetPath);
      } catch {
        res.status(404).json({ error: 'Media file not found' });
        return;
      }

      const args = ['-hide_banner', '-autoexit'];
      if (parsed.data.audioTrack !== undefined) {
        args.push('-ast', `a:${parsed.data.audioTrack}`);
      }
      args.push(targetPath);

      const child = spawn(config.tools.ffplay, args, {
        cwd: config.rootDir,
        shell: false,
        detached: true,
        stdio: 'ignore',
      });
      child.unref();

      res.json({ ok: true, pid: child.pid ?? null, path: targetPath });
    } catch (err) {
      next(err);
    }
  });

  // 6. Artifacts read & save
  app.get('/api/artifacts/read', async (req, res, next) => {
    try {
      const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
      if (!rawPath) {
        res.status(400).json({ error: 'Query parameter "path" is required' });
        return;
      }
      let resolved: string;
      try {
        resolved = resolveSafePath(rawPath, config.dirs.exportDir, [
          config.dirs.exportDir,
          config.rootDir,
        ]);
      } catch (err) {
        res.status(403).json({ error: (err as Error).message });
        return;
      }

      // Block reading binaries/models/git internals via artifacts endpoint
      const relFromRoot = path.relative(config.rootDir, resolved).toLowerCase();
      if (
        relFromRoot.startsWith('tools' + path.sep) ||
        relFromRoot.startsWith('models' + path.sep) ||
        relFromRoot.startsWith('.git' + path.sep)
      ) {
        res.status(403).json({ error: 'Access denied for system/binary directory' });
        return;
      }

      try {
        const content = await fs.readFile(resolved, 'utf8');
        const st = await fs.stat(resolved);
        res.json({
          path: resolved,
          name: path.basename(resolved),
          size: st.size,
          mtime: st.mtime.toISOString(),
          content,
        });
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
          res.status(404).json({ error: 'Artifact not found' });
          return;
        }
        throw err;
      }
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/artifacts/save', async (req, res, next) => {
    try {
      const parsed = ArtifactSaveSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
        return;
      }

      let resolved: string;
      try {
        resolved = resolveSafePath(parsed.data.path, config.dirs.exportDir, [
          config.dirs.exportDir,
        ]);
      } catch (err) {
        res.status(403).json({ error: (err as Error).message });
        return;
      }

      await fs.mkdir(path.dirname(resolved), { recursive: true });
      await fs.writeFile(resolved, parsed.data.content, 'utf8');
      const st = await fs.stat(resolved);
      res.json({
        ok: true,
        path: resolved,
        size: st.size,
        mtime: st.mtime.toISOString(),
      });
    } catch (err) {
      next(err);
    }
  });

  // 7. Glossary
  app.get('/api/glossary', async (_req, res, next) => {
    try {
      const info = await readGlossary(config.tools.glossaryTxt);
      res.json(info);
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/glossary', async (req, res, next) => {
    try {
      const parsed = GlossaryPutSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
        return;
      }
      const info = await writeGlossary(config.tools.glossaryTxt, parsed.data.content);
      res.json(info);
    } catch (err) {
      next(err);
    }
  });

  // 8. Dialogue leak inspector
  app.post('/api/dialogue/inspect', async (req, res, next) => {
    try {
      const parsed = DialogueInspectSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
        return;
      }

      const resolveOptional = (p?: string) =>
        p
          ? resolveSafePath(p, config.dirs.exportDir, [config.dirs.exportDir, config.rootDir])
          : undefined;

      let logPath: string | undefined;
      let basePath: string | undefined;
      let dialogueTxtPath: string | undefined;
      try {
        logPath = resolveOptional(parsed.data.logPath);
        basePath = resolveOptional(parsed.data.basePath);
        dialogueTxtPath = resolveOptional(parsed.data.dialogueTxtPath);
      } catch (err) {
        res.status(403).json({ error: (err as Error).message });
        return;
      }

      const inspection = await inspectDialogueArtifacts({
        logPath,
        basePath,
        dialogueTxtPath,
      });
      res.json(inspection);
    } catch (err) {
      next(err);
    }
  });

  // 9. Presets
  app.get('/api/presets', async (_req, res, next) => {
    try {
      const presets = await presetsService.list();
      res.json({ presets });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/presets', async (req, res, next) => {
    try {
      const parsed = PresetCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
        return;
      }
      const preset = await presetsService.save(parsed.data);
      res.status(201).json({ preset });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/presets/:id', async (req, res, next) => {
    try {
      const deleted = await presetsService.remove(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Preset not found' });
        return;
      }
      res.json({ ok: true, id: req.params.id });
    } catch (err) {
      next(err);
    }
  });

  // 10. Jobs
  app.get('/api/jobs', (_req, res) => {
    res.json({
      jobs: jobManager.listJobs(),
      activeWhisperJobId: jobManager.getActiveWhisperJobId(),
    });
  });

  app.get('/api/jobs/:id', (req, res) => {
    const job = jobManager.getJob(req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    res.json({ job });
  });

  app.post('/api/jobs/transcribe', (req, res, next) => {
    try {
      const parsed = TranscribeJobSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
        return;
      }
      const input = parsed.data;
      const label =
        input.paths && input.paths.length > 0
          ? input.paths.map((p) => path.basename(p)).join(', ')
          : 'import/';

      const job = jobManager.enqueueJob({
        kind: input.mode === 'dialogue' ? 'dialogue' : 'transcribe',
        heavyWhisper: true,
        title: `Transcribe: ${label}`,
        params: input,
        runner: (ctx) => runTranscribeJob(ctx, input, config),
      });

      res.status(202).json({ job });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/jobs/ffmpeg', (req, res, next) => {
    try {
      const parsed = FfmpegJobSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
        return;
      }
      const input = parsed.data;
      const isWhisperFilter = input.recipe === 'ffmpeg-whisper';

      const job = jobManager.enqueueJob({
        kind: isWhisperFilter ? 'ffmpeg-whisper' : 'ffmpeg',
        heavyWhisper: isWhisperFilter,
        title: `FFmpeg (${input.recipe})`,
        params: input,
        runner: async (ctx) => {
          await fs.mkdir(config.dirs.exportDir, { recursive: true });
          await fs.mkdir(config.dirs.tempDir, { recursive: true });

          let concatListPath: string | undefined;
          if (input.recipe === 'concat' && input.concatPaths) {
            concatListPath = `temp/${ctx.tempPrefix}.concat.txt`;
            const lines = input.concatPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`);
            await fs.writeFile(path.join(config.rootDir, concatListPath), lines.join('\n'), 'utf8');
          }

          const { args, outputPath } = buildFfmpegArgs(input, {
            rootDir: config.rootDir,
            exportDir: config.dirs.exportDir,
            concatListPath,
            modelsDir: config.dirs.modelsDir,
          });

          // Try probing duration for accurate percentage progress
          let durationSec: number | undefined;
          if (input.inputPath && isPathInside(path.resolve(config.rootDir, input.inputPath), path.parse(config.rootDir).root)) {
            try {
              const probe = await spawnCliProcess({
                exe: config.tools.ffprobe,
                args: ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', input.inputPath],
                cwd: config.rootDir,
              });
              if (probe.exitCode === 0) {
                const parsedProbe = JSON.parse(probe.stdout) as { format?: { duration?: string } };
                const d = Number(parsedProbe.format?.duration);
                if (Number.isFinite(d) && d > 0) durationSec = d;
              }
            } catch {
              // ignore probe error for synthetic inputs
            }
          }

          ctx.updateProgress({ phase: `ffmpeg:${input.recipe}`, percent: 0 });
          const resProc = await spawnCliProcess({
            exe: config.tools.ffmpeg,
            args,
            cwd: config.rootDir,
            signal: ctx.signal,
            registerChild: ctx.registerChild,
            onStdoutLine: (line) => {
              const upd = parseFfmpegProgressLine(line, durationSec);
              if (upd) {
                ctx.updateProgress({
                  phase: `ffmpeg:${input.recipe}`,
                  ...(upd.percent !== undefined ? { percent: upd.percent } : {}),
                  ...(upd.outTimeMs !== undefined ? { outTimeMs: upd.outTimeMs } : {}),
                  ...(upd.speed !== undefined ? { speed: upd.speed } : {}),
                });
              } else {
                ctx.appendLog('stdout', line);
              }
            },
            onStderrLine: (line) => ctx.appendLog('stderr', line),
          });

          if (resProc.cancelled) return;
          if (resProc.exitCode !== 0) {
            throw new Error(`ffmpeg exited with code ${resProc.exitCode}`);
          }
          if (input.recipe !== 'custom' && outputPath) {
            ctx.addOutput(path.resolve(config.rootDir, outputPath));
          }
        },
      });

      res.status(202).json({ job });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/jobs/whisper-util', (req, res, next) => {
    try {
      const parsed = WhisperUtilJobSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
        return;
      }
      const input = parsed.data;
      const args = buildWhisperUtilArgs(input, {
        rootDir: config.rootDir,
        modelsDir: config.dirs.modelsDir,
      });

      const exeMap = {
        quantize: config.tools.whisperQuantize,
        bench: config.tools.whisperBench,
        'vad-segments': config.tools.whisperVadSegments,
      } as const;

      const job = jobManager.enqueueJob({
        kind: 'whisper-util',
        heavyWhisper: input.util === 'bench' || input.util === 'quantize',
        title: `Whisper util: ${input.util}`,
        params: input,
        runner: async (ctx) => {
          ctx.updateProgress({ phase: `whisper-${input.util}`, percent: 5 });
          const result = await spawnCliProcess({
            exe: exeMap[input.util],
            args,
            cwd: config.rootDir,
            signal: ctx.signal,
            registerChild: ctx.registerChild,
            onStdoutLine: (line) => ctx.appendLog('stdout', line),
            onStderrLine: (line) => {
              const pct = parseWhisperProgressLine(line);
              if (pct !== null) {
                ctx.updateProgress({ percent: pct });
              }
              ctx.appendLog('stderr', line);
            },
          });
          if (result.cancelled) return;
          if (result.exitCode !== 0) {
            throw new Error(`whisper-${input.util} exited with code ${result.exitCode}`);
          }
          if (input.util === 'quantize' && input.outputModel) {
            const outPath = path.isAbsolute(input.outputModel)
              ? input.outputModel
              : path.join(config.dirs.modelsDir, input.outputModel);
            ctx.addOutput(outPath);
          }
        },
      });

      res.status(202).json({ job });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/jobs/:id/cancel', async (req, res, next) => {
    try {
      const job = await jobManager.cancelJob(req.params.id);
      if (!job) {
        res.status(404).json({ error: 'Job not found' });
        return;
      }
      res.json({ job });
    } catch (err) {
      next(err);
    }
  });

  // Optional static frontend serving
  if (config.staticDir && fsSync.existsSync(config.staticDir)) {
    app.use(express.static(config.staticDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(path.join(config.staticDir!, 'index.html'));
    });
  }

  // Error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: message });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const broadcastWs = (event: WsEvent) => {
    const payload = JSON.stringify(event);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  };

  jobManager.on('ws', broadcastWs);

  wss.on('connection', (ws) => {
    ws.send(
      JSON.stringify({
        type: 'hello',
        timestamp: new Date().toISOString(),
        activeWhisperJobId: jobManager.getActiveWhisperJobId(),
      }),
    );
  });

  const close = async () => {
    jobManager.off('ws', broadcastWs);
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return { app, server, wss, jobManager, presetsService, config, close };
}
