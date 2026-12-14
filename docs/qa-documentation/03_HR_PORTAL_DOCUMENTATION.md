# 03 — HR Portal & Employee Self-Service Documentation (`task-tracker`)

## 1. Scope & Authorization

The **HR Module** spans three interfaces:
1. **HR Admin/Operations Portal (`/hr/**` — 19 routes):** Wrapped by `HrLayoutGuard` (`app/hr/layout.tsx`), requiring `resolveHrAuthorizationForUser()` (`hr.view`).
2. **Employee Self-Service (`/dashboard/my-*` — 8 routes):** Open to all authenticated active workspace users (scoped strictly to `actor.id`), with certain self-service triggers (`canUserUploadSelfDocument`, `isDirectManagerUser`).
3. **CRM → HRMS Integration APIs (`/api/integrations/hrms/**` — 8 HTTP endpoints):** HMAC-SHA256 authenticated server-to-server bridge for `arthoVista_Crm`.

**Admin Access Note:** `lib/rbac.ts:530` (`hasPermission`) intentionally withholds `hr.*` from `DEFAULT_ADMIN_PERMISSION_KEYS`, **however** `features/hr/lib/authorization.ts:111-116` (`resolveHrAuthorizationForUser`) currently auto-grants all 31 `HR_PERMISSION_SET` permissions inside `/hr/**` when `user.isAdmin || user.roleName === 'ADMIN'`.

---

## 2. Sub-Modules Implemented

### A. Employee Management (`/hr`, `/hr/employees`, `/hr/departments`, `/hr/teams`, `/hr/settings`)
- **HR Overview (`/hr`):** 5 KPI cards, department headcount breakdown, employment type/status stats, 6 recent hires.
- **Employee Directory (`/hr/employees`, `HrEmployeesClient.tsx`):**
  - Filters: Search, Department, Team, Role, Employment Type, Status (`ALL | ACTIVE | INACTIVE | DELETED`).
  - Dependency Summary Modal (`getEmployeeDependencySummaryAction`): Lists owned projects, project memberships, open/completed tasks, led teams, headed departments, Finance access, Drive permissions, Vault memberships before deactivation/deletion.
  - Edit HR Profile Modal (`hr.manage_employees`): Updates `employeeCode` (`/^[A-Z0-9_-]*$/`), `employmentType`, `roleTitle`, `phone`, `departmentId`, `teamId`, `onboardingStatus`, `location`, `managerId`, `teamLeadId`.
  - Lifecycle Actions: Deactivate / Soft Delete (transactional reassignment of projects/tasks), Activate, Restore, Revoke Sessions (`tokenVersion++` + `invalidateAuthCache`).
- **Departments (`/hr/departments`, `hr.manage_departments`):** Create/Edit (`name`, `description`, `headId`, `isActive`). Safe Delete blocks deleting `Admin` department and requires `reassignDepartmentId` when dependents exist.
- **Teams (`/hr/teams`, `hr.manage_teams`):** Create/Edit (`name`, `description`, `departmentId`, `leadId`, `isActive`). `validateTeamLeadCandidate` requires `ACTIVE` non-deleted user in the same department, not already leading/assigned to another team. Safe Delete requires same-department `reassignTeamId` if members exist.
- **HR Settings (`/hr/settings`):** Configures `hrEmployeeCodePrefix`, `hrDefaultEmploymentType`, `hrRequireReassignmentOnDeactivate`.

### B. Employee Onboarding (`/hr/onboarding`, `/hr/onboarding/[id]`, `/hr/onboarding/templates`, `/dashboard/my-onboarding`)
- **Automated Template Seeding (`onboarding.service.ts`):** Lazily creates 5 preset templates (`General Employee`, `Engineering & Product`, `HR Operations`, `Finance & Accounting`, `Sales & Marketing`) spanning **22 items** across **4 phases**: `BEFORE_JOINING`, `FIRST_DAY`, `FIRST_WEEK`, `FIRST_MONTH`, with owners (`EMPLOYEE | MANAGER | HR | IT`).
- **Automated vs Manual Steps:**
  - **Automated:** Passing `onboardingTemplateId` during user creation (`createTeamMemberService`, requires `hr.onboarding.assign | manage`) atomically creates `EmployeeOnboarding` + all phase items inside the same DB transaction.
  - **Manual:** HR initiates onboarding in `/hr/onboarding` (selecting `employeeId`, `templateId`, `joiningDate`, `hrOwnerId`, `managerId`, `hrNotes`), assigns/tracks owner tasks, sends reminder sweeps, or places record `ON_HOLD` (`holdReason`).
- **Completion Gate (`updateOnboardingRecordStatus`):** Cannot transition to `COMPLETED` until all `isMandatory` items are `COMPLETED` or `SKIPPED` **and** at least 1 `OnboardingAcknowledgement` exists (`employee` clicks policy acknowledgement on `/dashboard/my-onboarding`). Completion updates `User.onboardingStatus = 'COMPLETED'`.

### C. Employee Documents & Verification (`/hr/documents`, `/hr/documents/[employeeId]`, `/dashboard/my-documents`, `/api/hr/documents/[id]`)
- **Categories (15 `EmployeeDocumentCategory` values):** `IDENTITY_PROOF`, `PAN_CARD`, `PASSPORT`, `OFFER_LETTER`, `APPOINTMENT_LETTER`, `NDA_EMPLOYMENT_AGREEMENT`, `EDUCATION_CERTIFICATES`, `EXPERIENCE_RELIEVING_LETTERS`, `BANK_ACCOUNT_PROOF`, `TAX_DECLARATION`, `SALARY_SLIPS`, `APPRAISAL_LETTERS`, `TRAINING_CERTIFICATE`, `EXIT_CLEARANCE`, `OTHER`.
- **File Security & Versioning:** Files stored outside `public/` under `DRIVE_PRIVATE_STORAGE_DIR` as opaque UUIDs (max 25 MB; `.pdf/.doc/.docx/.xls/.xlsx/.jpg/.jpeg/.png/.webp`), verified on upload and download (`GET /api/hr/documents/[id]`) via SHA-256 checksums + path-traversal checks. Retains `EmployeeDocumentVersion` history, expiry status (`EXPIRED`, `EXPIRING_7D`, `EXPIRING_30D`, `VALID`), expiry reminder notifications, and soft-archive/restore.
- **Verification Statuses:** `PENDING` → `VERIFIED` | `REJECTED` | `RENEWAL_REQUIRED` (`hr.documents.verify`).
- **Visibility & Self-Service Paradox:** `HR_AND_EMPLOYEE` vs `HR_ONLY`. Standard `EMPLOYEE` roles lack `hr.documents.upload`, so `canUserUploadSelfDocument` returns `false` on `/dashboard/my-documents` (`"Self-upload disabled by role policy"`) unless explicitly granted `hr.documents.upload`.

### D. Biometric & Geofenced Attendance (`/hr/attendance`, `/hr/attendance/enroll/[employeeId]`, `/hr/face-registration`, `/dashboard/my-attendance`, `/dashboard/my-face-registration`)
- **Face Recognition Runtime:** 14 `face-api.js` model manifests/weights (~26.5 MB) live in `public/models/`. Browser loads `face-api.js` library at runtime from `cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.14/dist/face-api.js` (`useFaceApiModels.ts:52-95` — `/public/face-api` does not exist locally).
- **Biometric Enrollment (`biometric.service.ts`):** Captures up to 5 L2-normalized 128-D descriptors, encrypted at rest with AES-256-GCM (`biometricCrypto.ts`, fails closed in production if key missing) + private JPEG/PNG magic-byte snapshot (`biometricStorage.ts`, never returned in DTOs).
  - **Known Bugs:** (1) `enrollEmployeeBiometrics()` never calls `assertBiometricConsentAccepted()` and silently sets `consentAccepted: true`; (2) `/dashboard/my-face-registration` redirects non-HR users to `/dashboard/my-attendance`, and `MyAttendancePage.tsx:473` comments out the Biometric Privacy & Consent withdrawal card.
- **Geofencing & Matching (`haversine.ts`, `faceMatcher.ts`, `antiSpoofing.ts`):** Both Check-In (`attendance.service.ts:472`) and Check-Out (`:652`) enforce `HrmsPolicySettings.officeRadiusMeters` (default `60m`) when `enforceGeofence` is enabled. Euclidean descriptor match uses `faceMatchThreshold` (default `0.48`, configurable `0.30-0.75`); `ClientAntiSpoofDetector` tracks inter-frame jitter and latency telemetry.
- **Check-In / Check-Out Rules (`attendance.service.ts:74-100`):**
  - Blocks duplicate check-in (`409`) and `ON_LEAVE` days (`409`).
  - Lateness: compares timezone-parsed check-in against `shiftStartTime + graceMinutes` → `LATE` (`lateByMinutes > 0`) or `PRESENT` (notifies manager/HR).
  - Worked Hours on Check-Out: `< 3.75h` → `ABSENT`; `>= 3.75h && < 7.9h` → `HALF_DAY`; `>= 7.9h` → keeps `LATE` if late, else `PRESENT`. Computes `overtimeMinutes` beyond `workingHoursPerDay * 60` (`8h`).
- **Corrections & Admin Marking:** Employees submit correction requests (`reason` 5–500 chars); HR/attendance managers approve/reject (`hr.attendance.manage`, self-review blocked `403`) inside a transaction using atomic `status: 'PENDING'` claim + status/worked-hours recalculation. Admins can manually mark `PRESENT | ABSENT | HALF_DAY | LATE | ON_LEAVE | HOLIDAY | WEEKEND`.

### E. Leave Management (`/hr/leaves`, `/dashboard/my-leaves`)
- **Leave Types & Default Yearly Quotas (`LeaveBalance`):** `CL` (Casual, `12`), `SL` (Sick, `8`), `EL` (Earned, `15`), `COMP_OFF` (`0`), `LOP` (`0`, unbounded unpaid). Editable per employee/year via `LeaveQuotaModal` (`hr.leaves.approve`).
- **Working Day Calculation (`leave.service.ts`):** Excludes configured `weeklyOffDays` (Sat/Sun default) and non-optional `Holiday` dates; splits cross-year requests per calendar year; enforces single working day for `isHalfDay`; blocks overlapping `PENDING`/`APPROVED` dates.
- **Approval Hierarchy:**
  - **Direct Managers (`User.managerId === actor.id`):** View & approve/reject direct reports via `getManagerTeamLeavesAction` / `reviewDirectReportLeaveAction` on `/dashboard/my-leaves`.
  - **HR Approvers (`hr.leaves.approve`):** Review workspace-wide requests on `/hr/leaves`. Self-approval is always blocked.
- **Balance & Attendance Sync:** Pending requests increment `pending*` reservation. Atomic approval (`status: 'PENDING'` claim) deducts `used*`, writes `ON_LEAVE` `AttendanceRecord` rows **only** where no `checkInTime` exists.
- **Cancellation:** Employee can cancel `PENDING`, or future `APPROVED` (`fromDateKey > todayKey`); HR (`hr.leaves.approve`) can cancel past/started leaves (`allowHrOverride`). Refunds `used*`.

### F. Holidays, Events, Announcements & HR Reports (`/hr/{holidays,events,announcements,reports}`, `/dashboard/my-{holidays,announcements}`)
- **Holidays & Events:** Workspace `Holiday` (`PUBLIC|COMPANY|OPTIONAL|RESTRICTED`) and `CompanyEvent` (`MEETING|WORKSHOP|CELEBRATION|TRAINING|TOWN_HALL|OTHER`). *(Note: `/hr/holidays` & `/hr/events` pages gate RSC load with `hr.view` only, while mutations enforce `hr.holidays.manage`.)*
- **Announcements:** Target `roleName` (`ALL|EMPLOYEE|TEAM_LEAD|MANAGER|ADMIN`) + optional `departmentId`, priority (`NORMAL|IMPORTANT|URGENT`), pin, expiry, archive, per-user `HrAnnouncementRead`.
- **HR Reports (`/hr/reports`, `hr.reports.view | export`):** Monthly attendance, leave summary, and holiday tabs with formula-safe CSV and Excel (`.xls`) exports (`AuditLog` logged on export).

### G. Training & Certificates (`/hr/training/**`, `/dashboard/my-training`)
- Create courses (`TRN-xxx`), batch assign to `EMPLOYEES`, `DEPARTMENT`, or `TEAM`, track due dates/overdue counts.
- Auto-issues `TrainingCertificate` (`CERT-YYYY-xxxx`, optional `renewalDays` expiry) when: self-paced hits 100% (`!hasAssessment`), assessment passes (`score >= passingScore ?? 70`), or HR/trainer marks `COMPLETED`.
- **Known Honor-System Bug:** `MyTrainingClient.tsx:350-361` & `training.service.ts:928-1013` allow employees to type their own numeric score (`0-100`, default `'85'`) in the modal and immediately auto-issue a certificate with no quiz questions or reviewer gate.

### H. Offboarding & Access Revocation (`/hr/offboarding`, `/hr/offboarding/[id]`)
- Initiates exit case (`OFF-YYYY-xxx`, `RESIGNATION | TERMINATION | CONTRACT_END | OTHER`) with 12 default checklist items (`IT|HR|FINANCE|MANAGER|EMPLOYEE`) and 3 mandatory `OffboardingApproval` gates (`HR`, `MANAGER`, `FINANCE`, gated by `hr.offboarding.approve`, self-approval blocked).
- **Handover Engine:** Reassigns `Project.ownerId`, `ProjectMember`, open `Task.assigneeId`, `User.managerId` reports, and `Team.leadId`.
- **Completion (`hr.offboarding.complete`):** Requires all mandatory tasks `COMPLETED|SKIPPED` and all 3 approvals `APPROVED` (or `overrideUsed: true` + >=10-char `overrideReason`). Transactionally sets `User.status = 'INACTIVE'`, `offboardedAt`, increments `tokenVersion`, clears dept/team head links, revokes `FinanceModuleAccess`, `DriveFolderPermission`, shared Vault access (`VaultMember`, `VaultKeyEnvelope`, `VaultDevice`), and purges `EmployeeBiometric` + private biometric snapshots (`BIOMETRIC_RETENTION_PURGED`).

---

## 3. CRM → HRMS Integration (`/api/integrations/hrms/**`)

- **Authentication (`features/hr/hrms/services/integration/crm-auth.ts`):** Validates `HRMS_INTEGRATION_SECRET` (>=16 chars), `x-hrms-service-key === 'CRM'`, `x-hrms-timestamp` (`<= 60s` drift), and 64-char hex HMAC-SHA256 `x-hrms-signature` over `${timestampMs}\n${METHOD}\n${pathname}\n${sha256(bodyText)}` via `timingSafeEqual`.
  - **Limitations:** No nonce/`jti` replay protection inside the 60s window; `pathname` excludes query params from signature; `CRM-INTEGRATION-CONTRACT.md` omits `x-hrms-timestamp` header docs.
- **Actor Resolution (`crm-sync.service.ts`):** Matches email or auto-creates `EMPLOYEE` user in target dept (never grants `ADMIN` or `hr.*`), excludes biometric payloads.
- **8 Active Endpoints:** `employees/sync`, `attendance`, `attendance/check-in`, `attendance/check-out`, `attendance/correction`, `leaves` (apply/cancel with `allowHrOverride: false`), `holidays-events`, `announcements`.

---

## 4. Explicit Verification: Payroll & Performance Modules

| Feature Area | Classification | Codebase Evidence |
|---|---|---|
| **Payroll Processing & Salary Structure (CTC, pay components, bank payouts)** | **NOT FOUND** | Zero models, routes, services, or UI exist in `prisma/schema.prisma`, `app/hr/**`, `features/hr/**`. |
| **Automated Payslips & Statutory/Tax Deductions** | **NOT FOUND** | `SALARY_SLIPS` exists only as an `EmployeeDocumentCategory` enum value (`prisma/schema.prisma:2023`) for manual HR/employee file uploads; `reports.service.ts` only counts `lopDays` without monetary computation. |
| **Performance Management, Reviews, OKRs & Appraisals** | **NOT FOUND** | Zero models or review workflows exist; `APPRAISAL_LETTERS` exists only as an `EmployeeDocumentCategory` enum value (`prisma/schema.prisma:2024`) for manual file uploads. |
| **Full & Final Settlement (FnF) Calculations** | **NOT FOUND** (Manual Checklist Item Only) | Static default offboarding checklist task `"Full & Final Settlement & Pay Slip"` (`features/hr/constants/navigation.ts:630-635`) + `FINANCE` `OffboardingApproval` gate only; zero settlement calculation engine exists. |
