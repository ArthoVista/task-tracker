-- ============================================================================
-- STAGED REVIEWABLE MIGRATION PROPOSAL (NOT APPLIED)
-- Phase 13 Hardened: Fencing Token + DB-Enforced 1-Active-Job-Per-Workspace
-- Safety: Strictly additive. Does NOT alter any existing CRM/HRMS/Finance/Vault tables.
-- Do NOT execute automatically — review and approve before running against production.
-- ============================================================================

CREATE TABLE IF NOT EXISTS "DriveSyncJob" (
    "id"              TEXT         NOT NULL,
    "workspaceId"     TEXT         NOT NULL,
    "jobType"         TEXT         NOT NULL, -- FULL_SYNC | INCREMENTAL_SYNC | FOLDER_MAP | DOCUMENT_SYNC | PERMISSION_SYNC
    "status"          TEXT         NOT NULL DEFAULT 'PENDING', -- PENDING | RUNNING | SUCCEEDED | RETRYING | DEAD_LETTER
    "idempotencyKey"  TEXT         NOT NULL,
    "payload"         JSONB        NOT NULL DEFAULT '{}'::jsonb,
    "attempts"        INTEGER      NOT NULL DEFAULT 0,
    "maxAttempts"     INTEGER      NOT NULL DEFAULT 3,
    "fencingToken"    BIGINT       NOT NULL DEFAULT 0,
    "nextRunAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt"        TIMESTAMP(3),
    "lockedBy"        TEXT,
    "leaseExpiresAt"  TIMESTAMP(3),
    "lastError"       TEXT         NOT NULL DEFAULT '',
    "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DriveSyncJob_pkey" PRIMARY KEY ("id")
);

-- Fast claim indexes
CREATE INDEX IF NOT EXISTS "DriveSyncJob_status_nextRunAt_idx"
    ON "DriveSyncJob" ("status", "nextRunAt");

CREATE INDEX IF NOT EXISTS "DriveSyncJob_workspaceId_status_idx"
    ON "DriveSyncJob" ("workspaceId", "status");

CREATE INDEX IF NOT EXISTS "DriveSyncJob_leaseExpiresAt_idx"
    ON "DriveSyncJob" ("status", "leaseExpiresAt");

-- Prevent duplicate active jobs per workspace & idempotency key
CREATE UNIQUE INDEX IF NOT EXISTS "DriveSyncJob_active_idempotency_key_idx"
    ON "DriveSyncJob" ("workspaceId", "idempotencyKey")
    WHERE "status" IN ('PENDING', 'RUNNING', 'RETRYING');

-- CRITICAL FIX (Phase 13): Database-enforced mutual exclusion — max 1 RUNNING job per workspace
-- Prevents READ COMMITTED race where two workers claim DIFFERENT job rows for the same workspace.
CREATE UNIQUE INDEX IF NOT EXISTS "DriveSyncJob_one_running_per_workspace_idx"
    ON "DriveSyncJob" ("workspaceId")
    WHERE "status" = 'RUNNING';

-- Reference claim SQL (run inside a short transaction; commit BEFORE calling Google API):
-- WITH candidate AS (
--     SELECT DISTINCT ON (j."workspaceId") j."id"
--     FROM "DriveSyncJob" j
--     WHERE (
--         (j."status" IN ('PENDING', 'RETRYING') AND j."nextRunAt" <= NOW())
--         OR (j."status" = 'RUNNING' AND j."leaseExpiresAt" <= NOW())
--     )
--     AND pg_try_advisory_xact_lock(hashtext(j."workspaceId"))
--     AND NOT EXISTS (
--         SELECT 1 FROM "DriveSyncJob" active
--         WHERE active."workspaceId" = j."workspaceId"
--           AND active."status" = 'RUNNING'
--           AND active."leaseExpiresAt" > NOW()
--     )
--     ORDER BY j."workspaceId", j."nextRunAt" ASC
--     LIMIT $1
--     FOR UPDATE OF j SKIP LOCKED
-- )
-- UPDATE "DriveSyncJob" target
-- SET "status" = 'RUNNING',
--     "attempts" = target."attempts" + 1,
--     "fencingToken" = target."fencingToken" + 1,
--     "lockedAt" = NOW(),
--     "lockedBy" = $2,
--     "leaseExpiresAt" = NOW() + ($3 || ' milliseconds')::interval,
--     "updatedAt" = NOW()
-- FROM candidate
-- WHERE target."id" = candidate."id"
-- RETURNING target.*;

-- Reference completion SQL (enforces fencingToken + lockedBy ownership):
-- UPDATE "DriveSyncJob"
-- SET "status" = 'SUCCEEDED',
--     "lockedAt" = NULL,
--     "lockedBy" = NULL,
--     "leaseExpiresAt" = NULL,
--     "lastError" = '',
--     "updatedAt" = NOW()
-- WHERE "id" = $1
--   AND "status" = 'RUNNING'
--   AND "lockedBy" = $2
--   AND "fencingToken" = $3;
