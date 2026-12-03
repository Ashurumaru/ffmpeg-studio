import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createStudioServer, type StudioServer } from '../src/app.js';
import { resolveConfig } from '../src/config.js';
import { readGlossary, writeGlossary } from '../src/services/glossaryService.js';

describe('Glossary, Presets, Artifacts safety, and Range streaming in temp root', () => {
  let studio: StudioServer | null = null;
  let tempRoot: string | null = null;

  afterEach(async () => {
    if (studio) {
      await studio.close();
      studio = null;
    }
    if (tempRoot) {
      await fs.rm(tempRoot, { recursive: true, force: true });
      tempRoot = null;
    }
  });

  it('reads and writes glossary.txt in temp directory with token metrics', async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ffstudio-glossary-'));
    const glossaryPath = path.join(tempRoot, 'scripts', 'glossary.txt');

    const empty = await readGlossary(glossaryPath);
    expect(empty.activeTerms).toEqual([]);

    const saved = await writeGlossary(
      glossaryPath,
      '# comment\nруминация, гиперанализ\nассертивный\n',
    );
    expect(saved.activeTerms).toEqual(['руминация', 'гиперанализ', 'ассертивный']);
    expect(saved.charCount).toBeGreaterThan(0);

    const reloaded = await readGlossary(glossaryPath);
    expect(reloaded.activeTerms).toEqual(['руминация', 'гиперанализ', 'ассертивный']);
  });

  it('serves API endpoints (health, glossary PUT/GET, presets, artifacts security, Range 206)', async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ffstudio-api-'));
    const dataDir = path.join(tempRoot, 'data');
    await fs.mkdir(path.join(tempRoot, 'export'), { recursive: true });
    await fs.mkdir(path.join(tempRoot, 'import'), { recursive: true });
    await fs.mkdir(path.join(tempRoot, 'scripts'), { recursive: true });

    const mediaFile = path.join(tempRoot, 'import', 'sample.wav');
    await fs.writeFile(mediaFile, Buffer.from('0123456789ABCDEF'));

    const config = resolveConfig({
      rootDir: tempRoot,
      dataDir,
      port: 0,
      staticDir: null,
    });
    studio = createStudioServer(config);

    await new Promise<void>((resolve) => {
      studio!.server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = studio.server.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected address object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // Health
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    expect(health.ok).toBe(true);
    expect(health.rootDir).toBe(tempRoot);

    // Glossary PUT/GET via HTTP
    const putGloss = await fetch(`${baseUrl}/api/glossary`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '# test\nKubernetes, деплой\n' }),
    }).then((r) => r.json());
    expect(putGloss.activeTerms).toEqual(['Kubernetes', 'деплой']);

    const getGloss = await fetch(`${baseUrl}/api/glossary`).then((r) => r.json());
    expect(getGloss.activeTerms).toEqual(['Kubernetes', 'деплой']);

    // Presets seed, create, delete
    const presetsList = await fetch(`${baseUrl}/api/presets`).then((r) => r.json());
    expect(presetsList.presets.length).toBe(4);

    const createdPreset = await fetch(`${baseUrl}/api/presets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Custom RU', params: { language: 'ru' } }),
    }).then((r) => r.json());
    expect(createdPreset.preset.name).toBe('Custom RU');

    const delPreset = await fetch(`${baseUrl}/api/presets/${createdPreset.preset.id}`, {
      method: 'DELETE',
    });
    expect(delPreset.status).toBe(200);

    // Artifacts save & read + traversal block
    const saveOk = await fetch(`${baseUrl}/api/artifacts/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'sub/test.srt', content: '1\n00:00:00,000 --> 00:00:01,000\nHi\n' }),
    });
    expect(saveOk.status).toBe(200);

    const readOk = await fetch(`${baseUrl}/api/artifacts/read?path=sub/test.srt`).then((r) => r.json());
    expect(readOk.content).toContain('Hi');

    const saveTraversal = await fetch(`${baseUrl}/api/artifacts/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: '../scripts/transcribe.ps1', content: 'hacked' }),
    });
    expect(saveTraversal.status).toBe(403);

    // Media Range 206 streaming
    const rangeRes = await fetch(
      `${baseUrl}/api/media/stream?path=${encodeURIComponent(mediaFile)}`,
      { headers: { Range: 'bytes=2-5' } },
    );
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('content-range')).toBe('bytes 2-5/16');
    expect(await rangeRes.text()).toBe('2345');
  });
});
