import { PermissionKey, TeamMember, UserRole } from '@/types';

export function isAdminMember(
  user: Pick<TeamMember, 'systemRole' | 'isAdminRole'> | null | undefined
): boolean {
  return Boolean(user?.isAdminRole || user?.systemRole === 'ADMIN');
}

export function hasClientPermission(
  user: Pick<TeamMember, 'systemRole' | 'isAdminRole' | 'permissions'> | null | undefined,
  permission: PermissionKey
): boolean {
  if (!user) return false;
  if (user.isAdminRole || user.systemRole === 'ADMIN') return true;
  if (permission.startsWith('hr.')) {
    return Boolean(user.permissions?.includes(permission));
  }
  return Boolean(user.permissions?.includes(permission));
}

export function hasAnyClientPermission(
  user: Pick<TeamMember, 'systemRole' | 'isAdminRole' | 'permissions'> | null | undefined,
  permissions: PermissionKey[]
): boolean {
  return permissions.some((p) => hasClientPermission(user, p));
}

export function hasClientRole(
  user: Pick<TeamMember, 'systemRole'> | null | undefined,
  roleOrRoles: UserRole | UserRole[]
): boolean {
  if (!user) return false;
  if (Array.isArray(roleOrRoles)) {
    return roleOrRoles.includes(user.systemRole);
  }
  return user.systemRole === roleOrRoles;
}

export function formatRoleLabel(role: string): string {
  switch (role) {
    case 'ADMIN':
      return 'Admin';
    case 'MANAGER':
      return 'Manager';
    case 'TEAM_LEAD':
      return 'Team Lead';
    case 'EMPLOYEE':
      return 'Employee';
    case 'VIEWER':
      return 'Viewer';
    default:
      return role;
  }
}

export function isRouteAllowedForUser(
  pathname: string,
  user: Pick<TeamMember, 'systemRole' | 'isAdminRole' | 'permissions'> | null | undefined
): boolean {
  if (!user) return false;
  if (user.isAdminRole || user.systemRole === 'ADMIN') return true;

  if (pathname === '/dashboard' || pathname === '/dashboard/help') return true;
  if (
    pathname.startsWith('/dashboard/notifications') ||
    pathname.startsWith('/dashboard/settings/notifications') ||
    pathname.startsWith('/dashboard/profile') ||
    pathname.startsWith('/dashboard/passwords') ||
    pathname.startsWith('/dashboard/my-drive') ||
    pathname.startsWith('/dashboard/my-documents') ||
    pathname.startsWith('/dashboard/my-onboarding') ||
    pathname.startsWith('/dashboard/my-training')
  ) {
    return true;
  }
  if (pathname.startsWith('/dashboard/users')) {
    return false; // ADMIN only
  }
  if (pathname.startsWith('/dashboard/roles')) {
    return false; // ADMIN only
  }
  if (pathname.startsWith('/dashboard/audit-logs')) {
    return false; // ADMIN only
  }
  if (pathname.startsWith('/hr/documents')) {
    return (
      hasClientPermission(user, 'hr.view') &&
      hasAnyClientPermission(user, [
        'hr.documents.view',
        'hr.documents.upload',
        'hr.documents.verify',
        'hr.documents.archive',
        'hr.documents.manage',
      ])
    );
  }
  if (pathname.startsWith('/hr/offboarding')) {
    return (
      hasClientPermission(user, 'hr.view') &&
      hasAnyClientPermission(user, [
        'hr.offboarding.view',
        'hr.offboarding.create',
        'hr.offboarding.manage',
        'hr.offboarding.approve',
        'hr.offboarding.complete',
      ])
    );
  }
  if (pathname.startsWith('/hr/onboarding')) {
    return (
      hasClientPermission(user, 'hr.view') &&
      hasAnyClientPermission(user, [
        'hr.onboarding.view',
        'hr.onboarding.manage',
        'hr.onboarding.assign',
        'hr.onboarding.complete',
      ])
    );
  }
  if (pathname.startsWith('/hr/training')) {
    return (
      hasClientPermission(user, 'hr.view') &&
      hasAnyClientPermission(user, [
        'hr.training.view',
        'hr.training.manage',
        'hr.training.assign',
        'hr.training.complete',
      ])
    );
  }
  if (pathname.startsWith('/hr')) {
    return hasClientPermission(user, 'hr.view');
  }
  if (
    pathname.startsWith('/admin/drive-management/clients') ||
    pathname.startsWith('/admin/drive-management/folders')
  ) {
    return (
      hasClientPermission(user, 'drive.portal.view') &&
      hasClientPermission(user, 'drive.clients.manage')
    );
  }
  if (
    pathname.startsWith('/admin/drive-management/access') ||
    pathname.startsWith('/admin/drive-management/permissions') ||
    pathname.startsWith('/admin/drive-management/team')
  ) {
    return (
      hasClientPermission(user, 'drive.portal.view') &&
      hasClientPermission(user, 'drive.access.manage')
    );
  }
  if (pathname.startsWith('/admin/drive-management/requests')) {
    return (
      hasClientPermission(user, 'drive.portal.view') &&
      hasClientPermission(user, 'drive.requests.review')
    );
  }
  if (pathname.startsWith('/admin/drive-management/shared-drives')) {
    return (
      hasClientPermission(user, 'drive.portal.view') &&
      hasClientPermission(user, 'drive.shared_drives.manage')
    );
  }
  if (
    pathname.startsWith('/admin/drive-management/activity') ||
    pathname.startsWith('/admin/drive-management/security')
  ) {
    return (
      hasClientPermission(user, 'drive.portal.view') &&
      hasClientPermission(user, 'drive.security.view')
    );
  }
  if (pathname.startsWith('/admin/drive-management')) {
    return hasClientPermission(user, 'drive.portal.view');
  }
  if (pathname.startsWith('/admin')) {
    return false; // Other /admin/* routes require ADMIN authority by default
  }
  if (pathname.startsWith('/finance')) {
    return false; // Finance routes enforce dedicated FinanceModuleAccess authorization
  }
  if (pathname.startsWith('/dashboard/settings')) {
    return hasClientPermission(user, 'settings.view') || hasClientPermission(user, 'settings.manage');
  }
  if (pathname.startsWith('/dashboard/analytics')) {
    return hasAnyClientPermission(user, ['analytics.view', 'analytics.team_view']);
  }
  if (pathname.startsWith('/dashboard/reports')) {
    return hasAnyClientPermission(user, ['analytics.view', 'analytics.team_view']);
  }
  if (pathname.startsWith('/analytics/revenue')) {
    return (
      hasClientPermission(user, 'analytics.portal.view') &&
      hasClientPermission(user, 'analytics.revenue.view')
    );
  }
  if (pathname.startsWith('/analytics/sales')) {
    return (
      hasClientPermission(user, 'analytics.portal.view') &&
      hasClientPermission(user, 'analytics.sales.view')
    );
  }
  if (pathname.startsWith('/analytics/marketing')) {
    return (
      hasClientPermission(user, 'analytics.portal.view') &&
      hasClientPermission(user, 'analytics.marketing.view')
    );
  }
  if (pathname.startsWith('/analytics/employees')) {
    return (
      hasClientPermission(user, 'analytics.portal.view') &&
      hasClientPermission(user, 'analytics.employee.view')
    );
  }
  if (pathname.startsWith('/analytics/services')) {
    return (
      hasClientPermission(user, 'analytics.portal.view') &&
      hasClientPermission(user, 'analytics.service.view')
    );
  }
  if (pathname.startsWith('/analytics/collections')) {
    return (
      hasClientPermission(user, 'analytics.portal.view') &&
      hasClientPermission(user, 'analytics.collections.view')
    );
  }
  if (pathname.startsWith('/analytics/operations')) {
    return (
      hasClientPermission(user, 'analytics.portal.view') &&
      hasClientPermission(user, 'analytics.operations.view')
    );
  }
  if (pathname.startsWith('/analytics/partners')) {
    return (
      hasClientPermission(user, 'analytics.portal.view') &&
      hasClientPermission(user, 'analytics.partner.view')
    );
  }
  if (pathname.startsWith('/analytics/reports')) {
    return (
      hasClientPermission(user, 'analytics.portal.view') &&
      hasClientPermission(user, 'analytics.reports.view')
    );
  }
  if (pathname.startsWith('/analytics/custom-reports')) {
    return (
      hasClientPermission(user, 'analytics.portal.view') &&
      hasClientPermission(user, 'analytics.reports.manage')
    );
  }
  if (pathname.startsWith('/analytics/scheduled-reports')) {
    return (
      hasClientPermission(user, 'analytics.portal.view') &&
      hasClientPermission(user, 'analytics.schedules.view')
    );
  }
  if (pathname.startsWith('/analytics/goals')) {
    return (
      hasClientPermission(user, 'analytics.portal.view') &&
      hasClientPermission(user, 'analytics.goals.manage')
    );
  }
  if (pathname.startsWith('/analytics/settings')) {
    return (
      hasClientPermission(user, 'analytics.portal.view') &&
      hasClientPermission(user, 'analytics.settings.manage')
    );
  }
  if (pathname.startsWith('/analytics')) {
    return hasClientPermission(user, 'analytics.portal.view');
  }
  if (pathname.startsWith('/dashboard/team')) {
    return hasClientPermission(user, 'users.view');
  }
  if (pathname.startsWith('/dashboard/projects')) {
    return hasClientPermission(user, 'projects.view');
  }
  if (
    pathname.startsWith('/dashboard/my-tasks') ||
    pathname.startsWith('/dashboard/my-day')
  ) {
    return hasClientPermission(user, 'tasks.view') && user.systemRole !== 'VIEWER';
  }
  if (pathname.startsWith('/dashboard/tasks')) {
    return hasClientPermission(user, 'tasks.view');
  }
  if (pathname.startsWith('/dashboard/calendar')) {
    return hasAnyClientPermission(user, ['tasks.view', 'projects.view']);
  }

  return true;
}

export function isSelfAssignedTask(
  task: { assignedById: string; assigneeId: string; taskSource?: string | null },
  userId: string
): boolean {
  if (task.taskSource === 'ADMIN_ASSIGNED') return false;
  return task.assignedById === userId && task.assigneeId === userId;
}

export function canEditTaskItem(
  user:
    | Pick<TeamMember, 'id' | 'systemRole' | 'isAdminRole' | 'permissions'>
    | null
    | undefined,
  task: { assignedById: string; assigneeId: string; taskSource?: string | null }
): boolean {
  if (!user || user.systemRole === 'VIEWER') return false;
  if (isAdminMember(user)) return true;
  if (user.systemRole === 'EMPLOYEE') {
    return isSelfAssignedTask(task, user.id);
  }
  return hasClientPermission(user, 'tasks.edit') || isSelfAssignedTask(task, user.id);
}

export function canDeleteTaskItem(
  user:
    | Pick<TeamMember, 'id' | 'systemRole' | 'isAdminRole' | 'permissions'>
    | null
    | undefined,
  task: { assignedById: string; assigneeId: string; taskSource?: string | null }
): boolean {
  if (!user || user.systemRole === 'VIEWER') return false;
  if (isAdminMember(user)) return true;
  if (user.systemRole === 'EMPLOYEE') {
    return isSelfAssignedTask(task, user.id);
  }
  return hasClientPermission(user, 'tasks.delete') || isSelfAssignedTask(task, user.id);
}

