# 02 — Admin Panel Documentation (`task-tracker`)

## 1. Overview of Administrative Surfaces

Administrative functionality spans two areas:
1. **Core Governance in `/dashboard/*`:** Users Directory (`/dashboard/users`), Roles & Permissions Matrix (`/dashboard/roles`), Audit Logs (`/dashboard/audit-logs`), Workspace Settings (`/dashboard/settings`).
2. **Dedicated Admin Access & Operations Consoles in `/admin/*`:**
   - `/admin/finance-access` — Finance Portal role delegation (`FinanceModuleAccess`)
   - `/admin/hr-access` — HR Portal role & preset delegation (`HR_ADMIN`, `HR_MANAGER`, `HR_EXECUTIVE`)
   - `/admin/marketing-access` — Marketing Portal role & preset delegation (`MARKETING_ADMIN`, `MARKETING_MANAGER`, `MARKETING_ANALYST`)
   - `/admin/drive-management/**` — Complete Client Drive, Permissions, Requests, Shared Drives & Security Admin Portal *(covered in detail in `06_OTHER_MODULES_DOCUMENTATION.md`)*.

---

## 2. Core Admin & Governance Pages

### A. User Management (`/dashboard/users`)
- **Purpose:** Full user directory, account creation, role assignment, profile/reporting updates, deactivation, and dependency-safe soft deletion.
- **Source Files:** `app/dashboard/users/page.tsx`, `features/users/components/{UsersClient.tsx,UserFormModal.tsx,UserDetailsDrawer.tsx,UserLifecycleModals.tsx}`, `features/team/{actions/team.actions.ts,services/team.service.ts}`.
- **Allowed Roles:** `ADMIN`; non-admin holders of `users.create | users.edit | users.manage_roles | users.delete` (`lib/auth-client.ts:76-78`).
- **Data Displayed:** Paginated users table (`listUsersDirectoryAction`), search, department/role/status filters, active/inactive badge, onboarding status, direct manager & team lead, employee code.
- **Form Fields & Validation (Create / Edit):**
  - `name` (required), `email` (unique email), `password` (create/reset, hashed with `scrypt`), `roleId` (role assignment restricted by `users.manage_roles`), `departmentId`, `teamId`, `managerId`, `teamLeadId`, `loginRole`, `roleTitle`, `employeeCode`, `employmentType`, `phone`, `location`, `joinedDate`, `status` (`ACTIVE`/`INACTIVE`), optional `onboardingTemplateId` (requires `hr.onboarding.assign | manage`, triggers atomic `EmployeeOnboarding` creation).
- **Available Actions & Business Rules:**
  - Inline Role Dropdown (`assignUserRoleAction`): Updates `User.roleId`, writes `AuditLog`.
  - Deactivate (`updateTeamMemberAction` `status: 'INACTIVE'`): Increments `User.tokenVersion`, invalidates auth cache, blocks self-deactivation and deactivation of the last active `ADMIN`.
  - Soft Delete (`deleteTeamMemberAction` → **`requireAdmin()` only**): Runs `getUserLifecycleDependenciesAction` (checks owned projects, tasks, led teams, headed depts, Finance/Drive/Vault memberships), optionally reassigns owned projects/tasks, sets `deletedAt`, revokes `tokenVersion`.
- **Known Gaps:** `UsersClient.tsx:136-140` lets `users.delete` holders open the page UI even though `deleteTeamMemberAction` requires `requireAdmin()`. `createTeamMemberService`/`updateTeamMemberService`/`listUsersDirectoryService` do not scope non-admin callers to their own `departmentId` (unlike `getUserByIdService`).

### B. Roles & Permissions Matrix (`/dashboard/roles`)
- **Purpose:** Manage system roles (`ADMIN`, `MANAGER`, `TEAM_LEAD`, `EMPLOYEE`, `VIEWER`) and custom roles across all 87 `Permission` keys.
- **Source Files:** `app/dashboard/roles/page.tsx`, `features/roles/{components/RolesClient.tsx,actions/roles.actions.ts,services/role.service.ts}`.
- **Allowed Roles:** Strictly **`ADMIN`** (`isRouteAllowedForUser` returns `false` for non-admins; actions call `requireAdmin()`).
- **Actions & Rules:**
  - Create custom role (`createRoleAction`, `isSystem: false`), update role metadata/permissions (`updateRolePermissionsAction`), delete custom roles (`deleteRoleAction` — blocks `isSystem: true` and roles still assigned to users).
  - Admin-only keys (`users.delete`, `users.manage_roles`, `projects.delete`, `settings.manage`) cannot be removed from `ADMIN` or arbitrarily stripped.
- **Known Bug:** `updateRolePermissionsService` (`features/roles/services/role.service.ts:147-150`) unconditionally spreads `...DEFAULT_ADMIN_PERMISSION_KEYS` whenever editing the `ADMIN` role, silently overwriting any attempt to toggle off `marketing.*`, `drive.*`, or `analytics.*` permissions on `ADMIN`.

### C. Audit Logs (`/dashboard/audit-logs`)
- **Purpose:** Inspect immutable system security and governance event history.
- **Source Files:** `app/dashboard/audit-logs/page.tsx`, `features/audit/components/AuditLogsClient.tsx` *(or `features/providers` / `lib/audit.ts`)*.
- **Allowed Roles:** Strictly **`ADMIN`** (`requireAdmin()`, `isRouteAllowedForUser` returns `false` for non-admins).
- **Database Model:** `AuditLog` (stores `actorId`, snapshot `actorName/Email/Role`, `action`, `targetType`, `targetId`, `targetLabel`, sanitized JSON `metadata`, `createdAt`).

### D. Workspace Settings (`/dashboard/settings`)
- **Purpose:** Configure global workspace metadata, notification policy toggles, and UI density defaults.
- **Source Files:** `app/dashboard/settings/page.tsx`, `features/settings/components/SettingsClient.tsx`, `features/providers/actions/workspace.actions.ts`.
- **Allowed Roles:** View with `settings.view`; Mutate with `settings.manage` (`ADMIN` by default).
- **Database Model:** `WorkspaceSettings` (`id: "default"` singleton).

---

## 3. Dedicated Portal Access Admin Consoles (`/admin/*-access`)

All three consoles share [`AdminDashboardShellLayout.tsx`](file:///Users/lalit-m4/arthovista/task-tracker/app/admin/_components/AdminDashboardShellLayout.tsx) and strictly enforce `requireAdmin()`.

### A. Finance Access Management (`/admin/finance-access`)
- **Source Files:** `app/admin/finance-access/page.tsx`, `features/finance/{components/FinanceAccessAdminClient.tsx,actions/finance-access.actions.ts,services/finance-access.service.ts}`.
- **Database Model:** `FinanceModuleAccess` (`[workspaceId, userId]` unique).
- **Available Actions:**
  - Grant Finance access to any `ACTIVE` non-deleted workspace user with `financeRole`: `FINANCE_ADMIN`, `FINANCE_EXECUTIVE`, or `FINANCE_VIEWER` + optional `notes`.
  - Change Finance role (`FINANCE_ADMIN` ↔ `FINANCE_EXECUTIVE` ↔ `FINANCE_VIEWER`).
  - Revoke Finance access (`isActive: false`, stamps `revokedAt`, preserves audit trail in `AuditLog` with `targetType: 'FINANCE_ACCESS'`).

### B. HR Access Management (`/admin/hr-access`)
- **Source Files:** `app/admin/hr-access/page.tsx`, `features/roles/{components/PortalRoleAccessAdminClient.tsx,actions/portal-access.actions.ts,services/portal-access.service.ts}`.
- **Features:**
  - Assign preset HR roles (`HR_ADMIN`, `HR_MANAGER`, `HR_EXECUTIVE`) or custom roles holding `hr.*` keys to active users.
  - Edit granular `hr.*` permission matrix per role (`updateRolePermissionsAction`).
  - Revoke portal access (`revokeUserPortalAccessAction`) and inspect HR access audit log feed.
- **Known Issues:**
  1. `revokeUserPortalAccessService` (`portal-access.service.ts:615-626`) resets `user.roleId` unconditionally to base `EMPLOYEE` (stripping any `MANAGER`, `TEAM_LEAD`, or Marketing role privileges) and does not increment `tokenVersion`.
  2. UI banner (`PortalRoleAccessAdminClient.tsx:376`) claims Admins receive no HR access by default, contradicting `features/hr/lib/authorization.ts:111-116` which grants `ADMIN` all 31 `hr.*` permissions on `/hr/**`.

### C. Marketing Access Management (`/admin/marketing-access`)
- **Source Files:** `app/admin/marketing-access/page.tsx`, `PortalRoleAccessAdminClient.tsx` (`domain="marketing"`).
- **Features:**
  - Assign preset Marketing roles (`MARKETING_ADMIN`, `MARKETING_MANAGER`, `MARKETING_ANALYST`) or custom roles.
  - Edit granular `marketing.*` permission matrix and review grant/revoke audit feed.
- **Known Issue:** Same `revokeUserPortalAccessService` reset-to-`EMPLOYEE` side effect, plus `updateRolePermissionsService` reverts attempts to disable `marketing.*` on the `ADMIN` system role.
