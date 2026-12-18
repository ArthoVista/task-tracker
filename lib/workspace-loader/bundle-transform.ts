import {
  canAccessProject,
  canAccessTask,
  hasPermission,
  type AuthUser,
} from '@/lib/rbac';
import {
  serializeAuthUser,
  serializeProject,
  serializeSlimTask,
  serializeUser,
  type DbProjectWithMembers,
  type DbSlimTaskRow,
  type DbUserWithRelations,
} from '@/lib/serializers';
import type { PermissionKey, WorkspaceBundle } from '@/types';
import {
  hydrateCatalogAndMeta,
  mapAuditLogActivities,
  mapNotificationRows,
} from './hydrators';
import type { ConsolidatedUserFeedsRow, WorkspaceNoteRow } from './types';

export function filterVisibleNotes(
  notes: WorkspaceNoteRow[],
  user: Pick<AuthUser, 'id' | 'workspaceId' | 'isAdmin'>,
  visibleTaskIds: Set<string>
): WorkspaceNoteRow[] {
  return notes.filter((n) => {
    if (n.authorWorkspaceId && n.authorWorkspaceId !== user.workspaceId) {
      return false;
    }
    if (user.isAdmin) return true;
    if (n.authorId === user.id || n.mentionedUserId === user.id) return true;
    if (n.taskId && visibleTaskIds.has(n.taskId)) return true;
    return false;
  });
}

export function assembleWorkspaceBundle(params: {
  user: AuthUser;
  meta: ReturnType<typeof hydrateCatalogAndMeta>;
  entities: {
    projects: DbProjectWithMembers[];
    tasks: DbSlimTaskRow[];
    users: DbUserWithRelations[];
  };
  feeds: ConsolidatedUserFeedsRow;
}): WorkspaceBundle {
  const { user, meta, entities, feeds } = params;
  const serializedAllProjects = entities.projects.map(serializeProject);
  const projectMap = new Map(serializedAllProjects.map((p) => [p.id, p]));

  const visibleProjects = serializedAllProjects.filter((p) =>
    canAccessProject(user, {
      id: p.id,
      ownerId: p.ownerId,
      departmentId: p.departmentId,
      memberIds: p.memberIds,
    })
  );

  const visibleTasks = entities.tasks
    .filter((t) => {
      const proj = projectMap.get(t.projectId);
      return canAccessTask(
        user,
        {
          id: t.id,
          projectId: t.projectId,
          assigneeId: t.assigneeId,
          assignedById: t.assignedById,
        },
        proj
          ? {
              id: proj.id,
              ownerId: proj.ownerId,
              departmentId: proj.departmentId,
              memberIds: proj.memberIds,
            }
          : undefined
      );
    })
    .map(serializeSlimTask);

  const visibleTaskIds = new Set(visibleTasks.map((t) => t.id));
  const visibleNotes = filterVisibleNotes(feeds.notes, user, visibleTaskIds);

  const referencedUserIds = new Set<string>();
  for (const p of visibleProjects) {
    referencedUserIds.add(p.ownerId);
    for (const mId of p.memberIds) referencedUserIds.add(mId);
  }
  for (const t of visibleTasks) {
    referencedUserIds.add(t.assigneeId);
    referencedUserIds.add(t.assignedById);
  }
  for (const n of visibleNotes) {
    referencedUserIds.add(n.authorId);
    if (n.mentionedUserId) referencedUserIds.add(n.mentionedUserId);
  }

  const canViewAllUsers =
    user.isAdmin ||
    hasPermission(user, 'users.view') ||
    hasPermission(user, 'analytics.team_view');

  const rolePermsByRoleId = new Map<string, PermissionKey[]>(
    meta.roles.map((r) => [r.id, r.permissions])
  );
  const activeDirectoryUsers = entities.users.filter(
    (u) => u.deletedAt === null || referencedUserIds.has(u.id)
  );
  const visibleUsers = (canViewAllUsers
    ? activeDirectoryUsers
    : activeDirectoryUsers.filter(
        (u) =>
          u.id === user.id ||
          u.departmentId === user.departmentId ||
          referencedUserIds.has(u.id)
      )
  ).map((u) => {
    const serialized = serializeUser(u);
    serialized.permissions = rolePermsByRoleId.get(u.roleId) ?? [];
    return serialized;
  });

  return {
    currentUser: serializeAuthUser(user),
    hasFinanceAccess: meta.hasFinanceAccess,
    workspace: {
      id: meta.settings.workspaceSlug,
      name: meta.settings.workspaceName,
      plan: meta.settings.workspacePlan,
      memberCount: entities.users.filter((u) => u.deletedAt === null).length,
    },
    settings: meta.settings,
    projects: visibleProjects,
    tasks: visibleTasks,
    teamMembers: visibleUsers,
    departments: meta.departments,
    teams: meta.teams,
    roles: meta.roles,
    permissionsCatalog: meta.permissionsCatalog,
    notes: visibleNotes.map((n) => ({
      id: n.id,
      title: n.title,
      content: n.content,
      projectId: n.projectId ?? undefined,
      taskId: n.taskId ?? undefined,
      mentionedUserId: n.mentionedUserId ?? undefined,
      authorId: n.authorId,
      authorRole: n.authorLoginRole,
      pinned: n.pinned,
      updatedAt: n.updatedAt,
    })),
    notifications: mapNotificationRows(feeds.notifications),
    notificationUnreadCount: feeds.notificationUnreadCount,
    activities: mapAuditLogActivities(feeds.recentActivityLogs, user.id),
    auditLogs: [],
  };
}

export function assembleHrReferenceBundle(params: {
  user: AuthUser;
  allUsers: DbUserWithRelations[];
  meta: ReturnType<typeof hydrateCatalogAndMeta>;
  feeds: ConsolidatedUserFeedsRow;
}): WorkspaceBundle {
  const { user, allUsers, meta, feeds } = params;
  const rolePermsByRoleId = new Map<string, PermissionKey[]>(
    meta.roles.map((r) => [r.id, r.permissions])
  );
  const visibleUsers = allUsers.map((u) => {
    const serialized = serializeUser(u);
    serialized.permissions = rolePermsByRoleId.get(u.roleId) ?? [];
    return serialized;
  });

  return {
    currentUser: serializeAuthUser(user),
    hasFinanceAccess: meta.hasFinanceAccess,
    workspace: {
      id: meta.settings.workspaceSlug,
      name: meta.settings.workspaceName,
      plan: meta.settings.workspacePlan,
      memberCount: allUsers.length,
    },
    settings: meta.settings,
    projects: [],
    tasks: [],
    teamMembers: visibleUsers,
    departments: meta.departments,
    teams: meta.teams,
    roles: meta.roles,
    permissionsCatalog: meta.permissionsCatalog,
    notes: [],
    notifications: mapNotificationRows(feeds.notifications),
    notificationUnreadCount: feeds.notificationUnreadCount,
    activities: [],
    auditLogs: [],
  };
}
