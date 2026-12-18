import { prisma } from '@/lib/prisma';
import { AuthError, type AuthUser } from '@/lib/rbac';
import type {
  AnalyticsDateRange,
  AnalyticsPortalContextDTO,
  EmployeeAnalyticsDTO,
  EmployeeDetailAnalyticsDTO,
} from '../types';
import { resolveAnalyticsWorkspaceDefaults } from './analytics-workspace.service';
import {
  computeEmployeeAnalytics,
  computeEmployeeDetailAnalytics,
  type RawAnalyticsTaskHistoryRow,
  type RawAnalyticsTaskRow,
} from './employee-analytics-calculations.service';
import { toIsoDateInTimezone } from './executive-calculations.service';

function parseIsoDateAndMs(
  raw: string | Date,
  timezone: string
): { isoDate: string; ms: number | null } {
  if (raw instanceof Date) {
    return {
      isoDate: toIsoDateInTimezone(raw, timezone),
      ms: raw.getTime(),
    };
  }
  const str = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const dt = new Date(`${str}T00:00:00.000Z`);
    return { isoDate: str, ms: dt.getTime() };
  }
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return {
      isoDate: toIsoDateInTimezone(parsed, timezone),
      ms: parsed.getTime(),
    };
  }
  return { isoDate: str.slice(0, 10), ms: null };
}

async function loadWorkspaceEmployeeDataset(
  workspaceId: string,
  timezone: string
) {
  // Strictly non-confidential projections: NEVER select passwordHash, email, phone,
  // EmployeeDocument, salary files, or OffboardingCase.exitReason.
  const [users, departments, teams, projects, tasks, taskHistories] =
    await Promise.all([
      prisma.user.findMany({
        where: { workspaceId, deletedAt: null },
        select: {
          id: true,
          name: true,
          employeeCode: true,
          roleTitle: true,
          departmentId: true,
          department: { select: { name: true } },
          teamId: true,
          team: { select: { name: true } },
          employmentType: true,
          status: true,
          deletedAt: true,
          offboardedAt: true,
          joinedDate: true,
          createdAt: true,
        },
        orderBy: { name: 'asc' },
      }),
      prisma.department.findMany({
        where: { workspaceId },
        select: { id: true, name: true, isActive: true },
        orderBy: { name: 'asc' },
      }),
      prisma.team.findMany({
        where: { workspaceId },
        select: {
          id: true,
          name: true,
          departmentId: true,
          department: { select: { name: true } },
          isActive: true,
        },
        orderBy: { name: 'asc' },
      }),
      prisma.project.findMany({
        where: { department: { workspaceId } },
        select: {
          id: true,
          code: true,
          name: true,
          status: true,
          departmentId: true,
          members: { select: { userId: true, projectRole: true } },
        },
      }),
      prisma.task.findMany({
        where: { project: { department: { workspaceId } } },
        select: {
          id: true,
          projectId: true,
          assigneeId: true,
          status: true,
          dueDate: true,
          createdAt: true,
          completedAt: true,
          updatedAt: true,
        },
      }),
      prisma.taskHistory.groupBy({
        by: ['actorId'],
        where: { task: { project: { department: { workspaceId } } } },
        _max: { timestamp: true },
      }),
    ]);

  const rawTasks: RawAnalyticsTaskRow[] = tasks.map((t) => {
    const created = parseIsoDateAndMs(t.createdAt, timezone);
    const completed = t.completedAt
      ? parseIsoDateAndMs(t.completedAt, timezone)
      : { isoDate: null, ms: null };
    return {
      id: t.id,
      code: '',
      title: '',
      projectId: t.projectId,
      projectName: '',
      departmentId: '',
      assigneeId: t.assigneeId,
      priority: '',
      status: t.status,
      dueDate: t.dueDate,
      createdIsoDate: created.isoDate,
      createdAtMs: created.ms,
      completedIsoDate: completed.isoDate,
      completedAtMs: completed.ms,
      updatedIsoDate: toIsoDateInTimezone(t.updatedAt, timezone),
    };
  });

  const rawHistories: RawAnalyticsTaskHistoryRow[] = taskHistories
    .filter((h) => Boolean(h._max.timestamp))
    .map((h) => ({
      id: h.actorId,
      taskId: '',
      taskCode: '',
      taskTitle: '',
      actorId: h.actorId,
      action: '',
      timestamp: h._max.timestamp!,
      isoDate: parseIsoDateAndMs(h._max.timestamp!, timezone).isoDate,
    }));

  return {
    employees: users.map((u) => ({
      id: u.id,
      name: u.name,
      employeeCode: u.employeeCode,
      roleTitle: u.roleTitle,
      departmentId: u.departmentId,
      departmentName: u.department.name,
      teamId: u.teamId,
      teamName: u.team?.name ?? null,
      employmentType: u.employmentType,
      status: u.status,
      deletedAt: u.deletedAt,
      offboardedAt: u.offboardedAt,
      joinedDate: u.joinedDate,
      createdIsoDate: toIsoDateInTimezone(u.createdAt, timezone),
    })),
    departments,
    teams: teams.map((t) => ({
      id: t.id,
      name: t.name,
      departmentId: t.departmentId,
      departmentName: t.department.name,
      isActive: t.isActive,
    })),
    projects,
    tasks: rawTasks,
    taskHistories: rawHistories,
  };
}

function checkUserHrPortalAccess(user: AuthUser): boolean {
  return Boolean(
    user.isAdmin ||
      user.roleName === 'ADMIN' ||
      user.permissions.includes('hr.view')
  );
}

export async function queryEmployeeAnalytics(params: {
  user: AuthUser;
  context: AnalyticsPortalContextDTO;
  dateRange: AnalyticsDateRange;
  departmentId?: string;
  teamId?: string;
}): Promise<EmployeeAnalyticsDTO> {
  const { user, context, dateRange, departmentId, teamId } = params;
  const defaults = await resolveAnalyticsWorkspaceDefaults(context.workspaceId);
  const dataset = await loadWorkspaceEmployeeDataset(
    context.workspaceId,
    defaults.timezone
  );
  const todayIso = toIsoDateInTimezone(new Date(), defaults.timezone);

  return computeEmployeeAnalytics({
    ...dataset,
    dateRange,
    todayIso,
    hasHrPortalAccess: checkUserHrPortalAccess(user),
    canExportReports: context.confidentialBoundaries.canExportReports,
    filters: { departmentId, teamId },
  });
}

export async function queryEmployeeDetailAnalytics(params: {
  user: AuthUser;
  context: AnalyticsPortalContextDTO;
  employeeId: string;
  dateRange: AnalyticsDateRange;
}): Promise<EmployeeDetailAnalyticsDTO> {
  const { user, context, employeeId, dateRange } = params;
  const defaults = await resolveAnalyticsWorkspaceDefaults(context.workspaceId);

  const [employee, projects, tasks, taskHistories] = await Promise.all([
    prisma.user.findFirst({
      where: { id: employeeId, workspaceId: context.workspaceId, deletedAt: null },
      select: {
        id: true,
        name: true,
        employeeCode: true,
        roleTitle: true,
        departmentId: true,
        department: { select: { name: true, isActive: true } },
        teamId: true,
        team: { select: { name: true, isActive: true } },
        employmentType: true,
        status: true,
        deletedAt: true,
        offboardedAt: true,
        joinedDate: true,
        createdAt: true,
      },
    }),
    prisma.project.findMany({
      where: {
        department: { workspaceId: context.workspaceId },
        OR: [
          { members: { some: { userId: employeeId } } },
          { tasks: { some: { assigneeId: employeeId } } },
        ],
      },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        departmentId: true,
        members: {
          where: { userId: employeeId },
          select: { userId: true, projectRole: true },
        },
      },
    }),
    prisma.task.findMany({
      where: {
        assigneeId: employeeId,
        project: { department: { workspaceId: context.workspaceId } },
      },
      select: {
        id: true,
        code: true,
        title: true,
        projectId: true,
        project: { select: { name: true, departmentId: true } },
        assigneeId: true,
        priority: true,
        status: true,
        dueDate: true,
        createdAt: true,
        completedAt: true,
        updatedAt: true,
      },
    }),
    prisma.taskHistory.findMany({
      where: {
        actorId: employeeId,
        task: { project: { department: { workspaceId: context.workspaceId } } },
      },
      select: {
        id: true,
        taskId: true,
        task: { select: { code: true, title: true } },
        actorId: true,
        action: true,
        timestamp: true,
      },
      orderBy: { timestamp: 'desc' },
      take: 25,
    }),
  ]);

  if (!employee) {
    throw new AuthError(
      'Employee record not found in your workspace.',
      404
    );
  }

  const todayIso = toIsoDateInTimezone(new Date(), defaults.timezone);
  const rawTasks: RawAnalyticsTaskRow[] = tasks.map((t) => {
    const created = parseIsoDateAndMs(t.createdAt, defaults.timezone);
    const completed = t.completedAt
      ? parseIsoDateAndMs(t.completedAt, defaults.timezone)
      : { isoDate: null, ms: null };
    return {
      id: t.id,
      code: t.code,
      title: t.title,
      projectId: t.projectId,
      projectName: t.project.name,
      departmentId: t.project.departmentId,
      assigneeId: t.assigneeId,
      priority: t.priority,
      status: t.status,
      dueDate: t.dueDate,
      createdIsoDate: created.isoDate,
      createdAtMs: created.ms,
      completedIsoDate: completed.isoDate,
      completedAtMs: completed.ms,
      updatedIsoDate: toIsoDateInTimezone(t.updatedAt, defaults.timezone),
    };
  });

  const rawHistories: RawAnalyticsTaskHistoryRow[] = taskHistories.map((h) => ({
    id: h.id,
    taskId: h.taskId,
    taskCode: h.task.code,
    taskTitle: h.task.title,
    actorId: h.actorId,
    action: h.action,
    timestamp: h.timestamp,
    isoDate: parseIsoDateAndMs(h.timestamp, defaults.timezone).isoDate,
  }));

  const summary = computeEmployeeAnalytics({
    employees: [
      {
        id: employee.id,
        name: employee.name,
        employeeCode: employee.employeeCode,
        roleTitle: employee.roleTitle,
        departmentId: employee.departmentId,
        departmentName: employee.department.name,
        teamId: employee.teamId,
        teamName: employee.team?.name ?? null,
        employmentType: employee.employmentType,
        status: employee.status,
        deletedAt: employee.deletedAt,
        offboardedAt: employee.offboardedAt,
        joinedDate: employee.joinedDate,
        createdIsoDate: toIsoDateInTimezone(employee.createdAt, defaults.timezone),
      },
    ],
    departments: [
      {
        id: employee.departmentId,
        name: employee.department.name,
        isActive: employee.department.isActive,
      },
    ],
    teams: employee.teamId && employee.team
      ? [
          {
            id: employee.teamId,
            name: employee.team.name,
            departmentId: employee.departmentId,
            departmentName: employee.department.name,
            isActive: employee.team.isActive,
          },
        ]
      : [],
    projects,
    tasks: rawTasks,
    taskHistories: rawHistories,
    dateRange,
    todayIso,
    hasHrPortalAccess: checkUserHrPortalAccess(user),
    canExportReports: context.confidentialBoundaries.canExportReports,
  });

  const employeeRow = summary.employees[0];
  if (!employeeRow) {
    throw new AuthError(
      'Employee record not found in your workspace.',
      404
    );
  }

  return computeEmployeeDetailAnalytics({
    employeeRow,
    projects,
    tasks: rawTasks,
    taskHistories: rawHistories,
    dateRange,
    todayIso,
  });
}
