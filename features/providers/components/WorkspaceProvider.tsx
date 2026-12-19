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
import { hasClientPermission, hasClientRole } from '@/lib/auth-client';
import { useGlobalToasts } from '@/components/providers/ToastProvider';
import type {
  ActivityLogItem,
  AuditLogEntry,
  DepartmentItem,
  PermissionDefinition,
  PermissionKey,
  Project,
  RoleDefinition,
  Task,
  TeamItem,
  TeamMember,
  UserRole,
  WorkspaceBundle,
  WorkspaceOption,
  WorkspaceSettings,
} from '@/types';
import { useSyncedRef } from '../hooks/useSyncedRef';
import { useWorkspaceAuth } from '../hooks/useWorkspaceAuth';
import { useWorkspaceDirectoryActions } from '../hooks/useWorkspaceDirectoryActions';
import { useWorkspaceModals } from '../hooks/useWorkspaceModals';
import { useWorkspaceNotes } from '../hooks/useWorkspaceNotes';
import { useWorkspaceNotifications } from '../hooks/useWorkspaceNotifications';
import { useWorkspaceProjects } from '../hooks/useWorkspaceProjects';
import { useWorkspaceSidebar } from '../hooks/useWorkspaceSidebar';
import { useWorkspaceTasks } from '../hooks/useWorkspaceTasks';
import type {
  CreateProjectInput,
  CreateTaskInput,
  CreateUserInput,
  DerivedPermissions,
  ToastMessage,
  UpdateUserInput,
  WorkspaceContextValue,
  WorkspaceProviderProps,
} from '../types/workspace-context.types';
import {
  DEFAULT_WORKSPACE_SETTINGS,
  deriveWorkspacePermissions,
} from '../utils/workspace-permissions';
import {
  WorkspaceSliceProviders,
  useWorkspaceNotificationsContext,
  useWorkspaceSidebarContext,
  useWorkspaceTaskModalsContext,
} from './WorkspaceSlices';

export type {
  CreateProjectInput,
  CreateTaskInput,
  CreateUserInput,
  DerivedPermissions,
  ToastMessage,
  UpdateUserInput,
};

export {
  useWorkspaceNotificationsContext,
  useWorkspaceSidebarContext,
  useWorkspaceTaskModalsContext,
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({
  children,
  initialBundle = null,
  skipAutoFetch = false,
}: WorkspaceProviderProps) {
  const { pushToast, dismissToast } = useGlobalToasts();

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
  const [settings, setSettings] = useState<WorkspaceSettings>(
    () => initialBundle?.settings ?? DEFAULT_WORKSPACE_SETTINGS
  );

  const teamMembersRef = useSyncedRef(teamMembers);
  const departmentsRef = useSyncedRef(departments);
  const bundleCallbacksRef = useRef<{
    apply: (bundle: WorkspaceBundle) => void;
    clear: () => void;
  }>({
    apply: () => {},
    clear: () => {},
  });

  const handleApplyBundle = useCallback((bundle: WorkspaceBundle) => {
    bundleCallbacksRef.current.apply(bundle);
  }, []);
  const handleClearState = useCallback(() => {
    bundleCallbacksRef.current.clear();
  }, []);

  const auth = useWorkspaceAuth({
    initialBundle,
    skipAutoFetch,
    onApplyBundle: handleApplyBundle,
    onClearState: handleClearState,
    pushToast,
  });

  const currentMemberRef = useSyncedRef(auth.currentMember);
  const sidebar = useWorkspaceSidebar();
  const notifState = useWorkspaceNotifications({
    initialBundle,
    isAuthenticated: auth.isAuthenticated,
    activeWorkspaceId: auth.activeWorkspaceId,
    currentUserId: auth.currentMember?.id ?? '',
    pushToast,
  });
  const notesState = useWorkspaceNotes(initialBundle?.notes ?? [], pushToast);

  const modalCallbacksRef = useRef<{
    onTaskIdReplaced: (tempId: string, nextId: string) => void;
    onTaskDeleted: (taskId: string) => void;
    onTaskHydrated: (task: Task) => void;
    onTasksUpserted: (byId: Map<string, Task>) => void;
  }>({
    onTaskIdReplaced: () => {},
    onTaskDeleted: () => {},
    onTaskHydrated: () => {},
    onTasksUpserted: () => {},
  });

  const setProjectsTargetRef = useRef<
    React.Dispatch<React.SetStateAction<Project[]>>
  >(() => {});
  const setProjectsProxy: React.Dispatch<React.SetStateAction<Project[]>> =
    useCallback((updater) => {
      setProjectsTargetRef.current(updater);
    }, []);
  const projectsRefForTasks = useRef<Project[]>(initialBundle?.projects ?? []);

  const taskState = useWorkspaceTasks({
    initialTasks: initialBundle?.tasks ?? [],
    projectsRef: projectsRefForTasks,
    currentMemberRef,
    setProjects: setProjectsProxy,
    onTaskIdReplaced: useCallback(
      (t: string, n: string) => modalCallbacksRef.current.onTaskIdReplaced(t, n),
      []
    ),
    onTaskDeleted: useCallback(
      (id: string) => modalCallbacksRef.current.onTaskDeleted(id),
      []
    ),
    onTaskHydrated: useCallback(
      (t: Task) => modalCallbacksRef.current.onTaskHydrated(t),
      []
    ),
    onTasksUpserted: useCallback(
      (m: Map<string, Task>) => modalCallbacksRef.current.onTasksUpserted(m),
      []
    ),
    refreshWorkspace: auth.refreshWorkspace,
    pushToast,
  });

  const projectState = useWorkspaceProjects({
    initialProjects: initialBundle?.projects ?? [],
    departmentsRef,
    teamMembersRef,
    currentMemberRef,
    tasksRef: taskState.tasksRef,
    setTasks: taskState.setTasks,
    pushToast,
  });

  const modals = useWorkspaceModals(taskState.ensureTaskDetailsLoaded);
  const { resetModals, replaceSelectedTaskId } = modals;

  const directoryActions = useWorkspaceDirectoryActions({
    currentMemberRef,
    setCurrentMember: auth.setCurrentMember,
    setTeamMembers,
    setRoles,
    setSettings,
    refreshWorkspace: auth.refreshWorkspace,
    pushToast,
  });

  useEffect(() => {
    projectsRefForTasks.current = projectState.projects;
  }, [projectState.projects]);

  useEffect(() => {
    setProjectsTargetRef.current = projectState.setProjects;
  }, [projectState.setProjects]);

  useEffect(() => {
    modalCallbacksRef.current = {
      onTaskIdReplaced: replaceSelectedTaskId,
      onTaskDeleted: (taskId) => {
        if (modals.selectedTaskId === taskId) modals.openTaskDrawer(null);
      },
      onTaskHydrated: (task) => {
        if (modals.editingTask?.id === task.id) modals.openEditTaskModal(task);
      },
      onTasksUpserted: (byId) => {
        if (modals.editingTask) {
          const next = byId.get(modals.editingTask.id);
          if (next) modals.openEditTaskModal(next);
        }
      },
    };
  }, [modals, replaceSelectedTaskId]);

  useEffect(() => {
    bundleCallbacksRef.current = {
      apply: (bundle) => {
        projectState.setProjects(bundle.projects);
        taskState.setTasks(bundle.tasks);
        setTeamMembers(bundle.teamMembers);
        setDepartments(bundle.departments);
        setTeams(bundle.teams);
        setRoles(bundle.roles);
        setPermissionsCatalog(bundle.permissionsCatalog);
        notifState.setNotifications(bundle.notifications);
        notifState.setUnreadNotificationCount(
          bundle.notificationUnreadCount ??
            bundle.notifications.filter((n) => !n.read).length
        );
        notesState.setNotes(bundle.notes);
        setSettings(bundle.settings);
        setActivities(bundle.activities);
        setAuditLogs(bundle.auditLogs);
      },
      clear: () => {
        taskState.setTasks([]);
        projectState.setProjects([]);
        setTeamMembers([]);
        setDepartments([]);
        setTeams([]);
        setRoles([]);
        setPermissionsCatalog([]);
        setActivities([]);
        setAuditLogs([]);
        notifState.setNotifications([]);
        notifState.setUnreadNotificationCount(0);
        notesState.setNotes([]);
        resetModals();
      },
    };
  }, [projectState, taskState, notifState, notesState, resetModals]);

  const hasPermission = useCallback(
    (permission: PermissionKey) =>
      hasClientPermission(auth.currentMember, permission),
    [auth.currentMember]
  );

  const hasRole = useCallback(
    (role: UserRole | UserRole[]) => hasClientRole(auth.currentMember, role),
    [auth.currentMember]
  );

  const permissions = useMemo<DerivedPermissions>(
    () => deriveWorkspacePermissions(auth.currentMember, hasPermission),
    [auth.currentMember, hasPermission]
  );

  const memberMap = useMemo(
    () => new Map(teamMembers.map((m) => [m.id, m])),
    [teamMembers]
  );
  const projectMap = useMemo(
    () => new Map(projectState.projects.map((p) => [p.id, p])),
    [projectState.projects]
  );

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
      id: auth.activeWorkspaceId || settings.workspaceSlug,
      name: settings.workspaceName || auth.workspaceMeta.name,
      plan: settings.workspacePlan || auth.workspaceMeta.plan,
      memberCount: teamMembers.length || auth.workspaceMeta.memberCount,
    }),
    [
      auth.activeWorkspaceId,
      settings.workspaceName,
      settings.workspacePlan,
      settings.workspaceSlug,
      teamMembers.length,
      auth.workspaceMeta,
    ]
  );

  const workspaces = useMemo<WorkspaceOption[]>(
    () => [activeWorkspace],
    [activeWorkspace]
  );

  const sidebarSlice = useMemo(
    () => ({
      sidebarCollapsed: sidebar.sidebarCollapsed,
      setSidebarCollapsed: sidebar.setSidebarCollapsed,
      toggleSidebar: sidebar.toggleSidebar,
    }),
    [sidebar.sidebarCollapsed, sidebar.setSidebarCollapsed, sidebar.toggleSidebar]
  );

  const notificationSlice = useMemo(
    () => ({
      notifications: notifState.notifications,
      unreadNotificationCount: notifState.unreadNotificationCount,
      markNotificationRead: notifState.markNotificationRead,
      markNotificationUnread: notifState.markNotificationUnread,
      markAllNotificationsRead: notifState.markAllNotificationsRead,
      archiveNotification: notifState.archiveNotification,
      restoreNotification: notifState.restoreNotification,
      archiveAllReadNotifications: notifState.archiveAllReadNotifications,
      deleteNotification: notifState.deleteNotification,
      deleteReadNotifications: notifState.deleteReadNotifications,
      syncNotificationUnreadCount: notifState.syncNotificationUnreadCount,
    }),
    [
      notifState.notifications,
      notifState.unreadNotificationCount,
      notifState.markNotificationRead,
      notifState.markNotificationUnread,
      notifState.markAllNotificationsRead,
      notifState.archiveNotification,
      notifState.restoreNotification,
      notifState.archiveAllReadNotifications,
      notifState.deleteNotification,
      notifState.deleteReadNotifications,
      notifState.syncNotificationUnreadCount,
    ]
  );

  const modalSlice = useMemo(
    () => ({
      selectedTaskId: modals.selectedTaskId,
      openTaskDrawer: modals.openTaskDrawer,
      createTaskModalOpen: modals.createTaskModalOpen,
      createTaskDefaultProjectId: modals.createTaskDefaultProjectId,
      openCreateTaskModal: modals.openCreateTaskModal,
      closeCreateTaskModal: modals.closeCreateTaskModal,
      editingTask: modals.editingTask,
      openEditTaskModal: modals.openEditTaskModal,
      createProjectModalOpen: modals.createProjectModalOpen,
      openCreateProjectModal: modals.openCreateProjectModal,
      closeCreateProjectModal: modals.closeCreateProjectModal,
    }),
    [
      modals.selectedTaskId,
      modals.openTaskDrawer,
      modals.createTaskModalOpen,
      modals.createTaskDefaultProjectId,
      modals.openCreateTaskModal,
      modals.closeCreateTaskModal,
      modals.editingTask,
      modals.openEditTaskModal,
      modals.createProjectModalOpen,
      modals.openCreateProjectModal,
      modals.closeCreateProjectModal,
    ]
  );

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      authReady: auth.authReady,
      isAuthenticated: auth.isAuthenticated,
      loginRole: auth.currentMember?.loginRole ?? 'IT',
      loginWithCredentials: auth.loginWithCredentials,
      logout: auth.logout,
      refreshWorkspace: auth.refreshWorkspace,
      workspaces,
      activeWorkspace,
      setActiveWorkspaceId: auth.setActiveWorkspaceId,
      currentUserId: auth.currentMember?.id ?? '',
      currentMember: auth.currentMember,
      hasFinanceAccess: auth.hasFinanceAccess,
      activeRole: auth.currentMember?.systemRole ?? null,
      hasPermission,
      hasRole,
      permissions,
      ...sidebarSlice,
      tasks: taskState.tasks,
      projects: projectState.projects,
      teamMembers,
      departments,
      teams,
      roles,
      permissionsCatalog,
      activities,
      auditLogs,
      ...notificationSlice,
      settings,
      notes: notesState.notes,
      createTask: taskState.createTask,
      updateTask: taskState.updateTask,
      updateTaskStatus: taskState.updateTaskStatus,
      deleteTask: taskState.deleteTask,
      addTaskComment: taskState.addTaskComment,
      addTaskCommentReply: taskState.addTaskCommentReply,
      addNote: notesState.addNote,
      updateNote: notesState.updateNote,
      deleteNote: notesState.deleteNote,
      createProject: projectState.createProject,
      updateProject: projectState.updateProject,
      deleteProject: projectState.deleteProject,
      addProjectMember: projectState.addProjectMember,
      removeProjectMember: projectState.removeProjectMember,
      ...directoryActions,
      addTeamMember: directoryActions.createUser,
      updateTeamMember: directoryActions.updateUser,
      ...modalSlice,
      ensureTaskDetailsLoaded: taskState.ensureTaskDetailsLoaded,
      upsertTasksInState: taskState.upsertTasksInState,
      pushToast,
      dismissToast,
      getMemberById,
      getProjectById,
    }),
    [
      auth.authReady,
      auth.isAuthenticated,
      auth.currentMember,
      auth.hasFinanceAccess,
      auth.loginWithCredentials,
      auth.logout,
      auth.refreshWorkspace,
      auth.setActiveWorkspaceId,
      workspaces,
      activeWorkspace,
      hasPermission,
      hasRole,
      permissions,
      sidebarSlice,
      taskState.tasks,
      taskState.createTask,
      taskState.updateTask,
      taskState.updateTaskStatus,
      taskState.deleteTask,
      taskState.addTaskComment,
      taskState.addTaskCommentReply,
      taskState.ensureTaskDetailsLoaded,
      taskState.upsertTasksInState,
      projectState.projects,
      projectState.createProject,
      projectState.updateProject,
      projectState.deleteProject,
      projectState.addProjectMember,
      projectState.removeProjectMember,
      teamMembers,
      departments,
      teams,
      roles,
      permissionsCatalog,
      activities,
      auditLogs,
      notificationSlice,
      settings,
      notesState.notes,
      notesState.addNote,
      notesState.updateNote,
      notesState.deleteNote,
      directoryActions,
      modalSlice,
      pushToast,
      dismissToast,
      getMemberById,
      getProjectById,
    ]
  );

  return (
    <WorkspaceSliceProviders
      sidebar={sidebarSlice}
      notifications={notificationSlice}
      taskModals={modalSlice}
    >
      <WorkspaceContext.Provider value={value}>
        {children}
      </WorkspaceContext.Provider>
    </WorkspaceSliceProviders>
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
