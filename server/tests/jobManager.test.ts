import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { JobManager } from '../src/services/jobManager.js';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('JobManager sequential Whisper queue', () => {
  it('never runs more than 1 heavyWhisper job concurrently', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffstudio-jm-'));
    try {
      const jm = new JobManager(tempDir);
      let activeWhisper = 0;
      let maxObservedWhisper = 0;
      const executionOrder: number[] = [];

      const makeWhisperJob = (idx: number) =>
        jm.enqueueJob({
          kind: 'transcribe',
          heavyWhisper: true,
          title: `Whisper ${idx}`,
          params: { idx },
          runner: async () => {
            activeWhisper++;
            maxObservedWhisper = Math.max(maxObservedWhisper, activeWhisper);
            executionOrder.push(idx);
            await delay(40);
            activeWhisper--;
          },
        });

      const j1 = makeWhisperJob(1);
      const j2 = makeWhisperJob(2);
      const j3 = makeWhisperJob(3);

      // While j1 runs, j2 and j3 must remain queued
      await delay(10);
      expect(jm.getActiveWhisperJobId()).toBe(j1.id);
      expect(jm.getJob(j2.id)?.status).toBe('queued');
      expect(jm.getJob(j3.id)?.status).toBe('queued');

      // Wait for all 3 to complete
      await delay(200);
      expect(maxObservedWhisper).toBe(1);
      expect(executionOrder).toEqual([1, 2, 3]);
      expect(jm.getJob(j1.id)?.status).toBe('completed');
      expect(jm.getJob(j2.id)?.status).toBe('completed');
      expect(jm.getJob(j3.id)?.status).toBe('completed');
      expect(jm.getActiveWhisperJobId()).toBeNull();
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('cancels a queued job immediately without running it', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffstudio-jm-cancel-'));
    try {
      const jm = new JobManager(tempDir);
      let ranSecond = false;

      const j1 = jm.enqueueJob({
        kind: 'transcribe',
        heavyWhisper: true,
        title: 'First',
        params: {},
        runner: async () => {
          await delay(60);
        },
      });
      const j2 = jm.enqueueJob({
        kind: 'transcribe',
        heavyWhisper: true,
        title: 'Second',
        params: {},
        runner: async () => {
          ranSecond = true;
        },
      });

      await delay(10);
      await jm.cancelJob(j2.id);
      expect(jm.getJob(j2.id)?.status).toBe('cancelled');

      await delay(90);
      expect(ranSecond).toBe(false);
      expect(jm.getJob(j1.id)?.status).toBe('completed');
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
