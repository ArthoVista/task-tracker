# Vercel Production Architecture — Google Drive Storage & Distributed Sync Scheduler

**Repository:** `/Users/lalit-m4/arthovista/task-tracker`  
**Date:** 2026-12-19

---

## 1. Architecture Diagram

```mermaid
flowchart LR
    U[Browser / Admin UI] -->|RBAC + Workspace Auth| VF[Vercel Functions]
    VC[Vercel Cron */5 * * * *] -->|Bearer CRON_SECRET| CRON[/api/cron/drive-sync]
    VF -->|Metadata + Encrypted Tokens| PG[(PostgreSQL / Neon)]
    CRON -->|Claim Batch FOR UPDATE SKIP LOCKED| PG
    VF -->|Stream Upload/Download| GD[Google Drive API v3]
    CRON -->|Bounded Sync Batch| GD
```

- **Google Drive API** stores all actual user documents and files (zero persistent reliance on Vercel ephemeral disk, zero binary blobs in PostgreSQL).
- **PostgreSQL (Neon / Prisma)** stores metadata (`DriveClient`, `DriveFolder`, `DriveDocument`, `DriveDocumentVersion`, `DriveSharedDrive`, `DriveGoogleIntegration`, `DriveSyncJobLog`) and the **staged** distributed job queue (`DriveSyncJob`).

---

## 2. Phase 1 Audit Findings

1. Existing `DriveSyncJobLog` is an **append-only history log**, not a claimable distributed queue (missing `attempts`, `maxAttempts`, `nextRunAt`, `lockedAt`, `lockedBy`, `leaseExpiresAt`).
2. Existing `DriveWorkspaceSyncScheduler` (`lib/google-drive/scheduler.ts`) uses **in-process memory locks**, which do not coordinate across multiple serverless Vercel instances.
3. Existing cron routes (`app/api/cron/finance-reminders/route.ts`, `analytics-reports`) use constant-time `timingSafeEqual` `CRON_SECRET` verification — matched in the new `/api/cron/drive-sync` route.
4. `vercel.json` previously contained only `$schema` and `regions: ["sin1"]`; updated conservatively to register `/api/cron/drive-sync`.
5. No Prisma migration was applied automatically; the additive `DriveSyncJob` DDL is staged for review in [drive_sync_job_proposal.sql](./migrations/drive_sync_job_proposal.sql).

---

## 3. PostgreSQL Distributed Job Lifecycle & Locking

Implemented in [distributed-scheduler.ts](file:///Users/lalit-m4/arthovista/task-tracker/features/drive-management/lib/google-drive/distributed-scheduler.ts):

- **States:** `PENDING → RUNNING → SUCCEEDED | RETRYING → DEAD_LETTER`.
- **Atomic Claiming:** PostgreSQL `SELECT ... FOR UPDATE SKIP LOCKED` inside a short transaction (see reference SQL in `drive_sync_job_proposal.sql`). **DB lock is released BEFORE calling Google Drive API.**
- **1 Active Job Per Workspace:** Partial `NOT EXISTS` guard prevents two concurrent Vercel instances from running sync jobs for the same workspace simultaneously.
- **Duplicate Prevention:** Partial unique index on `("workspaceId", "idempotencyKey") WHERE status IN ('PENDING','RUNNING','RETRYING')`.
- **Lease Expiry Recovery:** If a Vercel Function crashes or times out, jobs whose `leaseExpiresAt <= NOW()` are automatically reclaimable.
- **Retry & Rate Limits:** Respects HTTP `Retry-After` headers (seconds or HTTP-date), falling back to exponential backoff, transitioning to `DEAD_LETTER` after `maxAttempts`.
- **Bounded Execution:** `processDistributedDriveSyncBatch()` enforces `batchSize` and `timeBudgetMs`, deferring unfinished jobs safely for the next cron tick.

---

## 4. Vercel Cron & Environment Configuration

- **Route:** [route.ts](file:///Users/lalit-m4/arthovista/task-tracker/app/api/cron/drive-sync/route.ts) (`GET` & `POST`, `maxDuration = 60`, `dynamic = 'force-dynamic'`).
- **Auth:** Constant-time `CRON_SECRET` check (`503` if unset, `401` if invalid/missing, `Cache-Control: no-store`).
- **Current Safe State:** Returns `WAITING_FOR_CREDENTIALS` if Google Drive env vars are unset, or `STAGED_PENDING_MIGRATION` until `DriveSyncJob` migration is reviewed & applied.
- **Vercel Config (`vercel.json`):** `*/5 * * * *` (note: Vercel **Hobby** plan limits crons to **once per day**; **Pro** supports every 5 minutes — adjust schedule before deploying if on Hobby).

### Required Vercel Environment Variables (Project Settings → Environment Variables)
| Variable | Scope | Purpose |
|---|---|---|
| `DATABASE_URL` | Server-only | Neon PostgreSQL connection string |
| `AUTH_SECRET` | Server-only | Session signing secret |
| `CRON_SECRET` | Server-only | Constant-time auth for `/api/cron/*` |
| `GOOGLE_DRIVE_CLIENT_ID` | Server-only | Google OAuth Web Client ID |
| `GOOGLE_DRIVE_CLIENT_SECRET` | Server-only | Google OAuth Web Client Secret |
| `GOOGLE_DRIVE_REDIRECT_URI` | Server-only | `https://<domain>/api/drive/google/callback` |
| `GOOGLE_DRIVE_ENCRYPTION_KEY` | Server-only | 64-hex (32-byte) AES-256-GCM token key |

---

## 5. Known Limitations & Remaining Blockers

1. **Migration Not Yet Applied:** Review and apply [drive_sync_job_proposal.sql](./migrations/drive_sync_job_proposal.sql) before switching `/api/cron/drive-sync` to live DB claiming.
2. **External Credentials Unconfigured:** Google Cloud OAuth credentials and `CRON_SECRET` must be added in `.env` / Vercel settings.
3. **Malware Scanning:** Deterministic SHA-256/extension/size checks only (`malwareScanStatus: 'NOT_CONFIGURED'`).
4. **Vercel Function Limits:** Large file uploads/downloads must respect Vercel's serverless payload/duration limits (use resumable Google Drive uploads for multi-MB files).
