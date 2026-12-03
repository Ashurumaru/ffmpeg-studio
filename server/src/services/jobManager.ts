import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import type { JobKind, JobLogEntry, JobProgress, JobRecord, WsEvent } from '../types.js';
import { cleanupJobTempFiles, killProcessTree } from './processRunner.js';

export interface JobExecutionContext {
  job: JobRecord;
  signal: AbortSignal;
  tempPrefix: string;
  registerChild: (child: ChildProcess | null) => void;
  appendLog: (stream: JobLogEntry['stream'], text: string) => void;
  updateProgress: (patch: Partial<JobProgress>) => void;
  addOutput: (filePath: string) => void;
}

export type JobRunnerFn = (ctx: JobExecutionContext) => Promise<void>;

const MAX_LOG_ENTRIES = 2000;

export class JobManager extends EventEmitter {
  private jobs = new Map<string, JobRecord>();
  private jobOrder: string[] = [];
  private whisperQueue: Array<{ jobId: string; runner: JobRunnerFn }> = [];
  private activeWhisperJobId: string | null = null;
  private abortControllers = new Map<string, AbortController>();
  private activeChildren = new Map<string, ChildProcess>();
  private tempPrefixes = new Map<string, string>();
  private tempDir: string;

  constructor(tempDir: string) {
    super();
    this.tempDir = tempDir;
  }

  public getActiveWhisperJobId(): string | null {
    return this.activeWhisperJobId;
  }

  public listJobs(): JobRecord[] {
    return [...this.jobOrder]
      .reverse()
      .map((id) => this.jobs.get(id)!)
      .filter(Boolean);
  }

  public getJob(id: string): JobRecord | undefined {
    return this.jobs.get(id);
  }

  public enqueueJob(opts: {
    kind: JobKind;
    heavyWhisper: boolean;
    title: string;
    params: Record<string, unknown>;
    runner: JobRunnerFn;
  }): JobRecord {
    const id = `job-${Date.now()}-${randomUUID().slice(0, 8)}`;
    const record: JobRecord = {
      id,
      kind: opts.kind,
      heavyWhisper: opts.heavyWhisper,
      title: opts.title,
      status: 'queued',
      createdAt: new Date().toISOString(),
      progress: {
        percent: 0,
        phase: 'queued',
      },
      params: opts.params,
      logs: [],
      outputs: [],
    };

    this.jobs.set(id, record);
    this.jobOrder.push(id);
    this.tempPrefixes.set(id, id);
    this.abortControllers.set(id, new AbortController());

    this.emitWs('job:created', id, this.serializeSummary(record));

    if (opts.heavyWhisper) {
      this.whisperQueue.push({ jobId: id, runner: opts.runner });
      void this.pumpWhisperQueue();
    } else {
      void this.executeJob(id, opts.runner);
    }

    return record;
  }

  public async cancelJob(id: string): Promise<JobRecord | null> {
    const job = this.jobs.get(id);
    if (!job) return null;

    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      return job;
    }

    const ac = this.abortControllers.get(id);
    ac?.abort();

    if (job.status === 'queued') {
      // Remove from whisperQueue if queued
      this.whisperQueue = this.whisperQueue.filter((item) => item.jobId !== id);
      job.status = 'cancelled';
      job.finishedAt = new Date().toISOString();
      job.progress = { ...job.progress, phase: 'cancelled' };
      this.appendLogInternal(job, 'system', 'Job cancelled while queued.');
      this.emitWs('job:cancelled', id, this.serializeSummary(job));
      return job;
    }

    // Running job: terminate child process tree and clean temp files
    const child = this.activeChildren.get(id);
    if (child?.pid) {
      await killProcessTree(child.pid);
    }
    const prefix = this.tempPrefixes.get(id) ?? id;
    const removed = await cleanupJobTempFiles(this.tempDir, prefix);
    if (removed.length > 0) {
      this.appendLogInternal(job, 'system', `Cleaned up ${removed.length} temporary file(s).`);
    }

    return job;
  }

  private async pumpWhisperQueue(): Promise<void> {
    if (this.activeWhisperJobId !== null) return;
    const next = this.whisperQueue.shift();
    if (!next) return;

    const job = this.jobs.get(next.jobId);
    if (!job || job.status === 'cancelled') {
      void this.pumpWhisperQueue();
      return;
    }

    this.activeWhisperJobId = next.jobId;
    try {
      await this.executeJob(next.jobId, next.runner);
    } finally {
      if (this.activeWhisperJobId === next.jobId) {
        this.activeWhisperJobId = null;
      }
      void this.pumpWhisperQueue();
    }
  }

  private async executeJob(id: string, runner: JobRunnerFn): Promise<void> {
    const job = this.jobs.get(id);
    const ac = this.abortControllers.get(id);
    if (!job || !ac || ac.signal.aborted) return;

    job.status = 'running';
    job.startedAt = new Date().toISOString();
    job.progress = { ...job.progress, phase: 'starting', percent: 0 };
    this.emitWs('job:updated', id, this.serializeSummary(job));

    const ctx: JobExecutionContext = {
      job,
      signal: ac.signal,
      tempPrefix: this.tempPrefixes.get(id) ?? id,
      registerChild: (child) => {
        if (child) {
          this.activeChildren.set(id, child);
        } else {
          this.activeChildren.delete(id);
        }
      },
      appendLog: (stream, text) => {
        this.appendLogInternal(job, stream, text);
      },
      updateProgress: (patch) => {
        job.progress = { ...job.progress, ...patch };
        this.emitWs('job:progress', id, { progress: job.progress });
      },
      addOutput: (filePath) => {
        if (!job.outputs.includes(filePath)) {
          job.outputs.push(filePath);
        }
      },
    };

    try {
      await runner(ctx);
      if (ac.signal.aborted) {
        job.status = 'cancelled';
        job.finishedAt = new Date().toISOString();
        job.progress = { ...job.progress, phase: 'cancelled' };
        this.emitWs('job:cancelled', id, this.serializeSummary(job));
      } else {
        job.status = 'completed';
        job.finishedAt = new Date().toISOString();
        job.progress = { ...job.progress, phase: 'completed', percent: 100 };
        this.emitWs('job:completed', id, this.serializeSummary(job));
      }
    } catch (err) {
      if (ac.signal.aborted) {
        job.status = 'cancelled';
        job.finishedAt = new Date().toISOString();
        job.progress = { ...job.progress, phase: 'cancelled' };
        this.emitWs('job:cancelled', id, this.serializeSummary(job));
      } else {
        const message = err instanceof Error ? err.message : String(err);
        job.status = 'failed';
        job.error = message;
        job.finishedAt = new Date().toISOString();
        job.progress = { ...job.progress, phase: 'failed' };
        this.appendLogInternal(job, 'stderr', `ERROR: ${message}`);
        this.emitWs('job:failed', id, { ...this.serializeSummary(job), error: message });
      }
    } finally {
      this.activeChildren.delete(id);
      const prefix = this.tempPrefixes.get(id) ?? id;
      await cleanupJobTempFiles(this.tempDir, prefix);
    }
  }

  private appendLogInternal(job: JobRecord, stream: JobLogEntry['stream'], text: string) {
    const entry: JobLogEntry = {
      timestamp: new Date().toISOString(),
      stream,
      text,
    };
    job.logs.push(entry);
    if (job.logs.length > MAX_LOG_ENTRIES) {
      job.logs.splice(0, job.logs.length - MAX_LOG_ENTRIES);
    }
    this.emitWs('job:log', job.id, entry);
  }

  private serializeSummary(job: JobRecord) {
    return {
      id: job.id,
      kind: job.kind,
      heavyWhisper: job.heavyWhisper,
      title: job.title,
      status: job.status,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      progress: job.progress,
      outputs: job.outputs,
      error: job.error,
    };
  }

  private emitWs(type: WsEvent['type'], jobId: string, payload: unknown) {
    const event: WsEvent = {
      type,
      jobId,
      timestamp: new Date().toISOString(),
      payload,
    };
    this.emit('ws', event);
  }
}
