import type { ToastMessage } from '@/components/providers/ToastProvider';
import type {
  ActivityLogItem,
  Attachment,
  AuditLogEntry,
  DepartmentItem,
  DepartmentName,
  LoginRole,
  NotificationItem,
  PermissionDefinition,
  PermissionKey,
  Priority,
  Project,
  RoleDefinition,
  Task,
  TaskStatus,
  TeamItem,
  TeamMember,
  UserRole,
  WorkspaceBundle,
  WorkspaceNote,
  WorkspaceOption,
  WorkspaceSettings,
} from '@/types';

export type { ToastMessage };

export interface CreateTaskInput {
  title: string;
  description: string;
  projectId: string;
  assigneeId: string;
  priority: Priority;
  status: TaskStatus;
  startDate: string;
  dueDate: string;
  plannedDate?: string | null;
  estimatedMinutes?: number | null;
  plannerNotes?: string;
  attachments: Attachment[];
}

export interface CreateProjectInput {
  name: string;
  code: string;
  description: string;
  ownerId: string;
  memberIds: string[];
  startDate: string;
  deadline: string;
  status: Project['status'];
  departmentId?: string;
  department?: DepartmentName;
}

export interface CreateUserInput {
  name: string;
  email: string;
  password?: string;
  autoGeneratePassword?: boolean;
  requirePasswordChange?: boolean;
  roleTitle: string;
  roleId?: string;
  systemRole?: UserRole;
  departmentId?: string;
  department?: DepartmentName;
  loginRole?: LoginRole;
  teamId?: string | null;
  managerId?: string | null;
  teamLeadId?: string | null;
  location?: string;
  bio?: string;
  availability?: TeamMember['availability'];
  status?: 'ACTIVE' | 'INACTIVE';
  employeeCode?: string | null;
  employmentType?: TeamMember['employmentType'];
  phone?: string;
  onboardingTemplateId?: string | null;
  joiningDate?: string;
}

export interface UpdateUserInput {
  name?: string;
  email?: string;
  password?: string;
  requirePasswordChange?: boolean;
  roleTitle?: string;
  roleId?: string;
  systemRole?: UserRole;
  departmentId?: string;
  department?: DepartmentName;
  loginRole?: LoginRole;
  teamId?: string | null;
  managerId?: string | null;
  teamLeadId?: string | null;
  location?: string;
  bio?: string;
  initials?: string;
  availability?: TeamMember['availability'];
  status?: 'ACTIVE' | 'INACTIVE';
  employeeCode?: string | null;
  employmentType?: TeamMember['employmentType'];
  phone?: string;
  onboardingStatus?: TeamMember['onboardingStatus'];
}

export interface DerivedPermissions {
  canCreateProject: boolean;
  canEditProject: boolean;
  canDeleteProject: boolean;
  canManageProjectMembers: boolean;
  canCreateTask: boolean;
  canCreateSelfTask: boolean;
  canEditTask: boolean;
  canDeleteTask: boolean;
  canAssignTask: boolean;
  canUpdateTaskStatus: boolean;
  canViewUsers: boolean;
  canCreateUsers: boolean;
  canEditUsers: boolean;
  canDeleteUsers: boolean;
  canManageRoles: boolean;
  canManageTeam: boolean;
  canViewAnalytics: boolean;
  canViewTeamAnalytics: boolean;
  canViewSettings: boolean;
  canEditSettings: boolean;
  canViewAuditLogs: boolean;
  isReadOnly: boolean;
}

export interface NoteUpdateInput {
  title?: string;
  content?: string;
  pinned?: boolean;
  projectId?: string | null;
  taskId?: string | null;
  mentionedUserId?: string | null;
}

export interface WorkspaceSidebarSlice {
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
}

export interface WorkspaceNotificationsSlice {
  notifications: NotificationItem[];
  unreadNotificationCount: number;
  markNotificationRead: (id: string) => Promise<boolean>;
  markNotificationUnread: (id: string) => Promise<boolean>;
  markAllNotificationsRead: () => Promise<boolean>;
  archiveNotification: (id: string) => Promise<boolean>;
  restoreNotification: (id: string) => Promise<boolean>;
  archiveAllReadNotifications: () => Promise<boolean>;
  deleteNotification: (id: string) => Promise<boolean>;
  deleteReadNotifications: () => Promise<boolean>;
  syncNotificationUnreadCount: (count: number) => void;
}

export interface WorkspaceTaskModalsSlice {
  selectedTaskId: string | null;
  openTaskDrawer: (taskId: string | null) => void;
  createTaskModalOpen: boolean;
  createTaskDefaultProjectId: string | undefined;
  openCreateTaskModal: (defaultProjectId?: string) => void;
  closeCreateTaskModal: () => void;
  editingTask: Task | null;
  openEditTaskModal: (task: Task | null) => void;
  createProjectModalOpen: boolean;
  openCreateProjectModal: () => void;
  closeCreateProjectModal: () => void;
}

export interface WorkspaceContextValue
  extends WorkspaceSidebarSlice,
    WorkspaceNotificationsSlice,
    WorkspaceTaskModalsSlice {
  authReady: boolean;
  isAuthenticated: boolean;
  loginRole: LoginRole;
  loginWithCredentials: (
    email: string,
    password: string,
    preferredRole?: LoginRole
  ) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
  refreshWorkspace: () => Promise<void>;

  workspaces: WorkspaceOption[];
  activeWorkspace: WorkspaceOption;
  setActiveWorkspaceId: (id: string) => void;
  currentUserId: string;
  currentMember: TeamMember | null;
  hasFinanceAccess: boolean;
  activeRole: UserRole | null;
  hasPermission: (permission: PermissionKey) => boolean;
  hasRole: (role: UserRole | UserRole[]) => boolean;
  permissions: DerivedPermissions;

  tasks: Task[];
  projects: Project[];
  teamMembers: TeamMember[];
  departments: DepartmentItem[];
  teams: TeamItem[];
  roles: RoleDefinition[];
  permissionsCatalog: PermissionDefinition[];
  activities: ActivityLogItem[];
  auditLogs: AuditLogEntry[];
  settings: WorkspaceSettings;
  notes: WorkspaceNote[];

  createTask: (input: CreateTaskInput) => Promise<Task | null>;
  updateTask: (taskId: string, updates: Partial<Task>) => Promise<boolean>;
  updateTaskStatus: (taskId: string, status: TaskStatus) => Promise<boolean>;
  deleteTask: (taskId: string) => Promise<boolean>;
  addTaskComment: (
    taskId: string,
    content: string,
    kind?: 'comment' | 'admin_note',
    targetUserId?: string
  ) => Promise<boolean>;
  addTaskCommentReply: (
    taskId: string,
    commentId: string,
    content: string
  ) => Promise<boolean>;

  addNote: (input: {
    title: string;
    content: string;
    projectId?: string | null;
    taskId?: string | null;
    mentionedUserId?: string | null;
    pinned?: boolean;
  }) => Promise<WorkspaceNote | null>;
  updateNote: (
    id: string,
    updates: Partial<
      Omit<WorkspaceNote, 'projectId' | 'taskId' | 'mentionedUserId'>
    > & {
      projectId?: string | null;
      taskId?: string | null;
      mentionedUserId?: string | null;
    }
  ) => Promise<void>;
  deleteNote: (id: string) => Promise<void>;

  createProject: (input: CreateProjectInput) => Promise<Project | null>;
  updateProject: (projectId: string, updates: Partial<Project>) => Promise<boolean>;
  deleteProject: (projectId: string) => Promise<boolean>;
  addProjectMember: (projectId: string, userId: string) => Promise<boolean>;
  removeProjectMember: (projectId: string, userId: string) => Promise<boolean>;

  createEmployeeAccount: (
    input: CreateUserInput
  ) => Promise<{ user: TeamMember; temporaryPassword?: string } | null>;
  resetEmployeePassword: (
    id: string,
    input: {
      password?: string;
      autoGenerate?: boolean;
      requirePasswordChange?: boolean;
    }
  ) => Promise<{ user: TeamMember; temporaryPassword?: string } | null>;
  createUser: (input: CreateUserInput) => Promise<TeamMember | null>;
  updateUser: (id: string, updates: UpdateUserInput) => Promise<TeamMember | null>;
  deleteUser: (
    id: string,
    options?: {
      reassignToUserId?: string | null;
      acknowledgeOutstanding?: boolean;
    }
  ) => Promise<boolean>;
  addTeamMember: (input: CreateUserInput) => Promise<TeamMember | null>;
  updateTeamMember: (id: string, updates: UpdateUserInput) => Promise<TeamMember | null>;

  createRole: (input: {
    name: string;
    description: string;
    permissions?: PermissionKey[];
    duplicateFromRoleId?: string;
  }) => Promise<RoleDefinition | null>;
  updateRole: (
    id: string,
    updates: {
      name?: string;
      description?: string;
      permissions?: PermissionKey[];
    }
  ) => Promise<RoleDefinition | null>;
  deleteRole: (id: string) => Promise<boolean>;

  updateProfile: (updates: {
    name?: string;
    roleTitle?: string;
    location?: string;
    bio?: string;
    availability?: TeamMember['availability'];
  }) => Promise<boolean>;
  updateSettings: (updates: Partial<WorkspaceSettings>) => Promise<boolean>;

  ensureTaskDetailsLoaded: (taskId: string) => Promise<void>;
  upsertTasksInState: (items: Task[]) => void;

  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;

  getMemberById: (id?: string) => TeamMember | undefined;
  getProjectById: (id?: string) => Project | undefined;
}

export interface WorkspaceProviderProps {
  children: React.ReactNode;
  initialBundle?: WorkspaceBundle | null;
  skipAutoFetch?: boolean;
}
