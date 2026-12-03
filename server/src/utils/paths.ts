import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from '../config.js';

export const MEDIA_EXTENSIONS = new Set([
  '.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.oga', '.opus', '.wma', '.amr',
  '.aif', '.aiff', '.ac3', '.mka', '.caf',
  '.mp4', '.m4v', '.mkv', '.mov', '.avi', '.webm', '.wmv', '.flv', '.mpg', '.mpeg',
  '.ts', '.mts', '.m2ts', '.3gp', '.ogv', '.vob',
]);

export const ARTIFACT_SUFFIXES = [
  '.dialogue.txt',
  '.dialogue.srt',
  '.dialogue.log',
  '.them.srt',
  '.me.srt',
  '.them.wav',
  '.me.wav',
  '.txt',
  '.srt',
  '.vtt',
  '.json',
  '.lrc',
  '.csv',
] as const;

export interface ScannedFile {
  name: string;
  relativePath: string;
  fullPath: string;
  size: number;
  mtime: string;
  ext: string;
  isMedia: boolean;
}

export interface ArtifactGroup {
  baseKey: string;
  baseName: string;
  directory: string;
  isDialogue: boolean;
  hasLeakLog: boolean;
  updatedAt: string;
  artifacts: Record<string, ScannedFile>;
}

/**
 * Checks whether targetPath resides inside parentDir (case-insensitive on Windows).
 */
export function isPathInside(targetPath: string, parentDir: string): boolean {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedParent = path.resolve(parentDir);
  if (process.platform === 'win32') {
    const t = resolvedTarget.toLowerCase();
    const p = resolvedParent.toLowerCase();
    if (t === p) return true;
    const prefix = p.endsWith(path.sep) ? p : p + path.sep;
    return t.startsWith(prefix);
  }
  if (resolvedTarget === resolvedParent) return true;
  const prefix = resolvedParent.endsWith(path.sep) ? resolvedParent : resolvedParent + path.sep;
  return resolvedTarget.startsWith(prefix);
}

/**
 * Returns path relative to rootDir if inside rootDir (to keep whisper-cli args ASCII/relative),
 * otherwise returns the resolved path.
 */
export function getToolPath(fullPath: string, rootDir: string): string {
  const resolved = path.resolve(fullPath);
  const resolvedRoot = path.resolve(rootDir);
  if (isPathInside(resolved, resolvedRoot)) {
    const rel = path.relative(resolvedRoot, resolved);
    return rel || '.';
  }
  return resolved;
}

export function resolveOutputDir(outputDir: string, rootDir: string): string {
  return path.isAbsolute(outputDir) ? outputDir : path.resolve(rootDir, outputDir);
}

/**
 * Resolves a user-supplied path against a default base directory, ensuring it stays within allowedRoots.
 */
export function resolveSafePath(
  inputPath: string,
  defaultBaseDir: string,
  allowedRoots: string[],
): string {
  const candidate = path.isAbsolute(inputPath)
    ? path.resolve(inputPath)
    : path.resolve(defaultBaseDir, inputPath);

  const allowed = allowedRoots.some((root) => isPathInside(candidate, root));
  if (!allowed) {
    throw new Error(`Access denied: path is outside allowed directories (${inputPath})`);
  }
  return candidate;
}

export async function walkDirectoryFiles(
  dir: string,
  baseDir: string = dir,
): Promise<ScannedFile[]> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const results: ScannedFile[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = await walkDirectoryFiles(fullPath, baseDir);
      results.push(...nested);
    } else if (entry.isFile()) {
      try {
        const st = await fs.stat(fullPath);
        const ext = path.extname(entry.name).toLowerCase();
        results.push({
          name: entry.name,
          relativePath: path.relative(baseDir, fullPath).replace(/\\/g, '/'),
          fullPath,
          size: st.size,
          mtime: st.mtime.toISOString(),
          ext,
          isMedia: MEDIA_EXTENSIONS.has(ext),
        });
      } catch {
        // Ignore transient or unreadable files
      }
    }
  }

  results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return results;
}

export function splitArtifactSuffix(fileName: string): { baseName: string; suffix: string } | null {
  const lower = fileName.toLowerCase();
  for (const suffix of ARTIFACT_SUFFIXES) {
    if (lower.endsWith(suffix)) {
      return {
        baseName: fileName.slice(0, fileName.length - suffix.length),
        suffix: suffix.slice(1), // without leading dot
      };
    }
  }
  return null;
}

export function groupExportArtifacts(files: ScannedFile[]): ArtifactGroup[] {
  const groups = new Map<string, ArtifactGroup>();

  for (const file of files) {
    const split = splitArtifactSuffix(file.name);
    if (!split) continue;

    const dir = path.posix.dirname(file.relativePath);
    const cleanDir = dir === '.' ? '' : dir;
    const baseKey = cleanDir ? `${cleanDir}/${split.baseName}` : split.baseName;

    let group = groups.get(baseKey);
    if (!group) {
      group = {
        baseKey,
        baseName: split.baseName,
        directory: cleanDir,
        isDialogue: false,
        hasLeakLog: false,
        updatedAt: file.mtime,
        artifacts: {},
      };
      groups.set(baseKey, group);
    }

    group.artifacts[split.suffix] = file;
    if (file.mtime > group.updatedAt) {
      group.updatedAt = file.mtime;
    }
    if (
      split.suffix === 'dialogue.txt' ||
      split.suffix === 'dialogue.srt' ||
      split.suffix === 'them.srt' ||
      split.suffix === 'me.srt' ||
      split.suffix === 'dialogue.log'
    ) {
      group.isDialogue = true;
    }
    if (split.suffix === 'dialogue.log') {
      group.hasLeakLog = true;
    }
  }

  return Array.from(groups.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function scanWorkspaceFiles(config: AppConfig) {
  const [importFiles, exportFiles] = await Promise.all([
    walkDirectoryFiles(config.dirs.importDir),
    walkDirectoryFiles(config.dirs.exportDir),
  ]);
  const artifactGroups = groupExportArtifacts(exportFiles);
  return {
    importDir: config.dirs.importDir,
    exportDir: config.dirs.exportDir,
    importFiles,
    exportFiles,
    artifactGroups,
  };
}

export async function browseDirectory(dirPath: string | undefined, config: AppConfig) {
  const targetDir = dirPath && dirPath.trim() ? path.resolve(dirPath) : config.rootDir;
  const st = await fs.stat(targetDir);
  if (!st.isDirectory()) {
    throw new Error(`Not a directory: ${targetDir}`);
  }

  const entries = await fs.readdir(targetDir, { withFileTypes: true });
  const directories: Array<{ name: string; fullPath: string }> = [];
  const files: Array<{
    name: string;
    fullPath: string;
    size: number;
    mtime: string;
    ext: string;
    isMedia: boolean;
  }> = [];

  for (const entry of entries) {
    const fullPath = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      directories.push({ name: entry.name, fullPath });
    } else if (entry.isFile()) {
      try {
        const fst = await fs.stat(fullPath);
        const ext = path.extname(entry.name).toLowerCase();
        files.push({
          name: entry.name,
          fullPath,
          size: fst.size,
          mtime: fst.mtime.toISOString(),
          ext,
          isMedia: MEDIA_EXTENSIONS.has(ext),
        });
      } catch {
        // skip unreadable
      }
    }
  }

  directories.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => a.name.localeCompare(b.name));

  const parentDir = path.dirname(targetDir);
  return {
    currentDir: targetDir,
    parentDir: parentDir !== targetDir ? parentDir : null,
    quickRoots: [
      { label: 'Import', path: config.dirs.importDir },
      { label: 'Export', path: config.dirs.exportDir },
      { label: 'Project Root', path: config.rootDir },
    ],
    directories,
    files,
  };
}
