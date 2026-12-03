import fs from 'node:fs/promises';
import path from 'node:path';
import type { GlossaryInfo } from '../types.js';
import { parseGlossaryContent } from '../utils/parsers.js';

export async function readGlossary(glossaryPath: string): Promise<GlossaryInfo> {
  try {
    const content = await fs.readFile(glossaryPath, 'utf8');
    return parseGlossaryContent(content);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return parseGlossaryContent('');
    }
    throw err;
  }
}

export async function writeGlossary(glossaryPath: string, content: string): Promise<GlossaryInfo> {
  await fs.mkdir(path.dirname(glossaryPath), { recursive: true });
  // Preserve CRLF on Windows consistency with .gitattributes for *.txt
  const normalized = content.replace(/\r?\n/g, '\r\n');
  await fs.writeFile(glossaryPath, normalized, 'utf8');
  return parseGlossaryContent(normalized);
}
