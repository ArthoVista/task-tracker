import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  ALLOWED_DOCUMENT_EXTENSIONS,
  MAX_DOCUMENT_SIZE_BYTES,
} from '../../constants';
import { extractFileExtension } from '../../utils';

export type SyncJobStatus =
  | 'IDLE'
  | 'QUEUED'
  | 'RUNNING'
  | 'SUCCEEDED'
  | 'RETRYING'
  | 'DEAD_LETTER';

export type SyncMode = 'FULL' | 'INCREMENTAL';

export interface WorkspaceSyncJobState {
  workspaceId: string;
  mode: SyncMode;
  status: SyncJobStatus;
  attempts: number;
  maxRetries: number;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  nextScheduledAt: string | null;
  lastError: string | null;
}

export interface FileSecurityInspectionResult {
  checksumSha256: string;
  extension: string;
  sizeBytes: number;
  safeExtension: boolean;
  suspiciousDoubleExtension: boolean;
  withinSizeLimit: boolean;
  passed: boolean;
  malwareScanStatus: 'NOT_CONFIGURED';
  issues: string[];
}

const SUSPICIOUS_EXEC_EXT_REGEX =
  /\.(exe|bat|cmd|sh|ps1|vbs|js|msi|jar|scr|com|pif|dll|php|py|rb)$/i;

export function computeExponentialBackoffMs(
  attempt: number,
  baseDelayMs = 2_000,
  maxDelayMs = 300_000
): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  return Math.min(maxDelayMs, baseDelayMs * 2 ** (safeAttempt - 1));
}

/**
 * Performs local deterministic file integrity checks (SHA-256 checksum, size,
 * allowed extension, double-extension check). Never claims malware scanning
 * unless an external AV engine is actually integrated.
 */
export function inspectFileSecurityMetadata(input: {
  fileName: string;
  sizeBytes: number;
  buffer: Uint8Array;
}): FileSecurityInspectionResult {
  const baseName = path.basename(input.fileName.trim());
  const ext = extractFileExtension(baseName) ?? '';
  const safeExtension = Boolean(
    ext && (ALLOWED_DOCUMENT_EXTENSIONS as readonly string[]).includes(ext)
  );
  const withinSizeLimit =
    Number.isFinite(input.sizeBytes) &&
    input.sizeBytes > 0 &&
    input.sizeBytes <= MAX_DOCUMENT_SIZE_BYTES;

  const stripped = baseName.replace(/\.[^.]+$/, '');
  const suspiciousDoubleExtension = SUSPICIOUS_EXEC_EXT_REGEX.test(stripped);

  const issues: string[] = [];
  if (!safeExtension) issues.push(`Disallowed file extension: ${ext || 'none'}`);
  if (!withinSizeLimit) {
    issues.push(`File size (${input.sizeBytes} bytes) is outside allowed limits.`);
  }
  if (suspiciousDoubleExtension) {
    issues.push('Suspicious double extension detected in file name.');
  }

  return {
    checksumSha256: createHash('sha256').update(input.buffer).digest('hex'),
    extension: ext,
    sizeBytes: input.sizeBytes,
    safeExtension,
    suspiciousDoubleExtension,
    withinSizeLimit,
    passed: issues.length === 0,
    malwareScanStatus: 'NOT_CONFIGURED',
    issues,
  };
}

/**
 * Workspace-isolated in-process sync scheduler with per-workspace concurrency locks,
 * duplicate job prevention, exponential backoff retries, dead-letter tracking,
 * and graceful shutdown support.
 */
export class DriveWorkspaceSyncScheduler {
  private readonly activeLocks = new Set<string>();
  private readonly jobs = new Map<string, WorkspaceSyncJobState>();
  private shuttingDown = false;

  private assertWorkspaceId(workspaceId: string): string {
    const normalized = workspaceId.trim();
    if (!normalized) {
      throw new Error('Workspace context is required for background sync scheduling.');
    }
    return normalized;
  }

  public getJobState(workspaceId: string): WorkspaceSyncJobState | null {
    return this.jobs.get(this.assertWorkspaceId(workspaceId)) ?? null;
  }

  public isWorkspaceRunning(workspaceId: string): boolean {
    return this.activeLocks.has(this.assertWorkspaceId(workspaceId));
  }

  public requestShutdown(): void {
    this.shuttingDown = true;
  }

  public resetForTests(): void {
    this.activeLocks.clear();
    this.jobs.clear();
    this.shuttingDown = false;
  }

  public async runWorkspaceSync(input: {
    workspaceId: string;
    mode: SyncMode;
    maxRetries?: number;
    baseDelayMs?: number;
    now?: () => Date;
    executor: (ctx: { workspaceId: string; mode: SyncMode; attempt: number }) => Promise<void>;
  }): Promise<{ started: boolean; skippedReason?: string; state: WorkspaceSyncJobState }> {
    const workspaceId = this.assertWorkspaceId(input.workspaceId);
    const maxRetries = Math.max(1, input.maxRetries ?? 3);
    const nowFn = input.now ?? (() => new Date());

    if (this.shuttingDown) {
      const existing =
        this.jobs.get(workspaceId) ??
        ({
          workspaceId,
          mode: input.mode,
          status: 'IDLE',
          attempts: 0,
          maxRetries,
          lastAttemptAt: null,
          lastSuccessAt: null,
          nextScheduledAt: null,
          lastError: 'Scheduler is shutting down.',
        } satisfies WorkspaceSyncJobState);
      return { started: false, skippedReason: 'SHUTTING_DOWN', state: existing };
    }

    if (this.activeLocks.has(workspaceId)) {
      const current = this.jobs.get(workspaceId)!;
      return { started: false, skippedReason: 'ALREADY_RUNNING', state: current };
    }

    const previous = this.jobs.get(workspaceId);
    const state: WorkspaceSyncJobState = {
      workspaceId,
      mode: input.mode,
      status: 'RUNNING',
      attempts: (previous?.attempts ?? 0) + 1,
      maxRetries,
      lastAttemptAt: nowFn().toISOString(),
      lastSuccessAt: previous?.lastSuccessAt ?? null,
      nextScheduledAt: null,
      lastError: null,
    };

    this.activeLocks.add(workspaceId);
    this.jobs.set(workspaceId, state);

    try {
      await input.executor({ workspaceId, mode: input.mode, attempt: state.attempts });
      const finished: WorkspaceSyncJobState = {
        ...state,
        status: 'SUCCEEDED',
        attempts: 0,
        lastSuccessAt: nowFn().toISOString(),
        nextScheduledAt: null,
        lastError: null,
      };
      this.jobs.set(workspaceId, finished);
      return { started: true, state: finished };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sync execution failed.';
      const exhausted = state.attempts >= maxRetries;
      const delayMs = computeExponentialBackoffMs(state.attempts, input.baseDelayMs);
      const failed: WorkspaceSyncJobState = {
        ...state,
        status: exhausted ? 'DEAD_LETTER' : 'RETRYING',
        nextScheduledAt: exhausted
          ? null
          : new Date(nowFn().getTime() + delayMs).toISOString(),
        lastError: message,
      };
      this.jobs.set(workspaceId, failed);
      return { started: true, state: failed };
    } finally {
      this.activeLocks.delete(workspaceId);
    }
  }
}

export const driveWorkspaceSyncScheduler = new DriveWorkspaceSyncScheduler();
