import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  InMemoryDistributedJobStore,
  processDistributedDriveSyncBatch,
  resolveRetryDelayMs,
} from '../lib/google-drive/distributed-scheduler';
import { isAuthorizedDriveCronRequest } from '@/app/api/cron/drive-sync/route';

describe('Phase 12: Vercel Distributed Drive Sync Scheduler & Cron Security', () => {
  it('prevents duplicate active jobs per workspace and idempotency key', async () => {
    const store = new InMemoryDistributedJobStore();
    const first = await store.enqueue({
      workspaceId: 'ws-a',
      jobType: 'INCREMENTAL_SYNC',
      idempotencyKey: 'inc-sync',
    });
    const dup = await store.enqueue({
      workspaceId: 'ws-a',
      jobType: 'INCREMENTAL_SYNC',
      idempotencyKey: 'inc-sync',
    });

    assert.equal(first.deduplicated, false);
    assert.equal(dup.deduplicated, true);
    assert.equal(first.job.id, dup.job.id);
    assert.equal(store.getAll().length, 1);
  });

  it('prevents two concurrent Vercel instances from claiming the same workspace job', async () => {
    const store = new InMemoryDistributedJobStore();
    await store.enqueue({ workspaceId: 'ws-a', jobType: 'FULL_SYNC' });
    await store.enqueue({ workspaceId: 'ws-b', jobType: 'FULL_SYNC' });

    const now = new Date('2026-12-19T12:00:00Z');
    const [claim1, claim2] = await Promise.all([
      store.claimNextBatch({
        workerId: 'vercel-instance-1',
        batchSize: 1,
        leaseDurationMs: 60_000,
        now,
      }),
      store.claimNextBatch({
        workerId: 'vercel-instance-2',
        batchSize: 1,
        leaseDurationMs: 60_000,
        now,
      }),
    ]);

    assert.equal(claim1.length, 1);
    assert.equal(claim2.length, 1);
    assert.notEqual(claim1[0].workspaceId, claim2[0].workspaceId);
  });

  it('recovers abandoned jobs after lease expiration', async () => {
    const store = new InMemoryDistributedJobStore();
    const enqueued = await store.enqueue({
      workspaceId: 'ws-crash',
      jobType: 'INCREMENTAL_SYNC',
    });

    const t0 = new Date('2026-12-19T12:00:00Z');
    const firstClaim = await store.claimNextBatch({
      workerId: 'crashed-worker',
      batchSize: 5,
      leaseDurationMs: 30_000,
      now: t0,
    });
    assert.equal(firstClaim.length, 1);

    // Before lease expiry: no other worker can claim
    const tooEarly = await store.claimNextBatch({
      workerId: 'healthy-worker',
      batchSize: 5,
      leaseDurationMs: 30_000,
      now: new Date(t0.getTime() + 10_000),
    });
    assert.equal(tooEarly.length, 0);

    // After lease expiry: recovered cleanly by healthy worker
    const recovered = await store.claimNextBatch({
      workerId: 'healthy-worker',
      batchSize: 5,
      leaseDurationMs: 30_000,
      now: new Date(t0.getTime() + 31_000),
    });
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].id, enqueued.job.id);
    assert.equal(recovered[0].lockedBy, 'healthy-worker');
    assert.equal(recovered[0].attempts, 2);
  });

  it('retries failed jobs with exponential backoff / Retry-After and dead-letters when exhausted', async () => {
    const store = new InMemoryDistributedJobStore();
    const { job } = await store.enqueue({
      workspaceId: 'ws-retry',
      jobType: 'DOCUMENT_SYNC',
      maxAttempts: 2,
    });

    const t0 = new Date('2026-12-19T12:00:00Z');
    const summary1 = await processDistributedDriveSyncBatch({
      store,
      workerId: 'w-1',
      now: () => t0,
      executor: async () => {
        const err = new Error('Google Drive API 429 rate limit') as Error & {
          retryAfterHeader?: string;
        };
        err.retryAfterHeader = '10';
        throw err;
      },
    });
    assert.equal(summary1.retriedCount, 1);
    assert.equal(summary1.deadLetterCount, 0);

    const after1 = store.getById(job.id)!;
    assert.equal(after1.status, 'RETRYING');
    assert.ok(after1.nextRunAt.getTime() >= t0.getTime() + 10_000);

    // Run again after Retry-After delay -> exhausts maxAttempts -> DEAD_LETTER
    const t1 = new Date(after1.nextRunAt.getTime() + 100);
    const summary2 = await processDistributedDriveSyncBatch({
      store,
      workerId: 'w-2',
      now: () => t1,
      executor: async () => {
        throw new Error('Permanent failure');
      },
    });
    assert.equal(summary2.deadLetterCount, 1);
    assert.equal(store.getById(job.id)!.status, 'DEAD_LETTER');
  });

  it('parses Retry-After header seconds and falls back to exponential backoff', () => {
    assert.equal(resolveRetryDelayMs({ attempt: 1, retryAfterHeader: '12' }), 12_000);
    assert.equal(resolveRetryDelayMs({ attempt: 1, baseDelayMs: 2_000 }), 2_000);
    assert.equal(resolveRetryDelayMs({ attempt: 2, baseDelayMs: 2_000 }), 4_000);
  });

  it('defers jobs safely when Vercel execution time budget is reached', async () => {
    const store = new InMemoryDistributedJobStore();
    let clock = 1_000_000;
    await store.enqueue({ workspaceId: 'ws-1', jobType: 'FULL_SYNC', nextRunAt: new Date(clock) });
    await store.enqueue({ workspaceId: 'ws-2', jobType: 'FULL_SYNC', nextRunAt: new Date(clock) });
    const summary = await processDistributedDriveSyncBatch({
      store,
      batchSize: 5,
      timeBudgetMs: 1_000,
      now: () => new Date(clock),
      executor: async () => {
        clock += 2_000; // exceeds budget after first job
      },
    });

    assert.equal(summary.succeededCount, 1);
    assert.equal(summary.retriedCount, 1);
    assert.equal(summary.stoppedForTimeBudget, true);
  });

  it('validates CRON_SECRET in constant time and rejects unauthorized requests', () => {
    const secret = 'test-cron-secret-value-1234567890';
    assert.equal(isAuthorizedDriveCronRequest(`Bearer ${secret}`, secret), true);
    assert.equal(isAuthorizedDriveCronRequest('Bearer wrong-secret', secret), false);
    assert.equal(isAuthorizedDriveCronRequest('Basic abc', secret), false);
    assert.equal(isAuthorizedDriveCronRequest(null, secret), false);
    assert.equal(isAuthorizedDriveCronRequest(`Bearer ${secret}`, ''), false);
  });

  it('blocks stale Worker A from overwriting reclaimed Worker B state via fencingToken', async () => {
    const store = new InMemoryDistributedJobStore();
    const { job } = await store.enqueue({
      workspaceId: 'ws-fence',
      jobType: 'FULL_SYNC',
    });

    const t0 = new Date('2026-12-19T12:00:00Z');
    const [claimA] = await store.claimNextBatch({
      workerId: 'worker-A',
      batchSize: 1,
      leaseDurationMs: 10_000,
      now: t0,
    });
    assert.equal(claimA.fencingToken, 1);

    // Lease expires; Worker B reclaims the same job
    const t1 = new Date(t0.getTime() + 11_000);
    const [claimB] = await store.claimNextBatch({
      workerId: 'worker-B',
      batchSize: 1,
      leaseDurationMs: 30_000,
      now: t1,
    });
    assert.equal(claimB.fencingToken, 2);
    assert.equal(claimB.lockedBy, 'worker-B');

    // Stale Worker A resumes and tries to succeed or fail with old fencingToken=1
    const staleSuccess = await store.markSucceeded(job.id, 'worker-A', claimA.fencingToken, t1);
    const staleFail = await store.markFailedOrRetry({
      jobId: job.id,
      workerId: 'worker-A',
      fencingToken: claimA.fencingToken,
      errorMessage: 'stale error',
      now: t1,
    });
    assert.equal(staleSuccess, false);
    assert.equal(staleFail, null);

    // Worker B still owns the job; succeeds cleanly with fencingToken=2
    const validSuccess = await store.markSucceeded(job.id, 'worker-B', claimB.fencingToken, t1);
    assert.equal(validSuccess, true);
    assert.equal(store.getById(job.id)!.status, 'SUCCEEDED');
  });

  it('allows at most one RUNNING job per workspace even when multiple job types are queued', async () => {
    const store = new InMemoryDistributedJobStore();
    await store.enqueue({
      workspaceId: 'ws-single',
      jobType: 'FULL_SYNC',
      idempotencyKey: 'full',
    });
    await store.enqueue({
      workspaceId: 'ws-single',
      jobType: 'INCREMENTAL_SYNC',
      idempotencyKey: 'inc',
    });

    const now = new Date('2026-12-19T12:00:00Z');
    const claimed = await store.claimNextBatch({
      workerId: 'worker-1',
      batchSize: 5,
      leaseDurationMs: 60_000,
      now,
    });
    assert.equal(claimed.length, 1);

    const secondWorkerClaim = await store.claimNextBatch({
      workerId: 'worker-2',
      batchSize: 5,
      leaseDurationMs: 60_000,
      now,
    });
    assert.equal(secondWorkerClaim.length, 0);
  });
});
