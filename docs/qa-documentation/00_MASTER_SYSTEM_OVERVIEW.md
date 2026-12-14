# 00 — Master System Overview (`task-tracker`)

## 1. Application Purpose

**ArthoVista Workspace (`task-tracker`)** is an internal enterprise operations platform built on Next.js App Router + PostgreSQL + Prisma. It unifies:
- **Core Workspace:** Task & Project Management, `My Day` personal planner, Team Calendar, Workspace Notes/Notepad, Audit Logs, Notifications, and Workspace Settings.
- **Enterprise Portals:**
  - **HR Portal (`/hr/**`) & Employee Self-Service (`/dashboard/my-*`)**: Employee lifecycle, departments/teams, document vault, onboarding, training/certificates, offboarding, biometric/geofenced attendance, leaves, holidays, events, announcements, and CRM-to-HRMS service APIs.
  - **Finance Portal (`/finance/**`)**: Payment schedules, installments, manual payments, Razorpay payment links & webhooks, refunds, reconciliation, payment-gated project milestones, WhatsApp/Email collection reminders, client contracts & PDFs, and financial reports.
  - **Drive Management Portal (`/admin/drive-management/**`) & My Drive (`/dashboard/my-drive/**`)**: Client folder hierarchy, local private storage + Google Drive OAuth/Service Account sync, folder permission matrix, employee access requests, security scans, and activity logs.
  - **Password Manager & Zero-Knowledge Vault (`/dashboard/passwords`, `/share/[token]`)**: Client-side Argon2id + AES-256-GCM + RSA-OAEP-256 personal/shared vaults, mandatory TOTP 2FA, recovery keys, and internal/external encrypted sharing.
  - **Business Analytics & MIS Portal (`/analytics/**`)**: Executive, revenue, collections, operations, service delivery, employee, saved custom reports, goals, and scheduled report digests.
  - **Marketing & Campaign Portal (`/marketing/**`)**: Google Ads & Meta Ads OAuth + manual metric sync, campaign CRUD, UTM builder, attribution ingestion, budgets/ROI, and marketing reports.

---

## 2. Technology Stack & Architecture

| Layer | Technology / Pattern | Source Evidence |
|---|---|---|
| **Frontend & SSR** | Next.js `16.4.6` App Router (`cacheComponents: true`, `experimental.agentFeedback`), React `19.3.0`, TypeScript `5`, Tailwind CSS `4.3.3` (`@tailwindcss/turbopack`) | [`package.json`](file:///Users/lalit-m4/arthovista/task-tracker/package.json), [`next.config.ts`](file:///Users/lalit-m4/arthovista/task-tracker/next.config.ts) |
| **Backend Execution** | 101 Next.js Server Action files (`features/**/actions/`) + 22 HTTP Route Handlers (`app/api/**/route.ts`) | `features/**/actions/`, `app/api/` |
| **Database & ORM** | PostgreSQL + Prisma ORM `^6.19.3` (111 models, 31 enums, 2 migrations) | [`prisma/schema.prisma`](file:///Users/lalit-m4/arthovista/task-tracker/prisma/schema.prisma) |
| **Auth & Session** | Custom WebCrypto HMAC-SHA256 `arthovista_session` HTTP-only cookie (`AUTH_SECRET`), `scrypt` password hashing, DB `tokenVersion` revocation, 5s in-memory `globalThis` auth cache, zero Redis | [`lib/session.ts`](file:///Users/lalit-m4/arthovista/task-tracker/lib/session.ts), [`lib/rbac.ts`](file:///Users/lalit-m4/arthovista/task-tracker/lib/rbac.ts) |
| **Edge Proxy** | Session cookie check + `x-trace-id` injection on `/dashboard`, `/admin`, `/finance`, `/hr`, `/analytics` *(Note: `/marketing` omitted from matcher)* | [`proxy.ts`](file:///Users/lalit-m4/arthovista/task-tracker/proxy.ts) |
| **File Storage** | PostgreSQL `Bytes` (Task attachments <=26 MB), Local Private Disk (`DRIVE_PRIVATE_STORAGE_DIR` for Drive & HR Docs + biometric snapshots), Google Drive OAuth2/Service Account | `app/api/{tasks,drive,hr}/`, `next.config.ts:8` |
| **Face Biometrics** | `face-api.js` (loaded at runtime from jsDelivr CDN) + 14 weight/manifest files in `public/models/` + AES-256-GCM descriptor storage | `public/models/`, `features/hr/hrms/hooks/useFaceApiModels.ts` |
| **Payments & Messaging** | Razorpay SDK `^2.9.8` (links, refunds, webhooks), Meta WhatsApp Cloud API v21.0, Email (`RESEND` or HTTP `WEBHOOK` relay) | `features/finance/services/`, `features/notifications/` |
| **Ad Platform OAuth** | Google Ads API v18 (GAQL), Meta Marketing API v21.0, AES-256-GCM token storage | `features/marketing/lib/` |
| **Cron Automation** | `/api/cron/finance-reminders` & `/api/cron/analytics-reports` (`CRON_SECRET` verified, **currently PAUSED for Vercel Hobby**) | `app/api/cron/**/route.ts` |

### High-Level System Architecture

```mermaid
flowchart TB
    Browser["Browser / QA Tester UI<br/>(React 19, Next.js App Router, Hash-WASM Argon2id, face-api.js CDN)"]
    ExtCrm["External Sales CRM<br/>(arthoVista_Crm)"]
    ExtWebhooks["External Services<br/>(Razorpay, Meta WhatsApp, Google Drive/Ads, Meta Ads, Cron)"]

    Proxy["Edge Proxy (proxy.ts)<br/>Cookie Auth + x-trace-id"]
    AppShell["Next.js Server Layouts & Pages<br/>(Dashboard, Admin, HR, Finance, Analytics, Marketing, Share)"]
    Actions["101 Server Action Files<br/>(features/*/actions)"]
    ApiRoutes["22 HTTP API Route Handlers<br/>(app/api/**/route.ts)"]
    AuthRbac["Auth & RBAC Core<br/>(lib/session.ts, lib/rbac.ts, Domain Auth Resolvers)"]
    Services["Domain Services & Repositories<br/>(features/*/services & repositories)"]
    PrismaPg["Prisma ORM -> PostgreSQL<br/>(111 Models, 31 Enums)"]
    Storage["Local Private Disk Storage<br/>(DRIVE_PRIVATE_STORAGE_DIR)"]

    Browser -->|RSC / Form / Server Actions| Proxy
    Browser -->|JSON / Multipart / Download| ApiRoutes
    Proxy --> AppShell
    AppShell --> Actions
    Actions --> AuthRbac
    ApiRoutes --> AuthRbac
    AuthRbac --> Services
    Services --> PrismaPg
    Services --> Storage
    ExtCrm -->|HMAC-SHA256 /api/integrations/hrms/* & Attribution Webhook| ApiRoutes
    ExtWebhooks -->|OAuth Callbacks / Signed Webhooks / Bearer Cron| ApiRoutes
```

---

## 3. Complete Discovered Module Index

| # | Module / Portal | Base Path(s) | Status Summary | Documentation File |
|---|---|---|---|---|
| 1 | **Authentication, Login & Registration** | `/login`, `/api/auth/login` | **IMPLEMENTED** | `01_USER_ROLES_AND_PERMISSIONS.md` |
| 2 | **Workspace Overview, Tasks, My Day & Calendar** | `/dashboard`, `/dashboard/{tasks,my-tasks,my-day,calendar}` | **IMPLEMENTED** | `05_TASK_AND_PROJECT_MANAGEMENT.md` |
| 3 | **Projects & Members** | `/dashboard/projects`, `/dashboard/projects/[id]` | **IMPLEMENTED** | `05_TASK_AND_PROJECT_MANAGEMENT.md` |
| 4 | **Admin Governance & Access Consoles** | `/dashboard/{users,roles,audit-logs,settings}`, `/admin/{hr,finance,marketing}-access` | **IMPLEMENTED** *(HR/Marketing toggle caveats noted)* | `02_ADMIN_PANEL_DOCUMENTATION.md` |
| 5 | **HR Portal & Employee Lifecycle** | `/hr/**` (19 pages), `/dashboard/my-*` (8 pages), `/api/integrations/hrms/*` | **IMPLEMENTED** *(Payroll, Appraisals, Automated FnF: **NOT FOUND**)* | `03_HR_PORTAL_DOCUMENTATION.md` |
| 6 | **Finance Portal** | `/finance/**` (15 active routes) | **IMPLEMENTED** *(Expense Mgmt, GST/Tax Invoice PDF, E-Signing: **NOT FOUND**; Cron **PAUSED**)* | `04_FINANCE_PORTAL_DOCUMENTATION.md` |
| 7 | **Drive Management & My Drive** | `/admin/drive-management/**`, `/dashboard/my-drive/**` | **IMPLEMENTED** *(Hardcodes `workspaceId: 'default'`)* | `06_OTHER_MODULES_DOCUMENTATION.md` |
| 8 | **Password Vault & External Share** | `/dashboard/passwords`, `/share/[token]` | **IMPLEMENTED** | `06_OTHER_MODULES_DOCUMENTATION.md` |
| 9 | **Business Analytics & MIS Portal** | `/analytics/**` (14 routes) | **PARTIALLY IMPLEMENTED** *(Marketing stale, Partners unavailable, Cron **PAUSED**)* | `06_OTHER_MODULES_DOCUMENTATION.md` |
| 10 | **Marketing & Campaign Portal** | `/marketing/**` (11 routes) | **IMPLEMENTED** *(Settings read-only; unauth crash bug in layout)* | `06_OTHER_MODULES_DOCUMENTATION.md` |
| 11 | **Notifications, Profile, Core Analytics & Help** | `/dashboard/{notifications,settings/notifications,profile,analytics,reports,team,help}` | **IMPLEMENTED** *(Help form **UI ONLY / STUB**)* | `06_OTHER_MODULES_DOCUMENTATION.md` |
| 12 | **CRM / Leads / Telecaller / Govt Schemes** | Referenced in Analytics placeholders & external integrations only | **NOT FOUND** *(Managed in separate CRM/Website repos)* | `06_OTHER_MODULES_DOCUMENTATION.md` |

---

## 4. Navigation Structure Across Portals

1. **Main Workspace Shell (`components/layout/Sidebar.tsx`)**:
   - Role-shaped **Workspace** links (`Overview`, `Tasks`/`My Tasks`/`My Day`, `Projects`, `Team Members`, `Analytics`, `Reports`, `Password Manager`).
   - **My Drive / Employee Self-Service** links (`My Drive`, `Access Requests`, `My Documents`, `My Onboarding`, `My Training`, `My Attendance`, `Face Registration` *[broken link for ADMIN]*, `My Leaves`, `Holidays & Events`, `Announcements`).
   - **Cross-Portal Jump Links** (shown conditionally): `Finance Panel` (`/finance/overview`), `Finance Access` (`/admin/finance-access`), `HR Portal` (`/hr`), `HR Access` (`/admin/hr-access`), `Marketing Portal` (`/marketing`), `Marketing Access` (`/admin/marketing-access`), `Drive Management` (`/admin/drive-management`), `Drive Access` (`/admin/drive-management/access`), `Analytics & MIS Portal` (`/analytics`).
   - **Governance / Admin / More**: `User Management`, `Roles & Permissions`, `Audit Logs`, `Notifications`, `Settings`, `Profile`.
   - *(Note: `/dashboard/calendar` is accessible directly and linked from Overview/Help, but missing from `Sidebar.tsx`.)*
2. **Standalone Portal Shells**:
   - **HR Layout** (`/hr/**`): Dedicated HR sidebar covering Overview, Employees, Departments, Teams, Documents, Onboarding (+ Templates), Training (+ Courses, Assignments), Offboarding, Attendance (+ Face Enrollment), Leaves, Holidays, Events, Announcements, Reports, Settings, plus return link to `/dashboard`.
   - **Finance Layout** (`/finance/**`): Dedicated Finance sidebar covering Overview, Schedules, Installments, Payment Links, Transactions, Reconciliation, Refunds, Milestones, Collections (+ Reminders, Settings, Activity), Contracts, Reports, Settings, and planned Clients placeholder.
   - **Drive Management Layout** (`/admin/drive-management/**`): Overview, Clients, Folders & Documents, Access Management, Permission Matrix, Team Access, Access Requests, Shared Drives, Activity Logs, Security Audit.
   - **Business Analytics & MIS Layout** (`/analytics/**`): Overview, Revenue, Collections, Operations, Sales, Marketing, Partners, Services, Employees, MIS Reports, Custom Reports, Goals, Scheduled Reports, Settings.
   - **Marketing Layout** (`/marketing/**`): Overview, Campaigns, Google Ads, Meta Ads, Leads & Attribution, UTM Builder, Budget & ROI, Reports, Integrations, Settings.
