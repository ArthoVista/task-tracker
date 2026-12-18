import { Prisma } from '@prisma/client';
import { hasPermission, type AuthUser } from '@/lib/rbac';

export function buildUsersSelectSql(
  workspaceId: string,
  excludeDeleted: boolean
): Prisma.Sql {
  const deletedClause = excludeDeleted
    ? Prisma.sql`AND u."deletedAt" IS NULL`
    : Prisma.empty;

  return Prisma.sql`
    COALESCE((
      SELECT json_agg(row_to_json(u_row))
      FROM (
        SELECT
          u."id",
          u."workspaceId",
          u."name",
          u."email",
          u."loginRole",
          u."roleTitle",
          u."roleId",
          json_build_object('id', r."id", 'name', r."name", 'isAdmin', r."isAdmin") AS "role",
          u."departmentId",
          json_build_object('id', d."id", 'name', d."name") AS "department",
          u."teamId",
          CASE WHEN tm."id" IS NULL THEN NULL ELSE json_build_object('id', tm."id", 'name', tm."name") END AS "team",
          u."managerId",
          CASE WHEN mgr."id" IS NULL THEN NULL ELSE json_build_object('id', mgr."id", 'name', mgr."name") END AS "manager",
          u."teamLeadId",
          CASE WHEN tl."id" IS NULL THEN NULL ELSE json_build_object('id', tl."id", 'name', tl."name") END AS "teamLead",
          u."employeeCode",
          u."employmentType",
          u."phone",
          u."onboardingStatus",
          u."offboardedAt",
          u."deletedAt",
          u."tokenVersion",
          u."status",
          u."availability",
          u."avatarColor",
          u."initials",
          u."location",
          u."joinedDate",
          u."bio"
        FROM "User" u
        JOIN "Role" r ON r."id" = u."roleId"
        JOIN "Department" d ON d."id" = u."departmentId"
        LEFT JOIN "Team" tm ON tm."id" = u."teamId"
        LEFT JOIN "User" mgr ON mgr."id" = u."managerId"
        LEFT JOIN "User" tl ON tl."id" = u."teamLeadId"
        WHERE u."workspaceId" = ${workspaceId}
          ${deletedClause}
        ORDER BY u."name" ASC
      ) u_row
    ), '[]'::json) AS "users"
  `;
}

export function buildEntitiesSelectSql(user: AuthUser): Prisma.Sql {
  const workspaceId = user.workspaceId;
  const userId = user.id;
  const isAdmin = user.isAdmin || user.roleName === 'ADMIN';
  const canViewTasks = isAdmin || hasPermission(user, 'tasks.view');
  const isViewer = user.roleName === 'VIEWER';
  const isManager = user.roleName === 'MANAGER';
  const isEmployee = user.roleName === 'EMPLOYEE';
  const isTeamLead = user.roleName === 'TEAM_LEAD';
  const assignedProjArr = Array.from(user.assignedTaskProjectIds);
  const leadReportsArr = Array.from(user.directLeadReportIds);
  const mgrReportsArr = Array.from(user.directManagerReportIds);

  return Prisma.sql`
    COALESCE((
      SELECT json_agg(row_to_json(p_row))
      FROM (
        SELECT
          pr."id",
          pr."code",
          pr."name",
          pr."description",
          pr."ownerId",
          pr."departmentId",
          json_build_object('name', d."name") AS "department",
          pr."status",
          pr."startDate",
          pr."deadline",
          COALESCE((
            SELECT json_agg(json_build_object('userId', pm."userId", 'projectRole', pm."projectRole"))
            FROM "ProjectMember" pm
            WHERE pm."projectId" = pr."id"
          ), '[]'::json) AS "members"
        FROM "Project" pr
        JOIN "Department" d ON d."id" = pr."departmentId"
        WHERE d."workspaceId" = ${workspaceId}
          AND (
            ${isAdmin}
            OR pr."ownerId" = ${userId}
            OR EXISTS(SELECT 1 FROM "ProjectMember" pm WHERE pm."projectId" = pr."id" AND pm."userId" = ${userId})
            OR (${isManager} AND pr."departmentId" = ${user.departmentId})
            OR (${isEmployee && assignedProjArr.length > 0} AND pr."id" = ANY(${assignedProjArr}::text[]))
          )
        ORDER BY pr."createdAt" DESC
      ) p_row
    ), '[]'::json) AS "projects",
    COALESCE((
      SELECT json_agg(row_to_json(t_row))
      FROM (
        SELECT
          t."id",
          t."code",
          t."title",
          t."description",
          t."projectId",
          t."assignedById",
          t."assigneeId",
          t."priority",
          t."status",
          t."startDate",
          t."dueDate",
          t."plannedDate",
          t."taskSource",
          t."completedAt",
          t."carriedForwardFromId",
          t."estimatedMinutes",
          t."plannerNotes",
          t."createdAt",
          json_build_object(
            'attachments', (SELECT COUNT(*)::int FROM "TaskAttachment" ta WHERE ta."taskId" = t."id"),
            'comments', (SELECT COUNT(*)::int FROM "TaskComment" tc WHERE tc."taskId" = t."id"),
            'history', (SELECT COUNT(*)::int FROM "TaskHistory" th WHERE th."taskId" = t."id")
          ) AS "_count"
        FROM "Task" t
        JOIN "Project" pr ON pr."id" = t."projectId"
        JOIN "Department" pd ON pd."id" = pr."departmentId"
        WHERE pd."workspaceId" = ${workspaceId}
          AND ${canViewTasks}
          AND (
            ${isAdmin}
            OR (
              ${isViewer}
              AND EXISTS(SELECT 1 FROM "ProjectMember" pm WHERE pm."projectId" = t."projectId" AND pm."userId" = ${userId})
            )
            OR (
              ${isEmployee}
              AND (t."assigneeId" = ${userId} OR t."assignedById" = ${userId})
            )
            OR (
              NOT ${isViewer}
              AND NOT ${isEmployee}
              AND (
                t."assigneeId" = ${userId}
                OR t."assignedById" = ${userId}
                OR pr."ownerId" = ${userId}
                OR EXISTS(SELECT 1 FROM "ProjectMember" pm WHERE pm."projectId" = t."projectId" AND pm."userId" = ${userId})
                OR (${isTeamLead && leadReportsArr.length > 0} AND t."assigneeId" = ANY(${leadReportsArr}::text[]))
                OR (${isManager && mgrReportsArr.length > 0} AND t."assigneeId" = ANY(${mgrReportsArr}::text[]))
                OR (${isManager} AND pr."departmentId" = ${user.departmentId})
              )
            )
          )
        ORDER BY t."createdAt" DESC
      ) t_row
    ), '[]'::json) AS "tasks",
    ${buildUsersSelectSql(workspaceId, false)}
  `;
}
