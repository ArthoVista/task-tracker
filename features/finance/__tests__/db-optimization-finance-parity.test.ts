import test from 'node:test';
import assert from 'node:assert/strict';

import { prisma } from '@/lib/prisma';
import {
  computeFinanceOverviewInstallmentRollup,
  loadFinanceOverviewData,
} from '../services/finance-dashboard.service';
import {
  assignInstallmentCollectionEmployee,
  loadCollectionsDashboard,
} from '../services/collection.service';
import {
  loadReconciliationData,
  runPaymentReconciliationScan,
} from '../services/reconciliation.service';
import {
  initializeRecommendedReminderRules,
  listRemindersData,
  planScheduledReminderCandidates,
  runReminderSchedulerBatch,
} from '../services/reminder-scheduler.service';
import type { FinanceAccessContextDTO, FinanceProfileDTO } from '../types';
import type { AuthUser } from '@/lib/rbac';

type RestoreFn = () => void;

function patchMethod<T extends object, K extends keyof T>(
  obj: T,
  key: K,
  replacement: unknown
): RestoreFn {
  const original = obj[key];
  Object.defineProperty(obj, key, {
    value: replacement,
    configurable: true,
    writable: true,
  });
  return () => {
    Object.defineProperty(obj, key, {
      value: original,
      configurable: true,
      writable: true,
    });
  };
}

function runRestores(restores: RestoreFn[]): void {
  while (restores.length > 0) {
    restores.pop()?.();
  }
}

const ADMIN_CONTEXT = {
  userId: 'usr-admin',
  userName: 'Finance Admin',
  userEmail: 'admin@arthovista.com',
  userInitials: 'FA',
  avatarColor: '#000',
  systemRole: 'ADMIN',
  isMainAdmin: true,
  workspaceId: 'ws-fin',
  workspaceName: 'ArthoVista',
  effectiveRole: 'ADMIN_OVERSIGHT',
  explicitFinanceRole: 'FINANCE_ADMIN',
  accessSource: 'ADMIN_OVERSIGHT',
  capabilities: [
    'finance.overview.view',
    'finance.collections.view',
    'finance.collections.assign',
    'finance.reminders.view',
    'finance.reminders.configure',
    'finance.reconciliation.resolve',
  ],
} as unknown as FinanceAccessContextDTO;

const PROFILE_FIXTURE: FinanceProfileDTO = {
  id: 'prof-1',
  workspaceId: 'ws-fin',
  legalBusinessName: 'ArthoVista',
  defaultCurrency: 'INR',
  currencyFormat: 'en-IN',
  timezone: 'Asia/Kolkata',
  dateFormat: 'DD MMM YYYY',
  fiscalYearStartMonth: 4,
  supportedMethods: ['UPI', 'BANK_TRANSFER', 'CARD', 'RAZORPAY_LINK'],
  razorpayStatus: 'NOT_CONFIGURED',
  razorpayStatusLabel: 'Not Configured',
  remindersEnabled: true,
  defaultPaymentTerms: 'Net 15',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const ACTOR_FIXTURE = {
  id: 'usr-admin',
  email: 'admin@arthovista.com',
  name: 'Finance Admin',
  roleName: 'ADMIN',
  workspaceId: 'ws-fin',
  isAdmin: true,
  departmentId: 'dept-1',
  tokenVersion: 1,
} as unknown as AuthUser;

test('computeFinanceOverviewInstallmentRollup preserves exact paise calculations and net-paid clamping', () => {
  const rollup = computeFinanceOverviewInstallmentRollup(
    [
      // Installment 1: 10,000.00 due 2026-12-01 (overdue), 4,000 manual verified + 1,000 captured - 500 refund = 4,500 paid -> 5,500 overdue
      {
        id: 'i-1',
        amount: '10000.00',
        dueDate: '2026-12-01',
        scheduleStatus: 'PARTIALLY_PAID',
        verifiedManualPaise: 400000,
        pendingManualPaise: 50000,
        verifiedGatewayPaise: 100000,
        processedRefundsPaise: 50000,
      },
      // Installment 2: 5,000.00 due today 2026-12-17, 0 paid -> upcoming/due + dueToday
      {
        id: 'i-2',
        amount: '5000.00',
        dueDate: '2026-12-17',
        scheduleStatus: 'ACTIVE',
        verifiedManualPaise: 0,
        pendingManualPaise: 0,
        verifiedGatewayPaise: 0,
        processedRefundsPaise: 0,
      },
      // Installment 3: 2,500.00 due in 5 days 2026-12-22, net paid refund exceeds paid -> clamped at 0
      {
        id: 'i-3',
        amount: '2500.00',
        dueDate: '2026-12-22',
        scheduleStatus: 'ACTIVE',
        verifiedManualPaise: 0,
        pendingManualPaise: 0,
        verifiedGatewayPaise: 10000,
        processedRefundsPaise: 30000,
      },
    ],
    '2026-12-17'
  );

  assert.equal(rollup.manualReceivedPaise, 400000);
  assert.equal(rollup.totalReceivedPaise, 450000); // 450000 + 0 + max(0, -20000)
  assert.equal(rollup.overdueCount, 1);
  assert.equal(rollup.overduePaise, 550000);
  assert.equal(rollup.partiallyPaidCount, 1);
  assert.equal(rollup.partiallyPaidRemainingPaise, 550000);
  assert.equal(rollup.dueTodayCount, 1);
  assert.equal(rollup.dueNext7DaysCount, 2); // i-2 + i-3
  assert.equal(rollup.upcomingCount, 2);
  assert.equal(rollup.upcomingPaise, 750000);
});

test('loadFinanceOverviewData uses bounded take:5 schedules, SQL aggregates, and workspace-isolated auditLog filter', async () => {
  const restores: RestoreFn[] = [];
  let capturedScheduleArgs: Record<string, unknown> | undefined;
  let capturedAuditArgs: Record<string, unknown> | undefined;

  try {
    restores.push(
      patchMethod(prisma.financeProfile, 'findUnique', async () => ({
        id: 'prof-1',
        workspaceId: 'ws-fin',
        legalBusinessName: 'ArthoVista',
        defaultCurrency: 'INR',
        currencyFormat: 'en-IN',
        timezone: 'Asia/Kolkata',
        dateFormat: 'DD MMM YYYY',
        fiscalYearStartMonth: 4,
        supportedMethodsJson: '["UPI","BANK_TRANSFER"]',
        razorpayStatus: 'NOT_CONFIGURED',
        remindersEnabled: true,
        defaultPaymentTerms: 'Net 15',
        updatedAt: new Date(PROFILE_FIXTURE.updatedAt),
      })),
      patchMethod(prisma.financeModuleAccess, 'count', async () => 3),
      patchMethod(prisma.manualPaymentRecord, 'count', async () => 1),
      patchMethod(prisma.paymentSchedule, 'aggregate', async () => ({
        _count: { _all: 2 },
        _sum: { totalAmount: '15000.00' },
      })),
      patchMethod(
        prisma.paymentSchedule,
        'findMany',
        async (args: Record<string, unknown>) => {
          capturedScheduleArgs = args;
          return [];
        }
      ),
      patchMethod(prisma.paymentInstallment, 'findMany', async () => [
        {
          id: 'inst-1',
          amount: '15000.00',
          dueDate: '2026-12-20',
          paymentSchedule: { status: 'ACTIVE' },
        },
      ]),
      patchMethod(prisma.manualPaymentRecord, 'groupBy', async () => [
        {
          paymentInstallmentId: 'inst-1',
          verificationStatus: 'VERIFIED',
          _sum: { amount: '5000.00' },
        },
      ]),
      patchMethod(prisma.paymentTransaction, 'groupBy', async () => [
        {
          paymentInstallmentId: 'inst-1',
          _sum: { amount: '2500.00' },
        },
      ]),
      patchMethod(prisma.paymentRefund, 'groupBy', async (args: { by: string[] }) => {
        if (args.by.includes('paymentInstallmentId')) {
          return [
            {
              paymentInstallmentId: 'inst-1',
              _sum: { amount: '500.00' },
            },
          ];
        }
        return [
          { status: 'PROCESSED', _count: { _all: 1 }, _sum: { amount: '500.00' } },
          { status: 'REQUESTED', _count: { _all: 2 }, _sum: { amount: '100.00' } },
        ];
      }),
      patchMethod(prisma.paymentTransaction, 'aggregate', async () => ({
        _sum: { amount: '2500.00' },
      })),
      patchMethod(prisma.paymentTransaction, 'count', async () => 1),
      patchMethod(prisma.financePaymentLink, 'groupBy', async () => [
        { status: 'CREATED', _count: { _all: 4 } },
        { status: 'EXPIRED', _count: { _all: 2 } },
      ]),
      patchMethod(prisma.paymentReconciliationIssue, 'count', async () => 3),
      patchMethod(prisma.projectMilestone, 'groupBy', async () => [
        { status: 'PAYMENT_PENDING', releaseState: 'BLOCKED', _count: { _all: 2 } },
        { status: 'ACTIVE', releaseState: 'RELEASED', _count: { _all: 5 } },
      ]),
      patchMethod(prisma.financeReminderJob, 'groupBy', async () => [
        { status: 'DELIVERED', _count: { _all: 7 } },
        { status: 'FAILED', _count: { _all: 1 } },
      ]),
      patchMethod(prisma.financeContract, 'groupBy', async () => [
        { status: 'ACTIVE', _count: { _all: 2 }, _sum: { contractValue: '15000.00' } },
        { status: 'PENDING_REVIEW', _count: { _all: 1 }, _sum: { contractValue: '2000.00' } },
      ]),
      patchMethod(prisma.financeContract, 'findMany', async () => [
        {
          contractValue: '14000.00',
          currency: 'INR',
          paymentSchedule: { totalAmount: '15000.00', currency: 'INR' },
        },
      ]),
      patchMethod(
        prisma.auditLog,
        'findMany',
        async (args: Record<string, unknown>) => {
          capturedAuditArgs = args;
          return [];
        }
      )
    );

    const overview = await loadFinanceOverviewData(ADMIN_CONTEXT);

    assert.equal(capturedScheduleArgs?.take, 5);
    assert.deepEqual((capturedAuditArgs?.where as Record<string, unknown>)?.OR, [
      { actor: { workspaceId: 'ws-fin' } },
    ]);
    assert.equal(overview.milestoneMetrics.total, 7);
    assert.equal(overview.milestoneMetrics.paymentPending, 2);
    assert.equal(overview.milestoneMetrics.released, 5);
    assert.equal(overview.collectionMetrics?.remindersSentCount, 7);
    assert.equal(overview.collectionMetrics?.remindersFailedCount, 1);
    assert.equal(overview.contractMetrics?.totalContracts, 3);
    assert.equal(overview.contractMetrics?.activeContractsCount, 2);
    assert.equal(overview.contractMetrics?.mismatchCount, 1);
    assert.equal(
      overview.summaryCards.find((c) => c.key === 'amount_received')?.valueDisplay.includes('7,000'),
      true
    );
  } finally {
    runRestores(restores);
  }
});

test('loadCollectionsDashboard uses SQL groupBy/aggregate, hydrates links/jobs only for current page, and assignInstallmentCollectionEmployee enforces workspaceId', async () => {
  const restores: RestoreFn[] = [];
  let linkWhere: Record<string, unknown> | undefined;
  let assigneeWhere: Record<string, unknown> | undefined;

  try {
    restores.push(
      patchMethod(prisma.paymentInstallment, 'findMany', async () => [
        {
          id: 'inst-a',
          installmentReference: 'INS-001',
          name: 'Phase 1',
          sequenceNumber: 1,
          amount: '1000.00',
          dueDate: '2026-12-01',
          collectionAssigneeId: null,
          activeDispute: false,
          disputeNotes: '',
          paymentSchedule: {
            id: 'sch-1',
            scheduleReference: 'SCH-001',
            status: 'ACTIVE',
            currency: 'INR',
            projectId: null,
            project: null,
            assignedEmployeeId: null,
            assignedEmployee: null,
          },
          collectionAssignee: null,
          client: {
            id: 'cli-1',
            name: 'Acme',
            code: 'ACM',
            contactEmail: 'acme@test.com',
            phone: '9999999999',
            communicationPref: null,
          },
        },
        {
          id: 'inst-b',
          installmentReference: 'INS-002',
          name: 'Phase 2',
          sequenceNumber: 2,
          amount: '2000.00',
          dueDate: '2026-12-30',
          collectionAssigneeId: null,
          activeDispute: false,
          disputeNotes: '',
          paymentSchedule: {
            id: 'sch-1',
            scheduleReference: 'SCH-001',
            status: 'ACTIVE',
            currency: 'INR',
            projectId: null,
            project: null,
            assignedEmployeeId: null,
            assignedEmployee: null,
          },
          collectionAssignee: null,
          client: {
            id: 'cli-1',
            name: 'Acme',
            code: 'ACM',
            contactEmail: 'acme@test.com',
            phone: '9999999999',
            communicationPref: null,
          },
        },
      ]),
      patchMethod(prisma.manualPaymentRecord, 'groupBy', async () => [
        {
          paymentInstallmentId: 'inst-a',
          verificationStatus: 'VERIFIED',
          _sum: { amount: '250.00' },
        },
      ]),
      patchMethod(prisma.paymentTransaction, 'groupBy', async () => []),
      patchMethod(prisma.paymentRefund, 'groupBy', async () => []),
      patchMethod(prisma.financeReminderJob, 'groupBy', async (args: { by: string[] }) => {
        if (args.by.includes('paymentInstallmentId')) {
          return [{ paymentInstallmentId: 'inst-b', _count: { _all: 3 } }];
        }
        return [{ status: 'DELIVERED', _count: { _all: 3 } }];
      }),
      patchMethod(prisma.manualPaymentRecord, 'aggregate', async () => ({
        _sum: { amount: '500.00' },
      })),
      patchMethod(prisma.paymentTransaction, 'aggregate', async () => ({
        _sum: { amount: '1000.00' },
      })),
      patchMethod(prisma.paymentRefund, 'aggregate', async () => ({
        _sum: { amount: '100.00' },
      })),
      patchMethod(prisma.driveClient, 'findMany', async () => []),
      patchMethod(prisma.user, 'findMany', async () => []),
      patchMethod(
        prisma.financePaymentLink,
        'findMany',
        async (args: { where: Record<string, unknown> }) => {
          linkWhere = args.where;
          return [];
        }
      ),
      patchMethod(prisma.financeReminderJob, 'findMany', async () => [
        {
          paymentInstallmentId: 'inst-b',
          status: 'DELIVERED',
          dispatchedAt: new Date('2026-12-16T10:00:00Z'),
          createdAt: new Date('2026-12-16T09:59:00Z'),
        },
      ]),
      // Cross-workspace assignee guard test
      patchMethod(prisma.paymentInstallment, 'findFirst', async () => ({
        id: 'inst-a',
        clientId: 'cli-1',
        paymentScheduleId: 'sch-1',
        installmentReference: 'INS-001',
        client: { id: 'cli-1', name: 'Acme' },
      })),
      patchMethod(
        prisma.user,
        'findFirst',
        async (args: { where: Record<string, unknown> }) => {
          assigneeWhere = args.where;
          return null;
        }
      )
    );

    const dash = await loadCollectionsDashboard(ADMIN_CONTEXT, PROFILE_FIXTURE, {
      workspaceId: 'ws-fin',
      bucket: 'ALL',
      paymentStatus: 'ALL',
      clientId: 'ALL',
      assignedEmployeeId: 'ALL',
      search: '',
      dueFrom: '',
      dueTo: '',
      sortBy: 'DUE_DATE_ASC',
      page: 2,
      pageSize: 1,
    });

    assert.equal(dash.totalCount, 2);
    assert.equal(dash.items.length, 1);
    assert.equal(dash.items[0]?.installmentId, 'inst-b');
    assert.equal(dash.items[0]?.totalRemindersSent, 3);
    assert.equal(dash.metrics.totalOutstandingPaise, 275000); // 750 + 2000 = 2750.00
    assert.equal(dash.metrics.collectedThisMonthPaise, 140000); // 500 + 1000 - 100
    assert.deepEqual(linkWhere?.paymentInstallmentId, { in: ['inst-b'] });

    await assert.rejects(
      () =>
        assignInstallmentCollectionEmployee(ACTOR_FIXTURE, ADMIN_CONTEXT, {
          workspaceId: 'ws-fin',
          installmentId: 'inst-a',
          employeeId: 'other-ws-user',
          notes: 'reassign',
        }),
      /workspace/i
    );
    assert.equal(assigneeWhere?.workspaceId, 'ws-fin');
    assert.equal(assigneeWhere?.deletedAt, null);
  } finally {
    runRestores(restores);
  }
});

test('planScheduledReminderCandidates & runReminderSchedulerBatch respect quiet hours, maxOccurrences, optedOut, and batch insert', async () => {
  // 1) Pure planner checks maxOccurrences & opt-out
  const planned = planScheduledReminderCandidates({
    rules: [
      {
        id: 'r-rec',
        name: 'Weekly overdue',
        triggerType: 'RECURRING_OVERDUE',
        dayOffset: 1,
        repeatIntervalDays: 7,
        maxOccurrences: 2,
        channelsJson: '["EMAIL","WHATSAPP"]',
      },
    ],
    installments: [
      {
        id: 'i-eligible',
        clientId: 'c1',
        paymentScheduleId: 's1',
        amountStr: '1000.00',
        dueDate: '2026-12-09', // 8 days overdue -> 1 + 7 = occIndex 2 (within maxOccurrences 2)
        scheduleStatus: 'ACTIVE',
        currency: 'INR',
        optedOut: false,
        communicationRestrictionReason: null,
        manualPaidPaise: 20000,
        gatewayPaidPaise: 0,
        refundedPaise: 0,
      },
      {
        id: 'i-optout',
        clientId: 'c2',
        paymentScheduleId: 's1',
        amountStr: '1000.00',
        dueDate: '2026-12-09',
        scheduleStatus: 'ACTIVE',
        currency: 'INR',
        optedOut: true,
        communicationRestrictionReason: null,
        manualPaidPaise: 0,
        gatewayPaidPaise: 0,
        refundedPaise: 0,
      },
      {
        id: 'i-capped',
        clientId: 'c3',
        paymentScheduleId: 's1',
        amountStr: '1000.00',
        dueDate: '2026-12-02', // 15 days overdue -> 1 + 14 -> occIndex 3 (> maxOccurrences 2)
        scheduleStatus: 'ACTIVE',
        currency: 'INR',
        optedOut: false,
        communicationRestrictionReason: null,
        manualPaidPaise: 0,
        gatewayPaidPaise: 0,
        refundedPaise: 0,
      },
    ],
    todayIso: '2026-12-17',
  });

  assert.equal(planned.length, 2); // EMAIL + WHATSAPP for i-eligible only
  assert.equal(planned[0]?.outstandingSnapshotPaise, 80000);
  assert.equal(planned[0]?.occurrenceKey, 'RULE:r-rec:REC:2:DUE:2026-12-09');

  // 2) listRemindersData & initializeRecommendedReminderRules & runReminderSchedulerBatch
  const restores: RestoreFn[] = [];
  let listJobArgs: Record<string, unknown> | undefined;
  let createManyRulesCount = 0;
  let globalRefWhere: Record<string, unknown> | undefined;
  let createdJobsBatchLen = 0;
  let createdActivitiesLen = 0;

  try {
    restores.push(
      patchMethod(prisma.financeReminderSettings, 'findUnique', async () => ({
        id: 'set-1',
        workspaceId: 'ws-fin',
        isEnabled: true,
        timezone: 'UTC',
        quietHoursEnabled: true,
        quietHoursStart: '00:00',
        quietHoursEnd: '23:59', // always quiet -> defer without dispatch
        defaultChannelsJson: '["EMAIL"]',
        maxAttemptsPerJob: 3,
        retryIntervalMinutes: 60,
        attachPaymentLink: false,
        defaultWhatsappTemplateName: '',
        defaultWhatsappTemplateLanguage: 'en',
        whatsappTemplateApprovalStatus: 'NOT_SUBMITTED',
        financeSupportEmail: '',
        financeSupportPhone: '',
        schedulerBatchSize: 20,
        lastSchedulerRunAt: null,
        lastSchedulerRunStatus: 'IDLE',
        lastSchedulerRunSummary: '',
        updatedAt: new Date('2026-12-17T00:00:00Z'),
      })),
      patchMethod(prisma.financeReminderRule, 'findMany', async () => []),
      patchMethod(prisma.financeReminderRule, 'count', async () => 0),
      patchMethod(
        prisma.financeReminderRule,
        'createMany',
        async (args: { data: unknown[] }) => {
          createManyRulesCount = args.data.length;
          return { count: args.data.length };
        }
      ),
      patchMethod(prisma.auditLog, 'create', async () => ({ id: 'aud-1' })),
      patchMethod(prisma.financeReminderJob, 'count', async () => 55),
      patchMethod(
        prisma.financeReminderJob,
        'findMany',
        async (args: Record<string, unknown>) => {
          if ('take' in args && 'skip' in args) {
            listJobArgs = args;
            return [];
          }
          if ('take' in args) {
            // dueJobs for quiet hours deferral check
            return [{ id: 'due-1' }, { id: 'due-2' }];
          }
          return [];
        }
      )
    );

    const rulesInit = await initializeRecommendedReminderRules(
      ACTOR_FIXTURE,
      ADMIN_CONTEXT
    );
    assert.equal(rulesInit.createdCount, createManyRulesCount);
    assert.ok(createManyRulesCount >= 4);

    const listed = await listRemindersData(ADMIN_CONTEXT, PROFILE_FIXTURE, {
      workspaceId: 'ws-fin',
      status: 'ALL',
      channel: 'EMAIL',
      search: 'Acme',
      page: 3,
      pageSize: 10,
    });
    assert.equal(listed.totalJobsCount, 55);
    assert.equal(listJobArgs?.skip, 20);
    assert.equal(listJobArgs?.take, 10);
    assert.ok((listJobArgs?.where as Record<string, unknown>)?.OR);

    // Run scheduler batch with rules + installments (transaction batch insert + quiet deferral)
    runRestores(restores);
    restores.push(
      patchMethod(prisma.financeReminderSettings, 'findUnique', async () => ({
        id: 'set-1',
        workspaceId: 'ws-fin',
        isEnabled: true,
        timezone: 'UTC',
        quietHoursEnabled: true,
        quietHoursStart: '00:00',
        quietHoursEnd: '23:59',
        defaultChannelsJson: '["EMAIL"]',
        maxAttemptsPerJob: 3,
        retryIntervalMinutes: 60,
        attachPaymentLink: false,
        defaultWhatsappTemplateName: '',
        defaultWhatsappTemplateLanguage: 'en',
        whatsappTemplateApprovalStatus: 'NOT_SUBMITTED',
        financeSupportEmail: '',
        financeSupportPhone: '',
        schedulerBatchSize: 20,
        lastSchedulerRunAt: null,
        lastSchedulerRunStatus: 'IDLE',
        lastSchedulerRunSummary: '',
        updatedAt: new Date('2026-12-17T00:00:00Z'),
      })),
      patchMethod(prisma.financeReminderRule, 'findMany', async () => [
        {
          id: 'rule-1',
          name: 'On Due',
          triggerType: 'ON_DUE',
          dayOffset: 0,
          repeatIntervalDays: null,
          maxOccurrences: 1,
          channelsJson: '["EMAIL","WHATSAPP"]',
        },
      ]),
      patchMethod(prisma.paymentInstallment, 'findMany', async () => {
        const todayIso = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'UTC',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(new Date());
        return [
          {
            id: 'inst-today',
            clientId: 'cli-1',
            paymentScheduleId: 'sch-1',
            amount: '500.00',
            dueDate: todayIso,
            paymentSchedule: { status: 'ACTIVE', currency: 'INR' },
            client: { communicationPref: null },
          },
        ];
      }),
      patchMethod(prisma.manualPaymentRecord, 'groupBy', async () => []),
      patchMethod(prisma.paymentTransaction, 'groupBy', async () => []),
      patchMethod(prisma.paymentRefund, 'groupBy', async () => []),
      patchMethod(
        prisma.financeReminderJob,
        'findMany',
        async (args: Record<string, unknown>) => {
          if ('take' in args) {
            return [{ id: 'due-q1' }, { id: 'due-q2' }];
          }
          // Pre-existing duplicate EMAIL job
          return [
            {
              paymentInstallmentId: 'inst-today',
              occurrenceKey: (
                args.where as { occurrenceKey: { in: string[] } }
              ).occurrenceKey.in[0],
              channel: 'EMAIL',
            },
          ];
        }
      ),
      patchMethod(
        prisma,
        '$transaction',
        async (fn: (tx: unknown) => Promise<number>) =>
          fn({
            financeReminderJob: {
              findFirst: async (args: { where: Record<string, unknown> }) => {
                globalRefWhere = args.where;
                return { jobReference: 'REM-2026-00009' };
              },
              createManyAndReturn: async (args: { data: unknown[] }) => {
                createdJobsBatchLen = args.data.length;
                return args.data.map((_, idx) => ({
                  id: `job-${idx + 1}`,
                  clientId: 'cli-1',
                  paymentScheduleId: 'sch-1',
                  paymentInstallmentId: 'inst-today',
                  channel: 'WHATSAPP',
                  ruleId: 'rule-1',
                }));
              },
            },
            financeCollectionActivity: {
              createMany: async (args: { data: unknown[] }) => {
                createdActivitiesLen = args.data.length;
                return { count: args.data.length };
              },
            },
          })
      ),
      patchMethod(prisma.financeReminderSettings, 'update', async () => ({}))
    );

    const batchRes = await runReminderSchedulerBatch({
      workspaceId: 'ws-fin',
      actor: {
        id: 'usr-admin',
        name: 'Finance Admin',
        email: 'admin@arthovista.com',
        roleName: 'ADMIN',
      },
      profile: PROFILE_FIXTURE,
    });

    assert.equal(batchRes.scheduledJobsCreated, 1); // Only WHATSAPP created; EMAIL deduplicated
    assert.equal(createdJobsBatchLen, 1);
    assert.equal(createdActivitiesLen, 1);
    assert.equal(batchRes.deferredCount, 2); // quiet hours deferred both dueJobs
    assert.equal('workspaceId' in (globalRefWhere ?? {}), false); // global uniqueness check
  } finally {
    runRestores(restores);
  }
});

test('loadReconciliationData bounds query and runPaymentReconciliationScan allocates global unique issueReference inside $transaction', async () => {
  const restores: RestoreFn[] = [];
  let reconTake: number | undefined;
  let globalIssueWhere: Record<string, unknown> | undefined;

  try {
    restores.push(
      patchMethod(
        prisma.paymentReconciliationIssue,
        'findMany',
        async (args: Record<string, unknown>) => {
          if ('take' in args) {
            reconTake = args.take as number;
          }
          return [];
        }
      ),
      patchMethod(prisma.paymentWebhookEvent, 'findMany', async () => []),
      patchMethod(prisma.paymentReconciliationIssue, 'groupBy', async () => []),
      patchMethod(prisma.paymentTransaction, 'count', async () => 0),
      patchMethod(prisma.financePaymentLink, 'count', async () => 0),
      patchMethod(prisma.paymentTransaction, 'findMany', async () => [
        {
          id: 'tx-mismatch',
          razorpayPaymentId: 'pay_123',
          amount: '1000.00',
          currency: 'USD',
          gatewayStatus: 'CAPTURED',
          paymentScheduleId: 'sch-1',
          paymentSchedule: { currency: 'INR' },
        },
      ]),
      patchMethod(prisma.financePaymentLink, 'findMany', async () => []),
      patchMethod(prisma.paymentRefund, 'findMany', async () => []),
      patchMethod(prisma.auditLog, 'create', async () => ({ id: 'aud-r' })),
      patchMethod(
        prisma,
        '$transaction',
        async (fn: (tx: unknown) => Promise<number>) =>
          fn({
            paymentReconciliationIssue: {
              findFirst: async (args: { where: Record<string, unknown> }) => {
                globalIssueWhere = args.where;
                return { issueReference: 'REC-2026-0004' };
              },
              createMany: async (args: { data: unknown[] }) => ({
                count: args.data.length,
              }),
            },
          })
      )
    );

    const loaded = await loadReconciliationData(ADMIN_CONTEXT, PROFILE_FIXTURE, {
      workspaceId: 'ws-fin',
      status: 'OPEN',
    });
    assert.equal(reconTake, 200);
    assert.deepEqual(loaded.issues, []);

    const scanRes = await runPaymentReconciliationScan(
      ACTOR_FIXTURE,
      ADMIN_CONTEXT,
      PROFILE_FIXTURE
    );

    assert.equal(reconTake, 200);
    assert.equal('workspaceId' in (globalIssueWhere ?? {}), false);
    assert.equal(scanRes.createdCount, 1);
  } finally {
    runRestores(restores);
  }
});
