import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// In dev (src/) or built (dist/), parent of __dirname is server/
export const SERVER_DIR = path.resolve(__dirname, '..');

export interface AppConfig {
  port: number;
  host: string;
  version: string;
  rootDir: string;
  dataDir: string;
  presetsFile: string;
  staticDir: string | null;
  tools: {
    ffmpeg: string;
    ffprobe: string;
    ffplay: string;
    whisperCli: string;
    whisperQuantize: string;
    whisperBench: string;
    whisperVadSegments: string;
    checkPs1: string;
    setupPs1: string;
    transcribePs1: string;
    glossaryTxt: string;
  };
  dirs: {
    importDir: string;
    exportDir: string;
    modelsDir: string;
    tempDir: string;
  };
}

export function resolveConfig(overrides?: Partial<{
  rootDir: string;
  dataDir: string;
  port: number;
  staticDir: string | null;
}>): AppConfig {
  const defaultRootDir = path.resolve(SERVER_DIR, '../../ffmpeg');
  const rootDir = path.resolve(
    overrides?.rootDir ?? process.env.FFMPEG_TOOL_ROOT ?? defaultRootDir,
  );

  const defaultDataDir = path.resolve(SERVER_DIR, '../data');
  const dataDir = path.resolve(
    overrides?.dataDir ?? process.env.FFMPEG_STUDIO_DATA_DIR ?? defaultDataDir,
  );

  let staticDir: string | null = null;
  if (overrides?.staticDir !== undefined) {
    staticDir = overrides.staticDir;
  } else if (process.env.FFMPEG_STUDIO_STATIC_DIR) {
    staticDir = path.resolve(process.env.FFMPEG_STUDIO_STATIC_DIR);
  } else {
    const candidate = path.resolve(SERVER_DIR, '../web/dist');
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      staticDir = candidate;
    }
  }

  const envPort = process.env.FFMPEG_STUDIO_PORT
    ? Number(process.env.FFMPEG_STUDIO_PORT)
    : undefined;
  const port = overrides?.port ?? (envPort && Number.isFinite(envPort) ? envPort : 4785);

  return {
    port,
    host: '127.0.0.1',
    version: '1.0.0',
    rootDir,
    dataDir,
    presetsFile: path.join(dataDir, 'presets.json'),
    staticDir,
    tools: {
      ffmpeg: path.join(rootDir, 'tools', 'ffmpeg', 'bin', 'ffmpeg.exe'),
      ffprobe: path.join(rootDir, 'tools', 'ffmpeg', 'bin', 'ffprobe.exe'),
      ffplay: path.join(rootDir, 'tools', 'ffmpeg', 'bin', 'ffplay.exe'),
      whisperCli: path.join(rootDir, 'tools', 'whisper', 'whisper-cli.exe'),
      whisperQuantize: path.join(rootDir, 'tools', 'whisper', 'whisper-quantize.exe'),
      whisperBench: path.join(rootDir, 'tools', 'whisper', 'whisper-bench.exe'),
      whisperVadSegments: path.join(
        rootDir,
        'tools',
        'whisper',
        'whisper-vad-speech-segments.exe',
      ),
      checkPs1: path.join(rootDir, 'scripts', 'check.ps1'),
      setupPs1: path.join(rootDir, 'scripts', 'setup.ps1'),
      transcribePs1: path.join(rootDir, 'scripts', 'transcribe.ps1'),
      glossaryTxt: path.join(rootDir, 'scripts', 'glossary.txt'),
    },
    dirs: {
      importDir: path.join(rootDir, 'import'),
      exportDir: path.join(rootDir, 'export'),
      modelsDir: path.join(rootDir, 'models'),
      tempDir: path.join(rootDir, 'temp'),
    },
  };
}
