import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { recordAuditLog } from '@/lib/audit';
import { AuthError, type AuthUser } from '@/lib/rbac';
import type {
  ReminderJobActionInput,
  SendManualReminderInput,
} from '../schemas/reminder.schema';
import type {
  CollectionChannelType,
  ContactValidationStatus,
  FinanceAccessContextDTO,
  FinanceProfileDTO,
  FinanceReminderJobDTO,
  PaymentScheduleStatus,
} from '../types';
import {
  deriveInstallmentCalculation,
  formatCurrencyPaise,
  getTodayIsoDateInTimezone,
  parseDecimalToPaise,
} from './payment-calculation.service';
import { ensureActivePaymentLinkForReminder } from './payment-link.service';
import type { RazorpayGatewayClient } from './razorpay.service';
import {
  inspectWhatsAppConfig,
  normalizePhoneToE164,
  redactWhatsAppError,
  sendWhatsAppTemplateMessage,
  type WhatsAppTransport,
} from './whatsapp.service';
import {
  inspectEmailConfig,
  isValidEmailAddress,
  redactEmailError,
  sendTransactionalPaymentEmail,
  type EmailTransport,
} from './email.service';
import { recordCollectionActivityTx } from './collection-activity.service';
import { getOrInitializeReminderSettings } from './collection.service';

const STALE_LOCK_MS = 5 * 60 * 1000;
const MANUAL_DISPATCH_COOLDOWN_MS = 60 * 1000;

export function parseHhMmMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((v) => Number.parseInt(v, 10));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

export function isWithinQuietHours(
  nowUtc: Date,
  timezone: string,
  quietStartHhMm: string,
  quietEndHhMm: string
): boolean {
  const iana = timezone.includes('Asia/Kolkata')
    ? 'Asia/Kolkata'
    : timezone.includes('UTC')
      ? 'UTC'
      : timezone.trim() || 'Asia/Kolkata';

  let currentMinutes = nowUtc.getUTCHours() * 60 + nowUtc.getUTCMinutes();
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: iana,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(nowUtc);
    const hour = Number.parseInt(
      parts.find((p) => p.type === 'hour')?.value ?? '0',
      10
    );
    const minute = Number.parseInt(
      parts.find((p) => p.type === 'minute')?.value ?? '0',
      10
    );
    if (Number.isFinite(hour) && Number.isFinite(minute)) {
      currentMinutes = (hour % 24) * 60 + minute;
    }
  } catch {
    // Fallback to IST offset if invalid TZ string stored
    const istDate = new Date(nowUtc.getTime() + 330 * 60 * 1000);
    currentMinutes = istDate.getUTCHours() * 60 + istDate.getUTCMinutes();
  }

  const startMin = parseHhMmMinutes(quietStartHhMm);
  const endMin = parseHhMmMinutes(quietEndHhMm);
  if (startMin === endMin) return false;

  if (startMin < endMin) {
    return currentMinutes >= startMin && currentMinutes < endMin;
  }
  // Overnight quiet window, e.g. 21:00 -> 09:00
  return currentMinutes >= startMin || currentMinutes < endMin;
}

export interface PreDispatchEligibilityInput {
  channel: CollectionChannelType;
  scheduleStatus: PaymentScheduleStatus;
  remainingPaise: number;
  activeDispute: boolean;
  optedOut: boolean;
  communicationRestrictionReason: string;
  whatsappEnabled: boolean;
  emailEnabled: boolean;
  contactValidationStatus: ContactValidationStatus;
  clientEmail: string;
  clientPhone: string;
  whatsappConfigured: boolean;
  whatsappTemplateApproved: boolean;
  whatsappTemplateName: string;
  emailConfigured: boolean;
  quietHoursActive: boolean;
  bypassQuietHours: boolean;
}

export function evaluatePreDispatchEligibility(
  input: PreDispatchEligibilityInput
): {
  eligible: boolean;
  actionIfIneligible: 'CANCELLED' | 'SKIPPED' | 'DEFERRED';
  reason: string;
} {
  if (input.scheduleStatus === 'CANCELLED') {
    return {
      eligible: false,
      actionIfIneligible: 'CANCELLED',
      reason: 'Payment schedule is CANCELLED.',
    };
  }
  if (
    input.scheduleStatus !== 'ACTIVE' &&
    input.scheduleStatus !== 'PARTIALLY_PAID'
  ) {
    return {
      eligible: false,
      actionIfIneligible: 'SKIPPED',
      reason: `Payment schedule is in ${input.scheduleStatus} state.`,
    };
  }
  if (input.remainingPaise <= 0) {
    return {
      eligible: false,
      actionIfIneligible: 'CANCELLED',
      reason: 'Installment has zero remaining payable balance.',
    };
  }
  if (input.activeDispute) {
    return {
      eligible: false,
      actionIfIneligible: 'CANCELLED',
      reason: 'Installment has an active payment dispute hold.',
    };
  }
  if (input.optedOut || input.communicationRestrictionReason.trim().length > 0) {
    return {
      eligible: false,
      actionIfIneligible: 'CANCELLED',
      reason:
        input.communicationRestrictionReason.trim() ||
        'Client has opted out or has an active communication restriction.',
    };
  }

  if (input.channel === 'WHATSAPP') {
    if (!input.whatsappEnabled) {
      return {
        eligible: false,
        actionIfIneligible: 'SKIPPED',
        reason: 'WhatsApp channel is disabled in client communication preferences.',
      };
    }
    if (
      input.contactValidationStatus === 'INVALID_PHONE' ||
      input.contactValidationStatus === 'INVALID_BOTH' ||
      !normalizePhoneToE164(input.clientPhone)
    ) {
      return {
        eligible: false,
        actionIfIneligible: 'SKIPPED',
        reason: 'Client phone number is missing or marked invalid.',
      };
    }
    if (!input.whatsappConfigured) {
      return {
        eligible: false,
        actionIfIneligible: 'SKIPPED',
        reason: 'WhatsApp Cloud API credentials are not configured on server.',
      };
    }
    if (!input.whatsappTemplateName.trim() || !input.whatsappTemplateApproved) {
      return {
        eligible: false,
        actionIfIneligible: 'SKIPPED',
        reason:
          'WhatsApp template is missing or not confirmed APPROVED in settings/rule.',
      };
    }
  }

  if (input.channel === 'EMAIL') {
    if (!input.emailEnabled) {
      return {
        eligible: false,
        actionIfIneligible: 'SKIPPED',
        reason: 'Email channel is disabled in client communication preferences.',
      };
    }
    if (
      input.contactValidationStatus === 'INVALID_EMAIL' ||
      input.contactValidationStatus === 'INVALID_BOTH' ||
      !isValidEmailAddress(input.clientEmail)
    ) {
      return {
        eligible: false,
        actionIfIneligible: 'SKIPPED',
        reason: 'Client contact email is missing or marked invalid.',
      };
    }
    if (!input.emailConfigured) {
      return {
        eligible: false,
        actionIfIneligible: 'SKIPPED',
        reason: 'Email provider credentials are not configured on server.',
      };
    }
  }

  if (input.quietHoursActive && !input.bypassQuietHours) {
    return {
      eligible: false,
      actionIfIneligible: 'DEFERRED',
      reason: 'Deferred due to workspace quiet hours.',
    };
  }

  return {
    eligible: true,
    actionIfIneligible: 'SKIPPED',
    reason: '',
  };
}

export function serializeReminderJob(row: {
  id: string;
  workspaceId: string;
  jobReference: string;
  clientId: string;
  client: { name: string };
  paymentScheduleId: string;
  paymentSchedule: { scheduleReference: string };
  paymentInstallmentId: string;
  paymentInstallment: {
    installmentReference: string;
    name: string;
    dueDate: string;
  };
  ruleId: string | null;
  rule?: { name: string } | null;
  triggerKind: string;
  occurrenceKey: string;
  channel: string;
  status: string;
  scheduledFor: Date;
  dispatchedAt: Date | null;
  deliveredAt: Date | null;
  readAt: Date | null;
  attemptCount: number;
  maxAttempts: number;
  nextRetryAt: Date | null;
  paymentLinkId: string | null;
  paymentLink?: { shortUrl: string } | null;
  outstandingSnapshotPaise: number;
  currency: string;
  lastError: string;
  skipOrCancelReason: string;
  deliveries?: Array<{
    id: string;
    provider: string;
    providerMessageId: string | null;
    status: string;
    templateName: string;
    failureReason: string;
  }>;
}): FinanceReminderJobDTO {
  const latestDelivery = row.deliveries?.[0] ?? null;
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    jobReference: row.jobReference,
    clientId: row.clientId,
    clientName: row.client.name,
    scheduleId: row.paymentScheduleId,
    scheduleReference: row.paymentSchedule.scheduleReference,
    installmentId: row.paymentInstallmentId,
    installmentReference: row.paymentInstallment.installmentReference,
    installmentName: row.paymentInstallment.name,
    dueDate: row.paymentInstallment.dueDate,
    ruleId: row.ruleId,
    ruleName: row.rule?.name ?? null,
    triggerKind: row.triggerKind,
    occurrenceKey: row.occurrenceKey,
    channel: row.channel as CollectionChannelType,
    status: row.status as FinanceReminderJobDTO['status'],
    scheduledFor: row.scheduledFor.toISOString(),
    dispatchedAt: row.dispatchedAt ? row.dispatchedAt.toISOString() : null,
    deliveredAt: row.deliveredAt ? row.deliveredAt.toISOString() : null,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    attemptCount: row.attemptCount,
    maxAttempts: row.maxAttempts,
    nextRetryAt: row.nextRetryAt ? row.nextRetryAt.toISOString() : null,
    paymentLinkId: row.paymentLinkId,
    paymentLinkUrl: row.paymentLink?.shortUrl || null,
    outstandingSnapshotDisplay: formatCurrencyPaise(
      row.outstandingSnapshotPaise,
      row.currency
    ),
    lastError: row.lastError,
    skipOrCancelReason: row.skipOrCancelReason,
    canRetry: row.status === 'FAILED' && row.attemptCount < row.maxAttempts,
    canCancel: row.status === 'SCHEDULED' || row.status === 'FAILED',
    latestDelivery: latestDelivery
      ? {
          id: latestDelivery.id,
          provider: latestDelivery.provider,
          providerMessageId: latestDelivery.providerMessageId,
          status: latestDelivery.status,
          templateName: latestDelivery.templateName,
          failureReason: latestDelivery.failureReason,
        }
      : null,
  };
}

export async function dispatchReminderJobWithLock(params: {
  jobId: string;
  workspaceId: string;
  actor: {
    id: string | null;
    name: string;
    email: string;
    roleName: string;
  };
  contextForLinkCreation?: FinanceAccessContextDTO;
  profile: FinanceProfileDTO;
  bypassQuietHours?: boolean;
  customNote?: string;
  overrideWhatsappTemplateName?: string;
  whatsappTransport?: WhatsAppTransport;
  emailTransport?: EmailTransport;
  razorpayGateway?: RazorpayGatewayClient;
}): Promise<{
  outcome: 'SENT' | 'ACCEPTED' | 'FAILED' | 'CANCELLED' | 'SKIPPED' | 'DEFERRED' | 'ALREADY_LOCKED';
  message: string;
}> {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - STALE_LOCK_MS);
  const workerToken = `wrk-${randomUUID()}`;

  // Atomic concurrency lock so two simultaneous workers cannot dispatch the same job
  const claimed = await prisma.financeReminderJob.updateMany({
    where: {
      id: params.jobId,
      workspaceId: params.workspaceId,
      status: { in: ['SCHEDULED', 'FAILED'] },
      OR: [{ lockedAt: null }, { lockedAt: { lt: staleBefore } }],
    },
    data: {
      lockedAt: now,
      workerToken,
      status: 'PROCESSING',
    },
  });

  if (claimed.count === 0) {
    return {
      outcome: 'ALREADY_LOCKED',
      message: 'Reminder job is already claimed by another worker or terminal.',
    };
  }

  try {
    const job = await prisma.financeReminderJob.findFirst({
      where: {
        id: params.jobId,
        workspaceId: params.workspaceId,
        workerToken,
      },
      include: {
        client: {
          include: { communicationPref: true },
        },
        paymentSchedule: {
          select: {
            id: true,
            scheduleReference: true,
            status: true,
            currency: true,
            project: { select: { name: true } },
          },
        },
        paymentInstallment: {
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
        rule: true,
      },
    });

    if (!job) {
      return {
        outcome: 'ALREADY_LOCKED',
        message: 'Reminder job lock ownership lost.',
      };
    }

    const settings = await getOrInitializeReminderSettings(params.workspaceId);
    const todayDate = getTodayIsoDateInTimezone(settings.timezone || params.profile.timezone);
    const scheduledPaise = parseDecimalToPaise(
      job.paymentInstallment.amount.toString()
    );
    const manualPaid = job.paymentInstallment.manualPayments
      .filter((p) => p.verificationStatus === 'VERIFIED')
      .reduce((s, p) => s + parseDecimalToPaise(p.amount.toString()), 0);
    const gatewayPaid = job.paymentInstallment.transactions
      .filter((t) => t.gatewayStatus === 'CAPTURED')
      .reduce((s, t) => s + parseDecimalToPaise(t.amount.toString()), 0);
    const refunded = job.paymentInstallment.refunds
      .filter((r) => r.status === 'PROCESSED')
      .reduce((s, r) => s + parseDecimalToPaise(r.amount.toString()), 0);

    const netPaid = Math.max(0, manualPaid + gatewayPaid - refunded);
    const calc = deriveInstallmentCalculation({
      scheduledPaise,
      verifiedPaidPaise: netPaid,
      pendingPaise: 0,
      scheduleStatus: job.paymentSchedule.status as PaymentScheduleStatus,
      dueDate: job.paymentInstallment.dueDate,
      todayDate,
    });

    const channel = job.channel as CollectionChannelType;
    const pref = job.client.communicationPref;
    const whatsappCfg = inspectWhatsAppConfig();
    const emailCfg = inspectEmailConfig();

    const templateName =
      params.overrideWhatsappTemplateName?.trim() ||
      job.rule?.whatsappTemplateName ||
      settings.defaultWhatsappTemplateName ||
      '';
    const templateApproved =
      job.rule?.whatsappTemplateApproved ??
      settings.whatsappTemplateApprovalStatus === 'APPROVED';
    const templateLanguage =
      job.rule?.whatsappTemplateLanguage ||
      settings.defaultWhatsappTemplateLanguage ||
      'en';

    const quietActive =
      settings.quietHoursEnabled &&
      isWithinQuietHours(
        now,
        settings.timezone,
        settings.quietHoursStart,
        settings.quietHoursEnd
      );

    const eligibility = evaluatePreDispatchEligibility({
      channel,
      scheduleStatus: job.paymentSchedule.status as PaymentScheduleStatus,
      remainingPaise: calc.remainingPaise,
      activeDispute: job.paymentInstallment.activeDispute,
      optedOut: pref?.optedOut ?? false,
      communicationRestrictionReason:
        pref?.communicationRestrictionReason || pref?.optOutReason || '',
      whatsappEnabled: pref?.whatsappEnabled ?? true,
      emailEnabled: pref?.emailEnabled ?? true,
      contactValidationStatus:
        (pref?.contactValidationStatus as ContactValidationStatus) ||
        'UNVERIFIED',
      clientEmail: job.client.contactEmail,
      clientPhone: job.client.phone,
      whatsappConfigured: Boolean(params.whatsappTransport) || whatsappCfg.isConfigured,
      whatsappTemplateApproved: templateApproved,
      whatsappTemplateName: templateName,
      emailConfigured: Boolean(params.emailTransport) || emailCfg.isConfigured,
      quietHoursActive: quietActive,
      bypassQuietHours: Boolean(params.bypassQuietHours),
    });

    if (!eligibility.eligible) {
      if (eligibility.actionIfIneligible === 'DEFERRED') {
        const retryAt = new Date(
          now.getTime() + settings.retryIntervalMinutes * 60 * 1000
        );
        await prisma.financeReminderJob.update({
          where: { id: job.id },
          data: {
            status: 'SCHEDULED',
            nextRetryAt: retryAt,
            scheduledFor: retryAt,
            lockedAt: null,
            workerToken: null,
            skipOrCancelReason: eligibility.reason,
          },
        });
        return { outcome: 'DEFERRED', message: eligibility.reason };
      }

      const terminalStatus = eligibility.actionIfIneligible;
      await prisma.$transaction(async (tx) => {
        await tx.financeReminderJob.update({
          where: { id: job.id },
          data: {
            status: terminalStatus,
            outstandingSnapshotPaise: calc.remainingPaise,
            lockedAt: null,
            workerToken: null,
            skipOrCancelReason: eligibility.reason,
          },
        });
        await recordCollectionActivityTx(tx, {
          workspaceId: params.workspaceId,
          clientId: job.clientId,
          paymentScheduleId: job.paymentScheduleId,
          paymentInstallmentId: job.paymentInstallmentId,
          reminderJobId: job.id,
          activityType:
            terminalStatus === 'CANCELLED' ? 'REMINDER_CANCELLED' : 'FAILED',
          channel,
          summary: `${channel} reminder ${terminalStatus.toLowerCase()} pre-dispatch`,
          notes: eligibility.reason,
          actorId: params.actor.id,
          actorName: params.actor.name,
        });
      });

      return { outcome: terminalStatus, message: eligibility.reason };
    }

    // Payment Link Reuse / Creation (never fabricates fake URLs)
    let resolvedLinkId: string | null = job.paymentLinkId;
    let resolvedLinkUrl: string | null = null;
    let linkNotice =
      'Please settle via bank transfer / UPI referencing the installment number, or request a live Razorpay link from Finance.';

    if (settings.attachPaymentLink && params.contextForLinkCreation) {
      const linkResult = await ensureActivePaymentLinkForReminder({
        workspaceId: params.workspaceId,
        paymentInstallmentId: job.paymentInstallmentId,
        remainingPaise: calc.remainingPaise,
        actor: params.actor as AuthUser,
        context: params.contextForLinkCreation,
        profile: params.profile,
        createIfMissing: true,
        gatewayOverride: params.razorpayGateway,
      });
      resolvedLinkId = linkResult.linkId;
      resolvedLinkUrl = linkResult.shortUrl;
      if (linkResult.unavailableReason && !resolvedLinkUrl) {
        linkNotice = `${linkNotice} (${linkResult.unavailableReason})`;
      }
    } else if (settings.attachPaymentLink) {
      // Automated system context without AuthUser can still reuse an existing valid active link
      const existingActive = await prisma.financePaymentLink.findFirst({
        where: {
          workspaceId: params.workspaceId,
          paymentInstallmentId: job.paymentInstallmentId,
          status: { in: ['CREATED', 'PARTIALLY_PAID'] },
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true, shortUrl: true, amount: true },
      });
      if (
        existingActive?.shortUrl &&
        parseDecimalToPaise(existingActive.amount.toString()) === calc.remainingPaise
      ) {
        resolvedLinkId = existingActive.id;
        resolvedLinkUrl = existingActive.shortUrl;
      }
    }

    const currency = job.paymentSchedule.currency || params.profile.defaultCurrency || 'INR';
    const amountDueDisplay = formatCurrencyPaise(
      calc.remainingPaise,
      currency,
      params.profile.currencyFormat
    );
    const attemptNumber = job.attemptCount + 1;
    const companyName = params.profile.legalBusinessName || 'ArthoVista Finance';
    const projectName = job.paymentSchedule.project?.name || 'Retainer Services';
    const financeContact =
      [settings.financeSupportEmail, settings.financeSupportPhone]
        .filter(Boolean)
        .join(' / ') || 'Finance Team';

    if (channel === 'WHATSAPP') {
      const sendRes = await sendWhatsAppTemplateMessage(
        {
          toPhoneRaw: job.client.phone,
          templateName,
          languageCode: templateLanguage,
          templateApproved,
          variables: {
            clientName: job.client.name,
            companyName,
            projectName,
            installmentNumber: `${job.paymentInstallment.installmentReference} (${job.paymentInstallment.name})`,
            amountDue: amountDueDisplay,
            dueDate: job.paymentInstallment.dueDate,
            outstandingBalance: amountDueDisplay,
            paymentLinkText: resolvedLinkUrl || linkNotice,
            financeContactInfo: financeContact,
          },
        },
        { transport: params.whatsappTransport }
      );

      if (sendRes.ok) {
        await prisma.$transaction(async (tx) => {
          await tx.financeReminderDelivery.create({
            data: {
              workspaceId: params.workspaceId,
              reminderJobId: job.id,
              attemptNumber,
              channel: 'WHATSAPP',
              provider: sendRes.provider,
              providerMessageId: sendRes.providerMessageId,
              status: sendRes.status,
              templateName,
              acceptedAt: now,
              redactedMetadataJson: JSON.stringify({
                templateName,
                languageCode: templateLanguage,
                hasPaymentLink: Boolean(resolvedLinkUrl),
              }),
            },
          });

          await tx.financeReminderJob.update({
            where: { id: job.id },
            data: {
              status: 'SENT',
              dispatchedAt: now,
              attemptCount: attemptNumber,
              paymentLinkId: resolvedLinkId,
              outstandingSnapshotPaise: calc.remainingPaise,
              nextRetryAt: null,
              lockedAt: null,
              workerToken: null,
              lastError: '',
            },
          });

          await tx.clientCommunicationPreference.upsert({
            where: { clientId: job.clientId },
            create: {
              workspaceId: params.workspaceId,
              clientId: job.clientId,
              lastReminderSentAt: now,
            },
            update: { lastReminderSentAt: now },
          });

          await recordCollectionActivityTx(tx, {
            workspaceId: params.workspaceId,
            clientId: job.clientId,
            paymentScheduleId: job.paymentScheduleId,
            paymentInstallmentId: job.paymentInstallmentId,
            reminderJobId: job.id,
            activityType: 'REMINDER_SENT',
            channel: 'WHATSAPP',
            summary: `WhatsApp template "${templateName}" sent (Ref: ${sendRes.providerMessageId})`,
            notes: params.customNote || '',
            actorId: params.actor.id,
            actorName: params.actor.name,
          });
        });

        return {
          outcome: 'SENT',
          message: `WhatsApp reminder sent (Message ID: ${sendRes.providerMessageId}).`,
        };
      }

      const safeErr = redactWhatsAppError(sendRes.failureReason);
      const nextRetryAt =
        attemptNumber < job.maxAttempts
          ? new Date(now.getTime() + settings.retryIntervalMinutes * 60 * 1000)
          : null;

      await prisma.$transaction(async (tx) => {
        await tx.financeReminderDelivery.create({
          data: {
            workspaceId: params.workspaceId,
            reminderJobId: job.id,
            attemptNumber,
            channel: 'WHATSAPP',
            provider: sendRes.provider,
            status: 'FAILED',
            templateName,
            failureCode: sendRes.failureCode,
            failureReason: safeErr,
            failedAt: now,
          },
        });
        await tx.financeReminderJob.update({
          where: { id: job.id },
          data: {
            status: 'FAILED',
            attemptCount: attemptNumber,
            nextRetryAt,
            lastError: safeErr,
            outstandingSnapshotPaise: calc.remainingPaise,
            lockedAt: null,
            workerToken: null,
          },
        });
        await recordCollectionActivityTx(tx, {
          workspaceId: params.workspaceId,
          clientId: job.clientId,
          paymentScheduleId: job.paymentScheduleId,
          paymentInstallmentId: job.paymentInstallmentId,
          reminderJobId: job.id,
          activityType: attemptNumber > 1 ? 'RETRY_ATTEMPTED' : 'FAILED',
          channel: 'WHATSAPP',
          summary: `WhatsApp dispatch failed (attempt ${attemptNumber}/${job.maxAttempts})`,
          notes: safeErr,
          actorId: params.actor.id,
          actorName: params.actor.name,
        });
      });

      return { outcome: 'FAILED', message: safeErr };
    }

    // EMAIL Channel
    const subjectTpl =
      job.rule?.emailSubjectTemplate ||
      'Payment Reminder: {{installmentReference}} due {{dueDate}}';

    const emailRes = await sendTransactionalPaymentEmail(
      {
        toEmail: job.client.contactEmail,
        subjectTemplate: subjectTpl,
        variables: {
          clientName: job.client.name,
          companyName,
          projectName,
          installmentReference: job.paymentInstallment.installmentReference,
          installmentName: job.paymentInstallment.name,
          dueDate: job.paymentInstallment.dueDate,
          amountDueDisplay,
          outstandingBalanceDisplay: amountDueDisplay,
          paymentLinkUrl: resolvedLinkUrl,
          paymentLinkNotice: linkNotice,
          financeSupportEmail: settings.financeSupportEmail,
          financeSupportPhone: settings.financeSupportPhone,
          customNote: params.customNote || '',
        },
      },
      { transport: params.emailTransport }
    );

    if (emailRes.ok) {
      await prisma.$transaction(async (tx) => {
        await tx.financeReminderDelivery.create({
          data: {
            workspaceId: params.workspaceId,
            reminderJobId: job.id,
            attemptNumber,
            channel: 'EMAIL',
            provider: emailRes.provider,
            providerMessageId: emailRes.providerMessageId,
            status: 'ACCEPTED',
            acceptedAt: now,
            redactedMetadataJson: JSON.stringify({
              provider: emailRes.provider,
              hasPaymentLink: Boolean(resolvedLinkUrl),
            }),
          },
        });

        await tx.financeReminderJob.update({
          where: { id: job.id },
          data: {
            status: 'ACCEPTED',
            dispatchedAt: now,
            attemptCount: attemptNumber,
            paymentLinkId: resolvedLinkId,
            outstandingSnapshotPaise: calc.remainingPaise,
            nextRetryAt: null,
            lockedAt: null,
            workerToken: null,
            lastError: '',
          },
        });

        await tx.clientCommunicationPreference.upsert({
          where: { clientId: job.clientId },
          create: {
            workspaceId: params.workspaceId,
            clientId: job.clientId,
            lastReminderSentAt: now,
          },
          update: { lastReminderSentAt: now },
        });

        await recordCollectionActivityTx(tx, {
          workspaceId: params.workspaceId,
          clientId: job.clientId,
          paymentScheduleId: job.paymentScheduleId,
          paymentInstallmentId: job.paymentInstallmentId,
          reminderJobId: job.id,
          activityType: 'PROVIDER_ACCEPTED',
          channel: 'EMAIL',
          summary: `Email request accepted by ${emailRes.provider} (Ref: ${emailRes.providerMessageId})`,
          notes: params.customNote || '',
          actorId: params.actor.id,
          actorName: params.actor.name,
        });
      });

      return {
        outcome: 'ACCEPTED',
        message: `Email accepted by ${emailRes.provider} (Message ID: ${emailRes.providerMessageId}). Delivery confirmation depends on provider webhooks.`,
      };
    }

    const safeEmailErr = redactEmailError(emailRes.failureReason);
    const nextRetryAt =
      attemptNumber < job.maxAttempts
        ? new Date(now.getTime() + settings.retryIntervalMinutes * 60 * 1000)
        : null;

    await prisma.$transaction(async (tx) => {
      await tx.financeReminderDelivery.create({
        data: {
          workspaceId: params.workspaceId,
          reminderJobId: job.id,
          attemptNumber,
          channel: 'EMAIL',
          provider: emailRes.provider,
          status: 'FAILED',
          failureCode: emailRes.failureCode,
          failureReason: safeEmailErr,
          failedAt: now,
        },
      });
      await tx.financeReminderJob.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          attemptCount: attemptNumber,
          nextRetryAt,
          lastError: safeEmailErr,
          outstandingSnapshotPaise: calc.remainingPaise,
          lockedAt: null,
          workerToken: null,
        },
      });
      await recordCollectionActivityTx(tx, {
        workspaceId: params.workspaceId,
        clientId: job.clientId,
        paymentScheduleId: job.paymentScheduleId,
        paymentInstallmentId: job.paymentInstallmentId,
        reminderJobId: job.id,
        activityType: attemptNumber > 1 ? 'RETRY_ATTEMPTED' : 'FAILED',
        channel: 'EMAIL',
        summary: `Email dispatch failed (attempt ${attemptNumber}/${job.maxAttempts})`,
        notes: safeEmailErr,
        actorId: params.actor.id,
        actorName: params.actor.name,
      });
    });

    return { outcome: 'FAILED', message: safeEmailErr };
  } catch (err) {
    // Ensure lock is released on unexpected error
    await prisma.financeReminderJob
      .updateMany({
        where: { id: params.jobId, workerToken },
        data: {
          status: 'FAILED',
          lockedAt: null,
          workerToken: null,
          lastError: err instanceof Error ? err.message.slice(0, 280) : 'Unexpected dispatch error.',
        },
      })
      .catch(() => {});
    throw err;
  }
}

export async function generateNextReminderJobRefTx(
  workspaceId?: string
): Promise<string> {
  void workspaceId;
  const year = new Date().getUTCFullYear();
  const prefix = `REM-${year}-`;
  // jobReference has a global @unique index across workspaces
  const latest = await prisma.financeReminderJob.findFirst({
    where: { jobReference: { startsWith: prefix } },
    orderBy: { jobReference: 'desc' },
    select: { jobReference: true },
  });
  let nextNum = 1;
  if (latest?.jobReference) {
    const parsed = Number.parseInt(latest.jobReference.slice(prefix.length), 10);
    if (Number.isFinite(parsed) && parsed >= 1) nextNum = parsed + 1;
  }
  return `${prefix}${String(nextNum).padStart(5, '0')}`;
}

export async function sendManualReminderNow(
  actor: AuthUser,
  context: FinanceAccessContextDTO,
  profile: FinanceProfileDTO,
  input: SendManualReminderInput,
  mocks?: {
    whatsappTransport?: WhatsAppTransport;
    emailTransport?: EmailTransport;
    razorpayGateway?: RazorpayGatewayClient;
  }
): Promise<{ results: Array<{ channel: string; outcome: string; message: string }> }> {
  if (!context.capabilities.includes('finance.reminders.send')) {
    throw new AuthError(
      'Forbidden: You do not have permission to send payment reminders.',
      403
    );
  }

  const [installment, settings, recentManual] = await Promise.all([
    prisma.paymentInstallment.findFirst({
      where: {
        id: input.installmentId,
        workspaceId: context.workspaceId,
      },
      include: {
        paymentSchedule: { select: { id: true, status: true, currency: true } },
        client: { select: { id: true, name: true } },
      },
    }),
    getOrInitializeReminderSettings(context.workspaceId),
    prisma.financeReminderJob.findFirst({
      where: {
        workspaceId: context.workspaceId,
        paymentInstallmentId: input.installmentId,
        triggerKind: 'MANUAL',
        createdAt: { gt: new Date(Date.now() - MANUAL_DISPATCH_COOLDOWN_MS) },
      },
      select: { id: true },
    }),
  ]);

  if (!installment) {
    throw new AuthError('Installment not found in this workspace.', 404);
  }
  if (recentManual) {
    throw new AuthError(
      'Please wait 60 seconds before triggering another manual reminder for this installment.',
      429
    );
  }

  const results: Array<{ channel: string; outcome: string; message: string }> = [];
  const channels = Array.from(new Set(input.channels));

  for (const ch of channels) {
    const ref = await generateNextReminderJobRefTx(context.workspaceId);
    const job = await prisma.financeReminderJob.create({
      data: {
        workspaceId: context.workspaceId,
        jobReference: ref,
        clientId: installment.clientId,
        paymentScheduleId: installment.paymentScheduleId,
        paymentInstallmentId: installment.id,
        triggerKind: 'MANUAL',
        occurrenceKey: `MANUAL:${randomUUID()}`,
        channel: ch,
        status: 'SCHEDULED',
        scheduledFor: new Date(),
        maxAttempts: settings.maxAttemptsPerJob,
        currency: installment.paymentSchedule.currency || 'INR',
        createdById: actor.id,
      },
    });

    const dispatched = await dispatchReminderJobWithLock({
      jobId: job.id,
      workspaceId: context.workspaceId,
      actor,
      contextForLinkCreation: input.attachPaymentLink ? context : undefined,
      profile,
      bypassQuietHours: true,
      customNote: input.customNote,
      overrideWhatsappTemplateName: input.whatsappTemplateName,
      whatsappTransport: mocks?.whatsappTransport,
      emailTransport: mocks?.emailTransport,
      razorpayGateway: mocks?.razorpayGateway,
    });

    results.push({
      channel: ch,
      outcome: dispatched.outcome,
      message: dispatched.message,
    });
  }

  await recordAuditLog({
    actor,
    action: 'FINANCE_MANUAL_REMINDER_TRIGGERED',
    targetType: 'FINANCE_REMINDER',
    targetId: installment.id,
    targetLabel: `${installment.installmentReference} (${installment.client.name})`,
    metadata: {
      workspaceId: context.workspaceId,
      channels,
      results,
    },
  });

  return { results };
}

export async function runReminderJobAction(
  actor: AuthUser,
  context: FinanceAccessContextDTO,
  profile: FinanceProfileDTO,
  input: ReminderJobActionInput,
  mocks?: {
    whatsappTransport?: WhatsAppTransport;
    emailTransport?: EmailTransport;
    razorpayGateway?: RazorpayGatewayClient;
  }
): Promise<{ status: string; message: string }> {
  const job = await prisma.financeReminderJob.findFirst({
    where: { id: input.jobId, workspaceId: context.workspaceId },
    include: { client: { select: { name: true } } },
  });
  if (!job) {
    throw new AuthError('Reminder job not found in this workspace.', 404);
  }

  if (input.action === 'CANCEL') {
    if (!context.capabilities.includes('finance.reminders.cancel')) {
      throw new AuthError(
        'Forbidden: Only authorized Finance Admins can cancel reminder jobs.',
        403
      );
    }
    if (job.status !== 'SCHEDULED' && job.status !== 'FAILED') {
      throw new AuthError(
        `Cannot cancel reminder job in ${job.status} status.`,
        400
      );
    }

    const cancelNote = input.reason.trim() || 'Cancelled manually by Finance Admin.';
    await prisma.$transaction(async (tx) => {
      await tx.financeReminderJob.update({
        where: { id: job.id },
        data: {
          status: 'CANCELLED',
          nextRetryAt: null,
          skipOrCancelReason: cancelNote,
        },
      });
      await recordCollectionActivityTx(tx, {
        workspaceId: context.workspaceId,
        clientId: job.clientId,
        paymentScheduleId: job.paymentScheduleId,
        paymentInstallmentId: job.paymentInstallmentId,
        reminderJobId: job.id,
        activityType: 'REMINDER_CANCELLED',
        channel: job.channel,
        summary: `Reminder ${job.jobReference} cancelled`,
        notes: cancelNote,
        actorId: actor.id,
        actorName: actor.name,
      });
    });

    await recordAuditLog({
      actor,
      action: 'FINANCE_REMINDER_CANCELLED',
      targetType: 'FINANCE_REMINDER',
      targetId: job.id,
      targetLabel: `${job.jobReference} (${job.client.name})`,
      metadata: { workspaceId: context.workspaceId, reason: cancelNote },
    });

    return { status: 'CANCELLED', message: 'Reminder job cancelled.' };
  }

  // RETRY action
  if (!context.capabilities.includes('finance.reminders.retry')) {
    throw new AuthError(
      'Forbidden: You do not have permission to retry failed reminders.',
      403
    );
  }
  if (job.status !== 'FAILED') {
    throw new AuthError('Only FAILED reminder jobs can be retried.', 400);
  }
  if (job.attemptCount >= job.maxAttempts) {
    throw new AuthError(
      `Maximum retry attempts (${job.maxAttempts}) have already been exhausted for this job.`,
      400
    );
  }

  const res = await dispatchReminderJobWithLock({
    jobId: job.id,
    workspaceId: context.workspaceId,
    actor,
    contextForLinkCreation: context,
    profile,
    bypassQuietHours: true,
    whatsappTransport: mocks?.whatsappTransport,
    emailTransport: mocks?.emailTransport,
    razorpayGateway: mocks?.razorpayGateway,
  });

  await recordAuditLog({
    actor,
    action: 'FINANCE_REMINDER_RETRIED',
    targetType: 'FINANCE_REMINDER',
    targetId: job.id,
    targetLabel: `${job.jobReference} (${job.client.name})`,
    metadata: {
      workspaceId: context.workspaceId,
      outcome: res.outcome,
    },
  });

  return { status: res.outcome, message: res.message };
}
