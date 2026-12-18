import { cache } from 'react';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/rbac';
import type { DbProjectWithMembers, DbSlimTaskRow, DbUserWithRelations } from '@/lib/serializers';
import { hydrateCatalogAndMeta, hydrateRawTasks, hydrateRawUsers } from './hydrators';
import { buildEntitiesSelectSql, buildUsersSelectSql } from './sql-entities';
import { buildFeedsSelectSql } from './sql-feeds';
import { buildMetaSelectSql } from './sql-meta';
import type {
  ConsolidatedFullWorkspaceRow,
  ConsolidatedUserFeedsRow,
  ConsolidatedWorkspaceMetaRow,
  RawWorkspaceUserRow,
} from './types';

export const loadWorkspaceCatalogAndMeta = cache(
  async (workspaceId: string, userId: string, isAdmin: boolean) => {
    const [row] = await prisma.$queryRaw<ConsolidatedWorkspaceMetaRow[]>`
      SELECT ${buildMetaSelectSql(workspaceId, userId, isAdmin)}
    `;
    return hydrateCatalogAndMeta(row);
  }
);

export const loadWorkspaceUserFeeds = cache(
  async (
    workspaceId: string,
    userId: string,
    isAdmin: boolean
  ): Promise<ConsolidatedUserFeedsRow> => {
    const [row] = await prisma.$queryRaw<ConsolidatedUserFeedsRow[]>`
      SELECT ${buildFeedsSelectSql(workspaceId, userId, isAdmin)}
    `;
    return {
      notifications: row?.notifications ?? [],
      notificationUnreadCount: Number(row?.notificationUnreadCount ?? 0),
      notes: row?.notes ?? [],
      recentActivityLogs: row?.recentActivityLogs ?? [],
    };
  }
);

export async function loadWorkspaceUsersSingleQuery(
  workspaceId: string
): Promise<DbUserWithRelations[]> {
  const [row] = await prisma.$queryRaw<Array<{ users: RawWorkspaceUserRow[] }>>`
    SELECT ${buildUsersSelectSql(workspaceId, true)}
  `;
  return hydrateRawUsers(row?.users ?? []);
}

export async function loadWorkspaceBundleSingleQuery(user: AuthUser): Promise<{
  meta: ReturnType<typeof hydrateCatalogAndMeta>;
  entities: {
    projects: DbProjectWithMembers[];
    tasks: DbSlimTaskRow[];
    users: DbUserWithRelations[];
  };
  feeds: ConsolidatedUserFeedsRow;
}> {
  const isAdmin = user.isAdmin || user.roleName === 'ADMIN';
  const [row] = await prisma.$queryRaw<ConsolidatedFullWorkspaceRow[]>`
    SELECT
      ${buildMetaSelectSql(user.workspaceId, user.id, isAdmin)},
      ${buildEntitiesSelectSql(user)},
      ${buildFeedsSelectSql(user.workspaceId, user.id, isAdmin)}
  `;

  return {
    meta: hydrateCatalogAndMeta(row),
    entities: {
      projects: row?.projects ?? [],
      tasks: hydrateRawTasks(row?.tasks ?? []),
      users: hydrateRawUsers(row?.users ?? []),
    },
    feeds: {
      notifications: row?.notifications ?? [],
      notificationUnreadCount: Number(row?.notificationUnreadCount ?? 0),
      notes: row?.notes ?? [],
      recentActivityLogs: row?.recentActivityLogs ?? [],
    },
  };
}
