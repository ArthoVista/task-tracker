import { cache } from 'react';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/rbac';
import { resolveFinanceAuthorizationForUser } from '@/features/finance/lib/authorization';
import {
  decimalToPaiseSafe,
  toIsoDateInTimezone,
} from './executive-calculations.service';
import type { Phase3DatasetInput } from './revenue-collections-calculations.service';

const checkUserFinancePortalAccessCached = cache(
  async (
    userId: string,
    workspaceId: string,
    isAdmin: boolean,
    roleName: string,
    status: string
  ): Promise<boolean> => {
    if (status !== 'ACTIVE') return false;
    if (isAdmin || roleName === 'ADMIN') return true;

    const accessRecord = await prisma.financeModuleAccess.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId,
          userId,
        },
      },
      select: {
        financeRole: true,
        isActive: true,
      },
    });

    const decision = resolveFinanceAuthorizationForUser(
      { id: userId, isAdmin, roleName, status },
      accessRecord
    );
    return decision.authorized;
  }
);

export async function checkUserFinancePortalAccess(
  user: Pick<AuthUser, 'id' | 'workspaceId' | 'isAdmin' | 'roleName' | 'status'>
): Promise<boolean> {
  return checkUserFinancePortalAccessCached(
    user.id,
    user.workspaceId,
    user.isAdmin,
    user.roleName,
    user.status
  );
}

/**
 * Computes exact per-client unpaid balance (paise) using DB-aggregated
 * installment receipts/refunds without loading full payment tables into memory.
 */
export function computeClientOutstandingFromGrouped(params: {
  installments: Array<{
    id: string;
    clientId: string;
    amountPaise: number;
  }>;
  verifiedManualByInst: Map<string, number>;
  capturedGatewayByInst: Map<string, number>;
  processedRefundsByInst: Map<string, number>;
}): Record<string, number> {
  const result: Record<string, number> = {};
  for (const inst of params.installments) {
    const netPaid = Math.max(
      0,
      (params.verifiedManualByInst.get(inst.id) ?? 0) +
        (params.capturedGatewayByInst.get(inst.id) ?? 0) -
        (params.processedRefundsByInst.get(inst.id) ?? 0)
    );
    const remaining = Math.max(0, inst.amountPaise - netPaid);
    if (remaining > 0 || !(inst.clientId in result)) {
      result[inst.clientId] = (result[inst.clientId] ?? 0) + remaining;
    }
  }
  return result;
}

export async function loadClientOutstandingPaiseByClient(
  workspaceId: string
): Promise<Record<string, number>> {
  const activeScheduleFilter = { status: { notIn: ['DRAFT', 'CANCELLED'] as string[] } };
  const [installments, manualSums, gatewaySums, refundSums] = await Promise.all([
    prisma.paymentInstallment.findMany({
      where: {
        workspaceId,
        status: { not: 'CANCELLED' },
        paymentSchedule: activeScheduleFilter,
      },
      select: { id: true, clientId: true, amount: true },
    }),
    prisma.manualPaymentRecord.groupBy({
      by: ['paymentInstallmentId'],
      where: {
        workspaceId,
        verificationStatus: 'VERIFIED',
        paymentSchedule: activeScheduleFilter,
      },
      _sum: { amount: true },
    }),
    prisma.paymentTransaction.groupBy({
      by: ['paymentInstallmentId'],
      where: {
        workspaceId,
        gatewayStatus: 'CAPTURED',
        paymentSchedule: activeScheduleFilter,
      },
      _sum: { amount: true },
    }),
    prisma.paymentRefund.groupBy({
      by: ['paymentInstallmentId'],
      where: {
        workspaceId,
        status: 'PROCESSED',
        paymentSchedule: activeScheduleFilter,
      },
      _sum: { amount: true },
    }),
  ]);

  return computeClientOutstandingFromGrouped({
    installments: installments.map((i) => ({
      id: i.id,
      clientId: i.clientId,
      amountPaise: decimalToPaiseSafe(i.amount),
    })),
    verifiedManualByInst: new Map(
      manualSums.map((r) => [
        r.paymentInstallmentId,
        decimalToPaiseSafe(r._sum.amount),
      ])
    ),
    capturedGatewayByInst: new Map(
      gatewaySums.map((r) => [
        r.paymentInstallmentId,
        decimalToPaiseSafe(r._sum.amount),
      ])
    ),
    processedRefundsByInst: new Map(
      refundSums.map((r) => [
        r.paymentInstallmentId,
        decimalToPaiseSafe(r._sum.amount),
      ])
    ),
  });
}

/**
 * Loads normalized, workspace-isolated Finance records for Phase 3 analytics.
 * Strictly excludes gateway API secrets, raw PaymentWebhookEvent payloads, and tokens.
 */
export async function loadPhase3FinanceDataset(
  workspaceId: string,
  timezone: string
): Promise<Phase3DatasetInput> {
  const [schedules, installments, manualPayments, gatewayTxs, refunds] =
    await Promise.all([
      prisma.paymentSchedule.findMany({
        where: { workspaceId, status: { notIn: ['DRAFT', 'CANCELLED'] } },
        select: {
          id: true,
          scheduleReference: true,
          clientId: true,
          client: { select: { name: true, code: true } },
          projectId: true,
          project: { select: { code: true, name: true, status: true } },
          serviceName: true,
          status: true,
          totalAmount: true,
          activatedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.paymentInstallment.findMany({
        where: {
          workspaceId,
          status: { not: 'CANCELLED' },
          paymentSchedule: { status: { notIn: ['DRAFT', 'CANCELLED'] } },
        },
        select: {
          id: true,
          installmentReference: true,
          paymentScheduleId: true,
          clientId: true,
          client: { select: { name: true, code: true } },
          paymentSchedule: {
            select: {
              scheduleReference: true,
              status: true,
              projectId: true,
              project: { select: { name: true } },
            },
          },
          amount: true,
          dueDate: true,
          status: true,
          activeDispute: true,
        },
      }),
      prisma.manualPaymentRecord.findMany({
        where: { workspaceId },
        select: {
          id: true,
          paymentInstallmentId: true,
          paymentScheduleId: true,
          clientId: true,
          paymentMethod: true,
          amount: true,
          paymentDate: true,
          verificationStatus: true,
          paymentSchedule: {
            select: { status: true, projectId: true },
          },
        },
      }),
      prisma.paymentTransaction.findMany({
        where: { workspaceId },
        select: {
          id: true,
          paymentInstallmentId: true,
          paymentScheduleId: true,
          clientId: true,
          paymentMethod: true,
          amount: true,
          gatewayStatus: true,
          capturedAt: true,
          createdAt: true,
          paymentSchedule: {
            select: { status: true, projectId: true },
          },
        },
      }),
      prisma.paymentRefund.findMany({
        where: { workspaceId },
        select: {
          id: true,
          refundReference: true,
          paymentInstallmentId: true,
          paymentScheduleId: true,
          clientId: true,
          client: { select: { name: true } },
          paymentSchedule: {
            select: { scheduleReference: true, status: true, projectId: true },
          },
          amount: true,
          status: true,
          reason: true,
          createdAt: true,
          processedAt: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

  return {
    schedules: schedules.map((s) => ({
      id: s.id,
      scheduleReference: s.scheduleReference,
      clientId: s.clientId,
      clientName: s.client.name,
      clientCode: s.client.code,
      projectId: s.projectId,
      projectCode: s.project?.code ?? null,
      projectName: s.project?.name ?? null,
      projectStatus: s.project?.status ?? null,
      serviceName: s.serviceName,
      status: s.status,
      totalAmountPaise: decimalToPaiseSafe(s.totalAmount),
      bookedIsoDate: toIsoDateInTimezone(s.activatedAt ?? s.createdAt, timezone),
    })),
    installments: installments.map((i) => ({
      id: i.id,
      installmentReference: i.installmentReference,
      paymentScheduleId: i.paymentScheduleId,
      scheduleReference: i.paymentSchedule.scheduleReference,
      scheduleStatus: i.paymentSchedule.status,
      clientId: i.clientId,
      clientName: i.client.name,
      clientCode: i.client.code,
      projectId: i.paymentSchedule.projectId,
      projectName: i.paymentSchedule.project?.name ?? null,
      amountPaise: decimalToPaiseSafe(i.amount),
      dueDate: i.dueDate,
      status: i.status,
      activeDispute: i.activeDispute,
    })),
    manualPayments: manualPayments.map((mp) => ({
      id: mp.id,
      paymentInstallmentId: mp.paymentInstallmentId,
      paymentScheduleId: mp.paymentScheduleId,
      scheduleStatus: mp.paymentSchedule.status,
      clientId: mp.clientId,
      projectId: mp.paymentSchedule.projectId,
      paymentMethod: mp.paymentMethod,
      amountPaise: decimalToPaiseSafe(mp.amount),
      paymentDate: mp.paymentDate,
      verificationStatus: mp.verificationStatus,
    })),
    gatewayTransactions: gatewayTxs.map((tx) => ({
      id: tx.id,
      paymentInstallmentId: tx.paymentInstallmentId,
      paymentScheduleId: tx.paymentScheduleId,
      scheduleStatus: tx.paymentSchedule.status,
      clientId: tx.clientId,
      projectId: tx.paymentSchedule.projectId,
      paymentMethod: tx.paymentMethod,
      amountPaise: decimalToPaiseSafe(tx.amount),
      gatewayStatus: tx.gatewayStatus,
      occurredIsoDate: toIsoDateInTimezone(tx.capturedAt ?? tx.createdAt, timezone),
    })),
    refunds: refunds.map((ref) => ({
      id: ref.id,
      refundReference: ref.refundReference,
      paymentInstallmentId: ref.paymentInstallmentId,
      paymentScheduleId: ref.paymentScheduleId,
      scheduleReference: ref.paymentSchedule.scheduleReference,
      scheduleStatus: ref.paymentSchedule.status,
      clientId: ref.clientId,
      clientName: ref.client.name,
      projectId: ref.paymentSchedule.projectId,
      amountPaise: decimalToPaiseSafe(ref.amount),
      status: ref.status,
      reason: ref.reason,
      requestedIsoDate: toIsoDateInTimezone(ref.createdAt, timezone),
      processedIsoDate: ref.processedAt
        ? toIsoDateInTimezone(ref.processedAt, timezone)
        : null,
    })),
  };
}
