import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/rbac';
import type {
  AnalyticsDateRange,
  AnalyticsPortalContextDTO,
  ServiceAnalyticsDTO,
} from '../types';
import { resolveAnalyticsWorkspaceDefaults } from './analytics-workspace.service';
import { toIsoDateInTimezone } from './executive-calculations.service';
import {
  checkUserFinancePortalAccess,
  loadClientOutstandingPaiseByClient,
} from './revenue-collections-dataset.service';
import {
  computeServiceDeliveryAnalytics,
  type RawServiceClientRow,
  type RawServiceMilestoneRow,
  type RawServiceProjectRow,
  type RawServiceTaskRow,
} from './service-delivery-calculations.service';

export async function queryServiceDeliveryAnalytics(params: {
  user: AuthUser;
  context: AnalyticsPortalContextDTO;
  dateRange: AnalyticsDateRange;
  clientId?: string;
  departmentId?: string;
}): Promise<ServiceAnalyticsDTO> {
  const { user, context, dateRange, clientId, departmentId } = params;
  const [defaults, hasFinancePortalAccess] = await Promise.all([
    resolveAnalyticsWorkspaceDefaults(context.workspaceId),
    checkUserFinancePortalAccess(user),
  ]);
  const todayIso = toIsoDateInTimezone(new Date(), defaults.timezone);

  const [
    projects,
    milestones,
    tasks,
    clients,
    schedules,
    contracts,
    milestoneHistories,
    financeDataset,
  ] = await Promise.all([
    prisma.project.findMany({
      where: { department: { workspaceId: context.workspaceId } },
      select: {
        id: true,
        code: true,
        name: true,
        departmentId: true,
        department: { select: { name: true } },
        status: true,
        startDate: true,
        deadline: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { name: 'asc' },
    }),
    prisma.projectMilestone.findMany({
      where: { workspaceId: context.workspaceId },
      select: {
        id: true,
        milestoneReference: true,
        name: true,
        projectId: true,
        project: { select: { code: true, name: true } },
        clientId: true,
        client: { select: { name: true } },
        sequenceNumber: true,
        plannedStartDate: true,
        plannedCompletionDate: true,
        status: true,
        releaseState: true,
        workCompleted: true,
        releasedAt: true,
        createdAt: true,
        updatedAt: true,
        installmentMappings: {
          select: {
            paymentInstallment: {
              select: { installmentReference: true },
            },
          },
        },
      },
      orderBy: [{ projectId: 'asc' }, { sequenceNumber: 'asc' }],
    }),
    prisma.task.findMany({
      where: { project: { department: { workspaceId: context.workspaceId } } },
      select: {
        projectId: true,
        status: true,
        dueDate: true,
        completedAt: true,
        updatedAt: true,
      },
    }),
    prisma.driveClient.findMany({
      where: { workspaceId: context.workspaceId },
      select: {
        id: true,
        name: true,
        code: true,
        status: true,
      },
      orderBy: { name: 'asc' },
    }),
    prisma.paymentSchedule.findMany({
      where: {
        workspaceId: context.workspaceId,
        projectId: { not: null },
        status: { not: 'CANCELLED' },
      },
      select: { clientId: true, projectId: true },
      distinct: ['clientId', 'projectId'],
    }),
    prisma.financeContract.findMany({
      where: {
        workspaceId: context.workspaceId,
        projectId: { not: null },
      },
      select: { clientId: true, projectId: true },
      distinct: ['clientId', 'projectId'],
    }),
    prisma.milestoneReleaseHistory.groupBy({
      by: ['projectId'],
      where: { workspaceId: context.workspaceId },
      _max: { createdAt: true },
    }),
    hasFinancePortalAccess
      ? loadClientOutstandingPaiseByClient(context.workspaceId)
      : Promise.resolve<Record<string, number>>({}),
  ]);

  const clientOutstandingPaise = financeDataset;

  const rawProjects: RawServiceProjectRow[] = projects.map((p) => ({
    id: p.id,
    code: p.code,
    name: p.name,
    departmentId: p.departmentId,
    departmentName: p.department.name,
    status: p.status,
    startDate: p.startDate,
    deadline: p.deadline,
    createdIsoDate: toIsoDateInTimezone(p.createdAt, defaults.timezone),
    updatedIsoDate: toIsoDateInTimezone(p.updatedAt, defaults.timezone),
  }));

  const rawMilestones: RawServiceMilestoneRow[] = milestones.map((m) => ({
    id: m.id,
    milestoneReference: m.milestoneReference,
    name: m.name,
    projectId: m.projectId,
    projectCode: m.project.code,
    projectName: m.project.name,
    clientId: m.clientId,
    clientName: m.client?.name ?? null,
    sequenceNumber: m.sequenceNumber,
    plannedStartDate: m.plannedStartDate,
    plannedCompletionDate: m.plannedCompletionDate,
    completedDateIso: m.releasedAt
      ? toIsoDateInTimezone(m.releasedAt, defaults.timezone)
      : m.status === 'COMPLETED' || m.workCompleted
        ? toIsoDateInTimezone(m.updatedAt, defaults.timezone)
        : null,
    status: m.status,
    releaseState: m.releaseState,
    workCompleted: m.workCompleted,
    createdIsoDate: toIsoDateInTimezone(m.createdAt, defaults.timezone),
    updatedIsoDate: toIsoDateInTimezone(m.updatedAt, defaults.timezone),
    installmentRefs: hasFinancePortalAccess
      ? m.installmentMappings.map((im) => im.paymentInstallment.installmentReference)
      : m.installmentMappings.map(() => 'RESTRICTED'),
  }));

  const rawTasks: RawServiceTaskRow[] = tasks.map((t, idx) => ({
    id: String(idx),
    projectId: t.projectId,
    status: t.status,
    dueDate: t.dueDate,
    createdIsoDate: '',
    completedIsoDate: t.completedAt
      ? toIsoDateInTimezone(t.completedAt, defaults.timezone)
      : null,
    updatedIsoDate: toIsoDateInTimezone(t.updatedAt, defaults.timezone),
  }));

  const rawClients: RawServiceClientRow[] = clients;

  const clientProjectLinks: Array<{ clientId: string; projectId: string }> = [
    ...schedules
      .filter((s): s is { clientId: string; projectId: string } => Boolean(s.projectId))
      .map((s) => ({ clientId: s.clientId, projectId: s.projectId })),
    ...contracts
      .filter((c): c is { clientId: string; projectId: string } => Boolean(c.projectId))
      .map((c) => ({ clientId: c.clientId, projectId: c.projectId })),
  ];

  const hasDriveClientsAccess = Boolean(
    user.isAdmin ||
      user.roleName === 'ADMIN' ||
      (user.permissions.includes('drive.portal.view') &&
        user.permissions.includes('drive.clients.manage'))
  );

  const canViewProjectsRoute = Boolean(
    user.isAdmin ||
      user.roleName === 'ADMIN' ||
      user.permissions.includes('projects.view')
  );

  return computeServiceDeliveryAnalytics({
    projects: rawProjects,
    milestones: rawMilestones,
    tasks: rawTasks,
    clients: rawClients,
    clientProjectLinks,
    clientOutstandingPaise,
    milestoneHistories: milestoneHistories
      .filter((h) => Boolean(h._max.createdAt))
      .map((h) => ({
        projectId: h.projectId,
        isoDate: toIsoDateInTimezone(h._max.createdAt!, defaults.timezone),
      })),
    dateRange,
    todayIso,
    currency: defaults.defaultCurrency,
    hasFinancePortalAccess,
    hasDriveClientsAccess,
    canViewProjectsRoute,
    canExportReports: context.confidentialBoundaries.canExportReports,
    filters: { clientId, departmentId },
  });
}
