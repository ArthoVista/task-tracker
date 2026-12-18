import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aggregateClientMetrics,
  aggregateEmployeeMetrics,
  aggregateProjectTaskMetrics,
  toIsoDateInTimezone,
} from '../services/executive-calculations.service';
import {
  assembleClientMetricsFromCounts,
  assembleEmployeeMetricsFromGroupBy,
  assembleProjectTaskMetricsFromAggregates,
} from '../services/executive-dashboard.service';
import { computeCollectionsAnalytics } from '../services/revenue-collections-calculations.service';
import { computeClientOutstandingFromGrouped } from '../services/revenue-collections-dataset.service';
import type { AnalyticsDateRange } from '../types';

const DATE_RANGE: AnalyticsDateRange = {
  preset: 'THIS_MONTH',
  startDate: '2026-12-01',
  endDate: '2026-12-31',
  timezone: 'Asia/Kolkata',
  comparePreviousPeriod: true,
  previousStartDate: '2026-11-01',
  previousEndDate: '2026-11-30',
};

test('BA Executive DB-aggregated helpers match full-scan calculations with 100% parity', () => {
  // 1. Client metrics parity (including clients created before window & archived clients)
  const rawClients = [
    { id: 'c1', status: 'ACTIVE', createdIsoDate: '2026-09-15' },
    { id: 'c2', status: 'ACTIVE', createdIsoDate: '2026-11-10' },
    { id: 'c3', status: 'ACTIVE', createdIsoDate: '2026-12-05' },
    { id: 'c4', status: 'ARCHIVED', createdIsoDate: '2026-12-08' },
  ];
  const fullClients = aggregateClientMetrics(rawClients, DATE_RANGE);
  const aggClients = assembleClientMetricsFromCounts({
    archivedCount: 1,
    baselineBeforeWindowCount: 1, // c1 created 2026-09-15 before Nov window
    windowClients: [
      { createdIsoDate: '2026-11-10' },
      { createdIsoDate: '2026-12-05' },
    ],
    dateRange: DATE_RANGE,
  });
  assert.equal(aggClients.totalActiveClients, fullClients.totalActiveClients);
  assert.equal(aggClients.archivedClients, fullClients.archivedClients);
  assert.equal(aggClients.newClientsInPeriod, fullClients.newClientsInPeriod);
  assert.equal(aggClients.activeAtPeriodEnd, fullClients.activeAtPeriodEnd);
  assert.equal(aggClients.activeAtPrevEnd, fullClients.activeAtPrevEnd);
  assert.equal(aggClients.prevNewClientsInPeriod, fullClients.prevNewClientsInPeriod);
  assert.deepEqual(aggClients.acquisitionTrend, fullClients.acquisitionTrend);

  // 2. Project, Task & Milestone metrics parity
  const todayIso = '2026-12-17';
  const rawProjects = [
    { id: 'p1', status: 'Active' },
    { id: 'p2', status: 'Planning' },
    { id: 'p3', status: 'On Hold' },
    { id: 'p4', status: 'Completed' },
    { id: 'p5', status: 'CustomStatus' },
  ];
  const rawTasks = [
    { id: 't1', status: 'Completed', dueDate: '2026-12-05', completedIsoDate: '2026-12-04' },
    { id: 't2', status: 'Completed', dueDate: '2026-11-10', completedIsoDate: '2026-11-09' },
    { id: 't3', status: 'Todo', dueDate: '2026-12-10', completedIsoDate: null },
    { id: 't4', status: 'In Progress', dueDate: '2026-12-25', completedIsoDate: null },
    { id: 't5', status: 'Blocked', dueDate: '2026-12-01', completedIsoDate: null },
  ];
  const rawMilestones = [
    { id: 'm1', status: 'COMPLETED', releaseState: 'RELEASED', plannedCompletionDate: '2026-12-01' },
    { id: 'm2', status: 'IN_PROGRESS', releaseState: 'BLOCKED', plannedCompletionDate: '2026-12-02' },
    { id: 'm3', status: 'CANCELLED', releaseState: 'PENDING', plannedCompletionDate: '2026-12-03' },
  ];
  const fullPT = aggregateProjectTaskMetrics({
    projects: rawProjects,
    tasks: rawTasks,
    milestones: rawMilestones,
    dateRange: DATE_RANGE,
    todayIso,
  });
  const aggPT = assembleProjectTaskMetricsFromAggregates({
    projectGroups: [
      { status: 'Active', count: 1 },
      { status: 'Planning', count: 1 },
      { status: 'On Hold', count: 1 },
      { status: 'Completed', count: 1 },
      { status: 'CustomStatus', count: 1 },
    ],
    taskGroups: [
      { status: 'Completed', count: 2 },
      { status: 'Todo', count: 1 },
      { status: 'In Progress', count: 1 },
      { status: 'Blocked', count: 1 },
    ],
    overdueTaskCount: 2,
    completedInPeriodCount: 1,
    milestoneGroups: [
      { status: 'COMPLETED', releaseState: 'RELEASED', count: 1 },
      { status: 'IN_PROGRESS', releaseState: 'BLOCKED', count: 1 },
      { status: 'CANCELLED', releaseState: 'PENDING', count: 1 },
    ],
    delayedMilestoneCount: 1,
    dateRange: DATE_RANGE,
  });
  assert.deepEqual(aggPT.projects, fullPT.projects);
  assert.deepEqual(aggPT.tasks, fullPT.tasks);
  assert.deepEqual(aggPT.milestones, fullPT.milestones);

  // 3. Employee headcount parity
  const fullEmp = aggregateEmployeeMetrics({
    employees: [
      { id: 'u1', status: 'ACTIVE', deletedAt: null, offboardedAt: null, departmentId: 'd1', departmentName: 'Sales' },
      { id: 'u2', status: 'ACTIVE', deletedAt: null, offboardedAt: null, departmentId: 'd1', departmentName: 'Sales' },
      { id: 'u3', status: 'INACTIVE', deletedAt: null, offboardedAt: null, departmentId: 'd2', departmentName: 'Ops' },
      { id: 'u4', status: 'ACTIVE', deletedAt: null, offboardedAt: new Date('2026-12-10'), departmentId: 'd2', departmentName: 'Ops' },
    ],
    onboardingInProgressCount: 2,
    activeOffboardingCount: 1,
  });
  const aggEmp = assembleEmployeeMetricsFromGroupBy({
    nonOffboardedGroups: [
      { departmentId: 'd1', status: 'ACTIVE', count: 2 },
      { departmentId: 'd2', status: 'INACTIVE', count: 1 },
    ],
    offboardedCount: 1,
    departmentNamesById: new Map([
      ['d1', 'Sales'],
      ['d2', 'Ops'],
    ]),
    onboardingInProgressCount: 2,
    activeOffboardingCount: 1,
  });
  assert.equal(aggEmp.totalActiveEmployees, fullEmp.totalActiveEmployees);
  assert.equal(aggEmp.totalInactiveEmployees, fullEmp.totalInactiveEmployees);
  assert.deepEqual(aggEmp.byDepartment, fullEmp.byDepartment);
});

test('computeClientOutstandingFromGrouped matches computeCollectionsAnalytics byClient outstandingPaise exactly', () => {
  const todayIso = toIsoDateInTimezone(new Date(), 'Asia/Kolkata');
  const dataset = {
    schedules: [
      {
        id: 's1',
        scheduleReference: 'SCH-1',
        clientId: 'c1',
        clientName: 'Alpha',
        clientCode: 'ALP',
        projectId: 'p1',
        projectCode: 'P1',
        projectName: 'Proj 1',
        projectStatus: 'Active',
        serviceName: 'SEO',
        status: 'ACTIVE',
        totalAmountPaise: 500_000,
        bookedIsoDate: '2026-12-01',
      },
      {
        id: 's-draft',
        scheduleReference: 'SCH-2',
        clientId: 'c1',
        clientName: 'Alpha',
        clientCode: 'ALP',
        projectId: 'p1',
        projectCode: 'P1',
        projectName: 'Proj 1',
        projectStatus: 'Active',
        serviceName: 'SEO',
        status: 'DRAFT',
        totalAmountPaise: 900_000,
        bookedIsoDate: '2026-12-02',
      },
    ],
    installments: [
      {
        id: 'i1',
        installmentReference: 'INS-1',
        paymentScheduleId: 's1',
        scheduleReference: 'SCH-1',
        scheduleStatus: 'ACTIVE',
        clientId: 'c1',
        clientName: 'Alpha',
        clientCode: 'ALP',
        projectId: 'p1',
        projectName: 'Proj 1',
        amountPaise: 200_000,
        dueDate: '2026-12-10',
        status: 'PARTIAL',
        activeDispute: false,
      },
      {
        id: 'i2',
        installmentReference: 'INS-2',
        paymentScheduleId: 's1',
        scheduleReference: 'SCH-1',
        scheduleStatus: 'ACTIVE',
        clientId: 'c1',
        clientName: 'Alpha',
        clientCode: 'ALP',
        projectId: 'p1',
        projectName: 'Proj 1',
        amountPaise: 300_000,
        dueDate: '2026-12-20',
        status: 'PENDING',
        activeDispute: false,
      },
      {
        id: 'i-cancelled',
        installmentReference: 'INS-3',
        paymentScheduleId: 's1',
        scheduleReference: 'SCH-1',
        scheduleStatus: 'ACTIVE',
        clientId: 'c1',
        clientName: 'Alpha',
        clientCode: 'ALP',
        projectId: 'p1',
        projectName: 'Proj 1',
        amountPaise: 100_000,
        dueDate: '2026-12-25',
        status: 'CANCELLED',
        activeDispute: false,
      },
    ],
    manualPayments: [
      {
        id: 'mp1',
        paymentInstallmentId: 'i1',
        paymentScheduleId: 's1',
        scheduleStatus: 'ACTIVE',
        clientId: 'c1',
        projectId: 'p1',
        paymentMethod: 'NEFT',
        amountPaise: 150_000,
        paymentDate: '2026-12-08',
        verificationStatus: 'VERIFIED',
      },
    ],
    gatewayTransactions: [
      {
        id: 'tx1',
        paymentInstallmentId: 'i2',
        paymentScheduleId: 's1',
        scheduleStatus: 'ACTIVE',
        clientId: 'c1',
        projectId: 'p1',
        paymentMethod: 'UPI',
        amountPaise: 50_000,
        gatewayStatus: 'CAPTURED',
        occurredIsoDate: '2026-12-12',
      },
    ],
    refunds: [
      {
        id: 'r1',
        refundReference: 'REF-1',
        paymentInstallmentId: 'i1',
        paymentScheduleId: 's1',
        scheduleReference: 'SCH-1',
        scheduleStatus: 'ACTIVE',
        clientId: 'c1',
        clientName: 'Alpha',
        projectId: 'p1',
        amountPaise: 25_000,
        status: 'PROCESSED',
        reason: 'Adjustment',
        requestedIsoDate: '2026-12-13',
        processedIsoDate: '2026-12-14',
      },
    ],
  };

  const fullCol = computeCollectionsAnalytics({
    dataset,
    dateRange: DATE_RANGE,
    todayIso,
    currency: 'INR',
    hasFinancePortalAccess: true,
    canExportReports: false,
  });

  const grouped = computeClientOutstandingFromGrouped({
    installments: [
      { id: 'i1', clientId: 'c1', amountPaise: 200_000 },
      { id: 'i2', clientId: 'c1', amountPaise: 300_000 },
    ],
    verifiedManualByInst: new Map([['i1', 150_000]]),
    capturedGatewayByInst: new Map([['i2', 50_000]]),
    processedRefundsByInst: new Map([['i1', 25_000]]),
  });

  assert.equal(grouped['c1'], fullCol.byClient[0].outstandingPaise);
  assert.equal(grouped['c1'], 325_000);
});
