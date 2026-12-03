import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from '../config.js';
import type { EnvCheckResult } from '../types.js';
import { parseCheckPs1Output } from '../utils/parsers.js';
import { spawnCliProcess } from './processRunner.js';

export async function scanModelsDirectory(modelsDir: string): Promise<EnvCheckResult['models']> {
  try {
    const entries = await fs.readdir(modelsDir, { withFileTypes: true });
    const models: EnvCheckResult['models'] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.bin')) continue;
      if (/^ggml-silero-/i.test(entry.name)) continue;
      const fullPath = path.join(modelsDir, entry.name);
      const st = await fs.stat(fullPath);
      models.push({
        name: entry.name,
        path: fullPath,
        sizeBytes: st.size,
        sizeMb: Math.round(st.size / (1024 * 1024)),
        isPrimary: entry.name.toLowerCase() === 'ggml-large-v3.bin',
      });
    }
    models.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name));
    return models;
  } catch {
    return [];
  }
}

export async function runEnvCheck(config: AppConfig): Promise<EnvCheckResult> {
  const models = await scanModelsDirectory(config.dirs.modelsDir);
  const res = await spawnCliProcess({
    exe: 'powershell.exe',
    args: [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `[Console]::OutputEncoding = [Text.Encoding]::UTF8; & '${config.tools.checkPs1.replace(/'/g, "''")}'`,
    ],
    cwd: config.rootDir,
  });

  const combined = `${res.stdout}\n${res.stderr}`;
  return parseCheckPs1Output(combined, res.exitCode ?? 1, models);
}
