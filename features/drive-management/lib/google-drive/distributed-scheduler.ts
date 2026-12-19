import { randomUUID } from 'node:crypto';
import { computeExponentialBackoffMs } from './scheduler';

export type DistributedJobType =
  | 'FULL_SYNC'
  | 'INCREMENTAL_SYNC'
  | 'FOLDER_MAP'
  | 'DOCUMENT_SYNC'
  | 'PERMISSION_SYNC';

export type DistributedJobStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'SUCCEEDED'
  | 'RETRYING'
  | 'DEAD_LETTER';

export interface DriveSyncJobRecord {
  id: string;
  workspaceId: string;
  jobType: DistributedJobType;
  status: DistributedJobStatus;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
  nextRunAt: Date;
  lockedAt: Date | null;
  lockedBy: string | null;
  leaseExpiresAt: Date | null;
  fencingToken: number;
  lastError: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface EnqueueDriveSyncJobInput {
  workspaceId: string;
  jobType: DistributedJobType;
  idempotencyKey?: string;
  payload?: Record<string, unknown>;
  maxAttempts?: number;
  nextRunAt?: Date;
}

export interface DistributedJobStore {
  enqueue(input: EnqueueDriveSyncJobInput): Promise<{ job: DriveSyncJobRecord; deduplicated: boolean }>;
  claimNextBatch(params: {
    workerId: string;
    batchSize: number;
    leaseDurationMs: number;
    now: Date;
  }): Promise<DriveSyncJobRecord[]>;
  markSucceeded(
    jobId: string,
    workerId: string,
    fencingToken: number,
    now: Date
  ): Promise<boolean>;
  markFailedOrRetry(params: {
    jobId: string;
    workerId: string;
    fencingToken: number;
    errorMessage: string;
    now: Date;
    retryAfterMs?: number;
    baseDelayMs?: number;
  }): Promise<DriveSyncJobRecord | null>;
}

/**
 * Computes a deterministic Retry-After delay (ms) from an HTTP header or falls back
 * to exponential backoff capped at maxDelayMs.
 */
export function resolveRetryDelayMs(input: {
  attempt: number;
  retryAfterHeader?: string | null;
  baseDelayMs?: number;
  maxDelayMs?: number;
}): number {
  const maxDelayMs = input.maxDelayMs ?? 300_000;
  const raw = input.retryAfterHeader?.trim();
  if (raw) {
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(maxDelayMs, Math.ceil(seconds * 1000));
    }
    const parsedDate = Date.parse(raw);
    if (Number.isFinite(parsedDate)) {
      const diff = parsedDate - Date.now();
      if (diff > 0) return Math.min(maxDelayMs, diff);
    }
  }
  return computeExponentialBackoffMs(input.attempt, input.baseDelayMs ?? 5_000, maxDelayMs);
}

/**
 * Atomic, lease-based in-memory DistributedJobStore matching the exact semantics
 * of the staged PostgreSQL `DriveSyncJob` table (`FOR UPDATE SKIP LOCKED` + lease expiry).
 * Used for deterministic automated concurrency testing without touching production DB.
 */
export class InMemoryDistributedJobStore implements DistributedJobStore {
  private readonly jobs = new Map<string, DriveSyncJobRecord>();

  public getAll(): DriveSyncJobRecord[] {
    return Array.from(this.jobs.values()).map((j) => ({ ...j }));
  }

  public getById(id: string): DriveSyncJobRecord | null {
    const j = this.jobs.get(id);
    return j ? { ...j } : null;
  }

  public async enqueue(
    input: EnqueueDriveSyncJobInput
  ): Promise<{ job: DriveSyncJobRecord; deduplicated: boolean }> {
    const workspaceId = input.workspaceId.trim();
    if (!workspaceId) {
      throw new Error('Workspace context is required to enqueue a Drive sync job.');
    }

    const key =
      input.idempotencyKey?.trim() || `${workspaceId}:${input.jobType}:active`;

    for (const existing of this.jobs.values()) {
      if (
        existing.workspaceId === workspaceId &&
        existing.idempotencyKey === key &&
        (existing.status === 'PENDING' ||
          existing.status === 'RUNNING' ||
          existing.status === 'RETRYING')
      ) {
        return { job: { ...existing }, deduplicated: true };
      }
    }

    const now = new Date();
    const job: DriveSyncJobRecord = {
      id: randomUUID(),
      workspaceId,
      jobType: input.jobType,
      status: 'PENDING',
      idempotencyKey: key,
      payload: input.payload ?? {},
      attempts: 0,
      maxAttempts: Math.max(1, input.maxAttempts ?? 3),
      nextRunAt: input.nextRunAt ?? now,
      lockedAt: null,
      lockedBy: null,
      leaseExpiresAt: null,
      fencingToken: 0,
      lastError: '',
      createdAt: now,
      updatedAt: now,
    };

    this.jobs.set(job.id, job);
    return { job: { ...job }, deduplicated: false };
  }

  public async claimNextBatch(params: {
    workerId: string;
    batchSize: number;
    leaseDurationMs: number;
    now: Date;
  }): Promise<DriveSyncJobRecord[]> {
    const claimed: DriveSyncJobRecord[] = [];
    const activeWorkspaces = new Set<string>();

    // Track workspaces holding an unexpired lease
    for (const j of this.jobs.values()) {
      if (
        j.status === 'RUNNING' &&
        j.leaseExpiresAt &&
        j.leaseExpiresAt.getTime() > params.now.getTime()
      ) {
        activeWorkspaces.add(j.workspaceId);
      }
    }

    const candidates = Array.from(this.jobs.values())
      .filter((j) => {
        const due = j.nextRunAt.getTime() <= params.now.getTime();
        const isPending = j.status === 'PENDING' || j.status === 'RETRYING';
        const isExpiredLease =
          j.status === 'RUNNING' &&
          (!j.leaseExpiresAt || j.leaseExpiresAt.getTime() <= params.now.getTime());
        return (isPending && due) || isExpiredLease;
      })
      .sort((a, b) => a.nextRunAt.getTime() - b.nextRunAt.getTime());

    for (const job of candidates) {
      if (claimed.length >= params.batchSize) break;
      if (activeWorkspaces.has(job.workspaceId)) continue; // 1 active job per workspace

      job.status = 'RUNNING';
      job.attempts += 1;
      job.fencingToken += 1;
      job.lockedAt = params.now;
      job.lockedBy = params.workerId;
      job.leaseExpiresAt = new Date(params.now.getTime() + params.leaseDurationMs);
      job.updatedAt = params.now;

      activeWorkspaces.add(job.workspaceId);
      claimed.push({ ...job });
    }

    return claimed;
  }

  public async markSucceeded(
    jobId: string,
    workerId: string,
    fencingToken: number,
    now: Date
  ): Promise<boolean> {
    const job = this.jobs.get(jobId);
    if (
      !job ||
      job.status !== 'RUNNING' ||
      job.lockedBy !== workerId ||
      job.fencingToken !== fencingToken
    ) {
      return false;
    }
    job.status = 'SUCCEEDED';
    job.lockedAt = null;
    job.lockedBy = null;
    job.leaseExpiresAt = null;
    job.lastError = '';
    job.updatedAt = now;
    return true;
  }

  public async markFailedOrRetry(params: {
    jobId: string;
    workerId: string;
    fencingToken: number;
    errorMessage: string;
    now: Date;
    retryAfterMs?: number;
    baseDelayMs?: number;
  }): Promise<DriveSyncJobRecord | null> {
    const job = this.jobs.get(params.jobId);
    if (
      !job ||
      job.status !== 'RUNNING' ||
      job.lockedBy !== params.workerId ||
      job.fencingToken !== params.fencingToken
    ) {
      return null;
    }

    const exhausted = job.attempts >= job.maxAttempts;
    const delayMs =
      params.retryAfterMs ??
      computeExponentialBackoffMs(job.attempts, params.baseDelayMs ?? 5_000);

    job.status = exhausted ? 'DEAD_LETTER' : 'RETRYING';
    job.nextRunAt = exhausted
      ? job.nextRunAt
      : new Date(params.now.getTime() + delayMs);
    job.lockedAt = null;
    job.lockedBy = null;
    job.leaseExpiresAt = null;
    job.lastError = params.errorMessage.slice(0, 500);
    job.updatedAt = params.now;

    return { ...job };
  }
}

export interface DistributedBatchSummary {
  workerId: string;
  claimedCount: number;
  succeededCount: number;
  retriedCount: number;
  deadLetterCount: number;
  stoppedForTimeBudget: boolean;
}

/**
 * Claims and executes a bounded batch of Drive sync jobs without holding
 * any database transaction open during external Google Drive API calls.
 */
export async function processDistributedDriveSyncBatch(params: {
  store: DistributedJobStore;
  workerId?: string;
  batchSize?: number;
  leaseDurationMs?: number;
  timeBudgetMs?: number;
  now?: () => Date;
  executor: (job: DriveSyncJobRecord) => Promise<void>;
}): Promise<DistributedBatchSummary> {
  const workerId = params.workerId ?? `vercel-${randomUUID().slice(0, 8)}`;
  const batchSize = Math.max(1, Math.min(params.batchSize ?? 5, 25));
  const leaseDurationMs = Math.max(10_000, params.leaseDurationMs ?? 60_000);
  const timeBudgetMs = Math.max(1_000, params.timeBudgetMs ?? 45_000);
  const nowFn = params.now ?? (() => new Date());
  const startedAt = nowFn().getTime();

  const jobs = await params.store.claimNextBatch({
    workerId,
    batchSize,
    leaseDurationMs,
    now: nowFn(),
  });

  const summary: DistributedBatchSummary = {
    workerId,
    claimedCount: jobs.length,
    succeededCount: 0,
    retriedCount: 0,
    deadLetterCount: 0,
    stoppedForTimeBudget: false,
  };

  for (const job of jobs) {
    if (nowFn().getTime() - startedAt >= timeBudgetMs) {
      summary.stoppedForTimeBudget = true;
      await params.store.markFailedOrRetry({
        jobId: job.id,
        workerId,
        fencingToken: job.fencingToken,
        errorMessage: 'Deferred: Vercel execution time budget reached.',
        now: nowFn(),
        retryAfterMs: 1_000,
      });
      summary.retriedCount += 1;
      continue;
    }

    try {
      await params.executor(job);
      const committed = await params.store.markSucceeded(
        job.id,
        workerId,
        job.fencingToken,
        nowFn()
      );
      if (committed) {
        summary.succeededCount += 1;
      }
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : 'Google Drive sync job failed.';
      const retryAfterHeader =
        typeof err === 'object' &&
        err !== null &&
        'retryAfterHeader' in err &&
        typeof (err as { retryAfterHeader?: unknown }).retryAfterHeader === 'string'
          ? (err as { retryAfterHeader: string }).retryAfterHeader
          : null;

      const retryAfterMs = retryAfterHeader
        ? resolveRetryDelayMs({ attempt: job.attempts, retryAfterHeader })
        : undefined;

      const updated = await params.store.markFailedOrRetry({
        jobId: job.id,
        workerId,
        fencingToken: job.fencingToken,
        errorMessage,
        now: nowFn(),
        retryAfterMs,
      });
      if (updated) {
        if (updated.status === 'DEAD_LETTER') {
          summary.deadLetterCount += 1;
        } else {
          summary.retriedCount += 1;
        }
      }
    }
  }

  return summary;
}
