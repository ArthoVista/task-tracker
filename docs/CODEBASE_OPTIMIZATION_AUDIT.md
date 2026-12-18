# Phase 1 — Complete Codebase Architecture, Code Quality & Performance Audit

**Project:** ArthoVista Task Tracker (`/Users/lalit-m4/arthovista/task-tracker`)  
**Audit Date:** December 17, 2026  
**Scope:** Strictly Read-Only Technical Audit (Next.js 16.4.6 / React 19.3.0 / Prisma 6.19.3 / PostgreSQL / Tailwind CSS 4.3.3)  
**Target Standard:** ≤ 100 lines per source file, single-responsibility modules, reusable UI & logic primitives, optimized SSR/CSR boundaries, bounded DB queries, and preserved RBAC/business behavior.

---

## 1. Executive Summary

ArthoVista Task Tracker has grown into a **978-file, 252,368-line** enterprise suite spanning Workspace Tasks & Projects, User/Role Administration, Business Analytics (10 phases), Finance (Contracts, Schedules, Installments, Milestones, Razorpay, Collections, Reconciliation), HR & HRMS (Directory, Documents, Onboarding, Training, Offboarding, Attendance, Face Biometrics, Leaves, CRM Sync), Drive Management (Local + Google Drive), Password Vault (Zero-Knowledge 2SKD + TOTP MFA + Sharing), Marketing Portal (Google/Meta Ads + Attribution), Notifications (In-App, Email, WhatsApp), Audit Logs, and Reports.

### Headline Metrics (Measured)

| Metric | Measured Value | Target / Benchmark |
|---|---:|---|
| **Total source files inspected** (`.ts`, `.tsx`, `.css`, `.mjs`) | **978** (`603` `.ts`, `373` `.tsx`, `1` `.css`, `1` `.mjs`) | — |
| **Total lines of source code** | **252,368** | — |
| **Files within target (`0–100` lines)** | **432** (`44.2%`) | `100%` |
| **Files exceeding `100` lines** | **546** (`55.8%`) | `0` |
| — `101–200` lines (Needs review) | **155** (`15.8%`) | `0` |
| — `201–400` lines (High priority) | **170** (`17.4%`) | `0` |
| — `400+` lines (Critical priority) | **221** (`22.6%`) | `0` |
| **Files exceeding `200` lines** | **391** (`40.0%`) | `0` |
| **Prisma schema size** (`prisma/schema.prisma`) | **3,357** lines | Modular/clear domain indexes |
| **TypeScript check (`npx tsc --noEmit`)** | **0 errors** (Exit 0) | `0 errors` |
| **ESLint (`npm run lint`)** | **0 errors / 0 warnings** (16s) | `0 errors` |
| **Unit tests (`tsx --test`, 54 files)** | **332 / 332 passing** (5.34s) | Runtime + action/route coverage |
| **Duplicate logic / UI pattern clusters identified** | **27 distinct clusters** | Consolidated shared modules |
| **Reusable component / shell opportunities** | **19 shared primitives / shells** | Single design system |
| **Heaviest First-Load JS (uncompressed, `.next` diagnostics)** | **1,098.8 KB** (`/dashboard/my-drive`) | `< 350–450 KB` |

### Key Strengths Already Present
1. **Strict TypeScript & Lint Discipline:** Zero TypeScript errors, zero `any` occurrences (`: any`, `as any`, `<any>`, `any[]`) in production source, and only 3 `eslint-disable` comments across the entire repo.
2. **Domain Layering Awareness:** `lib/` has zero outbound imports to `features/` or `components/`; Server Actions across most features validate inputs with Zod and sanitize errors via `getActionErrorMessage`; 71 `next/dynamic` boundaries already exist in several portals (`Tasks`, `Projects`, `Users`, `Passwords`, `Drive`, `Finance`).
3. **Zero-Knowledge Cryptography & Security Foundations:** `features/passwords` implements strict 2SKD + AES-GCM + Argon2id (`hash-wasm`) + RSA-OAEP sharing, and `lib/audit-sanitize.ts` recursively strips secrets from audit payloads.

### Critical Architectural & Performance Bottlenecks
1. **Critical Auth Bug on `/marketing`:** `proxy.ts:10-46` omits `/marketing` and `/marketing/:path*`, while `resolveOptionalMarketingContextForCurrentUser()` (`features/marketing/lib/authorization.ts:92`) calls `requireAuth()` without `try/catch`—crashing unauthenticated visitors into `app/marketing/error.tsx` instead of redirecting to `/login`.
2. **Monolithic Client State & Layout Hydration Blast:** `WorkspaceProvider.tsx` (**2,254 lines**) packs auth, tasks, projects, users, notes, notifications, and modals into a single `useMemo` context consumed by **53 files**, wrapped around every `/dashboard/*` and `/hr/*` page. Passing `skipAutoFetch` in `app/dashboard/layout.tsx` and `app/hr/layout.tsx` also silently disables `useNotificationRealtimeSync` inside `WorkspaceProvider.tsx:497`.
3. **Oversized Monolith Files:** 221 files exceed 400 lines, led by `WorkspaceProvider.tsx` (2,254L), `totp-service.ts` (1,867L), `scheduled-reports.service.ts` (1,852L), `PasswordVaultWorkspace.tsx` (1,765L), `revenue-collections-calculations.service.ts` (1,735L), `offboarding.service.ts` (1,724L), `analytics.types.ts` (1,714L), `onboarding.service.ts` (1,697L), `DriveFoldersDocumentsClient.tsx` (1,656L), `features/finance/types/index.ts` (1,629L), and `lib/workspace-loader.ts` (1,559L).
4. **Massive UI & Portal Shell Duplication:** 5 separate portal layouts (~1,526 lines total), 79 raw `<table>` elements bypassing `<DataTable>`, 14 custom pagination bars bypassing `<PaginationBar>`, 10 custom modals/drawers bypassing `<Modal>`, 24 inline progress bars bypassing `<ProgressBar>`, and 12 hand-rolled avatars bypassing `<UserAvatar>`.
5. **Unbounded Queries, N+1 Loops & Bundle Bloat:** 13 service/action files perform sequential N+1 Prisma/API loops; 13 analytics/finance/HR/drive services load entire tables into memory without `take`/`skip`; `cacheComponents: true` is enabled in `next.config.ts:11` with **0** `"use cache"` usages; `hash-wasm` leaks into the public `/share/[token]` bundle; and `public/models/` stores **~6.27 MB** of completely unused face-api model binaries.

---

## 2. Project Architecture Overview

### 2.1 Technology & Configuration
- **Framework:** Next.js `16.4.6` (App Router, Turbopack, `cacheComponents: true` in `next.config.ts:11`, `experimental.agentFeedback: true`, `serverActions.bodySizeLimit: "26mb"`).
- **UI & Styling:** React `19.3.0`, Tailwind CSS `4.3.3` (`@tailwindcss/turbopack`), `lucide-react` `^1.85.0`, Geist & Geist Mono via `next/font/google` (`app/layout.tsx:2,7-15`).
- **Database:** PostgreSQL + Prisma `^6.19.3` (`prisma/schema.prisma`, `lib/prisma.ts`). Zero Redis/Upstash/Prisma Accelerate by explicit architectural policy (`lib/__tests__/performance-optimization.test.ts`).
- **Validation & Security:** `zod` `^4.6.7`, custom HMAC-SHA256 cookie sessions (`lib/session.ts`), `hash-wasm`, `otpauth`, `qrcode`, `razorpay`.

### 2.2 Directory & Portal Architecture
| Layer / Directory | Purpose & Pattern | Observations |
|---|---|---|
| `app/` (159 `.ts`/`.tsx` files) | App Router routes across 7 portals (`dashboard`, `admin`, `hr`, `finance`, `analytics`, `marketing`, `share`) + `login` + `api` | Portal split cleanly isolates `finance`, `analytics`, `marketing` from `WorkspaceProvider`, but `dashboard` & `hr` over-hydrate `WorkspaceProvider`. Missing `not-found.tsx` and root `error.tsx`. |
| `app/api/` (22 route handlers) | Auth login, 2 paused cron endpoints, 8 HRMS CRM integration endpoints, 3 marketing OAuth/ingest endpoints, 3 drive/HR/finance file downloads, 2 task attachment endpoints, 2 webhooks | Handlers are compact (30–160 lines), but several lack Zod query/body validation or hardcode `'default'` workspace. |
| `components/` (22 files, 2,666L) | Shared UI (`components/common/` — 18 files), global shell (`components/layout/` — 3 files), `ToastProvider.tsx` | Good primitive foundation (`Modal`, `DataTable`, `PaginationBar`, `ConfirmDialog`, `SearchInput`), but missing `Button`, `Input`, `Select`, `Card`, `StatCard`, `PortalLayout`. |
| `features/` (22 feature folders) | Vertical feature slices (`actions/`, `components/`, `constants/`, `hooks/`, `lib/`, `repositories/`, `schemas/`, `services/`, `types/`, `utils/`, `__tests__/`, `docs/`) | Strong pattern on paper, but uneven execution: legacy portals (`dashboard`, `users`, `calendar`, `profile`, `settings`) bypass actions/services and rely on `WorkspaceProvider`, while newer portals (`finance`, `hr`, `drive-management`, `business-analytics`) duplicate UI shells and types. |
| `lib/` (15 files) | Core server infra: `rbac.ts`, `session.ts`, `workspace-loader.ts`, `permissions-catalog.ts`, `prisma.ts`, `perf.ts`, `audit.ts`, `audit-sanitize.ts`, `bootstrap.ts`, `serializers.ts`, `utils.ts`, `vault.ts`, `password.ts`, `auth-client.ts`, `server-after.ts`, `domain-helpers.ts` | Clean downward dependency boundary (`0` imports from `features/` or `components/`). Contains oversized loaders (`workspace-loader.ts` 1,559L, `rbac.ts` 884L, `permissions-catalog.ts` 851L) and dead exports in `vault.ts` and `workspace-loader.ts`. |
| `prisma/` | `schema.prisma` (3,357L), 2 migrations, `seed.ts` (61L) | Heavy relational schema with soft-delete (`User.deletedAt`), `String` timestamps on legacy Task/Notification models, and `Bytes` binary attachments in Postgres. |
| `docs/` vs `docst/` | `docs/` (34 tracked files) + `docst/` (17 gitignored files) + 49 feature `docs/` files | Overlapping optimization reports across `docs/performance/`, `docs/audits/`, and `docst/`. |

### 2.3 Architectural Inconsistencies
1. **Two Parallel Auth/Shell Paradigms:** `/dashboard/*` and `/hr/*` hydrate `WorkspaceProvider` (which fetches/stores everything in a monolithic React context), while `/finance/*`, `/analytics/*`, `/marketing/*`, and `/admin/drive-management/*` use dedicated Server Layout guards and feature-scoped Server Actions.
2. **Two Parallel Employee Management Screens:** `/dashboard/users` (`UsersClient.tsx`, 930L) and `/hr/employees` (`HrEmployeesClient.tsx`, 1,127L) manage the same underlying `User` records with duplicated filters, dependency summaries, and lifecycle modals — yet `/dashboard/users` omits the **Restore** action for soft-deleted users that exists on `/hr/employees`.
3. **Static vs. Dynamic Page Split:** `/finance/*`, `/analytics/*`, `/marketing/*`, and `/hr/*` detail/report pages stream server-fetched props inside `<Suspense>`, whereas all **28 `/dashboard/*` pages** and **10 `/admin/drive-management/*` pages** are thin client wrappers that mount empty and fetch via `useEffect` waterfalls.

---

## 3. Complete File Length Report

All **978** source files (`.ts`, `.tsx`, `.css`, `.mjs`) excluding `node_modules/`, `.next/`, and `.git/` were measured using newline-consistent line counts (`wc -l`).

### 3.1 Distribution by Line-Count Bucket

| Category | Threshold | File Count | % of Files | Total Lines | Priority |
|---|---|---:|---:|---:|---|
| **Within target** | `0–100` lines | **432** | `44.2%` | 20,762 | Compliant |
| **Needs review** | `101–200` lines | **155** | `15.8%` | 22,526 | P2 / P3 Review |
| **High priority** | `201–400` lines | **170** | `17.4%` | 50,061 | P1 Refactoring |
| **Critical priority** | `400+` lines | **221** | `22.6%` | 159,019 | P0 / P1 Critical |
| **Total (`> 100` lines)** | `101+` lines | **546** | `55.8%` | **231,606** | `91.8%` of codebase LOC |
| **Grand Total** | All source files | **978** | `100.0%` | **252,368** | — |

### 3.2 Distribution by Feature / Module

| Module / Directory | Total Files | Total Lines | `> 100`L | `> 200`L | `400+`L | Largest File |
|---|---:|---:|---:|---:|---:|---|
| `features/business-analytics` | 107 | 46,536 | 83 | 75 | 46 | `scheduled-reports.service.ts` (1,852L) |
| `features/hr` (incl. `hrms`) | 116 | 42,560 | 94 | 75 | 40 | `offboarding.service.ts` (1,724L) |
| `features/finance` | 98 | 39,749 | 77 | 58 | 42 | `types/index.ts` (1,629L) |
| `features/drive-management` | 113 | 31,725 | 78 | 55 | 25 | `DriveFoldersDocumentsClient.tsx` (1,656L) |
| `features/passwords` | 77 | 24,445 | 48 | 37 | 21 | `totp-service.ts` (1,867L) |
| `features/notifications` | 38 | 11,202 | 25 | 17 | 11 | `notification-dispatcher.service.ts` (1,106L) |
| `features/marketing` | 40 | 10,249 | 28 | 22 | 8 | `integrations.service.ts` (740L) |
| `features/tasks` | 48 | 9,990 | 30 | 14 | 8 | `TasksWorkspace.tsx` (927L) |
| `lib/` (core + tests) | 18 | 6,356 | 14 | 9 | 5 | `workspace-loader.ts` (1,559L) |
| `features/projects` | 31 | 4,291 | 15 | 6 | 4 | `ProjectDetailClient.tsx` (694L) |
| `features/providers` | 9 | 2,916 | 5 | 1 | 1 | `WorkspaceProvider.tsx` (2,254L) |
| `features/roles` | 13 | 2,827 | 7 | 5 | 2 | `PortalRoleAccessAdminClient.tsx` (749L) |
| `components/` | 22 | 2,666 | 7 | 2 | 2 | `Sidebar.tsx` (711L) |
| `features/auth` | 29 | 2,492 | 7 | 3 | 1 | `auth-module.test.ts` (405L) |
| `features/users` | 6 | 2,358 | 4 | 4 | 2 | `UsersClient.tsx` (930L) |
| `features/team` | 11 | 2,048 | 6 | 3 | 1 | `team.service.ts` (1,013L) |
| `app/` (all routes + API) | 137 | 6,753 | 10 | 0 | 0 | `app/api/tasks/.../route.ts` (160L) |
| Other (`dashboard`, `calendar`, `analytics`, `reports`, `settings`, `audit`, `profile`, `types`, `prisma/seed.ts`, root configs) | 25 | 3,205 | 8 | 5 | 3 | `types/index.ts` (488L) |

---

## 4. Files Exceeding 100 Lines

### 4.0 Detailed Architectural Decomposition of Top Oversized Files

Before the complete 546-file ledger, below are cohesive decomposition blueprints for the highest-impact oversized files inspected directly:

1. **`features/providers/components/WorkspaceProvider.tsx` (2,254 lines — Client Provider)**
   - *Current responsibilities:* Auth/session state, sidebar collapse state, workspace metadata switching, full task/project/user/note/audit/notification data store, realtime notification sync hook, optimistic mutations + rollback + toasts, modal/drawer open state, and RBAC permission selectors.
   - *Extract functions:* Pure optimistic state reducers (`applyTaskPatch`, `applyProjectPatch`, `applyNotePatch`) and permission predicate helpers (`buildWorkspacePermissions`) into `features/providers/utils/`.
   - *Extract components:* Split into focused providers: `SidebarUiProvider` (collapsed state), `TaskOverlayProvider` (`selectedTaskId`, `createTaskModalOpen`, `editingTask`), `NotificationFeedProvider` (fixes `skipAutoFetch` bug), and slim `WorkspaceDataProvider`.
   - *Extract hooks:* `useWorkspaceAuth`, `useOptimisticTaskActions`, `useOptimisticProjectActions`, `useWorkspaceNotes`.
   - *Keep in original file:* Thin `<WorkspaceProvider>` composer assembling the split providers and compatibility `useWorkspace()` facade during incremental migration.

2. **`features/passwords/lib/totp-service.ts` (1,867 lines — Service)**
   - *Current responsibilities:* TOTP enrollment initiation/verification, recovery code generation/consumption/regeneration, TOTP disabling, mandatory MFA challenge flow, vault unlock orchestration, and trusted device MFA challenges.
   - *Extract functions:* Challenge token creation/verification (`totp-challenge.service.ts`), recovery-code batch operations (`totp-recovery.service.ts`), trusted-device verification (`trusted-device.service.ts`), and vault-unlock TOTP bridge (`vault-unlock-mfa.service.ts`).
   - *Reusable utilities:* Shared lockout calculation (`computeLockoutDurationMs`) and challenge state assertions.
   - *Keep in original file:* Core TOTP secret enrollment/verification primitives or re-export barrel while migrating callers.

3. **`features/business-analytics/services/scheduled-reports.service.ts` (1,852 lines — Service)**
   - *Current responsibilities:* Schedule CRUD, source validation, recipient authorization, cron/manual report execution, retry backoff scheduling, run history logging, and email/WhatsApp dispatch formatting.
   - *Extract functions:* `schedule-validation.service.ts` (source & recipient authorization), `schedule-runner.service.ts` (execution & retry state machine), `schedule-dispatch.service.ts` (email/WhatsApp payload formatting), and `schedule-crud.service.ts`.
   - *Reusable utilities:* Shared cron next-run calculator and recipient RBAC verifier.
   - *Keep in original file:* Public schedule dashboard/detail query facade.

4. **`features/passwords/components/PasswordVaultWorkspace.tsx` (1,765 lines — Client Component)**
   - *Current responsibilities:* Vault bootstrap `useEffect`, unlock/setup routing, vault switcher, category/tag/watchtower filtering, cursor pagination, bulk selection, item card rendering, clipboard auto-clear timer, and mounting 6 modal/drawer overlays.
   - *Extract components:* `VaultSidebarNav`, `VaultToolbar`, `VaultItemCard`, `VaultItemList`, `VaultBulkActionBar`, and conditional-mount wrappers for all 6 `next/dynamic` overlays (only mount when open).
   - *Extract hooks:* `useVaultBootstrap`, `useVaultClipboardTimer`, `useVaultBulkSelection`.
   - *Reusable utilities:* `filterVaultItems`, `triggerClipboardCopy`.
   - *Keep in original file:* Top-level workspace layout & state wiring (`~80–100` lines).

5. **`features/business-analytics/services/revenue-collections-calculations.service.ts` (1,735 lines — Service)**
   - *Current responsibilities:* Revenue booked vs. collected calculations, FY comparisons, ageing buckets, upcoming dues, pending queues, refund metrics, and client payment health aggregation.
   - *Extract functions:* Split cleanly into `revenue-metrics.calc.ts`, `collections-ageing.calc.ts`, `fy-comparison.calc.ts`, and `client-payment-health.calc.ts`.
   - *Reusable utilities:* Shared `safeDivideRate`, `computeDeltaPercent`, and INR paise formatting.
   - *Keep in original file:* Thin orchestrator composing the revenue & collections summary DTO.

6. **`features/hr/services/offboarding.service.ts` (1,724 lines) & `onboarding.service.ts` (1,697 lines)**
   - *Current responsibilities:* Default template seeding, template CRUD, employee case initiation, dependency checking/reassignment, checklist task updates, multi-department approvals, biometric/file revocation, and dashboard pagination/metrics.
   - *Extract functions:* Split each into `*-template.service.ts`, `*-case.service.ts`, `*-checklist.service.ts`, and `*-revocation.service.ts` (for offboarding).
   - *Reusable utilities:* Shared dependency summary + reassignment helper across offboarding & employee lifecycle.
   - *Keep in original file:* Case lifecycle coordinator functions.

7. **`features/drive-management/components/DriveFoldersDocumentsClient.tsx` (1,656 lines — Client Component)**
   - *Current responsibilities:* 3-step `useEffect` bootstrap/tree/documents waterfall, recursive folder tree UI, document search/filter/table/grid views, single & bulk document actions, and 6+ inline modals (create folder, rename, move, copy, bulk metadata, delete confirmation).
   - *Extract components:* `DriveFolderTreeSidebar`, `DriveDocumentTable`, `DriveDocumentGrid`, `DriveDocumentToolbar`, and dynamically imported `DriveFolderModals` + `DriveDocumentBulkModals`.
   - *Extract hooks:* `useDriveDocumentsQuery` (eliminating chained `useEffect` waterfall) and `useDriveDocumentSelection`.
   - *Keep in original file:* Slim split-pane container receiving SSR initial client/folder props.

8. **`lib/workspace-loader.ts` (1,559 lines — Core Server Loader)**
   - *Current responsibilities:* 5 unused individual `React.cache` loaders, `loadWorkspaceCatalogAndMeta`, `loadWorkspaceUserFeeds`, `loadWorkspaceCoreEntities`, `loadWorkspaceBundleSingleQuery`, JS-side RBAC post-filtering (`canAccessProject`/`canAccessTask`), and `loadHrWorkspaceReferenceBundle`.
   - *Extract functions:* Remove the 5 dead loaders (`lines 45–189`), deduplicate shared SQL projections into `lib/workspace-sql.ts`, split into `loadWorkspaceMeta.ts`, `loadWorkspaceFeed.ts`, and `loadWorkspaceBundle.ts`, and fix missing `workspaceId` filter on `WorkspaceNote`.
   - *Keep in original file:* Thin `loadWorkspaceBundleForUser` and `loadHrWorkspaceReferenceBundle` entrypoints.

9. **`features/finance/components/contracts/ContractsClient.tsx` (1,272L) & `milestones/MilestonesClient.tsx` (1,188L)**
   - *Current responsibilities:* KPI summary cards, filter/search toolbars, hand-rolled tables/pagination (`ContractsClient`), and 3+ inline creation/template/detail modals (`ContractsClient` & `MilestonesClient`).
   - *Extract components:* Extract `ContractCreateModal`, `ContractTemplateModal`, `ContractDetailModal`, `MilestoneCreateModal`, `MilestoneDetailDrawer` using `@/components/common/Modal` + `next/dynamic`; adopt `<DataTable>`, `<PaginationBar>`, `<StatCard>`, and `<SearchInput>` with `useDeferredValue`.
   - *Extract hooks:* `useContractFilters`, `useMilestoneFilters`.
   - *Keep in original file:* Thin page coordinator (`~90` lines).

10. **`features/hr/components/HrEmployeesClient.tsx` (1,127L) & `features/users/components/UsersClient.tsx` (930L)**
    - *Current responsibilities:* Identical 6-filter directory bars, `<DataTable>` + `<PaginationBar>`, dependency checks, edit/lifecycle modals (`HrEmployeesClient` keeps modals inline; `UsersClient` dynamically imports them), and password reset modal (`UsersClient`).
    - *Extract components:* Unify shared directory filter bar (`EmployeeDirectoryFilters`), shared lifecycle modal (`EmployeeLifecycleConfirmModal`), and `HrEmployeeEditModal` (via `next/dynamic`); add missing `Restore` action to `UsersClient` or consolidate directory shell.
    - *Extract hooks:* `useEmployeeDirectoryFilters` + `useDebouncedSearch` (fixes per-keystroke Server Action storm).
    - *Keep in original file:* Thin view wrapper passing portal-specific action columns (`memo`-ized!).

---

### 4.1 Critical Refactoring Priority (400+ Lines — 221 files)

| File Path | Lines | File Type | Main Responsibility | Refactoring Recommendation |
|---|---:|---|---|---|
| `features/providers/components/WorkspaceProvider.tsx` | 2254 | Client Component | Exports: ToastMessage, CreateTaskInput, CreateProjectInput | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/passwords/lib/totp-service.ts` | 1867 | TypeScript Module | Exports: TotpDbClient, ServiceResult, ServiceError | CRITICAL: Break apart multi-responsibility module into focused single-purpose files <=100 lines. |
| `features/business-analytics/services/scheduled-reports.service.ts` | 1852 | Service | Exports: CreateScheduledReportInput, UpdateScheduledReportInput, ScheduledReportsListQueryInput | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/passwords/components/PasswordVaultWorkspace.tsx` | 1765 | Client Component | Exports: PasswordVaultWorkspace | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/services/revenue-collections-calculations.service.ts` | 1735 | Service | Exports: Phase3ScheduleRow, Phase3InstallmentRow, Phase3ManualPaymentRow | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/hr/services/offboarding.service.ts` | 1724 | Service | Exports: computeChecklistItemDueDate, evaluateOffboardingCompletionReadiness, ensureDefaultOffboardingTemplate | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/business-analytics/types/analytics.types.ts` | 1714 | Types | Exports: AnalyticsPortalPermissionKey, AnalyticsRouteGroup, AnalyticsDataSourceStatus | CRITICAL: Split monolithic type barrel by domain module and co-locate DTOs with services. |
| `features/hr/services/onboarding.service.ts` | 1697 | Service | Exports: computeOffsetDateYmd, computeOnboardingProgressPct, evaluateOnboardingCompletionReadiness | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/drive-management/components/DriveFoldersDocumentsClient.tsx` | 1656 | Client Component | Exports: DriveFoldersDocumentsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/types/index.ts` | 1629 | Types | Exports: FinanceRole, FinanceEffectiveRole, FinanceCapability | CRITICAL: Split monolithic type barrel by domain module and co-locate DTOs with services. |
| `lib/workspace-loader.ts` | 1559 | Core Library | Exports: loadWorkspaceSettingsForRequest, loadDepartmentsForRequest, loadTeamsForRequest | CRITICAL: Break apart multi-responsibility module into focused single-purpose files <=100 lines. |
| `features/passwords/__tests__/phase7-totp-mfa.test.ts` | 1509 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/business-analytics/services/executive-calculations.service.ts` | 1489 | Service | Exports: decimalToPaiseSafe, toIsoDateInTimezone, enumerateMonthKeys | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/drive-management/actions/documents.actions.ts` | 1362 | Server Actions | Exports: listFolderDocumentsAction, searchWorkspaceDocumentsAction, uploadDriveDocumentAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/passwords/components/VaultUnlockCard.tsx` | 1281 | Client Component | Exports: VaultUnlockCard | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/hr/services/training.service.ts` | 1278 | Service | Exports: evaluateAssessmentResult, computeCertificateExpiryYmd, isAssignmentOverdue | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/finance/components/contracts/ContractsClient.tsx` | 1272 | Client Component | Exports: ContractsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/hr/hrms/services/attendance/attendance.service.ts` | 1209 | Service | Exports: getTodayAttendanceForUser, listMyAttendanceCalendarMonth, listMyAttendanceRecords | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/drive-management/actions/shared-drives.actions.ts` | 1197 | Server Actions | Exports: getGoogleDriveConnectionStatusAction, getSharedDrivesDashboardAction, startGoogleDriveOAuthAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/finance/components/milestones/MilestonesClient.tsx` | 1188 | Client Component | Exports: MilestonesClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/services/reminder-dispatch.service.ts` | 1147 | Service | Exports: parseHhMmMinutes, isWithinQuietHours, PreDispatchEligibilityInput | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/hr/components/HrEmployeesClient.tsx` | 1127 | Client Component | Exports: HrEmployeesClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/notifications/services/notification-dispatcher.service.ts` | 1106 | Service | Exports: NotificationDispatcherDeps, NotificationDispatcherService | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/business-analytics/components/revenue/RevenueAnalyticsClient.tsx` | 1095 | Client Component | Exports: RevenueAnalyticsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/hr/components/HrOffboardingDetailClient.tsx` | 1070 | Client Component | Exports: HrOffboardingDetailClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/services/goals.service.ts` | 1067 | Service | Exports: queryGoalsDashboard, queryGoalDetail, createAnalyticsGoal | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/finance/services/collection.service.ts` | 1050 | Service | Exports: diffIsoDays, computeCollectionPriority, serializeReminderSettings | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/business-analytics/components/services/ServiceAnalyticsClient.tsx` | 1041 | Service | Exports: ServiceAnalyticsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/drive-management/lib/google-drive/sync.ts` | 1032 | TypeScript Module | Exports: DriftComparisonGrantInput, DriftFindingCandidate, classifyDocumentSyncState | CRITICAL: Break apart multi-responsibility module into focused single-purpose files <=100 lines. |
| `features/business-analytics/components/scheduled-reports/CreateScheduleWizardModal.tsx` | 1031 | Client Component | Exports: CreateScheduleWizardModal | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/services/contract.service.ts` | 1023 | Service | Exports: evaluateContractScheduleConsistency, listContractsForWorkspace, getContractDetail | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/business-analytics/components/operations/OperationsAnalyticsClient.tsx` | 1016 | Client Component | Exports: OperationsAnalyticsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/services/milestone.service.ts` | 1015 | Service | Exports: listMilestonesForWorkspace, getMilestoneDetail, createProjectMilestone | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/team/services/team.service.ts` | 1013 | Service | Exports: CreateTeamMemberInputData, createEmployeeWithCredentialsService, createTeamMemberService | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/hr/services/employee-document.service.ts` | 997 | Service | Exports: getHrPrivateStorageStatus, verifyStoredChecksum, parseRequiredDocumentCategories | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/business-analytics/services/operations-analytics-calculations.service.ts` | 969 | Service | Exports: RawOperationDepartmentRow, RawOperationEmployeeRow, RawOperationProjectRow | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/business-analytics/services/mis-report-execution.service.ts` | 965 | Service | Exports: MisReportFilterParams, checkUserHrPortalReadAccess, executeMisReport | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/hr/hrms/services/leave/leave.service.ts` | 965 | Service | Exports: assertLeaveQuotaSufficient, assertLeaveCancellable, shouldPreserveAttendanceRecordOnLeaveApproval | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/passwords/actions/vault.actions.ts` | 949 | Server Actions | Exports: getVaultBootstrapAction, initializeVaultAction, unlockVaultAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/finance/services/payment-schedule.service.ts` | 944 | Service | Exports: serializePaymentScheduleSummary, listPaymentSchedulesForWorkspace, getPaymentScheduleDetail | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/business-analytics/components/collections/CollectionsAnalyticsClient.tsx` | 935 | Client Component | Exports: CollectionsAnalyticsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/users/components/UsersClient.tsx` | 930 | Client Component | Exports: UsersClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/tasks/components/TasksWorkspace.tsx` | 927 | Client Component | Exports: TasksWorkspace | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/services/payment-link.service.ts` | 922 | Service | Exports: assertPaymentLinkEligibility, serializePaymentLink, listPaymentLinksForWorkspace | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/finance/components/schedules/CreatePaymentScheduleModal.tsx` | 912 | Client Component | Exports: CreatePaymentScheduleModal | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/services/finance-report.service.ts` | 910 | Service | Exports: resolveReportDateRange, getPeriodBucket, dateToIsoInTimezone | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/notifications/repositories/notification.repository.ts` | 907 | Repository | Exports: NotificationCreateRowInput, findActiveWorkspaceUserIds, findActiveWorkspaceRecipientContacts | CRITICAL: Split queries by subdomain; enforce pagination and targeted select projections. |
| `features/users/components/UserFormModal.tsx` | 893 | Client Component | Exports: UserFormModal | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `lib/rbac.ts` | 884 | Core Library | Exports: AuthError, AuthUser, ProjectScopeTarget | CRITICAL: Break apart multi-responsibility module into focused single-purpose files <=100 lines. |
| `features/passwords/components/VaultItemFormModal.tsx` | 878 | Client Component | Exports: VaultItemFormModal | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/components/reports/CustomReportBuilderClient.tsx` | 871 | Client Component | Exports: CustomReportBuilderClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/services/custom-report-registry.service.ts` | 871 | Service | Exports: getAuthorizedCustomReportSources, getAuthorizedSourceSpec | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/drive-management/actions/access.actions.ts` | 871 | Server Actions | Exports: listAccessManagementDataAction, assignFolderPermissionAction, bulkAssignPermissionsAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/drive-management/components/SharedDrivesClient.tsx` | 858 | Client Component | Exports: SharedDrivesClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/passwords/components/AuthenticatorSecurityCard.tsx` | 851 | Client Component | Exports: AuthenticatorSecurityCard | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `lib/permissions-catalog.ts` | 851 | Core Library | Exports: PermissionSeedSpec, PERMISSION_CATALOG, ALL_PERMISSION_KEYS | CRITICAL: Break apart multi-responsibility module into focused single-purpose files <=100 lines. |
| `features/notifications/components/NotificationsClient.tsx` | 849 | Client Component | Exports: NotificationsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/passwords/lib/crypto.ts` | 841 | TypeScript Module | Exports: VAULT_KDF_DEFAULTS, bytesToBase64, base64ToBytes | CRITICAL: Break apart multi-responsibility module into focused single-purpose files <=100 lines. |
| `features/business-analytics/__tests__/phase4-sales-employee.test.ts` | 831 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/finance/components/collections/CollectionsDashboardClient.tsx` | 819 | Client Component | Exports: CollectionsDashboardClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/components/scheduled-reports/ScheduledReportsClient.tsx` | 818 | Client Component | Exports: ScheduledReportsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/services/employee-analytics-calculations.service.ts` | 816 | Service | Exports: RawAnalyticsEmployeeRow, RawAnalyticsDepartmentRow, RawAnalyticsTeamRow | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/hr/types/index.ts` | 811 | Types | Exports: HrPermissionKey, OnboardingRecordStatusKey, OnboardingPhaseKey | CRITICAL: Split monolithic type barrel by domain module and co-locate DTOs with services. |
| `features/finance/services/razorpay-webhook.service.ts` | 805 | Service | Exports: RazorpayWebhookEnvelope, SUPPORTED_RAZORPAY_WEBHOOK_EVENTS, sanitizeWebhookPayloadSummary | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/tasks/repositories/task.repository.ts` | 803 | Repository | Exports: TASK_DTO_INCLUDE, TASK_SLIM_SELECT, TASK_CREATE_RETURN_INCLUDE | CRITICAL: Split queries by subdomain; enforce pagination and targeted select projections. |
| `features/business-analytics/services/service-delivery-calculations.service.ts` | 798 | Service | Exports: RawServiceProjectRow, RawServiceMilestoneRow, RawServiceTaskRow | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/notifications/__tests__/phase2-notifications.test.ts` | 798 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/business-analytics/components/employees/EmployeeAnalyticsClient.tsx` | 794 | Client Component | Exports: EmployeeAnalyticsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/components/payment-links/PaymentLinksClient.tsx` | 784 | Client Component | Exports: PaymentLinksClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/components/sales/SalesAnalyticsClient.tsx` | 781 | Client Component | Exports: SalesAnalyticsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/services/reminder-scheduler.service.ts` | 779 | Service | Exports: RECOMMENDED_DEFAULT_REMINDER_RULES, serializeReminderRule, computeDueRuleOccurrenceKey | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/hr/hrms/components/attendance/AttendanceCheckModal.tsx` | 775 | Client Component | Exports: AttendanceCheckModal | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/hr/hrms/services/biometric/biometric.service.ts` | 774 | Service | Exports: assertBiometricConsentAccepted, getEmployeeBiometricStatus, listWorkspaceBiometricStatuses | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/finance/components/installments/InstallmentsClient.tsx` | 771 | Client Component | Exports: InstallmentsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/notifications/components/NotificationPreferencesClient.tsx` | 762 | Client Component | Exports: NotificationPreferencesClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/drive-management/components/SecurityAuditClient.tsx` | 760 | Client Component | Exports: SecurityAuditClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/marketing/components/CampaignsClient.tsx` | 755 | Client Component | Exports: CampaignsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/passwords/components/BackupRecoveryPanel.tsx` | 749 | Client Component | Exports: BackupRecoveryPanel | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/roles/components/PortalRoleAccessAdminClient.tsx` | 749 | Client Component | Exports: PortalRoleAccessAdminClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/tasks/services/task.service.ts` | 738 | Service | Exports: createTaskService, updateTaskService, deleteTaskService | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/marketing/repositories/marketing.repository.ts` | 724 | Repository | Exports: isMarketingTableMissingError, listActiveWorkspaceMarketingManagers, listActiveWorkspaceMarketingClients | CRITICAL: Split queries by subdomain; enforce pagination and targeted select projections. |
| `features/finance/components/schedules/PaymentScheduleDetailDrawer.tsx` | 721 | Client Component | Exports: PaymentScheduleDetailDrawer | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/components/collections/RemindersManagementClient.tsx` | 720 | Client Component | Exports: RemindersManagementClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/drive-management/services/team-access.service.ts` | 715 | Service | Exports: TeamAccessFilterInput, TeamEmployeeRecord, buildTeamAccessSummary | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/finance/services/refund.service.ts` | 712 | Service | Exports: assertRefundRequestEligible, assertRefundApprovalAllowed, listRefundsForWorkspace | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `components/layout/Sidebar.tsx` | 711 | Client Module | Exports: SidebarContent, Sidebar | CRITICAL: Break apart multi-responsibility module into focused single-purpose files <=100 lines. |
| `features/finance/services/milestone-payment.service.ts` | 710 | Service | Exports: MilestoneClearanceInstallmentInput, evaluateMilestoneClearance, buildMappedInstallmentDTO | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/finance/services/installment.service.ts` | 709 | Service | Exports: PrismaTxClient, serializeManualPaymentRecord, serializePaymentInstallment | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/marketing/services/integrations.service.ts` | 693 | Service | Exports: PlatformPortalDataDTO, getPlatformIntegrationData, getAllIntegrationsHubData | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/business-analytics/services/marketing-analytics-calculations.service.ts` | 690 | Service | Exports: RawMarketingCampaignRow, RawMarketingSpendRow, RawMarketingLeadRow | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/business-analytics/services/scheduled-report-delivery.service.ts` | 690 | Service | Exports: RenderableReportColumn, RenderedReportArtifact, ScheduleRecipientTarget | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/hr/services/employee-lifecycle.service.ts` | 689 | Service | Exports: updateEmployeeHrProfile, deactivateEmployee, activateEmployee | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/hr/components/HrOnboardingTemplatesClient.tsx` | 686 | Client Component | Exports: HrOnboardingTemplatesClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/schemas/analytics.schema.ts` | 685 | Zod Schemas | Exports: analyticsWorkspaceQuerySchema, analyticsDateRangeSchema, analyticsExecutiveQuerySchema | CRITICAL: Split schemas by entity and reuse shared pagination/date/workspaceId Zod primitives. |
| `features/finance/__tests__/phase5-collections-reminders.test.ts` | 682 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/hr/components/HrTeamsClient.tsx` | 681 | Client Component | Exports: HrTeamsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/notifications/__tests__/phase1-notifications.test.ts` | 678 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/roles/services/portal-access.service.ts` | 678 | Service | Exports: PortalAccessDomain, PortalRolePresetSpec, PortalAccessMemberDTO | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/business-analytics/services/custom-report-query.service.ts` | 675 | Service | Exports: SafeRawRecord, MAX_CUSTOM_REPORT_SCAN_ROWS, validateCustomReportDefinition | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/business-analytics/__tests__/phase5-service-operations.test.ts` | 667 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/finance/components/reports/FinanceReportsClient.tsx` | 655 | Client Component | Exports: FinanceReportsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/passwords/actions/sharing.actions.ts` | 655 | Server Actions | Exports: createInternalShareAction, createExternalShareAction, listOutgoingSharesAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/hr/constants/navigation.ts` | 652 | Constants | Exports: DEFAULT_HR_WORKSPACE_ID, HrRouteItem, HR_ROUTES | CRITICAL: Break apart multi-responsibility module into focused single-purpose files <=100 lines. |
| `features/business-analytics/services/mis-report-registry.service.ts` | 645 | Service | Exports: findMisCatalogDefinition, getAuthorizedMisReportCatalog | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/business-analytics/components/reports/MisReportsClient.tsx` | 644 | Client Component | Exports: MisFilterDropdownOptions, MisReportsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/drive-management/components/AccessRequestsClient.tsx` | 644 | Client Component | Exports: AccessRequestsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/services/executive-dashboard.service.ts` | 637 | Service | Exports: queryExecutiveKpiSummary, queryRevenueTrend, queryClientOverview | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/tasks/components/CreateTaskDialog.tsx` | 637 | Client Component | Exports: CreateTaskDialog | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/components/goals/GoalsDashboardClient.tsx` | 630 | Client Component | Exports: GoalsDashboardClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/hr/components/HrDocumentsClient.tsx` | 628 | Client Component | Exports: HrDocumentsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/hr/hrms/__tests__/hrms-migration.test.ts` | 628 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/passwords/actions/totp.actions.ts` | 626 | Server Actions | Exports: getTotpSecurityStatusAction, beginTotpEnrollmentAction, confirmTotpEnrollmentAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/finance/__tests__/phase3-razorpay-gateway.test.ts` | 612 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/passwords/components/VaultItemDetailsDrawer.tsx` | 608 | Client Component | Exports: VaultItemDetailsDrawer | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/__tests__/phase2-schedules-installments.test.ts` | 601 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `lib/__tests__/audit-hardening.test.ts` | 600 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/drive-management/services/matrix.service.ts` | 599 | Service | Exports: MatrixEmployeeInput, MatrixClientInput, MatrixFolderInput | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/hr/components/HrOnboardingDashboardClient.tsx` | 598 | Client Component | Exports: HrOnboardingDashboardClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/hr/hrms/pages/attendance/FaceEnrollmentPage.tsx` | 596 | Client Component | Exports: FaceEnrollmentPage | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/drive-management/components/ActivityLogsClient.tsx` | 594 | Client Component | Exports: ActivityLogsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/tasks/components/TaskNotepad.tsx` | 594 | Client Component | Exports: TaskNotepad | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/__tests__/phase6-contracts-reports.test.ts` | 591 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/finance/components/collections/ReminderSettingsClient.tsx` | 590 | Client Component | Exports: ReminderSettingsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/services/reconciliation.service.ts` | 590 | Service | Exports: ReconciliationCandidateInput, DetectedReconciliationAnomaly, detectReconciliationAnomalies | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/hr/components/HrOffboardingClient.tsx` | 590 | Client Component | Exports: HrOffboardingClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/components/marketing/MarketingAnalyticsClient.tsx` | 589 | Client Component | Exports: MarketingAnalyticsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/tasks/components/MyDayPlannerClient.tsx` | 586 | Client Component | Exports: MyDayPlannerClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/notifications/lib/realtime-sync.ts` | 582 | Client Module | Exports: NotificationRealtimeSnapshot, NotificationRealtimeListener, NotificationRealtimeEnvironment | CRITICAL: Break apart multi-responsibility module into focused single-purpose files <=100 lines. |
| `features/dashboard/components/OverviewClient.tsx` | 581 | Client Component | Exports: OverviewClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/drive-management/components/DriveAccessManagementClient.tsx` | 580 | Client Component | Exports: DriveAccessManagementClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/__tests__/phase3-revenue-collections.test.ts` | 576 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/finance/services/whatsapp.service.ts` | 576 | Service | Exports: WhatsAppTemplateVariablePayload, WhatsAppSendResult, WhatsAppTransport | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/hr/schemas/hr.schemas.ts` | 576 | Zod Schemas | Exports: hrEntityIdSchema, paginationQuerySchema, departmentListQuerySchema | CRITICAL: Split schemas by entity and reuse shared pagination/date/workspaceId Zod primitives. |
| `features/notifications/constants/notification.constants.ts` | 575 | Constants | Exports: ALL_NOTIFICATION_CATEGORIES, NotificationCategoryMeta, NOTIFICATION_CATEGORY_META | CRITICAL: Break apart multi-responsibility module into focused single-purpose files <=100 lines. |
| `features/hr/components/HrDepartmentsClient.tsx` | 574 | Client Component | Exports: HrDepartmentsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/__tests__/phase4-milestones-release.test.ts` | 571 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/business-analytics/actions/scheduled-reports.actions.ts` | 569 | Server Actions | Exports: ScheduledReportsListActionInput, ScheduledReportRecipientActionInput, ScheduledReportCreateActionInput | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/hr/hrms/pages/dashboard/MyAttendancePage.tsx` | 567 | Client Component | Exports: MyAttendancePage | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/calendar/components/CalendarClient.tsx` | 566 | Client Component | Exports: CalendarClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/components/transactions/TransactionsAndReconciliationClient.tsx` | 566 | Client Component | Exports: TransactionsAndReconciliationClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/services/partner-analytics-calculations.service.ts` | 563 | Service | Exports: RawPartnerRow, RawPartnerReferralRow, RawPartnerRevenueLinkRow | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/finance/components/access/FinanceAccessAdminClient.tsx` | 555 | Client Component | Exports: FinanceAccessAdminClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/drive-management/actions/requests.actions.ts` | 554 | Server Actions | Exports: listEmployeeAccessRequestsAction, submitAccessRequestAction, cancelAccessRequestAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/business-analytics/actions/reports.actions.ts` | 553 | Server Actions | Exports: MisReportRunInput, CustomReportPreviewInput, CustomReportSaveInput | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/finance/components/dashboard/FinanceOverviewClient.tsx` | 553 | Client Component | Exports: FinanceOverviewClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/components/settings/FinanceSettingsClient.tsx` | 550 | Client Component | Exports: FinanceSettingsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/services/manual-payment.service.ts` | 537 | Service | Exports: recordManualPayment, assertManualPaymentModerationAllowed, verifyManualPayment | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/passwords/actions/members.actions.ts` | 537 | Server Actions | Exports: getShareableWorkspaceUsersAction, createSharedVaultAction, listVaultMembersAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/passwords/actions/recovery.actions.ts` | 535 | Server Actions | Exports: verifyVaultReauthAction, logBackupActivityAction, listRecoveryKeysAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/hr/hrms/__tests__/phase-b.test.ts` | 530 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/drive-management/components/MyDriveClient.tsx` | 529 | Client Component | Exports: MyDriveClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/components/refunds/RefundsClient.tsx` | 527 | Client Component | Exports: RefundsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/drive-management/components/DriveClientsClient.tsx` | 526 | Client Component | Exports: DriveClientsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/marketing/components/LeadsAttributionClient.tsx` | 526 | Client Component | Exports: LeadsAttributionClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/passwords/components/SharedVaultModal.tsx` | 524 | Client Component | Exports: SharedVaultModal | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/drive-management/components/DriveOverviewClient.tsx` | 522 | Client Component | Exports: DriveOverviewClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `lib/__tests__/performance-optimization.test.ts` | 522 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/hr/hrms/pages/attendance/HrAttendanceDashboardPage.tsx` | 520 | Client Component | Exports: HrAttendanceDashboardPage | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/drive-management/services/security-center.service.ts` | 518 | Service | Exports: PolicyEvaluationResult, DEFAULT_SECURITY_POLICY, validatePermissionAgainstSecurityPolicy | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/tasks/components/TaskDetailsDrawer.tsx` | 518 | Client Component | Exports: TaskDetailsDrawer | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/services/analytics-data-source.service.ts` | 517 | Service | Exports: ANALYTICS_DATA_SOURCE_CATALOG, filterDataSources, summarizeDataSourceStatuses | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/drive-management/actions/clients.actions.ts` | 516 | Server Actions | Exports: listDriveClientsAction, createDriveClientAction, updateDriveClientAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/business-analytics/__tests__/phase7-mis-custom-reports.test.ts` | 515 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/hr/components/HrTrainingCoursesClient.tsx` | 514 | Client Component | Exports: HrTrainingCoursesClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/hr/services/team.service.ts` | 513 | Service | Exports: TeamLeadValidationTarget, validateTeamLeadCandidate, listTeams | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/marketing/__tests__/marketing-portal.test.ts` | 512 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/drive-management/components/BulkPermissionManager.tsx` | 510 | Client Component | Exports: BulkPermissionManager | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/projects/services/project.service.ts` | 507 | Service | Exports: createProjectService, updateProjectService, deleteProjectService | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/hr/__tests__/phase1-hr-foundation.test.ts` | 504 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/hr/__tests__/phase4-onboarding-training.test.ts` | 504 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/drive-management/services/reports.service.ts` | 502 | Service | Exports: DriveReportFilterInput, loadDriveAnalyticsOverview, generateDriveReportData | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/drive-management/actions/folders.actions.ts` | 499 | Server Actions | Exports: listClientFolderTreeAction, createDriveFolderAction, renameDriveFolderAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/notifications/__tests__/phase4-notifications.test.ts` | 499 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/hr/actions/onboarding.actions.ts` | 495 | Server Actions | Exports: getOnboardingDashboardAction, listOnboardingTemplatesAction, createOnboardingTemplateAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/business-analytics/components/scheduled-reports/ScheduleDetailDrawer.tsx` | 494 | Client Component | Exports: ScheduleDetailDrawer | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/services/finance-dashboard.service.ts` | 493 | Service | Exports: OverviewAggregationInput, buildOverviewSummaryCards, loadFinanceOverviewData | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/hr/components/HrDocumentDetailsDrawer.tsx` | 492 | Client Component | Exports: HrDocumentDetailsDrawer | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/projects/repositories/project.repository.ts` | 490 | Repository | Exports: PROJECT_DTO_SELECT, PROJECT_ACCESS_SELECT, findProjectAccessById | CRITICAL: Split queries by subdomain; enforce pagination and targeted select projections. |
| `features/notifications/__tests__/phase5-notifications.test.ts` | 489 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `types/index.ts` | 488 | Types | Exports: LoginRole, SystemRoleName, UserRole | CRITICAL: Split monolithic type barrel by domain module and co-locate DTOs with services. |
| `features/business-analytics/__tests__/phase6-marketing-partner.test.ts` | 480 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/passwords/components/SharingCenterPanel.tsx` | 480 | Client Component | Exports: SharingCenterPanel | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/finance/services/contract-document.service.ts` | 476 | Service | Exports: ContractPlaceholderVars, substituteContractPlaceholders, buildMinimalPdfBuffer | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/marketing/services/campaign.service.ts` | 475 | Service | Exports: listMarketingCampaignsData, getMarketingCampaignDetailData, createMarketingCampaignService | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/business-analytics/__tests__/phase2-executive.test.ts` | 470 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/business-analytics/__tests__/phase8-goals-targets.test.ts` | 468 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/business-analytics/components/goals/GoalCreateDialog.tsx` | 463 | Client Component | Exports: GoalCreateDialog | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/marketing/services/marketing-dashboard.service.ts` | 463 | Service | Exports: buildEnrichedCampaigns, getMarketingOverviewData | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/business-analytics/components/goals/GoalDetailDrawer.tsx` | 458 | Client Component | Exports: GoalDetailDrawer | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/services/goal-metric-registry.service.ts` | 458 | Service | Exports: GOAL_METRIC_CATALOG, findGoalMetricSpec, UNAVAILABLE_GOAL_CATEGORIES | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/projects/components/CreateProjectDialog.tsx` | 458 | Client Component | Exports: CreateProjectDialog | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/hr/actions/employee-document.actions.ts` | 457 | Server Actions | Exports: getEmployeeDocumentSummaryAction, listEmployeeDocumentsAction, getMyDocumentsWorkspaceAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/passwords/components/MandatoryTotpEnrollmentCard.tsx` | 453 | Client Component | Exports: MandatoryTotpEnrollmentCard | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/components/partners/PartnerAnalyticsClient.tsx` | 452 | Client Component | Exports: PartnerAnalyticsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `components/layout/Header.tsx` | 451 | Client Module | Exports: Header | CRITICAL: Break apart multi-responsibility module into focused single-purpose files <=100 lines. |
| `features/drive-management/actions/bulk-permissions.actions.ts` | 448 | Server Actions | Exports: previewBulkPermissionsAction, bulkUpdatePermissionsAction, bulkRevokePermissionsAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/finance/components/schedules/PaymentSchedulesClient.tsx` | 446 | Client Component | Exports: PaymentSchedulesClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/drive-management/__tests__/phase4-matrix-team.test.ts` | 445 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/drive-management/components/MyDriveRequestsClient.tsx` | 443 | Client Component | Exports: MyDriveRequestsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/auth/__tests__/auth-module.test.ts` | 439 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/finance/lib/authorization.ts` | 439 | TypeScript Module | Exports: FinanceAccessRecordInput, FinanceAuthorizationDecision, isValidFinanceRole | CRITICAL: Break apart multi-responsibility module into focused single-purpose files <=100 lines. |
| `features/marketing/actions/marketing.actions.ts` | 439 | Server Actions | Exports: getMarketingOverviewAction, listMarketingCampaignsAction, getMarketingCampaignDetailAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/hr/hrms/services/reports/reports.service.ts` | 425 | Service | Exports: calculateEmployeeEffectiveWorkingDays, generateHrmsMonthlyReport, buildMonthlyAttendanceExport | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/passwords/actions/items.actions.ts` | 424 | Server Actions | Exports: listVaultItemsAction, createVaultItemAction, updateVaultItemAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/passwords/components/VaultSetupCard.tsx` | 424 | Client Component | Exports: VaultSetupCard | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/hr/components/MyDocumentsClient.tsx` | 423 | Client Component | Exports: MyDocumentsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/passwords/components/ShareItemModal.tsx` | 423 | Client Component | Exports: ShareItemModal | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/notifications/actions/notification.actions.ts` | 422 | Server Actions | Exports: syncNotificationDeltaAction, getNotificationFeedAction, listNotificationsAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/finance/services/milestone-release.service.ts` | 420 | Service | Exports: assertMilestoneReleaseTransition, executeMilestoneReleaseAction | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/hr/components/HrTrainingAssignmentsClient.tsx` | 420 | Client Component | Exports: HrTrainingAssignmentsClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/hr/__tests__/phase3-offboarding.test.ts` | 419 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/hr/hrms/pages/reports/HrReportsPage.tsx` | 418 | Client Component | Exports: HrReportsPage | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/business-analytics/__tests__/phase9-scheduled-reports.test.ts` | 416 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/hr/hrms/pages/leave/HrLeaveManagementPage.tsx` | 415 | Client Component | Exports: HrLeaveManagementPage | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/passwords/actions/history.actions.ts` | 412 | Server Actions | Exports: listItemVersionsAction, restoreItemVersionAction, listDeletedVaultItemsAction | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/hr/hrms/pages/dashboard/MyLeavesPage.tsx` | 411 | Client Component | Exports: MyLeavesPage | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/projects/__tests__/project-module.test.ts` | 406 | Test Suite | Internal module logic | CRITICAL: Split test phases by unit, extract shared test fixtures (makeAuthUser/makeUser), replace fs-grep with runtime tests. |
| `features/business-analytics/actions/goals.actions.ts` | 405 | Server Actions | Exports: GoalsQueryInput, GoalCreateInput, GoalUpdateInput | CRITICAL: Split into subdomain action files; wrap auth/Zod/error boilerplate in shared action helper. |
| `features/finance/services/contract-approval.service.ts` | 404 | Service | Exports: assertContractWorkflowTransition, executeContractWorkflowAction, resolveContractScheduleMismatch | CRITICAL: Decompose by domain sub-capability; extract pure calculations, repository queries, and batch helpers. |
| `features/hr/components/HrOnboardingDetailClient.tsx` | 404 | Client Component | Exports: HrOnboardingDetailClient | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |
| `features/drive-management/components/ClientFormModal.tsx` | 403 | Client Component | Exports: ClientFormModal | CRITICAL: Split into container, sub-panels, dynamic modals/drawers, and shared DataTable/PaginationBar/Modal. |

### 4.2 High Refactoring Priority (201–400 Lines — 170 files)

| File Path | Lines | File Type | Main Responsibility | Refactoring Recommendation |
|---|---:|---|---|---|
| `features/tasks/components/TaskInlineComments.tsx` | 400 | Client Component | Exports: TaskInlineComments | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/settings/components/SettingsClient.tsx` | 397 | Client Component | Exports: SettingsClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/finance/services/finance-access.service.ts` | 394 | Service | Exports: listAuthorizedFinanceMembers, loadFinanceAccessManagementData, grantFinanceAccessForUser | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/hr/actions/training.actions.ts` | 393 | Server Actions | Exports: getTrainingDashboardAction, listTrainingCoursesAction, createTrainingCourseAction | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/hr/services/department.service.ts` | 393 | Service | Exports: checkDepartmentDeletionSafety, listDepartments, createDepartment | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/notifications/__tests__/phase3-notifications.test.ts` | 393 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `features/marketing/types/marketing.types.ts` | 392 | Types | Exports: MarketingPermissionKey, MarketingPlatformType, MarketingCampaignStatusType | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/business-analytics/services/service-operations-export.service.ts` | 391 | Service | Exports: buildPhase5CsvFromComputed, generatePhase5CsvExport | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/drive-management/__tests__/phase5-google-integration.test.ts` | 389 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `features/finance/services/email.service.ts` | 389 | Service | Exports: EmailReminderTemplateVariables, EmailDispatchResult, EmailTransport | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/hr/components/HrTrainingDashboardClient.tsx` | 389 | Client Component | Exports: HrTrainingDashboardClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/business-analytics/components/AnalyticsOverviewClient.tsx` | 388 | Client Component | Exports: AnalyticsOverviewClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/__tests__/phase2-employee-documents.test.ts` | 387 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `features/business-analytics/components/executive/BusinessPerformanceSection.tsx` | 386 | Client Component | Exports: BusinessPerformanceSection | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/lib/authorization.ts` | 384 | TypeScript Module | Exports: HR_DOCUMENT_ACCESS_KEYS, HR_OFFBOARDING_ACCESS_KEYS, HR_ONBOARDING_ACCESS_KEYS | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/marketing/lib/google-ads/client.ts` | 384 | TypeScript Module | Exports: GoogleAdsEnvConfig, inspectGoogleAdsConfig, evaluateGoogleAdsReadiness | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/hr/hrms/actions/leave/leave.actions.ts` | 383 | Server Actions | Exports: getMyLeavesWorkspaceAction, applyLeaveAction, cancelLeaveAction | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/hr/hrms/utils/dateTime.ts` | 383 | Utilities | Exports: formatDateKeyInTimezone, getCurrentYearInTimezone, formatTimeHhMmInTimezone | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/passwords/__tests__/phase5-security.test.ts` | 381 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `features/drive-management/components/AccessAssignmentModal.tsx` | 380 | Client Component | Exports: AccessAssignmentModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/drive-management/components/PermissionDetailsDrawer.tsx` | 380 | Client Component | Exports: PermissionDetailsDrawer | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/drive-management/services/authorization.service.ts` | 380 | Service | Exports: DriveCapability, EvaluatablePermissionGrant, evaluateEffectiveFolderPermission | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/business-analytics/services/schedule-timing.service.ts` | 379 | Service | Exports: ZonedDateTimeParts, isValidIanaTimeZone, parseRunTime | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/finance/services/payment-calculation.service.ts` | 379 | Service | Exports: parseDecimalToPaise, paiseToDecimalString, parsePercentToBps | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/hr/components/MyTrainingClient.tsx` | 379 | Client Component | Exports: MyTrainingClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/hrms/components/attendance/FirstTimeFaceRegisterModal.tsx` | 377 | Client Component | Exports: FirstTimeFaceRegisterModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/hrms/services/integration/crm-sync.service.ts` | 374 | Service | Exports: crmSyncEmployeeInputSchema, CrmSyncEmployeeInput, SyncedCrmEmployeeResult | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/notifications/types/notification.types.ts` | 373 | Types | Exports: NotificationCategory, NotificationSeverity, NotificationChannel | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/notifications/utils/notification.utils.ts` | 373 | Utilities | Exports: createEmptyCategoryUnreadMap, summarizeCategoryUnreadRows, encodeNotificationCursor | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/hr/hrms/components/attendance/HrmsPolicySettingsModal.tsx` | 372 | Client Component | Exports: HrmsPolicySettingsModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/components/HrDocumentUploadModal.tsx` | 371 | Client Component | Exports: HrDocumentUploadModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/drive-management/components/PermissionMatrixTable.tsx` | 369 | Client Component | Exports: PermissionMatrixTable | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/marketing/services/attribution.service.ts` | 369 | Service | Exports: getMarketingLeadsAndAttributionData, upsertMarketingAttributionService | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/hr/components/MyOnboardingClient.tsx` | 368 | Client Component | Exports: MyOnboardingClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/marketing/components/BudgetRoiClient.tsx` | 368 | Client Component | Exports: BudgetRoiClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/drive-management/__tests__/phase7to10-final-security.test.ts` | 367 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `features/drive-management/lib/google-drive/auth.ts` | 366 | TypeScript Module | Exports: GoogleEnvInspection, inspectGoogleDriveEnvConfig, buildGoogleOAuthAuthorizeUrl | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/marketing/components/PlatformIntegrationClient.tsx` | 366 | Client Component | Exports: PlatformIntegrationClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/drive-management/services/requests.service.ts` | 365 | Service | Exports: serializeRequestedCapabilities, parseRequestedCapabilities, hasDuplicatePendingRequest | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/drive-management/components/TeamAccessClient.tsx` | 364 | Client Component | Exports: TeamAccessClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/roles/components/RolesClient.tsx` | 364 | Client Component | Exports: RolesClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/marketing/components/MarketingOverviewClient.tsx` | 361 | Client Component | Exports: MarketingOverviewClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/passwords/lib/session.ts` | 361 | TypeScript Module | Exports: ZK_VAULT_COOKIE_NAME, ZK_DEVICE_COOKIE_NAME, ZK_TOTP_CHALLENGE_COOKIE_NAME | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/drive-management/components/PermissionMatrixClient.tsx` | 359 | Client Component | Exports: PermissionMatrixClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/tasks/__tests__/task-module.test.ts` | 357 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `lib/serializers.ts` | 356 | Core Library | Exports: serializeAuthUser, DbUserWithRelations, serializeUser | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/passwords/components/PasswordGeneratorPanel.tsx` | 355 | Client Component | Exports: PasswordGeneratorPanel | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/notifications/components/NotificationBellDropdown.tsx` | 351 | Client Component | Exports: BellNotificationItem, NotificationBellDropdownProps, NotificationBellDropdown | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/actions/offboarding.actions.ts` | 350 | Server Actions | Exports: getOffboardingDashboardAction, getOffboardingCaseDetailAction, initiateOffboardingCaseAction | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/business-analytics/services/sales-analytics-calculations.service.ts` | 346 | Service | Exports: SalesClientMetaRecord, computeSalesAnalytics | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/drive-management/components/DriveReportsPanel.tsx` | 346 | Client Component | Exports: DriveReportsPanel | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/marketing/components/MarketingReportsClient.tsx` | 346 | Client Component | Exports: MarketingReportsClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/passwords/lib/watchtower.ts` | 345 | TypeScript Module | Exports: WatchtowerIssueItem, WatchtowerReport, analyzeVaultHealth | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/drive-management/__tests__/phase2-clients-folders.test.ts` | 342 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `features/business-analytics/actions/sales-employee.actions.ts` | 341 | Server Actions | Exports: SalesQueryInput, EmployeeQueryInput, EmployeeDetailQueryInput | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/drive-management/__tests__/phase3-access-management.test.ts` | 340 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `features/finance/__tests__/phase1-foundation.test.ts` | 339 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `features/passwords/components/VaultManageModal.tsx` | 339 | Client Component | Exports: VaultManageModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/passwords/lib/backup-crypto.ts` | 339 | TypeScript Module | Exports: generateRecoveryKey, parseRecoveryKey, deriveRecoveryMaterials | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/hr/hrms/actions/attendance/attendance.actions.ts` | 335 | Server Actions | Exports: getMyAttendanceWorkspaceAction, checkInAction, checkOutAction | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/hr/components/HrTrainingDetailClient.tsx` | 333 | Client Component | Exports: HrTrainingDetailClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `lib/auth-client.ts` | 332 | Core Library | Exports: isAdminMember, hasClientPermission, hasAnyClientPermission | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/analytics/components/AnalyticsClient.tsx` | 331 | Client Component | Exports: AnalyticsClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/notifications/services/notification-feed.service.ts` | 331 | Service | Exports: NotificationFeedDeps, syncNotificationDeltaService, getNotificationFeedService | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/business-analytics/services/operations-analytics.service.ts` | 330 | Service | Exports: queryOperationsAnalytics | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/finance/components/layout/FinanceLayout.tsx` | 330 | Client Component | Exports: FinanceSidebar, FinanceLayout | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/business-analytics/actions/executive-dashboard.actions.ts` | 326 | Server Actions | Exports: ExecutiveQueryInput, getExecutiveDashboardBundleAction, getExecutiveKpiSummaryAction | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/passwords/components/WatchtowerPanel.tsx` | 325 | Client Component | Exports: WatchtowerPanel | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/team/components/TeamClient.tsx` | 325 | Client Component | Exports: TeamClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/business-analytics/services/marketing-partner-export.service.ts` | 323 | Service | Exports: buildPhase6CsvFromComputed, generatePhase6CsvExport | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/roles/services/role.service.ts` | 323 | Service | Exports: createRoleService, updateRolePermissionsService, deleteRoleService | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/hr/hrms/services/holidays-events.service.ts` | 320 | Service | Exports: listHolidays, upsertHoliday, deleteHoliday | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/business-analytics/__tests__/phase1-foundation.test.ts` | 318 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `features/hr/hrms/types/index.ts` | 312 | Types | Exports: PaginatedResult, HrmsPolicySettingsDTO, HrmsEmployeeLiteDTO | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/projects/components/ProjectsClient.tsx` | 312 | Client Component | Exports: ProjectsClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/business-analytics/components/AnalyticsPortalLayout.tsx` | 310 | Client Component | Exports: AnalyticsPortalLayout | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/passwords/__tests__/phase1-security.test.ts` | 310 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `features/business-analytics/__tests__/phase10-production-readiness.test.ts` | 309 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `features/auth/repositories/auth.repository.ts` | 308 | Repository | Exports: AuthDbClient, AUTH_LOGIN_USER_SELECT, AuthLoginUserRow | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/users/components/UserDetailsDrawer.tsx` | 308 | Client Component | Exports: UserDetailsDrawer | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/passwords/actions/migration.actions.ts` | 305 | Server Actions | Exports: fetchLegacyEntriesForMigrationAction, commitLegacyMigrationAction | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/passwords/__tests__/phase2-security.test.ts` | 303 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `features/passwords/lib/totp-server.ts` | 303 | TypeScript Module | Exports: TOTP_ISSUER, TOTP_ALGORITHM, TOTP_DIGITS | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/tasks/components/TaskAttachmentPreviewModal.tsx` | 303 | Client Component | Exports: triggerAttachmentDownload, TaskAttachmentRowActions, TaskAttachmentPreviewModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/finance/components/collections/CollectionActivityClient.tsx` | 301 | Client Component | Exports: CollectionActivityClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/drive-management/components/DrivePortalLayout.tsx` | 300 | Client Component | Exports: DrivePortalLayout | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/finance/components/payment-records/RecordManualPaymentModal.tsx` | 300 | Client Component | Exports: RecordManualPaymentModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/business-analytics/actions/analytics.actions.ts` | 299 | Server Actions | Exports: AnalyticsActionResult, getAnalyticsPortalContextAction, getAnalyticsOverviewFoundationAction | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/passwords/__tests__/phase4-security.test.ts` | 299 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `features/tasks/services/task-validation.service.ts` | 299 | Service | Exports: authorizeTaskAccess, prepareProjectAndAssigneeForCreate, resolveNoteTargetsService | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/business-analytics/services/goal-calculations.service.ts` | 295 | Service | Exports: formatGoalMetricValue, computeGoalProgress, canUserViewGoal | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/finance/services/razorpay.service.ts` | 294 | Service | Exports: RazorpayGatewayClient, redactGatewayError, inspectRazorpayConfig | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/marketing/components/MarketingPortalLayout.tsx` | 294 | Client Component | Exports: MarketingPortalLayout | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/marketing/services/reports.service.ts` | 294 | Service | Exports: MarketingReportType, MonthlyMarketingSummaryRowDTO, MarketingReportResponseDTO | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/business-analytics/actions/service-operations.actions.ts` | 293 | Server Actions | Exports: ServiceQueryInput, OperationsQueryInput, Phase5ExportInput | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/notifications/utils/notification-sync.utils.ts` | 293 | Utilities | Exports: NOTIFICATION_POLL_BASE_MS, NOTIFICATION_POLL_JITTER_MS, NOTIFICATION_POLL_MAX_BACKOFF_MS | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/drive-management/components/SharedDriveMembersModal.tsx` | 292 | Client Component | Exports: SharedDriveMembersModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/components/HrLayout.tsx` | 292 | Client Component | Exports: HrLayout | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/drive-management/components/EmployeeAccessDrawer.tsx` | 288 | Client Component | Exports: EmployeeAccessDrawer | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/finance/services/finance-export.service.ts` | 288 | Service | Exports: buildSafeExcelXmlSpreadsheet, generateFinanceReportExport | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/marketing/services/budget-roi.service.ts` | 288 | Service | Exports: BudgetRoiResponseDTO, getMarketingBudgetAndRoiData, upsertMarketingBudgetService | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/finance/constants/navigation.ts` | 286 | Constants | Exports: DEFAULT_FINANCE_WORKSPACE_ID, STARTER_CONTRACT_TEMPLATE_TEXT, FINANCE_ROLES_META | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/roles/components/RoleFormModal.tsx` | 286 | Client Component | Exports: RoleFormModalProps, RoleFormModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/components/HrOverviewClient.tsx` | 285 | Client Component | Exports: HrOverviewClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/marketing/components/CampaignDetailClient.tsx` | 281 | Client Component | Exports: CampaignDetailClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/business-analytics/actions/revenue-collections.actions.ts` | 280 | Server Actions | Exports: RevenueQueryInput, CollectionsQueryInput, RevenueCollectionsExportInput | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/business-analytics/components/executive/RevenueTrendChart.tsx` | 280 | Client Component | Exports: RevenueTrendChart | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/business-analytics/lib/authorization.ts` | 279 | TypeScript Module | Exports: AnalyticsPortalAuthorizationDecision, resolveAnalyticsPortalAuthorizationForUser, resolveConfidentialBoundaries | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/business-analytics/services/revenue-collections-export.service.ts` | 279 | Service | Exports: buildRevenueCollectionsCsvFromComputed, generateRevenueCollectionsCsvExport | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/finance/services/collection-activity.service.ts` | 279 | Service | Exports: recordCollectionActivityTx, listCollectionActivities, addCollectionFollowUpNote | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/drive-management/services/activity-logs.service.ts` | 278 | Service | Exports: ActivityLogsFilterInput, classifyAuditActionCategory, filterAndPaginateActivityLogs | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/business-analytics/actions/marketing-partner.actions.ts` | 273 | Server Actions | Exports: MarketingQueryInput, PartnerQueryInput, Phase6ExportInput | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/business-analytics/services/sales-employee-export.service.ts` | 273 | Service | Exports: buildPhase4CsvFromComputed, generatePhase4CsvExport | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/marketing/lib/meta-ads/client.ts` | 273 | TypeScript Module | Exports: MetaAdsEnvConfig, inspectMetaAdsConfig, evaluateMetaAdsReadiness | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `lib/perf.ts` | 268 | Core Library | Exports: PerfBreakdown, PerfTraceContext, createPerfRequestId | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/business-analytics/services/employee-analytics.service.ts` | 267 | Service | Exports: queryEmployeeAnalytics, queryEmployeeDetailAnalytics | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/drive-management/hooks/usePermissionMatrix.ts` | 267 | React Hook | Exports: MatrixFilterState, usePermissionMatrix | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/finance/schemas/milestone.schema.ts` | 266 | Zod Schemas | Exports: milestoneStatusSchema, milestoneReleaseStateSchema, milestoneClearanceRuleSchema | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/tasks/components/TaskListRow.tsx` | 266 | Client Component | Exports: TaskListRowProps, TaskListRow | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/business-analytics/components/employees/EmployeeDetailDrawer.tsx` | 264 | Client Component | Exports: EmployeeDetailDrawer | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/drive-management/components/TeamMemberTable.tsx` | 264 | Client Component | Exports: TeamMemberTable | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/services/employee-directory.service.ts` | 263 | Service | Exports: EmployeeDirectoryQueryParams, buildEmployeeDirectoryWhere, queryEmployeesPaginated | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/drive-management/types/phase4.types.ts` | 262 | Types | Exports: MatrixViewMode, MatrixPermissionCapabilityKey, PermissionMatrixStatsDTO | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/business-analytics/constants/navigation.ts` | 261 | Constants | Exports: ANALYTICS_PORTAL_BASE_PATH, ANALYTICS_PORTAL_PERMISSION_KEYS, ANALYTICS_PORTAL_ROUTES | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/drive-management/__tests__/phase6-requests-activity.test.ts` | 261 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `features/drive-management/components/AccessAnalytics.tsx` | 260 | Client Component | Exports: AccessAnalytics | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/business-analytics/components/AnalyticsSettingsClient.tsx` | 259 | Client Component | Exports: AnalyticsSettingsClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/business-analytics/services/service-delivery.service.ts` | 259 | Service | Exports: queryServiceDeliveryAnalytics | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/marketing/components/UtmBuilderClient.tsx` | 252 | Client Component | Exports: UtmBuilderClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/passwords/components/TrashPanel.tsx` | 248 | Client Component | Exports: TrashPanel | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/drive-management/components/BulkAccessModal.tsx` | 247 | Client Component | Exports: BulkAccessModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/finance/services/gateway-transaction.service.ts` | 247 | Service | Exports: listUnifiedTransactionsForWorkspace | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/drive-management/components/GoogleConnectionCard.tsx` | 246 | Client Component | Exports: GoogleConnectionCard | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/actions/employee.actions.ts` | 246 | Server Actions | Exports: listHrEmployeesAction, getEmployeeDependencySummaryAction, updateEmployeeHrProfileAction | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/profile/components/ProfileClient.tsx` | 244 | Client Component | Exports: ProfileClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/tasks/services/task-dashboard.service.ts` | 244 | Service | Exports: carryForwardTasksService, getMyDaySummaryService, getTaskDashboardSummaryService | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/finance/actions/reminder.actions.ts` | 243 | Server Actions | Exports: listRemindersDataAction, saveReminderRuleAction, toggleReminderRuleAction | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/passwords/lib/password-generator.ts` | 243 | TypeScript Module | Exports: RandomPasswordOptions, DEFAULT_RANDOM_PASSWORD_OPTIONS, generateRandomPassword | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/reports/components/ReportsClient.tsx` | 242 | Client Component | Exports: ReportsClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/drive-management/components/SharedDriveExplorerModal.tsx` | 241 | Client Component | Exports: SharedDriveExplorerModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/drive-management/actions/my-drive.actions.ts` | 240 | Server Actions | Exports: getMyDriveWorkspaceAction | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/hr/hrms/services/announcements.service.ts` | 240 | Service | Exports: listAnnouncements, upsertAnnouncement, setAnnouncementArchived | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/finance/actions/schedules.actions.ts` | 238 | Server Actions | Exports: listPaymentSchedulesAction, getPaymentScheduleDetailAction, createPaymentScheduleAction | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/business-analytics/services/revenue-collections-dataset.service.ts` | 234 | Service | Exports: checkUserFinancePortalAccess, loadPhase3FinanceDataset | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/auth/components/LoginClient.tsx` | 230 | Client Component | Exports: LoginClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/hrms/components/events/EventFormModal.tsx` | 228 | Client Component | Exports: EventFormModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/passwords/__tests__/phase3-security.test.ts` | 227 | Test Suite | Internal module logic | HIGH: Extract shared test factories and split large scenario blocks. |
| `features/hr/hrms/schemas/index.ts` | 225 | Zod Schemas | Exports: descriptorSchema, livenessTelemetrySchema, checkInSchema | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/hr/hrms/components/attendance/FaceCaptureModal.tsx` | 224 | Client Component | Exports: FaceCaptureModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/hrms/pages/announcements/HrAnnouncementsPage.tsx` | 224 | Client Component | Exports: HrAnnouncementsPage | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/hrms/components/attendance/AdminMarkAttendanceModal.tsx` | 223 | Client Component | Exports: AdminMarkAttendanceModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/hrms/actions/attendance/biometric.actions.ts` | 221 | Server Actions | Exports: getMyBiometricStatusAction, acceptBiometricConsentAction, withdrawBiometricConsentAction | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/projects/components/ProjectDetailClient.tsx` | 220 | Client Component | Exports: ProjectDetailClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/hrms/pages/dashboard/MyFaceRegistrationPage.tsx` | 219 | Client Component | Exports: MyFaceRegistrationPage | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/hrms/utils/antiSpoofing.ts` | 219 | Utilities | Exports: LandmarkPoint, AntiSpoofStepResult, ClientAntiSpoofDetector | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/passwords/components/LegacyMigrationModal.tsx` | 219 | Client Component | Exports: LegacyMigrationModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/drive-management/services/overview.service.ts` | 217 | Service | Exports: loadDriveOverviewData | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/users/components/UserLifecycleModals.tsx` | 217 | Client Component | Exports: UserLifecycleModals | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/tasks/services/task-notes.service.ts` | 215 | Service | Exports: createNoteService, updateNoteService, deleteNoteService | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/team/actions/team.actions.ts` | 215 | Server Actions | Exports: CreateTeamMemberInputAction, createEmployeeAccountAction, createTeamMemberAction | HIGH: Extract shared auth/validation wrapper and group actions by single resource. |
| `features/drive-management/components/DocumentVersionsDrawer.tsx` | 214 | Client Component | Exports: DocumentVersionsDrawer | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/audit/components/AuditLogsClient.tsx` | 212 | Client Component | Exports: AuditLogsClient | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/hrms/hooks/useFaceApiModels.ts` | 210 | React Hook | Exports: FaceDetectionOutput, useFaceApiModels | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/business-analytics/services/custom-report-persistence.service.ts` | 208 | Service | Exports: listSavedCustomReports, saveCustomReportDefinition, deleteSavedCustomReport | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/finance/services/finance-profile.service.ts` | 208 | Service | Exports: parseSupportedPaymentMethods, serializeFinanceProfile, getOrInitializeFinanceProfile | HIGH: Split query builders vs domain mutations; parallelize independent reads and bound queries. |
| `features/marketing/schemas/marketing.schemas.ts` | 207 | Zod Schemas | Exports: marketingPlatformSchema, marketingCampaignStatusSchema, marketingAttributionModelSchema | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/drive-management/lib/document-preview.ts` | 206 | TypeScript Module | Exports: StructuredPreviewPayload, buildSafeOfficePreview | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/drive-management/lib/google-drive/permissions.ts` | 206 | TypeScript Module | Exports: GoogleDrivePermissionRaw, GooglePermissionMappingResult, deriveGooglePermissionMapping | HIGH: Extract cohesive helpers/submodules to bring file under 100 lines. |
| `features/business-analytics/components/revenue/PaymentAndRefundAnalysisPanel.tsx` | 205 | Client Component | Exports: PaymentAndRefundAnalysisPanel | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |
| `features/hr/hrms/components/announcements/AnnouncementFormModal.tsx` | 204 | Client Component | Exports: AnnouncementFormModal | HIGH: Extract child view/form subcomponents, lazy-load overlays, and adopt shared UI primitives. |

### 4.3 Needs Review (101–200 Lines — 155 files)

| File Path | Lines | File Type | Main Responsibility | Refactoring Recommendation |
|---|---:|---|---|---|
| `features/hr/hrms/components/leave/ApplyLeaveModal.tsx` | 200 | Client Component | Exports: ApplyLeaveModal | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/hr/hrms/components/shared/HrmsCalendarGrid.tsx` | 200 | Client Component | Exports: HrmsCalendarGrid | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/hr/hrms/pages/events/HrEventsPage.tsx` | 197 | Client Component | Exports: HrEventsPage | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/passwords/components/AuthenticatorPanel.tsx` | 197 | Client Component | Exports: AuthenticatorPanel | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/hr/services/hr-dashboard.service.ts` | 196 | Service | Exports: getHrOverviewMetrics | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/lib/authorization.ts` | 195 | TypeScript Module | Exports: DRIVE_PORTAL_PERMISSION_KEYS, DrivePortalAuthorizationDecision, resolveDrivePortalAuthorizationForUser | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/projects/services/project-members.service.ts` | 195 | Service | Exports: addProjectMemberService, updateProjectMemberRoleService, removeProjectMemberService | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/services/bulk-permissions.service.ts` | 194 | Service | Exports: computeNextCapabilitiesForMode, buildBulkPreviewSummary | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/team/repositories/team.repository.ts` | 193 | Repository | Exports: TeamDbClient, TEAM_USER_INCLUDE, TeamUserRow | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/tasks/components/TaskKanbanBoard.tsx` | 192 | Client Component | Exports: TaskKanbanBoard | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/dashboard/components/HelpSupportClient.tsx` | 190 | Client Component | Exports: HelpSupportClient | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/passwords/components/ExternalShareViewer.tsx` | 190 | Client Component | Exports: ExternalShareViewer | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/marketing/lib/authorization.ts` | 187 | TypeScript Module | Exports: MARKETING_PORTAL_PERMISSION_LIST, MarketingAuthDecision, resolveMarketingAuthorizationForUser | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/hr/hrms/pages/holidays/HrHolidaysPage.tsx` | 186 | Client Component | Exports: HrHolidaysPage | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/lib/google-drive/folders.ts` | 185 | TypeScript Module | Exports: GOOGLE_FOLDER_MIME, GoogleDriveItemRaw, listGoogleDriveItems | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `lib/utils.ts` | 185 | Core Library | Exports: REFERENCE_TODAY, cn, formatShortDate | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/hooks/useTeamAccess.ts` | 184 | React Hook | Exports: TeamAccessFilterState, useTeamAccess | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/finance/actions/milestone.actions.ts` | 184 | Server Actions | Exports: listMilestonesAction, getMilestoneDetailAction, createMilestoneAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/providers/actions/workspace.actions.ts` | 184 | Server Actions | Exports: getWorkspaceDataAction, updateWorkspaceSettingsAction, markNotificationReadAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/hr/components/HrSettingsClient.tsx` | 183 | Client Component | Exports: HrSettingsClient | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/tasks/components/MyDayTaskRow.tsx` | 183 | Client Component | Exports: MyDayTaskRowProps, MyDayTaskRow | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/drive-management/types/phase5.types.ts` | 182 | Types | Exports: GoogleConnectionStatus, GoogleAuthMethod, DocumentSyncStatus | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/tasks/services/task-comments.service.ts` | 182 | Service | Exports: addTaskCommentService, addTaskCommentReplyService | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/marketing/lib/token-crypto.ts` | 181 | TypeScript Module | Exports: EncryptedMarketingToken, resolveMarketingEncryptionKey, encryptMarketingOAuthToken | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `lib/bootstrap.ts` | 181 | Core Library | Exports: isSystemCatalogVerified, ensureSystemCatalogWithUserProbe, ensureSystemCatalog | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/analytics/services/analytics.service.ts` | 180 | Service | Exports: AnalyticsActionPayload, getAnalyticsSummaryService | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/auth/services/login.service.ts` | 180 | Service | Exports: loginWithCredentialsService | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/tasks/components/MyDayHistoryTab.tsx` | 177 | Client Component | Exports: MyDayHistoryTab | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/drive-management/lib/storage.ts` | 176 | TypeScript Module | Exports: getDriveStorageStatus, validateUploadFileMetadata, writePrivateDriveObject | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/notifications/schemas/notification.schemas.ts` | 176 | Zod Schemas | Exports: notificationCategorySchema, notificationSeveritySchema, notificationChannelSchema | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/tasks/utils/task.utils.ts` | 175 | Utilities | Exports: buildTaskScopeTarget, buildTaskProjectScopeTarget, generateNextTaskCode | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/business-analytics/services/integration-readiness.service.ts` | 173 | Service | Exports: IntegrationEnvironmentInput, evaluateMarketingIntegrationReadiness, queryMarketingIntegrationReadiness | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/components/DocumentPreviewModal.tsx` | 173 | Client Component | Exports: DocumentPreviewModal | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/drive-management/lib/google-drive/files.ts` | 173 | TypeScript Module | Exports: GoogleDriveChangeItemRaw, uploadGoogleDriveFile, downloadGoogleDriveFile | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/finance/schemas/contract.schema.ts` | 173 | Zod Schemas | Exports: contractTypeSchema, contractStatusFilterSchema, listContractsQuerySchema | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/hr/hrms/services/integration/crm-auth.ts` | 173 | Service | Exports: getHrmsIntegrationSecret, buildHrmsCanonicalPayload, signHrmsServiceRequest | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/passwords/types/item.types.ts` | 173 | Types | Exports: VaultItemType, VaultCategoryFilter, VaultCustomFieldType | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/projects/utils/project.utils.ts` | 172 | Utilities | Exports: ProjectTaskStats, buildProjectTaskStatsMap, getStatsFromMap | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/finance/schemas/reminder.schema.ts` | 169 | Zod Schemas | Exports: collectionChannelSchema, reminderRuleTriggerSchema, reminderRuleSchema | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/finance/components/milestones/ProjectMilestonesReadOnlyPanel.tsx` | 168 | Client Component | Exports: ProjectMilestonesReadOnlyPanel | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/drive-management/components/FolderMappingModal.tsx` | 167 | Client Component | Exports: FolderMappingModal | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/auth/components/ForcePasswordChangeGate.tsx` | 164 | Client Component | Exports: ForcePasswordChangeGate | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/business-analytics/services/analytics-workspace.service.ts` | 164 | Service | Exports: AnalyticsWorkspaceDefaults, resolveAnalyticsWorkspaceDefaults, loadAnalyticsOverviewFoundation | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/actions/security.actions.ts` | 164 | Server Actions | Exports: getDriveSecurityAuditDataAction, runSecurityScanAction, resolveDriveSecurityFindingAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/hr/hrms/components/leave/LeaveQuotaModal.tsx` | 162 | Client Component | Exports: LeaveQuotaModal | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `components/common/StatusBadge.tsx` | 161 | TypeScript Module | Exports: StatusBadge, OverduePill | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/hr/hrms/services/notifications/hrms-notification.service.ts` | 161 | Service | Exports: dispatchHrmsNotificationToUsers, dispatchHrmsWorkspaceFanOutSafely, dispatchHrmsNotificationToReviewersAndManager | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `app/api/tasks/[id]/attachments/[attachmentId]/route.ts` | 160 | API Route | Exports: GET | REVIEW: Move validation/orchestration into service layer, keeping route handler as thin HTTP adapter. |
| `features/providers/services/workspace.service.ts` | 160 | Service | Exports: updateWorkspaceSettingsService, markNotificationReadService, markAllNotificationsReadService | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/__tests__/phase1-foundation.test.ts` | 159 | Test Suite | Internal module logic | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/tasks/services/task-attachments.service.ts` | 158 | Service | Exports: addTaskAttachmentService, deleteTaskAttachmentService | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/tasks/types/task.types.ts` | 158 | Types | Exports: TaskAttachmentInput, CreateTaskInputAction, UpdateTaskInputAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/projects/actions/project.actions.ts` | 157 | Server Actions | Exports: createProjectAction, updateProjectAction, deleteProjectAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/tasks/actions/task.actions.ts` | 157 | Server Actions | Exports: createTaskAction, updateTaskAction, deleteTaskAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `app/api/hr/documents/[id]/route.ts` | 156 | API Route | Exports: GET | REVIEW: Move validation/orchestration into service layer, keeping route handler as thin HTTP adapter. |
| `features/finance/actions/payment-links.actions.ts` | 156 | Server Actions | Exports: listPaymentLinksAction, createPaymentLinkAction, cancelPaymentLinkAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/hr/actions/team-hr.actions.ts` | 155 | Server Actions | Exports: listTeamsAction, createTeamAction, updateTeamAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/passwords/lib/unlock-helper.ts` | 155 | TypeScript Module | Exports: revokeOpenTotpChallenges, completeServerVaultUnlock | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `app/globals.css` | 154 | Stylesheet | Internal module logic | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/business-analytics/services/analytics-date-range.service.ts` | 153 | Service | Exports: ResolveDateRangeInput, formatIsoDateUTC, parseIsoDateUTC | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/hr/hrms/services/attendance/policy.service.ts` | 153 | Service | Exports: getOrInitHrmsPolicy, updateHrmsPolicy | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/hr/actions/department.actions.ts` | 152 | Server Actions | Exports: listDepartmentsAction, createDepartmentAction, updateDepartmentAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `app/analytics/reports/page.tsx` | 151 | App Page (RSC) | Internal module logic | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `components/common/DataTable.tsx` | 151 | Client Module | Exports: ColumnDef, DataTable | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/business-analytics/components/executive/DataSourceReadinessPanel.tsx` | 151 | Client Component | Exports: DataSourceReadinessPanel | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/auth/lib/rate-limit.ts` | 150 | TypeScript Module | Exports: LoginRateLimitResult, getLoginRequestFingerprint, checkLoginThrottle | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/finance/actions/refunds.actions.ts` | 150 | Server Actions | Exports: listRefundsAction, requestRefundAction, moderateRefundAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/hr/hrms/components/holidays/HolidayFormModal.tsx` | 150 | Client Component | Exports: HolidayFormModal | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `lib/session.ts` | 150 | Core Library | Exports: SESSION_COOKIE_NAME, SessionPayload, createSessionToken | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/hr/hrms/actions/announcements/announcement.actions.ts` | 149 | Server Actions | Exports: listMyAnnouncementsAction, markAnnouncementReadAction, listHrAnnouncementsWorkspaceAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/marketing/components/MarketingBadges.tsx` | 149 | Client Component | Exports: SchemaSyncPendingBanner, MarketingKpiCard, PlatformBadge | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/notifications/repositories/notification-template.repository.ts` | 149 | Repository | Exports: findActiveNotificationTemplate, listWorkspaceNotificationTemplates, upsertWorkspaceNotificationTemplateRecord | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `app/api/drive/google/callback/route.ts` | 148 | API Route | Exports: GET | REVIEW: Move validation/orchestration into service layer, keeping route handler as thin HTTP adapter. |
| `features/finance/schemas/payment-schedule.schema.ts` | 148 | Zod Schemas | Exports: paymentTemplateSchema, paymentScheduleStatusSchema, moneyStringSchema | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/providers/repositories/workspace.repository.ts` | 148 | Repository | Exports: WorkspaceSettingsUpdateInput, upsertWorkspaceSettingsRecord, markUserNotificationRead | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `components/common/Modal.tsx` | 147 | Client Module | Exports: Modal | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/lib/integration.ts` | 147 | TypeScript Module | Exports: getGoogleDriveIntegrationStatus, resolveWorkspaceGoogleConnectionDetails | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/finance/actions/finance-access.actions.ts` | 147 | Server Actions | Exports: getFinanceAccessManagementAction, grantFinanceAccessAction, updateFinanceAccessRoleAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/notifications/services/notification-whatsapp.service.ts` | 147 | Service | Exports: NotificationWhatsAppSendInput, sendWorkspaceNotificationWhatsApp | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/components/ConflictResolutionModal.tsx` | 146 | Client Component | Exports: ConflictResolutionModal | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/projects/components/ProjectCard.tsx` | 145 | Client Component | Exports: ProjectCardProps, ProjectCard | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/finance/actions/contracts.actions.ts` | 144 | Server Actions | Exports: listContractsAction, getContractDetailAction, createContractDraftAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/hr/hrms/pages/dashboard/MyHolidaysPage.tsx` | 144 | Client Component | Exports: MyHolidaysPage | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/notifications/services/notification-email.service.ts` | 144 | Service | Exports: NotificationEmailSendInput, sendWorkspaceNotificationEmail | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/notifications/components/PortalNotificationBell.tsx` | 143 | Client Component | Exports: PortalNotificationBell | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/hr/hrms/utils/biometricCrypto.ts` | 142 | Utilities | Exports: encryptBiometricDescriptors, decryptBiometricDescriptors | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/lib/audit.ts` | 141 | TypeScript Module | Exports: DriveAuditAction, sanitizeDriveMetadata, recordDriveActivityLog | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/passwords/components/VaultActivityModal.tsx` | 141 | Client Component | Exports: VaultActivityModal | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/passwords/lib/device-key.ts` | 141 | Client Module | Exports: saveTrustedDeviceAuk, loadTrustedDeviceAuk, clearTrustedDeviceAuk | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/marketing/components/IntegrationsHubClient.tsx` | 140 | Client Component | Exports: IntegrationsHubClient | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/tasks/services/task-assignment.service.ts` | 140 | Service | Exports: reassignTaskService | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/hr/hrms/constants/index.ts` | 139 | Constants | Exports: ATTENDANCE_STATUS_META, CORRECTION_STATUS_META, LEAVE_TYPE_META | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/marketing/lib/formulas.ts` | 138 | TypeScript Module | Exports: decimalToPaise, paiseToDecimalString, formatMarketingCurrency | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/notifications/services/notification-template.service.ts` | 138 | Service | Exports: resolveRenderedNotificationTemplate, listNotificationTemplatesService, upsertNotificationTemplateService | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/team/schemas/team.schemas.ts` | 138 | Zod Schemas | Exports: teamUserIdSchema, createTeamMemberSchema, updateTeamMemberSchema | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/finance/actions/finance-settings.actions.ts` | 137 | Server Actions | Exports: getFinanceSettingsAction, updateFinanceProfileAction, testRazorpayConnectionAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/projects/actions/project-members.actions.ts` | 137 | Server Actions | Exports: addProjectMemberAction, updateProjectMemberRoleAction, removeProjectMemberAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `lib/vault.ts` | 136 | Core Library | Exports: VAULT_COOKIE_NAME, VAULT_UNLOCK_TTL_SECONDS, encryptVaultSecret | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/business-analytics/components/executive/ExecutiveKpiCard.tsx` | 135 | Client Component | Exports: ExecutiveKpiCard | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/passwords/lib/totp.ts` | 135 | TypeScript Module | Exports: TotpConfig, TotpTokenState, normalizeBase32Secret | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/roles/__tests__/portal-access.test.ts` | 135 | Test Suite | Internal module logic | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `app/api/drive/documents/[id]/route.ts` | 134 | API Route | Exports: GET | REVIEW: Move validation/orchestration into service layer, keeping route handler as thin HTTP adapter. |
| `features/drive-management/types/phase3.types.ts` | 134 | Types | Exports: DrivePermissionStatus, DrivePermissionSource, DrivePermissionCapabilities | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/auth/services/auth-session.service.ts` | 132 | Service | Exports: getAuthStatusService, logoutUserService | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/schemas/phase2.schema.ts` | 132 | Zod Schemas | Exports: folderSegmentSchema, listClientsSchema, createClientSchema | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `app/api/marketing/meta-ads/callback/route.ts` | 131 | API Route | Exports: GET | REVIEW: Move validation/orchestration into service layer, keeping route handler as thin HTTP adapter. |
| `features/drive-management/types/phase7to9.types.ts` | 129 | Types | Exports: DriveSecurityPolicyDTO, SecurityFindingExtendedDTO, SecurityCenterDataDTO | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/finance/actions/manual-payments.actions.ts` | 129 | Server Actions | Exports: recordManualPaymentAction, verifyManualPaymentAction, rejectManualPaymentAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `app/api/marketing/attribution/ingest/route.ts` | 127 | API Route | Exports: POST | REVIEW: Move validation/orchestration into service layer, keeping route handler as thin HTTP adapter. |
| `app/api/marketing/google-ads/callback/route.ts` | 126 | API Route | Exports: GET | REVIEW: Move validation/orchestration into service layer, keeping route handler as thin HTTP adapter. |
| `features/hr/hrms/components/attendance/CorrectionRequestModal.tsx` | 126 | Client Component | Exports: CorrectionRequestModal | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/passwords/schemas/security.schema.ts` | 125 | Zod Schemas | Exports: fetchLegacyMigrationSchema, commitLegacyMigrationSchema, logBackupActivitySchema | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `components/layout/DashboardLayout.tsx` | 124 | Client Module | Exports: DashboardLayout | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/tasks/lib/attachments.ts` | 123 | TypeScript Module | Exports: MAX_TASK_ATTACHMENT_BYTES, SAFE_INLINE_PREVIEW_MIMES, extractAttachmentExtension | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/business-analytics/components/executive/OperationalAlertsPanel.tsx` | 122 | Client Component | Exports: OperationalAlertsPanel | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/roles/repositories/role.repository.ts` | 122 | Repository | Exports: RoleDbClient, ROLE_DEFINITION_INCLUDE, RoleWithPermissionsRow | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/types/phase6.types.ts` | 121 | Types | Exports: DriveRequestStatus, DriveActivityCategory, AccessRequestStatsDTO | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/hr/hrms/utils/biometricStorage.ts` | 121 | Utilities | Exports: isBiometricSnapshotStorageConfigured, parseAndValidateSnapshotDataUrl, storeBiometricSnapshotPrivate | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/projects/components/ProjectMembersPanel.tsx` | 121 | Client Component | Exports: ProjectMembersPanel | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/finance/index.ts` | 120 | TypeScript Module | Internal module logic | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/hr/hrms/utils/faceMatcher.ts` | 120 | Utilities | Exports: FaceMatchResult, normalizeDescriptor, euclideanDistance | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/notifications/repositories/notification-preference.repository.ts` | 120 | Repository | Exports: findUserPreferencesForUsers, listUserNotificationPreferences, upsertUserNotificationPreferenceRecord | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/lib/google-drive/client.ts` | 119 | TypeScript Module | Exports: FetchLike, GoogleDriveRequestOptions, googleDriveFetchRaw | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `components/common/ConfirmDialog.tsx` | 118 | Client Module | Exports: ConfirmDialog | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/lib/notifications.ts` | 118 | TypeScript Module | Exports: sendDeduplicatedDriveNotifications, notifyWorkspaceAdminsOfAccessRequest, notifyEmployeeOfRequestDecision | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/finance/actions/reconciliation.actions.ts` | 118 | Server Actions | Exports: getReconciliationDataAction, runReconciliationScanAction, resolveReconciliationIssueAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `app/api/integrations/hrms/leaves/route.ts` | 117 | API Route | Exports: GET, POST | REVIEW: Move validation/orchestration into service layer, keeping route handler as thin HTTP adapter. |
| `features/passwords/types/vault.types.ts` | 117 | Types | Exports: VaultRole, VaultIconName, VaultKeyEnvelopeDTO | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/projects/components/ProjectTasksSection.tsx` | 117 | Client Component | Exports: ProjectTasksSection | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/finance/schemas/collection.schema.ts` | 116 | Zod Schemas | Exports: collectionBucketFilterSchema, listCollectionsQuerySchema, assignCollectionEmployeeSchema | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/marketing/components/MarketingSettingsClient.tsx` | 116 | Client Component | Exports: MarketingSettingsClient | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/projects/types/project.types.ts` | 116 | Types | Exports: CreateProjectInputAction, UpdateProjectInputAction, ProjectActionErrorWithStatus | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/business-analytics/components/AnalyticsSectionPlaceholder.tsx` | 115 | Component | Exports: AnalyticsSectionPlaceholder | REVIEW: Replace inline table/badge/dialog markup with shared UI primitives or extract sub-section. |
| `features/hr/hrms/pages/dashboard/MyAnnouncementsPage.tsx` | 113 | Client Component | Exports: MyAnnouncementsPage | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/passwords/__tests__/phase6-security.test.ts` | 113 | Test Suite | Internal module logic | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `app/api/finance/contracts/[id]/document/route.ts` | 112 | API Route | Exports: GET | REVIEW: Move validation/orchestration into service layer, keeping route handler as thin HTTP adapter. |
| `features/drive-management/lib/google-drive/tokens.ts` | 112 | TypeScript Module | Exports: EncryptedTokenBundle, resolveGoogleTokenEncryptionKey, encryptGoogleToken | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/finance/actions/collections.actions.ts` | 111 | Server Actions | Exports: loadCollectionsDashboardAction, assignCollectionEmployeeAction, toggleInstallmentDisputeAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/finance/schemas/manual-payment.schema.ts` | 111 | Zod Schemas | Exports: manualPaymentMethodSchema, recordManualPaymentSchema, verifyManualPaymentSchema | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/tasks/__tests__/task-components.test.ts` | 110 | Test Suite | Internal module logic | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/finance/actions/reminder-settings.actions.ts` | 109 | Server Actions | Exports: loadReminderSettingsAction, updateReminderSettingsAction, updateClientCommunicationPrefAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `lib/audit-sanitize.ts` | 109 | Core Library | Exports: isForbiddenAuditKey, sanitizeAuditString, SanitizeAuditOptions | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/business-analytics/utils/format-analytics.ts` | 108 | Utilities | Exports: getDataSourceStatusBadgeMeta, formatFiscalYearLabel, formatInrCurrencyPaise | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/passwords/actions/security.actions.ts` | 107 | Server Actions | Exports: listVaultDevicesAction, revokeVaultDeviceAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/tasks/__tests__/task-attachments.test.ts` | 106 | Test Suite | Internal module logic | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/notifications/hooks/useNotificationRealtimeSync.ts` | 105 | React Hook | Exports: useNotificationRealtimeSync | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/projects/services/project-validation.service.ts` | 105 | Service | Exports: findInactiveOrMissingUserErrorFromRows, findInactiveOrMissingUserError, resolveValidatedProjectAssigneesFromRows | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/actions/activity.actions.ts` | 104 | Server Actions | Exports: listActivityLogsAction, getActivityLogDetailsAction, exportActivityLogsAction | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/drive-management/constants/navigation.ts` | 104 | Constants | Exports: DriveNavRoute, DRIVE_MANAGEMENT_ROUTES, DRIVE_PERMISSION_CAPABILITIES | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/finance/schemas/finance-report.schema.ts` | 104 | Zod Schemas | Exports: reportDatePresetSchema, reportPeriodGranularitySchema, reportCategorySchema | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/providers/__tests__/operations-batch2.test.ts` | 104 | Test Suite | Internal module logic | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/team/__tests__/core-business.test.ts` | 102 | Test Suite | Internal module logic | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `lib/domain-helpers.ts` | 102 | Core Library | Exports: nowIsoLocal, todayYmdLocal, computeInitials | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/finance/schemas/payment-link.schema.ts` | 101 | Zod Schemas | Exports: listPaymentLinksQuerySchema, createPaymentLinkSchema, cancelPaymentLinkSchema | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |
| `features/tasks/services/task-status.service.ts` | 101 | Service | Exports: updateTaskStatusService | REVIEW: Extract helper functions or split secondary concern to satisfy <=100-line target. |


---

## 5. Duplicate Code Report

Across the codebase, **27 distinct duplicate logic and UI pattern clusters** were verified:

### 5.1 Duplicate Business & Utility Logic
1. **CSV Escaping & Export Builders (3 implementations):**
   - `lib/utils.ts:89-145` (`escapeCsvCell`, `buildCsvDocument`, `triggerBrowserFileDownload`, `triggerBrowserCsvDownload`) — escapes leading whitespace + formula chars (`/^[\s]*[=+\-@\t\r]/`).
   - `features/hr/hrms/utils/csvExport.ts:1-28` (`escapeCsvCell`, `buildUtf8Csv`) — matches only `/^[=+\-@\t\r]/`.
   - `features/marketing/lib/formulas.ts:120-138` (`escapeMarketingCsvCell`, `buildMarketingCsv`) — matches only `/^[=+\-@\t\r]/`.
2. **Browser Blob File Downloaders (2 implementations):**
   - `lib/utils.ts:123-135` (`triggerBrowserFileDownload`) vs. `features/hr/hrms/components/shared/downloadFile.ts:3-17` (`triggerTextFileDownload`).
3. **INR Currency Formatters (`Intl.NumberFormat('en-IN')`) (4 implementations):**
   - `features/business-analytics/utils/format-analytics.ts:54-85` (`formatInrCurrencyPaise`)
   - `features/finance/services/payment-calculation.service.ts:81-98` (`formatCurrencyPaise`)
   - `features/finance/utils/format.ts:7-21` (`formatFinanceCurrencyZero`)
   - `features/marketing/lib/formulas.ts:12-23` (`formatMarketingCurrency`)
4. **File Size Formatters (2 implementations):**
   - `features/drive-management/utils/format-drive.ts:3-8` (`formatFileSize`) vs. `features/tasks/lib/attachments.ts:84-90` (`formatAttachmentSize`).
5. **Date & Timestamp Formatting (5 helpers + 18+ raw inline calls):**
   - `lib/utils.ts:9-42` (`formatShortDate`, `formatMonthDay`, `formatTimestamp`), `features/passwords/utils/format-date.ts:3-5` (`formatVaultTimestamp` 1-line wrapper), `features/business-analytics/components/AnalyticsOverviewClient.tsx:52`, `features/drive-management/lib/notifications.ts:4`, `features/hr/hrms/utils/dateTime.ts:41-66`, plus 18+ raw `.toLocaleString()` / `.toLocaleDateString()` calls mixing browser locale with `'en-IN'`.
6. **Pagination Math (`Math.ceil(total / pageSize)`) (~20 implementations):**
   - `features/hr/hrms/utils/pagination.ts:11-48` (`normalizePagination`, `buildPaginatedResponse`) vs. ~20 inline `Math.max(1, Math.ceil(...))` calculations across `TasksWorkspace`, `ProjectsClient`, `TeamClient`, `ReportsClient`, `ContractsClient`, `CollectionsDashboardClient`, `SalesAnalyticsClient`, etc.
7. **Initials Extraction (2 implementations):**
   - `lib/domain-helpers.ts:22-32` (`computeInitials`) vs. inline `.split(' ')` inside `components/common/UserAvatar.tsx:35-42`.
8. **Duplicate Zod Schemas & Validation Patterns:**
   - `notificationIdSchema` defined identically in `features/notifications/schemas/notification.schemas.ts:34` and `features/providers/schemas/workspace.schemas.ts:3-7`.
   - `page`/`pageSize` pagination schemas repeated inline **17+ times** across `business-analytics`, `drive-management`, `finance`, `hr`, `marketing`, `notifications`, `projects`, `tasks`, and `team`.
   - `workspaceId: z.string().trim().min(1).max(64).optional()` repeated **25+ times** in `features/business-analytics/schemas/analytics.schema.ts`.
   - `YYYY-MM-DD` regex validation repeated across 7 schema modules.
   - `HrPermissionKey` manually duplicated in `features/hr/types/index.ts:3-34` instead of deriving from `lib/permissions-catalog.ts`.
9. **Server Action Auth/Zod/Error Boilerplate (~130+ actions):**
   - `try { requireAuth/Permission -> schema.safeParse -> service -> revalidatePath } catch { return { ok: false, error: getActionErrorMessage(...) } }` repeated 20 times in `shared-drives.actions.ts`, 17 in `marketing.actions.ts`, 18 in `notification.actions.ts`, 14 in `documents.actions.ts` and `onboarding.actions.ts`, 12 in `totp.actions.ts`, 11 each in `vault.actions.ts` & `items.actions.ts`, 10 in `offboarding.actions.ts`.
   - Redundant `await requireAuth()` immediately before `await requireFinanceContext()` in `contracts.actions.ts`, `contract-template.actions.ts`, `contract-approval.actions.ts`, `collection-activity.actions.ts`, `milestone.actions.ts:175`, and `finance-export.actions.ts:29`.
10. **Duplicated SQL Projections inside `lib/workspace-loader.ts`:**
    - `loadWorkspaceCatalogAndMeta` (`:261-383`), `loadWorkspaceUserFeeds` (`:432-540`), and `loadWorkspaceCoreEntities` (`:603-768`) repeat SQL already embedded in `loadWorkspaceBundleSingleQuery` (`:839-1206`).
11. **Client-Side Catch Error Extraction (61 files):**
    - `err instanceof Error ? err.message : '...'` repeated inline in 61 client/service files.
12. **Date Range Preset Constants (11 copies):**
    - `PRESET_OPTIONS` (`LAST_7_DAYS`, `LAST_30_DAYS`, etc.) duplicated across all 10 Business Analytics clients + `CreateScheduleWizardModal.tsx:68`.

### 5.2 Duplicate UI Structures & Feature Components
13. **5 Duplicated Portal Shell Layouts (~1,526 lines):**
    - `AnalyticsPortalLayout.tsx` (310L), `DrivePortalLayout.tsx` (300L), `HrLayout.tsx` (292L), `MarketingPortalLayout.tsx` (294L), `FinanceLayout.tsx` (330L) duplicate sidebar navigation, gradient brand mark, top header, avatar badge, notification bell, and `fixed inset-0 z-50 lg:hidden` mobile drawer.
14. **10 Custom Modals/Drawers Bypassing `<Modal>`:**
    - 5 in Business Analytics (`GoalCreateDialog.tsx`, `GoalDetailDrawer.tsx`, `CreateScheduleWizardModal.tsx`, `ScheduleDetailDrawer.tsx`, `EmployeeDetailDrawer.tsx`) + 5 inline overlays in Finance (`ContractsClient.tsx` x3, `CollectionsDashboardClient.tsx`, `RemindersManagementClient.tsx`).
15. **79 Raw `<table>` Elements Across 54 Files Bypassing `<DataTable>`:**
    - Business Analytics (28), Drive Management (17), Finance (15), Marketing (9), Roles (3), Tasks (2), plus 5 other views.
16. **15 Custom Pagination Footers Bypassing `<PaginationBar>`:**
    - Business Analytics (9), Finance (5), Drive Management (`DriveFoldersDocumentsClient.tsx:1234-1258`).
17. **8 Hand-Rolled Search Inputs Bypassing `<SearchInput>`:**
    - `SalesAnalyticsClient`, `RevenueAnalyticsClient`, `CollectionsAnalyticsClient`, `EmployeeAnalyticsClient`, `DataSourceReadinessPanel`, `CreatePaymentScheduleModal`, `NotificationsClient`, `FaceEnrollmentPage`.
18. **24 Inline Progress Bars Bypassing `<ProgressBar>`:**
    - Business Analytics (12), Passwords TOTP timers (4), HRMS face scan (3), Marketing (2), Drive (1), plus misc.
19. **12 Hand-Rolled Avatar Circles Bypassing `<UserAvatar>`:**
    - `PortalRoleAccessAdminClient`, `FinanceAccessAdminClient`, `HrEmployeesClient`, `HrTeamsClient`, `HrOverviewClient`, `MilestonesClient`, `FinanceSettingsClient`, + 5 portal layouts.
20. **Duplicated KPI / Stat Cards (`ExecutiveKpiCard.tsx` 135L vs `Phase3KpiCard.tsx` 91L + `HrmsStatCard.tsx` + `MarketingKpiCard`):**
    - `ExecutiveKpiCard` and `Phase3KpiCard` share ~95% identical JSX and `formatDelta` logic.
21. **15+ Feature-Local `STATUS_BADGE` Style Maps:**
    - Identical pill classes (`rounded-full border px-2 py-0.5 text-[11px] font-medium`) redefined in Goals, Scheduled Reports, Drive, HR Onboarding/Training/Offboarding, Finance Contracts/Collections/Reminders, Marketing, and HRMS Attendance.
22. **50+ Inline `animate-pulse` Skeleton Blocks:**
    - Repeated across Drive (10 files), Business Analytics (5), Notifications (2), and `MyDayHistoryTab`.
23. **`PortalRoleAccessAdminClient.tsx` (749L) vs `FinanceAccessAdminClient.tsx` (555L):**
    - Near-identical layout, grant form, assignment table, audit log table, and `<ConfirmDialog>` revoke flow.
24. **`HrEmployeesClient.tsx` (1,127L) vs `UsersClient.tsx` (930L):**
    - Identical 6-filter directory bar, `<DataTable>` + `<PaginationBar>`, dependency summary fetch, and Deactivate/Soft-Delete flows, with `UsersClient` omitting `Restore` and `HrEmployeesClient` keeping modals inline.
25. **10 Business Analytics Domain Clients (~8,300+ lines):**
    - Share identical date-range state, transition wrappers, preset dropdowns, header bars, and pagination blocks.
26. **Duplicate `getDriveOverviewAction()` Mount Effects (7 Drive files):**
    - Fired independently on mount by 5 Drive client pages and 2 Drive hooks instead of sharing layout/server-provided status.
27. **Duplicated Test Fixtures (`makeAuthUser` x11, `makeUser` x9, `finAuthHas` x3, `makeClientMember` x2, `makePreference` x2).**

---

## 6. Reusable Components Opportunity Report

| Proposed Component / Helper | Existing Baseline (If Any) | Existing Usages / Potential Consumers |
|---|---|---|
| **`PortalShellLayout`** (`components/layout/PortalShellLayout.tsx`) | 5 duplicate portal layouts | `AnalyticsPortalLayout`, `DrivePortalLayout`, `HrLayout`, `MarketingPortalLayout`, `FinanceLayout` (cuts ~1,200+ LOC). |
| **`Button` & `IconButton`** (`components/common/Button.tsx`) | None (288 `#635BDB` + 467 `rounded-[10px]` buttons inline) | All 373 `.tsx` files across every portal, modal, toolbar, and table action column. |
| **`Input`, `Textarea`, `Select`, `Checkbox`, `FormField`** (`components/common/FormControls.tsx`) | `SearchInput.tsx`, `FilterDropdown.tsx` | All forms/modals in `Users`, `HR`, `Finance`, `Drive`, `Passwords`, `Marketing`, `Tasks`, `Projects`, `Business Analytics`. |
| **Adopt `Modal`** (`components/common/Modal.tsx`) | Exists (147L) | Replace 10 custom `fixed inset-0` modals/drawers in `business-analytics` (5) & `finance` (5) + 5 portal mobile drawers. |
| **Adopt `DataTable`** (`components/common/DataTable.tsx`) | Exists (151L, 17 callers) | Replace 79 raw `<table>` elements across 54 feature files (`business-analytics`, `drive-management`, `finance`, `marketing`, `roles`, `tasks`). |
| **Adopt `PaginationBar`** (`components/common/PaginationBar.tsx`) | Exists (90L) | Replace 15 custom pagination bars (`business-analytics` x9, `finance` x5, `drive-management` x1). |
| **Adopt `SearchInput`** (`components/common/SearchInput.tsx`) | Exists (46L, ~32 callers) | Replace 8 custom search `<input>`s (`business-analytics` x5, `CreatePaymentScheduleModal`, `NotificationsClient`, `FaceEnrollmentPage`). |
| **`FilterBar` & `DateRangeToolbar`** (`components/common/FilterBar.tsx`) | None | `UsersClient`, `HrEmployeesClient`, `TasksWorkspace`, `AuditLogsClient`, + all 10 `business-analytics` clients & `CreateScheduleWizardModal`. |
| **`StatCard` / `KpiCard`** (`components/common/StatCard.tsx`) | `ExecutiveKpiCard`, `Phase3KpiCard`, `HrmsStatCard`, `MarketingKpiCard` | Merge all 4 KPI card implementations + 20+ inline stat cards in `projects`, `drive-management`, `roles`, `finance`. |
| **`Badge` / `StatusPill`** (`components/common/StatusPill.tsx`) | `StatusBadge.tsx` (Task/Project only) | Consolidate 15+ feature-local `STATUS_BADGE` color maps across HR, Finance, Drive, Marketing, Goals, Reports. |
| **`LoadingSkeleton`** (`components/common/LoadingSkeleton.tsx`) | `RouteLoadingSkeleton.tsx` (16L) | Replace 50+ inline `animate-pulse` blocks across Drive, Business Analytics, Notifications, and Tasks. |
| **Adopt `ProgressBar`** (`components/common/ProgressBar.tsx`) | Exists (53L) | Replace 24 inline `style={{ width: ... }}` progress bars across Analytics (12), Passwords (4), HRMS (3), Marketing (2), Drive (1). |
| **Adopt `UserAvatar`** (`components/common/UserAvatar.tsx`) | Exists (72L) | Replace 12 inline avatar circles (`PortalRoleAccessAdminClient`, `FinanceAccessAdminClient`, `HrEmployeesClient`, `HrTeamsClient`, `HrOverviewClient`, `MilestonesClient`, `FinanceSettingsClient`, 5 layouts). |
| **`PortalAccessAdminMatrix`** | None | Unify `PortalRoleAccessAdminClient.tsx` (749L) & `FinanceAccessAdminClient.tsx` (555L). |
| **`EmployeeDirectoryWorkspace`** | None | Share filter toolbar, `<DataTable>`, dependency modal, and lifecycle actions between `UsersClient.tsx` & `HrEmployeesClient.tsx`. |
| **Shared Logic: `lib/csv.ts` + `lib/format.ts`** | Scattered in `lib/utils.ts`, `hrms`, `finance`, `marketing`, `drive`, `tasks` | Consolidate 3 CSV builders, 2 downloaders, 4 INR currency formatters, 2 file-size formatters, and date/timestamp helpers. |
| **Shared Logic: `lib/action-handler.ts`** | None | Wrap `requireAuth/Permission` + Zod validation + `try/catch` + `getActionErrorMessage` across 93 Server Action files. |
| **Shared Logic: `lib/schemas/common.ts`** | `paginationQuerySchema` in HR only | Consolidate 17+ inline `page`/`pageSize` schemas, 25+ `workspaceId` schemas, `YYYY-MM-DD` regexes, and duplicate `notificationIdSchema`. |
| **Shared Logic: `hooks/useDebouncedValue.ts` & `hooks/usePaginatedQuery.ts`** | None | Replace immediate per-keystroke Server Action `useEffect`s (`MilestonesClient`, `HrEmployeesClient`, etc.) and duplicated filter/page boilerplate. |

---

## 7. Next.js Architecture Findings

### 7.1 Server Components vs. Client Components
- **241 of 953** `.ts`/`.tsx` files under `app/`, `components/`, and `features/` declare `"use client"` (`25.3%`).
- **14 `"use client"` files have zero hooks, zero event handlers, and zero browser APIs** and can become Server Components immediately:
  - `components/common/{AccessDenied,LazyFallback,ProgressBar}.tsx`
  - `features/hr/components/HrOverviewClient.tsx` (285L — directly rendered by Server Component `app/hr/page.tsx`)
  - `features/business-analytics/components/executive/{ExecutiveKpiCard,OperationalAlertsPanel}.tsx`
  - `features/business-analytics/components/revenue/{Phase3KpiCard,PaymentAndRefundAnalysisPanel}.tsx`
  - `features/drive-management/components/PermissionBadges.tsx`
  - `features/marketing/components/{IntegrationsHubClient,MarketingSettingsClient,MarketingBadges}.tsx`
  - `features/passwords/components/VaultIcon.tsx`
  - `features/projects/components/ProjectOverviewCards.tsx`
- **Hydration Scope Blast in `app/dashboard/layout.tsx` & `app/hr/layout.tsx`:**
  - `app/dashboard/layout.tsx:20-35` runs `loadWorkspaceBundleForUser(user)` (all projects, slim tasks, directory users, roles, departments, teams, 40 notifications, 150 notes, activity logs) and serializes it into `<WorkspaceProvider initialBundle={initialBundle} skipAutoFetch>`.
  - `app/hr/layout.tsx:63-68` similarly runs `loadHrWorkspaceReferenceBundle(user)` and wraps the entire HR portal in `<WorkspaceProvider>`, even though HR has its own `HrLayout` shell.
  - **Bug from `skipAutoFetch`:** `WorkspaceProvider.tsx:497` sets `enabled: isAuthenticated && !skipAutoFetch` on `useNotificationRealtimeSync`, silently disabling live notification delta updates whenever `skipAutoFetch` is passed (on `/dashboard/*` and `/hr/*`).
- **Empty Server Pages + Client `useEffect` Waterfalls:**
  - All **28** `/dashboard/*` routes and **10** `/admin/drive-management/*` routes fetch zero route-specific data in `page.tsx`; they render a client monolith that mounts empty and fetches via `useEffect`.

### 7.2 Rendering Strategy, `cacheComponents`, Suspense & Error Boundaries
- **`cacheComponents: true` (`next.config.ts:11`) with Zero `"use cache"` Usage:** Despite opting into Next.js 16 `cacheComponents`, there are **0** `"use cache"`, `cacheTag`, or `cacheLife` directives in the codebase. Reference tables (`Department`, `Team`, `Role`, `Permission`, `HrPolicy`) are re-queried on every dynamic request (bounded only by per-request `React.cache()`).
- **Missing Boundaries:**
  - `0` `not-found.tsx` files anywhere in `app/`.
  - `0` root `app/error.tsx` or `app/global-error.tsx` (only 6 portal-level `error.tsx` files).
  - `42` of `111` `page.tsx` files lack a route-level `<Suspense>` boundary (`28` `/dashboard/*` pages, `9` `/admin/drive-management/*` pages, `3` `/admin/*-access` pages, `/analytics/access-denied`, `/finance/page.tsx`).
- **Static vs. Dynamic:** Authenticated portals rightly render dynamically via cookies/session, while `/login` (`app/login/page.tsx`) wraps `<LoginSessionGate>` in `<Suspense>` cleanly.

### 7.3 Lazy Loading & Code Splitting
- **Existing Good Usage:** `71` `next/dynamic` calls across `18` files (`DashboardLayout`, `TasksWorkspace`, `TaskDetailsDrawer`, `CreateTaskDialog`, `ProjectsClient`, `ProjectDetailClient`, `RolesClient`, `UsersClient`, `PasswordVaultWorkspace`, `RevenueAnalyticsClient`, `InstallmentsClient`, `PaymentSchedulesClient`, `Drive*Client`, `HrDocumentsClient`, `HrOffboardingDetailClient`).
- **High-Value Lazy-Loading Gaps (With Trade-offs):**
  1. **`PasswordVaultWorkspace.tsx:70-71` & `:1544-1690`:** `VaultSetupCard` & `VaultUnlockCard` (1,281L) are statically imported (`hash-wasm` bundled upfront), and 6 `next/dynamic` overlays are rendered unconditionally with `open={false}` / `item={null}` instead of conditional `{isOpen && <DynamicModal />}` gating. *Benefit:* Shrinks initial vault JS and skips chunk pre-execution; *Trade-off:* ~50–100ms chunk fetch on first modal open (mitigated by lightweight `OverlayLoadingFallback`).
  2. **`ContractsClient.tsx` (3 inline modals) & `MilestonesClient.tsx` (2 inline modals/drawers):** Heavy forms/drawers are always parsed with the list view. *Recommendation:* Lazy-load modals conditionally; keep table/filter toolbar eager.
  3. **`DriveFoldersDocumentsClient.tsx` (6+ inline modals):** Keep folder tree & document table eager; lazy-load copy/move/bulk-metadata/delete modals conditionally.
  4. **Business Analytics Overlays (`GoalCreateDialog`, `GoalDetailDrawer`, `CreateScheduleWizardModal` 1,031L, `ScheduleDetailDrawer`):** Keep main charts/KPI cards eager for fast first paint; lazy-load creation wizards and detail drawers on click.
  5. **What NOT to Lazy-Load:** Do not lazy-load primary page tables (`DataTable`), filter toolbars, `Sidebar`, `Header`, or above-the-fold KPI cards — that would introduce layout shift and extra network waterfalls.

### 7.4 Navigation & Barrel Imports
- **`next/link` & `router.refresh()`:** Internal navigation consistently uses `next/link` (the 18 JSX `<a>` tags are genuine downloads/external links/`mailto:`); `0` `router.refresh()` calls exist.
- **Barrel Bloat:** `app/dashboard/*/page.tsx`, `app/admin/drive-management/*/page.tsx`, `app/share/[token]/page.tsx`, `app/finance/*`, and `app/hr/*` import from root feature barrels (`@/features/hr`, `@/features/drive-management`, `@/features/finance`, `@/features/passwords`). Combined with `WorkspaceProvider` and portal layouts, this explains why every `/analytics/*` route shares an identical `1,033.1 KB` JS payload and every `/finance/*` route shares `1,001.4 KB`.

---

## 8. React Performance Findings

1. **Monolithic Context Re-Render Storm (`WorkspaceProvider.tsx:2159-2236`):**
   - `WorkspaceContext` (`line 391`) is consumed by **53 files**. Because `tasks`, `notifications`, `unreadNotificationCount`, `sidebarCollapsed`, `selectedTaskId`, `createTaskModalOpen`, `editingTask`, `createProjectModalOpen`, `notes`, and `settings` share one `useMemo` dependency array, toggling the sidebar or opening a task drawer forces all 53 consumer trees to re-render.
   - `activeWorkspace` (`:919-927`) depends on `teamMembers.length`, invalidating workspace metadata whenever a user is added/removed.
   - `8` manual ref-sync `useEffect`s (`:630-660`) and `trackedNotificationIds` (`:488-491`, joined via `.join(',')` in `useNotificationRealtimeSync.ts:76` on every render) add unnecessary churn.
2. **Broken `React.memo` on `TaskListRow` (`TasksWorkspace.tsx:851`):**
   - `TaskListRow` (`TaskListRow.tsx:62`) is wrapped in `React.memo`, **but** `TasksWorkspace.tsx:851` passes `taskNotes={notesByTaskId.get(task.id) ?? []}`. Every task without notes receives a brand-new `[]` reference on every render, defeating `React.memo`! Fix: hoist `const EMPTY_NOTES: WorkspaceNote[] = []`.
   - `TasksWorkspace.tsx:652-736` also allocates fresh `FilterDropdown` `options` arrays on every render.
3. **Unmemoized `DataTable` Columns & Row Closures:**
   - `UsersClient.tsx:329+` and `HrEmployeesClient.tsx:342+` recreate the full `columns` definition array (with inline cell renderers and `resolveMember(row)` lookups) on every render without `useMemo`.
   - `DataTable.tsx:114` creates `() => onRowClick(row)` per row; `DriveFoldersDocumentsClient.tsx:974-1200` and `PasswordVaultWorkspace.tsx:1403-1515` create 4–10 inline closures per row/card.
4. **Un-Debounced Search Server Action Storms:**
   - `MilestonesClient.tsx:360-366` and `HrEmployeesClient.tsx:146-186` fire Server Actions on every keystroke without `useDeferredValue` or debounce. (`TasksWorkspace` properly uses `useDeferredValue`.)
5. **Mount-Time `useEffect` Waterfalls (224 `useEffect`s total):**
   - `DriveFoldersDocumentsClient.tsx:183-259`: 3 sequential chained effects (`loadBootstrap` -> `loadFolderTree` -> `loadDocuments`).
   - 7 Drive modules independently fire `getDriveOverviewAction()` on mount.
   - `UsersClient`, `AuditLogsClient`, `PasswordVaultWorkspace`, `HrEmployeesClient`, `HrDocumentsClient`, `HrOffboardingClient`, `HrOnboarding*`, and 10+ HRMS pages mount empty and fetch on client mount.
6. **Unvirtualized Lists:**
   - Zero virtualization packages installed. `PasswordVaultWorkspace.tsx:1403-1515` (infinite cursor append of 100+ decrypted items), `DriveFoldersDocumentsClient.tsx:763-767` (recursive tree), and `TaskKanbanBoard` render full DOM trees without windowing. Virtualization is **only** warranted for `PasswordVaultWorkspace` item lists (`>100` items) and deep Drive trees — standard 10–25 row paginated tables should keep `<PaginationBar>` instead of adding virtualization complexity.
7. **Duplicate Hook Invocation in Same Tree:**
   - `AnalyticsPortalLayout.tsx:77` and `:207` calls `useAnalyticsContext(context, pathname)` twice in separate child/parent scopes.

---

## 9. Database & API Findings

### 9.1 Prisma Schema & Data Modeling (`prisma/schema.prisma`, 3,357 lines)
1. **No Direct `workspaceId` on `Project` (`:298-324`) & `Task` (`:340-377`):** Every workspace isolation filter joins through `Department.workspaceId` (`project: { department: { workspaceId } }`).
2. **String Dates/Timestamps (`Task`, `TaskAttachment`, `TaskComment`, `TaskHistory`, `WorkspaceNote`, `Notification`, `User.joinedDate`):** Prevent native PostgreSQL date range indexes/comparisons and force JS string parsing (`operations-analytics.service.ts:18-51`).
3. **Binary Storage in PostgreSQL (`TaskAttachment.fileData Bytes?`, `:388`):** Stores up to 10 MB blobs inside relational rows, bloating database storage and backup I/O.
4. **Missing Indexes / Unrelated FKs:**
   - `PaymentInstallment.collectionAssigneeId` (`:1399`) has a `User` relation without `@@index([collectionAssigneeId])`.
   - `DriveSecurityFinding.affectedUserId` / `assignedToId` (`:1195-1197`) and `AnalyticsGoal.clientId` / `projectId` (`:2657-2658`) are unindexed scalar strings with no FK relation.
5. **Soft-Delete Inconsistency (`User.deletedAt`):** `employee-lifecycle.service.ts:490-605` soft-deletes a user (`deletedAt`, `status: 'INACTIVE'`, `tokenVersion + 1`), unlike `completeOffboardingCase` (`offboarding.service.ts:1457-1578`), without revoking `FinanceModuleAccess`, `DriveFolderPermission`, `VaultMember`, `VaultDevice`, or `EmployeeBiometric`.
6. **Legacy Plaintext Biometrics Column:** `EmployeeBiometric.descriptorsJson` (`:3156`) remains alongside `descriptorsEncrypted` for legacy read fallback (`biometric.service.ts:750,762`).

### 9.2 Query Performance: N+1 Loops, Unbounded Scans & Sequential Awaits
- **13 Verified N+1 Loop Hotspots:**
  - Drive: `access.actions.ts:392-461, 556-582` (`users * folders` upsert + sequential Google sync), `bulk-permissions.actions.ts:203-250+`, `clients.actions.ts:244-288, 417-425`, `folders.actions.ts:262-267, 408-413`, `documents.actions.ts:1235-1289+`, `google-drive/sync.ts:604-638, 669-746`.
  - Marketing: `integrations.service.ts:503-547, 584-630+` (lookup/create campaign + upsert metric per row).
  - HRMS: `crm-sync.service.ts:311-316` (batch sync runs sequential `ensureSystemCatalog` + `generateNextEmployeeCode` + `create` + `recordAuditLog` per employee), `leave.service.ts:492-520, 772-801` (per-year & per-day upserts).
  - Finance: `reminder-scheduler.service.ts:603-674, 713-742` (nested installment/rule/channel DB ref lookup + create + transaction).
  - Business Analytics: `scheduled-reports.service.ts:1591-1662` (sequential cron execution).
  - Passwords: `migration.actions.ts:183-209` (sequential `vaultItem.upsert` loop).
  - Tasks: `task.repository.ts:218-224` (sequential code collision probe).
- **13 Verified Unbounded `findMany` Full-Table / Full-Workspace Loads:**
  - Business Analytics: `revenue-collections-dataset.service.ts:59-157` (5 finance tables, no date filter/limit), `executive-dashboard.service.ts:49-294`, `operations-analytics.service.ts:66-145`, `employee-analytics.service.ts:49-114`, `service-delivery.service.ts:55-145`.
  - HR/HRMS: `onboarding.service.ts:937-1009` (fetches all onboardings + items + acks, filters & `.slice()`s in JS), `offboarding.service.ts:382-390` (fetches all cases + approvals for summary stats), `attendance.service.ts:301-304` (fetches all today's records instead of `groupBy`), `crm-sync.service.ts:90-97` (scans all `AV-EMP-*` rows for max code).
  - Finance: `finance-dashboard.service.ts:157-225`, `collection.service.ts:230-330`, `reconciliation.service.ts:302-400`, `reminder-scheduler.service.ts:533-570`.
  - Drive: `reports.service.ts:60-93`, `security-center.service.ts:266-292`, `matrix.service.ts:398-420`, `team-access.service.ts:405-425`.
  - Legacy Analytics/Reports: `analytics.repository.ts:10-50`, `reports.repository.ts:10-37`.
- **Sequential `await` Opportunities (`Promise.all`):**
  - `app/api/integrations/hrms/{attendance,leaves,holidays-events}/route.ts`, `scheduled-reports.service.ts:626-662, 748-797`, `scheduled-reports.actions.ts:129-133`, `offboarding.service.ts:444-543, 1580-1584`, `migration.actions.ts:217-222`, `totp-service.ts:188-204`.
- **Bugs in `lib/workspace-loader.ts`:**
  - `WorkspaceNote` raw SQL (`lines 494-499, 1152-1157`) lacks `workspaceId` filtering (for `user.isAdmin`, line `1275` passes notes from any workspace).
  - `loadWorkspaceBundleSingleQuery` runs 3 correlated `COUNT(*)` subqueries per task row (`lines 674-678, 1021-1025`).
  - `loadHrWorkspaceReferenceBundle` runs 3 queries while logging `queryCount: 2` (`lines 1496, 1552`).

### 9.3 Caching Architecture (No-Redis Policy)
- Per `lib/__tests__/performance-optimization.test.ts`, the architecture **explicitly forbids Redis/Upstash/Prisma Accelerate** and relies on PostgreSQL + `React.cache()` + process-local `globalThis` caches (`lib/rbac.ts`, `lib/bootstrap.ts`).
- **Safe Improvement Within Policy:** Replace `globalThis.__arthovistaAuthCache` (which can drift up to 5s across serverless instances on role/tokenVersion changes) or pair with Next.js 16 `"use cache"` + `cacheTag` for low-churn workspace catalog tables (`Department`, `Team`, `Role`, `WorkspaceSettings`), and move SQL aggregations (`groupBy`, `count`, `SUM`) into PostgreSQL instead of loading thousands of rows into Node memory.

### 9.4 API Route Handler Issues (22 Routes)
- `app/api/auth/login/route.ts`: returns `401` for validation & rate-limit failures instead of `400` / `429`.
- `app/api/tasks/[id]/attachments/route.ts:23-42`: reads `await entry.arrayBuffer()` and base64-encodes **before** validating `entry.size > 10 MB`.
- `app/api/marketing/google-ads/callback/route.ts` & `meta-ads/callback/route.ts`: catch `AuthError` into UI redirects instead of 401/403; OAuth state `nonce` is not single-use; Meta Ads passes `access_token` in URL query string (`:75, 78`).
- `app/api/webhooks/whatsapp/route.ts:18`: uses `===` instead of `timingSafeEqual` on `GET` challenge verification.
- `app/api/integrations/hrms/*`: `integrationJsonError` (`crm-auth.ts:170-172`) exposes raw `err.message` on `500` errors; `employees/sync` hardcodes `'default'` workspace.
- `app/api/cron/*`: both cron routes (`analytics-reports`, `finance-reminders`) are currently paused/commented out for Vercel Hobby limits.

---

## 10. Bundle & Dependency Findings

### 10.1 Dependency Audit (`package.json`)
- **Runtime deps (12):** `@prisma/client`, `@types/qrcode`, `hash-wasm`, `lucide-react`, `next`, `otpauth`, `prisma`, `qrcode`, `react`, `react-dom`, `razorpay`, `zod`. Lean dependency tree — zero duplicate HTTP/UI/date/state libraries (no moment, lodash, axios, MUI, etc.).
- **Note:** `@types/qrcode` is placed in `dependencies` (`package.json:20`) instead of `devDependencies`.

### 10.2 Client Bundle & Static Asset Findings
1. **`hash-wasm` (`^4.13.0`) Leaking Into Public `/share/[token]` & Eager `/passwords`:**
   - `features/passwords/lib/crypto.ts:1` imports `argon2id` from `hash-wasm` at module top level.
   - `app/share/[token]/page.tsx:2` -> `ExternalShareViewer.tsx:6` imports `decryptExternalShareSnapshot` (which only needs WebCrypto) from `crypto.ts`, dragging `hash-wasm` into the public share route (`892.8 KB` first-load JS).
   - `PasswordVaultWorkspace.tsx:70-71` statically imports `VaultSetupCard` & `VaultUnlockCard` (which import `crypto.ts` & `backup-crypto.ts`), eagerly bundling `hash-wasm` (`1,095.5 KB` first-load JS).
2. **`public/models/` Dead Weight (~6.27 MB Unused):**
   - `public/models/` totals **13 MB** across 14 files.
   - `features/hr/hrms/hooks/useFaceApiModels.ts:109-113` only loads 3 models (~6.7 MB): `tiny_face_detector`, `face_landmark_68`, `face_recognition`.
   - **~6.27 MB** (`ssd_mobilenetv1_model` 5.4M, `age_gender_model` 420K, `face_expression_model` 322K, `face_landmark_68_tiny_model` 75K + manifests) are completely unused.
   - `useFaceApiModels.ts:52-54, 90-95` looks for `/face-api/face-api.js` (missing from `public/`), fails, and falls back to `cdn.jsdelivr.net` at runtime.
3. **Barrel Imports Inflating Route Chunks:**
   - `next.config.ts` lacks `experimental.optimizePackageImports` configuration, and `app/` pages import via root barrels (`@/features/hr`, `@/features/finance`, `@/features/drive-management`, `@/features/passwords`), flattening route bundle sizes across entire portals (`1,001–1,099 KB` uncompressed JS across Finance/Drive/Analytics/HR).
4. **Images & Fonts:**
   - `next/font/google` (`Geist`, `Geist_Mono`) is properly configured in `app/layout.tsx`.
   - `next/image` is used in 5 components; the 3 `<img>` tags (`TaskAttachmentPreviewModal`, `DocumentPreviewModal`, `HrDocumentDetailsDrawer`) render private authenticated API/blob URLs.

---

## 11. CSS & UI Findings

- **Single CSS File (`app/globals.css`, 154 lines):** Uses Tailwind v4 (`@import "tailwindcss";`), clean `:root` tokens (`--accent: #635BDB`, `--accent-hover: #5249C9`), `.modal-dialog`/`.drawer-dialog` rules, and `.table-scroll-region`.
- **Token Drift:** Components bypass `--accent` / `--accent-hover` CSS variables and hardcode `bg-[#635BDB]` (**288 occurrences**) and `#5249C9` / `border-[#635BDB]` (**188 occurrences**).
- **Utility Bloat from Missing Primitives:**
  - `rounded-[10px] border border-slate-200` appears **467 times**
  - `rounded-xl border border-slate-200 bg-white` appears **397 times**
  - `focus:border-[#635BDB] focus:outline-none` appears **136 times**
- **Inline Styles:** Limited and mostly justified (dynamic chart widths/heights, progress bars that should use `<ProgressBar>`, avatar colors that should use `<UserAvatar>`, tree depth indentation).
- **DOM Nesting & Animation:** Excessive DOM weight stems from unvirtualized `PasswordVaultWorkspace` cards, recursive Drive folder trees, and 54 raw `<table>` implementations rather than heavy CSS animations.

---

## 12. Security & Maintainability Findings

1. **CRITICAL — `/marketing` Unprotected in `proxy.ts` + Unhandled `requireAuth()` Throw (`proxy.ts:10-46`, `features/marketing/lib/authorization.ts:92`):**
   - `proxy.ts` ignores `/marketing/*`. Unauthenticated requests hit `app/marketing/layout.tsx:15`, where `resolveOptionalMarketingContextForCurrentUser()` calls throwing `requireAuth()` without `try/catch`, crashing to `error.tsx` instead of redirecting to `/login`.
2. **HIGH — `app/admin/layout.tsx` & `AdminDashboardShellLayout.tsx` Server RBAC Gap:**
   - `app/admin/layout.tsx` performs no auth check; `AdminDashboardShellLayout.tsx` enforces `mustChangePassword` but delegates route RBAC to client-side `DashboardLayout` instead of server-side `requireAdmin()`.
3. **HIGH — `requireAuth()` Bypasses `mustChangePassword` Check (`lib/rbac.ts:788-794`):**
   - Unlike `requirePermission()` and `requireAdmin()`, `requireAuth()` does not reject users with `mustChangePassword: true`. Actions calling `requireAuth()` directly (e.g., tasks, drive documents, vault) rely solely on layout redirects.
4. **HIGH — Hardcoded `WORKSPACE_ID = 'default'` Across Multi-Tenant Codepaths:**
   - All 9 `features/drive-management/actions/*.actions.ts` files, `features/passwords/actions/vault.actions.ts:47`, `app/api/marketing/attribution/ingest/route.ts:53`, `app/api/integrations/hrms/employees/sync/route.ts`, and `razorpay-webhook.service.ts:241` hardcode `'default'`.
5. **HIGH — Task Attachment Authorization Gap (`features/tasks/services/task-attachments.service.ts:37-51`):**
   - Allows non-`VIEWER`, non-`EMPLOYEE` users with only read access (`tasks.view`) to upload/delete attachments without checking `tasks.edit` / `tasks.manage`.
6. **MEDIUM — Multi-Instance Cache & Spoofable Login Throttle:**
   - `globalThis.__arthovistaAuthCache` (5s TTL in `lib/rbac.ts`) and `memoryStore` login rate limiter (`features/auth/lib/rate-limit.ts`) are process-local. Furthermore, `getLoginRequestFingerprint()` (`rate-limit.ts:27-38`) mixes `x-forwarded-for` with `user-agent`, allowing trivial `User-Agent` rotation bypass.
7. **MEDIUM — Recovery Attempt Counter Not Reset on Success (`features/passwords/actions/recovery.actions.ts:327-342`):**
   - `failedAttempts` and `lockedUntil` are incremented on failure but not cleared on a successful recovery bundle match.
8. **MEDIUM — Missing `workspaceId` Filter on `WorkspaceNote` (`lib/workspace-loader.ts:494-499, 1152-1157`):**
   - Admin users in `loadWorkspaceBundleForUser` can receive `WorkspaceNote` rows without a workspace filter.
9. **MEDIUM — `.env.example` Mismatch & Missing Keys:**
   - Documents `SESSION_SECRET` while code reads `AUTH_SECRET`; duplicates `GOOGLE_DRIVE_*` keys; omits `HRMS_BIOMETRIC_ENCRYPTION_KEY`, `MARKETING_ENCRYPTION_KEY`, and `MARKETING_ATTRIBUTION_WEBHOOK_SECRET`.
10. **LOW — Dead Code & Maintainability Debt:**
    - `6` dead non-barrel files (`AnalyticsPlaceholderGuard.tsx`, `hr-dashboard.actions.ts`, `FaceCaptureModal.tsx`, legacy `auth/actions/*`, `projects/actions/projects.actions.ts`, `tasks/actions/{notes,planner,tasks}.actions.ts`), `19` unused barrel `index.ts` files, dead exports in `lib/vault.ts` and `lib/workspace-loader.ts`, `2` file-level circular dependencies, and overlapping `docs/` + `docst/` directories.
    - Positive maintainability note: **0** `: any` / `as any` usages in production source, **0** TypeScript errors, **0** ESLint warnings.

---

## 13. Testing & Reliability Findings

- **Measured Test Execution:** All **54 test files** (`332` tests across `12` suites) ran via `npx tsx --test` and **passed 332/332 in 5.34s** (`npm run test:passwords`: 30 pass in 1.12s; `npm run test:drive`: 41 pass in 0.40s).
- **Wiring Gap in `package.json`:** Only **13 of 54** test files are wired into `package.json` (`test:passwords` skips `phase7-totp-mfa.test.ts` [1,509L]; **41** test files across `auth`, `business-analytics`, `finance`, `hr`, `hrms`, `marketing`, `notifications`, `projects`, `providers`, `roles`, `tasks`, `team`, `analytics`, `lib` have no npm test script).
- **Over-Reliance on Static Source-Grep Tests:** **46 of 54** test files assert via `fs.readFileSync` substrings rather than executing actual runtime code. During Phase 2 refactoring (splitting files, extracting components, renaming helpers), these static `fs` tests will break even when runtime behavior is 100% preserved unless updated alongside real runtime tests!
- **Untested Runtime Surfaces:**
  - **0 of 93** Server Action files executed in tests.
  - **0 of 22** API routes executed in tests (**13** not even checked statically, including all 8 HRMS routes, 3 Marketing routes, and 2 Task attachment routes).
  - **7 feature modules** (`audit`, `calendar`, `dashboard`, `profile`, `reports`, `settings`, `users`) have zero dedicated test files.
  - Core services (`login.service.ts`, `auth-session.service.ts`, all 9 `tasks` services, 5 of 6 `projects` services, `employee-lifecycle.service.ts`, `audit.service.ts`, `role.service.ts`, `workspace.service.ts`) have zero runtime unit test coverage.
- **Test Duplication:** `makeAuthUser` duplicated in 11 test files; `makeUser` in 9 test files; `finAuthHas` in 3 test files.
- **Required Guardrail Tests Before Phase 2 Refactoring:**
  1. Runtime integration tests for `/marketing` auth redirect, `WorkspaceProvider` / `workspace-loader` bundle scoping, and `ToastProvider`.
  2. Runtime Server Action contract tests for `Users`, `HR Employees` (soft-delete/restore/activate), `Finance` (contracts/milestones/installments), `Drive`, and `Tasks`.
  3. Replace brittle `fs.readFileSync` file-path/substring assertions with behavior/export-contract assertions before splitting oversized files.

---

## 14. Performance Baseline

### 14.1 Measured Build & Check Timings
| Check / Measurement | Result | Notes |
|---|---|---|
| `npx tsc --noEmit` | **Pass (0 errors)** | Clean compilation. |
| `npm run lint` (`eslint`) | **Pass (0 errors/warnings)** | **16s** duration. |
| Full test suite (`54` files, `tsx --test`) | **332 / 332 Pass** | **5.34s** duration (`5344.56 ms`). |
| `npm run build` (fresh run in sandbox) | **Blocked in sandbox** | Next 16.4.6 attempted to download `@next/swc-darwin-arm64` to `~/Library/Caches/next-swc` (exited 139, `0.58s`, network blocked). |

### 14.2 Measured Existing Production Build Artifacts (`.next` from Dec 12 build)
- **`.next` total size:** `1.7 GB` | **`.next/static`:** `4.4 MB` | **`.next/static/chunks`:** `4.2 MB` | **`public/models`:** `13 MB`
- **Largest Client JS/CSS Chunks (`.next/static/chunks/`):**
  1. `2b9qrqmiia-b5.js`: **281 KB**
  2. `3ppxj34jdh6wy.js`: **276 KB**
  3. `3-61gibns-5y-.js`: **238 KB**
  4. `2tqmk9olg34tv.js`: **224 KB**
  5. `1r5729lhrkz6_.js`: **223 KB**
  6. `1s1uf2144bvu4.js`: **147 KB**
  7. `1fuhf51epik8n.js`: **132 KB**
  8. `3xy4tmv7315pi.js`: **129 KB**
  9. `0cz1d0mv5g_q7.js`: **110 KB**
  10. `2h-9_gs9cq38t.js`: **108 KB**
  11. CSS chunk (`2q6rd3ohwngz0.css`): **95 KB**
- **Measured First-Load Uncompressed JS by Route (`.next/diagnostics/route-bundle-stats.json`, 112 routes):**

| Route / Portal Group | First-Load Uncompressed JS | Chunks | Observation |
|---|---:|---:|---|
| `/dashboard/my-drive`, `/dashboard/my-drive/requests` | **1,098.8 KB** | 17 | Heaviest routes (WorkspaceProvider + Drive barrel) |
| `/dashboard/passwords` | **1,095.5 KB** | 21 | WorkspaceProvider + eager `VaultUnlockCard` + `hash-wasm` |
| `/hr/{announcements,attendance,attendance/enroll/[id],face-registration,leaves,reports}` | **1,094.3 KB** | 17 | WorkspaceProvider + HRMS barrel |
| `/admin/finance-access` | **1,070.6 KB** | 15 | WorkspaceProvider + Finance access |
| All 15 `/analytics/**` routes | **1,033.1 KB** | 14 | Identical chunk set pulled across every analytics route |
| `/dashboard/my-{documents,onboarding,training}` | **1,014.7 KB** | 16 | WorkspaceProvider + HR barrel |
| All 10 `/admin/drive-management/**` routes | **1,003.4 KB** | 14 | Identical chunk set across all drive admin routes |
| All 16 `/finance/**` routes | **1,001.4 KB** | 15 | Identical chunk set across all finance routes |
| `/hr` & 13 `/hr/*` directory/onboarding/training routes | **943.2 KB** | 15 | WorkspaceProvider + HR shell |
| `/share/[token]` (public share!) | **892.8 KB** | 16 | Pulls `crypto.ts` (`hash-wasm`) via passwords barrel |
| `/dashboard/{my-day,my-tasks,tasks}` | **884.6 KB** | 17 | WorkspaceProvider + Tasks |
| `/dashboard/users` | **844.4 KB** | 16 | WorkspaceProvider + Users |
| All 11 `/marketing/**` routes | **768.2 KB** | 13 | Identical chunk set across all marketing routes |
| `/login` | **672.5 KB** | 11 | High for a login form |
| `/` & `/_not-found` | **456.8 KB** | 7 | Base runtime + root providers |

*Note:* The measurements above are directly observed from `.next/diagnostics/route-bundle-stats.json` and `.next/static/chunks/`. Gzipped wire sizes and live DB query latencies (p50/p95) could not be measured offline because database/network access is restricted in the sandbox, so DB bottlenecks are classified as verified structural risks.

---

## 15. Priority-Based Refactoring Roadmap

### P0 — Critical (Security, Auth Bugs, Core Bottlenecks & Top Monoliths)

| ID | Task & File Paths | Current Problem | Proposed Solution | Expected Benefit | Dependencies | Risk | Testing Required |
|---|---|---|---|---|---|---|---|
| **P0-1** | **Fix `/marketing` Auth Gate & Redirect**<br>`proxy.ts:10-46`, `features/marketing/lib/authorization.ts:86-95`, `app/marketing/layout.tsx` | `/marketing` missing from `proxy.ts`; `resolveOptionalMarketingContextForCurrentUser` calls throwing `requireAuth()` without `try/catch`, crashing unauthenticated visitors to `error.tsx`. | Add `/marketing` and `/marketing/:path*` to `proxy.ts`; wrap `requireAuth()` in `try/catch` (or use `getAuthenticatedUser()`) to return `{ user: null }` cleanly. | Eliminates unauthenticated 500/error crashes; enforces edge auth + `x-trace-id`. | None | Low | Runtime test for unauthenticated `/marketing` redirect + proxy matcher test. |
| **P0-2** | **Server-Side Admin RBAC & `mustChangePassword` Guard**<br>`app/admin/layout.tsx`, `app/admin/_components/AdminDashboardShellLayout.tsx`, `lib/rbac.ts:788-794` | `app/admin/layout.tsx` has no auth guard; `AdminDashboardShellLayout` delegates route RBAC to client `DashboardLayout`; `requireAuth()` doesn't enforce `mustChangePassword`. | Add server-side `requireAdmin()` / route permission checks in admin layouts and enforce `mustChangePassword` uniformly in `requireAuth()` (except password-change action). | Eliminates client-only admin layout reliance and temp-password bypasses. | None | Medium | Auth/RBAC unit tests for admin routes & temp-password users. |
| **P0-3** | **Split `WorkspaceProvider.tsx` (2,254L) & Fix `skipAutoFetch` Bug**<br>`features/providers/components/WorkspaceProvider.tsx`, `app/dashboard/layout.tsx`, `app/hr/layout.tsx` | 53 consumer files re-render on any state change; `skipAutoFetch` disables `useNotificationRealtimeSync`; HR portal unnecessarily hydrates `WorkspaceProvider`. | Split into `SidebarUiProvider`, `TaskOverlayProvider`, `NotificationFeedProvider`, `WorkspaceAuthProvider`, and narrow data slices; remove `WorkspaceProvider` from `app/hr/layout.tsx`; decouple `skipAutoFetch` from realtime sync. | Cuts cross-app re-renders drastically, restores live notifications, shrinks `/hr/*` client hydration. | `ToastProvider` cycle cleanup (`P1`) | High | E2E/integration tests for Tasks, Sidebar, Notifications, HR layout. |
| **P0-4** | **Fix `WorkspaceNote` Isolation & Split `lib/workspace-loader.ts` (1,559L)**<br>`lib/workspace-loader.ts` | Missing `workspaceId` filter on `WorkspaceNote` SQL for admins; 5 dead cached loaders; duplicate SQL; 3 correlated `COUNT(*)` subqueries per task row. | Add `workspaceId` predicate on `WorkspaceNote`; delete 5 unused loaders; extract `workspace-sql.ts` + split into `loadWorkspaceMeta`/`Feed`/`Bundle`; replace correlated task subqueries with `GROUP BY` CTEs. | Closes tenant data leak risk, removes 300+ dead/duplicate LOC, speeds dashboard SSR query. | None | Medium | Unit + SQL projection tests for multi-workspace note isolation & `performance-optimization.test.ts`. |
| **P0-5** | **Split `hash-wasm` Out of Public `/share/[token]` & Lazy-Load Vault Setup/Unlock Crypto**<br>`features/passwords/lib/crypto.ts`, `ExternalShareViewer.tsx`, `PasswordVaultWorkspace.tsx` (1,765L) | Top-level `argon2id` import in `crypto.ts` drags `hash-wasm` into `/share/[token]` (`892.8 KB`); `PasswordVaultWorkspace` eagerly bundles `VaultUnlockCard` (1,281L) and mounts 6 modals with `open={false}`. | Move `decryptExternalShareSnapshot` to WebCrypto-only `share-crypto.ts`; dynamically import `argon2id` on unlock/setup submit; gate all 6 dynamic modals conditionally; split `PasswordVaultWorkspace` into `<=100L` subcomponents. | Drops `/share/[token]` & `/dashboard/passwords` first-load JS significantly; cleaner E2EE boundary. | None | Medium | Run `test:passwords` + `phase7-totp-mfa.test.ts` + manual share/unlock check. |
| **P0-6** | **Eliminate Unbounded `findMany` Full-Table Scans**<br>`features/business-analytics/services/{revenue-collections-dataset,executive-dashboard,operations-analytics,employee-analytics,service-delivery}.service.ts`, `features/hr/services/{onboarding,offboarding}.service.ts`, `features/finance/services/{finance-dashboard,collection,reconciliation,reminder-scheduler}.service.ts` | Entire tables loaded into Node memory without date bounds or `take`/`skip`; `onboarding` paginates via JS `.slice()`. | Push date filters, `groupBy`, `aggregate`, and SQL `skip`/`take` + `count` into Prisma/PostgreSQL; add missing index on `PaymentInstallment(collectionAssigneeId)`. | Prevents memory spikes and timeout failures as data grows. | Verify exact calculation parity | High | Regression snapshot tests comparing old vs. SQL-aggregated outputs on test fixtures. |
| **P0-7** | **Eliminate Critical N+1 Query Loops**<br>`features/drive-management/actions/{access,bulk-permissions,clients,folders,documents}.actions.ts`, `features/hr/hrms/services/integration/crm-sync.service.ts`, `features/marketing/services/integrations.service.ts`, `features/finance/services/reminder-scheduler.service.ts` | Nested `for` loops executing `users * folders` upserts, batch CRM syncs scanning all codes per row, and sequential marketing metric/reminder DB queries. | Batch with `createMany`/`updateMany` or `Promise.all` chunks, pre-index `Map` lookups outside loops, and compute max employee code once per batch. | 5–20x speedup on bulk Drive permissions, CRM sync, and Ads sync. | None | Medium | Drive bulk permission tests, CRM sync tests, Ads sync tests. |
| **P0-8** | **Fix Soft-Delete Revocation & Attachment/Recovery Security Gaps**<br>`features/hr/services/employee-lifecycle.service.ts`, `features/tasks/services/task-attachments.service.ts`, `features/passwords/actions/recovery.actions.ts`, `app/api/tasks/[id]/attachments/route.ts`, `app/api/webhooks/whatsapp/route.ts` | Soft-delete doesn't revoke Finance/Drive/Vault/Biometric access; attachment upload doesn't check `tasks.edit` or pre-validate multipart size before `arrayBuffer()`; recovery success doesn't reset `failedAttempts`; WhatsApp GET uses `===`. | Revoke downstream portal access on soft-delete; check `tasks.edit`/`manage` & `entry.size` before buffering; reset `failedAttempts: 0` on recovery success; use `timingSafeEqual`. | Closes privilege retention, DoS buffer, lockout, and timing-comparison gaps. | None | Medium | Add targeted security tests for each endpoint/service. |

### P1 — High (Shared UI System, Portal Unification, Monolith Splitting & Lazy Loading)

| ID | Task & File Paths | Current Problem | Proposed Solution | Expected Benefit | Dependencies | Risk | Testing Required |
|---|---|---|---|---|---|---|---|
| **P1-1** | **Unify 5 Portal Layouts into `PortalShellLayout`**<br>`features/{business-analytics,drive-management,hr,marketing,finance}/components/*Layout.tsx` | ~1,526 lines duplicated across 5 layouts with 5 hand-rolled mobile drawers. | Create `components/layout/PortalShellLayout.tsx` using `<Modal variant="nav-drawer">` + `<UserAvatar>` and pass config/nav items from each portal. | Removes ~1,100+ duplicate LOC; consistent responsive nav & branding. | `UserAvatar` | Low | Visual/nav smoke check across all 5 portals. |
| **P1-2** | **Build Core Design-System Form & Button Primitives**<br>`components/common/{Button,Input,Select,Textarea,Checkbox,FormField,StatCard,StatusPill,LoadingSkeleton,FilterBar}.tsx` | Missing shared primitives cause 467 inline `rounded-[10px]` controls, 288 hardcoded `#635BDB` buttons, 15 `STATUS_BADGE` maps, 50+ inline skeletons, and duplicate KPI cards. | Create focused `<=100L` UI primitives backed by CSS variables (`var(--accent)`); merge `ExecutiveKpiCard` & `Phase3KpiCard` into `StatCard`. | Eliminates thousands of duplicated JSX/Tailwind lines and enforces design consistency. | None | Low | Component unit/render checks + visual check. |
| **P1-3** | **Migrate 79 Raw `<table>`s, 15 Paginations, 10 Modals, 24 Progress Bars & 12 Avatars to Shared Primitives**<br>`features/{business-analytics,drive-management,finance,marketing,roles,hr,passwords}/components/**` | Existing `<DataTable>`, `<PaginationBar>`, `<Modal>`, `<SearchInput>`, `<ProgressBar>`, and `<UserAvatar>` are bypassed across newer portals. | Incrementally replace raw tables/paginations/modals/bars/avatars portal-by-portal (`Business Analytics` -> `Finance` -> `Drive` -> `Marketing` -> `HR/Roles`). | Massive LOC reduction, consistent sorting/keyboard/Esc/a11y behavior. | `P1-2` | Medium | Portal UI regression & static test updates. |
| **P1-4** | **Split Giant Service Monoliths (`>1,000L`)**<br>`totp-service.ts` (1,867L), `scheduled-reports.service.ts` (1,852L), `revenue-collections-calculations.service.ts` (1,735L), `offboarding.service.ts` (1,724L), `onboarding.service.ts` (1,697L), `executive-calculations.service.ts` (1,489L), `training.service.ts` (1,278L), `attendance.service.ts` (1,209L), `notification-dispatcher.service.ts` (1,106L), `collection.service.ts` (1,050L), `contract.service.ts` (1,023L), `milestone.service.ts` (1,015L), `team.service.ts` (1,013L) | 13 core service files exceed 1,000 lines, mixing orchestration, calculations, templates, and dispatchers. | Decompose each into single-responsibility `<=100L` modules (`*.calc.ts`, `*.crud.ts`, `*.dispatch.ts`, `*.template.ts`, `*.repository.ts`) preserving public service exports via thin facades during migration. | Dramatically improves readability, unit testability, and safe editing. | `P0-6` | Medium | Existing 54 test suites + new unit tests per extracted calc module. |
| **P1-5** | **Split Giant Client Monoliths (`>900L`) & Lazy-Load Modals/Drawers**<br>`DriveFoldersDocumentsClient.tsx` (1,656L), `VaultUnlockCard.tsx` (1,281L), `ContractsClient.tsx` (1,272L), `MilestonesClient.tsx` (1,188L), `HrEmployeesClient.tsx` (1,127L), `RevenueAnalyticsClient.tsx` (1,095L), `HrOffboardingDetailClient.tsx` (1,070L), `ServiceAnalyticsClient.tsx` (1,041L), `CreateScheduleWizardModal.tsx` (1,031L), `OperationsAnalyticsClient.tsx` (1,016L), `CollectionsAnalyticsClient.tsx` (935L), `UsersClient.tsx` (930L), `TasksWorkspace.tsx` (927L) | Inline modals, un-memoized `columns`, chained `useEffect` waterfalls, and un-debounced searches slow down render and bloat chunks. | Extract sub-views, hooks (`useDebouncedValue`), and `next/dynamic` conditional modals; lift `EMPTY_NOTES` in `TasksWorkspace.tsx:851` to restore `React.memo`; memoize `columns` in `UsersClient`/`HrEmployeesClient`; add `Restore` button to `UsersClient` or unify with `HrEmployeesClient`. | Cuts page JS chunks, fixes `TaskListRow` re-renders, eliminates keystroke Server Action storms. | `P1-2`, `P1-3` | Medium | Component & interaction checks. |
| **P1-6** | **Eliminate `useEffect` Waterfalls & Replace Root Barrel Imports with Direct Subpaths**<br>`app/dashboard/*/page.tsx`, `app/admin/drive-management/*/page.tsx`, `DriveFoldersDocumentsClient.tsx`, `app/{finance,hr,analytics,share}/**` | Empty RSC pages force client mount waterfalls; root barrel imports (`@/features/*`) bloat portal bundles (`~1,001–1,099 KB`). | Fetch initial SSR data in `page.tsx` `<Suspense>` boundaries; fetch Drive overview once in layout; replace root barrel imports with subpath imports; enable `optimizePackageImports` in `next.config.ts`. | Faster Time-to-Interactive, removes client waterfalls, reduces per-route JS chunks. | `P0-3` | Medium | Route loading + SSR serialization checks. |
| **P1-7** | **Remove 14 Unnecessary `"use client"` Directives & De-Duplicate `Analytics` Client Boilerplate**<br>14 pure components (`HrOverviewClient`, `ExecutiveKpiCard`, `Phase3KpiCard`, `AccessDenied`, `ProgressBar`, etc.) + 10 BA clients | Pure display components force client hydration; 10 BA clients copy-paste `PRESET_OPTIONS`, `dateRange`, and refresh transitions. | Remove `"use client"` from all 14 pure components; extract shared `useAnalyticsReportState` hook & `AnalyticsReportShell`. | Zero client JS for static cards/panels; shrinks 10 BA clients by ~30–40%. | `P1-2` | Low | `tsc --noEmit` + BA tests. |
| **P1-8** | **Consolidate Duplicate Utilities, Action Wrapper & Schemas**<br>`lib/{utils,rbac,workspace-loader}.ts`, `features/{hr/hrms,finance,marketing,drive-management,tasks,providers,notifications}/**` | 3 CSV builders, 2 blob downloaders, 4 INR formatters, 2 size formatters, duplicated Zod schemas, and ~130 repeated action `try/catch/auth/zod` wrappers. | Consolidate into `lib/csv.ts`, `lib/format.ts`, `lib/action-handler.ts`, and `lib/schemas/common.ts`. | Single source of truth for CSV injection protection, currency formatting, and action validation. | None | Low | Existing CSV, formatting, and schema unit tests. |
| **P1-9** | **Decompose Oversized Server Action Files & Remove Circular Dependencies**<br>`documents.actions.ts` (1,362L), `shared-drives.actions.ts` (1,197L), `vault.actions.ts` (949L), `access.actions.ts` (871L), `installment.service.ts` <-> `milestone-payment.service.ts`, `ToastProvider.tsx` <-> `WorkspaceProvider.tsx` | Oversized action files mix 10–20 endpoints; 2 file-level circular dependencies (`ToastProvider` <-> `WorkspaceProvider`, `installment` <-> `milestone-payment`). | Move `ToastMessage` type into `ToastProvider.tsx` or `types/toast.ts`; move `PrismaTxClient` to `features/finance/types/prisma.ts`; split action files into `<=100L` resource action modules. | Zero file-level cycles; clean `<=100L` action endpoints. | `P1-8` | Low | `tsc --noEmit` + Finance & Password tests. |
| **P1-10** | **Trim Unused `public/models/` (~6.27 MB) & Self-Host `face-api.js` + Parallelize Safe Awaits**<br>`public/models/`, `features/hr/hrms/hooks/useFaceApiModels.ts`, `app/api/integrations/hrms/*`, `offboarding.service.ts` | 6.27 MB of unused face-api weights sit in `public/models/`; runtime falls back to external `jsdelivr` CDN; independent DB reads run sequentially. | Remove the 4 unused models from `public/models/`; bundle or host `face-api.js` locally; wrap independent reads in `Promise.all`. | Saves ~6.27 MB static deployment weight, removes external CDN SPOF, reduces route latency. | Confirm no future age/expression feature planned | Low | Face registration/attendance check smoke test. |

### P2 — Medium (CSS Cleanup, Typing, Caching, API Hardening & Test Upgrades)

| ID | Task & File Paths | Current Problem | Proposed Solution | Expected Benefit | Dependencies | Risk | Testing Required |
|---|---|---|---|---|---|---|---|
| **P2-1** | **Split Giant Type Files (`analytics.types.ts` 1,714L, `finance/types/index.ts` 1,629L, `hr/types/index.ts` 811L)** | Monolithic type barrels; `HrPermissionKey` manually duplicated; 3 unused types in `analytics.types.ts`. | Split types by subdomain (`<=100L` files); derive `HrPermissionKey` from `lib/permissions-catalog.ts`; remove unused types. | Faster TS IDE responsiveness and zero permission drift. | None | Low | `tsc --noEmit`. |
| **P2-2** | **Hardening Auth/Rate-Limit/API Responses & `.env.example`**<br>`rate-limit.ts`, `app/api/auth/login/route.ts`, `app/api/marketing/*/callback`, `crm-auth.ts`, `.env.example` | Login route returns `401` on 400/429; Marketing OAuth nonces aren't single-use and Meta passes token in query string; `rate-limit.ts` includes spoofable `User-Agent`; `.env.example` omits `AUTH_SECRET`. | Map `AuthError`/validation/rate-limit to 400/429; move Meta token to `Authorization` header & persist/consume OAuth nonces; sanitize 500 messages in `crm-auth.ts`; align `.env.example`. | Stronger security posture & accurate HTTP semantics. | None | Low | Auth & API route integration tests. |
| **P2-3** | **Adopt Next.js 16 `"use cache"` + `cacheTag` for Reference Catalogs & Add Missing Route Boundaries**<br>`app/**/not-found.tsx`, `app/error.tsx`, `app/**/loading.tsx`, `lib/workspace-loader.ts` | `cacheComponents: true` enabled with 0 `"use cache"` uses; 0 `not-found.tsx` files; 42 pages missing `<Suspense>`. | Apply `"use cache"` + `cacheTag` (`departments`, `teams`, `roles`, `hr-policy`) with invalidation on admin edits; add `app/not-found.tsx`, `app/error.tsx`, and missing `<Suspense>` wrappers. | Faster cold requests without Redis; graceful 404/error recovery. | `P0-4` | Medium | Next.js build & cache invalidation tests. |
| **P2-4** | **CSS Design Token Alignment & Utility Extraction**<br>`app/globals.css`, `features/**` | 288 hardcoded `#635BDB` and 397/467 repeated card/input Tailwind strings instead of CSS tokens/components. | Standardize tokens in `globals.css` (`@theme`) and map shared primitives (`P1-2`) to tokens. | Easy future theming / dark mode support. | `P1-2` | Low | Visual spot-check. |
| **P2-5** | **Upgrade Test Suite: Wire All 54 Tests, Extract Fixtures & Add Runtime Action/Route Tests**<br>`package.json`, `features/*/__tests__/**` | 41/54 tests unwired in `package.json`; `makeAuthUser`/`makeUser` duplicated 20 times; 46/54 tests use `fs.readFileSync`; 0 runtime tests for 93 actions & 22 routes. | Add root `npm test` script; extract `test-helpers/fixtures.ts`; replace brittle `fs` line/string checks with runtime unit/integration tests covering Auth, Tasks, HR, Finance, and API routes. | Enables safe Phase 2 refactoring without false-positive test failures. | Run before heavy Phase 2 splits | Low | `npm test` (`332+` tests passing). |

### P3 — Low (Dead Code Removal, Docs Cleanup & Minor Hygiene)

| ID | Task & File Paths | Current Problem | Proposed Solution | Expected Benefit | Dependencies | Risk | Testing Required |
|---|---|---|---|---|---|---|---|
| **P3-1** | **Remove 6 Dead Files, 19 Unused Barrels & Dead Exports**<br>`AnalyticsPlaceholderGuard.tsx`, `hr-dashboard.actions.ts`, `FaceCaptureModal.tsx`, legacy `auth`/`projects`/`tasks` action facades, `lib/vault.ts` legacy helpers, `types/index.ts` legacy types | Dead legacy code and unused barrels confuse navigation and static analysis. | Delete verified dead files/exports and update any static `fs`-only test references. | Cleaner repo & zero false search hits. | `P2-5` (update `fs` tests) | Low | `tsc --noEmit` + `npm test`. |
| **P3-2** | **Consolidate `docs/` vs `docst/` & Clean `package.json` `devDependencies`**<br>`docst/`, `package.json:20` | `docst/` duplicates `docs/` and feature docs; `@types/qrcode` is in `dependencies` instead of `devDependencies`. | Archive/remove redundant `docst/` drafts; move `@types/qrcode` to `devDependencies`. | Cleaner project root & dependency manifest. | None | Low | `tsc --noEmit` + `npm run lint`. |

---

## 16. Recommended New Folder Structure

To achieve the `<= 100` lines/file standard without over-fragmenting, standardize on cohesive **subdomain slices** inside each feature and move genuinely cross-portal primitives into `components/` and `lib/`:

```text
task-tracker/
├── app/
│   ├── (public)/login/ | share/[token]/
│   ├── (portals)/
│   │   ├── dashboard/ | admin/ | hr/ | finance/ | analytics/ | marketing/
│   │   └── error.tsx, not-found.tsx, loading.tsx   # Consistent boundaries
│   └── api/                                        # Thin HTTP adapters (<=60L each)
├── components/
│   ├── common/                                     # Atomic UI (<=100L each)
│   │   ├── Button.tsx, IconButton.tsx, Badge.tsx, StatusPill.tsx
│   │   ├── Input.tsx, Textarea.tsx, Select.tsx, Checkbox.tsx, FormField.tsx
│   │   ├── Modal.tsx, ConfirmDialog.tsx, Drawer.tsx, Dropdown.tsx
│   │   ├── DataTable.tsx, PaginationBar.tsx, SearchInput.tsx, FilterBar.tsx
│   │   ├── PageHeader.tsx, StatCard.tsx, EmptyState.tsx, LoadingSkeleton.tsx
│   │   ├── ProgressBar.tsx, UserAvatar.tsx, ToastContainer.tsx
│   ├── layout/
│   │   ├── DashboardLayout.tsx, Sidebar.tsx, Header.tsx
│   │   └── PortalShellLayout.tsx                   # Unified shell for 5 portals
│   └── providers/
│       └── ToastProvider.tsx                       # Self-contained types (no feature cycle)
├── features/
│   ├── providers/                                  # Split Workspace contexts + hooks
│   └── <domain>/                                   # e.g. tasks, hr, finance, drive-management, passwords, business-analytics
│       ├── actions/<subresource>.actions.ts        # <=100L thin action wrappers via createServerAction()
│       ├── components/<subview>/                   # Focused UI + lazy modals/drawers (<=100L)
│       ├── hooks/                                  # Feature hooks (<=100L)
│       ├── repositories/<subresource>.repo.ts      # Bounded Prisma queries (<=100L)
│       ├── schemas/<subresource>.schema.ts         # Shared common primitives + domain Zod
│       ├── services/<subresource>/*.ts             # Split calc, crud, dispatch, validation (<=100L)
│       ├── types/<subresource>.types.ts            # Subdomain DTOs (<=100L)
│       └── __tests__/                              # Runtime unit/integration tests
├── lib/
│   ├── auth/ (session.ts, rbac.ts, rate-limit.ts, permissions-catalog/)
│   ├── db/ (prisma.ts, workspace-meta.ts, workspace-feed.ts, workspace-bundle.ts)
│   ├── http/ (action-handler.ts, api-response.ts)
│   ├── format/ (csv.ts, currency.ts, date.ts, file-size.ts)
│   ├── schemas/ (common.ts)
│   ├── audit/ (audit.ts, audit-sanitize.ts)
│   └── perf.ts, server-after.ts, bootstrap.ts, password.ts
└── test-helpers/                                   # Shared makeAuthUser, makeUser, memory DB stubs
```

---

## 17. Dependency Map Between Modules

### 17.1 High-Level Coupling Topology
- **Foundation (`lib/`, `types/`, `components/`):** `lib/` has **0** upward imports into `features/` or `components/` (clean). However, `components/layout/*` and `components/providers/ToastProvider.tsx` import back from `features/{auth,notifications,projects,providers,tasks}`.
- **Hub Modules:**
  - `features/providers` is imported by **17 features** and simultaneously imports from **8 features** (`analytics`, `audit`, `auth`, `notifications`, `projects`, `roles`, `tasks`, `team`), creating 4 bidirectional cycles.
  - `features/notifications` is imported by **13 features** and imports email/WhatsApp transports from `features/finance/services/`.
  - `features/drive-management` acts as shared file storage infrastructure for `finance`, `hr`, and `hr/hrms`.
  - `features/business-analytics` reads across **11 domains** and couples heavily to `features/finance` (`16` import edges).

### 17.2 Cycles to Break in Phase 2
1. **File-Level Cycle 1:** `features/finance/services/installment.service.ts:28` `<->` `features/finance/services/milestone-payment.service.ts:25` (`PrismaTxClient` type). *Fix:* Extract `PrismaTxClient` into `features/finance/types/prisma.ts`.
2. **File-Level Cycle 2:** `components/providers/ToastProvider.tsx:10` `<->` `features/providers/components/WorkspaceProvider.tsx:41` (`ToastMessage` type). *Fix:* Own `ToastMessage` inside `ToastProvider.tsx`.
3. **Feature-Level Cycles:**
   - `features/finance` `<->` `features/notifications` (extract shared email/WhatsApp transport adapter to `lib/messaging/`).
   - `features/hr` `<->` `features/hr/hrms` (keep `hrms` strictly depending downward on `hr` or move biometric cleanup interface to `hr/lib`).
   - `features/team` `<->` `features/users` (extract shared directory/drawer primitives to `components/` or `features/users`).
   - `features/auth` -> `features/passwords` (`ZK_VAULT_COOKIE_NAME` imported by `features/auth/lib/cookie.service.ts:7`; move cookie name constant to `lib/session-constants.ts`).

---

## 18. Risk Assessment

| Risk | Severity | Impact | Mitigation Strategy |
|---|---|---|---|
| **Static `fs.readFileSync` test breakage (46/54 test files)** | **High** | Splitting or moving files will break substring/file-path checks in existing tests even when runtime logic is unchanged. | Update static `fs` tests to runtime/behavioral tests *before* or *alongside* each module split (`P2-5`). |
| **`WorkspaceProvider` split regressions** | **High** | 53 files depend on `useWorkspace()`; breaking optimistic updates or notification counts impacts the entire `/dashboard` portal. | Keep `useWorkspace()` as a thin compatibility facade aggregating split contexts until all 53 consumers migrate. |
| **Analytics & Finance calculation drift** | **High** | Pushing aggregations from JS (`revenue-collections-calculations`, `onboarding`, `offboarding`) into SQL could subtly alter rounding, paise math, or Indian FY boundaries. | Write golden-dataset unit tests comparing JS vs. SQL outputs across edge cases (refunds, FY rollover, empty sets) before switching queries. |
| **Zero-Knowledge Password Vault crypto breakage** | **Critical** | Modifying `crypto.ts` or `totp-service.ts` risks breaking AAD bindings, Argon2id key derivation, or RSA-OAEP sharing. | Keep cryptographic primitives untouched; only separate WebCrypto share decryption from `hash-wasm` import and verify `test:passwords` + `phase7-totp-mfa.test.ts` on every step. |
| **In-flight RBAC / Soft-Delete permission drift** | **High** | Unifying `UsersClient` & `HrEmployeesClient` or refactoring `lib/rbac.ts` could alter `hr.*` admin rules or soft-delete gates. | Preserve `hasPermission` `hr.*` explicit rule and enforce server-side checks first (`P0-2`, `P0-8`). |

---

## 19. Recommended Implementation Phases (For Phase 2+ Approval)

1. **Phase 2A — Security, Auth & Critical Runtime Fixes (Week 1, Low-Medium Risk):**
   - Fix `/marketing` in `proxy.ts` + `resolveOptionalMarketingContextForCurrentUser()` (`P0-1`), admin server guards (`P0-2`), soft-delete downstream revocation & attachment/recovery/webhook security fixes (`P0-8`), and `WorkspaceNote` workspace filter (`P0-4`).
2. **Phase 2B — Test Harness Hardening & Dead-Code Cleanup (Week 1–2, Low Risk):**
   - Wire all 54 tests in `package.json`, extract shared test fixtures (`P2-5`), add runtime tests for Auth/Actions/API routes, and remove verified dead files/unused `public/models/` (`P3-1`, `P1-10`).
3. **Phase 2C — Shared Design System, Portal Shell & Utility Consolidation (Week 2–3, Low-Medium Risk):**
   - Build `Button`, form controls, `StatCard`, `StatusPill`, `LoadingSkeleton`, `PortalShellLayout` (`P1-1`, `P1-2`), consolidate `lib/csv.ts`, `lib/format.ts`, `lib/action-handler.ts`, `lib/schemas/common.ts` (`P1-8`), and break file-level circular dependencies (`P1-9`).
4. **Phase 2D — `WorkspaceProvider`, `workspace-loader` & Bundle Optimization (Week 3–4, Medium-High Risk):**
   - Split `WorkspaceProvider.tsx` & fix `skipAutoFetch` (`P0-3`), decouple `hash-wasm` from `/share/[token]` (`P0-5`), remove 14 unnecessary `"use client"` directives (`P1-7`), replace root barrel imports with direct subpaths (`P1-6`), and remove `WorkspaceProvider` from `/hr`.
5. **Phase 2E — Giant Client & Service Decomposition + DB Aggregation (Week 4–6, Medium-High Risk):**
   - Migrate raw tables/modals/paginations across portals (`P1-3`), split `>1,000L` services and clients (`P1-4`, `P1-5`), eliminate N+1 loops (`P0-7`), push unbounded analytics/HR/finance scans to SQL (`P0-6`), and adopt `"use cache"` + `cacheTag` for low-churn workspace catalogs (`P2-3`).
