import type { EmploymentType, OnboardingStatus, UserStatus } from '@/types';

export type HrPermissionKey =
  | 'hr.view'
  | 'hr.manage_employees'
  | 'hr.manage_departments'
  | 'hr.manage_teams'
  | 'hr.documents.view'
  | 'hr.documents.upload'
  | 'hr.documents.verify'
  | 'hr.documents.archive'
  | 'hr.documents.manage'
  | 'hr.offboarding.view'
  | 'hr.offboarding.create'
  | 'hr.offboarding.manage'
  | 'hr.offboarding.approve'
  | 'hr.offboarding.complete'
  | 'hr.onboarding.view'
  | 'hr.onboarding.manage'
  | 'hr.onboarding.assign'
  | 'hr.onboarding.complete'
  | 'hr.training.view'
  | 'hr.training.manage'
  | 'hr.training.assign'
  | 'hr.training.complete'
  | 'hr.attendance.view'
  | 'hr.attendance.manage'
  | 'hr.attendance.enroll'
  | 'hr.leaves.view'
  | 'hr.leaves.approve'
  | 'hr.holidays.manage'
  | 'hr.announcements.manage'
  | 'hr.reports.view'
  | 'hr.reports.export';

export type OnboardingRecordStatusKey =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'ON_HOLD';

export type OnboardingPhaseKey =
  | 'BEFORE_JOINING'
  | 'FIRST_DAY'
  | 'FIRST_WEEK'
  | 'FIRST_MONTH';

export type OnboardingOwnerTypeKey = 'EMPLOYEE' | 'MANAGER' | 'HR' | 'IT';

export type OnboardingItemStatusKey =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'SKIPPED';

export type TrainingAssignmentStatusKey =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'FAILED';

export type OffboardingExitTypeKey =
  | 'RESIGNATION'
  | 'TERMINATION'
  | 'CONTRACT_END'
  | 'OTHER';

export type OffboardingCaseStatusKey =
  | 'INITIATED'
  | 'IN_PROGRESS'
  | 'PENDING_APPROVAL'
  | 'COMPLETED'
  | 'CANCELLED';

export type OffboardingTaskStatusKey =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'SKIPPED';

export type OffboardingApprovalTypeKey = 'HR' | 'MANAGER' | 'FINANCE';

export type OffboardingApprovalStatusKey = 'PENDING' | 'APPROVED' | 'REJECTED';

export type EmployeeDocumentCategoryKey =
  | 'OFFER_LETTER'
  | 'APPOINTMENT_LETTER'
  | 'IDENTITY_PROOF'
  | 'ADDRESS_PROOF'
  | 'PAN_CARD'
  | 'AADHAAR_CARD'
  | 'BANK_DETAILS'
  | 'EDUCATIONAL_CERTIFICATES'
  | 'EXPERIENCE_LETTER'
  | 'NDA_EMPLOYMENT_AGREEMENT'
  | 'SALARY_SLIPS'
  | 'APPRAISAL_LETTERS'
  | 'RESIGNATION_LETTER'
  | 'RELIEVING_LETTER'
  | 'OTHER';

export type EmployeeDocumentVerificationStatusKey =
  | 'PENDING'
  | 'VERIFIED'
  | 'REJECTED'
  | 'RENEWAL_REQUIRED';

export type EmployeeDocumentVisibilityKey = 'HR_AND_EMPLOYEE' | 'HR_ONLY';

export type DocumentExpiryFilter =
  | 'ALL'
  | 'EXPIRED'
  | 'EXPIRING_7D'
  | 'EXPIRING_30D'
  | 'VALID'
  | 'RENEWAL_NEEDED';

export interface HrAccessContextDTO {
  userId: string;
  userName: string;
  userEmail: string;
  userInitials: string;
  avatarColor: string;
  systemRole: string;
  isMainAdmin: boolean;
  workspaceId: string;
  workspaceName: string;
  grantedPermissions: HrPermissionKey[];
  canViewHr: boolean;
  canManageEmployees: boolean;
  canManageDepartments: boolean;
  canManageTeams: boolean;
  canViewDocuments: boolean;
  canUploadDocuments: boolean;
  canVerifyDocuments: boolean;
  canArchiveDocuments: boolean;
  canManageDocuments: boolean;
  canViewOffboarding: boolean;
  canCreateOffboarding: boolean;
  canManageOffboarding: boolean;
  canApproveOffboarding: boolean;
  canCompleteOffboarding: boolean;
  canViewOnboarding: boolean;
  canManageOnboarding: boolean;
  canAssignOnboarding: boolean;
  canCompleteOnboarding: boolean;
  canViewTraining: boolean;
  canManageTraining: boolean;
  canAssignTraining: boolean;
  canCompleteTraining: boolean;
}

export interface HrOverviewMetricsDTO {
  totalEmployees: number;
  activeEmployees: number;
  inactiveEmployees: number;
  softDeletedEmployees: number;
  departmentCount: number;
  activeDepartmentCount: number;
  teamCount: number;
  activeTeamCount: number;
  employeesByDepartment: Array<{
    departmentId: string;
    departmentName: string;
    isActive: boolean;
    total: number;
    active: number;
    inactive: number;
    teamCount: number;
  }>;
  employeesByStatus: Array<{
    status: string;
    label: string;
    count: number;
  }>;
  employeesByEmploymentType: Array<{
    employmentType: EmploymentType;
    label: string;
    count: number;
  }>;
  recentEmployees: HrEmployeeDTO[];
}

export interface HrDepartmentDTO {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  isActive: boolean;
  headId: string | null;
  headName: string | null;
  headEmail: string | null;
  employeeCount: number;
  activeEmployeeCount: number;
  teamCount: number;
  projectCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface HrTeamMemberSummaryDTO {
  id: string;
  name: string;
  email: string;
  roleTitle: string;
  status: UserStatus;
  avatarColor: string;
  initials: string;
}

export interface HrTeamDTO {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  isActive: boolean;
  departmentId: string;
  departmentName: string;
  departmentIsActive: boolean;
  leadId: string | null;
  leadName: string | null;
  leadEmail: string | null;
  memberCount: number;
  activeMemberCount: number;
  members: HrTeamMemberSummaryDTO[];
  createdAt: string;
  updatedAt: string;
}

export interface HrEmployeeDTO {
  id: string;
  workspaceId: string;
  name: string;
  email: string;
  employeeCode: string | null;
  employmentType: EmploymentType;
  phone: string;
  onboardingStatus: OnboardingStatus;
  roleTitle: string;
  roleId: string;
  roleName: string;
  departmentId: string;
  departmentName: string;
  teamId: string | null;
  teamName: string | null;
  managerId: string | null;
  managerName: string | null;
  teamLeadId: string | null;
  teamLeadName: string | null;
  status: UserStatus;
  availability: string;
  avatarColor: string;
  initials: string;
  location: string;
  joinedDate: string;
  createdAt?: string;
  bio: string;
  offboardedAt: string | null;
  deletedAt: string | null;
  tokenVersion: number;
  activeTaskCount: number;
  projectCount: number;
}

export interface HrEmployeeDependencySummaryDTO {
  userId: string;
  ownedProjectCount: number;
  memberProjectCount: number;
  openAssignedTaskCount: number;
  completedTaskCount: number;
  ledTeamCount: number;
  headedDepartmentCount: number;
  directReportCount: number;
  activeFinanceAccess: boolean;
  activeDrivePermissionCount: number;
  activeVaultMembershipCount: number;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface HrSettingsDTO {
  workspaceId: string;
  workspaceName: string;
  hrEmployeeCodePrefix: string;
  hrDefaultEmploymentType: EmploymentType;
  hrRequireReassignmentOnDeactivate: boolean;
  rolesWithHrAccess: Array<{
    roleId: string;
    roleName: string;
    userCount: number;
    hrPermissions: HrPermissionKey[];
  }>;
}

export interface EmployeeDocumentVersionDTO {
  id: string;
  documentId: string;
  versionNumber: number;
  originalFileName: string;
  mimeType: string;
  fileSize: number;
  checksum: string;
  changeNote: string;
  uploadedById: string;
  uploadedByName: string;
  createdAt: string;
}

export interface EmployeeDocumentDTO {
  id: string;
  workspaceId: string;
  employeeId: string;
  employeeName: string;
  employeeEmail: string;
  employeeCode: string | null;
  departmentName: string;
  category: EmployeeDocumentCategoryKey;
  title: string;
  description: string;
  originalFileName: string;
  mimeType: string;
  fileSize: number;
  checksum: string;
  currentVersion: number;
  isRequired: boolean;
  expiryDate: string | null;
  expiryState: 'NO_EXPIRY' | 'VALID' | 'EXPIRING_30D' | 'EXPIRING_7D' | 'EXPIRED';
  daysUntilExpiry: number | null;
  verificationStatus: EmployeeDocumentVerificationStatusKey;
  verificationNotes: string;
  verifiedById: string | null;
  verifiedByName: string | null;
  verifiedAt: string | null;
  uploadedById: string;
  uploadedByName: string;
  visibility: EmployeeDocumentVisibilityKey;
  previewable: boolean;
  archivedAt: string | null;
  archivedById: string | null;
  createdAt: string;
  updatedAt: string;
  versions?: EmployeeDocumentVersionDTO[];
}

export interface MissingEmployeeDocumentsDTO {
  employeeId: string;
  employeeName: string;
  employeeEmail: string;
  employeeCode: string | null;
  departmentName: string;
  missingCategories: EmployeeDocumentCategoryKey[];
}

export interface EmployeeDocumentSummaryDTO {
  totalActive: number;
  archivedCount: number;
  pendingVerification: number;
  verifiedCount: number;
  rejectedCount: number;
  renewalRequiredCount: number;
  expiredCount: number;
  expiring7dCount: number;
  expiring30dCount: number;
  employeesMissingRequiredCount: number;
  requiredCategories: EmployeeDocumentCategoryKey[];
  missingEmployees: MissingEmployeeDocumentsDTO[];
  storageConfigured: boolean;
  storageNotice: string;
}

export interface OffboardingChecklistTemplateItemDTO {
  id: string;
  title: string;
  description: string;
  defaultRoleHint: string;
  dueDaysOffset: number;
  isRequired: boolean;
  sortOrder: number;
}

export interface OffboardingChecklistTemplateDTO {
  id: string;
  name: string;
  description: string;
  exitType: OffboardingExitTypeKey | null;
  isDefault: boolean;
  isActive: boolean;
  items: OffboardingChecklistTemplateItemDTO[];
}

export interface OffboardingTaskDTO {
  id: string;
  caseId: string;
  title: string;
  description: string;
  assignedToId: string | null;
  assignedToName: string | null;
  dueDate: string | null;
  status: OffboardingTaskStatusKey;
  isRequired: boolean;
  sortOrder: number;
  remarks: string;
  documentId: string | null;
  documentTitle: string | null;
  completedById: string | null;
  completedByName: string | null;
  completedAt: string | null;
}

export interface OffboardingApprovalDTO {
  id: string;
  caseId: string;
  approvalType: OffboardingApprovalTypeKey;
  status: OffboardingApprovalStatusKey;
  assignedApproverId: string | null;
  assignedApproverName: string | null;
  approverId: string | null;
  approverName: string | null;
  comments: string;
  decidedAt: string | null;
}

export interface OffboardingHistoryDTO {
  id: string;
  caseId: string;
  actionType: string;
  actorId: string | null;
  actorName: string;
  actorEmail: string;
  details: string;
  createdAt: string;
}

export interface OffboardingCaseDTO {
  id: string;
  workspaceId: string;
  caseNumber: string;
  employeeId: string;
  employeeName: string;
  employeeEmail: string;
  employeeCode: string | null;
  departmentId: string;
  departmentName: string;
  employeeStatus: UserStatus;
  roleTitle: string;
  initiatedById: string;
  initiatedByName: string;
  hrOwnerId: string | null;
  hrOwnerName: string | null;
  managerId: string | null;
  managerName: string | null;
  exitType: OffboardingExitTypeKey;
  status: OffboardingCaseStatusKey;
  initiationDate: string;
  lastWorkingDay: string;
  noticePeriodDays: number;
  exitReason: string;
  internalRemarks: string;
  completedTaskCount: number;
  totalTaskCount: number;
  approvedCount: number;
  totalApprovalCount: number;
  handoverCompletedAt: string | null;
  accessRevokedAt: string | null;
  completedAt: string | null;
  overrideUsed: boolean;
  overrideReason: string;
  createdAt: string;
  updatedAt: string;
}

export interface OffboardingDashboardDTO {
  metrics: {
    activeCases: number;
    pendingApprovals: number;
    upcomingLastWorkingDays: number;
    inProgressHandovers: number;
    completedExits: number;
  };
  cases: PaginatedResult<OffboardingCaseDTO>;
  templates: OffboardingChecklistTemplateDTO[];
}

export interface OffboardingHandoverInventoryDTO {
  ownedProjects: Array<{
    id: string;
    code: string;
    name: string;
    status: string;
    openTaskCount: number;
  }>;
  memberProjects: Array<{
    id: string;
    code: string;
    name: string;
    projectRole: string;
    isOwner: boolean;
  }>;
  openAssignedTasks: Array<{
    id: string;
    code: string;
    title: string;
    status: string;
    priority: string;
    projectName: string;
    dueDate: string;
  }>;
  tasksAssignedByEmployeeCount: number;
  completedTaskHistoryCount: number;
  ledTeams: Array<{ id: string; name: string; departmentName: string }>;
  headedDepartments: Array<{ id: string; name: string }>;
  directReports: Array<{ id: string; name: string; roleTitle: string }>;
  leadReports: Array<{ id: string; name: string; roleTitle: string }>;
  accessSnapshot: {
    userStatus: UserStatus;
    tokenVersion: number;
    hasActiveFinanceAccess: boolean;
    financeRole: string | null;
    activeDrivePermissionCount: number;
    sharedVaultMembershipCount: number;
    personalVaultCount: number;
    activeVaultDeviceCount: number;
  };
}

export interface OffboardingCaseDetailDTO {
  caseData: OffboardingCaseDTO;
  tasks: OffboardingTaskDTO[];
  approvals: OffboardingApprovalDTO[];
  history: OffboardingHistoryDTO[];
  handoverInventory: OffboardingHandoverInventoryDTO;
  exitDocuments: EmployeeDocumentDTO[];
  storageConfigured: boolean;
  storageNotice: string;
  completionReadiness: {
    canCompleteNormally: boolean;
    incompleteRequiredTasks: number;
    pendingOrRejectedApprovals: number;
    blockers: string[];
  };
}

// ==========================================
// Phase 4: Employee Onboarding & Training DTOs
// ==========================================

export interface OnboardingTemplateItemDTO {
  id: string;
  phase: OnboardingPhaseKey;
  title: string;
  description: string;
  ownerType: OnboardingOwnerTypeKey;
  assignedUserId: string | null;
  assignedUserName: string | null;
  dueDaysOffset: number;
  isMandatory: boolean;
  requiresDocument: boolean;
  documentCategory: EmployeeDocumentCategoryKey | null;
  sortOrder: number;
}

export interface OnboardingTemplateDTO {
  id: string;
  name: string;
  description: string;
  departmentId: string | null;
  departmentName: string | null;
  roleId: string | null;
  roleName: string | null;
  employmentType: EmploymentType | null;
  requiredDocCategories: EmployeeDocumentCategoryKey[];
  policyTitle: string;
  policySummary: string;
  isDefault: boolean;
  isActive: boolean;
  isArchived: boolean;
  itemCount: number;
  usageCount: number;
  items: OnboardingTemplateItemDTO[];
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeOnboardingItemDTO {
  id: string;
  onboardingId: string;
  phase: OnboardingPhaseKey;
  title: string;
  description: string;
  ownerType: OnboardingOwnerTypeKey;
  assignedToId: string | null;
  assignedToName: string | null;
  dueDate: string;
  isOverdue: boolean;
  status: OnboardingItemStatusKey;
  isMandatory: boolean;
  requiresDocument: boolean;
  documentCategory: EmployeeDocumentCategoryKey | null;
  documentId: string | null;
  documentTitle: string | null;
  employeeNotes: string;
  reviewerComments: string;
  completedById: string | null;
  completedByName: string | null;
  completedAt: string | null;
  sortOrder: number;
}

export interface OnboardingAcknowledgementDTO {
  id: string;
  policyKey: string;
  policyTitle: string;
  policyVersion: string;
  notes: string;
  acknowledgedAt: string;
}

export interface EmployeeOnboardingSummaryDTO {
  id: string;
  onboardingCode: string;
  employeeId: string;
  employeeName: string;
  employeeEmail: string;
  employeeCode: string | null;
  employeeStatus: UserStatus;
  departmentName: string;
  teamName: string | null;
  roleTitle: string;
  employmentType: EmploymentType;
  templateId: string | null;
  templateName: string | null;
  hrOwnerId: string | null;
  hrOwnerName: string | null;
  managerId: string | null;
  managerName: string | null;
  joiningDate: string;
  targetEndDate: string;
  status: OnboardingRecordStatusKey;
  progressPct: number;
  totalItems: number;
  completedItems: number;
  mandatoryRemaining: number;
  overdueItems: number;
  policyAcknowledged: boolean;
  createdAt: string;
  completedAt: string | null;
}

export interface OnboardingDashboardDTO {
  metrics: {
    awaitingOnboarding: number;
    inProgress: number;
    completedOnboarding: number;
    overdueTasks: number;
    upcomingJoinings: number;
    averageCompletionPct: number;
  };
  records: EmployeeOnboardingSummaryDTO[];
  total: number;
  page: number;
  pageSize: number;
  awaitingEmployees: Array<{
    id: string;
    name: string;
    email: string;
    departmentName: string;
    roleTitle: string;
    employmentType: EmploymentType;
    joinedDate: string;
  }>;
}

export interface EmployeeOnboardingDetailDTO {
  onboarding: EmployeeOnboardingSummaryDTO & {
    hrNotes: string;
    holdReason: string;
    requiredDocCategories: EmployeeDocumentCategoryKey[];
    policyTitle: string;
    policySummary: string;
  };
  items: EmployeeOnboardingItemDTO[];
  acknowledgements: OnboardingAcknowledgementDTO[];
  documents: EmployeeDocumentDTO[];
}

export interface TrainingCourseDTO {
  id: string;
  courseCode: string;
  title: string;
  description: string;
  category: string;
  departmentId: string | null;
  departmentName: string | null;
  roleId: string | null;
  roleName: string | null;
  materialTitle: string;
  materialUrl: string;
  materialDocumentId: string | null;
  materialDocumentTitle: string | null;
  estimatedMinutes: number;
  isMandatory: boolean;
  hasAssessment: boolean;
  passingScore: number | null;
  renewalDays: number | null;
  isActive: boolean;
  isArchived: boolean;
  assignmentCount: number;
  completedCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TrainingProgressDTO {
  id: string;
  progressPct: number;
  activityNote: string;
  createdAt: string;
}

export interface TrainingAssessmentDTO {
  id: string;
  score: number;
  maxScore: number;
  passed: boolean;
  submissionNotes: string;
  reviewerFeedback: string;
  reviewedByName: string | null;
  submittedAt: string;
  reviewedAt: string | null;
}

export interface TrainingCertificateDTO {
  id: string;
  assignmentId: string;
  courseId: string;
  courseCode: string;
  courseTitle: string;
  employeeId: string;
  employeeName: string;
  certificateNumber: string;
  issuedAt: string;
  expiresAt: string | null;
  score: number | null;
  issuedByName: string | null;
  documentId: string | null;
  documentTitle: string | null;
  notes: string;
}

export interface TrainingAssignmentDTO {
  id: string;
  courseId: string;
  courseCode: string;
  courseTitle: string;
  courseCategory: string;
  materialTitle: string;
  materialUrl: string;
  materialDocumentId: string | null;
  estimatedMinutes: number;
  isMandatory: boolean;
  hasAssessment: boolean;
  passingScore: number | null;
  employeeId: string;
  employeeName: string;
  employeeEmail: string;
  employeeStatus: UserStatus;
  departmentName: string;
  teamName: string | null;
  trainerId: string | null;
  trainerName: string | null;
  dueDate: string | null;
  isOverdue: boolean;
  status: TrainingAssignmentStatusKey;
  progressPct: number;
  latestScore: number | null;
  notes: string;
  reviewerFeedback: string;
  completedAt: string | null;
  certificate: TrainingCertificateDTO | null;
  createdAt: string;
}

export interface TrainingDashboardDTO {
  metrics: {
    activeCourses: number;
    totalAssignments: number;
    inProgressAssignments: number;
    completedAssignments: number;
    overdueAssignments: number;
    certificatesIssued: number;
    completionRatePct: number;
  };
  assignments: TrainingAssignmentDTO[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TrainingAssignmentDetailDTO {
  assignment: TrainingAssignmentDTO;
  course: TrainingCourseDTO;
  progressLogs: TrainingProgressDTO[];
  assessments: TrainingAssessmentDTO[];
  employeeDocuments: EmployeeDocumentDTO[];
}
