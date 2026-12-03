import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface SpawnTaskOptions {
  exe: string;
  args: string[];
  cwd: string;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
  signal?: AbortSignal;
  registerChild?: (child: ChildProcess | null) => void;
}

export interface SpawnTaskResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  cancelled: boolean;
}

export function killProcessTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('close', () => resolve());
      killer.on('error', () => resolve());
    } else {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // ignore if already dead
      }
      resolve();
    }
  });
}

export function spawnCliProcess(opts: SpawnTaskOptions): Promise<SpawnTaskResult> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      resolve({ exitCode: null, stdout: '', stderr: '', cancelled: true });
      return;
    }

    const child = spawn(opts.exe, opts.args, {
      cwd: opts.cwd,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    opts.registerChild?.(child);

    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    let stdoutBuf = '';
    let stderrBuf = '';
    let cancelled = false;
    let settled = false;

    const flushLines = (
      buf: string,
      cb?: (line: string) => void,
    ): string => {
      // Split on \r\n, \n, or \r so progress lines (-pp / -progress) arrive immediately
      const parts = buf.split(/\r\n|\n|\r/);
      const remainder = parts.pop() ?? '';
      if (cb) {
        for (const p of parts) {
          if (p.length > 0) cb(p);
        }
      }
      return remainder;
    };

    const onAbort = () => {
      cancelled = true;
      if (child.pid) {
        void killProcessTree(child.pid);
      } else {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    };

    opts.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdoutChunks.push(chunk);
      stdoutBuf += chunk;
      stdoutBuf = flushLines(stdoutBuf, opts.onStdoutLine);
    });

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderrChunks.push(chunk);
      stderrBuf += chunk;
      stderrBuf = flushLines(stderrBuf, opts.onStderrLine);
    });

    const cleanup = () => {
      opts.signal?.removeEventListener('abort', onAbort);
      opts.registerChild?.(null);
    };

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      if (stdoutBuf.length > 0 && opts.onStdoutLine) {
        opts.onStdoutLine(stdoutBuf);
      }
      if (stderrBuf.length > 0 && opts.onStderrLine) {
        opts.onStderrLine(stderrBuf);
      }
      cleanup();
      resolve({
        exitCode: code,
        stdout: stdoutChunks.join(''),
        stderr: stderrChunks.join(''),
        cancelled,
      });
    });
  });
}

export async function cleanupJobTempFiles(tempDir: string, jobPrefix: string): Promise<string[]> {
  const removed: string[] = [];
  try {
    const entries = await fs.readdir(tempDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.startsWith(jobPrefix)) {
        const full = path.join(tempDir, entry.name);
        try {
          await fs.unlink(full);
          removed.push(full);
        } catch {
          // ignore locked/missing
        }
      }
    }
  } catch {
    // ignore missing tempDir
  }
  return removed;
}
