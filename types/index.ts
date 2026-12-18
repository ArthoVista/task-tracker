export type LoginRole =
  | 'Admin'
  | 'IT'
  | 'Marketing'
  | 'Operation'
  | 'Backend'
  | 'Finance'
  | 'HR'
  | 'Other';

export type SystemRoleName =
  | 'ADMIN'
  | 'MANAGER'
  | 'TEAM_LEAD'
  | 'EMPLOYEE'
  | 'VIEWER';

export type UserRole = SystemRoleName | (string & {});

export type PermissionKey =
  | 'users.view'
  | 'users.create'
  | 'users.edit'
  | 'users.delete'
  | 'users.manage_roles'
  | 'projects.view'
  | 'projects.create'
  | 'projects.edit'
  | 'projects.delete'
  | 'projects.manage_members'
  | 'tasks.view'
  | 'tasks.create'
  | 'tasks.edit'
  | 'tasks.delete'
  | 'tasks.assign'
  | 'tasks.update_status'
  | 'analytics.view'
  | 'analytics.team_view'
  | 'settings.view'
  | 'settings.manage'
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
  | 'hr.reports.export'
  | 'drive.portal.view'
  | 'drive.clients.manage'
  | 'drive.access.manage'
  | 'drive.requests.review'
  | 'drive.shared_drives.manage'
  | 'drive.security.view'
  | 'analytics.portal.view'
  | 'analytics.overview.view'
  | 'analytics.revenue.view'
  | 'analytics.sales.view'
  | 'analytics.marketing.view'
  | 'analytics.employee.view'
  | 'analytics.service.view'
  | 'analytics.collections.view'
  | 'analytics.operations.view'
  | 'analytics.partner.view'
  | 'analytics.reports.view'
  | 'analytics.reports.export'
  | 'analytics.reports.manage'
  | 'analytics.schedules.view'
  | 'analytics.schedules.manage'
  | 'analytics.schedules.execute'
  | 'analytics.goals.manage'
  | 'analytics.settings.manage'
  | 'marketing.portal.view'
  | 'marketing.campaigns.view'
  | 'marketing.campaigns.manage'
  | 'marketing.leads.view'
  | 'marketing.leads.manage'
  | 'marketing.budget.view'
  | 'marketing.budget.manage'
  | 'marketing.reports.view'
  | 'marketing.reports.export'
  | 'marketing.integrations.manage'
  | 'marketing.settings.manage'
  | 'marketing.audit.view';

export interface RolePermissionSet {
  canCreateProject: boolean;
  canEditProject: boolean;
  canCreateTask: boolean;
  canAssignTask: boolean;
  canDeleteTask: boolean;
  canManageTeam: boolean;
  canEditSettings: boolean;
}

export type UserStatus = 'ACTIVE' | 'INACTIVE';

export type AvailabilityStatus =
  | 'Available'
  | 'In Meeting'
  | 'Focus Mode'
  | 'On Leave';

export type DepartmentName =
  | 'Admin'
  | 'IT'
  | 'Marketing'
  | 'Operation'
  | 'Backend'
  | 'Finance'
  | 'HR'
  | 'Other'
  | (string & {});

export type TaskStatus =
  | 'Todo'
  | 'In Progress'
  | 'In Review'
  | 'Completed'
  | 'Blocked';

export type Priority = 'Low' | 'Medium' | 'High' | 'Urgent';

export type ProjectStatus = 'Active' | 'Planning' | 'On Hold' | 'Completed';

export type ActivityType =
  | 'task_created'
  | 'task_updated'
  | 'status_changed'
  | 'comment_added'
  | 'project_created'
  | 'project_updated'
  | 'member_added'
  | 'member_updated'
  | 'settings_updated'
  | string;

export type EmploymentType = 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERN';

export type OnboardingStatus =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'ON_HOLD';

export interface PermissionDefinition {
  id: string;
  key: PermissionKey;
  resource:
    | 'users'
    | 'projects'
    | 'tasks'
    | 'analytics'
    | 'settings'
    | 'hr'
    | 'drive'
    | 'marketing';
  action: string;
  label: string;
  description: string;
  isAdminOnly: boolean;
}

export interface RoleDefinition {
  id: string;
  name: string;
  description: string;
  isSystem: boolean;
  isAdmin: boolean;
  userCount: number;
  permissions: PermissionKey[];
  createdAt?: string;
}

export interface DepartmentItem {
  id: string;
  workspaceId?: string;
  name: string;
  description: string;
  isActive?: boolean;
  headId?: string | null;
  headName?: string | null;
}

export interface TeamItem {
  id: string;
  workspaceId?: string;
  name: string;
  description?: string;
  isActive?: boolean;
  departmentId: string;
  departmentName?: string;
  leadId: string | null;
  leadName?: string | null;
}

export interface Attachment {
  id: string;
  name: string;
  size: string;
  type: string;
  mimeType?: string;
  hasFile?: boolean;
  dataBase64?: string;
  uploadedAt: string;
}

export interface CommentReply {
  id: string;
  authorId: string;
  authorName?: string;
  authorRole: string;
  content: string;
  createdAt: string;
}

export interface CommentItem {
  id: string;
  authorId: string;
  authorName?: string;
  content: string;
  createdAt: string;
  kind?: 'comment' | 'admin_note';
  authorRole?: string;
  targetUserId?: string;
  replies?: CommentReply[];
}

export interface WorkspaceNote {
  id: string;
  title: string;
  content: string;
  projectId?: string;
  taskId?: string;
  mentionedUserId?: string;
  authorId: string;
  authorRole: string;
  pinned?: boolean;
  updatedAt: string;
}

export interface TimelineEntry {
  id: string;
  actorId: string;
  action: string;
  note?: string;
  timestamp: string;
}

export interface TeamMember {
  id: string;
  workspaceId?: string;
  name: string;
  email: string;
  loginRole: LoginRole;
  roleTitle: string;
  systemRole: UserRole;
  roleId: string;
  isAdminRole?: boolean;
  department: DepartmentName;
  departmentId: string;
  teamId?: string | null;
  teamName?: string | null;
  managerId?: string | null;
  managerName?: string | null;
  teamLeadId?: string | null;
  teamLeadName?: string | null;
  employeeCode?: string | null;
  employmentType?: EmploymentType;
  phone?: string;
  onboardingStatus?: OnboardingStatus;
  offboardedAt?: string | null;
  deletedAt?: string | null;
  tokenVersion?: number;
  status: UserStatus;
  availability: AvailabilityStatus;
  avatarColor: string;
  initials: string;
  location: string;
  joinedDate: string;
  createdAt?: string;
  mustChangePassword?: boolean;
  bio: string;
  permissions?: PermissionKey[];
}

export type TaskSource = 'ADMIN_ASSIGNED' | 'SELF_ASSIGNED';

export interface Task {
  id: string;
  code: string;
  title: string;
  description: string;
  projectId: string;
  assignedById: string;
  assigneeId: string;
  priority: Priority;
  status: TaskStatus;
  startDate: string;
  dueDate: string;
  plannedDate?: string | null;
  taskSource?: TaskSource;
  completedAt?: string | null;
  carriedForwardFromId?: string | null;
  estimatedMinutes?: number | null;
  plannerNotes?: string;
  createdAt: string;
  attachments: Attachment[];
  comments: CommentItem[];
  history: TimelineEntry[];
  attachmentCount?: number;
  commentCount?: number;
  historyCount?: number;
  detailsLoaded?: boolean;
}

export interface Project {
  id: string;
  code: string;
  name: string;
  description: string;
  ownerId: string;
  memberIds: string[];
  memberRoles?: Record<string, string>;
  startDate: string;
  deadline: string;
  status: ProjectStatus;
  department: DepartmentName;
  departmentId: string;
}

export interface ActivityLogItem {
  id: string;
  type: ActivityType;
  actorId: string;
  actorName?: string;
  actorRole?: string;
  targetId?: string;
  targetType?: string;
  targetLabel?: string;
  projectId?: string;
  message: string;
  detail?: string;
  metadata?: Record<string, unknown>;
  timestamp: string;
}

export interface AuditLogEntry {
  id: string;
  actorId: string | null;
  actorName: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  targetLabel: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export type NotificationCategoryKey =
  | 'GENERAL'
  | 'TASKS'
  | 'PROJECTS'
  | 'HR'
  | 'DRIVE'
  | 'ANALYTICS'
  | 'FINANCE'
  | 'SECURITY'
  | 'SYSTEM';

export type NotificationSeverityKey = 'INFO' | 'SUCCESS' | 'WARNING' | 'URGENT';

export type NotificationChannelKey = 'IN_APP' | 'EMAIL' | 'WHATSAPP';

export interface NotificationItem {
  id: string;
  workspaceId?: string;
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  link: string;
  targetId?: string;
  targetType?: string;
  category?: NotificationCategoryKey;
  eventType?: string;
  severity?: NotificationSeverityKey;
  actorId?: string | null;
  readAt?: string | null;
  archivedAt?: string | null;
  createdAt?: string | null;
}

export interface WorkspaceSettings {
  workspaceName: string;
  workspaceSlug: string;
  workspacePlan: string;
  timezone: string;
  dateFormat: string;
  workingDays: string;
  defaultTaskView: 'list' | 'kanban';
  density: 'comfortable' | 'compact';
  emailNotifications: boolean;
  deadlineReminders: boolean;
  commentMentions: boolean;
}

export interface WorkspaceOption {
  id: string;
  name: string;
  plan: string;
  memberCount: number;
}

export interface ActionErrorResult {
  ok: false;
  error: string;
}

export interface ActionSuccessResult<T> {
  ok: true;
  data: T;
}

export type ActionResult<T = void> = ActionSuccessResult<T> | ActionErrorResult;

export type PasswordCategory =
  | 'Work'
  | 'Cloud & Dev'
  | 'Finance'
  | 'Social'
  | 'Personal'
  | 'Other';

export interface PasswordVaultEntry {
  id: string;
  title: string;
  username: string;
  url: string;
  category: PasswordCategory;
  password: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceBundle {
  currentUser: TeamMember;
  workspace: WorkspaceOption;
  settings: WorkspaceSettings;
  hasFinanceAccess?: boolean;
  projects: Project[];
  tasks: Task[];
  teamMembers: TeamMember[];
  departments: DepartmentItem[];
  teams: TeamItem[];
  roles: RoleDefinition[];
  permissionsCatalog: PermissionDefinition[];
  notes: WorkspaceNote[];
  notifications: NotificationItem[];
  notificationUnreadCount?: number;
  activities: ActivityLogItem[];
  auditLogs: AuditLogEntry[];
}
