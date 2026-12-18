# Phase 2 Baseline — ArthoVista Task Tracker

**Captured:** 2026-12-17  
**Project Root:** `/Users/lalit-m4/arthovista/task-tracker`  
**Audit Reference:** [CODEBASE_OPTIMIZATION_AUDIT.md](../CODEBASE_OPTIMIZATION_AUDIT.md)

---

## 1. Git Status & Existing Workspace State

- **Branch:** `main` (up to date with `origin/main` at commit `6780792`)
- **Recent Commits:**
  - `6780792` `code optimization`
  - `cabd786` `code optimization`
  - `dabb1f5` `code optimization`
  - `943e6c8` `code optimization`
  - `81f309b` `code optimization`
- **Working Tree Before Batch 1:** Clean tracked files; untracked `docs/CODEBASE_OPTIMIZATION_AUDIT.md` (Phase 1 deliverable). Zero pre-existing user edits to overwrite.

---

## 2. Prior Optimization Reports Reviewed

- `docs/audits/final-performance-verification-report.md` (2026-12-09) — documents single-CTE notification preflight, `TASK_SLIM_SELECT`, standalone Analytics/Drive isolation, no-op notification poll stability, and `db.prisma.io` read-only RTT baseline (~`95.3 ms` warm RTT).
- `docs/audits/performance-optimization-audit-report.md` & `docs/performance/*` — confirm explicit **zero Redis/Upstash/Prisma Accelerate** architectural invariant (`lib/__tests__/performance-optimization.test.ts`).

---

## 3. Baseline Verification Results

| Check | Command | Result | Duration |
|---|---|---|---|
| TypeScript | `npx tsc --noEmit` | **Pass (0 errors)** | — |
| ESLint | `npm run lint` | **Pass (0 errors / 0 warnings)** | `16s` |
| Full Unit Suite (`54` files) | `find features lib -name "*.test.ts" -print0 \| xargs -0 npx tsx --test` | **332 / 332 Pass** | `5.34s` |
| Batch 1 Targeted Suite (`7` files) | `npx tsx --test ...` | **40 / 40 Pass** | `0.54s` |
| Fresh Production Build | `npm run build` | Blocked in sandbox (`SecItemCopyMatching failed -50` downloading `@next/swc-darwin-arm64`) | `0.58s` |

---

## 4. Existing Production Bundle Diagnostics (`.next/diagnostics/route-bundle-stats.json`)

- **`.next` total size:** `1.7 GB` (`4.4 MB` `.next/static`, `4.2 MB` `.next/static/chunks`, `13 MB` `public/models`)
- **Key Route First-Load JS (Uncompressed):**
  - `/dashboard/my-drive`, `/dashboard/my-drive/requests`: `1,098.8 KB` (17 chunks)
  - `/dashboard/passwords`: `1,095.5 KB` (21 chunks)
  - `/hr/{announcements,attendance,leaves,reports,face-registration}`: `1,094.3 KB` (17 chunks)
  - `/analytics/**` (15 routes): `1,033.1 KB` (14 chunks)
  - `/admin/drive-management/**` (10 routes): `1,003.4 KB` (14 chunks)
  - `/finance/**` (16 routes): `1,001.4 KB` (15 chunks)
  - `/hr`, `/hr/employees`, etc. (14 routes): `943.2 KB` (15 chunks)
  - `/share/[token]`: `892.8 KB` (16 chunks)
  - `/dashboard/{my-day,my-tasks,tasks}`: `884.6 KB` (17 chunks)
  - `/marketing/**` (11 routes): `768.2 KB` (13 chunks)
  - `/login`: `672.5 KB` (11 chunks)

---

## 5. Batch 1 File Sizes & Line Counts (Before)

| File Path | Lines | Role |
|---|---:|---|
| `proxy.ts` | 47 | Edge request proxy & route auth matcher |
| `features/marketing/lib/authorization.ts` | 187 | Marketing portal auth & RBAC resolver |
| `app/marketing/layout.tsx` | 78 | Marketing portal layout & auth guard |
| `app/marketing/error.tsx` | 42 | Marketing route error boundary |
| `lib/workspace-loader.ts` | 1,559 | Consolidated workspace SSR data loader |
| `features/providers/components/WorkspaceProvider.tsx` | 2,254 | Monolithic dashboard/HR client context |
| `app/dashboard/layout.tsx` | 58 | Dashboard layout loading workspace bundle |
| `app/hr/layout.tsx` | 91 | HR portal layout loading HR bundle + WorkspaceProvider |
| `features/notifications/hooks/useNotificationRealtimeSync.ts` | 105 | Realtime notification polling/broadcast hook |
| `components/providers/ToastProvider.tsx` | 55 | Global toast context (type cycle with WorkspaceProvider) |
| **Total (10 files)** | **4,476** | — |

---

## 6. Test Suites With Source-Text / Structural Assertions on Batch 1 Files

Any refactoring of Batch 1 modules must preserve or deliberately update these verified static assertions:

1. `features/analytics/__tests__/reporting-batch3.test.ts:28-39`
   - Reads `lib/workspace-loader.ts`; checks `buildAuditLogWorkspaceWhere` OR (`FROM "AuditLog"` AND `au."workspaceId" = ${workspaceId}`).
2. `features/notifications/__tests__/phase2-notifications.test.ts:747-761`
   - Reads `lib/workspace-loader.ts`: checks `notificationUnreadCount`, `nu."archivedAt" IS NULL`.
   - Reads `features/providers/components/WorkspaceProvider.tsx`: checks `unreadNotificationCount`, `markNotificationUnreadAction`, `archiveNotificationAction`, `restoreNotificationAction`, `archiveAllReadNotificationsAction`.
3. `features/notifications/__tests__/phase3-notifications.test.ts:360`
   - Reads `lib/workspace-loader.ts`: checks `feeds.notificationUnreadCount`.
4. `features/marketing/__tests__/marketing-portal.test.ts:482-503`
   - Checks that Marketing components/layouts do not import `@/features/providers`.
5. `lib/__tests__/performance-optimization.test.ts:166-172, 245-251, 321, 420-426, 512-513`
   - Reads `app/dashboard/layout.tsx`: checks `loadWorkspaceBundleForUser`, `WorkspaceProvider`.
   - Reads `app/hr/layout.tsx`: checks `loadHrWorkspaceReferenceBundle`, `WorkspaceProvider`.
   - Reads `lib/workspace-loader.ts`: checks `serializeSlimTask`, `loadWorkspaceCatalogAndMeta`, `loadWorkspaceUserFeeds`, `loadWorkspaceCoreEntities`, `loadWorkspaceBundleSingleQuery`.
   - Reads `features/providers/components/WorkspaceProvider.tsx`: checks `ensureTaskDetailsLoaded`, `getTaskByIdAction`, `'/api/auth/login'`, `mergeUpdatedTaskPayload`, `trackSnapshot: false`.
   - Reads `proxy.ts`: checks `x-trace-id`.
