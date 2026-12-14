import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import {
  AUTH_USER_SELECT,
  type AuthScopeRelations,
  type AuthUserDbRow,
} from '@/lib/rbac';

export type AuthDbClient = Prisma.TransactionClient | typeof prisma;

export const AUTH_LOGIN_USER_SELECT = {
  ...AUTH_USER_SELECT,
  passwordHash: true,
} satisfies Prisma.UserSelect;

export type AuthLoginUserRow = Prisma.UserGetPayload<{
  select: typeof AUTH_LOGIN_USER_SELECT;
}> & {
  mustChangePassword?: boolean;
};

export async function hasAnyWorkspaceUsers(
  db: AuthDbClient = prisma
): Promise<boolean> {
  const row = await db.user.findFirst({ select: { id: true } });
  return Boolean(row);
}

export async function findUserForLoginByEmail(
  email: string,
  db: AuthDbClient = prisma
): Promise<AuthLoginUserRow | null> {
  return db.user.findUnique({
    where: { email },
    select: AUTH_LOGIN_USER_SELECT,
  });
}

interface ConsolidatedLoginRow {
  id: string;
  workspaceId: string;
  name: string;
  email: string;
  passwordHash: string;
  loginRole: string;
  roleTitle: string;
  roleId: string;
  roleName: string;
  roleIsAdmin: boolean;
  roleIsSystem: boolean;
  departmentId: string;
  departmentName: string;
  teamId: string | null;
  managerId: string | null;
  teamLeadId: string | null;
  employeeCode: string | null;
  employmentType: string;
  phone: string;
  onboardingStatus: string;
  offboardedAt: Date | string | null;
  deletedAt: Date | string | null;
  tokenVersion: number;
  status: string;
  availability: string;
  avatarColor: string;
  initials: string;
  location: string;
  joinedDate: string;
  createdAt: Date | string;
  mustChangePassword: boolean;
  bio: string;
  permissions: string[] | null;
  memberProjectIds: string[] | null;
  ownedProjectIds: string[] | null;
  assignedTaskProjectIds: string[] | null;
  directLeadReportIds: string[] | null;
  directManagerReportIds: string[] | null;
}

/**
 * Fetches login credentials, role/permissions, department, and non-admin RBAC
 * scope relations in a single SQL query instead of 5-6 sequential Prisma round-trips.
 */
export async function findUserWithScopesForLoginByEmail(email: string): Promise<{
  user: AuthLoginUserRow;
  scopes: AuthScopeRelations;
} | null> {
  const [row] = await prisma.$queryRaw<ConsolidatedLoginRow[]>`
    SELECT
      u."id",
      u."workspaceId",
      u."name",
      u."email",
      u."passwordHash",
      u."loginRole",
      u."roleTitle",
      u."roleId",
      r."name" AS "roleName",
      r."isAdmin" AS "roleIsAdmin",
      r."isSystem" AS "roleIsSystem",
      u."departmentId",
      d."name" AS "departmentName",
      u."teamId",
      u."managerId",
      u."teamLeadId",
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
      u."createdAt",
      u."bio",
      COALESCE((
        SELECT al."action" = 'AUTH_TEMP_PASSWORD_ISSUED'
        FROM "AuditLog" al
        WHERE al."targetType" = 'USER'
          AND al."targetId" = u."id"
          AND al."action" IN ('AUTH_TEMP_PASSWORD_ISSUED', 'AUTH_TEMP_PASSWORD_CHANGED')
        ORDER BY al."createdAt" DESC
        LIMIT 1
      ), false) AS "mustChangePassword",
      COALESCE(
        (
          SELECT ARRAY_AGG(p."key")
          FROM "RolePermission" rp
          JOIN "Permission" p ON p."id" = rp."permissionId"
          WHERE rp."roleId" = u."roleId"
        ),
        ARRAY[]::text[]
      ) AS "permissions",
      CASE WHEN (r."isAdmin" OR r."name" = 'ADMIN') THEN ARRAY[]::text[]
        ELSE COALESCE((SELECT ARRAY_AGG(pm."projectId") FROM "ProjectMember" pm WHERE pm."userId" = u."id"), ARRAY[]::text[])
      END AS "memberProjectIds",
      CASE WHEN (r."isAdmin" OR r."name" = 'ADMIN') THEN ARRAY[]::text[]
        ELSE COALESCE((SELECT ARRAY_AGG(pr."id") FROM "Project" pr WHERE pr."ownerId" = u."id"), ARRAY[]::text[])
      END AS "ownedProjectIds",
      CASE WHEN (r."isAdmin" OR r."name" = 'ADMIN') THEN ARRAY[]::text[]
        ELSE COALESCE((SELECT ARRAY_AGG(DISTINCT tk."projectId") FROM "Task" tk WHERE tk."assigneeId" = u."id"), ARRAY[]::text[])
      END AS "assignedTaskProjectIds",
      CASE WHEN (r."isAdmin" OR r."name" = 'ADMIN') THEN ARRAY[]::text[]
        ELSE COALESCE((SELECT ARRAY_AGG(tl."id") FROM "User" tl WHERE tl."teamLeadId" = u."id"), ARRAY[]::text[])
      END AS "directLeadReportIds",
      CASE WHEN (r."isAdmin" OR r."name" = 'ADMIN') THEN ARRAY[]::text[]
        ELSE COALESCE((SELECT ARRAY_AGG(mg."id") FROM "User" mg WHERE mg."managerId" = u."id"), ARRAY[]::text[])
      END AS "directManagerReportIds"
    FROM "User" u
    JOIN "Role" r ON r."id" = u."roleId"
    JOIN "Department" d ON d."id" = u."departmentId"
    WHERE u."email" = ${email}
    LIMIT 1
  `;

  if (!row) return null;

  return {
    user: {
      id: row.id,
      workspaceId: row.workspaceId,
      name: row.name,
      email: row.email,
      passwordHash: row.passwordHash,
      loginRole: row.loginRole,
      roleTitle: row.roleTitle,
      roleId: row.roleId,
      departmentId: row.departmentId,
      teamId: row.teamId,
      managerId: row.managerId,
      teamLeadId: row.teamLeadId,
      employeeCode: row.employeeCode,
      employmentType: row.employmentType,
      phone: row.phone,
      onboardingStatus: row.onboardingStatus,
      offboardedAt:
        row.offboardedAt instanceof Date
          ? row.offboardedAt
          : row.offboardedAt
            ? new Date(row.offboardedAt)
            : null,
      deletedAt:
        row.deletedAt instanceof Date
          ? row.deletedAt
          : row.deletedAt
            ? new Date(row.deletedAt)
            : null,
      tokenVersion: row.tokenVersion,
      status: row.status,
      availability: row.availability,
      avatarColor: row.avatarColor,
      initials: row.initials,
      location: row.location,
      joinedDate: row.joinedDate,
      createdAt:
        row.createdAt instanceof Date
          ? row.createdAt
          : new Date(row.createdAt),
      mustChangePassword: Boolean(row.mustChangePassword),
      bio: row.bio,
      role: {
        name: row.roleName,
        isAdmin: row.roleIsAdmin,
        isSystem: row.roleIsSystem,
        rolePermissions: (row.permissions ?? []).map((key) => ({
          permission: { key },
        })),
      },
      department: { name: row.departmentName },
    },
    scopes: {
      memberProjectIds: new Set(row.memberProjectIds ?? []),
      ownedProjectIds: new Set(row.ownedProjectIds ?? []),
      assignedTaskProjectIds: new Set(row.assignedTaskProjectIds ?? []),
      directLeadReportIds: new Set(row.directLeadReportIds ?? []),
      directManagerReportIds: new Set(row.directManagerReportIds ?? []),
    },
  };
}

export async function findUserIdByEmail(
  email: string,
  db: AuthDbClient = prisma
): Promise<{ id: string } | null> {
  return db.user.findUnique({
    where: { email },
    select: { id: true },
  });
}

export async function findRoleIdByName(
  name: string,
  db: AuthDbClient = prisma
): Promise<{ id: string } | null> {
  return db.role.findUnique({
    where: { name },
    select: { id: true },
  });
}

export async function findDepartmentByName(
  name: string,
  db: AuthDbClient = prisma
): Promise<{ id: string; name: string } | null> {
  return db.department.findUnique({
    where: { name },
    select: { id: true, name: true },
  });
}

export async function createWorkspaceUser(
  data: Prisma.UserUncheckedCreateInput,
  db: AuthDbClient = prisma
): Promise<AuthUserDbRow> {
  return db.user.create({
    data,
    select: AUTH_USER_SELECT,
  });
}

export async function runSerializableAuthTransaction<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(fn, { isolationLevel: 'Serializable' });
}

export async function findUserAuthPasswordRecordById(
  userId: string,
  db: AuthDbClient = prisma
): Promise<{
  id: string;
  passwordHash: string;
  status: string;
  deletedAt: Date | null;
} | null> {
  return db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      passwordHash: true,
      status: true,
      deletedAt: true,
    },
  });
}

export async function updateUserPasswordWithTokenBump(
  userId: string,
  passwordHash: string,
  db: AuthDbClient = prisma
): Promise<{ id: string; tokenVersion: number }> {
  return db.user.update({
    where: { id: userId },
    data: {
      passwordHash,
      tokenVersion: { increment: 1 },
    },
    select: {
      id: true,
      tokenVersion: true,
    },
  });
}
