import { measurePerf } from '@/lib/perf';
import { prisma } from '@/lib/prisma';
import type {
  FinanceAccessContextDTO,
  FinanceActivityEventDTO,
  FinanceOverviewDTO,
  FinanceProfileDTO,
  FinanceSummaryCardDTO,
  PaymentScheduleSummaryDTO,
} from '../types';
import { getOrInitializeFinanceProfile } from './finance-profile.service';
import {
  deriveInstallmentCalculation,
  formatCurrencyPaise,
  getTodayIsoDateInTimezone,
  parseDecimalToPaise,
} from './payment-calculation.service';
import { serializePaymentScheduleSummary } from './payment-schedule.service';
import { inspectRazorpayConfig } from './razorpay.service';
import { diffIsoDays } from './collection.service';

export interface OverviewAggregationInput {
  profile: Pick<
    FinanceProfileDTO,
    'defaultCurrency' | 'currencyFormat' | 'timezone'
  >;
  schedulesCount: number;
  totalDealPaise: number;
  totalReceivedPaise: number;
  onlineReceivedPaise: number;
  onlineThisMonthPaise: number;
  manualReceivedPaise: number;
  outstandingPaise: number;
  overduePaise: number;
  overdueCount: number;
  upcomingCount: number;
  upcomingPaise: number;
  partiallyPaidCount: number;
  partiallyPaidRemainingPaise: number;
  pendingLinksCount: number;
  expiredLinksCount: number;
  failedGatewayCount: number;
  refundsPendingCount: number;
  refundsProcessedPaise: number;
  reconciliationOpenCount: number;
}

export function buildOverviewSummaryCards(
  agg: OverviewAggregationInput
): FinanceSummaryCardDTO[] {
  const { profile } = agg;
  const currency = profile.defaultCurrency || 'INR';
  const locale = profile.currencyFormat;
  const hasSchedules = agg.schedulesCount > 0;

  return [
    {
      key: 'total_deal_value',
      label: 'Total Scheduled Deal Value',
      valueDisplay: formatCurrencyPaise(agg.totalDealPaise, currency, locale),
      statusLabel: hasSchedules ? `${agg.schedulesCount} active` : 'Zero records',
      helperText: hasSchedules
        ? 'Aggregated across active, partially paid, and completed workspace schedules.'
        : 'Create an active client payment schedule to track deal values.',
      configured: true,
      targetPhase: 2,
    },
    {
      key: 'amount_received',
      label: 'Net Verified Amount Received',
      valueDisplay: formatCurrencyPaise(agg.totalReceivedPaise, currency, locale),
      statusLabel:
        agg.totalReceivedPaise > 0 ? 'Manual + Gateway net' : 'Zero settled',
      helperText:
        'Manual verified receipts + captured Razorpay payments minus processed refunds (never double-counted).',
      configured: true,
      targetPhase: 3,
    },
    {
      key: 'online_received',
      label: 'Online Payments (Razorpay)',
      valueDisplay: formatCurrencyPaise(agg.onlineReceivedPaise, currency, locale),
      statusLabel: `This month: ${formatCurrencyPaise(agg.onlineThisMonthPaise, currency, locale)}`,
      helperText: `${agg.failedGatewayCount} failed gateway payment${agg.failedGatewayCount === 1 ? '' : 's'} logged separately (never added to totals).`,
      configured: true,
      targetPhase: 3,
    },
    {
      key: 'manual_received',
      label: 'Manual Payments Verified',
      valueDisplay: formatCurrencyPaise(agg.manualReceivedPaise, currency, locale),
      statusLabel: 'Verified entries',
      helperText:
        'Bank transfers, UPI, cheque, or cash settlements verified by authorized accounts reviewers.',
      configured: true,
      targetPhase: 2,
    },
    {
      key: 'outstanding_amount',
      label: 'Outstanding Balance',
      valueDisplay: formatCurrencyPaise(agg.outstandingPaise, currency, locale),
      statusLabel:
        agg.overdueCount > 0
          ? `${agg.overdueCount} overdue (${formatCurrencyPaise(agg.overduePaise, currency, locale)})`
          : 'No overdue',
      helperText: `${agg.upcomingCount} upcoming/due (${formatCurrencyPaise(agg.upcomingPaise, currency, locale)}) • ${agg.partiallyPaidCount} partial (${formatCurrencyPaise(agg.partiallyPaidRemainingPaise, currency, locale)}).`,
      configured: true,
      targetPhase: 2,
    },
    {
      key: 'pending_payment_links',
      label: 'Payment Links & Refunds',
      valueDisplay: `${agg.pendingLinksCount} Active Links`,
      statusLabel: `${agg.expiredLinksCount} expired • ${agg.refundsPendingCount} refunds pending`,
      helperText: `Processed refunds: ${formatCurrencyPaise(agg.refundsProcessedPaise, currency, locale)} • Open reconciliation issues: ${agg.reconciliationOpenCount}.`,
      configured: true,
      targetPhase: 3,
    },
  ];
}

export interface FinanceOverviewInstallmentMetricInput {
  id: string;
  amount: string;
  dueDate: string;
  scheduleStatus: 'ACTIVE' | 'PARTIALLY_PAID' | 'COMPLETED';
  verifiedManualPaise: number;
  pendingManualPaise: number;
  verifiedGatewayPaise: number;
  processedRefundsPaise: number;
}

export function computeFinanceOverviewInstallmentRollup(
  installments: FinanceOverviewInstallmentMetricInput[],
  todayDate: string
) {
  let totalReceivedPaise = 0;
  let manualReceivedPaise = 0;
  let overduePaise = 0;
  let overdueCount = 0;
  let upcomingCount = 0;
  let upcomingPaise = 0;
  let partiallyPaidCount = 0;
  let partiallyPaidRemainingPaise = 0;
  let dueTodayCount = 0;
  let dueNext7DaysCount = 0;

  for (const inst of installments) {
    const scheduledPaise = parseDecimalToPaise(inst.amount);
    const instNetPaid = Math.max(
      0,
      inst.verifiedManualPaise +
        inst.verifiedGatewayPaise -
        inst.processedRefundsPaise
    );

    manualReceivedPaise += inst.verifiedManualPaise;
    totalReceivedPaise += instNetPaid;

    const calc = deriveInstallmentCalculation({
      scheduledPaise,
      verifiedPaidPaise: instNetPaid,
      pendingPaise: inst.pendingManualPaise,
      scheduleStatus: inst.scheduleStatus,
      dueDate: inst.dueDate,
      todayDate,
    });

    if (calc.overduePaise > 0) {
      overdueCount += 1;
      overduePaise += calc.overduePaise;
    }
    if (calc.remainingPaise > 0) {
      const delta = diffIsoDays(todayDate, inst.dueDate);
      if (delta === 0) dueTodayCount += 1;
      if (delta >= 0 && delta <= 7) dueNext7DaysCount += 1;
    }

    if (calc.effectiveStatus === 'UPCOMING' || calc.effectiveStatus === 'DUE') {
      upcomingCount += 1;
      upcomingPaise += calc.remainingPaise;
    } else if (calc.effectiveStatus === 'PARTIALLY_PAID') {
      partiallyPaidCount += 1;
      partiallyPaidRemainingPaise += calc.remainingPaise;
    }
  }

  return {
    totalReceivedPaise,
    manualReceivedPaise,
    overduePaise,
    overdueCount,
    upcomingCount,
    upcomingPaise,
    partiallyPaidCount,
    partiallyPaidRemainingPaise,
    dueTodayCount,
    dueNext7DaysCount,
  };
}

export async function loadFinanceOverviewData(
  context: FinanceAccessContextDTO
): Promise<FinanceOverviewDTO> {
  return measurePerf(
    'finance:overview',
    async () => {
      const profile = await getOrInitializeFinanceProfile(context.workspaceId);
      const razorpayStatus = inspectRazorpayConfig();
      const todayDate = getTodayIsoDateInTimezone(profile.timezone);
      const monthStart = new Date(
        Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)
      );

      const nonCancelledScheduleFilter = {
        notIn: ['CANCELLED' as const, 'DRAFT' as const],
      };

      const [
        activeFinanceUsersCount,
        pendingVerificationCount,
        scheduleSummaryAgg,
        recentScheduleRows,
        installmentRows,
        manualInstallmentGroups,
        txInstallmentGroups,
        refundInstallmentGroups,
        capturedGatewayTotalAgg,
        capturedGatewayMonthAgg,
        failedGatewayCount,
        linkGroups,
        refundGroups,
        reconciliationOpenCount,
        milestoneGroups,
        reminderJobGroups,
        contractGroups,
        mismatchCandidateContracts,
        auditRows,
      ] = await Promise.all([
        prisma.financeModuleAccess.count({
          where: { workspaceId: context.workspaceId, isActive: true },
        }),
        prisma.manualPaymentRecord.count({
          where: {
            workspaceId: context.workspaceId,
            verificationStatus: 'PENDING_VERIFICATION',
          },
        }),
        prisma.paymentSchedule.aggregate({
          where: {
            workspaceId: context.workspaceId,
            status: nonCancelledScheduleFilter,
          },
          _count: { _all: true },
          _sum: { totalAmount: true },
        }),
        prisma.paymentSchedule.findMany({
          where: { workspaceId: context.workspaceId },
          include: {
            client: { select: { name: true, code: true, industry: true } },
            project: { select: { name: true } },
            assignedEmployee: { select: { name: true } },
            createdBy: { select: { name: true } },
            installments: {
              orderBy: { sequenceNumber: 'asc' },
              include: {
                manualPayments: {
                  select: { amount: true, verificationStatus: true },
                },
                transactions: {
                  select: { amount: true, gatewayStatus: true },
                },
                refunds: {
                  select: { amount: true, status: true },
                },
              },
            },
            manualPayments: {
              select: { amount: true, verificationStatus: true },
            },
            transactions: {
              select: { amount: true, gatewayStatus: true },
            },
            refunds: {
              select: { amount: true, status: true },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 5,
        }),
        prisma.paymentInstallment.findMany({
          where: {
            workspaceId: context.workspaceId,
            paymentSchedule: { status: nonCancelledScheduleFilter },
          },
          select: {
            id: true,
            amount: true,
            dueDate: true,
            paymentSchedule: { select: { status: true } },
          },
        }),
        prisma.manualPaymentRecord.groupBy({
          by: ['paymentInstallmentId', 'verificationStatus'],
          where: {
            workspaceId: context.workspaceId,
            verificationStatus: { in: ['VERIFIED', 'PENDING_VERIFICATION'] },
            paymentSchedule: { status: nonCancelledScheduleFilter },
          },
          _sum: { amount: true },
        }),
        prisma.paymentTransaction.groupBy({
          by: ['paymentInstallmentId'],
          where: {
            workspaceId: context.workspaceId,
            gatewayStatus: 'CAPTURED',
            paymentSchedule: { status: nonCancelledScheduleFilter },
          },
          _sum: { amount: true },
        }),
        prisma.paymentRefund.groupBy({
          by: ['paymentInstallmentId'],
          where: {
            workspaceId: context.workspaceId,
            status: 'PROCESSED',
            paymentSchedule: { status: nonCancelledScheduleFilter },
          },
          _sum: { amount: true },
        }),
        prisma.paymentTransaction.aggregate({
          where: {
            workspaceId: context.workspaceId,
            gatewayStatus: 'CAPTURED',
          },
          _sum: { amount: true },
        }),
        prisma.paymentTransaction.aggregate({
          where: {
            workspaceId: context.workspaceId,
            gatewayStatus: 'CAPTURED',
            OR: [
              { capturedAt: { gte: monthStart } },
              { capturedAt: null, createdAt: { gte: monthStart } },
            ],
          },
          _sum: { amount: true },
        }),
        prisma.paymentTransaction.count({
          where: {
            workspaceId: context.workspaceId,
            gatewayStatus: 'FAILED',
          },
        }),
        prisma.financePaymentLink.groupBy({
          by: ['status'],
          where: {
            workspaceId: context.workspaceId,
            status: { in: ['CREATED', 'PARTIALLY_PAID', 'EXPIRED'] },
          },
          _count: { _all: true },
        }),
        prisma.paymentRefund.groupBy({
          by: ['status'],
          where: {
            workspaceId: context.workspaceId,
            status: {
              in: ['REQUESTED', 'APPROVED', 'PROCESSING', 'PROCESSED'],
            },
          },
          _count: { _all: true },
          _sum: { amount: true },
        }),
        prisma.paymentReconciliationIssue.count({
          where: {
            workspaceId: context.workspaceId,
            status: { in: ['OPEN', 'INVESTIGATING'] },
          },
        }),
        prisma.projectMilestone.groupBy({
          by: ['status', 'releaseState'],
          where: { workspaceId: context.workspaceId },
          _count: { _all: true },
        }),
        prisma.financeReminderJob.groupBy({
          by: ['status'],
          where: {
            workspaceId: context.workspaceId,
            status: {
              in: ['SENT', 'ACCEPTED', 'DELIVERED', 'READ', 'FAILED'],
            },
          },
          _count: { _all: true },
        }),
        prisma.financeContract.groupBy({
          by: ['status'],
          where: { workspaceId: context.workspaceId },
          _count: { _all: true },
          _sum: { contractValue: true },
        }),
        prisma.financeContract.findMany({
          where: {
            workspaceId: context.workspaceId,
            mismatchResolved: false,
            paymentScheduleId: { not: null },
          },
          select: {
            contractValue: true,
            currency: true,
            paymentSchedule: { select: { totalAmount: true, currency: true } },
          },
        }),
        prisma.auditLog.findMany({
          where: {
            targetType: {
              in: [
                'FINANCE_PROFILE',
                'FINANCE_ACCESS',
                'PAYMENT_SCHEDULE',
                'PAYMENT_INSTALLMENT',
                'MANUAL_PAYMENT',
                'FINANCE_PAYMENT_LINK',
                'PAYMENT_TRANSACTION',
                'PAYMENT_REFUND',
                'RECONCILIATION_ISSUE',
                'PAYMENT_GATEWAY',
                'PROJECT_MILESTONE',
                'FINANCE_COLLECTION',
                'FINANCE_REMINDER',
                'REMINDER_SETTINGS',
                'CLIENT_COMM_PREF',
                'FINANCE_CONTRACT',
                'FINANCE_CONTRACT_TEMPLATE',
                'FINANCE_REPORT',
              ],
            },
            OR: [
              { actor: { workspaceId: context.workspaceId } },
              ...(context.workspaceId === 'default' ? [{ actorId: null }] : []),
            ],
          },
          orderBy: { createdAt: 'desc' },
          take: 14,
          select: {
            id: true,
            action: true,
            targetType: true,
            targetId: true,
            targetLabel: true,
            actorName: true,
            actorEmail: true,
            actorRole: true,
            createdAt: true,
          },
        }),
      ]);

      const nonCancelledSchedulesCount = scheduleSummaryAgg._count._all;
      const totalDealPaise = parseDecimalToPaise(
        scheduleSummaryAgg._sum.totalAmount?.toString() ?? '0'
      );

      const verifiedManualMap = new Map<string, number>();
      const pendingManualMap = new Map<string, number>();
      for (const g of manualInstallmentGroups) {
        const amt = parseDecimalToPaise(g._sum.amount?.toString() ?? '0');
        if (g.verificationStatus === 'VERIFIED') {
          verifiedManualMap.set(
            g.paymentInstallmentId,
            (verifiedManualMap.get(g.paymentInstallmentId) ?? 0) + amt
          );
        } else if (g.verificationStatus === 'PENDING_VERIFICATION') {
          pendingManualMap.set(
            g.paymentInstallmentId,
            (pendingManualMap.get(g.paymentInstallmentId) ?? 0) + amt
          );
        }
      }

      const gatewayMap = new Map<string, number>(
        txInstallmentGroups.map((g) => [
          g.paymentInstallmentId,
          parseDecimalToPaise(g._sum.amount?.toString() ?? '0'),
        ])
      );
      const refundMap = new Map<string, number>(
        refundInstallmentGroups.map((g) => [
          g.paymentInstallmentId,
          parseDecimalToPaise(g._sum.amount?.toString() ?? '0'),
        ])
      );

      const rollup = computeFinanceOverviewInstallmentRollup(
        installmentRows.map((inst) => ({
          id: inst.id,
          amount: inst.amount.toString(),
          dueDate: inst.dueDate,
          scheduleStatus: inst.paymentSchedule.status as
            | 'ACTIVE'
            | 'PARTIALLY_PAID'
            | 'COMPLETED',
          verifiedManualPaise: verifiedManualMap.get(inst.id) ?? 0,
          pendingManualPaise: pendingManualMap.get(inst.id) ?? 0,
          verifiedGatewayPaise: gatewayMap.get(inst.id) ?? 0,
          processedRefundsPaise: refundMap.get(inst.id) ?? 0,
        })),
        todayDate
      );

      const onlineReceivedPaise = parseDecimalToPaise(
        capturedGatewayTotalAgg._sum.amount?.toString() ?? '0'
      );
      const onlineThisMonthPaise = parseDecimalToPaise(
        capturedGatewayMonthAgg._sum.amount?.toString() ?? '0'
      );

      let pendingLinksCount = 0;
      let expiredLinksCount = 0;
      for (const lg of linkGroups) {
        if (lg.status === 'CREATED' || lg.status === 'PARTIALLY_PAID') {
          pendingLinksCount += lg._count._all;
        } else if (lg.status === 'EXPIRED') {
          expiredLinksCount += lg._count._all;
        }
      }

      let refundsPendingCount = 0;
      let refundsProcessedPaise = 0;
      for (const rg of refundGroups) {
        if (
          rg.status === 'REQUESTED' ||
          rg.status === 'APPROVED' ||
          rg.status === 'PROCESSING'
        ) {
          refundsPendingCount += rg._count._all;
        } else if (rg.status === 'PROCESSED') {
          refundsProcessedPaise += parseDecimalToPaise(
            rg._sum.amount?.toString() ?? '0'
          );
        }
      }

      const outstandingPaise = Math.max(
        0,
        totalDealPaise - rollup.totalReceivedPaise
      );

      const summaryCards = buildOverviewSummaryCards({
        profile,
        schedulesCount: nonCancelledSchedulesCount,
        totalDealPaise,
        totalReceivedPaise: rollup.totalReceivedPaise,
        onlineReceivedPaise,
        onlineThisMonthPaise,
        manualReceivedPaise: rollup.manualReceivedPaise,
        outstandingPaise,
        overduePaise: rollup.overduePaise,
        overdueCount: rollup.overdueCount,
        upcomingCount: rollup.upcomingCount,
        upcomingPaise: rollup.upcomingPaise,
        partiallyPaidCount: rollup.partiallyPaidCount,
        partiallyPaidRemainingPaise: rollup.partiallyPaidRemainingPaise,
        pendingLinksCount,
        expiredLinksCount,
        failedGatewayCount,
        refundsPendingCount,
        refundsProcessedPaise,
        reconciliationOpenCount,
      });

      const recentSchedules: PaymentScheduleSummaryDTO[] =
        recentScheduleRows.map((row) =>
          serializePaymentScheduleSummary(row, profile.currencyFormat)
        );

      const recentEvents: FinanceActivityEventDTO[] = auditRows.map((row) => ({
        id: row.id,
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId,
        targetLabel: row.targetLabel,
        actorName: row.actorName,
        actorEmail: row.actorEmail,
        actorRole: row.actorRole,
        createdAt: row.createdAt.toISOString(),
      }));

      let milestoneTotal = 0;
      let milestonePaymentPending = 0;
      let milestoneReadyForRelease = 0;
      let milestoneReleased = 0;
      let milestoneOnHold = 0;
      for (const mg of milestoneGroups) {
        const count = mg._count._all;
        milestoneTotal += count;
        if (mg.status === 'PAYMENT_PENDING' || mg.releaseState === 'BLOCKED') {
          milestonePaymentPending += count;
        }
        if (mg.releaseState === 'READY' || mg.status === 'READY_FOR_RELEASE') {
          milestoneReadyForRelease += count;
        }
        if (
          mg.releaseState === 'RELEASED' ||
          mg.releaseState === 'OVERRIDDEN'
        ) {
          milestoneReleased += count;
        }
        if (mg.status === 'ON_HOLD') {
          milestoneOnHold += count;
        }
      }
      const milestoneMetrics = {
        total: milestoneTotal,
        paymentPending: milestonePaymentPending,
        readyForRelease: milestoneReadyForRelease,
        released: milestoneReleased,
        onHold: milestoneOnHold,
      };

      let remindersSentCount = 0;
      let remindersFailedCount = 0;
      for (const jg of reminderJobGroups) {
        if (['SENT', 'ACCEPTED', 'DELIVERED', 'READ'].includes(jg.status)) {
          remindersSentCount += jg._count._all;
        } else if (jg.status === 'FAILED') {
          remindersFailedCount += jg._count._all;
        }
      }

      const currency = profile.defaultCurrency || 'INR';
      const collectionMetrics = {
        totalOutstandingDisplay: formatCurrencyPaise(
          outstandingPaise,
          currency,
          profile.currencyFormat
        ),
        totalOverdueDisplay: formatCurrencyPaise(
          rollup.overduePaise,
          currency,
          profile.currencyFormat
        ),
        dueTodayCount: rollup.dueTodayCount,
        dueNext7DaysCount: rollup.dueNext7DaysCount,
        remindersSentCount,
        remindersFailedCount,
      };

      let totalContracts = 0;
      let pendingReviewCount = 0;
      let activeContractsCount = 0;
      let activeContractValuePaise = 0;
      for (const cg of contractGroups) {
        totalContracts += cg._count._all;
        if (cg.status === 'PENDING_REVIEW') {
          pendingReviewCount += cg._count._all;
        } else if (cg.status === 'ACTIVE') {
          activeContractsCount += cg._count._all;
          activeContractValuePaise += parseDecimalToPaise(
            cg._sum.contractValue?.toString() ?? '0'
          );
        }
      }

      const mismatchCount = mismatchCandidateContracts.filter((c) => {
        if (!c.paymentSchedule) return false;
        const cv = parseDecimalToPaise(c.contractValue.toString());
        const sv = parseDecimalToPaise(c.paymentSchedule.totalAmount.toString());
        return cv !== sv || c.currency !== c.paymentSchedule.currency;
      }).length;
      const contractMetrics = {
        totalContracts,
        pendingReviewCount,
        activeContractsCount,
        activeContractValueDisplay: formatCurrencyPaise(
          activeContractValuePaise,
          currency,
          profile.currencyFormat
        ),
        mismatchCount,
      };

      return {
        context,
        profile,
        razorpayStatus,
        summaryCards,
        activeFinanceUsersCount,
        pendingVerificationCount,
        milestoneMetrics,
        collectionMetrics,
        contractMetrics,
        recentSchedules,
        recentEvents,
      };
    },
    'dashboard',
    { route: '/finance/overview' }
  );
}
