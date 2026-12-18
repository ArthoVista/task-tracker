import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { recordAuditLog } from '@/lib/audit';
import { AuthError, type AuthUser } from '@/lib/rbac';
import type {
  ListRemindersQueryInput,
  ReminderRuleInput,
  ToggleReminderRuleInput,
} from '../schemas/reminder.schema';
import type {
  CollectionChannelType,
  FinanceAccessContextDTO,
  FinanceProfileDTO,
  FinanceReminderRuleDTO,
  PaymentScheduleStatus,
  ReminderRuleTriggerType,
  RemindersManagementResponseDTO,
} from '../types';
import {
  deriveInstallmentCalculation,
  getTodayIsoDateInTimezone,
  parseDecimalToPaise,
} from './payment-calculation.service';
import {
  diffIsoDays,
  getOrInitializeReminderSettings,
} from './collection.service';
import {
  dispatchReminderJobWithLock,
  isWithinQuietHours,
  serializeReminderJob,
} from './reminder-dispatch.service';
import { inspectEmailConfig, type EmailTransport } from './email.service';
import { inspectWhatsAppConfig, type WhatsAppTransport } from './whatsapp.service';
import { inspectRazorpayConfig, type RazorpayGatewayClient } from './razorpay.service';

export const RECOMMENDED_DEFAULT_REMINDER_RULES: Array<
  Omit<ReminderRuleInput, 'workspaceId' | 'ruleId'>
> = [
  {
    name: 'Upcoming Installment (3 Days Before Due)',
    triggerType: 'BEFORE_DUE',
    dayOffset: 3,
    repeatIntervalDays: null,
    maxOccurrences: 1,
    channels: ['EMAIL'],
    isEnabled: true,
    whatsappTemplateName: '',
    whatsappTemplateLanguage: 'en',
    whatsappTemplateApproved: false,
    emailSubjectTemplate:
      'Upcoming Payment: {{installmentReference}} due {{dueDate}}',
    priorityOrder: 1,
  },
  {
    name: 'Due Date Notice (On Due Date)',
    triggerType: 'ON_DUE',
    dayOffset: 0,
    repeatIntervalDays: null,
    maxOccurrences: 1,
    channels: ['EMAIL', 'WHATSAPP'],
    isEnabled: true,
    whatsappTemplateName: '',
    whatsappTemplateLanguage: 'en',
    whatsappTemplateApproved: false,
    emailSubjectTemplate:
      'Payment Due Today: {{installmentReference}} ({{amountDue}})',
    priorityOrder: 2,
  },
  {
    name: 'Early Overdue Reminder (+3 Days)',
    triggerType: 'AFTER_DUE',
    dayOffset: 3,
    repeatIntervalDays: null,
    maxOccurrences: 1,
    channels: ['EMAIL', 'WHATSAPP'],
    isEnabled: true,
    whatsappTemplateName: '',
    whatsappTemplateLanguage: 'en',
    whatsappTemplateApproved: false,
    emailSubjectTemplate:
      'Overdue Payment Notice: {{installmentReference}} due {{dueDate}}',
    priorityOrder: 3,
  },
  {
    name: 'Escalated Overdue (+7 Days)',
    triggerType: 'AFTER_DUE',
    dayOffset: 7,
    repeatIntervalDays: null,
    maxOccurrences: 1,
    channels: ['EMAIL', 'WHATSAPP'],
    isEnabled: true,
    whatsappTemplateName: '',
    whatsappTemplateLanguage: 'en',
    whatsappTemplateApproved: false,
    emailSubjectTemplate:
      'Action Required: {{installmentReference}} overdue by 7 days',
    priorityOrder: 4,
  },
  {
    name: 'Recurring Overdue Follow-up (Every 7 Days After +14)',
    triggerType: 'RECURRING_OVERDUE',
    dayOffset: 14,
    repeatIntervalDays: 7,
    maxOccurrences: 4,
    channels: ['EMAIL'],
    isEnabled: false,
    whatsappTemplateName: '',
    whatsappTemplateLanguage: 'en',
    whatsappTemplateApproved: false,
    emailSubjectTemplate:
      'Outstanding Balance Reminder: {{installmentReference}}',
    priorityOrder: 5,
  },
];

export function serializeReminderRule(row: {
  id: string;
  workspaceId: string;
  name: string;
  triggerType: string;
  dayOffset: number;
  repeatIntervalDays: number | null;
  maxOccurrences: number;
  channelsJson: string;
  isEnabled: boolean;
  whatsappTemplateName: string;
  whatsappTemplateLanguage: string;
  whatsappTemplateApproved: boolean;
  emailSubjectTemplate: string;
  priorityOrder: number;
  updatedAt: Date;
}): FinanceReminderRuleDTO {
  let channels: CollectionChannelType[] = ['EMAIL'];
  try {
    const parsed = JSON.parse(row.channelsJson);
    if (Array.isArray(parsed)) {
      channels = parsed.filter(
        (c): c is CollectionChannelType => c === 'EMAIL' || c === 'WHATSAPP'
      );
    }
  } catch {
    channels = ['EMAIL'];
  }

  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    triggerType: row.triggerType as ReminderRuleTriggerType,
    dayOffset: row.dayOffset,
    repeatIntervalDays: row.repeatIntervalDays,
    maxOccurrences: row.maxOccurrences,
    channels: channels.length > 0 ? channels : ['EMAIL'],
    isEnabled: row.isEnabled,
    whatsappTemplateName: row.whatsappTemplateName,
    whatsappTemplateLanguage: row.whatsappTemplateLanguage,
    whatsappTemplateApproved: row.whatsappTemplateApproved,
    emailSubjectTemplate: row.emailSubjectTemplate,
    priorityOrder: row.priorityOrder,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function computeDueRuleOccurrenceKey(params: {
  ruleId: string;
  triggerType: ReminderRuleTriggerType;
  dayOffset: number;
  repeatIntervalDays: number | null;
  maxOccurrences: number;
  dueDateIso: string;
  todayIso: string;
}): { shouldSchedule: boolean; occurrenceKey: string; occurrenceIndex: number } {
  const daysUntilDue = diffIsoDays(params.todayIso, params.dueDateIso);
  const daysOverdue = daysUntilDue < 0 ? Math.abs(daysUntilDue) : 0;

  switch (params.triggerType) {
    case 'BEFORE_DUE': {
      const match = daysUntilDue === params.dayOffset;
      return {
        shouldSchedule: match,
        occurrenceKey: `RULE:${params.ruleId}:BEFORE:${params.dayOffset}:DUE:${params.dueDateIso}`,
        occurrenceIndex: 1,
      };
    }
    case 'ON_DUE': {
      const match = daysUntilDue === 0;
      return {
        shouldSchedule: match,
        occurrenceKey: `RULE:${params.ruleId}:ONDUE:DUE:${params.dueDateIso}`,
        occurrenceIndex: 1,
      };
    }
    case 'AFTER_DUE': {
      const match = daysOverdue === params.dayOffset;
      return {
        shouldSchedule: match,
        occurrenceKey: `RULE:${params.ruleId}:AFTER:${params.dayOffset}:DUE:${params.dueDateIso}`,
        occurrenceIndex: 1,
      };
    }
    case 'RECURRING_OVERDUE': {
      const interval = Math.max(1, params.repeatIntervalDays ?? 7);
      if (daysOverdue < params.dayOffset) {
        return { shouldSchedule: false, occurrenceKey: '', occurrenceIndex: 0 };
      }
      const elapsed = daysOverdue - params.dayOffset;
      if (elapsed % interval !== 0) {
        return { shouldSchedule: false, occurrenceKey: '', occurrenceIndex: 0 };
      }
      const occIndex = Math.floor(elapsed / interval) + 1;
      if (occIndex > params.maxOccurrences) {
        return { shouldSchedule: false, occurrenceKey: '', occurrenceIndex: 0 };
      }
      return {
        shouldSchedule: true,
        occurrenceKey: `RULE:${params.ruleId}:REC:${occIndex}:DUE:${params.dueDateIso}`,
        occurrenceIndex: occIndex,
      };
    }
  }
}

export async function listRemindersData(
  context: FinanceAccessContextDTO,
  profile: FinanceProfileDTO,
  query: ListRemindersQueryInput
): Promise<RemindersManagementResponseDTO> {
  if (!context.capabilities.includes('finance.reminders.view')) {
    throw new AuthError(
      'Forbidden: You do not have permission to view payment reminders.',
      403
    );
  }

  const q = query.search.trim();
  const jobWhere: Prisma.FinanceReminderJobWhereInput = {
    workspaceId: context.workspaceId,
    ...(query.status !== 'ALL' ? { status: query.status } : {}),
    ...(query.channel !== 'ALL' ? { channel: query.channel } : {}),
    ...(q
      ? {
          OR: [
            { jobReference: { contains: q, mode: 'insensitive' } },
            { client: { name: { contains: q, mode: 'insensitive' } } },
            {
              paymentInstallment: {
                installmentReference: { contains: q, mode: 'insensitive' },
              },
            },
            {
              paymentSchedule: {
                scheduleReference: { contains: q, mode: 'insensitive' },
              },
            },
            { rule: { name: { contains: q, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [settings, ruleRows, totalJobsCount, jobRows] = await Promise.all([
    getOrInitializeReminderSettings(context.workspaceId),
    prisma.financeReminderRule.findMany({
      where: { workspaceId: context.workspaceId },
      orderBy: [{ priorityOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.financeReminderJob.count({ where: jobWhere }),
    prisma.financeReminderJob.findMany({
      where: jobWhere,
      include: {
        client: { select: { name: true } },
        paymentSchedule: { select: { scheduleReference: true } },
        paymentInstallment: {
          select: { installmentReference: true, name: true, dueDate: true },
        },
        rule: { select: { name: true } },
        paymentLink: { select: { shortUrl: true } },
        deliveries: {
          orderBy: { attemptNumber: 'desc' },
          take: 1,
          select: {
            id: true,
            provider: true,
            providerMessageId: true,
            status: true,
            templateName: true,
            failureReason: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.pageSize,
    }),
  ]);

  return {
    context,
    profile,
    whatsappStatus: inspectWhatsAppConfig(),
    emailStatus: inspectEmailConfig(),
    razorpayStatus: inspectRazorpayConfig(),
    settings,
    rules: ruleRows.map(serializeReminderRule),
    jobs: jobRows.map(serializeReminderJob),
    totalJobsCount,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function saveReminderRule(
  actor: AuthUser,
  context: FinanceAccessContextDTO,
  input: ReminderRuleInput
): Promise<FinanceReminderRuleDTO> {
  if (!context.capabilities.includes('finance.reminders.configure')) {
    throw new AuthError(
      'Forbidden: Only authorized Finance Admins can create or edit reminder rules.',
      403
    );
  }

  const channelsJson = JSON.stringify(Array.from(new Set(input.channels)));

  if (input.ruleId) {
    const existing = await prisma.financeReminderRule.findFirst({
      where: { id: input.ruleId, workspaceId: context.workspaceId },
    });
    if (!existing) {
      throw new AuthError('Reminder rule not found in this workspace.', 404);
    }

    const updated = await prisma.financeReminderRule.update({
      where: { id: existing.id },
      data: {
        name: input.name,
        triggerType: input.triggerType,
        dayOffset: input.dayOffset,
        repeatIntervalDays: input.repeatIntervalDays ?? null,
        maxOccurrences: input.maxOccurrences,
        channelsJson,
        isEnabled: input.isEnabled,
        whatsappTemplateName: input.whatsappTemplateName,
        whatsappTemplateLanguage: input.whatsappTemplateLanguage,
        whatsappTemplateApproved: input.whatsappTemplateApproved,
        emailSubjectTemplate: input.emailSubjectTemplate,
        priorityOrder: input.priorityOrder,
      },
    });

    await recordAuditLog({
      actor,
      action: 'FINANCE_REMINDER_RULE_UPDATED',
      targetType: 'FINANCE_REMINDER',
      targetId: updated.id,
      targetLabel: updated.name,
      metadata: {
        workspaceId: context.workspaceId,
        triggerType: updated.triggerType,
        dayOffset: updated.dayOffset,
        isEnabled: updated.isEnabled,
      },
    });

    return serializeReminderRule(updated);
  }

  const created = await prisma.financeReminderRule.create({
    data: {
      workspaceId: context.workspaceId,
      name: input.name,
      triggerType: input.triggerType,
      dayOffset: input.dayOffset,
      repeatIntervalDays: input.repeatIntervalDays ?? null,
      maxOccurrences: input.maxOccurrences,
      channelsJson,
      isEnabled: input.isEnabled,
      whatsappTemplateName: input.whatsappTemplateName,
      whatsappTemplateLanguage: input.whatsappTemplateLanguage,
      whatsappTemplateApproved: input.whatsappTemplateApproved,
      emailSubjectTemplate: input.emailSubjectTemplate,
      priorityOrder: input.priorityOrder,
      createdById: actor.id,
    },
  });

  await recordAuditLog({
    actor,
    action: 'FINANCE_REMINDER_RULE_CREATED',
    targetType: 'FINANCE_REMINDER',
    targetId: created.id,
    targetLabel: created.name,
    metadata: {
      workspaceId: context.workspaceId,
      triggerType: created.triggerType,
      dayOffset: created.dayOffset,
    },
  });

  return serializeReminderRule(created);
}

export async function toggleReminderRule(
  actor: AuthUser,
  context: FinanceAccessContextDTO,
  input: ToggleReminderRuleInput
): Promise<FinanceReminderRuleDTO> {
  if (!context.capabilities.includes('finance.reminders.configure')) {
    throw new AuthError(
      'Forbidden: Only authorized Finance Admins can toggle reminder rules.',
      403
    );
  }

  const existing = await prisma.financeReminderRule.findFirst({
    where: { id: input.ruleId, workspaceId: context.workspaceId },
  });
  if (!existing) {
    throw new AuthError('Reminder rule not found in this workspace.', 404);
  }

  const updated = await prisma.financeReminderRule.update({
    where: { id: existing.id },
    data: { isEnabled: input.isEnabled },
  });

  await recordAuditLog({
    actor,
    action: input.isEnabled
      ? 'FINANCE_REMINDER_RULE_ENABLED'
      : 'FINANCE_REMINDER_RULE_DISABLED',
    targetType: 'FINANCE_REMINDER',
    targetId: updated.id,
    targetLabel: updated.name,
    metadata: { workspaceId: context.workspaceId, isEnabled: updated.isEnabled },
  });

  return serializeReminderRule(updated);
}

export async function initializeRecommendedReminderRules(
  actor: AuthUser,
  context: FinanceAccessContextDTO
): Promise<{ createdCount: number }> {
  if (!context.capabilities.includes('finance.reminders.configure')) {
    throw new AuthError(
      'Forbidden: Only authorized Finance Admins can initialize default reminder rules.',
      403
    );
  }

  const existingCount = await prisma.financeReminderRule.count({
    where: { workspaceId: context.workspaceId },
  });
  if (existingCount > 0) {
    return { createdCount: 0 };
  }

  const created = await prisma.financeReminderRule.createMany({
    data: RECOMMENDED_DEFAULT_REMINDER_RULES.map((preset) => ({
      workspaceId: context.workspaceId,
      name: preset.name,
      triggerType: preset.triggerType,
      dayOffset: preset.dayOffset,
      repeatIntervalDays: preset.repeatIntervalDays ?? null,
      maxOccurrences: preset.maxOccurrences,
      channelsJson: JSON.stringify(preset.channels),
      isEnabled: preset.isEnabled,
      whatsappTemplateName: preset.whatsappTemplateName,
      whatsappTemplateLanguage: preset.whatsappTemplateLanguage,
      whatsappTemplateApproved: preset.whatsappTemplateApproved,
      emailSubjectTemplate: preset.emailSubjectTemplate,
      priorityOrder: preset.priorityOrder,
      createdById: actor.id,
    })),
  });
  const createdCount = created.count;

  await recordAuditLog({
    actor,
    action: 'FINANCE_DEFAULT_REMINDER_RULES_INITIALIZED',
    targetType: 'FINANCE_REMINDER',
    targetId: context.workspaceId,
    targetLabel: `${createdCount} Default Reminder Rules`,
    metadata: { workspaceId: context.workspaceId, createdCount },
  });

  return { createdCount };
}

const REMINDER_DISPATCH_CONCURRENCY = 5;

export interface PlannedReminderJobCandidate {
  clientId: string;
  paymentScheduleId: string;
  paymentInstallmentId: string;
  ruleId: string;
  ruleName: string;
  occurrenceKey: string;
  channel: CollectionChannelType;
  outstandingSnapshotPaise: number;
  currency: string;
}

export function planScheduledReminderCandidates(params: {
  rules: Array<{
    id: string;
    name: string;
    triggerType: string;
    dayOffset: number;
    repeatIntervalDays: number | null;
    maxOccurrences: number;
    channelsJson: string;
  }>;
  installments: Array<{
    id: string;
    clientId: string;
    paymentScheduleId: string;
    amountStr: string;
    dueDate: string;
    scheduleStatus: PaymentScheduleStatus;
    currency: string;
    optedOut: boolean;
    communicationRestrictionReason: string | null;
    manualPaidPaise: number;
    gatewayPaidPaise: number;
    refundedPaise: number;
  }>;
  todayIso: string;
}): PlannedReminderJobCandidate[] {
  const candidates: PlannedReminderJobCandidate[] = [];

  for (const inst of params.installments) {
    if (
      inst.optedOut ||
      inst.communicationRestrictionReason?.trim()
    ) {
      continue;
    }

    const scheduledPaise = parseDecimalToPaise(inst.amountStr);
    const netPaid = Math.max(
      0,
      inst.manualPaidPaise + inst.gatewayPaidPaise - inst.refundedPaise
    );
    const calc = deriveInstallmentCalculation({
      scheduledPaise,
      verifiedPaidPaise: netPaid,
      pendingPaise: 0,
      scheduleStatus: inst.scheduleStatus,
      dueDate: inst.dueDate,
      todayDate: params.todayIso,
    });

    if (calc.remainingPaise <= 0 || calc.effectiveStatus === 'CANCELLED') {
      continue;
    }

    for (const rule of params.rules) {
      const evalResult = computeDueRuleOccurrenceKey({
        ruleId: rule.id,
        triggerType: rule.triggerType as ReminderRuleTriggerType,
        dayOffset: rule.dayOffset,
        repeatIntervalDays: rule.repeatIntervalDays,
        maxOccurrences: rule.maxOccurrences,
        dueDateIso: inst.dueDate,
        todayIso: params.todayIso,
      });
      if (!evalResult.shouldSchedule) continue;

      let channels: CollectionChannelType[] = ['EMAIL'];
      try {
        const parsed = JSON.parse(rule.channelsJson);
        if (Array.isArray(parsed)) {
          channels = parsed.filter(
            (c): c is CollectionChannelType =>
              c === 'EMAIL' || c === 'WHATSAPP'
          );
        }
      } catch {
        channels = ['EMAIL'];
      }

      for (const ch of channels) {
        candidates.push({
          clientId: inst.clientId,
          paymentScheduleId: inst.paymentScheduleId,
          paymentInstallmentId: inst.id,
          ruleId: rule.id,
          ruleName: rule.name,
          occurrenceKey: evalResult.occurrenceKey,
          channel: ch,
          outstandingSnapshotPaise: calc.remainingPaise,
          currency: inst.currency || 'INR',
        });
      }
    }
  }

  return candidates;
}

export async function runReminderSchedulerBatch(params: {
  workspaceId: string;
  actor: {
    id: string | null;
    name: string;
    email: string;
    roleName: string;
  };
  profile: FinanceProfileDTO;
  contextForLinkCreation?: FinanceAccessContextDTO;
  dryRun?: boolean;
  ignoreEnabledFlag?: boolean;
  whatsappTransport?: WhatsAppTransport;
  emailTransport?: EmailTransport;
  razorpayGateway?: RazorpayGatewayClient;
}): Promise<{
  scheduledJobsCreated: number;
  processedCount: number;
  sentOrAcceptedCount: number;
  failedCount: number;
  skippedOrCancelledCount: number;
  deferredCount: number;
  summaryMessage: string;
}> {
  const settings = await getOrInitializeReminderSettings(params.workspaceId);
  if (!settings.isEnabled && !params.ignoreEnabledFlag) {
    return {
      scheduledJobsCreated: 0,
      processedCount: 0,
      sentOrAcceptedCount: 0,
      failedCount: 0,
      skippedOrCancelledCount: 0,
      deferredCount: 0,
      summaryMessage:
        'Automated reminder scheduler is currently disabled in Reminder Settings.',
    };
  }

  const now = new Date();
  const todayIso = getTodayIsoDateInTimezone(
    settings.timezone || params.profile.timezone
  );

  const installmentScope = {
    workspaceId: params.workspaceId,
    activeDispute: false,
    paymentSchedule: {
      status: { in: ['ACTIVE' as const, 'PARTIALLY_PAID' as const] },
    },
  };

  const [rules, installments, manualGroups, txGroups, refundGroups] =
    await Promise.all([
      prisma.financeReminderRule.findMany({
        where: { workspaceId: params.workspaceId, isEnabled: true },
        orderBy: [{ priorityOrder: 'asc' }],
      }),
      prisma.paymentInstallment.findMany({
        where: installmentScope,
        select: {
          id: true,
          clientId: true,
          paymentScheduleId: true,
          amount: true,
          dueDate: true,
          paymentSchedule: { select: { status: true, currency: true } },
          client: {
            select: {
              communicationPref: {
                select: {
                  optedOut: true,
                  communicationRestrictionReason: true,
                },
              },
            },
          },
        },
      }),
      prisma.manualPaymentRecord.groupBy({
        by: ['paymentInstallmentId'],
        where: {
          workspaceId: params.workspaceId,
          verificationStatus: 'VERIFIED',
          paymentInstallment: installmentScope,
        },
        _sum: { amount: true },
      }),
      prisma.paymentTransaction.groupBy({
        by: ['paymentInstallmentId'],
        where: {
          workspaceId: params.workspaceId,
          gatewayStatus: 'CAPTURED',
          paymentInstallment: installmentScope,
        },
        _sum: { amount: true },
      }),
      prisma.paymentRefund.groupBy({
        by: ['paymentInstallmentId'],
        where: {
          workspaceId: params.workspaceId,
          status: 'PROCESSED',
          paymentInstallment: installmentScope,
        },
        _sum: { amount: true },
      }),
    ]);

  const manualPaidMap = new Map<string, number>(
    manualGroups.map((g) => [
      g.paymentInstallmentId,
      parseDecimalToPaise(g._sum.amount?.toString() ?? '0'),
    ])
  );
  const gatewayPaidMap = new Map<string, number>(
    txGroups.map((g) => [
      g.paymentInstallmentId,
      parseDecimalToPaise(g._sum.amount?.toString() ?? '0'),
    ])
  );
  const refundedMap = new Map<string, number>(
    refundGroups.map((g) => [
      g.paymentInstallmentId,
      parseDecimalToPaise(g._sum.amount?.toString() ?? '0'),
    ])
  );

  let scheduledJobsCreated = 0;

  if (!params.dryRun && rules.length > 0 && installments.length > 0) {
    const candidates = planScheduledReminderCandidates({
      rules,
      installments: installments.map((inst) => ({
        id: inst.id,
        clientId: inst.clientId,
        paymentScheduleId: inst.paymentScheduleId,
        amountStr: inst.amount.toString(),
        dueDate: inst.dueDate,
        scheduleStatus: inst.paymentSchedule.status as PaymentScheduleStatus,
        currency: inst.paymentSchedule.currency || 'INR',
        optedOut: inst.client.communicationPref?.optedOut ?? false,
        communicationRestrictionReason:
          inst.client.communicationPref?.communicationRestrictionReason ?? null,
        manualPaidPaise: manualPaidMap.get(inst.id) ?? 0,
        gatewayPaidPaise: gatewayPaidMap.get(inst.id) ?? 0,
        refundedPaise: refundedMap.get(inst.id) ?? 0,
      })),
      todayIso,
    });

    if (candidates.length > 0) {
      const existingKeys = await prisma.financeReminderJob.findMany({
        where: {
          workspaceId: params.workspaceId,
          paymentInstallmentId: {
            in: Array.from(
              new Set(candidates.map((c) => c.paymentInstallmentId))
            ),
          },
          occurrenceKey: {
            in: Array.from(new Set(candidates.map((c) => c.occurrenceKey))),
          },
        },
        select: {
          paymentInstallmentId: true,
          occurrenceKey: true,
          channel: true,
        },
      });
      const existingSet = new Set(
        existingKeys.map(
          (k) => `${k.paymentInstallmentId}:${k.occurrenceKey}:${k.channel}`
        )
      );

      const newCandidates = candidates.filter((c) => {
        const key = `${c.paymentInstallmentId}:${c.occurrenceKey}:${c.channel}`;
        if (existingSet.has(key)) return false;
        existingSet.add(key);
        return true;
      });

      if (newCandidates.length > 0) {
        const ruleNameById = new Map(rules.map((r) => [r.id, r.name]));
        const year = new Date().getUTCFullYear();
        const prefix = `REM-${year}-`;

        scheduledJobsCreated = await prisma.$transaction(async (tx) => {
          const latest = await tx.financeReminderJob.findFirst({
            where: { jobReference: { startsWith: prefix } },
            orderBy: { jobReference: 'desc' },
            select: { jobReference: true },
          });
          let nextNum = 1;
          if (latest?.jobReference) {
            const parsed = Number.parseInt(
              latest.jobReference.slice(prefix.length),
              10
            );
            if (Number.isFinite(parsed) && parsed >= 1) nextNum = parsed + 1;
          }

          const createdJobs = await tx.financeReminderJob.createManyAndReturn({
            data: newCandidates.map((c, idx) => ({
              workspaceId: params.workspaceId,
              jobReference: `${prefix}${String(nextNum + idx).padStart(5, '0')}`,
              clientId: c.clientId,
              paymentScheduleId: c.paymentScheduleId,
              paymentInstallmentId: c.paymentInstallmentId,
              ruleId: c.ruleId,
              triggerKind: 'SCHEDULED' as const,
              occurrenceKey: c.occurrenceKey,
              channel: c.channel,
              status: 'SCHEDULED' as const,
              scheduledFor: now,
              maxAttempts: settings.maxAttemptsPerJob,
              outstandingSnapshotPaise: c.outstandingSnapshotPaise,
              currency: c.currency,
            })),
            skipDuplicates: true,
            select: {
              id: true,
              clientId: true,
              paymentScheduleId: true,
              paymentInstallmentId: true,
              channel: true,
              ruleId: true,
            },
          });

          if (createdJobs.length > 0) {
            await tx.financeCollectionActivity.createMany({
              data: createdJobs.map((job) => ({
                workspaceId: params.workspaceId,
                clientId: job.clientId,
                paymentScheduleId: job.paymentScheduleId,
                paymentInstallmentId: job.paymentInstallmentId,
                reminderJobId: job.id,
                activityType: 'REMINDER_SCHEDULED',
                channel: job.channel,
                summary: `Scheduled ${job.channel} reminder under rule "${ruleNameById.get(job.ruleId ?? '') ?? 'Rule'}"`.slice(
                  0,
                  300
                ),
                notes: '',
                metadataJson: '{}',
                assignedEmployeeId: null,
                actorId: null,
                actorName: params.actor.name.slice(0, 120),
              })),
            });
          }

          return createdJobs.length;
        });
      }
    }
  }

  let processedCount = 0;
  let sentOrAcceptedCount = 0;
  let failedCount = 0;
  let skippedOrCancelledCount = 0;
  let deferredCount = 0;

  if (!params.dryRun) {
    const dueJobs = await prisma.financeReminderJob.findMany({
      where: {
        workspaceId: params.workspaceId,
        OR: [
          {
            status: 'SCHEDULED',
            scheduledFor: { lte: now },
          },
          {
            status: 'FAILED',
            attemptCount: { lt: settings.maxAttemptsPerJob },
            nextRetryAt: { lte: now },
          },
        ],
      },
      orderBy: { scheduledFor: 'asc' },
      take: settings.schedulerBatchSize,
      select: { id: true },
    });

    const quietActive =
      settings.quietHoursEnabled &&
      isWithinQuietHours(
        now,
        settings.timezone,
        settings.quietHoursStart,
        settings.quietHoursEnd
      );

    if (quietActive) {
      deferredCount += dueJobs.length;
    } else {
      for (
        let i = 0;
        i < dueJobs.length;
        i += REMINDER_DISPATCH_CONCURRENCY
      ) {
        const chunk = dueJobs.slice(i, i + REMINDER_DISPATCH_CONCURRENCY);
        const results = await Promise.all(
          chunk.map((jobItem) =>
            dispatchReminderJobWithLock({
              jobId: jobItem.id,
              workspaceId: params.workspaceId,
              actor: params.actor,
              contextForLinkCreation: params.contextForLinkCreation,
              profile: params.profile,
              bypassQuietHours: false,
              whatsappTransport: params.whatsappTransport,
              emailTransport: params.emailTransport,
              razorpayGateway: params.razorpayGateway,
            })
          )
        );

        for (const res of results) {
          if (res.outcome === 'ALREADY_LOCKED') continue;
          processedCount += 1;
          if (res.outcome === 'SENT' || res.outcome === 'ACCEPTED') {
            sentOrAcceptedCount += 1;
          } else if (res.outcome === 'FAILED') {
            failedCount += 1;
          } else if (res.outcome === 'DEFERRED') {
            deferredCount += 1;
          } else {
            skippedOrCancelledCount += 1;
          }
        }
      }
    }

    const summaryMessage = `Created ${scheduledJobsCreated} job(s); processed ${processedCount} (${sentOrAcceptedCount} dispatched, ${failedCount} failed, ${skippedOrCancelledCount} cancelled/skipped, ${deferredCount} deferred).`;
    await prisma.financeReminderSettings.update({
      where: { workspaceId: params.workspaceId },
      data: {
        lastSchedulerRunAt: now,
        lastSchedulerRunStatus:
          failedCount > 0 && sentOrAcceptedCount > 0
            ? 'PARTIAL'
            : failedCount > 0
              ? 'FAILED'
              : 'SUCCEEDED',
        lastSchedulerRunSummary: summaryMessage,
      },
    });

    return {
      scheduledJobsCreated,
      processedCount,
      sentOrAcceptedCount,
      failedCount,
      skippedOrCancelledCount,
      deferredCount,
      summaryMessage,
    };
  }

  return {
    scheduledJobsCreated: 0,
    processedCount: 0,
    sentOrAcceptedCount: 0,
    failedCount: 0,
    skippedOrCancelledCount: 0,
    deferredCount: 0,
    summaryMessage: 'Dry run completed.',
  };
}
