import { Prisma } from '@prisma/client';

export function buildFeedsSelectSql(
  workspaceId: string,
  userId: string,
  isAdmin: boolean
): Prisma.Sql {
  const isDefaultWs = workspaceId === 'default';
  const activityLimit = isAdmin ? 25 : 15;

  return Prisma.sql`
    COALESCE((
      SELECT json_agg(row_to_json(n_row))
      FROM (
        SELECT
          n."id",
          n."workspaceId",
          n."userId",
          n."actorId",
          n."category",
          n."eventType",
          n."severity",
          n."title",
          n."message",
          n."timestamp",
          n."read",
          n."readAt",
          n."archivedAt",
          n."link",
          n."targetId",
          n."targetType",
          to_char(n."createdAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
        FROM "Notification" n
        WHERE n."userId" = ${userId}
          AND n."workspaceId" = ${workspaceId}
          AND n."archivedAt" IS NULL
        ORDER BY n."createdAt" DESC, n."id" DESC
        LIMIT 40
      ) n_row
    ), '[]'::json) AS "notifications",
    COALESCE((
      SELECT COUNT(*)::int
      FROM "Notification" nu
      WHERE nu."userId" = ${userId}
        AND nu."workspaceId" = ${workspaceId}
        AND nu."read" = false
        AND nu."archivedAt" IS NULL
    ), 0) AS "notificationUnreadCount",
    COALESCE((
      SELECT json_agg(row_to_json(wn_row))
      FROM (
        SELECT
          wn."id",
          wn."title",
          wn."content",
          wn."projectId",
          wn."taskId",
          wn."mentionedUserId",
          wn."authorId",
          u."loginRole" AS "authorLoginRole",
          u."workspaceId" AS "authorWorkspaceId",
          wn."pinned",
          wn."updatedAt"
        FROM "WorkspaceNote" wn
        JOIN "User" u ON u."id" = wn."authorId"
        WHERE u."workspaceId" = ${workspaceId}
          AND (
            ${isAdmin}
            OR wn."authorId" = ${userId}
            OR wn."mentionedUserId" = ${userId}
            OR wn."taskId" IS NOT NULL
          )
        ORDER BY wn."updatedAt" DESC
        LIMIT 150
      ) wn_row
    ), '[]'::json) AS "notes",
    COALESCE((
      SELECT json_agg(row_to_json(al_row))
      FROM (
        SELECT
          al."id",
          al."actorId",
          al."actorName",
          al."actorEmail",
          al."actorRole",
          al."action",
          al."targetType",
          al."targetId",
          al."targetLabel",
          al."metadata",
          al."createdAt"
        FROM "AuditLog" al
        LEFT JOIN "User" au ON au."id" = al."actorId"
        WHERE al."targetType" <> 'AUTH'
          AND al."action" NOT IN ('AUTH_LOGIN', 'AUTH_LOGOUT')
          AND (
            au."workspaceId" = ${workspaceId}
            OR (${isDefaultWs} AND al."actorId" IS NULL)
          )
          AND (${isAdmin} OR al."actorId" = ${userId})
        ORDER BY al."createdAt" DESC
        LIMIT ${activityLimit}
      ) al_row
    ), '[]'::json) AS "recentActivityLogs"
  `;
}
