# Phase 13 — PostgreSQL Distributed Scheduler Safety Audit

**Repository:** `/Users/lalit-m4/arthovista/task-tracker`  
**Date:** 2026-12-19  
**Migration Verdict:** **CONDITIONAL APPROVE** *(All identified race conditions remediated in code + staged SQL; NOT yet applied to PostgreSQL; real multi-connection Postgres stress test still required after staging migration is applied)*

---

## 1. Critical Race Conditions Identified & Fixed

| Severity | Finding | Remediation Applied |
|---|---|---|
| **CRITICAL** | `NOT EXISTS (... WHERE status = 'RUNNING')` inside the Phase 12 reference claim SQL is **not atomic under `READ COMMITTED`**: two concurrent Vercel instances claiming **different** job rows for the **same** workspace could both succeed before either committed. | Added partial unique index **`DriveSyncJob_one_running_per_workspace_idx`** on `("workspaceId") WHERE "status" = 'RUNNING'` + **`pg_try_advisory_xact_lock(hashtext(j."workspaceId"))`** + `SELECT DISTINCT ON (j."workspaceId")` in [drive_sync_job_proposal.sql](./migrations/drive_sync_job_proposal.sql). |
| **HIGH** | Missing monotonic **fencing token**: checking only `lockedBy === workerId` does not protect against stale workers if the same worker ID is reused or finishes late after lease expiry + reclaim. | Added **`fencingToken BIGINT NOT NULL DEFAULT 0`** to both [drive_sync_job_proposal.sql](./migrations/drive_sync_job_proposal.sql) and [distributed-scheduler.ts](file:///Users/lalit-m4/arthovista/task-tracker/features/drive-management/lib/google-drive/distributed-scheduler.ts). Both `markSucceeded()` and `markFailedOrRetry()` now require exact `lockedBy` **and** `fencingToken` match. |
| **MEDIUM** | `vercel.json` specifies `*/5 * * * *` (every 5 min), which fails validation on Vercel **Hobby** plan (max 1 cron/day). | Documented; verify Vercel plan tier (Pro supports 5-min crons; adjust to daily if deploying on Hobby). |

---

## 2. Verification Matrix

- **Atomic job claiming:** `FOR UPDATE OF j SKIP LOCKED` + `pg_try_advisory_xact_lock` + DB partial unique index; transaction commits **before** any Google Drive API call.
- **Duplicate prevention:** Partial unique index `DriveSyncJob_active_idempotency_key_idx` on `("workspaceId", "idempotencyKey") WHERE status IN ('PENDING','RUNNING','RETRYING')`.
- **Stale worker protection:** Monotonic `fencingToken` incremented on every claim and checked on every completion/retry update.
- **Retry / Recovery:** Respects HTTP `Retry-After` headers, falls back to exponential backoff, transitions to `DEAD_LETTER` after `maxAttempts`, recovers abandoned jobs after `leaseExpiresAt`.
- **Cron security:** Constant-time `timingSafeEqual` `CRON_SECRET` check (`503` unset, `401` invalid, `Cache-Control: no-store`), `maxDuration = 60`.

---

## 3. Automated Test Results (Mocked — NOT Live PostgreSQL)

| Test Suite | Result |
|---|---|
| `phase12-vercel-distributed-scheduler.test.ts` (9 tests: duplicate idempotency, concurrent claims, lease expiry recovery, `Retry-After` + dead-letter, time budget deferral, `CRON_SECRET` timing-safe check, **stale Worker A fencing rejection**, **1 RUNNING job per workspace across multiple job types**) | **9 / 9 PASS** |
| `npx tsc --noEmit` | **0 errors (EXIT 0)** |

> **Important Distinction:** All 9 tests ran against `InMemoryDistributedJobStore`. **Zero** live PostgreSQL `FOR UPDATE SKIP LOCKED` multi-connection tests or live Google Drive API calls were executed in this phase.

---

## 4. SQL Migration Approval Recommendation

- **Status:** **Safe to approve for Staging review** after confirming Vercel plan tier.
- **Strictly additive:** Creates only `DriveSyncJob` and its indexes; touches **zero** existing CRM, HRMS, Finance, Drive, or Password Manager tables.
- **Before production execution:** Run a 2-connection integration test against a **staging** Neon branch verifying `DriveSyncJob_one_running_per_workspace_idx` + `pg_try_advisory_xact_lock` + `fencingToken` rejection, and configure `CRON_SECRET` + `GOOGLE_DRIVE_*` env vars.

---

## 5. Remaining Production Blockers

1. Staging review & approval of [drive_sync_job_proposal.sql](./migrations/drive_sync_job_proposal.sql).
2. Live multi-connection PostgreSQL concurrency test on a staging database.
3. Configure `CRON_SECRET` and 4 `GOOGLE_DRIVE_*` OAuth variables in `.env` / Vercel Settings.
4. Confirm Vercel plan supports `*/5 * * * *` cron schedule (or adjust for Hobby plan).
