# 06 — Other Business Modules Documentation (`task-tracker`)

---

## 1. Drive Management Portal & My Drive

### Overview & Routes
- **Admin Portal (`/admin/drive-management/**` — 10 routes):** Wrapped by `DrivePortalLayout` (`app/admin/drive-management/layout.tsx`) checking `drive.portal.view` and section `drive.*` permissions:
  - `/admin/drive-management` — Overview (`drive.portal.view`)
  - `/admin/drive-management/clients` — Client Drive CRUD (`drive.clients.manage`)
  - `/admin/drive-management/folders` — Client Folder Trees & Documents (`drive.clients.manage`)
  - `/admin/drive-management/access` — User Folder Access Assignment (`drive.access.manage`)
  - `/admin/drive-management/permissions` — Permission Matrix (`drive.access.manage`)
  - `/admin/drive-management/team` — Team Access Summaries (`drive.access.manage`)
  - `/admin/drive-management/requests` — Access Request Review Queue (`drive.requests.review`)
  - `/admin/drive-management/shared-drives` — Google Shared Drives & Sync (`drive.shared_drives.manage`)
  - `/admin/drive-management/activity` — Drive Activity Logs (`drive.security.view`)
  - `/admin/drive-management/security` — Security Policy & Findings (`drive.security.view`)
- **Employee Self-Service (`/dashboard/my-drive`, `/dashboard/my-drive/requests`):** Available to all active authenticated users (`isRouteAllowedForUser` returns `true`); shows only folders permitted by `evaluateEffectiveFolderPermission()`.
- **HTTP API Endpoints:**
  - `GET /api/drive/documents/[id]?mode=preview|download&versionId=` (`assertDriveFolderAccess(user, doc.folderId, 'DOWNLOAD'|'VIEW')`)
  - `GET /api/drive/google/callback` (`requireAdmin()`, stores encrypted OAuth2 tokens in `DriveGoogleIntegration`)

### Database Models (`12` Models)
`DriveClient`, `DriveFolder`, `DriveDocument`, `DriveDocumentVersion`, `DriveSharedDrive`, `DriveFolderPermission`, `DriveAccessRequest`, `DriveActivityLog`, `DriveSecurityFinding`, `DriveSecurityPolicy`, `DriveGoogleIntegration`, `DriveSyncJobLog`.

### Business Rules & Known Issues
- **Permission Inheritance:** `ADMIN` → direct/override grant on folder → nearest active ancestor with `inheritChildren = true` (unexpired & non-revoked) → denied.
- **Storage Providers:** `LOCAL_PRIVATE` (`DRIVE_PRIVATE_STORAGE_DIR`) and `GOOGLE_DRIVE` (OAuth 2.0 or Service Account domain delegation).
- **Known Multi-Workspace Bug:** 9 server action files (`clients.actions.ts`, `my-drive.actions.ts`, `bulk-permissions.actions.ts`, `folders.actions.ts`, `requests.actions.ts`, `documents.actions.ts`, `shared-drives.actions.ts`, `access.actions.ts`, `security.actions.ts`) still hardcode `const WORKSPACE_ID = 'default'` instead of resolving `user.workspaceId`.

---

## 2. Password Manager, Zero-Knowledge Vault & External Sharing

### Routes & Purpose
- `/dashboard/passwords` (`PasswordVaultWorkspace`): Zero-knowledge E2EE password & secret manager for all authenticated users.
- `/share/[token]` (`app/share/[token]/page.tsx`, `ExternalShareViewer`): Public external zero-knowledge share viewer (`Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow` via `next.config.ts`).

### Security Architecture & Features
- **Client-Side Cryptography:** Uses `hash-wasm` (Argon2id key derivation) + WebCrypto AES-256-GCM + RSA-OAEP-256 asymmetric wrapping for shared vaults; server stores ciphertext + `unlockProofHash` + `VaultKeyEnvelope`.
- **Mandatory TOTP MFA (`totp.actions.ts`, `lib/totp-service.ts`):**
  - First-time vault initialization issues `ENROLL_OTP` challenge → verifies 6-digit TOTP (`otpauth`, `qrcode`) → reveals 10 one-time recovery codes → issues `arthovista_zk_unlock` (`mfaVerified: true`).
  - Progressive lockout at **5 / 8 / 11** failed unlock attempts; TOTP replay protection via `lastAcceptedTimeStep`; disabling TOTP is explicitly rejected (`disableTotpAuthenticatorAction`).
- **Vault Sharing (`sharing.actions.ts`):**
  - **Internal Shares (`INTERNAL`):** Roles `VIEW | COPY | EDIT`; wraps item keys via recipients' RSA public keys; `EDIT` recipients create `VaultItemVersion` snapshots.
  - **External Shares (`EXTERNAL`):** Read-only `VIEW` snapshot; SHA-256 `shareTokenHash` stored on server while decryption key remains in URL `#fragment` (never sent to server); optional `recipientEmailRestriction`, expiry `expiresAt`, and atomic `oneTimeAccess` (`accessCount === 0` conditional update).
- **Additional Features:** Shared Vaults (`MANAGER | EDITOR | VIEWER`), Watchtower password health checks, password generator, Trash / soft-delete (`deletedAt`), Recovery Keys, Device revocation (`VaultDevice`), Legacy `PasswordEntry` migration.

---

## 3. Business Analytics & MIS Portal (`/analytics/**`)

### Routes & Sub-Modules (`14` Routes, `app/analytics/layout.tsx`)
Distinct from `/dashboard/analytics` (`features/analytics/`), `/analytics/**` is powered by `features/business-analytics/` and gated by `analytics.portal.view` + section `analytics.*.view` + `checkUserFinancePortalAccess` (for financial views):
- **Real-DB Operational Modules (`IMPLEMENTED`):**
  - `/analytics` (`executive-dashboard.service.ts`): Consolidated Finance, `DriveClient`, Project/Milestone, and non-confidential HR metrics.
  - `/analytics/revenue`, `/analytics/collections`: Real Finance queries (`FinanceModuleAccess` required).
  - `/analytics/operations`, `/analytics/services`, `/analytics/employees`: Real `Project`, `Task`, `ProjectMilestone`, `TaskHistory`, `Department`, `User` metrics (confidential HR docs, exit reasons, and Vault secrets strictly excluded).
  - `/analytics/reports` & `/analytics/custom-reports`: Prebuilt MIS views + saved custom reports (`AnalyticsSavedReport`) + CSV export (`analytics.reports.export`).
  - `/analytics/goals`: Goal targets & audit history (`AnalyticsGoal`, `AnalyticsGoalHistory`) with live actuals calculation.
  - `/analytics/scheduled-reports`: Automated schedule definitions, recipient RBAC revalidation at runtime (`scheduled-report-delivery.service.ts`), In-App & Email (`RESEND`/`WEBHOOK`) delivery, retry/run-now. *(Note: `WHATSAPP` channel returns `FAILED`; `/api/cron/analytics-reports` is **PAUSED** for Vercel Hobby).*
  - `/analytics/settings`: Fiscal/source guardrails configuration (`analytics.settings.manage`).
- **Partial / Disconnected / Unavailable Modules:**
  - `/analytics/sales`: **PARTIAL** — Real `DriveClient` acquisition & `PaymentSchedule` revenue metrics, while **CRM & Leads Pipeline** and **Telecaller Activity & Call Logs** explicitly show `Unavailable` banners.
  - `/analytics/marketing`: **STALE PLACEHOLDER (`dataSourceImplemented: false`)** — `marketing-analytics.service.ts:15-48` still only counts `DriveGoogleIntegration` / `FinanceReminderDelivery` and reports `MarketingCampaign` models absent, despite the standalone Marketing Portal existing in `prisma/schema.prisma`.
  - `/analytics/partners`: **NOT IMPLEMENTED (`dataSourceImplemented: false`)** — Zero partner/referral models exist.
- **Dead Code Note:** `app/analytics/_components/AnalyticsPlaceholderGuard.tsx` is unused across the repository.

---

## 4. Marketing & Campaign Management Portal (`/marketing/**`)

### Routes & Features (`11` Page Routes + `3` API Routes)
Wrapped by `MarketingLayoutGuard` (`app/marketing/layout.tsx`) and `MarketingSectionGate`:
- **Overview & Campaigns (`/marketing`, `/marketing/campaigns`, `/marketing/campaigns/[id]`):** Sequential `MKT-101+` campaign codes, `DRAFT | ACTIVE | PAUSED | COMPLETED | ARCHIVED`, platform (`GOOGLE_ADS | META_ADS | LINKEDIN_ADS | ORGANIC | OTHER`), UTM metadata, manager notifications, manual metric entry (`MarketingCampaignMetric`), `MarketingActivityLog`.
- **Ad Integrations (`/marketing/integrations`, `/marketing/google-ads`, `/marketing/meta-ads`):**
  - OAuth 2.0 flows (`/api/marketing/google-ads/callback`, `/api/marketing/meta-ads/callback`) with HMAC-signed 15-min `state` bound to `userId`/`workspaceId` and AES-256-GCM token encryption (`token-crypto.ts`).
  - Google Ads API v18 GAQL sync + Meta Marketing API v21.0 daily ad-level insights (`triggerManualPlatformSyncService`), idempotent `MarketingSyncLog`. Sync is **manual-only** (no marketing cron).
- **Leads & UTM Builder (`/marketing/leads`, `/marketing/utm-builder`):** `MarketingAttribution` (`FIRST_TOUCH` / `LAST_TOUCH`, lead stages `NEW | QUALIFIED | CONVERTED | LOST | UNKNOWN`), external ingestion endpoint `POST /api/marketing/attribution/ingest` (`Bearer MARKETING_ATTRIBUTION_WEBHOOK_SECRET`, **hardcodes `workspaceId = 'default'`**), UTM URL builder, read-only CRM connector status (`crm-connector/client.ts`).
- **Budgets, Reports & Settings (`/marketing/budget`, `/marketing/reports`, `/marketing/settings`):**
  - Monthly budgets (`MarketingBudget`), planned vs actual spend, CPL, CPA, ROAS, ROI, 7 printable/CSV reports (`reports.service.ts`).
  - `/marketing/settings`: **PARTIAL (Read-only)** governance/callback/activity view (no persisted marketing settings table).
- **Critical Layout Bug:** `proxy.ts` omits `/marketing/**`, and `resolveOptionalMarketingContextForCurrentUser()` (`features/marketing/lib/authorization.ts:92`) calls `requireAuth()` without `try/catch`, crashing unauthenticated visitors instead of redirecting to `/login?next=/marketing`.

---

## 5. Notifications, Profile, Core Analytics, Team & Help

- **Notifications (`/dashboard/notifications`, `/dashboard/settings/notifications`):** Paginated feed (`All | Unread | Read | Archived`), category/severity filters, delta polling (`useNotificationRealtimeSync`), `markRead`/`archive`, per-user channel preferences (`UserNotificationPreference`: `GLOBAL > CATEGORY > EVENT` hierarchy across `IN_APP | EMAIL | WHATSAPP`), `NotificationTemplate` rendering.
- **Core Workspace Analytics & Reports (`/dashboard/analytics`, `/dashboard/reports`):** Separate from `/analytics/**`; powered by `features/analytics/` & `features/reports/` for project/task velocity, deadline health, and CSV exports (`analytics.view`, `analytics.team_view`).
- **Team Directory (`/dashboard/team`):** Department/availability cards (`users.view`), opens profile drawer and edit modal.
- **My Profile (`/dashboard/profile`):** Update display info, availability, and own password (`updateMyProfileAction` increments `tokenVersion` on password change), view active permissions.
- **Help & Support (`/dashboard/help`):** Documentation/shortcuts page; support submission form (`HelpSupportClient.tsx:22-32`) is a **UI-ONLY STUB** displaying a toast without calling any Server Action or saving a ticket.

---

## 6. Modules Explicitly NOT Implemented in `task-tracker`

| Requested Business Domain | Status in `task-tracker` | Evidence |
|---|---|---|
| **CRM & Lead Management Pipeline** | **NOT FOUND** | Managed in separate CRM repo (`arthoVista_Crm`). Only `crmDealId` reference fields (`PaymentSchedule`, `MarketingAttribution`), Marketing UTM attribution UI, and CRM->HRMS webhook integration exist. |
| **Telecaller & Call Management** | **NOT FOUND** | Explicitly flagged unavailable in `features/business-analytics/` (`"Not Available — CRM/Telecaller module not implemented"` in `phase4-sales-employee.test.ts:546`). |
| **Government Schemes Management** | **NOT FOUND** | Managed in separate Website repo (`arthovista`). Referenced only in `analytics.types.ts:34-42` unavailable enum. |
| **Client Communication Portal (Direct Chat/Tickets)** | **NOT FOUND** | Only automated `IN_APP`, `EMAIL`, and `WHATSAPP` collection reminder dispatches (`FinanceReminderJob`) exist; `HelpSupportClient` ticket form is a toast-only stub. |
