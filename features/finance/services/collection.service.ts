import { prisma } from '@/lib/prisma';
import { recordAuditLog } from '@/lib/audit';
import { AuthError, type AuthUser } from '@/lib/rbac';
import { findActiveFinanceWorkspaceUsers } from '../repositories';
import type {
  AssignCollectionEmployeeInput,
  ListCollectionsQueryInput,
  ToggleInstallmentDisputeInput,
} from '../schemas/collection.schema';
import type {
  UpdateClientCommunicationPrefInput,
  UpdateReminderSettingsInput,
} from '../schemas/reminder-settings.schema';
import type {
  ClientCommunicationPreferenceDTO,
  ClientOutstandingSummaryDTO,
  CollectionChannelType,
  CollectionInstallmentItemDTO,
  CollectionPriority,
  CollectionsDashboardResponseDTO,
  ContactValidationStatus,
  FinanceAccessContextDTO,
  FinanceProfileDTO,
  FinanceReminderSettingsDTO,
  PaymentInstallmentStatus,
  PaymentScheduleStatus,
  ReminderChannelPreference,
  ReminderSettingsPageResponseDTO,
  WhatsAppApprovalStatus,
} from '../types';
import {
  deriveInstallmentCalculation,
  formatCurrencyPaise,
  getTodayIsoDateInTimezone,
  parseDecimalToPaise,
} from './payment-calculation.service';
import { inspectRazorpayConfig } from './razorpay.service';
import { inspectWhatsAppConfig } from './whatsapp.service';
import { inspectEmailConfig } from './email.service';
import { recordCollectionActivityTx } from './collection-activity.service';

export function diffIsoDays(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map((n) => Number.parseInt(n, 10));
  const [ty, tm, td] = toIso.split('-').map((n) => Number.parseInt(n, 10));
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / (24 * 60 * 60 * 1000));
}

export function computeCollectionPriority(
  daysOverdue: number,
  outstandingPaise: number
): CollectionPriority {
  if (daysOverdue >= 15 || (daysOverdue >= 7 && outstandingPaise >= 10000000)) {
    return 'CRITICAL';
  }
  if (daysOverdue >= 1) {
    return 'HIGH';
  }
  if (outstandingPaise >= 5000000) {
    return 'MEDIUM';
  }
  return 'LOW';
}

export function serializeReminderSettings(row: {
  id: string;
  workspaceId: string;
  isEnabled: boolean;
  timezone: string;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  defaultChannelsJson: string;
  maxAttemptsPerJob: number;
  retryIntervalMinutes: number;
  attachPaymentLink: boolean;
  defaultWhatsappTemplateName: string;
  defaultWhatsappTemplateLanguage: string;
  whatsappTemplateApprovalStatus: string;
  financeSupportEmail: string;
  financeSupportPhone: string;
  schedulerBatchSize: number;
  lastSchedulerRunAt: Date | null;
  lastSchedulerRunStatus: string;
  lastSchedulerRunSummary: string;
  updatedAt: Date;
}): FinanceReminderSettingsDTO {
  let defaultChannels: CollectionChannelType[] = ['EMAIL'];
  try {
    const parsed = JSON.parse(row.defaultChannelsJson);
    if (Array.isArray(parsed) && parsed.length > 0) {
      defaultChannels = parsed.filter(
        (ch): ch is CollectionChannelType => ch === 'EMAIL' || ch === 'WHATSAPP'
      );
    }
  } catch {
    defaultChannels = ['EMAIL'];
  }

  return {
    id: row.id,
    workspaceId: row.workspaceId,
    isEnabled: row.isEnabled,
    timezone: row.timezone,
    quietHoursEnabled: row.quietHoursEnabled,
    quietHoursStart: row.quietHoursStart,
    quietHoursEnd: row.quietHoursEnd,
    defaultChannels: defaultChannels.length > 0 ? defaultChannels : ['EMAIL'],
    maxAttemptsPerJob: row.maxAttemptsPerJob,
    retryIntervalMinutes: row.retryIntervalMinutes,
    attachPaymentLink: row.attachPaymentLink,
    defaultWhatsappTemplateName: row.defaultWhatsappTemplateName,
    defaultWhatsappTemplateLanguage: row.defaultWhatsappTemplateLanguage,
    whatsappTemplateApprovalStatus:
      row.whatsappTemplateApprovalStatus as WhatsAppApprovalStatus,
    financeSupportEmail: row.financeSupportEmail,
    financeSupportPhone: row.financeSupportPhone,
    schedulerBatchSize: row.schedulerBatchSize,
    lastSchedulerRunAt: row.lastSchedulerRunAt
      ? row.lastSchedulerRunAt.toISOString()
      : null,
    lastSchedulerRunStatus: row.lastSchedulerRunStatus,
    lastSchedulerRunSummary: row.lastSchedulerRunSummary,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getOrInitializeReminderSettings(
  workspaceId: string
): Promise<FinanceReminderSettingsDTO> {
  const existing = await prisma.financeReminderSettings.findUnique({
    where: { workspaceId },
  });
  if (existing) {
    return serializeReminderSettings(existing);
  }

  const created = await prisma.financeReminderSettings.create({
    data: {
      workspaceId,
      isEnabled: false,
      timezone: 'Asia/Kolkata',
      quietHoursEnabled: true,
      quietHoursStart: '21:00',
      quietHoursEnd: '09:00',
      defaultChannelsJson: JSON.stringify(['EMAIL']),
      maxAttemptsPerJob: 3,
      retryIntervalMinutes: 60,
      attachPaymentLink: true,
      whatsappTemplateApprovalStatus: 'UNVERIFIED',
    },
  });

  return serializeReminderSettings(created);
}

export interface CollectionInstallmentSnapshot {
  installmentId: string;
  installmentReference: string;
  name: string;
  sequenceNumber: number;
  scheduleId: string;
  scheduleReference: string;
  scheduleStatus: PaymentScheduleStatus;
  projectId: string | null;
  projectName: string | null;
  clientId: string;
  clientName: string;
  clientCode: string;
  clientEmail: string;
  clientPhone: string;
  assignedEmployeeId: string | null;
  assignedEmployeeName: string | null;
  dueDate: string;
  daysUntilDue: number;
  daysOverdue: number;
  priority: CollectionPriority;
  effectiveStatus: PaymentInstallmentStatus;
  currency: string;
  scheduledPaise: number;
  verifiedPaidPaise: number;
  pendingVerificationPaise: number;
  outstandingPaise: number;
  activeDispute: boolean;
  disputeNotes: string;
  whatsappEnabled: boolean;
  emailEnabled: boolean;
  preferredChannel: ReminderChannelPreference;
  contactValidationStatus: ContactValidationStatus;
  optedOut: boolean;
  optOutReason: string;
  communicationRestrictionReason: string;
  activePaymentLinkId: string | null;
  activePaymentLinkUrl: string | null;
  lastReminderAt: string | null;
  lastReminderStatus: string | null;
  totalRemindersSent: number;
}

export async function loadCollectionsDashboard(
  context: FinanceAccessContextDTO,
  profile: FinanceProfileDTO,
  query: ListCollectionsQueryInput
): Promise<CollectionsDashboardResponseDTO> {
  if (!context.capabilities.includes('finance.collections.view')) {
    throw new AuthError(
      'Forbidden: You do not have permission to view Collections.',
      403
    );
  }

  const todayDate = getTodayIsoDateInTimezone(profile.timezone);
  const now = new Date();
  const monthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
  );
  const currency = profile.defaultCurrency || 'INR';
  const locale = profile.currencyFormat;

  const installmentWhere = {
    workspaceId: context.workspaceId,
    paymentSchedule: {
      status: {
        in: ['ACTIVE' as const, 'PARTIALLY_PAID' as const, 'COMPLETED' as const],
      },
    },
    ...(query.clientId !== 'ALL' ? { clientId: query.clientId } : {}),
    ...(query.dueFrom || query.dueTo
      ? {
          dueDate: {
            ...(query.dueFrom ? { gte: query.dueFrom } : {}),
            ...(query.dueTo ? { lte: query.dueTo } : {}),
          },
        }
      : {}),
  };

  const [
    installmentRows,
    manualInstallmentGroups,
    txInstallmentGroups,
    refundInstallmentGroups,
    reminderJobGroups,
    verifiedManualThisMonthAgg,
    capturedGatewayThisMonthAgg,
    processedRefundsThisMonthAgg,
    clientRows,
    employeeRows,
  ] = await Promise.all([
    prisma.paymentInstallment.findMany({
      where: installmentWhere,
      include: {
        paymentSchedule: {
          select: {
            id: true,
            scheduleReference: true,
            status: true,
            currency: true,
            projectId: true,
            project: { select: { name: true } },
            assignedEmployeeId: true,
            assignedEmployee: { select: { name: true } },
          },
        },
        collectionAssignee: { select: { id: true, name: true } },
        client: {
          select: {
            id: true,
            name: true,
            code: true,
            contactEmail: true,
            phone: true,
            communicationPref: true,
          },
        },
      },
      orderBy: [{ dueDate: 'asc' }, { sequenceNumber: 'asc' }],
    }),
    prisma.manualPaymentRecord.groupBy({
      by: ['paymentInstallmentId', 'verificationStatus'],
      where: {
        workspaceId: context.workspaceId,
        verificationStatus: { in: ['VERIFIED', 'PENDING_VERIFICATION'] },
        paymentInstallment: installmentWhere,
      },
      _sum: { amount: true },
    }),
    prisma.paymentTransaction.groupBy({
      by: ['paymentInstallmentId'],
      where: {
        workspaceId: context.workspaceId,
        gatewayStatus: 'CAPTURED',
        paymentInstallment: installmentWhere,
      },
      _sum: { amount: true },
    }),
    prisma.paymentRefund.groupBy({
      by: ['paymentInstallmentId'],
      where: {
        workspaceId: context.workspaceId,
        status: 'PROCESSED',
        paymentInstallment: installmentWhere,
      },
      _sum: { amount: true },
    }),
    prisma.financeReminderJob.groupBy({
      by: ['status'],
      where: { workspaceId: context.workspaceId },
      _count: { _all: true },
    }),
    prisma.manualPaymentRecord.aggregate({
      where: {
        workspaceId: context.workspaceId,
        verificationStatus: 'VERIFIED',
        verifiedAt: { gte: monthStart },
      },
      _sum: { amount: true },
    }),
    prisma.paymentTransaction.aggregate({
      where: {
        workspaceId: context.workspaceId,
        gatewayStatus: 'CAPTURED',
        createdAt: { gte: monthStart },
      },
      _sum: { amount: true },
    }),
    prisma.paymentRefund.aggregate({
      where: {
        workspaceId: context.workspaceId,
        status: 'PROCESSED',
        processedAt: { gte: monthStart },
      },
      _sum: { amount: true },
    }),
    prisma.driveClient.findMany({
      where: { workspaceId: context.workspaceId, status: 'ACTIVE' },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        code: true,
        contactPerson: true,
        industry: true,
        status: true,
      },
    }),
    findActiveFinanceWorkspaceUsers(context.workspaceId),
  ]);

  const manualVerifiedMap = new Map<string, number>();
  const pendingManualMap = new Map<string, number>();
  for (const g of manualInstallmentGroups) {
    const amt = parseDecimalToPaise(g._sum.amount?.toString() ?? '0');
    if (g.verificationStatus === 'VERIFIED') {
      manualVerifiedMap.set(
        g.paymentInstallmentId,
        (manualVerifiedMap.get(g.paymentInstallmentId) ?? 0) + amt
      );
    } else if (g.verificationStatus === 'PENDING_VERIFICATION') {
      pendingManualMap.set(
        g.paymentInstallmentId,
        (pendingManualMap.get(g.paymentInstallmentId) ?? 0) + amt
      );
    }
  }

  const gatewayCapturedMap = new Map<string, number>(
    txInstallmentGroups.map((g) => [
      g.paymentInstallmentId,
      parseDecimalToPaise(g._sum.amount?.toString() ?? '0'),
    ])
  );
  const refundedMap = new Map<string, number>(
    refundInstallmentGroups.map((g) => [
      g.paymentInstallmentId,
      parseDecimalToPaise(g._sum.amount?.toString() ?? '0'),
    ])
  );

  let totalOutstandingPaise = 0;
  let totalOverduePaise = 0;
  let dueTodayPaise = 0;
  let dueTodayCount = 0;
  let dueNext7DaysPaise = 0;
  let dueNext7DaysCount = 0;
  let partiallyPaidCount = 0;
  let partiallyPaidRemainingPaise = 0;
  let pendingVerificationPaise = 0;

  const clientMap = new Map<string, ClientOutstandingSummaryDTO>();
  const allOpenItems: CollectionInstallmentItemDTO[] = [];

  for (const row of installmentRows) {
    const scheduledPaise = parseDecimalToPaise(row.amount.toString());
    const manualVerified = manualVerifiedMap.get(row.id) ?? 0;
    const pendingManual = pendingManualMap.get(row.id) ?? 0;
    const gatewayCaptured = gatewayCapturedMap.get(row.id) ?? 0;
    const refunded = refundedMap.get(row.id) ?? 0;

    const verifiedPaidPaise = Math.max(
      0,
      manualVerified + gatewayCaptured - refunded
    );

    const scheduleStatus = row.paymentSchedule.status as PaymentScheduleStatus;
    const calc = deriveInstallmentCalculation({
      scheduledPaise,
      verifiedPaidPaise,
      pendingPaise: pendingManual,
      scheduleStatus,
      dueDate: row.dueDate,
      todayDate,
    });

    pendingVerificationPaise += pendingManual;

    if (calc.remainingPaise <= 0 || calc.effectiveStatus === 'CANCELLED') {
      continue;
    }

    const instCurrency = row.paymentSchedule.currency || currency;
    const daysUntilDue = diffIsoDays(todayDate, row.dueDate);
    const daysOverdue = daysUntilDue < 0 ? Math.abs(daysUntilDue) : 0;

    totalOutstandingPaise += calc.remainingPaise;
    if (daysOverdue > 0) {
      totalOverduePaise += calc.remainingPaise;
    }
    if (daysUntilDue === 0) {
      dueTodayCount += 1;
      dueTodayPaise += calc.remainingPaise;
    }
    if (daysUntilDue >= 0 && daysUntilDue <= 7) {
      dueNext7DaysCount += 1;
      dueNext7DaysPaise += calc.remainingPaise;
    }
    if (calc.effectiveStatus === 'PARTIALLY_PAID') {
      partiallyPaidCount += 1;
      partiallyPaidRemainingPaise += calc.remainingPaise;
    }

    const pref = row.client.communicationPref;
    const existingClientSummary = clientMap.get(row.client.id) ?? {
      clientId: row.client.id,
      clientName: row.client.name,
      clientCode: row.client.code,
      contactEmail: row.client.contactEmail,
      phone: row.client.phone,
      currency: instCurrency,
      totalOutstandingPaise: 0,
      totalOutstandingDisplay: '',
      overduePaise: 0,
      overdueDisplay: '',
      openInstallmentsCount: 0,
      overdueInstallmentsCount: 0,
      optedOut: pref?.optedOut ?? false,
      preferredChannel:
        (pref?.preferredChannel as ReminderChannelPreference) || 'EMAIL',
    };

    existingClientSummary.totalOutstandingPaise += calc.remainingPaise;
    existingClientSummary.openInstallmentsCount += 1;
    if (daysOverdue > 0) {
      existingClientSummary.overduePaise += calc.remainingPaise;
      existingClientSummary.overdueInstallmentsCount += 1;
    }
    clientMap.set(row.client.id, existingClientSummary);

    const assignedEmployeeId =
      row.collectionAssigneeId || row.paymentSchedule.assignedEmployeeId || null;
    const assignedEmployeeName =
      row.collectionAssignee?.name ||
      row.paymentSchedule.assignedEmployee?.name ||
      null;

    allOpenItems.push({
      installmentId: row.id,
      installmentReference: row.installmentReference,
      name: row.name,
      sequenceNumber: row.sequenceNumber,
      scheduleId: row.paymentSchedule.id,
      scheduleReference: row.paymentSchedule.scheduleReference,
      scheduleStatus,
      projectId: row.paymentSchedule.projectId,
      projectName: row.paymentSchedule.project?.name ?? null,
      clientId: row.client.id,
      clientName: row.client.name,
      clientCode: row.client.code,
      clientEmail: row.client.contactEmail,
      clientPhone: row.client.phone,
      assignedEmployeeId,
      assignedEmployeeName,
      dueDate: row.dueDate,
      daysUntilDue,
      daysOverdue,
      priority: computeCollectionPriority(daysOverdue, calc.remainingPaise),
      effectiveStatus: calc.effectiveStatus,
      currency: instCurrency,
      scheduledPaise,
      scheduledDisplay: formatCurrencyPaise(scheduledPaise, instCurrency, locale),
      verifiedPaidPaise,
      verifiedPaidDisplay: formatCurrencyPaise(verifiedPaidPaise, instCurrency, locale),
      pendingVerificationPaise: pendingManual,
      pendingVerificationDisplay: formatCurrencyPaise(pendingManual, instCurrency, locale),
      outstandingPaise: calc.remainingPaise,
      outstandingDisplay: formatCurrencyPaise(calc.remainingPaise, instCurrency, locale),
      activeDispute: row.activeDispute,
      disputeNotes: row.disputeNotes,
      optedOut: pref?.optedOut ?? false,
      communicationRestrictionReason:
        pref?.communicationRestrictionReason || pref?.optOutReason || '',
      contactValidationStatus:
        (pref?.contactValidationStatus as ContactValidationStatus) || 'UNVERIFIED',
      preferredChannel:
        (pref?.preferredChannel as ReminderChannelPreference) || 'EMAIL',
      activePaymentLinkId: null,
      activePaymentLinkUrl: null,
      lastReminderAt: null,
      lastReminderStatus: null,
      totalRemindersSent: 0,
    });
  }

  const clientSummaries = Array.from(clientMap.values())
    .map((c) => ({
      ...c,
      totalOutstandingDisplay: formatCurrencyPaise(
        c.totalOutstandingPaise,
        c.currency,
        locale
      ),
      overdueDisplay: formatCurrencyPaise(c.overduePaise, c.currency, locale),
    }))
    .sort((a, b) => b.totalOutstandingPaise - a.totalOutstandingPaise);

  let filtered = allOpenItems;

  if (query.bucket === 'OVERDUE') {
    filtered = filtered.filter((i) => i.daysOverdue > 0);
  } else if (query.bucket === 'DUE_TODAY') {
    filtered = filtered.filter((i) => i.daysUntilDue === 0);
  } else if (query.bucket === 'NEXT_7_DAYS') {
    filtered = filtered.filter((i) => i.daysUntilDue >= 0 && i.daysUntilDue <= 7);
  } else if (query.bucket === 'PARTIALLY_PAID') {
    filtered = filtered.filter((i) => i.effectiveStatus === 'PARTIALLY_PAID');
  } else if (query.bucket === 'PENDING_VERIFICATION') {
    filtered = filtered.filter((i) => i.pendingVerificationPaise > 0);
  }

  if (query.paymentStatus !== 'ALL') {
    filtered = filtered.filter((i) => i.effectiveStatus === query.paymentStatus);
  }

  if (query.assignedEmployeeId !== 'ALL') {
    filtered = filtered.filter(
      (i) => i.assignedEmployeeId === query.assignedEmployeeId
    );
  }

  const q = query.search.trim().toLowerCase();
  if (q) {
    filtered = filtered.filter(
      (i) =>
        i.clientName.toLowerCase().includes(q) ||
        i.clientCode.toLowerCase().includes(q) ||
        i.clientPhone.toLowerCase().includes(q) ||
        i.clientEmail.toLowerCase().includes(q) ||
        i.installmentReference.toLowerCase().includes(q) ||
        i.scheduleReference.toLowerCase().includes(q) ||
        (i.projectName ?? '').toLowerCase().includes(q)
    );
  }

  filtered.sort((a, b) => {
    switch (query.sortBy) {
      case 'DUE_DATE_ASC':
        return a.dueDate.localeCompare(b.dueDate);
      case 'OUTSTANDING_DESC':
        return b.outstandingPaise - a.outstandingPaise;
      case 'CLIENT_ASC':
        return a.clientName.localeCompare(b.clientName);
      case 'OVERDUE_DAYS_DESC':
      default:
        if (b.daysOverdue !== a.daysOverdue) {
          return b.daysOverdue - a.daysOverdue;
        }
        return a.dueDate.localeCompare(b.dueDate);
    }
  });

  const collectedManualMonth = parseDecimalToPaise(
    verifiedManualThisMonthAgg._sum.amount?.toString() ?? '0'
  );
  const collectedGatewayMonth = parseDecimalToPaise(
    capturedGatewayThisMonthAgg._sum.amount?.toString() ?? '0'
  );
  const refundedMonth = parseDecimalToPaise(
    processedRefundsThisMonthAgg._sum.amount?.toString() ?? '0'
  );
  const collectedThisMonthPaise = Math.max(
    0,
    collectedManualMonth + collectedGatewayMonth - refundedMonth
  );

  let remindersDeliveredCount = 0;
  let remindersSentCount = 0;
  let remindersFailedCount = 0;
  for (const jg of reminderJobGroups) {
    const c = jg._count._all;
    if (jg.status === 'DELIVERED' || jg.status === 'READ') {
      remindersDeliveredCount += c;
    }
    if (['SENT', 'ACCEPTED', 'DELIVERED', 'READ'].includes(jg.status)) {
      remindersSentCount += c;
    }
    if (jg.status === 'FAILED') {
      remindersFailedCount += c;
    }
  }

  const totalCount = filtered.length;
  const start = (query.page - 1) * query.pageSize;
  const pageItems = filtered.slice(start, start + query.pageSize);

  if (pageItems.length > 0) {
    const pageInstallmentIds = pageItems.map((i) => i.installmentId);
    const [pageLinks, latestPageJobs, dispatchedJobGroups] = await Promise.all([
      prisma.financePaymentLink.findMany({
        where: {
          workspaceId: context.workspaceId,
          paymentInstallmentId: { in: pageInstallmentIds },
          status: { in: ['CREATED', 'PARTIALLY_PAID'] },
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          paymentInstallmentId: true,
          shortUrl: true,
          expiresAt: true,
        },
      }),
      prisma.financeReminderJob.findMany({
        where: {
          workspaceId: context.workspaceId,
          paymentInstallmentId: { in: pageInstallmentIds },
        },
        distinct: ['paymentInstallmentId'],
        orderBy: { createdAt: 'desc' },
        select: {
          paymentInstallmentId: true,
          status: true,
          dispatchedAt: true,
          createdAt: true,
        },
      }),
      prisma.financeReminderJob.groupBy({
        by: ['paymentInstallmentId'],
        where: {
          workspaceId: context.workspaceId,
          paymentInstallmentId: { in: pageInstallmentIds },
          dispatchedAt: { not: null },
        },
        _count: { _all: true },
      }),
    ]);

    const activeLinkByInstallment = new Map<
      string,
      { id: string; shortUrl: string }
    >();
    for (const l of pageLinks) {
      if (
        !activeLinkByInstallment.has(l.paymentInstallmentId) &&
        l.shortUrl &&
        (!l.expiresAt || l.expiresAt > now)
      ) {
        activeLinkByInstallment.set(l.paymentInstallmentId, {
          id: l.id,
          shortUrl: l.shortUrl,
        });
      }
    }

    const latestJobByInstallment = new Map(
      latestPageJobs.map((j) => [j.paymentInstallmentId, j])
    );
    const dispatchedCountByInstallment = new Map(
      dispatchedJobGroups.map((g) => [g.paymentInstallmentId, g._count._all])
    );

    for (const item of pageItems) {
      const link = activeLinkByInstallment.get(item.installmentId);
      if (link) {
        item.activePaymentLinkId = link.id;
        item.activePaymentLinkUrl = link.shortUrl;
      }
      const latestJob = latestJobByInstallment.get(item.installmentId);
      if (latestJob) {
        item.lastReminderAt = latestJob.dispatchedAt
          ? latestJob.dispatchedAt.toISOString()
          : latestJob.createdAt
            ? latestJob.createdAt.toISOString()
            : null;
        item.lastReminderStatus = latestJob.status;
      }
      item.totalRemindersSent =
        dispatchedCountByInstallment.get(item.installmentId) ?? 0;
    }
  }

  return {
    context,
    profile,
    razorpayStatus: inspectRazorpayConfig(),
    whatsappStatus: inspectWhatsAppConfig(),
    emailStatus: inspectEmailConfig(),
    metrics: {
      totalOutstandingPaise,
      totalOutstandingDisplay: formatCurrencyPaise(
        totalOutstandingPaise,
        currency,
        locale
      ),
      totalOverduePaise,
      totalOverdueDisplay: formatCurrencyPaise(totalOverduePaise, currency, locale),
      dueTodayPaise,
      dueTodayDisplay: formatCurrencyPaise(dueTodayPaise, currency, locale),
      dueTodayCount,
      dueNext7DaysPaise,
      dueNext7DaysDisplay: formatCurrencyPaise(dueNext7DaysPaise, currency, locale),
      dueNext7DaysCount,
      partiallyPaidCount,
      partiallyPaidRemainingDisplay: formatCurrencyPaise(
        partiallyPaidRemainingPaise,
        currency,
        locale
      ),
      pendingVerificationPaise,
      pendingVerificationDisplay: formatCurrencyPaise(
        pendingVerificationPaise,
        currency,
        locale
      ),
      collectedThisMonthPaise,
      collectedThisMonthDisplay: formatCurrencyPaise(
        collectedThisMonthPaise,
        currency,
        locale
      ),
      remindersDeliveredCount,
      remindersSentCount,
      remindersFailedCount,
    },
    items: pageItems,
    totalCount,
    page: query.page,
    pageSize: query.pageSize,
    clientSummaries,
    clients: clientRows,
    employees: employeeRows.map((emp) => ({
      id: emp.id,
      name: emp.name,
      email: emp.email,
      departmentName: emp.department.name,
    })),
  };
}

export async function assignInstallmentCollectionEmployee(
  actor: AuthUser,
  context: FinanceAccessContextDTO,
  input: AssignCollectionEmployeeInput
): Promise<void> {
  if (!context.capabilities.includes('finance.collections.assign')) {
    throw new AuthError(
      'Forbidden: Only authorized Finance Admins can assign collection ownership.',
      403
    );
  }

  const installment = await prisma.paymentInstallment.findFirst({
    where: {
      id: input.installmentId,
      workspaceId: context.workspaceId,
    },
    include: {
      client: { select: { id: true, name: true } },
    },
  });
  if (!installment) {
    throw new AuthError('Installment not found in this workspace.', 404);
  }

  let assigneeName: string | null = null;
  if (input.employeeId) {
    const employee = await prisma.user.findFirst({
      where: {
        id: input.employeeId,
        workspaceId: context.workspaceId,
        status: 'ACTIVE',
        deletedAt: null,
      },
      select: { id: true, name: true },
    });
    if (!employee) {
      throw new AuthError('Selected employee must be an active user in this workspace.', 400);
    }
    assigneeName = employee.name;
  }

  await prisma.$transaction(async (tx) => {
    await tx.paymentInstallment.update({
      where: { id: installment.id },
      data: { collectionAssigneeId: input.employeeId || null },
    });

    await recordCollectionActivityTx(tx, {
      workspaceId: context.workspaceId,
      clientId: installment.clientId,
      paymentScheduleId: installment.paymentScheduleId,
      paymentInstallmentId: installment.id,
      activityType: 'COLLECTION_ASSIGNED',
      summary: assigneeName
        ? `Collection assigned to ${assigneeName}`
        : 'Collection assignee cleared',
      notes: input.notes,
      assignedEmployeeId: input.employeeId || null,
      actorId: actor.id,
      actorName: actor.name,
    });
  });

  await recordAuditLog({
    actor,
    action: 'FINANCE_COLLECTION_ASSIGNED',
    targetType: 'FINANCE_COLLECTION',
    targetId: installment.id,
    targetLabel: `${installment.installmentReference} (${installment.client.name})`,
    metadata: {
      workspaceId: context.workspaceId,
      assignedEmployeeId: input.employeeId,
      assignedEmployeeName: assigneeName,
    },
  });
}

export async function toggleInstallmentDisputeStatus(
  actor: AuthUser,
  context: FinanceAccessContextDTO,
  input: ToggleInstallmentDisputeInput
): Promise<void> {
  if (!context.capabilities.includes('finance.collections.manage')) {
    throw new AuthError(
      'Forbidden: Only authorized Finance Admins can update payment dispute holds.',
      403
    );
  }

  const installment = await prisma.paymentInstallment.findFirst({
    where: {
      id: input.installmentId,
      workspaceId: context.workspaceId,
    },
    include: { client: { select: { id: true, name: true } } },
  });
  if (!installment) {
    throw new AuthError('Installment not found in this workspace.', 404);
  }

  await prisma.$transaction(async (tx) => {
    await tx.paymentInstallment.update({
      where: { id: installment.id },
      data: {
        activeDispute: input.activeDispute,
        disputeNotes: input.disputeNotes,
      },
    });

    if (input.activeDispute) {
      await tx.financeReminderJob.updateMany({
        where: {
          workspaceId: context.workspaceId,
          paymentInstallmentId: installment.id,
          status: 'SCHEDULED',
        },
        data: {
          status: 'CANCELLED',
          skipOrCancelReason: 'Installment marked with active payment dispute.',
        },
      });
    }

    await recordCollectionActivityTx(tx, {
      workspaceId: context.workspaceId,
      clientId: installment.clientId,
      paymentScheduleId: installment.paymentScheduleId,
      paymentInstallmentId: installment.id,
      activityType: input.activeDispute ? 'REMINDER_CANCELLED' : 'MANUAL_FOLLOWUP',
      summary: input.activeDispute
        ? 'Active payment dispute flagged; reminders suspended'
        : 'Payment dispute flag cleared',
      notes: input.disputeNotes,
      actorId: actor.id,
      actorName: actor.name,
    });
  });

  await recordAuditLog({
    actor,
    action: input.activeDispute
      ? 'FINANCE_COLLECTION_DISPUTE_FLAGGED'
      : 'FINANCE_COLLECTION_DISPUTE_CLEARED',
    targetType: 'FINANCE_COLLECTION',
    targetId: installment.id,
    targetLabel: `${installment.installmentReference} (${installment.client.name})`,
    metadata: {
      workspaceId: context.workspaceId,
      activeDispute: input.activeDispute,
    },
  });
}

export async function loadReminderSettingsPageData(
  context: FinanceAccessContextDTO,
  profile: FinanceProfileDTO
): Promise<ReminderSettingsPageResponseDTO> {
  if (!context.capabilities.includes('finance.collections.view')) {
    throw new AuthError(
      'Forbidden: You do not have permission to view reminder settings.',
      403
    );
  }

  const [settings, clientRows] = await Promise.all([
    getOrInitializeReminderSettings(context.workspaceId),
    prisma.driveClient.findMany({
      where: { workspaceId: context.workspaceId, status: 'ACTIVE' },
      include: { communicationPref: true },
      orderBy: { name: 'asc' },
    }),
  ]);

  const clientPreferences: ClientCommunicationPreferenceDTO[] = clientRows.map(
    (c) => {
      const pref = c.communicationPref;
      return {
        id: pref?.id ?? `default-${c.id}`,
        clientId: c.id,
        clientName: c.name,
        clientCode: c.code,
        contactEmail: c.contactEmail,
        phone: c.phone,
        whatsappEnabled: pref?.whatsappEnabled ?? true,
        emailEnabled: pref?.emailEnabled ?? true,
        preferredChannel:
          (pref?.preferredChannel as ReminderChannelPreference) || 'EMAIL',
        contactValidationStatus:
          (pref?.contactValidationStatus as ContactValidationStatus) ||
          'UNVERIFIED',
        optedOut: pref?.optedOut ?? false,
        optOutReason: pref?.optOutReason ?? '',
        communicationRestrictionReason:
          pref?.communicationRestrictionReason ?? '',
        lastReminderSentAt: pref?.lastReminderSentAt
          ? pref.lastReminderSentAt.toISOString()
          : null,
        updatedAt: pref?.updatedAt
          ? pref.updatedAt.toISOString()
          : c.updatedAt.toISOString(),
      };
    }
  );

  const cronConfigured = Boolean(process.env.CRON_SECRET?.trim());

  return {
    context,
    profile,
    settings,
    whatsappStatus: inspectWhatsAppConfig(),
    emailStatus: inspectEmailConfig(),
    razorpayStatus: inspectRazorpayConfig(),
    clientPreferences,
    // PAUSED FOR VERCEL HOBBY DEPLOYMENT — original hint:
    // ? 'CRON_SECRET is set on server. Production endpoint POST /api/cron/finance-reminders (Vercel Cron: hourly "0 * * * *" in vercel.json) accepts signed Bearer execution.'
    cronConfiguredHint: cronConfigured
      ? 'Automatic Vercel Cron is temporarily paused for Hobby deployment. CRON_SECRET is configured, and Finance reminders can still be triggered manually from Collections.'
      : 'Automatic Vercel Cron is temporarily paused for Hobby deployment and CRON_SECRET is not set. Manual reminder dispatches remain available in Collections.',
  };
}

export async function updateReminderSettings(
  actor: AuthUser,
  context: FinanceAccessContextDTO,
  input: UpdateReminderSettingsInput
): Promise<FinanceReminderSettingsDTO> {
  if (!context.capabilities.includes('finance.reminders.configure')) {
    throw new AuthError(
      'Forbidden: Only Finance Admins can modify workspace reminder settings.',
      403
    );
  }

  await getOrInitializeReminderSettings(context.workspaceId);

  const updated = await prisma.financeReminderSettings.update({
    where: { workspaceId: context.workspaceId },
    data: {
      isEnabled: input.isEnabled,
      timezone: input.timezone,
      quietHoursEnabled: input.quietHoursEnabled,
      quietHoursStart: input.quietHoursStart,
      quietHoursEnd: input.quietHoursEnd,
      defaultChannelsJson: JSON.stringify(Array.from(new Set(input.defaultChannels))),
      maxAttemptsPerJob: input.maxAttemptsPerJob,
      retryIntervalMinutes: input.retryIntervalMinutes,
      attachPaymentLink: input.attachPaymentLink,
      defaultWhatsappTemplateName: input.defaultWhatsappTemplateName,
      defaultWhatsappTemplateLanguage: input.defaultWhatsappTemplateLanguage,
      whatsappTemplateApprovalStatus: input.whatsappTemplateApprovalStatus,
      financeSupportEmail: input.financeSupportEmail,
      financeSupportPhone: input.financeSupportPhone,
      schedulerBatchSize: input.schedulerBatchSize,
      updatedById: actor.id,
    },
  });

  await recordAuditLog({
    actor,
    action: 'FINANCE_REMINDER_SETTINGS_UPDATED',
    targetType: 'REMINDER_SETTINGS',
    targetId: updated.id,
    targetLabel: `Workspace ${context.workspaceName} Reminder Settings`,
    metadata: {
      workspaceId: context.workspaceId,
      isEnabled: updated.isEnabled,
      quietHoursEnabled: updated.quietHoursEnabled,
      timezone: updated.timezone,
      maxAttemptsPerJob: updated.maxAttemptsPerJob,
      whatsappTemplateApprovalStatus: updated.whatsappTemplateApprovalStatus,
    },
  });

  return serializeReminderSettings(updated);
}

export async function updateClientCommunicationPreference(
  actor: AuthUser,
  context: FinanceAccessContextDTO,
  input: UpdateClientCommunicationPrefInput
): Promise<ClientCommunicationPreferenceDTO> {
  if (!context.capabilities.includes('finance.collections.manage')) {
    throw new AuthError(
      'Forbidden: Only authorized Finance Admins can update client communication preferences.',
      403
    );
  }

  const client = await prisma.driveClient.findFirst({
    where: { id: input.clientId, workspaceId: context.workspaceId },
    select: {
      id: true,
      name: true,
      code: true,
      contactEmail: true,
      phone: true,
    },
  });
  if (!client) {
    throw new AuthError('Client not found in this workspace.', 404);
  }

  const saved = await prisma.$transaction(async (tx) => {
    const row = await tx.clientCommunicationPreference.upsert({
      where: { clientId: client.id },
      create: {
        workspaceId: context.workspaceId,
        clientId: client.id,
        whatsappEnabled: input.whatsappEnabled,
        emailEnabled: input.emailEnabled,
        preferredChannel: input.preferredChannel,
        contactValidationStatus: input.contactValidationStatus,
        optedOut: input.optedOut,
        optOutReason: input.optOutReason,
        communicationRestrictionReason: input.communicationRestrictionReason,
        updatedById: actor.id,
      },
      update: {
        whatsappEnabled: input.whatsappEnabled,
        emailEnabled: input.emailEnabled,
        preferredChannel: input.preferredChannel,
        contactValidationStatus: input.contactValidationStatus,
        optedOut: input.optedOut,
        optOutReason: input.optOutReason,
        communicationRestrictionReason: input.communicationRestrictionReason,
        updatedById: actor.id,
      },
    });

    if (input.optedOut || input.communicationRestrictionReason.trim().length > 0) {
      await tx.financeReminderJob.updateMany({
        where: {
          workspaceId: context.workspaceId,
          clientId: client.id,
          status: 'SCHEDULED',
        },
        data: {
          status: 'CANCELLED',
          skipOrCancelReason:
            input.communicationRestrictionReason.trim() ||
            input.optOutReason.trim() ||
            'Client opted out or restricted.',
        },
      });
    }

    await recordCollectionActivityTx(tx, {
      workspaceId: context.workspaceId,
      clientId: client.id,
      activityType: 'PREFERENCE_UPDATED',
      summary: input.optedOut
        ? 'Client opted out of payment reminders'
        : `Communication preferences updated (${input.preferredChannel})`,
      notes:
        input.communicationRestrictionReason ||
        input.optOutReason ||
        `Email: ${input.emailEnabled ? 'ON' : 'OFF'}, WhatsApp: ${input.whatsappEnabled ? 'ON' : 'OFF'}`,
      actorId: actor.id,
      actorName: actor.name,
    });

    return row;
  });

  await recordAuditLog({
    actor,
    action: 'FINANCE_CLIENT_COMM_PREF_UPDATED',
    targetType: 'CLIENT_COMM_PREF',
    targetId: saved.id,
    targetLabel: `${client.name} (${client.code})`,
    metadata: {
      workspaceId: context.workspaceId,
      clientId: client.id,
      optedOut: saved.optedOut,
      preferredChannel: saved.preferredChannel,
    },
  });

  return {
    id: saved.id,
    clientId: client.id,
    clientName: client.name,
    clientCode: client.code,
    contactEmail: client.contactEmail,
    phone: client.phone,
    whatsappEnabled: saved.whatsappEnabled,
    emailEnabled: saved.emailEnabled,
    preferredChannel: saved.preferredChannel as ReminderChannelPreference,
    contactValidationStatus:
      saved.contactValidationStatus as ContactValidationStatus,
    optedOut: saved.optedOut,
    optOutReason: saved.optOutReason,
    communicationRestrictionReason: saved.communicationRestrictionReason,
    lastReminderSentAt: saved.lastReminderSentAt
      ? saved.lastReminderSentAt.toISOString()
      : null,
    updatedAt: saved.updatedAt.toISOString(),
  };
}
