import type { PermissionKey, TeamMember, WorkspaceSettings } from '@/types';
import type { DerivedPermissions } from '../types/workspace-context.types';

export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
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

export function deriveWorkspacePermissions(
  currentMember: TeamMember | null,
  hasPermission: (permission: PermissionKey) => boolean
): DerivedPermissions {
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
}
