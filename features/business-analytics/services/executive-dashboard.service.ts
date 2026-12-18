import { measurePerf } from '@/lib/perf';
import { prisma } from '@/lib/prisma';
import { AuthError } from '@/lib/rbac';
import type {
  AnalyticsDateRange,
  AnalyticsPortalContextDTO,
  ClientOverviewDTO,
  EmployeeOverviewDTO,
  ExecutiveDashboardBundleDTO,
  ExecutiveKpiSummaryDTO,
  OperationalAlertsDTO,
  ProjectTaskOverviewDTO,
  RevenueTrendDTO,
} from '../types';
import {
  ANALYTICS_DATA_SOURCE_CATALOG,
  summarizeDataSourceStatuses,
} from './analytics-data-source.service';
import {
  loadAnalyticsOverviewFoundation,
  resolveAnalyticsWorkspaceDefaults,
  type AnalyticsWorkspaceDefaults,
} from './analytics-workspace.service';
import { checkUserFinancePortalAccess } from './revenue-collections-dataset.service';
import {
  aggregateFinanceMetrics,
  buildExecutiveKpiSummary,
  buildOperationalAlerts,
  buildRevenueTrendDTO,
  decimalToPaiseSafe,
  enumerateMonthKeys,
  resolveDomainAccessFlags,
  toIsoDateInTimezone,
  type ClientComputationResult,
  type RawCashEventRecord,
  type RawInstallmentRecord,
  type RawScheduleRecord,
} from './executive-calculations.service';
import { formatIsoMonthLabel } from '../utils/format-analytics';

const DAY_MS = 86_400_000;

function utcBufferedStart(isoDate: string): Date {
  return new Date(new Date(`${isoDate}T00:00:00.000Z`).getTime() - DAY_MS);
}

function utcBufferedEnd(isoDate: string): Date {
  return new Date(new Date(`${isoDate}T23:59:59.999Z`).getTime() + DAY_MS);
}

function resolveComparisonWindowBounds(dateRange: AnalyticsDateRange): {
  minIso: string;
  maxIso: string;
} {
  const minIso =
    dateRange.comparePreviousPeriod &&
    dateRange.previousStartDate &&
    dateRange.previousStartDate < dateRange.startDate
      ? dateRange.previousStartDate
      : dateRange.startDate;
  const maxIso =
    dateRange.comparePreviousPeriod &&
    dateRange.previousEndDate &&
    dateRange.previousEndDate > dateRange.endDate
      ? dateRange.previousEndDate
      : dateRange.endDate;
  return { minIso, maxIso };
}

export function assembleClientMetricsFromCounts(params: {
  archivedCount: number;
  baselineBeforeWindowCount: number;
  windowClients: Array<{ createdIsoDate: string }>;
  dateRange: AnalyticsDateRange;
}): ClientComputationResult {
  const {
    archivedCount,
    baselineBeforeWindowCount,
    windowClients,
    dateRange,
  } = params;
  const {
    startDate,
    endDate,
    comparePreviousPeriod,
    previousStartDate,
    previousEndDate,
  } = dateRange;

  let totalActiveClients = baselineBeforeWindowCount;
  let newClientsInPeriod = 0;
  let prevNewClientsInPeriod =
    comparePreviousPeriod && previousStartDate && previousEndDate ? 0 : null;
  let activeAtPeriodEnd = baselineBeforeWindowCount;
  let activeAtPrevEnd =
    comparePreviousPeriod && previousEndDate ? baselineBeforeWindowCount : null;
  let baselineBeforeStart = baselineBeforeWindowCount;

  const monthKeys = enumerateMonthKeys(startDate, endDate);
  const newByMonth = new Map<string, number>();
  for (const mk of monthKeys) newByMonth.set(mk, 0);

  for (const client of windowClients) {
    totalActiveClients += 1;
    if (client.createdIsoDate < startDate) baselineBeforeStart += 1;
    if (client.createdIsoDate <= endDate) activeAtPeriodEnd += 1;
    if (
      activeAtPrevEnd !== null &&
      previousEndDate &&
      client.createdIsoDate <= previousEndDate
    ) {
      activeAtPrevEnd += 1;
    }
    if (
      client.createdIsoDate >= startDate &&
      client.createdIsoDate <= endDate
    ) {
      newClientsInPeriod += 1;
      const mk = client.createdIsoDate.slice(0, 7);
      if (newByMonth.has(mk)) {
        newByMonth.set(mk, (newByMonth.get(mk) ?? 0) + 1);
      }
    }
    if (
      prevNewClientsInPeriod !== null &&
      previousStartDate &&
      previousEndDate &&
      client.createdIsoDate >= previousStartDate &&
      client.createdIsoDate <= previousEndDate
    ) {
      prevNewClientsInPeriod += 1;
    }
  }

  let runningCumulative = baselineBeforeStart;
  const acquisitionTrend = monthKeys.map((mk) => {
    const added = newByMonth.get(mk) ?? 0;
    runningCumulative += added;
    return {
      monthKey: mk,
      monthLabel: formatIsoMonthLabel(mk),
      newClients: added,
      cumulativeActiveClients: runningCumulative,
    };
  });

  return {
    dateRange,
    generatedAt: new Date().toISOString(),
    totalActiveClients,
    archivedClients: archivedCount,
    newClientsInPeriod,
    acquisitionTrend,
    activeAtPeriodEnd,
    activeAtPrevEnd,
    prevNewClientsInPeriod,
  };
}

export function assembleProjectTaskMetricsFromAggregates(params: {
  projectGroups: Array<{ status: string; count: number }>;
  taskGroups: Array<{ status: string; count: number }>;
  overdueTaskCount: number;
  completedInPeriodCount: number;
  milestoneGroups: Array<{ status: string; releaseState: string; count: number }>;
  delayedMilestoneCount: number;
  dateRange: AnalyticsDateRange;
}): ProjectTaskOverviewDTO {
  let active = 0;
  let planning = 0;
  let onHold = 0;
  let completed = 0;
  for (const g of params.projectGroups) {
    if (g.status === 'Active') active += g.count;
    else if (g.status === 'Planning') planning += g.count;
    else if (g.status === 'On Hold') onHold += g.count;
    else if (g.status === 'Completed') completed += g.count;
    else active += g.count;
  }
  const projTotal = active + planning + onHold + completed;
  const projPct = (count: number) =>
    projTotal > 0 ? Math.round((count / projTotal) * 1000) / 10 : 0;

  let completedTotal = 0;
  let pending = 0;
  let todoCount = 0;
  let inProgressCount = 0;
  let inReviewCount = 0;
  let blockedCount = 0;
  for (const g of params.taskGroups) {
    if (g.status === 'Completed') {
      completedTotal += g.count;
      continue;
    }
    pending += g.count;
    if (g.status === 'Todo') todoCount += g.count;
    else if (g.status === 'In Progress') inProgressCount += g.count;
    else if (g.status === 'In Review') inReviewCount += g.count;
    else if (g.status === 'Blocked') blockedCount += g.count;
  }
  const taskTotal = completedTotal + pending;
  const taskPct = (count: number) =>
    taskTotal > 0 ? Math.round((count / taskTotal) * 1000) / 10 : 0;

  let milestoneTotal = 0;
  let milestoneCompleted = 0;
  let milestoneBlocked = 0;
  for (const g of params.milestoneGroups) {
    milestoneTotal += g.count;
    if (g.status === 'COMPLETED' || g.releaseState === 'RELEASED') {
      milestoneCompleted += g.count;
      continue;
    }
    if (g.releaseState === 'BLOCKED' || g.status === 'ON_HOLD') {
      milestoneBlocked += g.count;
    }
  }

  return {
    dateRange: params.dateRange,
    generatedAt: new Date().toISOString(),
    projects: {
      total: projTotal,
      active,
      planning,
      onHold,
      completed,
      distribution: [
        { key: 'Active', label: 'Active', count: active, percent: projPct(active), tone: 'indigo' },
        { key: 'Planning', label: 'Planning', count: planning, percent: projPct(planning), tone: 'slate' },
        { key: 'On Hold', label: 'On Hold', count: onHold, percent: projPct(onHold), tone: 'amber' },
        { key: 'Completed', label: 'Completed', count: completed, percent: projPct(completed), tone: 'emerald' },
      ],
    },
    tasks: {
      total: taskTotal,
      pending,
      overdue: params.overdueTaskCount,
      completedInPeriod: params.completedInPeriodCount,
      completedTotal,
      completionRatePercent:
        taskTotal > 0 ? Math.round((completedTotal / taskTotal) * 1000) / 10 : null,
      distribution: [
        { key: 'Completed', label: 'Completed', count: completedTotal, percent: taskPct(completedTotal), tone: 'emerald' },
        { key: 'In Progress', label: 'In Progress', count: inProgressCount, percent: taskPct(inProgressCount), tone: 'indigo' },
        { key: 'In Review', label: 'In Review', count: inReviewCount, percent: taskPct(inReviewCount), tone: 'amber' },
        { key: 'Todo', label: 'Todo', count: todoCount, percent: taskPct(todoCount), tone: 'slate' },
        { key: 'Blocked', label: 'Blocked', count: blockedCount, percent: taskPct(blockedCount), tone: 'rose' },
      ],
    },
    milestones: {
      total: milestoneTotal,
      delayed: params.delayedMilestoneCount,
      completed: milestoneCompleted,
      blocked: milestoneBlocked,
    },
  };
}

export function assembleEmployeeMetricsFromGroupBy(params: {
  nonOffboardedGroups: Array<{ departmentId: string; status: string; count: number }>;
  offboardedCount: number;
  departmentNamesById: Map<string, string>;
  onboardingInProgressCount: number;
  activeOffboardingCount: number;
}): EmployeeOverviewDTO {
  let totalActiveEmployees = 0;
  let totalInactiveEmployees = params.offboardedCount;
  const deptCounts = new Map<string, { id: string; name: string; count: number }>();

  for (const g of params.nonOffboardedGroups) {
    if (g.status === 'ACTIVE') {
      totalActiveEmployees += g.count;
      const existing = deptCounts.get(g.departmentId) ?? {
        id: g.departmentId,
        name: params.departmentNamesById.get(g.departmentId) || 'Unassigned',
        count: 0,
      };
      existing.count += g.count;
      deptCounts.set(g.departmentId, existing);
    } else {
      totalInactiveEmployees += g.count;
    }
  }

  const byDepartment = Array.from(deptCounts.values())
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .map((item) => ({
      departmentId: item.id,
      departmentName: item.name,
      activeCount: item.count,
      percent:
        totalActiveEmployees > 0
          ? Math.round((item.count / totalActiveEmployees) * 1000) / 10
          : 0,
    }));

  return {
    generatedAt: new Date().toISOString(),
    totalActiveEmployees,
    totalInactiveEmployees,
    onboardingInProgressCount: params.onboardingInProgressCount,
    activeOffboardingCount: params.activeOffboardingCount,
    byDepartment,
  };
}

async function fetchFinanceMetricsForWorkspace(
  workspaceId: string,
  timezone: string,
  dateRange: AnalyticsDateRange,
  upcomingDueDays = 7
) {
  const todayIso = toIsoDateInTimezone(new Date(), timezone);
  const { minIso, maxIso } = resolveComparisonWindowBounds(dateRange);
  const bufStart = utcBufferedStart(minIso);
  const bufEnd = utcBufferedEnd(maxIso);
  const activeScheduleFilter = { status: { notIn: ['DRAFT', 'CANCELLED'] as string[] } };

  const [
    schedules,
    installments,
    manualVerifiedSums,
    gatewayCapturedSums,
    refundProcessedSums,
    pendingManualAgg,
    periodManualVerified,
    periodGatewayCaptured,
    periodRefundProcessed,
  ] = await Promise.all([
    prisma.paymentSchedule.findMany({
      where: { workspaceId, status: { notIn: ['DRAFT', 'CANCELLED'] } },
      select: {
        id: true,
        status: true,
        totalAmount: true,
        activatedAt: true,
        createdAt: true,
      },
    }),
    prisma.paymentInstallment.findMany({
      where: {
        workspaceId,
        status: { not: 'CANCELLED' },
        paymentSchedule: activeScheduleFilter,
      },
      select: {
        id: true,
        paymentScheduleId: true,
        amount: true,
        dueDate: true,
        status: true,
        paymentSchedule: { select: { status: true } },
      },
    }),
    prisma.manualPaymentRecord.groupBy({
      by: ['paymentInstallmentId'],
      where: { workspaceId, verificationStatus: 'VERIFIED' },
      _sum: { amount: true },
    }),
    prisma.paymentTransaction.groupBy({
      by: ['paymentInstallmentId'],
      where: { workspaceId, gatewayStatus: 'CAPTURED' },
      _sum: { amount: true },
    }),
    prisma.paymentRefund.groupBy({
      by: ['paymentInstallmentId'],
      where: { workspaceId, status: 'PROCESSED' },
      _sum: { amount: true },
    }),
    prisma.manualPaymentRecord.aggregate({
      where: {
        workspaceId,
        verificationStatus: 'PENDING_VERIFICATION',
        paymentSchedule: { status: { not: 'CANCELLED' } },
      },
      _count: { _all: true },
      _sum: { amount: true },
    }),
    prisma.manualPaymentRecord.findMany({
      where: {
        workspaceId,
        verificationStatus: 'VERIFIED',
        paymentDate: { gte: minIso, lte: maxIso },
      },
      select: {
        amount: true,
        paymentDate: true,
        paymentSchedule: { select: { status: true } },
      },
    }),
    prisma.paymentTransaction.findMany({
      where: {
        workspaceId,
        gatewayStatus: 'CAPTURED',
        OR: [
          { capturedAt: { gte: bufStart, lte: bufEnd } },
          { capturedAt: null, createdAt: { gte: bufStart, lte: bufEnd } },
        ],
      },
      select: {
        amount: true,
        capturedAt: true,
        createdAt: true,
        paymentSchedule: { select: { status: true } },
      },
    }),
    prisma.paymentRefund.findMany({
      where: {
        workspaceId,
        status: 'PROCESSED',
        OR: [
          { processedAt: { gte: bufStart, lte: bufEnd } },
          { processedAt: null, approvedAt: { gte: bufStart, lte: bufEnd } },
          { processedAt: null, approvedAt: null, createdAt: { gte: bufStart, lte: bufEnd } },
        ],
      },
      select: {
        amount: true,
        processedAt: true,
        approvedAt: true,
        createdAt: true,
        paymentSchedule: { select: { status: true } },
      },
    }),
  ]);

  const rawSchedules: RawScheduleRecord[] = schedules.map((sch) => ({
    id: sch.id,
    status: sch.status,
    totalAmountPaise: decimalToPaiseSafe(sch.totalAmount),
    bookedIsoDate: toIsoDateInTimezone(sch.activatedAt ?? sch.createdAt, timezone),
  }));

  const instManualVerified = new Map<string, number>(
    manualVerifiedSums.map((r) => [
      r.paymentInstallmentId,
      decimalToPaiseSafe(r._sum.amount),
    ])
  );
  const instGatewayCaptured = new Map<string, number>(
    gatewayCapturedSums.map((r) => [
      r.paymentInstallmentId,
      decimalToPaiseSafe(r._sum.amount),
    ])
  );
  const instRefundProcessed = new Map<string, number>(
    refundProcessedSums.map((r) => [
      r.paymentInstallmentId,
      decimalToPaiseSafe(r._sum.amount),
    ])
  );

  const cashEvents: RawCashEventRecord[] = [];
  const pendingCount = pendingManualAgg._count._all;
  const pendingSumPaise = decimalToPaiseSafe(pendingManualAgg._sum.amount);
  if (pendingCount > 0 || pendingSumPaise > 0) {
    cashEvents.push({
      kind: 'MANUAL_PENDING',
      scheduleStatus: 'ACTIVE',
      amountPaise: pendingSumPaise,
      occurredIsoDate: todayIso,
    });
  }

  for (const mp of periodManualVerified) {
    cashEvents.push({
      kind: 'MANUAL_VERIFIED',
      scheduleStatus: mp.paymentSchedule.status,
      amountPaise: decimalToPaiseSafe(mp.amount),
      occurredIsoDate: mp.paymentDate,
    });
  }
  for (const tx of periodGatewayCaptured) {
    cashEvents.push({
      kind: 'GATEWAY_CAPTURED',
      scheduleStatus: tx.paymentSchedule.status,
      amountPaise: decimalToPaiseSafe(tx.amount),
      occurredIsoDate: toIsoDateInTimezone(tx.capturedAt ?? tx.createdAt, timezone),
    });
  }
  for (const ref of periodRefundProcessed) {
    cashEvents.push({
      kind: 'REFUND_PROCESSED',
      scheduleStatus: ref.paymentSchedule.status,
      amountPaise: decimalToPaiseSafe(ref.amount),
      occurredIsoDate: toIsoDateInTimezone(
        ref.processedAt ?? ref.approvedAt ?? ref.createdAt,
        timezone
      ),
    });
  }

  const rawInstallments: RawInstallmentRecord[] = installments.map((inst) => ({
    id: inst.id,
    paymentScheduleId: inst.paymentScheduleId,
    scheduleStatus: inst.paymentSchedule.status,
    amountPaise: decimalToPaiseSafe(inst.amount),
    dueDate: inst.dueDate,
    status: inst.status,
    verifiedManualPaise: instManualVerified.get(inst.id) ?? 0,
    pendingManualPaise: 0,
    capturedGatewayPaise: instGatewayCaptured.get(inst.id) ?? 0,
    processedRefundsPaise: instRefundProcessed.get(inst.id) ?? 0,
  }));

  const aggregated = aggregateFinanceMetrics({
    schedules: rawSchedules,
    installments: rawInstallments,
    cashEvents,
    dateRange,
    todayIso,
    upcomingDueDays,
  });

  if (pendingCount > 1) {
    aggregated.pendingVerificationCount = pendingCount;
    const pendingItem = aggregated.collectionStatusBreakdown.find(
      (b) => b.key === 'pending_verification'
    );
    if (pendingItem) pendingItem.count = pendingCount;
  }

  return aggregated;
}

async function fetchClientMetricsForWorkspace(
  workspaceId: string,
  timezone: string,
  dateRange: AnalyticsDateRange
) {
  const { minIso } = resolveComparisonWindowBounds(dateRange);
  const bufStart = utcBufferedStart(minIso);

  const [archivedCount, baselineBeforeWindowCount, windowClients] =
    await Promise.all([
      prisma.driveClient.count({ where: { workspaceId, status: 'ARCHIVED' } }),
      prisma.driveClient.count({
        where: {
          workspaceId,
          status: { not: 'ARCHIVED' },
          createdAt: { lt: bufStart },
        },
      }),
      prisma.driveClient.findMany({
        where: {
          workspaceId,
          status: { not: 'ARCHIVED' },
          createdAt: { gte: bufStart },
        },
        select: { createdAt: true },
      }),
    ]);

  return assembleClientMetricsFromCounts({
    archivedCount,
    baselineBeforeWindowCount,
    windowClients: windowClients.map((c) => ({
      createdIsoDate: toIsoDateInTimezone(c.createdAt, timezone),
    })),
    dateRange,
  });
}

async function fetchProjectTaskMetricsForWorkspace(
  workspaceId: string,
  timezone: string,
  dateRange: AnalyticsDateRange
) {
  const todayIso = toIsoDateInTimezone(new Date(), timezone);
  const bufStart = utcBufferedStart(dateRange.startDate);
  const bufEnd = utcBufferedEnd(dateRange.endDate);

  const [
    projectGroups,
    taskGroups,
    overdueTaskCount,
    completedCandidates,
    milestoneGroups,
    delayedMilestoneCount,
  ] = await Promise.all([
    prisma.project.groupBy({
      by: ['status'],
      where: { department: { workspaceId } },
      _count: { _all: true },
    }),
    prisma.task.groupBy({
      by: ['status'],
      where: { project: { department: { workspaceId } } },
      _count: { _all: true },
    }),
    prisma.task.count({
      where: {
        project: { department: { workspaceId } },
        status: { not: 'Completed' },
        dueDate: { not: '', lt: todayIso },
      },
    }),
    prisma.task.findMany({
      where: {
        project: { department: { workspaceId } },
        status: 'Completed',
        completedAt: { gte: bufStart, lte: bufEnd },
      },
      select: { completedAt: true },
    }),
    prisma.projectMilestone.groupBy({
      by: ['status', 'releaseState'],
      where: { workspaceId },
      _count: { _all: true },
    }),
    prisma.projectMilestone.count({
      where: {
        workspaceId,
        status: { notIn: ['COMPLETED', 'CANCELLED'] },
        releaseState: { not: 'RELEASED' },
        plannedCompletionDate: { not: null, lt: todayIso },
      },
    }),
  ]);

  let completedInPeriodCount = 0;
  for (const t of completedCandidates) {
    if (!t.completedAt) continue;
    const iso = toIsoDateInTimezone(t.completedAt, timezone);
    if (iso >= dateRange.startDate && iso <= dateRange.endDate) {
      completedInPeriodCount += 1;
    }
  }

  return assembleProjectTaskMetricsFromAggregates({
    projectGroups: projectGroups.map((g) => ({
      status: g.status,
      count: g._count._all,
    })),
    taskGroups: taskGroups.map((g) => ({
      status: g.status,
      count: g._count._all,
    })),
    overdueTaskCount,
    completedInPeriodCount,
    milestoneGroups: milestoneGroups.map((g) => ({
      status: g.status,
      releaseState: g.releaseState,
      count: g._count._all,
    })),
    delayedMilestoneCount,
    dateRange,
  });
}

async function fetchEmployeeMetricsForWorkspace(
  workspaceId: string
): Promise<EmployeeOverviewDTO> {
  const [
    nonOffboardedGroups,
    offboardedCount,
    departments,
    onboardingInProgressCount,
    activeOffboardingCount,
  ] = await Promise.all([
    prisma.user.groupBy({
      by: ['departmentId', 'status'],
      where: { workspaceId, deletedAt: null, offboardedAt: null },
      _count: { _all: true },
    }),
    prisma.user.count({
      where: { workspaceId, deletedAt: null, offboardedAt: { not: null } },
    }),
    prisma.department.findMany({
      where: { workspaceId },
      select: { id: true, name: true },
    }),
    prisma.employeeOnboarding.count({
      where: { workspaceId, status: 'IN_PROGRESS' },
    }),
    prisma.offboardingCase.count({
      where: {
        workspaceId,
        status: { in: ['INITIATED', 'IN_PROGRESS', 'PENDING_APPROVAL'] },
      },
    }),
  ]);

  return assembleEmployeeMetricsFromGroupBy({
    nonOffboardedGroups: nonOffboardedGroups.map((g) => ({
      departmentId: g.departmentId,
      status: g.status,
      count: g._count._all,
    })),
    offboardedCount,
    departmentNamesById: new Map(departments.map((d) => [d.id, d.name])),
    onboardingInProgressCount,
    activeOffboardingCount,
  });
}

// ==========================================
// PUBLIC SERVICE QUERY FUNCTIONS
// ==========================================

async function resolveFinancePortalAccessFromContext(
  context: AnalyticsPortalContextDTO
): Promise<boolean> {
  if (context.isMainAdmin) return true;
  return checkUserFinancePortalAccess({
    id: context.userId,
    workspaceId: context.workspaceId,
    isAdmin: context.isMainAdmin,
    roleName: context.systemRole,
    status: 'ACTIVE',
  });
}

export async function queryExecutiveKpiSummary(
  context: AnalyticsPortalContextDTO,
  dateRange: AnalyticsDateRange,
  preloadedDefaults?: AnalyticsWorkspaceDefaults
): Promise<ExecutiveKpiSummaryDTO> {
  const [defaults, hasFinancePortalAccess] = await Promise.all([
    preloadedDefaults
      ? Promise.resolve(preloadedDefaults)
      : resolveAnalyticsWorkspaceDefaults(context.workspaceId),
    resolveFinancePortalAccessFromContext(context),
  ]);
  const access = resolveDomainAccessFlags(
    context.grantedPermissions,
    context.isMainAdmin,
    hasFinancePortalAccess
  );

  const [finance, clients, projectTask, employees] = await Promise.all([
    access.canReadFinance || access.canReadCollections
      ? fetchFinanceMetricsForWorkspace(
          context.workspaceId,
          defaults.timezone,
          dateRange
        )
      : Promise.resolve(null),
    access.canReadClients
      ? fetchClientMetricsForWorkspace(
          context.workspaceId,
          defaults.timezone,
          dateRange
        )
      : Promise.resolve(null),
    access.canReadOperations
      ? fetchProjectTaskMetricsForWorkspace(
          context.workspaceId,
          defaults.timezone,
          dateRange
        )
      : Promise.resolve(null),
    access.canReadEmployees
      ? fetchEmployeeMetricsForWorkspace(context.workspaceId)
      : Promise.resolve(null),
  ]);

  return buildExecutiveKpiSummary({
    dateRange,
    currency: defaults.defaultCurrency,
    access,
    grantedPermissions: context.grantedPermissions,
    finance,
    clients,
    projectTask,
    employees,
  });
}

export async function queryRevenueTrend(
  context: AnalyticsPortalContextDTO,
  dateRange: AnalyticsDateRange,
  preloadedDefaults?: AnalyticsWorkspaceDefaults
): Promise<RevenueTrendDTO> {
  const [defaults, hasFinancePortalAccess] = await Promise.all([
    preloadedDefaults
      ? Promise.resolve(preloadedDefaults)
      : resolveAnalyticsWorkspaceDefaults(context.workspaceId),
    resolveFinancePortalAccessFromContext(context),
  ]);
  const access = resolveDomainAccessFlags(
    context.grantedPermissions,
    context.isMainAdmin,
    hasFinancePortalAccess
  );
  if (!access.canReadFinance) {
    throw new AuthError(
      'Forbidden: Revenue trend requires Finance module authorization and analytics.revenue.view.',
      403
    );
  }
  const finance = await fetchFinanceMetricsForWorkspace(
    context.workspaceId,
    defaults.timezone,
    dateRange
  );
  return buildRevenueTrendDTO(dateRange, defaults.defaultCurrency, finance);
}

export async function queryClientOverview(
  context: AnalyticsPortalContextDTO,
  dateRange: AnalyticsDateRange
): Promise<ClientOverviewDTO> {
  const defaults = await resolveAnalyticsWorkspaceDefaults(context.workspaceId);
  const res = await fetchClientMetricsForWorkspace(
    context.workspaceId,
    defaults.timezone,
    dateRange
  );
  return {
    dateRange: res.dateRange,
    generatedAt: res.generatedAt,
    totalActiveClients: res.totalActiveClients,
    archivedClients: res.archivedClients,
    newClientsInPeriod: res.newClientsInPeriod,
    acquisitionTrend: res.acquisitionTrend,
  };
}

export async function queryProjectTaskOverview(
  context: AnalyticsPortalContextDTO,
  dateRange: AnalyticsDateRange
): Promise<ProjectTaskOverviewDTO> {
  const defaults = await resolveAnalyticsWorkspaceDefaults(context.workspaceId);
  return fetchProjectTaskMetricsForWorkspace(
    context.workspaceId,
    defaults.timezone,
    dateRange
  );
}

export async function queryEmployeeOverview(
  context: AnalyticsPortalContextDTO
): Promise<EmployeeOverviewDTO> {
  return fetchEmployeeMetricsForWorkspace(context.workspaceId);
}

export async function queryOperationalAlerts(
  context: AnalyticsPortalContextDTO,
  dateRange: AnalyticsDateRange,
  upcomingDueDays = 7,
  preloadedDefaults?: AnalyticsWorkspaceDefaults
): Promise<OperationalAlertsDTO> {
  const [defaults, hasFinancePortalAccess] = await Promise.all([
    preloadedDefaults
      ? Promise.resolve(preloadedDefaults)
      : resolveAnalyticsWorkspaceDefaults(context.workspaceId),
    resolveFinancePortalAccessFromContext(context),
  ]);
  const access = resolveDomainAccessFlags(
    context.grantedPermissions,
    context.isMainAdmin,
    hasFinancePortalAccess
  );

  const [finance, projectTask] = await Promise.all([
    access.canReadFinance || access.canReadCollections
      ? fetchFinanceMetricsForWorkspace(
          context.workspaceId,
          defaults.timezone,
          dateRange,
          upcomingDueDays
        )
      : Promise.resolve(null),
    access.canReadOperations
      ? fetchProjectTaskMetricsForWorkspace(
          context.workspaceId,
          defaults.timezone,
          dateRange
        )
      : Promise.resolve(null),
  ]);

  const integrationBooleans = [
    defaults.integrations.razorpayConfigured,
    defaults.integrations.whatsappConfigured,
    defaults.integrations.emailConfigured,
    defaults.integrations.googleDriveConfigured,
  ];
  const unconfiguredIntegrationsCount = integrationBooleans.filter(
    (b) => !b
  ).length;
  const unimplementedDomainsCount =
    summarizeDataSourceStatuses(ANALYTICS_DATA_SOURCE_CATALOG).NOT_IMPLEMENTED;

  return {
    generatedAt: new Date().toISOString(),
    alerts: buildOperationalAlerts({
      currency: defaults.defaultCurrency,
      access,
      grantedPermissions: context.grantedPermissions,
      finance,
      projectTask,
      unconfiguredIntegrationsCount,
      unimplementedDomainsCount,
    }),
  };
}

export async function queryExecutiveDashboardBundle(
  context: AnalyticsPortalContextDTO,
  dateRange: AnalyticsDateRange,
  upcomingDueDays = 7,
  preloadedDefaults?: AnalyticsWorkspaceDefaults
): Promise<ExecutiveDashboardBundleDTO> {
  return measurePerf(
    'ba:executiveDashboard',
    async () => {
      const [defaults, hasFinancePortalAccess] = await Promise.all([
    preloadedDefaults
      ? Promise.resolve(preloadedDefaults)
      : resolveAnalyticsWorkspaceDefaults(context.workspaceId),
    resolveFinancePortalAccessFromContext(context),
  ]);
  const access = resolveDomainAccessFlags(
    context.grantedPermissions,
    context.isMainAdmin,
    hasFinancePortalAccess
  );

  const [readiness, finance, clients, projectTask, employeeOverview] =
    await Promise.all([
      loadAnalyticsOverviewFoundation(context, {}, defaults),
      access.canReadFinance || access.canReadCollections
        ? fetchFinanceMetricsForWorkspace(
            context.workspaceId,
            defaults.timezone,
            dateRange,
            upcomingDueDays
          )
        : Promise.resolve(null),
      access.canReadClients
        ? fetchClientMetricsForWorkspace(
            context.workspaceId,
            defaults.timezone,
            dateRange
          )
        : Promise.resolve(null),
      access.canReadOperations
        ? fetchProjectTaskMetricsForWorkspace(
            context.workspaceId,
            defaults.timezone,
            dateRange
          )
        : Promise.resolve(null),
      access.canReadEmployees
        ? fetchEmployeeMetricsForWorkspace(context.workspaceId)
        : Promise.resolve(null),
    ]);

  const kpis = buildExecutiveKpiSummary({
    dateRange,
    currency: defaults.defaultCurrency,
    access,
    grantedPermissions: context.grantedPermissions,
    finance,
    clients,
    projectTask,
    employees: employeeOverview,
  });

  const revenueTrend =
    access.canReadFinance && finance
      ? buildRevenueTrendDTO(dateRange, defaults.defaultCurrency, finance)
      : null;

  const clientOverview: ClientOverviewDTO | null = clients
    ? {
        dateRange: clients.dateRange,
        generatedAt: clients.generatedAt,
        totalActiveClients: clients.totalActiveClients,
        archivedClients: clients.archivedClients,
        newClientsInPeriod: clients.newClientsInPeriod,
        acquisitionTrend: clients.acquisitionTrend,
      }
    : null;

  const unconfiguredIntegrationsCount = [
    defaults.integrations.razorpayConfigured,
    defaults.integrations.whatsappConfigured,
    defaults.integrations.emailConfigured,
    defaults.integrations.googleDriveConfigured,
  ].filter((b) => !b).length;

  const unimplementedDomainsCount =
    readiness.readiness.statusCounts.NOT_IMPLEMENTED;

  const alerts: OperationalAlertsDTO = {
    generatedAt: new Date().toISOString(),
    alerts: buildOperationalAlerts({
      currency: defaults.defaultCurrency,
      access,
      grantedPermissions: context.grantedPermissions,
      finance,
      projectTask,
      unconfiguredIntegrationsCount,
      unimplementedDomainsCount,
    }),
  };

  return {
    kpis,
    revenueTrend,
    clientOverview,
    projectTaskOverview: projectTask,
    employeeOverview,
    alerts,
    readiness,
  };
    },
    'dashboard',
    { route: '/analytics' }
  );
}
