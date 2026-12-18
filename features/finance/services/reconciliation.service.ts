import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { recordAuditLog } from '@/lib/audit';
import { AuthError, type AuthUser } from '@/lib/rbac';
import type {
  ReconciliationQueryInput,
  ResolveReconciliationIssueInput,
} from '../schemas/reconciliation.schema';
import type {
  FinanceAccessContextDTO,
  FinanceCurrencyFormat,
  FinanceProfileDTO,
  PaymentReconciliationIssueDTO,
  ReconciliationIssueStatus,
  ReconciliationIssueType,
  ReconciliationResponseDTO,
} from '../types';
import {
  formatCurrencyPaise,
  paiseToDecimalString,
  parseDecimalToPaise,
} from './payment-calculation.service';
import {
  createOfficialRazorpayClient,
  inspectRazorpayConfig,
  type RazorpayGatewayClient,
} from './razorpay.service';

export interface ReconciliationCandidateInput {
  internalTransactions: Array<{
    id: string;
    razorpayPaymentId: string;
    amountPaise: number;
    currency: string;
    gatewayStatus: string;
    paymentScheduleId: string;
    scheduleCurrency: string;
  }>;
  internalLinks: Array<{
    id: string;
    razorpayPaymentLinkId: string | null;
    status: string;
    expiresAt: Date | null;
  }>;
  internalRefunds: Array<{
    id: string;
    razorpayRefundId: string | null;
    status: string;
    amountPaise: number;
    capturedTxPaise: number;
  }>;
  gatewayPayments?: Array<{
    id: string;
    amount: number;
    currency: string;
    status: string;
  }>;
  gatewayLinks?: Array<{
    id: string;
    status: string;
  }>;
}

export interface DetectedReconciliationAnomaly {
  issueType: ReconciliationIssueType;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  paymentTransactionId?: string;
  paymentRefundId?: string;
  financePaymentLinkId?: string;
  razorpayPaymentId?: string;
  razorpayPaymentLinkId?: string;
  razorpayRefundId?: string;
  expectedAmountPaise?: number;
  actualAmountPaise?: number;
  currency: string;
  description: string;
}

/**
 * Pure discrepancy detector comparing internal database ledger records
 * against schedule expectations and fetched Razorpay entities.
 */
export function detectReconciliationAnomalies(
  input: ReconciliationCandidateInput,
  now = new Date()
): DetectedReconciliationAnomaly[] {
  const anomalies: DetectedReconciliationAnomaly[] = [];
  const txByGatewayId = new Map(
    input.internalTransactions.map((t) => [t.razorpayPaymentId, t])
  );
  const linkByGatewayId = new Map(
    input.internalLinks
      .filter((l) => Boolean(l.razorpayPaymentLinkId))
      .map((l) => [l.razorpayPaymentLinkId!, l])
  );

  // 1. Internal currency / gateway confirmation checks
  for (const tx of input.internalTransactions) {
    if (tx.currency.toUpperCase() !== tx.scheduleCurrency.toUpperCase()) {
      anomalies.push({
        issueType: 'CURRENCY_MISMATCH',
        severity: 'CRITICAL',
        paymentTransactionId: tx.id,
        razorpayPaymentId: tx.razorpayPaymentId,
        expectedAmountPaise: tx.amountPaise,
        actualAmountPaise: tx.amountPaise,
        currency: tx.currency,
        description: `Transaction ${tx.razorpayPaymentId} recorded in ${tx.currency} differs from schedule currency ${tx.scheduleCurrency}.`,
      });
    }
    if (tx.gatewayStatus === 'AUTHORIZED') {
      anomalies.push({
        issueType: 'MISSING_GATEWAY_CONFIRMATION',
        severity: 'HIGH',
        paymentTransactionId: tx.id,
        razorpayPaymentId: tx.razorpayPaymentId,
        expectedAmountPaise: tx.amountPaise,
        currency: tx.currency,
        description: `Payment ${tx.razorpayPaymentId} is AUTHORIZED internally without a CAPTURED confirmation.`,
      });
    }
  }

  // 2. Payment link expiration mismatch
  for (const link of input.internalLinks) {
    if (
      (link.status === 'CREATED' || link.status === 'PARTIALLY_PAID') &&
      link.expiresAt &&
      link.expiresAt < now
    ) {
      anomalies.push({
        issueType: 'LINK_STATUS_MISMATCH',
        severity: 'LOW',
        financePaymentLinkId: link.id,
        razorpayPaymentLinkId: link.razorpayPaymentLinkId ?? undefined,
        currency: 'INR',
        description: `Payment link ${link.razorpayPaymentLinkId ?? link.id} passed expiry timestamp (${link.expiresAt.toISOString()}) while still marked ${link.status}.`,
      });
    }
  }

  // 3. Refund over-amount or missing confirmation check
  for (const rfnd of input.internalRefunds) {
    if (rfnd.amountPaise > rfnd.capturedTxPaise) {
      anomalies.push({
        issueType: 'REFUND_DISCREPANCY',
        severity: 'CRITICAL',
        paymentRefundId: rfnd.id,
        razorpayRefundId: rfnd.razorpayRefundId ?? undefined,
        expectedAmountPaise: rfnd.capturedTxPaise,
        actualAmountPaise: rfnd.amountPaise,
        currency: 'INR',
        description: `Refund ${rfnd.id} amount exceeds parent captured payment amount.`,
      });
    }
    if (rfnd.status === 'PROCESSING' && !rfnd.razorpayRefundId) {
      anomalies.push({
        issueType: 'REFUND_DISCREPANCY',
        severity: 'HIGH',
        paymentRefundId: rfnd.id,
        currency: 'INR',
        description: `Refund ${rfnd.id} is marked PROCESSING without a Razorpay refund ID.`,
      });
    }
  }

  // 4. Compare fetched gateway payments against internal ledger
  if (input.gatewayPayments) {
    const seenGatewayIds = new Set<string>();
    for (const gp of input.gatewayPayments) {
      if (seenGatewayIds.has(gp.id)) {
        anomalies.push({
          issueType: 'DUPLICATE_GATEWAY_REF',
          severity: 'HIGH',
          razorpayPaymentId: gp.id,
          currency: gp.currency || 'INR',
          description: `Duplicate Razorpay payment reference ${gp.id} encountered in gateway feed.`,
        });
        continue;
      }
      seenGatewayIds.add(gp.id);

      const internal = txByGatewayId.get(gp.id);
      if (gp.status === 'captured' && !internal) {
        anomalies.push({
          issueType: 'MISSING_INTERNAL_TX',
          severity: 'CRITICAL',
          razorpayPaymentId: gp.id,
          actualAmountPaise: gp.amount,
          currency: gp.currency || 'INR',
          description: `Captured payment ${gp.id} (${paiseToDecimalString(gp.amount)} ${gp.currency}) exists in Razorpay but is missing internally.`,
        });
      } else if (internal && internal.amountPaise !== gp.amount) {
        anomalies.push({
          issueType: 'AMOUNT_MISMATCH',
          severity: 'CRITICAL',
          paymentTransactionId: internal.id,
          razorpayPaymentId: gp.id,
          expectedAmountPaise: internal.amountPaise,
          actualAmountPaise: gp.amount,
          currency: gp.currency || internal.currency,
          description: `Amount mismatch on ${gp.id}: internal ledger has ${paiseToDecimalString(internal.amountPaise)}, Razorpay reports ${paiseToDecimalString(gp.amount)}.`,
        });
      }
    }
  }

  // 5. Compare fetched gateway link statuses against internal link records
  if (input.gatewayLinks) {
    for (const gl of input.gatewayLinks) {
      const internal = linkByGatewayId.get(gl.id);
      if (internal && gl.status.toUpperCase() !== internal.status) {
        anomalies.push({
          issueType: 'LINK_STATUS_MISMATCH',
          severity: 'MEDIUM',
          financePaymentLinkId: internal.id,
          razorpayPaymentLinkId: gl.id,
          currency: 'INR',
          description: `Payment link ${gl.id} status differs (internal: ${internal.status}, Razorpay: ${gl.status.toUpperCase()}).`,
        });
      }
    }
  }

  return anomalies;
}

function serializeReconIssue(
  row: {
    id: string;
    workspaceId: string;
    issueReference: string;
    issueType: string;
    severity: string;
    status: string;
    paymentTransactionId: string | null;
    paymentRefundId: string | null;
    financePaymentLinkId: string | null;
    razorpayPaymentId: string | null;
    razorpayPaymentLinkId: string | null;
    razorpayRefundId: string | null;
    expectedAmount: Prisma.Decimal | null;
    actualAmount: Prisma.Decimal | null;
    currency: string;
    description: string;
    resolutionNotes: string;
    resolvedBy?: { name: string } | null;
    detectedAt: Date;
    resolvedAt: Date | null;
  },
  locale: FinanceCurrencyFormat
): PaymentReconciliationIssueDTO {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    issueReference: row.issueReference,
    issueType: row.issueType as ReconciliationIssueType,
    severity: row.severity,
    status: row.status as ReconciliationIssueStatus,
    paymentTransactionId: row.paymentTransactionId,
    paymentRefundId: row.paymentRefundId,
    financePaymentLinkId: row.financePaymentLinkId,
    razorpayPaymentId: row.razorpayPaymentId,
    razorpayPaymentLinkId: row.razorpayPaymentLinkId,
    razorpayRefundId: row.razorpayRefundId,
    expectedAmountDisplay: row.expectedAmount
      ? formatCurrencyPaise(
          parseDecimalToPaise(row.expectedAmount.toString()),
          row.currency,
          locale
        )
      : null,
    actualAmountDisplay: row.actualAmount
      ? formatCurrencyPaise(
          parseDecimalToPaise(row.actualAmount.toString()),
          row.currency,
          locale
        )
      : null,
    currency: row.currency,
    description: row.description,
    resolutionNotes: row.resolutionNotes,
    resolvedByName: row.resolvedBy?.name ?? null,
    detectedAt: row.detectedAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  };
}

export async function loadReconciliationData(
  context: FinanceAccessContextDTO,
  profile: FinanceProfileDTO,
  query: ReconciliationQueryInput
): Promise<ReconciliationResponseDTO> {
  const razorpayStatus = inspectRazorpayConfig();
  const [
    issueRows,
    webhookRows,
    allIssueStatuses,
    capturedTransactionsCount,
    activeLinksCount,
  ] = await Promise.all([
    prisma.paymentReconciliationIssue.findMany({
      where: {
        workspaceId: context.workspaceId,
        ...(query.status !== 'ALL' ? { status: query.status } : {}),
      },
      include: {
        resolvedBy: { select: { name: true } },
      },
      orderBy: { detectedAt: 'desc' },
      take: 200,
    }),
    prisma.paymentWebhookEvent.findMany({
      where: { workspaceId: context.workspaceId },
      orderBy: { receivedAt: 'desc' },
      take: 25,
    }),
    prisma.paymentReconciliationIssue.groupBy({
      by: ['status'],
      where: { workspaceId: context.workspaceId },
      _count: { _all: true },
    }),
    prisma.paymentTransaction.count({
      where: { workspaceId: context.workspaceId, gatewayStatus: 'CAPTURED' },
    }),
    prisma.financePaymentLink.count({
      where: {
        workspaceId: context.workspaceId,
        status: { in: ['CREATED', 'PARTIALLY_PAID'] },
      },
    }),
  ]);

  const issueCountByStatus = new Map(
    allIssueStatuses.map((g) => [g.status, g._count._all])
  );

  return {
    context,
    profile,
    razorpayStatus,
    issues: issueRows.map((r) => serializeReconIssue(r, profile.currencyFormat)),
    recentWebhooks: webhookRows.map((w) => ({
      id: w.id,
      eventId: w.eventId,
      eventType: w.eventType,
      entityId: w.entityId,
      signatureVerified: w.signatureVerified,
      processingStatus: w.processingStatus,
      failureReason: w.failureReason,
      receivedAt: w.receivedAt.toISOString(),
      processedAt: w.processedAt ? w.processedAt.toISOString() : null,
    })),
    summary: {
      openCount: issueCountByStatus.get('OPEN') ?? 0,
      investigatingCount: issueCountByStatus.get('INVESTIGATING') ?? 0,
      resolvedCount: issueCountByStatus.get('RESOLVED') ?? 0,
      capturedTransactionsCount,
      activeLinksCount,
    },
  };
}

export async function runPaymentReconciliationScan(
  actor: AuthUser,
  context: FinanceAccessContextDTO,
  profile: FinanceProfileDTO,
  gatewayOverride?: RazorpayGatewayClient
): Promise<{ createdCount: number; data: ReconciliationResponseDTO }> {
  if (!context.capabilities.includes('finance.reconciliation.resolve')) {
    throw new AuthError(
      'Forbidden: Only Finance Admins or Main Admins can execute reconciliation scans.',
      403
    );
  }

  const [txRows, linkRows, refundRows, existingOpenIssues] = await Promise.all([
    prisma.paymentTransaction.findMany({
      where: { workspaceId: context.workspaceId },
      select: {
        id: true,
        razorpayPaymentId: true,
        amount: true,
        currency: true,
        gatewayStatus: true,
        paymentScheduleId: true,
        paymentSchedule: { select: { currency: true } },
      },
    }),
    prisma.financePaymentLink.findMany({
      where: { workspaceId: context.workspaceId },
      select: {
        id: true,
        razorpayPaymentLinkId: true,
        status: true,
        expiresAt: true,
      },
    }),
    prisma.paymentRefund.findMany({
      where: { workspaceId: context.workspaceId },
      select: {
        id: true,
        razorpayRefundId: true,
        status: true,
        amount: true,
        paymentTransaction: { select: { amount: true } },
      },
    }),
    prisma.paymentReconciliationIssue.findMany({
      where: {
        workspaceId: context.workspaceId,
        status: { in: ['OPEN', 'INVESTIGATING'] },
      },
      select: {
        issueType: true,
        paymentTransactionId: true,
        paymentRefundId: true,
        financePaymentLinkId: true,
        razorpayPaymentId: true,
      },
    }),
  ]);

  let gatewayPayments: Array<{
    id: string;
    amount: number;
    currency: string;
    status: string;
  }> | undefined;
  let gatewayLinks: Array<{ id: string; status: string }> | undefined;

  const config = inspectRazorpayConfig();
  if (gatewayOverride || config.isConfigured) {
    const client = gatewayOverride ?? createOfficialRazorpayClient();
    const [paymentsRes, linksRes] = await Promise.all([
      client.payments.all({ count: 50 }),
      client.paymentLink.all({ count: 50 }),
    ]);
    gatewayPayments = (paymentsRes.items ?? []).map((p) => ({
      id: p.id,
      amount: p.amount,
      currency: p.currency || 'INR',
      status: p.status,
    }));
    gatewayLinks = (linksRes.payment_links ?? []).map((l) => ({
      id: l.id,
      status: l.status,
    }));
  }

  const detected = detectReconciliationAnomalies({
    internalTransactions: txRows.map((t) => ({
      id: t.id,
      razorpayPaymentId: t.razorpayPaymentId,
      amountPaise: parseDecimalToPaise(t.amount.toString()),
      currency: t.currency,
      gatewayStatus: t.gatewayStatus,
      paymentScheduleId: t.paymentScheduleId,
      scheduleCurrency: t.paymentSchedule.currency,
    })),
    internalLinks: linkRows.map((l) => ({
      id: l.id,
      razorpayPaymentLinkId: l.razorpayPaymentLinkId,
      status: l.status,
      expiresAt: l.expiresAt,
    })),
    internalRefunds: refundRows.map((r) => ({
      id: r.id,
      razorpayRefundId: r.razorpayRefundId,
      status: r.status,
      amountPaise: parseDecimalToPaise(r.amount.toString()),
      capturedTxPaise: parseDecimalToPaise(
        r.paymentTransaction.amount.toString()
      ),
    })),
    gatewayPayments,
    gatewayLinks,
  });

  const existingFingerprints = new Set(
    existingOpenIssues.map(
      (i) =>
        `${i.issueType}:${i.paymentTransactionId ?? ''}:${i.paymentRefundId ?? ''}:${i.financePaymentLinkId ?? ''}:${i.razorpayPaymentId ?? ''}`
    )
  );

  let createdCount = 0;
  const newIssuesToCreate = detected.filter((item) => {
    const fp = `${item.issueType}:${item.paymentTransactionId ?? ''}:${item.paymentRefundId ?? ''}:${item.financePaymentLinkId ?? ''}:${item.razorpayPaymentId ?? ''}`;
    if (existingFingerprints.has(fp)) return false;
    existingFingerprints.add(fp);
    return true;
  });

  if (newIssuesToCreate.length > 0) {
    const year = new Date().getUTCFullYear();
    const prefix = `REC-${year}-`;
    createdCount = await prisma.$transaction(async (tx) => {
      const latest = await tx.paymentReconciliationIssue.findFirst({
        where: { issueReference: { startsWith: prefix } },
        orderBy: { issueReference: 'desc' },
        select: { issueReference: true },
      });
      let nextNum = 1;
      if (latest?.issueReference) {
        const parsed = Number.parseInt(
          latest.issueReference.slice(prefix.length),
          10
        );
        if (Number.isFinite(parsed) && parsed >= 1) nextNum = parsed + 1;
      }

      const result = await tx.paymentReconciliationIssue.createMany({
        data: newIssuesToCreate.map((item, idx) => ({
          workspaceId: context.workspaceId,
          issueReference: `${prefix}${String(nextNum + idx).padStart(4, '0')}`,
          issueType: item.issueType,
          severity: item.severity,
          status: 'OPEN',
          paymentTransactionId: item.paymentTransactionId ?? null,
          paymentRefundId: item.paymentRefundId ?? null,
          financePaymentLinkId: item.financePaymentLinkId ?? null,
          razorpayPaymentId: item.razorpayPaymentId ?? null,
          razorpayPaymentLinkId: item.razorpayPaymentLinkId ?? null,
          razorpayRefundId: item.razorpayRefundId ?? null,
          expectedAmount:
            typeof item.expectedAmountPaise === 'number'
              ? new Prisma.Decimal(paiseToDecimalString(item.expectedAmountPaise))
              : null,
          actualAmount:
            typeof item.actualAmountPaise === 'number'
              ? new Prisma.Decimal(paiseToDecimalString(item.actualAmountPaise))
              : null,
          currency: item.currency,
          description: item.description,
        })),
        skipDuplicates: true,
      });
      return result.count;
    });
  }

  await recordAuditLog({
    actor,
    action: 'finance.reconciliation.scanned',
    targetType: 'RECONCILIATION_ISSUE',
    targetId: context.workspaceId,
    targetLabel: `Reconciliation scan completed (${createdCount} new issues)`,
    metadata: {
      workspaceId: context.workspaceId,
      createdCount,
      checkedGateway: Boolean(gatewayPayments),
    },
  });

  const data = await loadReconciliationData(context, profile, {
    workspaceId: context.workspaceId,
    status: 'ALL',
  });
  return { createdCount, data };
}

export async function resolveReconciliationIssue(
  actor: AuthUser,
  context: FinanceAccessContextDTO,
  profile: FinanceProfileDTO,
  input: ResolveReconciliationIssueInput
): Promise<PaymentReconciliationIssueDTO> {
  if (!context.capabilities.includes('finance.reconciliation.resolve')) {
    throw new AuthError(
      'Forbidden: Only authorized Finance Admins or Main Admins can resolve reconciliation issues.',
      403
    );
  }

  const existing = await prisma.paymentReconciliationIssue.findFirst({
    where: { id: input.issueId, workspaceId: context.workspaceId },
  });
  if (!existing) {
    throw new AuthError('Reconciliation issue not found.', 404);
  }

  const isFinal = input.status === 'RESOLVED' || input.status === 'DISMISSED';
  const updated = await prisma.paymentReconciliationIssue.update({
    where: { id: existing.id },
    data: {
      status: input.status,
      resolutionNotes: input.resolutionNotes.trim(),
      resolvedById: isFinal ? actor.id : existing.resolvedById,
      resolvedAt: isFinal ? new Date() : null,
    },
    include: {
      resolvedBy: { select: { name: true } },
    },
  });

  await recordAuditLog({
    actor,
    action: `finance.reconciliation.${input.status.toLowerCase()}`,
    targetType: 'RECONCILIATION_ISSUE',
    targetId: updated.id,
    targetLabel: `${updated.issueReference} marked ${input.status}`,
    metadata: {
      workspaceId: context.workspaceId,
      issueType: updated.issueType,
      resolutionNotes: input.resolutionNotes.trim(),
    },
  });

  return serializeReconIssue(updated, profile.currencyFormat);
}
