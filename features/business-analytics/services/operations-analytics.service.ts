import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/rbac';
import type {
  AnalyticsDateRange,
  AnalyticsPortalContextDTO,
  OperationsAnalyticsDTO,
  OperationsTrendGranularity,
} from '../types';
import { resolveAnalyticsWorkspaceDefaults } from './analytics-workspace.service';
import { toIsoDateInTimezone } from './executive-calculations.service';
import {
  computeOperationsAnalytics,
  type RawOperationActivityInput,
  type RawOperationTaskRow,
} from './operations-analytics-calculations.service';
import { checkUserFinancePortalAccess } from './revenue-collections-dataset.service';

function parseIsoAndMs(
  raw: string | Date,
  timezone: string
): { isoDate: string; isoTimestamp: string; ms: number | null } {
  if (raw instanceof Date) {
    return {
      isoDate: toIsoDateInTimezone(raw, timezone),
      isoTimestamp: raw.toISOString(),
      ms: raw.getTime(),
    };
  }
  const str = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const dt = new Date(`${str}T00:00:00.000Z`);
    return {
      isoDate: str,
      isoTimestamp: `${str}T00:00:00.000Z`,
      ms: dt.getTime(),
    };
  }
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return {
      isoDate: toIsoDateInTimezone(parsed, timezone),
      isoTimestamp: parsed.toISOString(),
      ms: parsed.getTime(),
    };
  }
  return {
    isoDate: str.slice(0, 10),
    isoTimestamp: str,
    ms: null,
  };
}

export async function queryOperationsAnalytics(params: {
  user: AuthUser;
  context: AnalyticsPortalContextDTO;
  dateRange: AnalyticsDateRange;
  granularity: OperationsTrendGranularity;
  departmentId?: string;
  projectId?: string;
}): Promise<OperationsAnalyticsDTO> {
  const { user, context, dateRange, granularity, departmentId, projectId } =
    params;
  const defaults = await resolveAnalyticsWorkspaceDefaults(context.workspaceId);
  const todayIso = toIsoDateInTimezone(new Date(), defaults.timezone);

  const projectScopeFilter = {
    department: {
      workspaceId: context.workspaceId,
      ...(departmentId ? { id: departmentId } : {}),
    },
    ...(projectId ? { id: projectId } : {}),
  };

  const [
    departments,
    users,
    projects,
    tasks,
    milestones,
    taskHistories,
    milestoneHistories,
    driveActivities,
    hasFinancePortalAccess,
  ] = await Promise.all([
    prisma.department.findMany({
      where: { workspaceId: context.workspaceId },
      select: { id: true, name: true, isActive: true },
      orderBy: { name: 'asc' },
    }),
    // Strictly non-confidential active employee projection
    prisma.user.findMany({
      where: {
        workspaceId: context.workspaceId,
        deletedAt: null,
        status: 'ACTIVE',
        offboardedAt: null,
        ...(departmentId ? { departmentId } : {}),
      },
      select: {
        id: true,
        name: true,
        employeeCode: true,
        roleTitle: true,
        departmentId: true,
        department: { select: { name: true } },
        status: true,
        deletedAt: true,
        offboardedAt: true,
      },
      orderBy: { name: 'asc' },
    }),
    prisma.project.findMany({
      where: { department: { workspaceId: context.workspaceId } },
      select: {
        id: true,
        code: true,
        name: true,
        departmentId: true,
        department: { select: { name: true } },
        status: true,
        deadline: true,
      },
      orderBy: { name: 'asc' },
    }),
    prisma.task.findMany({
      where: { project: projectScopeFilter },
      select: {
        id: true,
        projectId: true,
        project: {
          select: {
            name: true,
            departmentId: true,
            department: { select: { name: true } },
          },
        },
        assigneeId: true,
        priority: true,
        status: true,
        dueDate: true,
        createdAt: true,
        completedAt: true,
        updatedAt: true,
      },
    }),
    prisma.projectMilestone.findMany({
      where: {
        workspaceId: context.workspaceId,
        ...(projectId ? { projectId } : {}),
        ...(departmentId ? { project: { departmentId } } : {}),
      },
      select: {
        id: true,
        milestoneReference: true,
        name: true,
        projectId: true,
        project: { select: { name: true, departmentId: true } },
        plannedCompletionDate: true,
        status: true,
      },
    }),
    prisma.taskHistory.findMany({
      where: { task: { project: projectScopeFilter } },
      select: {
        id: true,
        action: true,
        note: true,
        timestamp: true,
        actor: { select: { name: true } },
        task: {
          select: {
            code: true,
            title: true,
            projectId: true,
            project: { select: { departmentId: true, name: true } },
          },
        },
      },
      orderBy: { timestamp: 'desc' },
      take: 120,
    }),
    prisma.milestoneReleaseHistory.findMany({
      where: {
        workspaceId: context.workspaceId,
        ...(projectId ? { projectId } : {}),
        ...(departmentId ? { project: { departmentId } } : {}),
      },
      // Exclude actorEmail and paymentSnapshotJson for privacy & Finance confidentiality
      select: {
        id: true,
        actionType: true,
        previousMilestoneStatus: true,
        newMilestoneStatus: true,
        actorName: true,
        projectId: true,
        createdAt: true,
        project: { select: { departmentId: true, name: true } },
        milestone: { select: { milestoneReference: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
    prisma.driveActivityLog.findMany({
      where: { workspaceId: context.workspaceId, success: true },
      // Operational document/folder labels only: exclude ipAddress, userAgent, and metadata
      select: {
        id: true,
        action: true,
        targetLabel: true,
        createdAt: true,
        actor: { select: { name: true } },
        client: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 80,
    }),
    checkUserFinancePortalAccess(user),
  ]);

  const rawTasks: RawOperationTaskRow[] = tasks.map((t) => {
    const created = parseIsoAndMs(t.createdAt, defaults.timezone);
    const completed = t.completedAt
      ? parseIsoAndMs(t.completedAt, defaults.timezone)
      : { isoDate: null, ms: null };
    return {
      id: t.id,
      code: '',
      title: '',
      projectId: t.projectId,
      projectName: t.project.name,
      departmentId: t.project.departmentId,
      departmentName: t.project.department.name,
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

  const activities: RawOperationActivityInput[] = [
    ...taskHistories.map((h) => {
      const ts = parseIsoAndMs(h.timestamp, defaults.timezone);
      return {
        id: `th-${h.id}`,
        source: 'TASK' as const,
        action: h.action,
        summary: h.note
          ? `${h.task.code}: ${h.action} (${h.note})`
          : `${h.task.code}: ${h.action}`,
        entityLabel: `${h.task.project.name} · ${h.task.title}`,
        actorName: h.actor.name,
        departmentId: h.task.project.departmentId,
        projectId: h.task.projectId,
        timestampIso: ts.isoTimestamp,
        dateIso: ts.isoDate,
      };
    }),
    ...milestoneHistories.map((mh) => ({
      id: `mh-${mh.id}`,
      source: 'MILESTONE' as const,
      action: mh.actionType,
      summary: `${mh.milestone.milestoneReference}: ${mh.previousMilestoneStatus} -> ${mh.newMilestoneStatus}`,
      entityLabel: `${mh.project.name} · ${mh.milestone.name}`,
      actorName: mh.actorName,
      departmentId: mh.project.departmentId,
      projectId: mh.projectId,
      timestampIso: mh.createdAt.toISOString(),
      dateIso: toIsoDateInTimezone(mh.createdAt, defaults.timezone),
    })),
    ...driveActivities.map((da) => ({
      id: `da-${da.id}`,
      source: 'CLIENT_DRIVE' as const,
      action: da.action,
      summary: da.client
        ? `${da.action} (${da.client.name})`
        : da.action,
      entityLabel: da.targetLabel,
      actorName: da.actor?.name ?? 'System',
      departmentId: null,
      projectId: null,
      timestampIso: da.createdAt.toISOString(),
      dateIso: toIsoDateInTimezone(da.createdAt, defaults.timezone),
    })),
  ];

  const hasHrPortalAccess = Boolean(
    user.isAdmin ||
      user.roleName === 'ADMIN' ||
      user.permissions.includes('hr.view')
  );
  const hasEmployeeAnalyticsAccess = Boolean(
    context.isMainAdmin ||
      context.grantedPermissions.includes('analytics.employee.view')
  );
  const canViewProjectsRoute = Boolean(
    user.isAdmin ||
      user.roleName === 'ADMIN' ||
      user.permissions.includes('projects.view')
  );

  return computeOperationsAnalytics({
    departments,
    employees: users.map((u) => ({
      id: u.id,
      name: u.name,
      employeeCode: u.employeeCode,
      roleTitle: u.roleTitle,
      departmentId: u.departmentId,
      departmentName: u.department.name,
      status: u.status,
      deletedAt: u.deletedAt,
      offboardedAt: u.offboardedAt,
    })),
    projects: projects.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      departmentId: p.departmentId,
      departmentName: p.department.name,
      status: p.status,
      deadline: p.deadline,
    })),
    tasks: rawTasks,
    milestones: milestones.map((m) => ({
      id: m.id,
      milestoneReference: m.milestoneReference,
      name: m.name,
      projectId: m.projectId,
      projectName: m.project.name,
      departmentId: m.project.departmentId,
      plannedCompletionDate: m.plannedCompletionDate,
      status: m.status,
    })),
    activities,
    dateRange,
    granularity,
    todayIso,
    hasFinancePortalAccess,
    hasHrPortalAccess,
    hasEmployeeAnalyticsAccess,
    canViewProjectsRoute,
    canExportReports: context.confidentialBoundaries.canExportReports,
    filters: { departmentId, projectId },
  });
}
