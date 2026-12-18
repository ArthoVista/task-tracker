import { Prisma } from '@prisma/client';

export function buildMetaSelectSql(
  workspaceId: string,
  userId: string,
  isAdmin: boolean
): Prisma.Sql {
  return Prisma.sql`
    COALESCE((
      SELECT json_agg(row_to_json(d_row))
      FROM (
        SELECT
          d."id",
          d."workspaceId",
          d."name",
          d."description",
          d."isActive",
          d."headId",
          h."name" AS "headName"
        FROM "Department" d
        LEFT JOIN "User" h ON h."id" = d."headId"
        WHERE d."workspaceId" = ${workspaceId}
        ORDER BY d."name" ASC
      ) d_row
    ), '[]'::json) AS "departments",
    COALESCE((
      SELECT json_agg(row_to_json(t_row))
      FROM (
        SELECT
          t."id",
          t."workspaceId",
          t."name",
          t."description",
          t."isActive",
          t."departmentId",
          d."name" AS "departmentName",
          t."leadId",
          l."name" AS "leadName"
        FROM "Team" t
        JOIN "Department" d ON d."id" = t."departmentId"
        LEFT JOIN "User" l ON l."id" = t."leadId"
        WHERE t."workspaceId" = ${workspaceId}
        ORDER BY t."name" ASC
      ) t_row
    ), '[]'::json) AS "teams",
    COALESCE((
      SELECT json_agg(row_to_json(r_row))
      FROM (
        SELECT
          r."id",
          r."name",
          r."description",
          r."isSystem",
          r."isAdmin",
          r."createdAt",
          (SELECT COUNT(*)::int FROM "User" u WHERE u."roleId" = r."id") AS "userCount",
          COALESCE((
            SELECT array_agg(p."key")
            FROM "RolePermission" rp
            JOIN "Permission" p ON p."id" = rp."permissionId"
            WHERE rp."roleId" = r."id"
          ), ARRAY[]::text[]) AS "permissions"
        FROM "Role" r
        ORDER BY r."isSystem" DESC, r."name" ASC
      ) r_row
    ), '[]'::json) AS "roles",
    COALESCE((
      SELECT json_agg(row_to_json(p_row))
      FROM (
        SELECT
          p."id",
          p."key",
          p."label",
          p."description",
          p."resource",
          p."action",
          p."isAdminOnly"
        FROM "Permission" p
        ORDER BY p."resource" ASC, p."key" ASC
      ) p_row
    ), '[]'::json) AS "permissionsCatalog",
    (
      SELECT row_to_json(s_row)
      FROM (
        SELECT
          ws."workspaceName",
          ws."workspaceSlug",
          ws."workspacePlan",
          ws."timezone",
          ws."dateFormat",
          ws."workingDays",
          ws."defaultTaskView",
          ws."density",
          ws."emailNotifications",
          ws."deadlineReminders",
          ws."commentMentions"
        FROM "WorkspaceSettings" ws
        WHERE ws."id" IN (${workspaceId}, 'default')
        ORDER BY (ws."id" = ${workspaceId}) DESC
        LIMIT 1
      ) s_row
    ) AS "settingsRow",
    CASE
      WHEN ${isAdmin} THEN true
      ELSE EXISTS(
        SELECT 1 FROM "FinanceModuleAccess" fma
        WHERE fma."workspaceId" = ${workspaceId}
          AND fma."userId" = ${userId}
          AND fma."isActive" = true
      )
    END AS "financeActive"
  `;
}
