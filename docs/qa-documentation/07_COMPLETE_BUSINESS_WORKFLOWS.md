# 07 — Complete Business Workflows & State Transitions (`task-tracker`)

---

## 1. Employee Onboarding Workflow

- **Trigger:** Admin creates user with an onboarding template (`createTeamMemberService`), OR HR initiates onboarding in `/hr/onboarding`.
- **Initiating Role:** `ADMIN` (via `/dashboard/users` with `hr.onboarding.assign | manage`) or HR (`hr.onboarding.assign | manage`).
- **Status Transitions:** `EmployeeOnboarding.status`: `NOT_STARTED` → `IN_PROGRESS` | `ON_HOLD` → `COMPLETED`. Item status: `PENDING` → `IN_PROGRESS` | `COMPLETED` | `SKIPPED`.
- **Completion Conditions:** Every `isMandatory` checklist item must be `COMPLETED` or `SKIPPED`, AND `OnboardingAcknowledgement` must contain at least one signed policy acknowledgement from the employee. Completion updates `User.onboardingStatus = 'COMPLETED'`.

```mermaid
flowchart LR
    T["Admin creates user w/ template<br/>OR HR initiates in /hr/onboarding"] --> C["Create EmployeeOnboarding<br/>+ 4-Phase Items (status: NOT_STARTED)"]
    C --> E["Employee (/dashboard/my-onboarding):<br/>Acknowledge Policy + Complete EMPLOYEE Items"]
    C --> M["Manager / IT / HR:<br/>Complete Assigned Phase Items"]
    E --> Check{"All isMandatory items COMPLETED|SKIPPED<br/>AND Policy Acknowledged?"}
    M --> Check
    Check -- "No" --> Hold["Continue / Put ON_HOLD (holdReason required)"]
    Check -- "Yes (hr.onboarding.complete)" --> Done["Status = COMPLETED<br/>User.onboardingStatus = COMPLETED"]
```

---

## 2. Task & `My Day` Lifecycle Workflow

- **Trigger:** Admin/Manager/Team Lead creates task (`ADMIN_ASSIGNED`), OR Employee/Lead creates daily task in `/dashboard/my-day` (`SELF_ASSIGNED` in auto-created `__personal__` project).
- **Status Transitions:** Any transition among `Todo`, `In Progress`, `In Review`, `Completed`, `Blocked` (`updateTaskStatusSchema` imposes no strict edge lock).
- **Side Effects & Validation:**
  - `VIEWER` blocked on all mutations.
  - `EMPLOYEE` cannot edit details/delete `ADMIN_ASSIGNED` tasks (`canEditTaskDetails`), can only update status/comments/attachments on own tasks, and can carry forward unfinished `SELF_ASSIGNED` tasks (`carryForwardTasksAction` stamps `carriedForwardFromId`).
  - Moving to `Completed` sets `completedAt = now` + notifies (`TASK_COMPLETED`); moving out clears `completedAt` + notifies (`TASK_REOPENED`). All actions write `TaskHistory` + `AuditLog`.

```mermaid
flowchart LR
    Start["Create Task<br/>(ADMIN_ASSIGNED or SELF_ASSIGNED)"] --> Todo["Todo"]
    Todo <--> Prog["In Progress"]
    Prog <--> Rev["In Review"]
    Todo <--> Blk["Blocked"]
    Prog <--> Blk
    Rev --> Done["Completed<br/>(completedAt = now, Notify TASK_COMPLETED)"]
    Done -- "Reopened" --> Prog
    Todo -- "End of Day (SELF_ASSIGNED)" --> CF["Carry Forward Action<br/>Clone w/ carriedForwardFromId & new plannedDate"]
```

---

## 3. Attendance Check-In, Check-Out & Correction Workflow

- **Trigger:** Employee opens `/dashboard/my-attendance` (or CRM calls `/api/integrations/hrms/attendance/check-in`).
- **Check-In Steps:**
  1. Check no existing record for `dateKey` (`409` duplicate) and day status ≠ `ON_LEAVE` (`409`).
  2. Verify GPS coordinates via Haversine (`policy.officeRadiusMeters`, default `60m`, if `enforceGeofence`).
  3. Verify 128-D face descriptor Euclidean distance against AES-256-GCM `EmployeeBiometric` (default threshold `0.48`) + liveness jitter if biometric enabled.
  4. Compare timezone check-in time vs `shiftStartTime + graceMinutes` → `PRESENT` or `LATE` (`lateByMinutes > 0`, notifies Manager/HR).
- **Check-Out Steps:** Verify geofence (`validateAndVerifyGeofence`) + face (if required) → calculate `workedHours` & `overtimeMinutes`: `< 3.75h` → `ABSENT`; `3.75h–<7.9h` → `HALF_DAY`; `>= 7.9h` → preserves `LATE` or marks `PRESENT`.
- **Correction Flow:** Employee submits `AttendanceCorrectionRequest` (`PENDING`, reason 5–500 chars) → Manager/HR with `hr.attendance.manage` (not self) atomically claims `PENDING` row → `APPROVED` (recalculates `workedHours` & `status`) or `REJECTED`.

```mermaid
flowchart TD
    CI["Employee Check-In (UI or CRM API)"] --> Guard{"Already checked in<br/>or ON_LEAVE?"}
    Guard -- "Yes" --> Err409["409 Conflict"]
    Guard -- "No" --> Geo{"Geofence + Biometric<br/>Check (if enabled)"}
    Geo -- "Fail" --> Err403["400 / 403 Rejected"]
    Geo -- "Pass" --> Shift{"Check-in > shiftStart + grace?"}
    Shift -- "Yes" --> Late["Record status = LATE<br/>Notify Manager & HR"]
    Shift -- "No" --> Pres["Record status = PRESENT"]
    Late & Pres --> CO["Employee Check-Out (Geofence re-verified)"]
    CO --> Hours{"workedHours?"}
    Hours -- "< 3.75h" --> Abs["ABSENT"]
    Hours -- "3.75h to <7.9h" --> Half["HALF_DAY"]
    Hours -- ">= 7.9h" --> Keep["PRESENT (or keep LATE)"]
    Half & Abs & Keep --> Corr["Employee Correction Request (PENDING)"]
    Corr --> Rev{"HR/Manager Review<br/>(hr.attendance.manage, non-self)"}
    Rev -- "Approve" --> Recalc["Update Times & Recalculate Status"]
    Rev -- "Reject" --> Rej["correctionStatus = REJECTED"]
```

---

## 4. Leave Application & Approval Lifecycle

- **Trigger:** Employee submits leave in `/dashboard/my-leaves` (or CRM `/api/integrations/hrms/leaves`).
- **Validation:** `fromDateKey <= toDateKey`, single working day if `isHalfDay`, excludes `weeklyOffDays` & non-optional `Holiday` dates, checks overlap with `PENDING`/`APPROVED`, validates per-year quota (`CL/SL/EL/COMP_OFF`; `LOP` unbounded), splits cross-year dates cleanly. Increments `pending*` balance.
- **Approval:** Direct Manager (`User.managerId === actor.id` on `/dashboard/my-leaves`) OR HR (`hr.leaves.approve` on `/hr/leaves`) — self-approval blocked. Atomic `$transaction` claims `status = 'PENDING'`, re-verifies quota, deducts `used*`, and writes `ON_LEAVE` `AttendanceRecord` only for dates without an existing `checkInTime`.
- **Rejection / Cancellation:** Returns reserved `pending*` (or refunds `used*` if `APPROVED`). Employee self-cancel only allowed for `PENDING` or future `APPROVED` (`fromDateKey > todayKey`); HR can override past leaves.

```mermaid
flowchart LR
    Apply["Employee Applies Leave<br/>(Excludes Holidays & Weekly Offs)"] --> Bal{"Quota & Overlap Check"}
    Bal -- "Fail" --> Deny["400/409 Validation Error"]
    Bal -- "Pass" --> Pend["LeaveRequest = PENDING<br/>Increment pending* Balance"]
    Pend --> Act{"Actor Action"}
    Act -- "Employee Cancel" --> Canc1["CANCELLED (pending* released)"]
    Act -- "Manager/HR Reject" --> Rej["REJECTED (pending* released)"]
    Act -- "Manager/HR Approve (non-self)" --> App["Atomic Claim PENDING -> APPROVED<br/>Deduct used*, Mark ON_LEAVE where no checkInTime"]
    App -- "Cancel (Future or HR Override)" --> Canc2["CANCELLED (used* refunded)"]
```

---

## 5. Employee Offboarding & Access Revocation Workflow

- **Trigger:** HR (`hr.offboarding.create`) initiates exit case (`OFF-YYYY-xxx`, `RESIGNATION | TERMINATION | CONTRACT_END | OTHER`) in `/hr/offboarding`.
- **Steps:** Generates 12 checklist tasks + 3 `OffboardingApproval` gates (`HR`, `MANAGER`, `FINANCE`). Owner/HR executes project/task/report/team handovers. Non-self `hr.offboarding.approve` users approve all 3 gates.
- **Completion (`hr.offboarding.complete`):** Requires mandatory tasks `COMPLETED|SKIPPED` and all 3 gates `APPROVED` (or `overrideUsed: true` with >=10-char `overrideReason`). Atomically sets `User.status = 'INACTIVE'`, `offboardedAt`, bumps `tokenVersion`, clears dept/team head links, revokes Finance, Drive, Shared Vault access, and purges biometric descriptors & snapshots.

```mermaid
flowchart LR
    Init["HR Initiates Case<br/>(status: INITIATED)"] --> Tasks["Complete 12 Checklist Tasks<br/>& Handover Projects/Tasks/Team"]
    Tasks --> Gates["3 Mandatory Approvals (non-self):<br/>HR + MANAGER + FINANCE"]
    Gates --> Ready{"All mandatory tasks done<br/>& 3 approvals APPROVED<br/>(or Override >=10 chars)?"}
    Ready -- "Yes (hr.offboarding.complete)" --> Revoke["Status = COMPLETED<br/>User INACTIVE, tokenVersion++, Revoke Finance/Drive/Vault, Purge Biometrics"]
```

---

## 6. Finance Contract, Payment, Refund & Milestone Workflows

### A. Contract Lifecycle & Schedule Alignment
`DRAFT` (`createContractDraft`, `v1`) → `SUBMIT` → `PENDING_REVIEW` → `APPROVE` *(SoD: `createdById !== actorId`)* → `APPROVED` → `ACTIVATE` → `ACTIVE` → `TERMINATE` → `TERMINATED` / `ARCHIVE`. Reject returns `PENDING_REVIEW` → `DRAFT` (min 5-char reason). Mismatches with `PaymentSchedule` flagged until resolved.

### B. Payment Link, Manual Payment, Refund & Milestone Clearance
```mermaid
flowchart TD
    Sched["PaymentSchedule DRAFT -> ACTIVE"] --> Inst["PaymentInstallment (integer paise)"]
    Inst --> PayMethod{"Collection Channel"}
    PayMethod -- "Manual Payment" --> Man["ManualPaymentRecord (PENDING)"]
    Man --> SoD1{"2-Person Verify<br/>(recordedById != actorId)"}
    PayMethod -- "Razorpay Link + Webhook" --> Rzp["FinancePaymentLink -> PaymentTransaction<br/>(Idempotent PaymentWebhookEvent)"]
    SoD1 & Rzp --> Recalc["Recalculate netPaidPaise<br/>Auto-cancel Pending Reminders if PAID"]
    Recalc --> Mile["Evaluate Milestone Clearance<br/>(NO_PAYMENT | MIN_% | MIN_AMT | FULL)"]
    Mile -- "Met & Project Active" --> Rel["Release Milestone (Atomic updateMany)"]
    Rzp --> RefReq["Refund Request (REQUESTED)"]
    RefReq --> RefApp{"Approve Refund<br/>(requestedById != actorId)"}
    RefApp -- "Initiate Gateway" --> RefDone["Razorpay Refund PROCESSED"]
    RefDone -- "Clearance Drops Below Rule" --> Hold["Auto REFUND_REVERSAL_HOLD on Milestone"]
```

---

## 7. Drive Access Request & Password Vault TOTP/Share Workflows

### A. Drive Access Request Lifecycle
Employee requests folder access in `/dashboard/my-drive/requests` (`PENDING`, one pending per user+folder) → Employee may `CANCEL` (`PENDING -> CANCELLED`), or Reviewer (`drive.requests.review`) validates `DriveSecurityPolicy` → `APPROVED` (atomic `updateMany`, upserts `DriveFolderPermission`, syncs Google Drive permission) or `REJECTED`.

### B. Zero-Knowledge Password Vault Unlock & Sharing
```mermaid
flowchart LR
    Init["initializeVaultAction<br/>(Argon2id + scrypt proof)"] --> Enr["Challenge: ENROLL_OTP"]
    Enr --> Verify1["Verify 6-digit TOTP<br/>Issue 10 Recovery Codes"]
    Verify1 --> Ack["ENROLL_ACK -> Issue Unlock Cookie<br/>(mfaVerified: true)"]
    Unlock["Subsequent Login: Verify Proof<br/>(Lockout @ 5/8/11 fails)"] --> Chal["LOGIN_OTP Challenge"]
    Chal --> Verify2["Verify TOTP (replay check)<br/>or Recovery Code"]
    Verify2 --> Ack
    Ack --> Share{"Create Share"}
    Share -- "INTERNAL" --> Int["RSA-OAEP Wrap per Recipient<br/>(VIEW | COPY | EDIT)"]
    Share -- "EXTERNAL" --> Ext["Encrypted Snapshot + sha256(token)<br/>Decryption Key in #fragment only"]
```
