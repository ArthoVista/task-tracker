import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { AuthError } from '@/lib/rbac';
import type { EmploymentType, OnboardingStatus, UserStatus } from '@/types';
import type {
  HrEmployeeDTO,
  HrEmployeeDependencySummaryDTO,
  PaginatedResult,
} from '../types';

export interface EmployeeDirectoryQueryParams {
  search?: string;
  departmentId?: string;
  teamId?: string;
  roleId?: string;
  status?: 'ALL' | 'ACTIVE' | 'INACTIVE' | 'DELETED';
  employmentType?: 'ALL' | 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERN';
  includeDeleted?: boolean;
  page?: number;
  pageSize?: number;
}

export function buildEmployeeDirectoryWhere(
  workspaceId: string,
  params: EmployeeDirectoryQueryParams
): Prisma.UserWhereInput {
  const search = params.search?.trim() ?? '';
  const where: Prisma.UserWhereInput = {
    workspaceId,
  };

  if (params.status === 'DELETED') {
    where.deletedAt = { not: null };
  } else if (params.status === 'ACTIVE') {
    where.status = 'ACTIVE';
    where.deletedAt = null;
  } else if (params.status === 'INACTIVE') {
    where.status = 'INACTIVE';
    where.deletedAt = null;
  } else if (!params.includeDeleted) {
    where.deletedAt = null;
  }

  if (params.departmentId && params.departmentId !== 'ALL') {
    where.departmentId = params.departmentId;
  }
  if (params.teamId && params.teamId !== 'ALL') {
    where.teamId = params.teamId;
  }
  if (params.roleId && params.roleId !== 'ALL') {
    where.roleId = params.roleId;
  }
  if (params.employmentType && params.employmentType !== 'ALL') {
    where.employmentType = params.employmentType;
  }

  if (search) {
    where.OR = [
      { name: { contains: search, mode: 'insensitive' } },
      { email: { contains: search, mode: 'insensitive' } },
      { employeeCode: { contains: search, mode: 'insensitive' } },
      { roleTitle: { contains: search, mode: 'insensitive' } },
    ];
  }

  return where;
}

export async function queryEmployeesPaginated(
  workspaceId: string,
  params: EmployeeDirectoryQueryParams
): Promise<PaginatedResult<HrEmployeeDTO>> {
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 12));
  const where = buildEmployeeDirectoryWhere(workspaceId, params);

  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      select: {
        id: true,
        workspaceId: true,
        name: true,
        email: true,
        employeeCode: true,
        employmentType: true,
        phone: true,
        onboardingStatus: true,
        roleTitle: true,
        roleId: true,
        departmentId: true,
        teamId: true,
        managerId: true,
        teamLeadId: true,
        status: true,
        availability: true,
        avatarColor: true,
        initials: true,
        location: true,
        joinedDate: true,
        createdAt: true,
        bio: true,
        offboardedAt: true,
        deletedAt: true,
        tokenVersion: true,
        role: { select: { name: true } },
        department: { select: { name: true } },
        team: { select: { name: true } },
        manager: { select: { name: true } },
        teamLead: { select: { name: true } },
      },
      orderBy: [{ deletedAt: 'asc' }, { name: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  const userIds = users.map((u) => u.id);
  const activeTaskCountMap = new Map<string, number>();
  const projectSetMap = new Map<string, Set<string>>();

  if (userIds.length > 0) {
    const [taskGroups, memberships, ownedProjects] = await Promise.all([
      prisma.task.groupBy({
        by: ['assigneeId'],
        where: {
          assigneeId: { in: userIds },
          status: { not: 'Completed' },
        },
        _count: { _all: true },
      }),
      prisma.projectMember.findMany({
        where: { userId: { in: userIds } },
        select: { userId: true, projectId: true },
      }),
      prisma.project.findMany({
        where: { ownerId: { in: userIds } },
        select: { ownerId: true, id: true },
      }),
    ]);

    for (const row of taskGroups) {
      activeTaskCountMap.set(row.assigneeId, row._count._all);
    }
    for (const m of memberships) {
      if (!projectSetMap.has(m.userId)) projectSetMap.set(m.userId, new Set());
      projectSetMap.get(m.userId)!.add(m.projectId);
    }
    for (const p of ownedProjects) {
      if (!projectSetMap.has(p.ownerId)) projectSetMap.set(p.ownerId, new Set());
      projectSetMap.get(p.ownerId)!.add(p.id);
    }
  }

  return {
    items: users.map((u) => ({
      id: u.id,
      workspaceId: u.workspaceId,
      name: u.name,
      email: u.email,
      employeeCode: u.employeeCode,
      employmentType: (u.employmentType || 'FULL_TIME') as EmploymentType,
      phone: u.phone,
      onboardingStatus: (u.onboardingStatus || 'NOT_STARTED') as OnboardingStatus,
      roleTitle: u.roleTitle,
      roleId: u.roleId,
      roleName: u.role.name,
      departmentId: u.departmentId,
      departmentName: u.department.name,
      teamId: u.teamId,
      teamName: u.team?.name ?? null,
      managerId: u.managerId,
      managerName: u.manager?.name ?? null,
      teamLeadId: u.teamLeadId,
      teamLeadName: u.teamLead?.name ?? null,
      status: u.status as UserStatus,
      availability: u.availability,
      avatarColor: u.avatarColor,
      initials: u.initials,
      location: u.location,
      joinedDate: u.joinedDate,
      createdAt: u.createdAt.toISOString(),
      bio: u.bio,
      offboardedAt: u.offboardedAt ? u.offboardedAt.toISOString() : null,
      deletedAt: u.deletedAt ? u.deletedAt.toISOString() : null,
      tokenVersion: u.tokenVersion,
      activeTaskCount: activeTaskCountMap.get(u.id) ?? 0,
      projectCount: projectSetMap.get(u.id)?.size ?? 0,
    })),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function getEmployeeDependencySummary(
  workspaceId: string,
  userId: string
): Promise<HrEmployeeDependencySummaryDTO> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, workspaceId: true },
  });
  if (!user || user.workspaceId !== workspaceId) {
    throw new AuthError('Employee not found in this workspace.', 404);
  }

  const [
    ownedProjectCount,
    memberProjectCount,
    openAssignedTaskCount,
    completedTaskCount,
    ledTeamCount,
    headedDepartmentCount,
    directReportCount,
    financeAccess,
    activeDrivePermissionCount,
    activeVaultMembershipCount,
  ] = await Promise.all([
    prisma.project.count({ where: { ownerId: userId } }),
    prisma.projectMember.count({ where: { userId } }),
    prisma.task.count({
      where: { assigneeId: userId, status: { not: 'Completed' } },
    }),
    prisma.task.count({
      where: { assigneeId: userId, status: 'Completed' },
    }),
    prisma.team.count({ where: { leadId: userId } }),
    prisma.department.count({ where: { headId: userId } }),
    prisma.user.count({
      where: {
        deletedAt: null,
        OR: [{ managerId: userId }, { teamLeadId: userId }],
      },
    }),
    prisma.financeModuleAccess.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { isActive: true },
    }),
    prisma.driveFolderPermission.count({
      where: { workspaceId, userId, revokedAt: null },
    }),
    prisma.vaultMember.count({
      where: { userId },
    }),
  ]);

  return {
    userId,
    ownedProjectCount,
    memberProjectCount,
    openAssignedTaskCount,
    completedTaskCount,
    ledTeamCount,
    headedDepartmentCount,
    directReportCount,
    activeFinanceAccess: Boolean(financeAccess?.isActive),
    activeDrivePermissionCount,
    activeVaultMembershipCount,
  };
}
