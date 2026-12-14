import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

export type TeamDbClient = Prisma.TransactionClient | typeof prisma;

export const TEAM_USER_INCLUDE = {
  role: {
    select: {
      id: true,
      name: true,
      isAdmin: true,
      rolePermissions: {
        select: { permission: { select: { key: true } } },
      },
    },
  },
  department: { select: { id: true, name: true } },
  team: { select: { id: true, name: true } },
  manager: { select: { id: true, name: true } },
  teamLead: { select: { id: true, name: true } },
} satisfies Prisma.UserInclude;

export type TeamUserRow = Prisma.UserGetPayload<{
  include: typeof TEAM_USER_INCLUDE;
}>;

export async function findTeamUserById(
  userId: string,
  db: TeamDbClient = prisma
): Promise<TeamUserRow | null> {
  return db.user.findUnique({
    where: { id: userId },
    include: TEAM_USER_INCLUDE,
  });
}

export async function findTeamUserIdByEmail(
  email: string,
  excludeUserId?: string,
  db: TeamDbClient = prisma
): Promise<{ id: string } | null> {
  return db.user.findFirst({
    where: {
      email,
      ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
    },
    select: { id: true },
  });
}

export async function findTeamRoleByIdOrName(
  roleLookup: string,
  db: TeamDbClient = prisma
) {
  return db.role.findFirst({
    where: {
      OR: [{ id: roleLookup }, { name: roleLookup }],
    },
    include: {
      rolePermissions: {
        select: { permission: { select: { key: true, isAdminOnly: true } } },
      },
    },
  });
}

export async function findDepartmentForTeamAssignment(
  departmentId?: string,
  departmentName?: string,
  db: TeamDbClient = prisma
): Promise<{
  id: string;
  name: string;
  workspaceId: string;
  isActive: boolean;
} | null> {
  if (departmentId) {
    return db.department.findUnique({
      where: { id: departmentId },
      select: { id: true, name: true, workspaceId: true, isActive: true },
    });
  }
  if (!departmentName) return null;
  return db.department.findUnique({
    where: { name: departmentName },
    select: { id: true, name: true, workspaceId: true, isActive: true },
  });
}

export async function findTeamByIdForAssignment(
  teamId: string,
  db: TeamDbClient = prisma
): Promise<{
  id: string;
  workspaceId: string;
  departmentId: string;
  isActive: boolean;
} | null> {
  return db.team.findUnique({
    where: { id: teamId },
    select: { id: true, workspaceId: true, departmentId: true, isActive: true },
  });
}

export async function findEmployeeCodeConflict(
  workspaceId: string,
  employeeCode: string,
  excludeUserId?: string,
  db: TeamDbClient = prisma
): Promise<{ id: string } | null> {
  return db.user.findFirst({
    where: {
      workspaceId,
      employeeCode,
      ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
    },
    select: { id: true },
  });
}

export async function findActiveUsersByIdsInWorkspace(
  workspaceId: string,
  userIds: string[],
  db: TeamDbClient = prisma
): Promise<Array<{ id: string }>> {
  if (userIds.length === 0) return [];
  return db.user.findMany({
    where: {
      id: { in: userIds },
      workspaceId,
      status: 'ACTIVE',
      deletedAt: null,
    },
    select: { id: true },
  });
}

export async function countActiveAdminsInWorkspace(
  workspaceId: string,
  db: TeamDbClient = prisma
): Promise<number> {
  return db.user.count({
    where: {
      workspaceId,
      status: 'ACTIVE',
      deletedAt: null,
      role: { OR: [{ isAdmin: true }, { name: 'ADMIN' }] },
    },
  });
}

export async function runTeamTransaction<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(fn);
}

export async function createTeamUserRecord(
  data: Prisma.UserUncheckedCreateInput,
  db: TeamDbClient = prisma
): Promise<TeamUserRow> {
  return db.user.create({
    data,
    include: TEAM_USER_INCLUDE,
  });
}

export async function updateTeamUserRecord(
  userId: string,
  data: Prisma.UserUncheckedUpdateInput,
  db: TeamDbClient = prisma
): Promise<TeamUserRow> {
  return db.user.update({
    where: { id: userId },
    data,
    include: TEAM_USER_INCLUDE,
  });
}

export async function resetTeamUserPasswordRecord(
  userId: string,
  passwordHash: string,
  db: TeamDbClient = prisma
): Promise<TeamUserRow> {
  return db.user.update({
    where: { id: userId },
    data: {
      passwordHash,
      tokenVersion: { increment: 1 },
    },
    include: TEAM_USER_INCLUDE,
  });
}
