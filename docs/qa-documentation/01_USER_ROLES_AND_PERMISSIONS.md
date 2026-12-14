# 01 — User Roles & Permissions Matrix (`task-tracker`)

## 1. Role Architecture Overview

ArthoVista Workspace uses a multi-layered role and access system combining:
1. **Core RBAC System & Custom Roles (`Role`, `Permission`, `RolePermission`)** — 5 seeded system roles + Admin-defined custom roles mapped across **87 permissions** (`PERMISSION_CATALOG` in [`lib/permissions-catalog.ts`](file:///Users/lalit-m4/arthovista/task-tracker/lib/permissions-catalog.ts)).
2. **Department & Login Role (`Department`, `User.loginRole`)** — 8 seeded departments: `Admin`, `IT`, `Marketing`, `Operation`, `Backend`, `Finance`, `HR`, `Other`.
3. **Portal-Specific Access Gates:**
   - **HR Portal (`/hr/**`):** Strictly excludes `hr.*` from `DEFAULT_ADMIN_PERMISSION_KEYS` and `lib/rbac.ts:530` (`hasPermission`), **HOWEVER** [`features/hr/lib/authorization.ts`](file:///Users/lalit-m4/arthovista/task-tracker/features/hr/lib/authorization.ts#L111-L116) (`resolveHrAuthorizationForUser`) currently auto-grants all 31 `HR_PERMISSION_SET` keys to `user.isAdmin || user.roleName === 'ADMIN'`! Non-admins require explicit `hr.view` + section `hr.*` permissions.
   - **Finance Portal (`/finance/**`):** Strictly requires an active `FinanceModuleAccess` row (`FINANCE_ADMIN`, `FINANCE_EXECUTIVE`, `FINANCE_VIEWER`) OR `ADMIN` (`ADMIN_OVERSIGHT`).
   - **Drive Portal (`/admin/drive-management/**`):** Requires `drive.*` permissions (`ADMIN` inherits via `DEFAULT_ADMIN_PERMISSION_KEYS`).
   - **Marketing Portal (`/marketing/**`):** Requires `marketing.*` permissions (`ADMIN` inherits via `DEFAULT_ADMIN_PERMISSION_KEYS`).
   - **Business Analytics & MIS Portal (`/analytics/**`):** Requires `analytics.portal.view` + section `analytics.*.view` + `FinanceModuleAccess` (for financial datasets).

---

## 2. Exact System & Preset Role Definitions

### A. System Roles (`prisma/seed.ts` → `lib/permissions-catalog.ts:787-850`)

| Role Name | `isSystem` | `isAdmin` | Purpose & Default Scope | Accessible Portals by Default |
|---|---|---|---|---|
| **`ADMIN`** | `true` | `true` | Highest authority across departments, users, roles, audit logs, settings, Drive, Marketing, Business Analytics, and Finance Oversight. | `/dashboard/**`, `/admin/**`, `/finance/**` (`ADMIN_OVERSIGHT`), `/analytics/**`, `/marketing/**`, and `/hr/**` (via `resolveHrAuthorizationForUser` Admin Oversight, despite `DEFAULT_ADMIN_PERMISSION_KEYS` excluding `hr.*`). |
| **`MANAGER`** | `false` | `false` | Department & project manager; manages department projects, team tasks, direct reports (`User.managerId`), direct team leave approvals (`/dashboard/my-leaves`), and team analytics. | `/dashboard` (`overview`, `projects`, `tasks`, `team`, `analytics`, `reports`, `passwords`, `my-drive`, `my-*` self-service). |
| **`TEAM_LEAD`** | `false` | `false` | Project execution lead; views assigned projects, creates/assigns/edits tasks, views `teamLeadId` direct reports and team analytics. | `/dashboard` (`overview`, `projects`, `tasks`, `team`, `passwords`, `my-drive`, `my-*` self-service). |
| **`EMPLOYEE`** | `false` | `false` | Standard contributor; views authorized projects and own tasks, updates own task statuses, creates self-assigned `My Day` tasks, uses Employee Self-Service & Password Vault. | `/dashboard` (`my-tasks`, `my-day`, `projects`, `my-documents`, `my-onboarding`, `my-training`, `my-attendance`, `my-leaves`, `my-holidays`, `my-announcements`, `my-drive`, `passwords`, `profile`). |
| **`VIEWER`** | `false` | `false` | Read-only observer; strictly limited to projects where explicitly added as `ProjectMember`, plus read-only reports & My Drive. | `/dashboard` (`overview`, `projects`, `tasks` read-only, `reports`, `passwords`, `my-drive`). Blocked from `/dashboard/my-tasks` & `/dashboard/my-day`. |

### B. Admin Portal Role Presets (`/admin/hr-access`, `/admin/marketing-access`)
Defined in [`features/roles/services/portal-access.service.ts`](file:///Users/lalit-m4/arthovista/task-tracker/features/roles/services/portal-access.service.ts#L78-L197):
- **HR Custom Role Presets:** `HR_ADMIN` (all 31 `hr.*`), `HR_MANAGER` (23 `hr.*` + `users.view`, excluding system deletes/audit-heavy actions), `HR_EXECUTIVE` (12 operational `hr.*`).
- **Marketing Custom Role Presets:** `MARKETING_ADMIN` (all 12 `marketing.*`), `MARKETING_MANAGER` (11 `marketing.*`), `MARKETING_ANALYST` (5 read/export `marketing.*`).

### C. Finance Explicit Access Roles (`FinanceModuleAccess.financeRole`)
- `FINANCE_ADMIN` | `FINANCE_EXECUTIVE` | `FINANCE_VIEWER` (assigned in `/admin/finance-access`, completely independent of `Role.name`).

---

## 3. Complete Permission Catalog (`87` Keys in `lib/permissions-catalog.ts`)

- **`users` (5):** `users.view`, `users.create`, `users.edit`, `users.delete` *(AdminOnly)*, `users.manage_roles` *(AdminOnly)*
- **`projects` (5):** `projects.view`, `projects.create`, `projects.edit`, `projects.delete` *(AdminOnly)*, `projects.manage_members`
- **`tasks` (6):** `tasks.view`, `tasks.create`, `tasks.edit`, `tasks.delete`, `tasks.assign`, `tasks.update_status`
- **`analytics` (20):** `analytics.view`, `analytics.team_view`, `analytics.portal.view`, `analytics.overview.view`, `analytics.revenue.view`, `analytics.sales.view`, `analytics.marketing.view`, `analytics.employee.view`, `analytics.service.view`, `analytics.collections.view`, `analytics.operations.view`, `analytics.partner.view`, `analytics.reports.view`, `analytics.reports.export`, `analytics.reports.manage`, `analytics.schedules.view`, `analytics.schedules.manage`, `analytics.schedules.execute`, `analytics.goals.manage`, `analytics.settings.manage`
- **`settings` (2):** `settings.view`, `settings.manage` *(AdminOnly)*
- **`hr` (31):** `hr.view`, `hr.manage_employees`, `hr.manage_departments`, `hr.manage_teams`, `hr.documents.{view,upload,verify,archive,manage}`, `hr.offboarding.{view,create,manage,approve,complete}`, `hr.onboarding.{view,manage,assign,complete}`, `hr.training.{view,manage,assign,complete}`, `hr.attendance.{view,manage,enroll}`, `hr.leaves.{view,approve}`, `hr.holidays.manage`, `hr.announcements.manage`, `hr.reports.{view,export}`
- **`drive` (6):** `drive.portal.view`, `drive.clients.manage`, `drive.access.manage`, `drive.requests.review`, `drive.shared_drives.manage`, `drive.security.view`
- **`marketing` (12):** `marketing.portal.view`, `marketing.campaigns.{view,manage}`, `marketing.leads.{view,manage}`, `marketing.budget.{view,manage}`, `marketing.reports.{view,export}`, `marketing.integrations.manage`, `marketing.settings.manage`, `marketing.audit.view`

---

## 4. Role vs Module Permission Matrix

*(Legend: **Full** = Global workspace scope; **Dept/Team** = Restricted to own department/direct reports/member projects; **Own** = Self/owned records only; **Opt-in** = Requires explicit permission or `FinanceModuleAccess` grant; **No** = Denied).*

| Module | Role | View | Create | Edit | Delete | Approve / Administer |
|---|---|---|---|---|---|---|
| **Users Directory** (`/dashboard/users`, `/team`) | `ADMIN` | Full | Yes | Yes | Yes (non-Admin) | `manage_roles` |
| **Users Directory** | `MANAGER` | `users.view` | No* | No* | No | No |
| **Users Directory** | `TEAM_LEAD` | `users.view` | No | No | No | No |
| **Users Directory** | `EMPLOYEE` / `VIEWER` | Dept/Project peers | No | Own Profile only | No | No |
| **Roles & Portal Access** (`/dashboard/roles`, `/admin/*-access`) | `ADMIN` | Full | Yes | Yes | Custom roles only | Full (`requireAdmin`) |
| **Roles & Portal Access** | All Non-Admins | No (`403`) | No | No | No | No |
| **Projects** (`/dashboard/projects`) | `ADMIN` | Full | Yes | Yes | Yes | All members |
| **Projects** | `MANAGER` | Dept + Member | Yes (`projects.create`) | Yes (`projects.edit`) | No | `manage_members` |
| **Projects** | `TEAM_LEAD` | Member/Owned only | No* | No* | No | No |
| **Projects** | `EMPLOYEE` | Member/Assigned tasks | No | No | No | No |
| **Projects** | `VIEWER` | Member projects only | No | No | No | No |
| **Tasks & My Day** (`/dashboard/tasks`, `/my-day`) | `ADMIN` | Full | Yes | Yes | Yes | Assign + Any status |
| **Tasks & My Day** | `MANAGER` | Dept + Reports + Own | Yes | Yes | Yes (`tasks.delete`) | Assign + Status |
| **Tasks & My Day** | `TEAM_LEAD` | Projects + Reports + Own | Yes | Yes | Own/Self-assigned | Assign + Status |
| **Tasks & My Day** | `EMPLOYEE` | Own assigned/created | Self-assigned (`__personal__`) | Self-assigned only | Self-assigned only | Own status updates |
| **Tasks & My Day** | `VIEWER` | Member projects | No | No | No | No (`My Day` blocked) |
| **Password Vault** (`/dashboard/passwords`) | All Active Users (with TOTP) | Own/Shared vaults | Personal/Shared* | Per Vault role (`EDITOR`/`MANAGER`) | Owner/Creator | `MANAGER` shares/members |
| **My Drive** (`/dashboard/my-drive`) | All Active Users | Granted folders only | Request access | Per grant (`UPLOAD`/`EDIT`) | Per grant | Cancel own requests |
| **Drive Admin Portal** (`/admin/drive-management`) | `ADMIN` / `drive.*` holders | Per `drive.*` permission | Clients/Folders (`drive.clients.manage`) | Per permission | Clients/Folders | `drive.requests.review`, `drive.access.manage` |
| **HR Portal** (`/hr/**`) | `ADMIN` | **Full (via `resolveHrAuthorizationForUser` oversight)** *(contradicts `lib/rbac.ts:530` & UI copy)* | Full | Full | Full | Full |
| **HR Portal** (`/hr/**`) | Explicit `hr.*` role | `hr.view` + section `.view` | Per `hr.*` grant | Per `hr.*` grant | Per `hr.*` grant | `hr.leaves.approve`, `hr.onboarding.complete`, `hr.offboarding.approve/complete`, `hr.documents.verify` |
| **HR Portal** (`/hr/**`) | Standard `MANAGER`/`TEAM_LEAD`/`EMPLOYEE`/`VIEWER` | No (`403`) | No | No | No | No |
| **HR Self-Service** (`/dashboard/my-*`) | All Active Users | Own attendance/leaves/docs/onboarding/training | Apply leave, check-in/out, correction *(self-doc upload requires `hr.documents.upload`)* | Cancel own leave | No | `MANAGER` (or `directManagerReportIds > 0`) approves direct reports' leaves |
| **Finance Portal** (`/finance/**`) | `ADMIN` (`ADMIN_OVERSIGHT`) | Full | Full | Full | Cancel/Archive | Approve Contracts/Refunds, Verify Manual Payments, Release/Override Milestones |
| **Finance Portal** | `FINANCE_EXECUTIVE` | Full | Draft Schedules, Manual Payments, Links, Refund Req, Draft Contracts | Draft Schedules/Contracts only | Cancel links | Submit only (**cannot self-verify manual pay, self-approve contracts/refunds**) |
| **Finance Portal** | `FINANCE_VIEWER` | Read-only | No | No *(Bug: `sharePaymentLinkAction` allows share mutation)* | No | No |
| **Business Analytics & MIS** (`/analytics/**`) | `ADMIN` / `analytics.portal.view` | Per `analytics.*.view` + Finance check | Saved Reports, Goals, Schedules | Goals, Schedules | Cancel Goals/Schedules | Execute/Retry Schedules |
| **Marketing Portal** (`/marketing/**`) | `ADMIN` / `marketing.*` holders | Per `marketing.*.view` | Campaigns, Budgets, UTM, OAuth | Campaigns, Budgets | No | Trigger Ad Syncs |

---

## 5. Hierarchy, Department Isolation & Frontend vs Backend Enforcement

### Reporting & Role Hierarchy
- **Hierarchy:** `ADMIN` → `MANAGER` (department-level & `User.managerId` reports) → `TEAM_LEAD` (project-level & `User.teamLeadId` reports) → `EMPLOYEE` (self/task-level) → `VIEWER` (read-only project member).
- **Session Revocation (`tokenVersion`):** Deactivation, soft-delete, offboarding completion, password changes, and role updates in `updateTeamMemberService` increment `User.tokenVersion` and purge the 5s auth cache (`invalidateAuthCache(userId)`). *(Note: `assignUserPortalAccessService` / `revokeUserPortalAccessService` do not increment `tokenVersion`.)*

### Department Isolation Rules
- **Projects & Tasks:** `MANAGER` spans same-department projects (`project.departmentId === user.departmentId`) and direct reports (`managerId`). `TEAM_LEAD`, `EMPLOYEE`, and `VIEWER` do **not** get automatic department-wide project visibility (`lib/rbac.ts:569-587`).
- **Employee Detail Reads (`getUserByIdService`):** Non-Admin callers can only read users in the same `departmentId` or self (`features/team/services/team.service.ts:637-646`). *(Gap: `listUsersDirectoryService`, `createTeamMemberService`, and `updateTeamMemberService` lack department filtering for non-Admin `users.*` holders).*

### Frontend vs Backend Authorization Enforcement

| Layer | Mechanism | Enforcement Reality |
|---|---|---|
| **Edge Proxy (`proxy.ts`)** | `verifySessionToken` on `arthovista_session` cookie | Checks signature & expiry only (no DB check for `status`/`deletedAt`/`tokenVersion`); redirects to `/login`. **Note:** `/marketing/**` is omitted from `proxy.ts` matcher. |
| **Layout & Page Guards** | `DashboardLayout` (`isRouteAllowedForUser`), `HrLayoutGuard`, `FinanceLayoutGuard`, `AnalyticsLayoutGuard`, `MarketingLayoutGuard` | Enforces DB session & portal/section access on server render (`Hr`, `Finance`, `Analytics`, `Marketing`) or client wrapper (`Dashboard`). *(Known bugs: Finance 403 redirects to `/login`; unauthenticated `/marketing` crashes before redirect; `lib/auth-client.ts:14` `hasClientPermission` vs `lib/rbac.ts:530` `hasPermission` differ from `features/hr/lib/authorization.ts:111`).* |
| **Server Actions & API Routes** | `requireAuth()`, `requirePermission()`, `requireAdmin()`, `requireFinanceContext()`, `assertDriveFolderAccess()`, `requireHrContext()` | Authoritative backend boundary enforced on every mutation and API route (verified even if a user bypasses UI routing). |
