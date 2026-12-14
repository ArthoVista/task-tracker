# 08 — Database & API Reference (`task-tracker`)

## 1. Database Overview (`prisma/schema.prisma`)

- **Database Engine:** PostgreSQL via Prisma ORM (`^6.19.3`).
- **Totals Verified:** **111 Prisma Models** and **31 Enums** (`prisma/schema.prisma`, 3,357 lines).
- **Migrations Present (`prisma/migrations/`):** `20261210161500_hrms_migration`, `20261210170000_hrms_phase_b_hardening`.
- **Workspace Partitioning:** Most multi-tenant/domain tables carry `workspaceId String @default("default")` (note several Drive actions and the Marketing attribution webhook still hardcode `'default'`).

---

## 2. Complete Prisma Model & Relationship Inventory (111 Models, 31 Enums)

### A. Core Organization, Users & RBAC (6 Models)
| Model | Key Fields & Status | Foreign Keys & Relationships | Unique Constraints |
|---|---|---|---|
| `Department` | `name`, `description`, `isActive` | `headId -> User?` (`SetNull`); has many `Team`, `User`, `Project`, `AnalyticsGoal`, `HrAnnouncement` | `name` |
| `Team` | `name`, `isActive` | `departmentId -> Department` (`Cascade`), `leadId -> User?` (`SetNull`); has many `User` | `[departmentId, name]` |
| `Role` | `name`, `isSystem`, `isAdmin` | Has many `RolePermission`, `User`, `OnboardingTemplate`, `TrainingCourse` | `name` |
| `Permission` | `key`, `resource`, `action`, `isAdminOnly` | Has many `RolePermission` | `key` |
| `RolePermission` | `assignedAt` | `roleId -> Role` (`Cascade`), `permissionId -> Permission` (`Cascade`) | `[roleId, permissionId]` |
| `User` | `email`, `passwordHash`, `loginRole`, `employeeCode`, `employmentType`, `onboardingStatus`, `status` (`ACTIVE`/`INACTIVE`), `offboardedAt`, `deletedAt`, `tokenVersion`, `joinedDate` | `roleId -> Role` (`Restrict`), `departmentId -> Department` (`Restrict`), `teamId -> Team?` (`SetNull`), self-relations `managerId -> User?`, `teamLeadId -> User?` (`SetNull`) | `email`, `[workspaceId, employeeCode]` |

### B. Projects, Tasks & Workspace Notes (8 Models)
| Model | Key Fields & Status | Foreign Keys & Relationships | Unique Constraints |
|---|---|---|---|
| `Project` | `name`, `code`, `status` (`Active`/`Planning`/`On Hold`/`Completed`), `startDate`, `deadline` | `ownerId -> User` (`Restrict`), `departmentId -> Department` (`Restrict`); has many `ProjectMember`, `Task`, `ProjectMilestone`, `FinanceContract` | `code` |
| `ProjectMember` | `projectRole` (`MEMBER`), `assignedAt` | `projectId -> Project` (`Cascade`), `userId -> User` (`Cascade`) | `[projectId, userId]` |
| `Task` | `title`, `code`, `priority`, `status` (`Todo`/`In Progress`/`In Review`/`Completed`/`Blocked`), `taskSource` (`ADMIN_ASSIGNED`/`SELF_ASSIGNED`), `plannedDate`, `carriedForwardFromId`, `completedAt` | `projectId -> Project` (`Cascade`), `assignedById -> User` (`Restrict`), `assigneeId -> User` (`Restrict`); has many `TaskAttachment`, `TaskComment`, `TaskHistory` | `code` |
| `TaskAttachment` | `name`, `size`, `mimeType`, `hasFile`, `fileData` (`Bytes?`), `uploadedAt` | `taskId -> Task` (`Cascade`), `uploadedById -> User?` (`SetNull`) | — |
| `TaskComment` | `text`, `kind` (`admin_note`), `createdAt` | `taskId -> Task` (`Cascade`), `authorId -> User` (`Cascade`), `targetUserId -> User?` (`SetNull`) | — |
| `TaskCommentReply` | `text`, `createdAt` | `commentId -> TaskComment` (`Cascade`), `authorId -> User` (`Cascade`) | — |
| `TaskHistory` | `action`, `timestamp` | `taskId -> Task` (`Cascade`), `actorId -> User` (`Cascade`) | — |
| `WorkspaceNote` | `title`, `content`, `pinned`, optional `projectId`/`taskId`/`mentionedUserId` | `authorId -> User` (`Cascade`) | — |

### C. Notifications, Settings & Audit (5 Models, 4 Enums)
- **Enums:** `NotificationCategory` (`GENERAL|TASKS|PROJECTS|HR|DRIVE|ANALYTICS|FINANCE|SECURITY|SYSTEM`), `NotificationSeverity` (`INFO|SUCCESS|WARNING|URGENT`), `NotificationChannel` (`IN_APP|EMAIL|WHATSAPP`), `NotificationPreferenceScope` (`GLOBAL|CATEGORY|EVENT`).
- **`Notification`**: `userId -> User`, `actorId -> User?`, `category`, `severity`, `read`, `readAt`, `archivedAt`.
- **`UserNotificationPreference`**: `userId -> User`, `preferenceScope`, `category`, `eventType`, channel booleans (`inAppEnabled`, `emailEnabled`, `whatsAppEnabled`); unique `[workspaceId, userId, preferenceScope, category, eventType]`.
- **`NotificationTemplate`**: `key`, `category`, `channel`, `isActive`; unique `[workspaceId, key]`.
- **`WorkspaceSettings`**: Singleton `id: "default"`; global workspace & notification toggles.
- **`AuditLog`**: `actorId -> User?` (`SetNull`), snapshot `actorName/Email/Role`, `action`, `targetType`, `targetId`, `targetLabel`, `metadata`, `createdAt`.

### D. Password Manager, Zero-Knowledge Vault & TOTP MFA (16 Models)
- `PasswordEntry` (legacy pre-ZK entries, `migratedAt`, `userId -> User`)
- `VaultAccount` (unique `userId`, Argon2id params, `unlockProofHash`, `failedAttempts`, `lockedUntil`)
- `Vault` (`type`: `PERSONAL|SHARED`, `isPersonal`, `isArchived`, `createdById -> User`)
- `VaultMember` (`vaultId`, `userId`, `role`: `VIEWER|EDITOR|MANAGER`; unique `[vaultId, userId]`)
- `VaultKeyEnvelope` (`vaultId`, `userId`, `keyVersion`, RSA-OAEP wrapped vault key; unique `[vaultId, userId, keyVersion]`)
- `VaultItem` (`vaultId`, `createdById`, `itemType`, encrypted payload, `favorite`, soft-delete `deletedAt`; unique `[vaultId, legacySourceId]`)
- `VaultAuditEvent` (`vaultId?`, `actorId?`, `eventType`, `createdAt`)
- `VaultMigrationState` (unique `userId`, `status`: `PENDING|IN_PROGRESS|COMPLETED|FAILED`)
- `VaultShare` (`vaultId`, `sourceItemId?`, `createdById`, unique `shareTokenHash`, `kind`: `INTERNAL|EXTERNAL`, `permission`: `VIEW|COPY|EDIT`, `oneTimeAccess`, `accessCount`, `revokedAt`, `expiresAt`)
- `VaultShareRecipient` (`shareId`, `userId`, wrapped item key; unique `[shareId, userId]`)
- `VaultItemVersion` (`itemId`, `createdById`, `versionNumber`, encrypted snapshot)
- `VaultRecoveryKey` (`userId`, `keyHash`, `usedAt`, `revokedAt`)
- `VaultDevice` (`userId`, unique `deviceToken`, `lastActiveAt`, `revokedAt`)
- `UserTotpSecurity` (unique `userId`, AES-256-GCM encrypted TOTP secret, `isEnabled`, `lastAcceptedTimeStep`, `lockedUntil`)
- `UserTotpRecoveryCode` (`totpSecurityId`, `userId`, `codeHash`, `usedAt`)
- `VaultTotpChallenge` (`userId`, unique `challengeTokenHash`, `purpose`, `expiresAt`, `consumedAt`)

### E. Drive Management & Google Workspace Sync (12 Models)
- `DriveClient` (`code` unique, `name`, `status`: `ACTIVE|ARCHIVED`, `syncStatus`, `ownerId -> User?`)
- `DriveFolder` (`clientId`, `parentId?`, `googleFolderId` unique, `[clientId, path]` unique, `mappingStatus`, `syncStatus`, `isArchived`)
- `DriveDocument` (`clientId`, `folderId`, `googleFileId` unique, `storageProvider`: `LOCAL_PRIVATE|GOOGLE_DRIVE`, `syncStatus`, `isArchived`)
- `DriveDocumentVersion` (`documentId`, `versionNumber`, unique `[documentId, versionNumber]`)
- `DriveSharedDrive` (`googleDriveId` unique, `ownerId?`, `syncStatus`)
- `DriveFolderPermission` (`clientId`, `folderId`, `userId`, `inheritChildren`, `googleSyncStatus`, `revokedAt`, `expiresAt`; unique `[folderId, userId]`)
- `DriveAccessRequest` (`requesterId`, `clientId`, `folderId`, `status`: `PENDING|APPROVED|REJECTED|CANCELLED|EXPIRED`, `reviewedById?`)
- `DriveActivityLog` (`actorId?`, `clientId?`, `folderId?`, `documentId?`, `action`, `success`)
- `DriveSecurityFinding` (`severity`, `status`: `OPEN|RESOLVED|DISMISSED`, `resolvedById?`)
- `DriveSecurityPolicy` (`workspaceId` unique, external share & expiry guardrails)
- `DriveGoogleIntegration` (`workspaceId` unique, `authMethod`, `status`, encrypted OAuth/Service Account credentials, `tokenExpiresAt`)
- `DriveSyncJobLog` (`resourceType`, `operation`, `direction`, `status`, `startedAt`, `finishedAt`)

### F. Finance, Payments, Milestones, Collections & Contracts (23 Models)
- Access & Settings: `FinanceProfile` (`workspaceId` unique, `razorpayStatus`, `remindersEnabled`), `FinanceModuleAccess` (`[workspaceId, userId]` unique, `financeRole`, `isActive`, `revokedAt`)
- Schedules & Installments: `PaymentSchedule` (`scheduleReference` unique, `clientId`, `projectId?`, `assignedEmployeeId?`, `templateType`, `status`), `PaymentInstallment` (`installmentReference` unique, `[paymentScheduleId, sequenceNumber]` unique, `status`)
- Payments & Gateway: `ManualPaymentRecord` (`paymentReference` unique, `proofDocumentId?`, `recordedById`, `verifiedById?`, `verificationStatus`), `FinancePaymentLink` (`internalReference`, `idempotencyKey`, `razorpayPaymentLinkId` all unique), `PaymentTransaction` (`internalReference`, `razorpayPaymentId` unique, `gatewayStatus`), `PaymentWebhookEvent` (`eventId` unique, `signatureVerified`, `processingStatus`), `PaymentRefund` (`refundReference`, `razorpayRefundId` unique, `status`, `requestedById`, `approvedById?`, `initiatedById?`), `PaymentReconciliationIssue` (`issueReference` unique, `issueType`, `severity`, `status`)
- Milestones: `ProjectMilestone` (`milestoneReference` unique, `[projectId, sequenceNumber]` unique, `clearanceRule`, `status`, `releaseState`), `MilestoneInstallmentMap` (`[milestoneId, paymentInstallmentId]` unique), `MilestoneReleaseHistory` (`milestoneId`, `projectId`, `actionType`)
- Collections & Reminders: `FinanceReminderSettings` (`workspaceId` unique, `whatsappTemplateApprovalStatus`), `ClientCommunicationPreference` (`clientId` unique, `preferredChannel`, `optedOut`), `FinanceReminderRule` (`triggerType`, `isEnabled`), `FinanceReminderJob` (`jobReference` unique, `[workspaceId, paymentInstallmentId, occurrenceKey, channel]` unique, `status`, `lockedAt`), `FinanceReminderDelivery` (`reminderJobId`, `channel`, `status`), `FinanceCollectionActivity` (`clientId`, `activityType`)
- Contracts: `FinanceContractTemplate` (`contractType`, `isActive`), `FinanceContract` (`contractReference` unique, `clientId`, `projectId?`, `paymentScheduleId?`, `templateId?`, `driveDocumentId?`, `status`, `archivedAt`), `FinanceContractVersion` (`[contractId, versionNumber]` unique), `FinanceContractHistory` (`contractId`, `actionType`, `previousStatus`, `newStatus`)

### G. HR Employee Documents, Offboarding, Onboarding & Training (18 Models, 13 Enums)
- **Employee Documents:** `EmployeeDocument` (`category`: `EmployeeDocumentCategory`, `verificationStatus`: `PENDING|VERIFIED|REJECTED|RENEWAL_REQUIRED`, `visibility`: `HR_AND_EMPLOYEE|HR_ONLY`, `archivedAt`, `expiryDate`), `EmployeeDocumentVersion` (`[documentId, versionNumber]` unique)
- **Offboarding:** `OffboardingChecklistTemplate` (`[workspaceId, name]` unique, `exitType`), `OffboardingChecklistTemplateItem`, `OffboardingCase` (`[workspaceId, caseNumber]` unique, `status`: `INITIATED|IN_PROGRESS|PENDING_APPROVAL|COMPLETED|CANCELLED`), `OffboardingTask` (`PENDING|IN_PROGRESS|COMPLETED|SKIPPED`), `OffboardingApproval` (`[caseId, approvalType]` unique; `HR|MANAGER|FINANCE`), `OffboardingHistory`
- **Onboarding:** `OnboardingTemplate`, `OnboardingTemplateItem` (`phase`: `BEFORE_JOINING|FIRST_DAY|FIRST_WEEK|FIRST_MONTH`, `ownerType`: `EMPLOYEE|MANAGER|HR|IT`), `EmployeeOnboarding` (`[workspaceId, onboardingCode]` unique, `status`: `NOT_STARTED|IN_PROGRESS|COMPLETED|ON_HOLD`), `EmployeeOnboardingItem` (`PENDING|IN_PROGRESS|COMPLETED|SKIPPED`), `OnboardingAcknowledgement` (`[onboardingId, policyKey]` unique)
- **Training:** `TrainingCourse` (`[workspaceId, courseCode]` unique), `TrainingAssignment` (`[courseId, employeeId]` unique, `NOT_STARTED|IN_PROGRESS|COMPLETED|FAILED`), `TrainingProgress`, `TrainingAssessment`, `TrainingCertificate` (`assignmentId` unique, `[workspaceId, certificateNumber]` unique)

### H. Business Analytics & MIS (6 Models)
- `AnalyticsSavedReport`, `AnalyticsGoal`, `AnalyticsGoalHistory`, `AnalyticsScheduledReport` (`status`: `ACTIVE|PAUSED|CANCELLED|COMPLETED`), `AnalyticsScheduledReportRecipient`, `AnalyticsReportExecution` (`[scheduleId, executionKey]` unique)

### I. Marketing & Campaign Management (7 Models, 6 Enums)
- **Enums:** `MarketingPlatform`, `MarketingCampaignStatus`, `MarketingAccountStatus`, `MarketingSyncStatus`, `MarketingAttributionModel`, `MarketingLeadStage`
- **Models:** `MarketingPlatformAccount` (`[workspaceId, platform, externalAccountId]` unique), `MarketingCampaign` (`[workspaceId, code]` unique), `MarketingCampaignMetric` (`[workspaceId, campaignId, metricDate, sourceType, adExternalId]` unique), `MarketingAttribution` (`[workspaceId, externalLeadId, attributionModel]` unique), `MarketingSyncLog` (`[workspaceId, idempotencyKey]` unique), `MarketingBudget` (`[workspaceId, campaignId, periodMonth]` unique), `MarketingActivityLog`

### J. HRMS: Attendance, Biometrics, Leaves, Holidays, Events & Announcements (10 Models, 8 Enums)
- **Enums:** `AttendanceStatus` (`PRESENT|LATE|HALF_DAY|ABSENT|ON_LEAVE|HOLIDAY|WEEKEND`), `AttendanceCheckInMethod` (`BIOMETRIC|GEO_ONLY|MANUAL|ADMIN_MARKED`), `AttendanceCorrectionStatus` (`NONE|PENDING|APPROVED|REJECTED`), `LeaveType` (`CL|SL|EL|LOP|COMP_OFF`), `LeaveStatus` (`PENDING|APPROVED|REJECTED|CANCELLED`), `HolidayType`, `CompanyEventType`, `HrAnnouncementPriority`
- **Models:** `HrmsPolicySettings` (`workspaceId` unique), `EmployeeBiometric` (`userId` unique, face descriptors + consent), `AttendanceRecord` (`[workspaceId, userId, dateKey]` unique), `AttendanceCorrectionRequest`, `LeaveBalance` (`[workspaceId, userId, year]` unique), `LeaveRequest`, `Holiday` (`[workspaceId, dateKey, name]` unique), `CompanyEvent`, `HrAnnouncement`, `HrAnnouncementRead` (`[announcementId, userId]` unique)

---

## 3. Complete HTTP API Endpoint Reference (`app/api/**/route.ts` — 22 Endpoints)

*(Note: Most UI mutations and reads use Next.js Server Actions across 101 files in `features/**/actions/`. HTTP API routes below cover authentication, binary file streaming, external webhooks, OAuth callbacks, cron jobs, and CRM service-to-service integration.)*

| Method | Endpoint | Purpose | Auth | Authorized Roles | Request | Response / Side Effects |
|---|---|---|---|---|---|---|
| `POST` | `/api/auth/login` | Credential sign-in without Server Action Flight re-render | Public + rate-limit (`8`/acct, `30`/IP per 10m) | Any `ACTIVE` non-deleted user | `{ email, password, role? }` | `200` `{ ok, data: { user } }` + sets `arthovista_session` HTTP-only cookie; `400`/`401`. Audits `AUTH_LOGIN`. |
| `GET, POST` | `/api/cron/analytics-reports` | Scheduled MIS report runner (**PAUSED** for Vercel Hobby) | `Bearer CRON_SECRET` (`timingSafeEqual`) | System Cron | Header `Authorization` | `200` `{ ok: true, paused: true, status: 'PAUSED' }`, `401`, `503`. |
| `GET, POST` | `/api/cron/finance-reminders` | Scheduled finance reminder runner (**PAUSED** for Vercel Hobby) | `Bearer CRON_SECRET` (`timingSafeEqual`) | System Cron | Header `Authorization` | `200` `{ ok: true, paused: true, status: 'PAUSED' }`, `401`, `503`. |
| `GET` | `/api/drive/documents/[id]` | Preview/download Drive file (`LOCAL_PRIVATE` or `GOOGLE_DRIVE`) | Session + `assertDriveFolderAccess` | Folder `VIEW` / `DOWNLOAD` grant holders / Admin | `?mode=preview\|download&versionId=` | `200` binary stream (`nosniff`); `401`/`403`/`404`/`422`. Logs `DriveActivityLog`. |
| `GET` | `/api/drive/google/callback` | Google Drive OAuth2 callback | Session + `requireAdmin()` | `ADMIN` only | `?code=&state=&error=` | `307` redirect to `/admin/drive-management/shared-drives`; saves encrypted tokens in `DriveGoogleIntegration`. |
| `GET` | `/api/finance/contracts/[id]/document` | Download contract PDF (`vN` or current) | Session + `requireFinanceContext` | `finance.contracts.download` | `?version=` | `200` `application/pdf`; `401`/`403`/`404`. Audits download. |
| `GET` | `/api/hr/documents/[id]` | Stream private HR employee document with SHA-256 verification | Session + `canUserReadEmployeeDocument` | Self (if `HR_AND_EMPLOYEE`) or `hr.documents.view` | `?mode=preview\|download&versionId=` | `200` binary stream; `401`/`403`/`404`/`422`. Logs `AuditLog`. |
| `GET, POST` | `/api/integrations/hrms/announcements` | CRM proxy: list targeted HR announcements (`GET`) or mark read (`POST`) | HMAC-SHA256 (`x-hrms-service-key: CRM`, `x-hrms-timestamp` <=60s, `x-hrms-signature`) | CRM Service (`HRMS_INTEGRATION_SECRET`) | `GET`: `?email=&name=&crmRole=`; `POST`: `{ email, announcementId }` | `200` `{ ok: true, data }`; `400`/`401`/`403`/`503`. Updates `HrAnnouncementRead`. |
| `GET` | `/api/integrations/hrms/attendance` | CRM proxy: today attendance, history, calendar, policy, biometrics | HMAC-SHA256 (`verifyHrmsIntegrationRequest`) | CRM Service | `?email=&monthKey=&fromDateKey=&toDateKey=&page=&pageSize=` | `200` `{ ok: true, data }`; `401`/`403`/`503`. |
| `POST` | `/api/integrations/hrms/attendance/check-in` | CRM proxy: mark attendance check-in (geo/face/liveness) | HMAC-SHA256 | CRM Service | `{ email, latitude?, longitude?, descriptor?, livenessTelemetry?, notes? }` | `200` `{ ok: true, data: AttendanceRecord }`; `400`/`401`/`403`/`503`. |
| `POST` | `/api/integrations/hrms/attendance/check-out` | CRM proxy: mark attendance check-out | HMAC-SHA256 | CRM Service | `{ email, latitude?, longitude?, descriptor?, notes? }` | `200` `{ ok: true, data: AttendanceRecord }`; `400`/`401`/`403`/`503`. |
| `POST` | `/api/integrations/hrms/attendance/correction` | CRM proxy: submit attendance correction request | HMAC-SHA256 | CRM Service | `{ email, attendanceId, requestedCheckInTime?, requestedCheckOutTime?, reason }` | `200` `{ ok: true, data: AttendanceCorrectionRequest }`; `400`/`401`/`403`/`503`. |
| `GET, POST` | `/api/integrations/hrms/employees/sync` | CRM proxy: list HRMS employees (`GET`) or provision/sync CRM users (`POST`, max 200) | HMAC-SHA256 | CRM Service | Single `{ email, name, crmRole?, departmentName?, phone?, status? }` or `{ employees: [...] }` | `200` `{ ok: true, data }`; auto-creates `EMPLOYEE` in target department (never grants Admin/HR). |
| `GET` | `/api/integrations/hrms/holidays-events` | CRM proxy: workspace holidays & company events | HMAC-SHA256 | CRM Service | `?email=&year=` | `200` `{ ok: true, data: { year, todayDateKey, holidays, events } }`. |
| `GET, POST` | `/api/integrations/hrms/leaves` | CRM proxy: get balances/requests (`GET`), apply or cancel leave (`POST`) | HMAC-SHA256 | CRM Service | `POST`: `{ action?: 'apply'\|'cancel', email, leaveId?, leaveType?, fromDateKey?, toDateKey?, isHalfDay?, reason? }` | `200` `{ ok: true, data }`; enforces self-only cancel (`allowHrOverride: false`). |
| `POST` | `/api/marketing/attribution/ingest` | Upsert UTM `MarketingAttribution` & match campaign | `Bearer MARKETING_ATTRIBUTION_WEBHOOK_SECRET` | External CRM / Webhooks | `upsertAttributionSchema` JSON | `200` `{ ok: true, data: { id, campaignId } }`; `400`/`401`/`503`. *(Hardcodes `workspaceId: 'default'`)* |
| `GET` | `/api/marketing/google-ads/callback` | Google Ads OAuth2 callback & customer ID discovery | Session + `marketing.integrations.manage` + signed `state` | Authorized Marketing user | `?code=&state=&error=` | `307` redirect to `/marketing/google-ads`; stores AES-256-GCM tokens. |
| `GET` | `/api/marketing/meta-ads/callback` | Meta Ads OAuth2 callback & ad account discovery | Session + `marketing.integrations.manage` + signed `state` | Authorized Marketing user | `?code=&state=&error=` | `307` redirect to `/marketing/meta-ads`; stores AES-256-GCM tokens. |
| `POST` | `/api/tasks/[id]/attachments` | Upload task attachment (`multipart/form-data` or base64 JSON) | Session + `addTaskAttachmentAction` | Task-scoped non-`VIEWER` | `FormData(file)` or JSON `{ name, size, mimeType, dataBase64 }` | `201` `{ ok: true, data: Task }`; stores bytes in `TaskAttachment`, writes `TaskHistory` & `AuditLog`. |
| `GET` | `/api/tasks/[id]/attachments/[attachmentId]` | Stream task attachment binary | Session + `canAccessTask` | Authorized task viewer | `?mode=preview\|download` | `200` binary stream; `401`/`403`/`404`. Audits access. |
| `POST` | `/api/webhooks/razorpay` | Idempotent Razorpay payment/link/refund webhook processor | `x-razorpay-signature` (`validateWebhookSignature`) | Razorpay Gateway | Raw JSON webhook event + `x-razorpay-event-id?` | `200` `{ ok: true, status: 'PROCESSED'\|'IGNORED_DUPLICATE'\|'UNHANDLED_IGNORED' }`; updates tx/installment/milestones & flags reconciliation anomalies. |
| `GET, POST` | `/api/webhooks/whatsapp` | Meta WhatsApp webhook verification (`GET`) & reminder delivery status updates (`POST`) | `GET`: `WHATSAPP_WEBHOOK_VERIFY_TOKEN`; `POST`: `x-hub-signature-256` (`WHATSAPP_APP_SECRET`) | Meta WhatsApp Cloud API | Challenge query (`GET`) or delivery status JSON (`POST`) | `GET` `200` challenge; `POST` `200` `{ ok: true, updatedCount, duplicateCount }`. Updates `FinanceReminderDelivery` & `FinanceReminderJob`. |

---

## 4. Server Actions Inventory Summary (`features/**/actions/`)

Total **101 server action files** + **10 `index.ts` re-exports** across **12 domains**:
- `auth` (5), `business-analytics` (9), `drive-management` (15), `finance` (22), `hr` (9), `hr/hrms` (8), `marketing` (1), `notifications` (1), `passwords` (9), `projects` (6), `providers` (1), `reports` (1), `roles` (2), `tasks` (11), `team` (1).
