# 12 — QA Tester Quick Start Guide (`task-tracker`)

## 1. How to Understand This Application

**ArthoVista Workspace (`task-tracker`)** is a multi-portal internal enterprise platform built on **Next.js App Router + PostgreSQL + Prisma**:
- **Primary Workspace (`/dashboard/**`):** Daily operations (Tasks, `My Day`, Projects, Team, Calendar, Password Vault, My Drive, Employee Self-Service).
- **Specialized Back-Office Portals:**
  - **HR Portal (`/hr/**`):** Employee directory, departments, teams, documents, onboarding, training, biometric/geofenced attendance, leaves, holidays/events, announcements, reports, offboarding.
  - **Finance Portal (`/finance/**`):** Schedules, installments, manual payments, Razorpay links, transactions, reconciliation, refunds, milestones, collections, contracts, reports.
  - **Drive Admin Portal (`/admin/drive-management/**`):** Client folders, permission matrix, access requests, Google Shared Drives, security audit.
  - **Business Analytics & MIS Portal (`/analytics/**`):** Executive KPIs, revenue, collections, ops, services, employees, saved custom reports, goals, scheduled digests.
  - **Marketing Portal (`/marketing/**`):** Google Ads & Meta Ads OAuth sync, campaigns, attribution, UTM builder, budgets/ROI.

*(Note: **CRM Lead Management**, **Telecaller**, and **Government Schemes** are NOT in this codebase — they live in separate `arthoVista_Crm` and `arthovista` applications.)*

---

## 2. Environment & Test Account Setup Requirements

*(Do not invent or commit real credentials/secrets; obtain isolated staging/QA environment secrets from DevOps/Engineering.)*

### Required Environment Variables (Check `.env.example` + Code Reality)
- **Critical Correction:** `.env.example:3` lists `SESSION_SECRET`, **but `lib/session.ts:10` reads `AUTH_SECRET`** (throws in production if missing). Ensure **`AUTH_SECRET`** is configured in QA/staging!
- **Core DB & Seed:** `DATABASE_URL` (PostgreSQL). Optionally set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` before running `npm run db:seed` (`prisma/seed.ts`) to create the initial `ADMIN` user (or register the first `ADMIN` via `/login` if the `User` table is empty).
- **Biometrics & Storage:** `DRIVE_PRIVATE_STORAGE_DIR` (for HR Docs, Drive files, biometric snapshots), `TOTP_ENCRYPTION_KEY` (>=32 bytes, required for TOTP MFA & biometric encryption fallback), `GOOGLE_DRIVE_*` (optional Google Drive sync).
- **Integrations:**
  - Finance: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `WHATSAPP_*`, `FINANCE_EMAIL_PROVIDER`, `EMAIL_*`, `CRON_SECRET`.
  - Marketing: `MARKETING_ENCRYPTION_KEY` (or fallback), `MARKETING_ATTRIBUTION_WEBHOOK_SECRET`, Google/Meta Ads OAuth client keys.
  - CRM → HRMS bridge: `HRMS_INTEGRATION_SECRET` (>=16 chars).

### Recommended QA Test Accounts Matrix
Using the `ADMIN` account created during setup, provision isolated QA test accounts via `/dashboard/users` + `/admin/*-access`:
1. **`QA_ADMIN`** (`ADMIN` system role) — tests Admin governance, Users, Roles, Audit Logs, Settings, Portal Access grants.
2. **`QA_MANAGER`** (`MANAGER` system role, e.g., `IT` dept) — tests department project/task scoping and direct-report leave approvals (assign at least 1 `EMPLOYEE` reportee's `managerId` to `QA_MANAGER`).
3. **`QA_TEAM_LEAD`** (`TEAM_LEAD` system role) — tests member project scoping & `teamLeadId` reports.
4. **`QA_EMP_A` & `QA_EMP_B`** (`EMPLOYEE` role, e.g., `QA_EMP_A` in `IT`, `QA_EMP_B` in `Finance`) — tests strict task/document isolation, self-service (`My Day`, Attendance, Leaves), and Password Vault.
5. **`QA_VIEWER`** (`VIEWER` role added as `ProjectMember` to 1 project only) — tests read-only boundaries.
6. **`QA_HR_MGR`** (via `/admin/hr-access` preset `HR_MANAGER` / `HR_ADMIN`) — tests HR Portal modules without full workspace Admin authority.
7. **`QA_FIN_EXEC` & `QA_FIN_VIEWER`** (via `/admin/finance-access`) — tests Finance Segregation of Duties (`recordedById !== verifiedById`, `createdById !== approvedById`, `requestedById !== approvedById`) and `FINANCE_VIEWER` boundaries.
8. **`QA_MKT_MGR`** (via `/admin/marketing-access` preset `MARKETING_MANAGER`) & **`QA_ANALYTICS`** (`analytics.portal.view` + section views) — tests Marketing & MIS Analytics portals.

---

## 3. Recommended QA Testing Order

1. **Phase A — Auth, Session & RBAC Sanity:** Login (`/login`, `/api/auth/login`), logout, rate limit, role-isolated sidebar & URL guards (`proxy.ts`), deactivation/session revocation (`tokenVersion`), Admin Users/Roles/Audit Logs.
2. **Phase B — Core Tasks, Projects, `My Day` & Calendar:** Project creation → Member assignment → Task lifecycle → `ADMIN_ASSIGNED` vs `SELF_ASSIGNED` lock → Attachments (`POST/GET /api/tasks/[id]/attachments`) → Carry forward.
3. **Phase C — Password Vault & Drive Security:** Vault initialization + mandatory TOTP + recovery codes + 5-failure lockout + external `#fragment` share (`/share/[token]`); Drive client/folder creation + access request approve/cancel + private file download.
4. **Phase D — HR Portal & Employee Self-Service:** Employee create with template → Onboarding checklist + `/dashboard/my-onboarding` acknowledgement → Documents upload/verify (`HR_ONLY` check) → Attendance check-in/out + correction → Leave apply/holiday exclusion/manager approval → Training → Offboarding 3-gate approval + full access purge.
5. **Phase E — Finance Portal (Two-User SoD Flow):** Contracts draft/submit/2nd-user approve/PDF → Payment Schedule activate → Manual payment record + 2nd-user verify → Razorpay link + webhook replay test → Refund request/approve/initiate + Milestone clearance & `REFUND_REVERSAL_HOLD` → Collection reminders.
6. **Phase F — Analytics, Marketing & External Webhooks:** Custom reports, Goals, Scheduled Reports (`Run Now`), Marketing campaigns/UTM/budgets, CRM→HRMS signed API tests.

---

## 4. Running Existing Automated Unit Test Suites (Read-Only Verification)

Verify baseline unit tests in `/Users/lalit-m4/arthovista/task-tracker`:
- Password Vault tests: `npm run test:passwords`
- Drive Management tests: `npm run test:drive`
- Direct `tsx --test` execution for Auth, HR, HRMS, Finance, Business Analytics, Marketing, Notifications, Tasks, Projects, Roles, and `lib/__tests__/*.test.ts`.

---

## 5. Module Navigation Quick Map

- Sign In: `/login`
- Main Workspace: `/dashboard`, `/dashboard/tasks`, `/dashboard/my-tasks`, `/dashboard/my-day`, `/dashboard/calendar`, `/dashboard/projects`, `/dashboard/team`, `/dashboard/passwords`, `/dashboard/my-drive`, `/dashboard/notifications`, `/dashboard/profile`
- Admin Governance: `/dashboard/users`, `/dashboard/roles`, `/dashboard/audit-logs`, `/dashboard/settings`, `/admin/hr-access`, `/admin/finance-access`, `/admin/marketing-access`, `/admin/drive-management`
- Employee Self-Service: `/dashboard/my-attendance`, `/dashboard/my-leaves`, `/dashboard/my-holidays`, `/dashboard/my-announcements`, `/dashboard/my-documents`, `/dashboard/my-onboarding`, `/dashboard/my-training`
- Back-Office Portals: `/hr`, `/finance/overview`, `/analytics`, `/marketing`

---

## 6. How to Report Bugs & Precautions

### Precautions for QA Testers
- **Never run database resets or migrations (`prisma migrate reset` / `db push`) on shared QA/staging DBs.**
- **Pause before testing Cron/External APIs:** `/api/cron/finance-reminders` and `/api/cron/analytics-reports` are intentionally **PAUSED**; test reminders and scheduled reports via UI **"Run Now"** buttons using test-mode Razorpay keys and non-customer sandbox emails/WhatsApp numbers.
- **Check `11_KNOWN_ISSUES_AND_QA_RISKS.md` first** before filing `BUG-01` through `BUG-13` (e.g., `/marketing` unauth crash, Finance 403 redirect to `/login`, `HelpSupportClient` toast-only form, disabled self-service biometric registration, honor-system training scores, and `NOT FOUND` Payroll/Expense/Tax Invoice modules).

### Standard Bug Report Template
```markdown
- **Title:** [Module] Concise summary of unexpected behavior
- **Severity / Priority:** Critical / High / Medium / Low (P0–P3)
- **Test Role & Account Used:** e.g. MANAGER (IT dept) / FINANCE_EXECUTIVE
- **Route / API Endpoint / Server Action:** e.g. /finance/payment-links or POST /api/hr/documents/[id]
- **Preconditions:** Required DB state, permissions, or feature toggles
- **Reproduction Steps:** 1. ... 2. ... 3. ...
- **Actual Result:** Include HTTP status, console/server error, `x-trace-id` header, and screenshot
- **Expected Result:** Reference specific requirement or QA test case ID
```
