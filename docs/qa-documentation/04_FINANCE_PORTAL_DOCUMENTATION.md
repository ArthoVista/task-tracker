# 04 — Finance Portal Documentation (`task-tracker`)

## 1. Portal Overview & Entrypoints

The **Finance Portal** (`/finance/**`) manages client payment schedules, installments, manual payments, Razorpay payment links, payment transactions, webhook reconciliation, refunds, project payment-gated milestones, collection reminders (WhatsApp & Email), client contracts with PDF versioning, and finance reports.

- **Layout Guard:** [`app/finance/layout.tsx`](file:///Users/lalit-m4/arthovista/task-tracker/app/finance/layout.tsx) wraps all routes in `FinanceLayoutGuard` (`resolveOptionalFinanceContextForCurrentUser()` in [`features/finance/lib/authorization.ts`](file:///Users/lalit-m4/arthovista/task-tracker/features/finance/lib/authorization.ts)).
- **Entry Redirect:** [`app/finance/page.tsx`](file:///Users/lalit-m4/arthovista/task-tracker/app/finance/page.tsx) redirects `/finance` → `/finance/overview`.
- **Admin Delegation Console:** [`app/admin/finance-access/page.tsx`](file:///Users/lalit-m4/arthovista/task-tracker/app/admin/finance-access/page.tsx) (`ADMIN` only).

---

## 2. Access Control & Authorization Model

Unlike Workspace/HR/Drive/Marketing modules that rely on `RolePermission`, Finance uses a dedicated opt-in access table (**`FinanceModuleAccess`**) plus workspace configuration (**`FinanceProfile`**) in [`prisma/schema.prisma`](file:///Users/lalit-m4/arthovista/task-tracker/prisma/schema.prisma#L1297-L1335).

### Finance Roles & Capabilities (`features/finance/lib/authorization.ts`)

| Finance Role / Mode | Source | Capability Summary |
|---|---|---|
| **`ADMIN_OVERSIGHT`** | `user.isAdmin \|\| user.roleName === 'ADMIN'` (automatic) | Full access parity with `FINANCE_ADMIN`. |
| **`FINANCE_ADMIN`** | Explicit `FinanceModuleAccess` (`isActive: true`) | Full read/write across schedules, installments, payment links, manual payment verify/reject, refund approve/initiate, reconciliation resolve, milestone release/override, reminder rules/run, contracts approve/activate/terminate, settings, exports. |
| **`FINANCE_EXECUTIVE`** | Explicit `FinanceModuleAccess` (`isActive: true`) | Create/edit **`DRAFT`** schedules (`payment-schedule.service.ts:728-736`), record manual payments (cannot self-verify), create/share payment links, request refunds (cannot self-approve), log collection notes, create/submit contract drafts (cannot self-approve), export reports. |
| **`FINANCE_VIEWER`** | Explicit `FinanceModuleAccess` (`isActive: true`) | Read-only financial visibility across overview, schedules, installments, transactions, contracts (download), reports, collections. *(Known gap: `sharePaymentLinkAction` checks `finance.paymentLinks.view` — see `11_KNOWN_ISSUES_AND_QA_RISKS.md`).* |
| **Non-Admin Employee (Default)** | No `FinanceModuleAccess` record | `NO_FINANCE_ACCESS` — even if `loginRole === 'Finance'` (`authorization.ts:221-265`). |

**Known Authorization Bug:** On 403 `AuthError`, `resolveOptionalFinanceContextForCurrentUser()` returns `{ user: null, context: null }` (`authorization.ts:433-435`), causing `app/finance/layout.tsx:16-20` to redirect signed-in unauthorized users to `/login?next=/finance` instead of rendering the 403 restricted UI card.

---

## 3. Complete Page & Route Inventory

| Page / Route | Source File | Purpose | Key Features & Data Displayed |
|---|---|---|---|
| `/finance` | `app/finance/page.tsx` | Root redirect | Redirects to `/finance/overview`. |
| `/finance/overview` | `app/finance/overview/page.tsx` | Financial Dashboard | Real-DB summary KPIs: contracted/scheduled amounts, verified manual + captured gateway collections, pending/overdue receivables, refunds, reconciliation open count, recent payment activity. |
| `/finance/schedules` | `app/finance/schedules/page.tsx` | Payment Schedules | Create, edit, activate (`DRAFT -> ACTIVE`), and cancel schedules tied to `DriveClient` and optional `Project` & `assignedEmployeeId`. |
| `/finance/installments` | `app/finance/installments/page.tsx` | Installments & Manual Payments | Installment list (`PENDING`, `PARTIAL`, `PAID`, `OVERDUE`, `CANCELLED`), net paid calculation, record manual payment modal with optional Drive proof document, SoD verify/reject actions. |
| `/finance/payment-links` | `app/finance/payment-links/page.tsx` | Razorpay Payment Links | Create installment payment links (server computes remaining balance), view active/paid/expired/cancelled links, copy/record share channel, cancel link. |
| `/finance/transactions` | `app/finance/transactions/page.tsx` | Gateway Transactions | Razorpay transaction ledger (`PaymentTransaction`) with gateway status, payment source, captured timestamps, schedule/installment links. |
| `/finance/reconciliation` | `app/finance/reconciliation/page.tsx` | Reconciliation Queue | Anomaly detection (`MISSING_INTERNAL_TX`, `CURRENCY_MISMATCH`, `AMOUNT_MISMATCH`, `REFUND_DISCREPANCY`, stuck `AUTHORIZED`), live Razorpay sync/scan, resolve/dismiss workflow. |
| `/finance/refunds` | `app/finance/refunds/page.tsx` | Refunds Management | Request refund against captured transaction, 2-person approve/reject (`requestedById !== actorId`), initiate Razorpay gateway refund (`PROCESSING`/`PROCESSED`). |
| `/finance/milestones` | `app/finance/milestones/page.tsx` | Payment-Gated Milestones | Project milestones mapped to installments (`MilestoneInstallmentMap`), clearance rule evaluation, release/hold/override/revoke/complete actions, `MilestoneReleaseHistory`. |
| `/finance/collections` | `app/finance/collections/page.tsx` | Collections Workspace | Overdue & upcoming installment tracking, collection assignee management, client communication preferences (`optedOut`, `preferredChannel`). |
| `/finance/collections/reminders` | `app/finance/collections/reminders/page.tsx` | Reminder Rules & Jobs | Rules (`BEFORE_DUE`, `ON_DUE`, `AFTER_DUE`, `RECURRING_OVERDUE`), generated `FinanceReminderJob` queue, delivery logs (`FinanceReminderDelivery`), manual **Run Now** trigger (`runReminderSchedulerNowAction`). |
| `/finance/collections/settings` | `app/finance/collections/settings/page.tsx` | Collection Channel Settings | `FinanceReminderSettings`: quiet hours, retry limits, WhatsApp template approval status, sender configuration, last scheduler run diagnostics. |
| `/finance/collections/activity` | `app/finance/collections/activity/page.tsx` | Collection Activity Log | Timeline of calls, notes, email/WhatsApp reminder dispatches, and escalation records (`FinanceCollectionActivity`). |
| `/finance/contracts` | `app/finance/contracts/page.tsx` | Client Contracts & Templates | Contract template CRUD, contract draft creation/editing (`v1`, `v2`...), workflow transitions (`DRAFT -> PENDING_REVIEW -> APPROVED -> ACTIVE -> TERMINATED`), PDF generation & Drive archiving, schedule consistency mismatch check/resolution. |
| `/finance/reports` | `app/finance/reports/page.tsx` | Financial Reports | Collections, receivables aging, overdue, gateway vs manual breakdown, refunds summary; formula-safe CSV, Excel XML, and PDF exports (`features/finance/services/finance-export.service.ts`). |
| `/finance/settings` | `app/finance/settings/page.tsx` | Finance Profile Settings | Workspace currency (`INR`), locale (`en-IN`), timezone (`Asia/Kolkata`), payment terms (`Net 15 Days`), Razorpay connection health check. |
| `/admin/finance-access` | `app/admin/finance-access/page.tsx` | Finance Role Assignment | Grant, update (`FINANCE_ADMIN`, `FINANCE_EXECUTIVE`, `FINANCE_VIEWER`), and revoke `FinanceModuleAccess` (`requireAdmin()`). |
| `/finance/clients` | `features/finance/constants/navigation.ts:279-285` | **PLANNED** | Defined in navigation metadata as planned; clients are currently managed inside Drive Management (`DriveClient`). |

---

## 4. Deep Dive: Implemented Sub-Modules, Business Rules & Segregation of Duties

### A. Payment Schedules & Installments (`payment-schedule.service.ts`, `installment.service.ts`)
- **Templates:** `FULL_PAYMENT`, `TWO_INSTALLMENTS`, `THREE_INSTALLMENTS`, `CUSTOM`.
- **Precision Math:** All amounts are stored and calculated in **integer paise** (`payment-calculation.service.ts`) to eliminate floating-point rounding drift.
- **Edit Restrictions:**
  - `FINANCE_EXECUTIVE` can only edit `DRAFT` schedules (`payment-schedule.service.ts:728-736`).
  - Financial replanning (changing totals/installment splits) is blocked once verified or pending manual payments exist (`lines 793-798`).
- **Cancellation Rules (`lines 866-944`):**
  - Preserves already `PAID` installments, marks unpaid installments `CANCELLED`, auto-cancels pending `FinanceReminderJob` rows (`installment.service.ts:380-421`), and recalculates mapped milestones.
- **Net Paid Formula:** `netPaidPaise = verifiedManualPayments + capturedGatewayTransactions - processedRefunds`.

### B. Manual Payments (`manual-payment.service.ts`)
- **Over-Allocation Guard (`lines 126-151`):** Blocks recording a payment exceeding `scheduledPaise - (verifiedManual + pendingManual + capturedGateway - refunded)`.
- **Proof Upload:** Links optional `proofDocumentId -> DriveDocument`.
- **Segregation of Duties (`assertManualPaymentModerationAllowed`, `lines 255-272`):** The user who recorded the manual payment (`recordedById`) **cannot** verify or reject it.
- **Side Effects:** Verification or rejection automatically triggers installment, schedule, reminder cancellation, and milestone clearance recalculation.

### C. Payment Links & Razorpay Webhook (`payment-link.service.ts`, `razorpay-webhook.service.ts`)
- **Link Generation:** Blocks duplicate active links on the same installment (`assertPaymentLinkEligibility`), uses `idempotencyKey`, computes exact remaining balance on the server, creates Razorpay link via `razorpay.service.ts`, and records `deliveryAttemptsJson`.
- **Webhook Processing (`POST /api/webhooks/razorpay`):**
  1. Verifies `x-razorpay-signature` via Razorpay SDK `validateWebhookSignature(rawBody, sig, RAZORPAY_WEBHOOK_SECRET)`.
  2. Enforces idempotency via `PaymentWebhookEvent.eventId` (`x-razorpay-event-id` or SHA-256 of raw body) and unique `PaymentTransaction.razorpayPaymentId`.
  3. Processes `payment_link.paid`, `payment_link.partially_paid`, `payment_link.cancelled`, `payment_link.expired`, `payment.captured`, `payment.failed`, `refund.created`, `refund.processed`, `refund.failed`.
  4. Logs `PaymentReconciliationIssue` automatically for `MISSING_INTERNAL_TX`, `CURRENCY_MISMATCH`, `AMOUNT_MISMATCH`, or `REFUND_DISCREPANCY`.

### D. Refunds (`refund.service.ts`)
Three-step segregation-of-duties workflow:
1. **Request (`requestPaymentRefund`):** Status `REQUESTED`; blocks concurrent in-flight refunds and refunds exceeding remaining captured amount (`lines 55-106`).
2. **Moderate (`moderatePaymentRefund`):** Transitions to `APPROVED` or `REJECTED`; **blocks self-approval** (`requestedById === actorId` rejected at `lines 108-125`).
3. **Initiate (`initiateGatewayRefund`):** Calls Razorpay `gateway.payments.refund`, transitions to `PROCESSING` or `PROCESSED`, and triggers milestone clearance re-evaluation (`REFUND_REVERSAL_HOLD` if clearance drops below rule threshold).

### E. Project Milestones (`milestone-payment.service.ts`, `milestone-release.service.ts`)
- **Clearance Rules:** `NO_PAYMENT_REQUIRED`, `MIN_PERCENTAGE`, `MIN_AMOUNT`, `FULL_MAPPED_INSTALLMENTS` (requires mapped project `status === 'Active'` and net paid after refunds).
- **Actions:** `RELEASE`, `OVERRIDE` (requires min 5-char reason), `HOLD`, `REVOKE`, `COMPLETE`, `CANCEL` — protected against race conditions via atomic conditional `updateMany` (`milestone-release.service.ts:316-337`) and logged to `MilestoneReleaseHistory`.

### F. Collection Reminders & WhatsApp Webhook (`reminder-scheduler.service.ts`, `reminder-dispatch.service.ts`, `whatsapp.service.ts`)
- **Rules:** `BEFORE_DUE`, `ON_DUE`, `AFTER_DUE`, `RECURRING_OVERDUE`.
- **Idempotency & Locking:** Unique `[workspaceId, paymentInstallmentId, occurrenceKey, channel]` prevents duplicate jobs; dispatch acquires atomic `workerToken` + `lockedAt` (5-min stale threshold).
- **Pre-Dispatch Checks:** Skips/blocks if installment paid/cancelled, disputed, `ClientCommunicationPreference.optedOut === true`, outside quiet hours, missing E.164 phone or email, or WhatsApp template unapproved.
- **WhatsApp Webhook (`GET/POST /api/webhooks/whatsapp`):** `GET` answers Meta challenge (`WHATSAPP_WEBHOOK_VERIFY_TOKEN`); `POST` verifies `x-hub-signature-256` (`WHATSAPP_APP_SECRET`) and applies monotonic rank updates (`SENDING < ACCEPTED < SENT < DELIVERED < READ < FAILED`).
- **Cron Status (`GET/POST /api/cron/finance-reminders`):** Authentication (`CRON_SECRET`) is active, **but scheduled execution is PAUSED** (commented out for Vercel Hobby deployment; returns `{ ok: true, paused: true, status: 'PAUSED' }`). Manual trigger in UI (`runReminderSchedulerNowAction`) works.

### G. Contracts (`contract.service.ts`, `contract-document.service.ts`, `contract-approval.service.ts`)
- **Versioning:** Creating a draft saves `v1` (`FinanceContractVersion`); editing increments `currentVersionNumber`; PDFs generated in pure Node (`buildMinimalPdfBuffer`) and optionally stored in `LOCAL_PRIVATE` Drive `/Contracts`.
- **Download Endpoint:** `GET /api/finance/contracts/[id]/document?version=N` enforces `finance.contracts.download` and logs `AuditLog`.
- **Approval Separation of Duties:** Creator cannot approve (`createdById === actorUserId` blocked at `contract-approval.service.ts:71-76`) or reject (`lines 96-101`, min 5-char reason).
- **Schedule Consistency Check:** Detects amount/schedule mismatches between linked `FinanceContract` and `PaymentSchedule` (`evaluateContractScheduleConsistency`) and allows resolution (`resolveContractScheduleMismatch`).
- **Digital Signature Status:** **NOT FOUND** — PDFs explicitly stamp `NOT DIGITALLY SIGNED UNLESS EXECUTED EXTERNALLY` (`contract-document.service.ts:204`).

---

## 5. Features Explicitly NOT Implemented in Finance Portal

| Requested / Expected Concept | Codebase Verification Status | Evidence |
|---|---|---|
| **Expense Management** (expense entry, categories, expense approvals, receipts, expense reports) | **NOT FOUND** | Zero Prisma models, routes, server actions, or components in `prisma/schema.prisma`, `app/finance/**`, `features/finance/**`. |
| **GST / Tax Invoice PDF** (invoice numbering, HSN/SAC, CGST/SGST/IGST calculations, tax invoice PDFs) | **NOT FOUND** | `buildMinimalPdfBuffer` (`contract-document.service.ts:79`) generates Contract PDFs and Finance summary report PDFs only; no tax invoice models or invoice numbering logic exist. |
| **Contract E-Signature** | **NOT FOUND** | PDF watermark/footer explicitly declares external execution required (`contract-document.service.ts:204`). |
| **Automated Reminder Cron** | **PAUSED / DISABLED** | `app/api/cron/finance-reminders/route.ts:43-70` is commented out for Vercel Hobby limits; manual scheduler run works. |
