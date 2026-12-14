'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActionResult,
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
import {
  hasClientPermission,
  hasClientRole,
  isAdminMember,
} from '@/lib/auth-client';
import { useGlobalToasts } from '@/components/providers/ToastProvider';
import { logoutAction } from '@/features/auth/actions/auth.actions';
import type { LoginActionData } from '@/features/auth/types/auth.types';
import {
  archiveAllReadNotificationsAction,
  archiveNotificationAction,
  markNotificationUnreadAction,
  restoreNotificationAction,
} from '@/features/notifications/actions';
import { useNotificationRealtimeSync } from '@/features/notifications/hooks/useNotificationRealtimeSync';
import { applyDeltaToNotificationList } from '@/features/notifications/utils';
import type { NotificationRecordDTO } from '@/features/notifications/types';
import {
  getWorkspaceDataAction,
  markAllNotificationsReadAction,
  markNotificationReadAction,
  updateMyProfileAction,
  updateWorkspaceSettingsAction,
} from '@/features/providers/actions/workspace.actions';
import {
  addProjectMemberAction,
  createProjectAction,
  deleteProjectAction,
  getProjectByIdAction,
  removeProjectMemberAction,
  updateProjectAction,
} from '@/features/projects/actions';
import {
  addTaskCommentAction,
  addTaskCommentReplyAction,
  createNoteAction,
  createTaskAction,
  deleteNoteAction,
  deleteTaskAction,
  getTaskByIdAction,
  updateNoteAction,
  updateTaskAction,
  updateTaskStatusAction,
} from '@/features/tasks/actions';
import {
  createEmployeeAccountAction,
  deleteTeamMemberAction,
  resetEmployeePasswordAction,
  updateTeamMemberAction,
} from '@/features/team/actions/team.actions';
import {
  createRoleAction,
  deleteRoleAction,
  updateRolePermissionsAction,
} from '@/features/roles/actions/roles.actions';

const SIDEBAR_PREF_KEY = 'arthovista_sidebar_collapsed';

const DEFAULT_SETTINGS: WorkspaceSettings = {
  workspaceName: 'ArthoVista Workspace',
  workspaceSlug: 'arthovista-hq',
  workspacePlan: 'Enterprise',
  timezone: 'Asia/Kolkata (IST, UTC+05:30)',
  dateFormat: 'MMM D, YYYY',
  workingDays: 'Mon – Fri (09:30 – 18:30)',
  defaultTaskView: 'list',
  density: 'comfortable',
  emailNotifications: true,
  deadlineReminders: true,
  commentMentions: true,
};

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant?: 'default' | 'success' | 'warning' | 'danger';
}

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

interface WorkspaceContextValue {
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

  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;

  tasks: Task[];
  projects: Project[];
  teamMembers: TeamMember[];
  departments: DepartmentItem[];
  teams: TeamItem[];
  roles: RoleDefinition[];
  permissionsCatalog: PermissionDefinition[];
  activities: ActivityLogItem[];
  auditLogs: AuditLogEntry[];
  notifications: NotificationItem[];
  unreadNotificationCount: number;
  settings: WorkspaceSettings;
  notes: WorkspaceNote[];

  // Task operations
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

  // Notepad notes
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
    updates: Partial<Omit<WorkspaceNote, 'projectId' | 'taskId' | 'mentionedUserId'>> & {
      projectId?: string | null;
      taskId?: string | null;
      mentionedUserId?: string | null;
    }
  ) => Promise<void>;
  deleteNote: (id: string) => Promise<void>;

  // Project operations
  createProject: (input: CreateProjectInput) => Promise<Project | null>;
  updateProject: (projectId: string, updates: Partial<Project>) => Promise<boolean>;
  deleteProject: (projectId: string) => Promise<boolean>;
  addProjectMember: (projectId: string, userId: string) => Promise<boolean>;
  removeProjectMember: (projectId: string, userId: string) => Promise<boolean>;

  // User management operations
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

  // Role management operations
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

  // Profile, notifications & settings
  updateProfile: (updates: {
    name?: string;
    roleTitle?: string;
    location?: string;
    bio?: string;
    availability?: TeamMember['availability'];
  }) => Promise<boolean>;
  markNotificationRead: (id: string) => Promise<boolean>;
  markNotificationUnread: (id: string) => Promise<boolean>;
  markAllNotificationsRead: () => Promise<boolean>;
  archiveNotification: (id: string) => Promise<boolean>;
  restoreNotification: (id: string) => Promise<boolean>;
  archiveAllReadNotifications: () => Promise<boolean>;
  syncNotificationUnreadCount: (count: number) => void;
  updateSettings: (updates: Partial<WorkspaceSettings>) => Promise<boolean>;

  // Global modal/drawer orchestration
  selectedTaskId: string | null;
  openTaskDrawer: (taskId: string | null) => void;
  ensureTaskDetailsLoaded: (taskId: string) => Promise<void>;
  upsertTasksInState: (items: Task[]) => void;
  createTaskModalOpen: boolean;
  createTaskDefaultProjectId: string | undefined;
  openCreateTaskModal: (defaultProjectId?: string) => void;
  closeCreateTaskModal: () => void;
  editingTask: Task | null;
  openEditTaskModal: (task: Task | null) => void;
  createProjectModalOpen: boolean;
  openCreateProjectModal: () => void;
  closeCreateProjectModal: () => void;

  // Toasts
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;

  // Helpers
  getMemberById: (id?: string) => TeamMember | undefined;
  getProjectById: (id?: string) => Project | undefined;
}

interface WorkspaceProviderProps {
  children: React.ReactNode;
  initialBundle?: WorkspaceBundle | null;
  skipAutoFetch?: boolean;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({
  children,
  initialBundle = null,
  skipAutoFetch = false,
}: WorkspaceProviderProps) {
  const { pushToast, dismissToast } = useGlobalToasts();

  const [authReady, setAuthReady] = useState(
    () => Boolean(initialBundle) || skipAutoFetch
  );
  const [isAuthenticated, setIsAuthenticated] = useState(() =>
    Boolean(initialBundle)
  );
  const [activeWorkspaceId, setActiveWorkspaceId] = useState(
    () => initialBundle?.workspace.id ?? 'arthovista-hq'
  );
  const [currentMember, setCurrentMember] = useState<TeamMember | null>(
    () => initialBundle?.currentUser ?? null
  );
  const [hasFinanceAccess, setHasFinanceAccess] = useState(() =>
    initialBundle
      ? (initialBundle.hasFinanceAccess ??
        Boolean(initialBundle.currentUser.isAdminRole))
      : false
  );
  const [sidebarCollapsed, setSidebarCollapsedState] = useState(false);

  const [tasks, setTasks] = useState<Task[]>(() => initialBundle?.tasks ?? []);
  const [projects, setProjects] = useState<Project[]>(
    () => initialBundle?.projects ?? []
  );
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>(
    () => initialBundle?.teamMembers ?? []
  );
  const [departments, setDepartments] = useState<DepartmentItem[]>(
    () => initialBundle?.departments ?? []
  );
  const [teams, setTeams] = useState<TeamItem[]>(
    () => initialBundle?.teams ?? []
  );
  const [roles, setRoles] = useState<RoleDefinition[]>(
    () => initialBundle?.roles ?? []
  );
  const [permissionsCatalog, setPermissionsCatalog] = useState<
    PermissionDefinition[]
  >(() => initialBundle?.permissionsCatalog ?? []);
  const [activities, setActivities] = useState<ActivityLogItem[]>(
    () => initialBundle?.activities ?? []
  );
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(
    () => initialBundle?.auditLogs ?? []
  );
  const [notifications, setNotifications] = useState<NotificationItem[]>(
    () => initialBundle?.notifications ?? []
  );
  const [unreadNotificationCount, setUnreadNotificationCount] = useState<number>(
    () =>
      initialBundle?.notificationUnreadCount ??
      (initialBundle?.notifications ?? []).filter((n) => !n.read).length
  );
  const [settings, setSettings] = useState<WorkspaceSettings>(
    () => initialBundle?.settings ?? DEFAULT_SETTINGS
  );
  const [notes, setNotes] = useState<WorkspaceNote[]>(
    () => initialBundle?.notes ?? []
  );
  const [workspaceMeta, setWorkspaceMeta] = useState<WorkspaceOption>(
    () =>
      initialBundle?.workspace ?? {
        id: 'arthovista-hq',
        name: 'ArthoVista Workspace',
        plan: 'Enterprise',
        memberCount: 0,
      }
  );

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [createTaskModalOpen, setCreateTaskModalOpen] = useState(false);
  const [createTaskDefaultProjectId, setCreateTaskDefaultProjectId] = useState<
    string | undefined
  >(undefined);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [createProjectModalOpen, setCreateProjectModalOpen] = useState(false);

  const tasksRef = useRef<Task[]>(tasks);
  const projectsRef = useRef<Project[]>(projects);
  const teamMembersRef = useRef<TeamMember[]>(teamMembers);
  const departmentsRef = useRef<DepartmentItem[]>(departments);
  const notesRef = useRef<WorkspaceNote[]>(notes);
  const currentMemberRef = useRef<TeamMember | null>(currentMember);
  const notificationsRef = useRef<NotificationItem[]>(notifications);
  const unreadCountRef = useRef<number>(unreadNotificationCount);
  const refreshInFlightRef = useRef<Promise<void> | null>(null);
  const taskDetailsInFlightRef = useRef<Map<string, Promise<void>>>(new Map());

  const trackedNotificationIds = useMemo(
    () => notifications.map((n) => n.id),
    [notifications]
  );

  const { notifyLocalMutation: notifyLocalNotificationMutation } =
    useNotificationRealtimeSync({
      initialUnreadCount: initialBundle?.notificationUnreadCount,
      trackedIds: trackedNotificationIds,
      enabled: isAuthenticated && !skipAutoFetch,
      trackSnapshot: false,
      onDelta: (delta) => {
        setNotifications((prev) => {
          if (delta.newItems.length === 0) {
            if (delta.stateUpdates.length === 0) {
              return prev;
            }
            const stateMap = new Map(delta.stateUpdates.map((s) => [s.id, s]));
            let anyStateChanged = false;
            for (const existing of prev) {
              const s = stateMap.get(existing.id);
              if (!s) continue;
              if (
                s.read !== existing.read ||
                (s.readAt ?? null) !== (existing.readAt ?? null) ||
                (s.archivedAt ?? null) !== (existing.archivedAt ?? null) ||
                s.archivedAt !== null
              ) {
                anyStateChanged = true;
                break;
              }
            }
            if (!anyStateChanged) {
              return prev;
            }
          }

          const asDtos: NotificationRecordDTO[] = prev.map((n) => ({
            id: n.id,
            workspaceId: n.workspaceId ?? activeWorkspaceId,
            userId: currentMemberRef.current?.id ?? '',
            actorId: n.actorId ?? null,
            category: n.category ?? 'GENERAL',
            eventType: n.eventType ?? 'GENERAL',
            severity: n.severity ?? 'INFO',
            title: n.title,
            message: n.message,
            timestamp: n.timestamp,
            read: n.read,
            readAt: n.readAt ?? null,
            archivedAt: n.archivedAt ?? null,
            link: n.link,
            targetId: n.targetId ?? null,
            targetType: n.targetType ?? null,
            metadataJson: '{}',
            createdAt: n.timestamp,
          }));
          const merged = applyDeltaToNotificationList({
            currentItems: asDtos,
            newItems: delta.newItems,
            stateUpdates: delta.stateUpdates,
            filters: { status: 'ALL', sort: 'newest' },
            prependNewItems: true,
            maxItems: 40,
          });
          if (!merged.changed) {
            return prev;
          }
          return merged.items.map((n) => ({
            id: n.id,
            userId: n.userId,
            workspaceId: n.workspaceId,
            actorId: n.actorId ?? undefined,
            category: n.category,
            eventType: n.eventType,
            severity: n.severity,
            title: n.title,
            message: n.message,
            timestamp: n.timestamp,
            read: n.read,
            readAt: n.readAt ?? undefined,
            archivedAt: n.archivedAt ?? undefined,
            link: n.link,
            targetId: n.targetId ?? undefined,
            targetType: n.targetType ?? undefined,
          }));
        });
        setUnreadNotificationCount((prevCount) =>
          prevCount === delta.unreadCount ? prevCount : delta.unreadCount
        );
      },
      onBroadcast: (broadcast) => {
        setUnreadNotificationCount((prevCount) =>
          prevCount === broadcast.unreadCount ? prevCount : broadcast.unreadCount
        );
        const idSet = new Set(broadcast.notificationIds ?? []);
        if (
          broadcast.operation === 'MARK_ALL_READ' ||
          broadcast.operation === 'MARK_READ' ||
          broadcast.operation === 'MARK_UNREAD' ||
          broadcast.operation === 'ARCHIVE' ||
          broadcast.operation === 'ARCHIVE_ALL_READ'
        ) {
          setNotifications((prev) => {
            let changed = false;
            const next: NotificationItem[] = [];
            for (const n of prev) {
              if (broadcast.operation === 'ARCHIVE' && idSet.has(n.id)) {
                changed = true;
                continue;
              }
              if (broadcast.operation === 'ARCHIVE_ALL_READ' && n.read) {
                changed = true;
                continue;
              }
              if (broadcast.operation === 'MARK_ALL_READ' && !n.read) {
                changed = true;
                next.push({ ...n, read: true });
                continue;
              }
              if (broadcast.operation === 'MARK_READ' && idSet.has(n.id) && !n.read) {
                changed = true;
                next.push({ ...n, read: true });
                continue;
              }
              if (
                broadcast.operation === 'MARK_UNREAD' &&
                idSet.has(n.id) &&
                (n.read || n.readAt !== null)
              ) {
                changed = true;
                next.push({ ...n, read: false, readAt: null });
                continue;
              }
              next.push(n);
            }
            return changed ? next : prev;
          });
        }
      },
    });

  useEffect(() => {
    notificationsRef.current = notifications;
  }, [notifications]);

  useEffect(() => {
    unreadCountRef.current = unreadNotificationCount;
  }, [unreadNotificationCount]);

  useEffect(() => {
    tasksRef.current = tasks;
  }, [tasks]);

  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);

  useEffect(() => {
    teamMembersRef.current = teamMembers;
  }, [teamMembers]);

  useEffect(() => {
    departmentsRef.current = departments;
  }, [departments]);

  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  useEffect(() => {
    currentMemberRef.current = currentMember;
  }, [currentMember]);

  const setSidebarCollapsed = useCallback((collapsed: boolean) => {
    setSidebarCollapsedState(collapsed);
    try {
      window.localStorage.setItem(SIDEBAR_PREF_KEY, String(collapsed));
    } catch {
      // ignore
    }
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsedState((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_PREF_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const clearWorkspaceState = useCallback(() => {
    setIsAuthenticated(false);
    setCurrentMember(null);
    setHasFinanceAccess(false);
    setTasks([]);
    setProjects([]);
    setTeamMembers([]);
    setDepartments([]);
    setTeams([]);
    setRoles([]);
    setPermissionsCatalog([]);
    setActivities([]);
    setAuditLogs([]);
    setNotifications([]);
    setUnreadNotificationCount(0);
    setNotes([]);
    setSelectedTaskId(null);
    setCreateTaskModalOpen(false);
    setCreateProjectModalOpen(false);
    setEditingTask(null);
  }, []);

  const applyWorkspaceBundle = useCallback((bundle: WorkspaceBundle) => {
    setCurrentMember(bundle.currentUser);
    setHasFinanceAccess(
      bundle.hasFinanceAccess ?? Boolean(bundle.currentUser.isAdminRole)
    );
    setWorkspaceMeta(bundle.workspace);
    setActiveWorkspaceId(bundle.workspace.id);
    setProjects(bundle.projects);
    setTasks(bundle.tasks);
    setTeamMembers(bundle.teamMembers);
    setDepartments(bundle.departments);
    setTeams(bundle.teams);
    setRoles(bundle.roles);
    setPermissionsCatalog(bundle.permissionsCatalog);
    setNotifications(bundle.notifications);
    setUnreadNotificationCount(
      bundle.notificationUnreadCount ??
        bundle.notifications.filter((n) => !n.read).length
    );
    setNotes(bundle.notes);
    setSettings(bundle.settings);
    setActivities(bundle.activities);
    setAuditLogs(bundle.auditLogs);
    setIsAuthenticated(true);
    setAuthReady(true);
  }, []);

  const refreshWorkspace = useCallback(async () => {
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }
    const promise = (async () => {
      try {
        const res = await getWorkspaceDataAction();
        if (!res.ok) {
          clearWorkspaceState();
          setAuthReady(true);
          return;
        }
        applyWorkspaceBundle(res.data);
      } finally {
        refreshInFlightRef.current = null;
      }
    })();
    refreshInFlightRef.current = promise;
    return promise;
  }, [applyWorkspaceBundle, clearWorkspaceState]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const savedCollapsed = window.localStorage.getItem(SIDEBAR_PREF_KEY);
        if (savedCollapsed === 'true') {
          setSidebarCollapsedState(true);
        }
      } catch {
        // ignore
      }
    });

    // Skip client RPC when SSR initialBundle was hydrated or route skips auto-fetch
    if (
      skipAutoFetch ||
      initialBundle !== null ||
      (typeof window !== 'undefined' && window.location.pathname === '/login')
    ) {
      queueMicrotask(() => {
        if (active) setAuthReady(true);
      });
      return () => {
        active = false;
      };
    }

    getWorkspaceDataAction()
      .then((res) => {
        if (!active) return;
        if (!res.ok) {
          clearWorkspaceState();
          setAuthReady(true);
          return;
        }
        applyWorkspaceBundle(res.data);
      })
      .catch(() => {
        if (!active) return;
        clearWorkspaceState();
        setAuthReady(true);
      });

    return () => {
      active = false;
    };
  }, [applyWorkspaceBundle, clearWorkspaceState, initialBundle, skipAutoFetch]);

  const loginWithCredentials = useCallback(
    async (
      email: string,
      password: string,
      preferredRole?: LoginRole
    ): Promise<{ ok: boolean; error?: string }> => {
      let res: ActionResult<LoginActionData>;
      try {
        const response = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, role: preferredRole }),
          cache: 'no-store',
        });
        res = (await response.json()) as ActionResult<LoginActionData>;
      } catch {
        return { ok: false, error: 'Network error while signing in.' };
      }
      if (!res.ok) {
        return { ok: false, error: res.error };
      }
      if (res.data.workspace) {
        applyWorkspaceBundle(res.data.workspace);
      } else {
        setCurrentMember(res.data.user);
        setIsAuthenticated(true);
        setAuthReady(true);
      }
      pushToast({
        title: `Signed in as ${res.data.user.name}`,
        description: `${res.data.user.loginRole} · ${res.data.user.systemRole}`,
        variant: 'success',
      });
      return { ok: true };
    },
    [applyWorkspaceBundle, pushToast]
  );

  const logout = useCallback(async () => {
    await logoutAction();
    clearWorkspaceState();
    pushToast({
      title: 'Signed out of ArthoVista Workspace',
      variant: 'default',
    });
  }, [clearWorkspaceState, pushToast]);

  const hasPermission = useCallback(
    (permission: PermissionKey) => hasClientPermission(currentMember, permission),
    [currentMember]
  );

  const hasRole = useCallback(
    (role: UserRole | UserRole[]) => hasClientRole(currentMember, role),
    [currentMember]
  );

  const permissions = useMemo<DerivedPermissions>(() => {
    const isViewer = currentMember?.systemRole === 'VIEWER';
    const canCreateUsers = hasPermission('users.create');
    const canEditUsers = hasPermission('users.edit');
    const canManageRoles = hasPermission('users.manage_roles');
    return {
      canCreateProject: hasPermission('projects.create'),
      canEditProject: hasPermission('projects.edit'),
      canDeleteProject: hasPermission('projects.delete'),
      canManageProjectMembers: hasPermission('projects.manage_members'),
      canCreateTask: hasPermission('tasks.create'),
      canCreateSelfTask: Boolean(
        !isViewer &&
          (hasPermission('tasks.create') ||
            (currentMember?.systemRole === 'EMPLOYEE' &&
              hasPermission('tasks.view')))
      ),
      canEditTask: hasPermission('tasks.edit'),
      canDeleteTask: hasPermission('tasks.delete'),
      canAssignTask: hasPermission('tasks.assign'),
      canUpdateTaskStatus: hasPermission('tasks.update_status'),
      canViewUsers: hasPermission('users.view'),
      canCreateUsers,
      canEditUsers,
      canDeleteUsers: hasPermission('users.delete'),
      canManageRoles,
      canManageTeam: canCreateUsers || canEditUsers || canManageRoles,
      canViewAnalytics: hasPermission('analytics.view'),
      canViewTeamAnalytics: hasPermission('analytics.team_view'),
      canViewSettings: hasPermission('settings.view'),
      canEditSettings: hasPermission('settings.manage'),
      canViewAuditLogs: Boolean(
        currentMember?.isAdminRole || currentMember?.systemRole === 'ADMIN'
      ),
      isReadOnly: Boolean(isViewer),
    };
  }, [currentMember, hasPermission]);

  const memberMap = useMemo(() => {
    const map = new Map<string, TeamMember>();
    for (const m of teamMembers) map.set(m.id, m);
    return map;
  }, [teamMembers]);

  const projectMap = useMemo(() => {
    const map = new Map<string, Project>();
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [projects]);

  const getMemberById = useCallback(
    (id?: string) => (id ? memberMap.get(id) : undefined),
    [memberMap]
  );

  const getProjectById = useCallback(
    (id?: string) => (id ? projectMap.get(id) : undefined),
    [projectMap]
  );

  const activeWorkspace = useMemo<WorkspaceOption>(
    () => ({
      id: activeWorkspaceId || settings.workspaceSlug,
      name: settings.workspaceName || workspaceMeta.name,
      plan: settings.workspacePlan || workspaceMeta.plan,
      memberCount: teamMembers.length || workspaceMeta.memberCount,
    }),
    [activeWorkspaceId, settings.workspaceName, settings.workspacePlan, settings.workspaceSlug, teamMembers.length, workspaceMeta]
  );

  const workspaces = useMemo<WorkspaceOption[]>(
    () => [activeWorkspace],
    [activeWorkspace]
  );

  // Task operations
  const createTask = useCallback(
    async (input: CreateTaskInput): Promise<Task | null> => {
      const proj = projectsRef.current.find((p) => p.id === input.projectId);
      const actorId = currentMemberRef.current?.id ?? '';
      const tempId = `temp-task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const existingCount = tasksRef.current.filter(
        (t) => t.projectId === input.projectId
      ).length;
      const tempCode = `${proj?.code ?? 'TSK'}-${101 + existingCount}`;
      const nowIso = new Date().toISOString();

      const optimisticTask: Task = {
        id: tempId,
        code: tempCode,
        title: input.title.trim(),
        description: input.description.trim(),
        projectId: input.projectId,
        assignedById: actorId,
        assigneeId: input.assigneeId || actorId,
        priority: input.priority,
        status: input.status,
        startDate: input.startDate,
        dueDate: input.dueDate,
        plannedDate: input.plannedDate ?? input.startDate,
        taskSource:
          currentMemberRef.current?.systemRole === 'EMPLOYEE'
            ? 'SELF_ASSIGNED'
            : 'ADMIN_ASSIGNED',
        estimatedMinutes: input.estimatedMinutes ?? null,
        plannerNotes: input.plannerNotes ?? '',
        createdAt: nowIso,
        attachments: input.attachments ?? [],
        comments: [],
        history: [
          {
            id: `temp-hist-${Date.now()}`,
            actorId,
            action: `Created task (${input.status})`,
            timestamp: nowIso,
          },
        ],
      };

      setTasks((prev) => [optimisticTask, ...prev]);
      pushToast({
        title: `Task ${optimisticTask.code} created`,
        description: optimisticTask.title,
        variant: 'success',
      });

      void createTaskAction(input).then((res) => {
        if (!res.ok) {
          setTasks((prev) => prev.filter((t) => t.id !== tempId));
          setSelectedTaskId((cur) => (cur === tempId ? null : cur));
          pushToast({
            title: 'Action blocked',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setTasks((prev) => prev.map((t) => (t.id === tempId ? res.data : t)));
        setSelectedTaskId((cur) => (cur === tempId ? res.data.id : cur));
        if (!proj && res.data.projectId) {
          void getProjectByIdAction(res.data.projectId).then((projRes) => {
            if (projRes.ok) {
              setProjects((prev) =>
                prev.some((p) => p.id === projRes.data.id)
                  ? prev
                  : [projRes.data, ...prev]
              );
            } else {
              void refreshWorkspace();
            }
          });
        }
      });

      return optimisticTask;
    },
    [pushToast, refreshWorkspace]
  );

function mergeUpdatedTaskPayload(existing: Task, incoming: Task): Task {
  if (incoming.detailsLoaded || !existing.detailsLoaded) {
    return incoming;
  }

  const attachmentCount = incoming.attachmentCount ?? existing.attachments.length;
  const commentCount = incoming.commentCount ?? existing.comments.length;
  const historyCount = incoming.historyCount ?? existing.history.length;
  const countsMatch =
    existing.attachments.length === attachmentCount &&
    existing.comments.length === commentCount &&
    existing.history.length === historyCount;

  return {
    ...incoming,
    attachments: existing.attachments,
    comments: existing.comments,
    history: existing.history,
    detailsLoaded: countsMatch,
  };
}

  const updateTask = useCallback(
    async (taskId: string, updates: Partial<Task>): Promise<boolean> => {
      const previous = tasksRef.current.find((t) => t.id === taskId);
      if (previous) {
        setTasks((prev) =>
          prev.map((t) => (t.id === taskId ? { ...t, ...updates } : t))
        );
      }
      if (taskId.startsWith('temp-')) return true;

      void updateTaskAction(taskId, updates).then((res) => {
        if (!res.ok) {
          if (previous) {
            setTasks((prev) =>
              prev.map((t) => (t.id === taskId ? previous : t))
            );
          }
          pushToast({
            title: 'Update denied',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId ? mergeUpdatedTaskPayload(t, res.data) : t
          )
        );
      });
      return true;
    },
    [pushToast]
  );

  const updateTaskStatus = useCallback(
    async (taskId: string, status: TaskStatus): Promise<boolean> => {
      const previous = tasksRef.current.find((t) => t.id === taskId);
      if (previous) {
        setTasks((prev) =>
          prev.map((t) => (t.id === taskId ? { ...t, status } : t))
        );
      }
      if (taskId.startsWith('temp-')) return true;

      pushToast({ title: `Status updated to ${status}`, variant: 'success' });

      void updateTaskStatusAction(taskId, status).then((res) => {
        if (!res.ok) {
          if (previous) {
            setTasks((prev) =>
              prev.map((t) => (t.id === taskId ? previous : t))
            );
          }
          pushToast({
            title: 'Status update denied',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId ? mergeUpdatedTaskPayload(t, res.data) : t
          )
        );
      });
      return true;
    },
    [pushToast]
  );

  const deleteTask = useCallback(
    async (taskId: string): Promise<boolean> => {
      const target = tasksRef.current.find((t) => t.id === taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      setSelectedTaskId((cur) => (cur === taskId ? null : cur));
      if (target) {
        pushToast({
          title: `Deleted ${target.code}`,
          description: target.title,
          variant: 'warning',
        });
      }
      if (taskId.startsWith('temp-')) return true;

      void deleteTaskAction(taskId).then((res) => {
        if (!res.ok && target) {
          setTasks((prev) => [target, ...prev]);
          pushToast({
            title: 'Delete denied',
            description: res.error,
            variant: 'danger',
          });
        }
      });
      return true;
    },
    [pushToast]
  );

  const addTaskComment = useCallback(
    async (
      taskId: string,
      content: string,
      kind?: 'comment' | 'admin_note',
      targetUserId?: string
    ): Promise<boolean> => {
      const trimmed = content.trim();
      if (!trimmed) return false;

      const previous = tasksRef.current.find((t) => t.id === taskId);
      const actor = currentMemberRef.current;
      const tempComment = {
        id: `temp-cmt-${Date.now()}`,
        authorId: actor?.id ?? '',
        authorName: actor?.name,
        authorRole: actor?.loginRole,
        content: trimmed,
        kind: kind ?? 'comment',
        targetUserId,
        createdAt: new Date().toISOString(),
        replies: [],
      };
      if (previous) {
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? { ...t, comments: [...t.comments, tempComment] }
              : t
          )
        );
      }
      pushToast({ title: 'Comment posted', variant: 'success' });

      if (taskId.startsWith('temp-')) return true;

      void addTaskCommentAction({
        taskId,
        content: trimmed,
        kind,
        targetUserId,
      }).then((res) => {
        if (!res.ok) {
          if (previous) {
            setTasks((prev) =>
              prev.map((t) => (t.id === taskId ? previous : t))
            );
          }
          pushToast({
            title: 'Comment blocked',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setTasks((prev) => prev.map((t) => (t.id === taskId ? res.data : t)));
      });
      return true;
    },
    [pushToast]
  );

  const addTaskCommentReply = useCallback(
    async (
      taskId: string,
      commentId: string,
      content: string
    ): Promise<boolean> => {
      const trimmed = content.trim();
      if (!trimmed) return false;

      const previous = tasksRef.current.find((t) => t.id === taskId);
      const actor = currentMemberRef.current;
      const tempReply = {
        id: `temp-rpl-${Date.now()}`,
        authorId: actor?.id ?? '',
        authorName: actor?.name,
        authorRole: actor?.loginRole ?? 'IT',
        content: trimmed,
        createdAt: new Date().toISOString(),
      };
      if (previous) {
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  comments: t.comments.map((c) =>
                    c.id === commentId
                      ? { ...c, replies: [...(c.replies ?? []), tempReply] }
                      : c
                  ),
                }
              : t
          )
        );
      }
      pushToast({ title: 'Reply posted', variant: 'success' });

      if (taskId.startsWith('temp-') || commentId.startsWith('temp-')) return true;

      void addTaskCommentReplyAction({
        taskId,
        commentId,
        content: trimmed,
      }).then((res) => {
        if (!res.ok) {
          if (previous) {
            setTasks((prev) =>
              prev.map((t) => (t.id === taskId ? previous : t))
            );
          }
          pushToast({
            title: 'Reply blocked',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setTasks((prev) => prev.map((t) => (t.id === taskId ? res.data : t)));
      });
      return true;
    },
    [pushToast]
  );

  // Notes
  const addNote = useCallback(
    async (input: {
      title: string;
      content: string;
      projectId?: string | null;
      taskId?: string | null;
      mentionedUserId?: string | null;
      pinned?: boolean;
    }): Promise<WorkspaceNote | null> => {
      const res = await createNoteAction(input);
      if (!res.ok) {
        pushToast({ title: 'Unable to save note', description: res.error, variant: 'danger' });
        return null;
      }
      setNotes((prev) => [res.data, ...prev]);
      pushToast({ title: 'Note saved', variant: 'success' });
      return res.data;
    },
    [pushToast]
  );

  const updateNote = useCallback(
    async (
      id: string,
      updates: Partial<Omit<WorkspaceNote, 'projectId' | 'taskId' | 'mentionedUserId'>> & {
        projectId?: string | null;
        taskId?: string | null;
        mentionedUserId?: string | null;
      }
    ) => {
      setNotes((prev) =>
        prev.map((n) =>
          n.id === id
            ? {
                ...n,
                ...updates,
                projectId:
                  updates.projectId === null
                    ? undefined
                    : updates.projectId !== undefined
                      ? updates.projectId
                      : n.projectId,
                taskId:
                  updates.taskId === null
                    ? undefined
                    : updates.taskId !== undefined
                      ? updates.taskId
                      : n.taskId,
                mentionedUserId:
                  updates.mentionedUserId === null
                    ? undefined
                    : updates.mentionedUserId !== undefined
                      ? updates.mentionedUserId
                      : n.mentionedUserId,
              }
            : n
        )
      );
      const res = await updateNoteAction(id, updates);
      if (!res.ok) {
        pushToast({ title: 'Note update blocked', description: res.error, variant: 'danger' });
        return;
      }
      setNotes((prev) => prev.map((n) => (n.id === id ? res.data : n)));
    },
    [pushToast]
  );

  const deleteNote = useCallback(
    async (id: string) => {
      const previous = notesRef.current.find((n) => n.id === id);
      setNotes((prev) => prev.filter((n) => n.id !== id));
      pushToast({ title: 'Note deleted', variant: 'warning' });
      if (id.startsWith('temp-')) return;

      void deleteNoteAction(id).then((res) => {
        if (!res.ok && previous) {
          setNotes((prev) => [previous, ...prev]);
          pushToast({
            title: 'Delete blocked',
            description: res.error,
            variant: 'danger',
          });
        }
      });
    },
    [pushToast]
  );

  // Projects
  const createProject = useCallback(
    async (input: CreateProjectInput): Promise<Project | null> => {
      const tempId = `temp-proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const dept = departmentsRef.current.find((d) => d.id === input.departmentId);
      const ownerId = input.ownerId || currentMemberRef.current?.id || '';
      const ownerMember = teamMembersRef.current.find((m) => m.id === ownerId);
      const nonAdminMemberIds = (input.memberIds ?? []).filter(
        (id) => !isAdminMember(teamMembersRef.current.find((m) => m.id === id))
      );
      const memberIds = Array.from(
        new Set(
          isAdminMember(ownerMember)
            ? nonAdminMemberIds
            : [ownerId, ...nonAdminMemberIds]
        )
      );
      const derivedCode =
        input.code.trim().toUpperCase() ||
        input.name
          .trim()
          .split(/\s+/)
          .map((w) => w[0] ?? '')
          .join('')
          .slice(0, 4)
          .toUpperCase();

      const optimisticProject: Project = {
        id: tempId,
        code: derivedCode,
        name: input.name.trim(),
        description: input.description.trim(),
        ownerId,
        memberIds,
        startDate: input.startDate,
        deadline: input.deadline,
        status: input.status,
        department: (dept?.name ??
          input.department ??
          currentMemberRef.current?.department ??
          'IT') as DepartmentName,
        departmentId: dept?.id ?? input.departmentId ?? '',
      };

      setProjects((prev) => [optimisticProject, ...prev]);
      pushToast({
        title: `Project "${optimisticProject.name}" created`,
        variant: 'success',
      });

      void createProjectAction(input).then((res) => {
        if (!res.ok) {
          setProjects((prev) => prev.filter((p) => p.id !== tempId));
          pushToast({
            title: 'Create project denied',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setProjects((prev) =>
          prev.map((p) => (p.id === tempId ? res.data : p))
        );
        setTasks((prev) =>
          prev.map((t) =>
            t.projectId === tempId ? { ...t, projectId: res.data.id } : t
          )
        );
      });

      return optimisticProject;
    },
    [pushToast]
  );

  const updateProject = useCallback(
    async (projectId: string, updates: Partial<Project>): Promise<boolean> => {
      const previous = projectsRef.current.find((p) => p.id === projectId);
      const nextDept = updates.departmentId
        ? departmentsRef.current.find((d) => d.id === updates.departmentId)
        : undefined;
      const normalizedUpdates: Partial<Project> = {
        ...updates,
        ...(nextDept ? { department: nextDept.name } : {}),
      };
      if (previous) {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId ? { ...p, ...normalizedUpdates } : p
          )
        );
      }
      pushToast({ title: 'Project updated', variant: 'success' });
      if (projectId.startsWith('temp-')) return true;

      void updateProjectAction(projectId, updates).then((res) => {
        if (!res.ok) {
          if (previous) {
            setProjects((prev) =>
              prev.map((p) => (p.id === projectId ? previous : p))
            );
          }
          pushToast({
            title: 'Project update denied',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setProjects((prev) =>
          prev.map((p) => (p.id === projectId ? res.data : p))
        );
      });
      return true;
    },
    [pushToast]
  );

  const deleteProject = useCallback(
    async (projectId: string): Promise<boolean> => {
      const previousProject = projectsRef.current.find((p) => p.id === projectId);
      const previousTasks = tasksRef.current.filter((t) => t.projectId === projectId);
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      setTasks((prev) => prev.filter((t) => t.projectId !== projectId));
      pushToast({ title: 'Project deleted', variant: 'warning' });
      if (projectId.startsWith('temp-')) return true;

      void deleteProjectAction(projectId).then((res) => {
        if (!res.ok) {
          if (previousProject) {
            setProjects((prev) => [previousProject, ...prev]);
          }
          if (previousTasks.length > 0) {
            setTasks((prev) => [...previousTasks, ...prev]);
          }
          pushToast({
            title: 'Delete project denied',
            description: res.error,
            variant: 'danger',
          });
        }
      });
      return true;
    },
    [pushToast]
  );

  const addProjectMember = useCallback(
    async (projectId: string, userId: string): Promise<boolean> => {
      const previous = projectsRef.current.find((p) => p.id === projectId);
      if (previous && !previous.memberIds.includes(userId)) {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId
              ? { ...p, memberIds: [...p.memberIds, userId] }
              : p
          )
        );
      }
      pushToast({ title: 'Member added to project', variant: 'success' });
      if (projectId.startsWith('temp-')) return true;

      void addProjectMemberAction(projectId, userId).then((res) => {
        if (!res.ok) {
          if (previous) {
            setProjects((prev) =>
              prev.map((p) => (p.id === projectId ? previous : p))
            );
          }
          pushToast({
            title: 'Member update denied',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setProjects((prev) =>
          prev.map((p) => (p.id === projectId ? res.data : p))
        );
      });
      return true;
    },
    [pushToast]
  );

  const removeProjectMember = useCallback(
    async (projectId: string, userId: string): Promise<boolean> => {
      const previous = projectsRef.current.find((p) => p.id === projectId);
      if (previous) {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId
              ? { ...p, memberIds: p.memberIds.filter((id) => id !== userId) }
              : p
          )
        );
      }
      pushToast({ title: 'Member removed from project', variant: 'default' });
      if (projectId.startsWith('temp-')) return true;

      void removeProjectMemberAction(projectId, userId).then((res) => {
        if (!res.ok) {
          if (previous) {
            setProjects((prev) =>
              prev.map((p) => (p.id === projectId ? previous : p))
            );
          }
          pushToast({
            title: 'Member removal denied',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setProjects((prev) =>
          prev.map((p) => (p.id === projectId ? res.data : p))
        );
      });
      return true;
    },
    [pushToast]
  );

  // User Management
  const createEmployeeAccount = useCallback(
    async (
      input: CreateUserInput
    ): Promise<{ user: TeamMember; temporaryPassword?: string } | null> => {
      const res = await createEmployeeAccountAction(input);
      if (!res.ok) {
        pushToast({ title: 'Create employee failed', description: res.error, variant: 'danger' });
        return null;
      }
      setTeamMembers((prev) =>
        [...prev, res.data.user].sort((a, b) => a.name.localeCompare(b.name))
      );
      setRoles((prev) =>
        prev.map((r) =>
          r.id === res.data.user.roleId ? { ...r, userCount: r.userCount + 1 } : r
        )
      );
      pushToast({
        title: `${res.data.user.name} account created`,
        variant: 'success',
      });
      return res.data;
    },
    [pushToast]
  );

  const createUser = useCallback(
    async (input: CreateUserInput): Promise<TeamMember | null> => {
      const res = await createEmployeeAccount(input);
      return res ? res.user : null;
    },
    [createEmployeeAccount]
  );

  const resetEmployeePassword = useCallback(
    async (
      id: string,
      input: {
        password?: string;
        autoGenerate?: boolean;
        requirePasswordChange?: boolean;
      }
    ): Promise<{ user: TeamMember; temporaryPassword?: string } | null> => {
      const res = await resetEmployeePasswordAction(id, input);
      if (!res.ok) {
        pushToast({
          title: 'Password reset failed',
          description: res.error,
          variant: 'danger',
        });
        return null;
      }
      setTeamMembers((prev) =>
        prev.map((m) => (m.id === id ? res.data.user : m))
      );
      pushToast({
        title: `Password reset for ${res.data.user.name}`,
        variant: 'success',
      });
      return res.data;
    },
    [pushToast]
  );

  const updateUser = useCallback(
    async (id: string, updates: UpdateUserInput): Promise<TeamMember | null> => {
      const res = await updateTeamMemberAction(id, updates);
      if (!res.ok) {
        pushToast({ title: 'User update denied', description: res.error, variant: 'danger' });
        return null;
      }
      setTeamMembers((prev) => prev.map((m) => (m.id === id ? res.data : m)));
      if (currentMemberRef.current?.id === id) {
        if (updates.roleId && updates.roleId !== currentMemberRef.current.roleId) {
          await refreshWorkspace();
        } else {
          setCurrentMember((prev) =>
            prev ? { ...res.data, permissions: res.data.permissions ?? prev.permissions } : res.data
          );
        }
      }
      pushToast({ title: 'User updated', variant: 'success' });
      return res.data;
    },
    [pushToast, refreshWorkspace]
  );

  const deleteUser = useCallback(
    async (
      id: string,
      options?: {
        reassignToUserId?: string | null;
        acknowledgeOutstanding?: boolean;
      }
    ): Promise<boolean> => {
      const res = await deleteTeamMemberAction(id, options);
      if (!res.ok) {
        pushToast({ title: 'Delete user denied', description: res.error, variant: 'danger' });
        return false;
      }
      setTeamMembers((prev) => prev.filter((m) => m.id !== id));
      pushToast({
        title: 'User soft-deleted safely',
        description: 'Historical projects, tasks, and audit logs were preserved.',
        variant: 'warning',
      });
      return true;
    },
    [pushToast]
  );

  // Roles & Permissions
  const createRole = useCallback(
    async (input: {
      name: string;
      description: string;
      permissions?: PermissionKey[];
      duplicateFromRoleId?: string;
    }): Promise<RoleDefinition | null> => {
      const res = await createRoleAction({
        name: input.name,
        description: input.description,
        permissions: input.permissions,
        cloneFromRoleId: input.duplicateFromRoleId,
      });
      if (!res.ok) {
        pushToast({ title: 'Create role denied', description: res.error, variant: 'danger' });
        return null;
      }
      setRoles((prev) => [...prev, res.data]);
      pushToast({
        title: `Role "${res.data.name}" created`,
        variant: 'success',
      });
      return res.data;
    },
    [pushToast]
  );

  const updateRole = useCallback(
    async (
      id: string,
      updates: {
        name?: string;
        description?: string;
        permissions?: PermissionKey[];
      }
    ): Promise<RoleDefinition | null> => {
      const res = await updateRolePermissionsAction(
        id,
        updates.permissions ?? [],
        updates.description
      );
      if (!res.ok) {
        pushToast({ title: 'Role update denied', description: res.error, variant: 'danger' });
        return null;
      }
      setRoles((prev) => prev.map((r) => (r.id === id ? res.data : r)));
      if (currentMemberRef.current?.roleId === id) {
        setCurrentMember((prev) =>
          prev ? { ...prev, permissions: res.data.permissions } : null
        );
      }
      pushToast({ title: `Role "${res.data.name}" saved`, variant: 'success' });
      return res.data;
    },
    [pushToast]
  );

  const deleteRole = useCallback(
    async (id: string): Promise<boolean> => {
      const res = await deleteRoleAction(id);
      if (!res.ok) {
        pushToast({ title: 'Delete role denied', description: res.error, variant: 'danger' });
        return false;
      }
      setRoles((prev) => prev.filter((r) => r.id !== id));
      pushToast({ title: 'Custom role deleted', variant: 'warning' });
      return true;
    },
    [pushToast]
  );

  // Profile, notifications, settings
  const updateProfile = useCallback(
    async (updates: {
      name?: string;
      roleTitle?: string;
      location?: string;
      bio?: string;
      availability?: TeamMember['availability'];
    }): Promise<boolean> => {
      const res = await updateMyProfileAction(updates);
      if (!res.ok) {
        pushToast({ title: 'Profile update denied', description: res.error, variant: 'danger' });
        return false;
      }
      setCurrentMember(res.data);
      setTeamMembers((prev) =>
        prev.map((m) => (m.id === res.data.id ? res.data : m))
      );
      pushToast({ title: 'Profile updated', variant: 'success' });
      return true;
    },
    [pushToast]
  );

  const syncNotificationUnreadCount = useCallback((count: number) => {
    setUnreadNotificationCount(Math.max(0, count));
  }, []);

  const markNotificationRead = useCallback(
    async (id: string): Promise<boolean> => {
      const prevNotifications = notificationsRef.current;
      const prevUnread = unreadCountRef.current;
      const target = prevNotifications.find((n) => n.id === id);

      if (target && !target.read) {
        setNotifications((prev) =>
          prev.map((n) => (n.id === id ? { ...n, read: true } : n))
        );
        setUnreadNotificationCount((c) => Math.max(0, c - 1));
      }

      const res = await markNotificationReadAction(id);
      if (!res.ok) {
        setNotifications(prevNotifications);
        setUnreadNotificationCount(prevUnread);
        pushToast({
          title: 'Failed to update notification',
          description: res.error,
          variant: 'danger',
        });
        return false;
      }

      const nextUnread =
        typeof res.data?.unreadCount === 'number'
          ? res.data.unreadCount
          : Math.max(0, prevUnread - (target && !target.read ? 1 : 0));
      setUnreadNotificationCount(nextUnread);
      notifyLocalNotificationMutation({
        operation: 'MARK_READ',
        notificationIds: [id],
        unreadCount: nextUnread,
      });
      return true;
    },
    [pushToast, notifyLocalNotificationMutation]
  );

  const markNotificationUnread = useCallback(
    async (id: string): Promise<boolean> => {
      const prevNotifications = notificationsRef.current;
      const prevUnread = unreadCountRef.current;
      const target = prevNotifications.find((n) => n.id === id);

      if (target && target.read) {
        setNotifications((prev) =>
          prev.map((n) =>
            n.id === id ? { ...n, read: false, readAt: null } : n
          )
        );
        setUnreadNotificationCount((c) => c + 1);
      }

      const res = await markNotificationUnreadAction(id);
      if (!res.ok) {
        setNotifications(prevNotifications);
        setUnreadNotificationCount(prevUnread);
        pushToast({
          title: 'Failed to mark notification unread',
          description: res.error,
          variant: 'danger',
        });
        return false;
      }

      setUnreadNotificationCount(res.data.unreadCount);
      notifyLocalNotificationMutation({
        operation: 'MARK_UNREAD',
        notificationIds: [id],
        unreadCount: res.data.unreadCount,
      });
      return true;
    },
    [pushToast, notifyLocalNotificationMutation]
  );

  const markAllNotificationsRead = useCallback(async (): Promise<boolean> => {
    const prevNotifications = notificationsRef.current;
    const prevUnread = unreadCountRef.current;

    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setUnreadNotificationCount(0);

    const res = await markAllNotificationsReadAction();
    if (!res.ok) {
      setNotifications(prevNotifications);
      setUnreadNotificationCount(prevUnread);
      pushToast({
        title: 'Failed to mark notifications read',
        description: res.error,
        variant: 'danger',
      });
      return false;
    }

    const nextUnread =
      typeof res.data?.unreadCount === 'number' ? res.data.unreadCount : 0;
    setUnreadNotificationCount(nextUnread);
    notifyLocalNotificationMutation({
      operation: 'MARK_ALL_READ',
      unreadCount: nextUnread,
    });
    pushToast({ title: 'All notifications marked as read', variant: 'default' });
    return true;
  }, [pushToast, notifyLocalNotificationMutation]);

  const archiveNotification = useCallback(
    async (id: string): Promise<boolean> => {
      const prevNotifications = notificationsRef.current;
      const prevUnread = unreadCountRef.current;
      const target = prevNotifications.find((n) => n.id === id);

      setNotifications((prev) => prev.filter((n) => n.id !== id));
      if (target && !target.read) {
        setUnreadNotificationCount((c) => Math.max(0, c - 1));
      }

      const res = await archiveNotificationAction(id);
      if (!res.ok) {
        setNotifications(prevNotifications);
        setUnreadNotificationCount(prevUnread);
        pushToast({
          title: 'Failed to archive notification',
          description: res.error,
          variant: 'danger',
        });
        return false;
      }

      setUnreadNotificationCount(res.data.unreadCount);
      notifyLocalNotificationMutation({
        operation: 'ARCHIVE',
        notificationIds: [id],
        unreadCount: res.data.unreadCount,
      });
      return true;
    },
    [pushToast, notifyLocalNotificationMutation]
  );

  const restoreNotification = useCallback(
    async (id: string): Promise<boolean> => {
      const res = await restoreNotificationAction(id);
      if (!res.ok) {
        pushToast({
          title: 'Failed to restore notification',
          description: res.error,
          variant: 'danger',
        });
        return false;
      }
      setUnreadNotificationCount(res.data.unreadCount);
      notifyLocalNotificationMutation({
        operation: 'RESTORE',
        notificationIds: [id],
        unreadCount: res.data.unreadCount,
      });
      return true;
    },
    [pushToast, notifyLocalNotificationMutation]
  );

  const archiveAllReadNotifications = useCallback(async (): Promise<boolean> => {
    const prevNotifications = notificationsRef.current;
    setNotifications((prev) => prev.filter((n) => !n.read));

    const res = await archiveAllReadNotificationsAction();
    if (!res.ok) {
      setNotifications(prevNotifications);
      pushToast({
        title: 'Failed to archive read notifications',
        description: res.error,
        variant: 'danger',
      });
      return false;
    }

    setUnreadNotificationCount(res.data.unreadCount);
    notifyLocalNotificationMutation({
      operation: 'ARCHIVE_ALL_READ',
      unreadCount: res.data.unreadCount,
    });
    pushToast({ title: 'Read notifications archived', variant: 'default' });
    return true;
  }, [pushToast, notifyLocalNotificationMutation]);

  const updateSettings = useCallback(
    async (updates: Partial<WorkspaceSettings>): Promise<boolean> => {
      const res = await updateWorkspaceSettingsAction(updates);
      if (!res.ok) {
        pushToast({ title: 'Settings update denied', description: res.error, variant: 'danger' });
        return false;
      }
      setSettings(res.data);
      pushToast({ title: 'Workspace settings saved', variant: 'success' });
      return true;
    },
    [pushToast]
  );

  const ensureTaskDetailsLoaded = useCallback(async (taskId: string) => {
    const existing = tasksRef.current.find((t) => t.id === taskId);
    if (!existing || existing.detailsLoaded !== false) {
      return;
    }

    const inFlight = taskDetailsInFlightRef.current.get(taskId);
    if (inFlight) {
      return inFlight;
    }

    const promise = (async () => {
      try {
        const res = await getTaskByIdAction(taskId);
        if (!res.ok) return;
        const hydrated = { ...res.data, detailsLoaded: true };
        setTasks((prev) =>
          prev.map((t) => (t.id === taskId ? hydrated : t))
        );
        setEditingTask((prev) =>
          prev && prev.id === taskId ? hydrated : prev
        );
      } finally {
        taskDetailsInFlightRef.current.delete(taskId);
      }
    })();

    taskDetailsInFlightRef.current.set(taskId, promise);
    return promise;
  }, []);

  const upsertTasksInState = useCallback((items: Task[]) => {
    if (items.length === 0) return;
    const byId = new Map(items.map((item) => [item.id, item]));
    setTasks((prev) => {
      const updated = prev.map((existing) => byId.get(existing.id) ?? existing);
      const existingIds = new Set(prev.map((t) => t.id));
      const newOnes = items.filter((item) => !existingIds.has(item.id));
      return newOnes.length > 0 ? [...newOnes, ...updated] : updated;
    });
    setEditingTask((prev) => (prev ? (byId.get(prev.id) ?? prev) : null));
  }, []);

  const openTaskDrawer = useCallback(
    (taskId: string | null) => {
      setSelectedTaskId(taskId);
      if (taskId) {
        void ensureTaskDetailsLoaded(taskId);
      }
    },
    [ensureTaskDetailsLoaded]
  );

  const openCreateTaskModal = useCallback((defaultProjectId?: string) => {
    setEditingTask(null);
    setCreateTaskDefaultProjectId(defaultProjectId);
    setCreateTaskModalOpen(true);
  }, []);

  const openEditTaskModal = useCallback(
    (task: Task | null) => {
      setEditingTask(task);
      setCreateTaskDefaultProjectId(task?.projectId);
      setCreateTaskModalOpen(Boolean(task));
      if (task && task.detailsLoaded === false) {
        void ensureTaskDetailsLoaded(task.id);
      }
    },
    [ensureTaskDetailsLoaded]
  );

  const closeCreateTaskModal = useCallback(() => {
    setCreateTaskModalOpen(false);
    setEditingTask(null);
    setCreateTaskDefaultProjectId(undefined);
  }, []);

  const openCreateProjectModal = useCallback(() => setCreateProjectModalOpen(true), []);
  const closeCreateProjectModal = useCallback(() => setCreateProjectModalOpen(false), []);

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      authReady,
      isAuthenticated,
      loginRole: currentMember?.loginRole ?? 'IT',
      loginWithCredentials,
      logout,
      refreshWorkspace,
      workspaces,
      activeWorkspace,
      setActiveWorkspaceId,
      currentUserId: currentMember?.id ?? '',
      currentMember,
      hasFinanceAccess,
      activeRole: currentMember?.systemRole ?? null,
      hasPermission,
      hasRole,
      permissions,
      sidebarCollapsed,
      setSidebarCollapsed,
      toggleSidebar,
      tasks,
      projects,
      teamMembers,
      departments,
      teams,
      roles,
      permissionsCatalog,
      activities,
      auditLogs,
      notifications,
      unreadNotificationCount,
      settings,
      notes,
      createTask,
      updateTask,
      updateTaskStatus,
      deleteTask,
      addTaskComment,
      addTaskCommentReply,
      addNote,
      updateNote,
      deleteNote,
      createProject,
      updateProject,
      deleteProject,
      addProjectMember,
      removeProjectMember,
      createEmployeeAccount,
      resetEmployeePassword,
      createUser,
      updateUser,
      deleteUser,
      addTeamMember: createUser,
      updateTeamMember: updateUser,
      createRole,
      updateRole,
      deleteRole,
      updateProfile,
      markNotificationRead,
      markNotificationUnread,
      markAllNotificationsRead,
      archiveNotification,
      restoreNotification,
      archiveAllReadNotifications,
      syncNotificationUnreadCount,
      updateSettings,
      selectedTaskId,
      openTaskDrawer,
      ensureTaskDetailsLoaded,
      upsertTasksInState,
      createTaskModalOpen,
      createTaskDefaultProjectId,
      openCreateTaskModal,
      closeCreateTaskModal,
      editingTask,
      openEditTaskModal,
      createProjectModalOpen,
      openCreateProjectModal,
      closeCreateProjectModal,
      pushToast,
      dismissToast,
      getMemberById,
      getProjectById,
    }),
    [
      authReady,
      isAuthenticated,
      currentMember,
      hasFinanceAccess,
      loginWithCredentials,
      logout,
      refreshWorkspace,
      workspaces,
      activeWorkspace,
      hasPermission,
      hasRole,
      permissions,
      sidebarCollapsed,
      setSidebarCollapsed,
      toggleSidebar,
      tasks,
      projects,
      teamMembers,
      departments,
      teams,
      roles,
      permissionsCatalog,
      activities,
      auditLogs,
      notifications,
      unreadNotificationCount,
      settings,
      notes,
      createTask,
      updateTask,
      updateTaskStatus,
      deleteTask,
      addTaskComment,
      addTaskCommentReply,
      addNote,
      updateNote,
      deleteNote,
      createProject,
      updateProject,
      deleteProject,
      addProjectMember,
      removeProjectMember,
      createEmployeeAccount,
      resetEmployeePassword,
      createUser,
      updateUser,
      deleteUser,
      createRole,
      updateRole,
      deleteRole,
      updateProfile,
      markNotificationRead,
      markNotificationUnread,
      markAllNotificationsRead,
      archiveNotification,
      restoreNotification,
      archiveAllReadNotifications,
      syncNotificationUnreadCount,
      updateSettings,
      selectedTaskId,
      openTaskDrawer,
      ensureTaskDetailsLoaded,
      upsertTasksInState,
      createTaskModalOpen,
      createTaskDefaultProjectId,
      openCreateTaskModal,
      closeCreateTaskModal,
      editingTask,
      openEditTaskModal,
      createProjectModalOpen,
      openCreateProjectModal,
      closeCreateProjectModal,
      pushToast,
      dismissToast,
      getMemberById,
      getProjectById,
    ]
  );

  return (
    <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used inside WorkspaceProvider');
  }
  return ctx;
}

export function useWorkspaceToasts() {
  return useGlobalToasts();
}
