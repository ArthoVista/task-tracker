# 10 — Feature Implementation Status Matrix (`task-tracker`)

Classification definitions strictly follow observed runtime code:
- **IMPLEMENTED:** Full frontend UI + server action/API + database persistence + authorization connected end-to-end.
- **PARTIALLY IMPLEMENTED:** Core parts exist, but workflow has incomplete enforcement, read-only gaps, or unimplemented sub-pieces.
- **UI ONLY:** Frontend page/form/card exists with no backend persistence or action.
- **BACKEND ONLY:** Database/API/cron/service logic exists without active UI trigger or route exposure.
- **PLACEHOLDER:** Hardcoded stub, stale unavailable flag, or dummy data response.
- **DISABLED:** Intentionally disabled / paused / redirected out in active runtime.
- **NOT FOUND:** Zero implementation in codebase.

---

| Feature / Sub-Module | Classification | Evidence (File Paths, Routes, Code References) |
|---|---|---|
| **Credential Login (`/api/auth/login`) & Rate Limit** | **IMPLEMENTED** | `app/api/auth/login/route.ts`, `features/auth/services/login.service.ts`, `lib/session.ts` |
| **First-Admin Bootstrap & Dept Self-Signup** | **IMPLEMENTED** | `features/auth/services/registration.service.ts:58-271` |
| **Core Projects, Tasks, Comments, Attachments, `My Day`** | **IMPLEMENTED** | `/dashboard/{tasks,my-tasks,my-day,projects}`, `features/tasks/`, `features/projects/`, `app/api/tasks/[id]/attachments/` |
| **Team Calendar (`/dashboard/calendar`)** | **IMPLEMENTED** *(Sidebar link omitted)* | `app/dashboard/calendar/page.tsx`, `features/calendar/components/CalendarClient.tsx` |
| **Users, Roles Matrix, Audit Logs, Workspace Settings** | **IMPLEMENTED** *(Admin marketing toggle & portal revoke bugs noted)* | `/dashboard/{users,roles,audit-logs,settings}`, `features/roles/services/role.service.ts` |
| **Help & Support Ticket Form** | **UI ONLY** | `features/dashboard/components/HelpSupportClient.tsx:22-32` (toast only, no DB/API call) |
| **Notifications Feed, Realtime Polling & Preferences** | **IMPLEMENTED** | `/dashboard/notifications`, `/dashboard/settings/notifications`, `features/notifications/` |
| **Zero-Knowledge Password Vault, Shared Vaults & External Share** | **IMPLEMENTED** | `/dashboard/passwords`, `/share/[token]`, `features/passwords/actions/*.ts`, `lib/totp-service.ts` |
| **Drive Management Portal & My Drive** | **IMPLEMENTED** *(Hardcodes `WORKSPACE_ID = 'default'`)* | `/admin/drive-management/**`, `/dashboard/my-drive/**`, `app/api/drive/**` |
| **HR Employees, Departments, Teams, Settings** | **IMPLEMENTED** | `/hr/{employees,departments,teams,settings}`, `features/hr/actions/` |
| **HR Employee Onboarding & Templates (5 seeded presets)** | **IMPLEMENTED** | `/hr/onboarding/**`, `/dashboard/my-onboarding`, `features/hr/services/onboarding.service.ts` |
| **HR Employee Documents Vault & Private Streaming** | **IMPLEMENTED** *(Employee self-upload disabled unless granted `hr.documents.upload`)* | `/hr/documents/**`, `/dashboard/my-documents`, `app/api/hr/documents/[id]/route.ts` |
| **HR Biometric Face Enrollment & Attendance Check-In/Out** | **PARTIALLY IMPLEMENTED** *(Prior-consent check bypassed in `enrollEmployeeBiometrics`)* | `features/hr/hrms/services/biometric/biometric.service.ts:522-591`, `attendance.service.ts` |
| **Employee Self-Service Face Registration & Consent Withdrawal** | **DISABLED** | `app/dashboard/my-face-registration/page.tsx:5-20` redirects away; `MyAttendancePage.tsx:473` comments out consent card |
| **HR Leave Application, Manager & HR Approvals, Quotas** | **IMPLEMENTED** | `/hr/leaves`, `/dashboard/my-leaves`, `features/hr/hrms/services/leave.service.ts` |
| **HR Holidays, Events, Announcements & CSV/XLS Reports** | **IMPLEMENTED** | `/hr/{holidays,events,announcements,reports}`, `/dashboard/my-{holidays,announcements}` |
| **HR Training Courses & Auto-Certificates** | **PARTIALLY IMPLEMENTED** *(Self-assessment is an honor-system self-typed score)* | `features/hr/components/MyTrainingClient.tsx:350-361`, `training.service.ts:928-1013` |
| **HR Offboarding Cases, 3-Gate Approvals & Access Purge** | **IMPLEMENTED** | `/hr/offboarding/**`, `features/hr/services/offboarding.service.ts` |
| **CRM → HRMS Service Integration (`/api/integrations/hrms/*`)** | **IMPLEMENTED** *(60s timestamp drift, no nonce cache)* | `app/api/integrations/hrms/**/route.ts`, `features/hr/hrms/services/integration/crm-auth.ts` |
| **HR Payroll Engine, Salary Structure, Payslips, Statutory Deductions** | **NOT FOUND** | Zero models/routes/calculators; `SALARY_SLIPS` is only a document upload enum (`prisma/schema.prisma:2023`) |
| **HR Performance Reviews, OKRs, Appraisals** | **NOT FOUND** | Zero models/workflows; `APPRAISAL_LETTERS` is only a document upload enum (`prisma/schema.prisma:2024`) |
| **HR Full & Final Settlement (FnF) Calculations** | **NOT FOUND** *(Manual checklist item only)* | `DEFAULT_OFFBOARDING_CHECKLIST_ITEMS` (`features/hr/constants/navigation.ts:630-635`) + Finance approval gate |
| **Finance Payment Schedules, Installments, Manual Pay, Links, Razorpay Webhook** | **IMPLEMENTED** | `/finance/{overview,schedules,installments,payment-links,transactions}`, `app/api/webhooks/razorpay/route.ts` |
| **Finance Refunds, Reconciliation & Milestones** | **IMPLEMENTED** | `/finance/{refunds,reconciliation,milestones}`, `features/finance/services/` |
| **Finance Contracts (Draft, SoD Approval, Versioning, PDF)** | **IMPLEMENTED** | `/finance/contracts`, `app/api/finance/contracts/[id]/document/route.ts` |
| **Finance Contract Digital / E-Signing** | **NOT FOUND** | PDF footer explicitly states `NOT DIGITALLY SIGNED UNLESS EXECUTED EXTERNALLY` (`contract-document.service.ts:204`) |
| **Finance Collection Reminders & WhatsApp Webhook** | **IMPLEMENTED** | `/finance/collections/**`, `app/api/webhooks/whatsapp/route.ts` |
| **Finance Automated Reminder Cron (`/api/cron/finance-reminders`)** | **DISABLED / PAUSED** | `app/api/cron/finance-reminders/route.ts:43-70` commented out for Vercel Hobby; manual trigger works |
| **Finance Clients Page (`/finance/clients`)** | **PLACEHOLDER / PLANNED** | `features/finance/constants/navigation.ts:279-285` (clients managed in Drive Management) |
| **Finance Expense Management & GST/Tax Invoice PDFs** | **NOT FOUND** | Zero Expense or Tax Invoice models/routes/PDFs in `prisma/schema.prisma` or `features/finance/` |
| **Analytics MIS Overview, Revenue, Collections, Ops, Services, Employees, Custom Reports, Goals** | **IMPLEMENTED** | `/analytics/**`, `features/business-analytics/services/` |
| **Analytics Scheduled Reports Cron (`/api/cron/analytics-reports`)** | **DISABLED / PAUSED** | `app/api/cron/analytics-reports/route.ts:42-58` commented out; manual Run Now works |
| **Analytics Sales Page (`/analytics/sales`)** | **PARTIALLY IMPLEMENTED** | Real Drive/Finance client deals; CRM & Telecaller marked `Unavailable` |
| **Analytics Marketing Page (`/analytics/marketing`)** | **PLACEHOLDER (Stale)** | `marketing-analytics.service.ts:15-48` hardcodes `dataSourceImplemented: false` despite Marketing Portal models |
| **Analytics Partners Page (`/analytics/partners`)** | **PLACEHOLDER / NOT IMPLEMENTED** | `partner-analytics.service.ts:18-41` (`dataSourceImplemented: false`; no Partner models) |
| **Analytics Placeholder Guard (`AnalyticsPlaceholderGuard.tsx`)** | **DISABLED / DEAD CODE** | `app/analytics/_components/AnalyticsPlaceholderGuard.tsx` (zero imports) |
| **Marketing Portal: Campaigns, Google/Meta OAuth & Sync, Attribution, Budgets, Reports** | **IMPLEMENTED** | `/marketing/**`, `app/api/marketing/**`, `features/marketing/` |
| **Marketing Portal Settings (`/marketing/settings`)** | **PARTIALLY IMPLEMENTED** | `MarketingSettingsClient.tsx:15-116` (read-only governance/activity view, no persisted settings form) |
| **CRM / Leads Pipeline / Telecaller / Government Schemes** | **NOT FOUND** | Handled in external `arthoVista_Crm` & `arthovista` repositories |
