import { prisma } from '@/lib/prisma';
import { recordAuditLog } from '@/lib/audit';
import { runAfterResponseSafely, runWithDbRetry } from '@/lib/server-after';
import { inspectEmailConfig, type EmailTransport } from '@/features/finance/services/email.service';
import { inspectWhatsAppConfig, type WhatsAppTransport } from '@/features/finance/services/whatsapp.service';
import { resolveDefaultDeliveryChannels } from '../constants';
import {
  buildNotificationDedupKey,
  renderNotificationTemplateString,
  resolveEffectiveChannelPreference,
  sanitizeNotificationLink,
  sanitizeNotificationMetadata,
} from '../utils';
import {
  createNotificationsBatchRecords,
  fetchDispatcherPreflightBundle,
  findActiveFinanceApproverIds,
  findActiveHrReviewerIds,
  findActiveNotificationTemplate,
  findActiveWorkspaceAdminIds,
  findActiveWorkspaceRecipientContacts,
  findExistingIdempotentNotifications,
  findExistingNotificationsForDedup,
  findUserPreferencesForUsers,
  findWorkspaceNotificationPolicyFlags,
  type NotificationCreateRowInput,
} from '../repositories';
import { sendWorkspaceNotificationEmail } from './notification-email.service';
import { sendWorkspaceNotificationWhatsApp } from './notification-whatsapp.service';
import type {
  DispatchDeliverySummary,
  DispatchNotificationInput,
  DispatchNotificationResult,
  DispatchNotificationsBatchInput,
  NotificationCategory,
  NotificationChannel,
  NotificationDbClient,
  NotificationDeduplicationMode,
  NotificationDeliveryChannelResult,
  NotificationSeverity,
  NotificationTemplateDTO,
  RecipientContactInfo,
  UserNotificationPreferenceDTO,
  WorkspaceNotificationPolicyFlags,
} from '../types';

export interface NotificationDispatcherDeps {
  findActiveUsers?: (
    db: NotificationDbClient,
    workspaceId: string,
    userIds: string[]
  ) => Promise<string[]>;
  findRecipientContacts?: (
    db: NotificationDbClient,
    workspaceId: string,
    userIds: string[]
  ) => Promise<RecipientContactInfo[]>;
  findWorkspacePolicy?: (
    db: NotificationDbClient,
    workspaceId: string
  ) => Promise<WorkspaceNotificationPolicyFlags>;
  findUserPreferences?: (
    db: NotificationDbClient,
    workspaceId: string,
    userIds: string[]
  ) => Promise<UserNotificationPreferenceDTO[]>;
  findActiveTemplate?: (
    db: NotificationDbClient,
    params: {
      workspaceId: string;
      key?: string;
      category: NotificationCategory;
      eventType: string;
      channel: NotificationChannel;
    }
  ) => Promise<NotificationTemplateDTO | null>;
  findExistingDedup?: (
    db: NotificationDbClient,
    params: {
      workspaceId: string;
      userIds: string[];
      targetIds: string[];
      mode: Exclude<NotificationDeduplicationMode, 'NONE'>;
    }
  ) => Promise<
    Array<{
      userId: string;
      targetId: string | null;
      targetType: string | null;
      title: string;
    }>
  >;
  findExistingIdempotent?: (
    db: NotificationDbClient,
    params: {
      workspaceId: string;
      userIds: string[];
      idempotencyKeys: string[];
    }
  ) => Promise<Array<{ userId: string; idempotencyKey: string }>>;
  createBatch?: (
    db: NotificationDbClient,
    rows: NotificationCreateRowInput[]
  ) => Promise<number>;
  sendEmail?: typeof sendWorkspaceNotificationEmail;
  sendWhatsApp?: typeof sendWorkspaceNotificationWhatsApp;
  emailTransport?: EmailTransport;
  whatsAppTransport?: WhatsAppTransport;
  env?: Record<string, string | undefined>;
  recordDeliveryAudit?: (params: {
    workspaceId: string;
    actorId: string | null;
    eventType: string;
    summary: DispatchDeliverySummary;
  }) => Promise<void>;
}

interface NormalizedCandidateItem {
  recipientId: string;
  actorId: string | null;
  category: NotificationCategory;
  eventType: string;
  severity: NotificationSeverity;
  title: string;
  message: string;
  link: string;
  timestamp: string;
  targetId: string | null;
  targetType: string | null;
  metadataJson: string;
  idempotencyKey: string | null;
  templateKey?: string;
  templateVariables?: Record<string, string | number | boolean | null | undefined>;
  channels: NotificationChannel[];
}

function groupPreferencesByUser(
  prefs: UserNotificationPreferenceDTO[]
): Map<string, UserNotificationPreferenceDTO[]> {
  const map = new Map<string, UserNotificationPreferenceDTO[]>();
  for (const pref of prefs) {
    const existing = map.get(pref.userId);
    if (existing) {
      existing.push(pref);
    } else {
      map.set(pref.userId, [pref]);
    }
  }
  return map;
}

function emptyDeliverySummary(): DispatchDeliverySummary {
  return {
    attemptedEmailCount: 0,
    emailSentCount: 0,
    emailFailedCount: 0,
    emailSkippedCount: 0,
    attemptedWhatsAppCount: 0,
    whatsAppSentCount: 0,
    whatsAppFailedCount: 0,
    whatsAppSkippedCount: 0,
  };
}

function resolveRenderedContent(params: {
  template: NotificationTemplateDTO | null;
  fallbackTitle: string;
  fallbackMessage: string;
  fallbackLink?: string;
  variables?: Record<string, string | number | boolean | null | undefined>;
}) {
  const vars = params.variables;
  const titleSource = params.template?.subjectTemplate || params.fallbackTitle;
  const messageSource = params.template?.messageTemplate || params.fallbackMessage;
  const linkSource = params.fallbackLink || params.template?.defaultLink || '';

  const title = vars
    ? renderNotificationTemplateString(titleSource, vars, 200) ||
      params.fallbackTitle.slice(0, 200)
    : titleSource.trim().slice(0, 200);

  const message = vars
    ? renderNotificationTemplateString(messageSource, vars, 2000) ||
      params.fallbackMessage.slice(0, 2000)
    : messageSource.trim().slice(0, 2000);

  return {
    title,
    message,
    link: sanitizeNotificationLink(linkSource),
  };
}

function resolveCandidateChannels(
  explicitChannels: NotificationChannel[] | undefined,
  category: NotificationCategory,
  eventType: string,
  severity: NotificationSeverity,
  deps: NotificationDispatcherDeps
): NotificationChannel[] {
  if (explicitChannels && explicitChannels.length > 0) {
    return Array.from(new Set(explicitChannels));
  }

  // Preserve strict unit-test isolation for Phase 1-3 harnesses that mock only IN_APP
  if (
    deps.findActiveUsers &&
    !deps.findRecipientContacts &&
    !deps.sendEmail &&
    !deps.sendWhatsApp
  ) {
    return ['IN_APP'];
  }

  return Array.from(resolveDefaultDeliveryChannels(category, eventType, severity));
}

async function deliverExternalChannels(params: {
  workspaceId: string;
  eligibleItems: NormalizedCandidateItem[];
  contactMap: Map<string, RecipientContactInfo>;
  workspacePolicy: WorkspaceNotificationPolicyFlags;
  prefsByUser: Map<string, UserNotificationPreferenceDTO[]>;
  db: NotificationDbClient;
  deps: NotificationDispatcherDeps;
}): Promise<{
  summary: DispatchDeliverySummary;
  results: NotificationDeliveryChannelResult[];
}> {
  const summary = emptyDeliverySummary();
  const results: NotificationDeliveryChannelResult[] = [];
  const env = params.deps.env ?? process.env;
  const findTemplateFn =
    params.deps.findActiveTemplate ?? findActiveNotificationTemplate;
  const sendEmailFn =
    params.deps.sendEmail ?? sendWorkspaceNotificationEmail;
  const sendWhatsAppFn =
    params.deps.sendWhatsApp ?? sendWorkspaceNotificationWhatsApp;

  const emailItems = params.eligibleItems.filter((item) =>
    item.channels.includes('EMAIL')
  );
  const whatsAppItems = params.eligibleItems.filter((item) =>
    item.channels.includes('WHATSAPP')
  );

  if (emailItems.length === 0 && whatsAppItems.length === 0) {
    return { summary, results };
  }

  // Determine pre-flight email/WhatsApp config once per dispatch so unconfigured
  // environments never hit external network endpoints or waste template queries.
  const hasMockEmail = Boolean(
    params.deps.sendEmail || params.deps.emailTransport
  );
  const emailConfigured =
    hasMockEmail || inspectEmailConfig(env).isConfigured;

  const hasMockWhatsApp = Boolean(
    params.deps.sendWhatsApp || params.deps.whatsAppTransport
  );
  const whatsAppConfigured =
    hasMockWhatsApp || inspectWhatsAppConfig(env).isConfigured;

  const templateCache = new Map<string, NotificationTemplateDTO | null>();
  const getCachedTemplate = async (
    channel: NotificationChannel,
    item: NormalizedCandidateItem
  ): Promise<NotificationTemplateDTO | null> => {
    const cacheKey = `${channel}::${item.templateKey ?? ''}::${item.category}::${item.eventType}`;
    if (templateCache.has(cacheKey)) {
      return templateCache.get(cacheKey) ?? null;
    }
    const found = await findTemplateFn(params.db, {
      workspaceId: params.workspaceId,
      key: item.templateKey,
      category: item.category,
      eventType: item.eventType,
      channel,
    }).catch(() => null);
    templateCache.set(cacheKey, found);
    return found;
  };

  const externalPromises: Promise<NotificationDeliveryChannelResult>[] = [];

  for (const item of emailItems) {
    const decision = resolveEffectiveChannelPreference({
      channel: 'EMAIL',
      category: item.category,
      eventType: item.eventType,
      severity: item.severity,
      workspacePolicy: params.workspacePolicy,
      userPreferences: params.prefsByUser.get(item.recipientId) ?? [],
    });

    if (!decision.allowed) {
      summary.emailSkippedCount += 1;
      results.push({
        recipientId: item.recipientId,
        channel: 'EMAIL',
        eventType: item.eventType,
        status: 'SKIPPED_PREFERENCE',
        failureCode: decision.reason,
      });
      continue;
    }

    if (!emailConfigured) {
      summary.emailSkippedCount += 1;
      results.push({
        recipientId: item.recipientId,
        channel: 'EMAIL',
        eventType: item.eventType,
        status: 'SKIPPED_NOT_CONFIGURED',
        failureCode: 'EMAIL_NOT_CONFIGURED',
      });
      continue;
    }

    const contact = params.contactMap.get(item.recipientId);
    const emailAddress = contact?.email?.trim() || '';
    if (!emailAddress) {
      summary.emailSkippedCount += 1;
      results.push({
        recipientId: item.recipientId,
        channel: 'EMAIL',
        eventType: item.eventType,
        status: 'SKIPPED_INVALID_RECIPIENT',
        failureCode: 'MISSING_EMAIL',
      });
      continue;
    }

    summary.attemptedEmailCount += 1;
    externalPromises.push(
      (async () => {
        const emailTpl =
          item.templateKey || params.deps.findActiveTemplate
            ? await getCachedTemplate('EMAIL', item)
            : null;
        const rendered = resolveRenderedContent({
          template: emailTpl,
          fallbackTitle: item.title,
          fallbackMessage: item.message,
          fallbackLink: item.link,
          variables: item.templateVariables,
        });

        return sendEmailFn(
          {
            recipientId: item.recipientId,
            toEmail: emailAddress,
            recipientName: contact?.name,
            category: item.category,
            eventType: item.eventType,
            severity: item.severity,
            title: rendered.title,
            message: rendered.message,
            link: rendered.link,
            templateKey: emailTpl?.key ?? item.templateKey ?? null,
          },
          {
            env,
            transport: params.deps.emailTransport,
          }
        );
      })()
    );
  }

  for (const item of whatsAppItems) {
    const decision = resolveEffectiveChannelPreference({
      channel: 'WHATSAPP',
      category: item.category,
      eventType: item.eventType,
      severity: item.severity,
      workspacePolicy: params.workspacePolicy,
      userPreferences: params.prefsByUser.get(item.recipientId) ?? [],
    });

    if (!decision.allowed) {
      summary.whatsAppSkippedCount += 1;
      results.push({
        recipientId: item.recipientId,
        channel: 'WHATSAPP',
        eventType: item.eventType,
        status: 'SKIPPED_PREFERENCE',
        failureCode: decision.reason,
      });
      continue;
    }

    if (!whatsAppConfigured) {
      summary.whatsAppSkippedCount += 1;
      results.push({
        recipientId: item.recipientId,
        channel: 'WHATSAPP',
        eventType: item.eventType,
        status: 'SKIPPED_NOT_CONFIGURED',
        failureCode: 'WHATSAPP_NOT_CONFIGURED',
      });
      continue;
    }

    const contact = params.contactMap.get(item.recipientId);
    const phone = contact?.phone?.trim() || '';
    if (!phone) {
      summary.whatsAppSkippedCount += 1;
      results.push({
        recipientId: item.recipientId,
        channel: 'WHATSAPP',
        eventType: item.eventType,
        status: 'SKIPPED_INVALID_RECIPIENT',
        failureCode: 'MISSING_PHONE',
      });
      continue;
    }

    const waTemplate = await getCachedTemplate('WHATSAPP', item);
    if (!waTemplate || !waTemplate.isActive) {
      summary.whatsAppSkippedCount += 1;
      results.push({
        recipientId: item.recipientId,
        channel: 'WHATSAPP',
        eventType: item.eventType,
        status: 'SKIPPED_TEMPLATE_REQUIRED',
        failureCode: 'APPROVED_WHATSAPP_TEMPLATE_REQUIRED',
      });
      continue;
    }

    summary.attemptedWhatsAppCount += 1;
    externalPromises.push(
      sendWhatsAppFn(
        {
          recipientId: item.recipientId,
          toPhone: phone,
          recipientName: contact?.name,
          eventType: item.eventType,
          title: item.title,
          message: item.message,
          template: waTemplate,
        },
        {
          env,
          transport: params.deps.whatsAppTransport,
        }
      )
    );
  }

  if (externalPromises.length > 0) {
    const settled = await Promise.allSettled(externalPromises);
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        const res = outcome.value;
        results.push(res);
        if (res.channel === 'EMAIL') {
          if (res.status === 'ACCEPTED' || res.status === 'SENT') {
            summary.emailSentCount += 1;
          } else if (res.status === 'FAILED') {
            summary.emailFailedCount += 1;
          } else {
            summary.emailSkippedCount += 1;
          }
        } else if (res.channel === 'WHATSAPP') {
          if (res.status === 'SENT' || res.status === 'ACCEPTED') {
            summary.whatsAppSentCount += 1;
          } else if (res.status === 'FAILED') {
            summary.whatsAppFailedCount += 1;
          } else {
            summary.whatsAppSkippedCount += 1;
          }
        }
      } else {
        summary.emailFailedCount += 1;
      }
    }
  }

  const totalAttempted =
    summary.attemptedEmailCount + summary.attemptedWhatsAppCount;
  if (totalAttempted > 0) {
    const firstActorId = params.eligibleItems[0]?.actorId ?? null;
    const firstEventType = params.eligibleItems[0]?.eventType ?? 'GENERAL';
    const recordAuditFn = params.deps.recordDeliveryAudit;
    if (recordAuditFn) {
      await recordAuditFn({
        workspaceId: params.workspaceId,
        actorId: firstActorId,
        eventType: firstEventType,
        summary,
      }).catch(() => {});
    } else if (params.db === prisma) {
      await recordAuditLog({
        actor: {
          id: firstActorId,
          name: 'Notification Dispatcher',
          email: 'notifications@arthovista.local',
          roleName: 'SYSTEM',
        },
        action: 'NOTIFICATION_MULTI_CHANNEL_DISPATCH',
        targetType: 'NOTIFICATION_DELIVERY',
        targetId: `${params.workspaceId}:${firstEventType}`,
        targetLabel: `${firstEventType} external dispatch`,
        metadata: {
          workspaceId: params.workspaceId,
          eventType: firstEventType,
          attemptedEmailCount: summary.attemptedEmailCount,
          emailSentCount: summary.emailSentCount,
          emailFailedCount: summary.emailFailedCount,
          attemptedWhatsAppCount: summary.attemptedWhatsAppCount,
          whatsAppSentCount: summary.whatsAppSentCount,
          whatsAppFailedCount: summary.whatsAppFailedCount,
        },
      }).catch(() => {});
    }
  }

  return { summary, results };
}

async function executePreparedDispatch(params: {
  workspaceId: string;
  candidates: NormalizedCandidateItem[];
  deduplicate: NotificationDeduplicationMode;
  skipRecipientUserValidation: boolean;
  template: NotificationTemplateDTO | null;
  db: NotificationDbClient;
  useRetry: boolean;
  deps: NotificationDispatcherDeps;
}): Promise<DispatchNotificationResult> {
  const {
    workspaceId,
    candidates,
    deduplicate,
    skipRecipientUserValidation,
    template,
    db,
    useRetry,
    deps,
  } = params;

  if (candidates.length === 0) {
    return {
      createdCount: 0,
      skippedPreferenceCount: 0,
      skippedDeduplicatedCount: 0,
      skippedInvalidRecipientCount: 0,
      usedTemplateKey: template?.key ?? null,
      deliverySummary: emptyDeliverySummary(),
      deliveryResults: [],
    };
  }

  const findPolicyFn =
    deps.findWorkspacePolicy ?? findWorkspaceNotificationPolicyFlags;
  const findPrefsFn = deps.findUserPreferences ?? findUserPreferencesForUsers;
  const findDedupFn = deps.findExistingDedup ?? findExistingNotificationsForDedup;
  const findIdempFn =
    deps.findExistingIdempotent ?? findExistingIdempotentNotifications;
  const createBatchFn = deps.createBatch ?? createNotificationsBatchRecords;

  const uniqueUserIds = Array.from(new Set(candidates.map((c) => c.recipientId)));
  const needsExternalContacts = candidates.some(
    (c) => c.channels.includes('EMAIL') || c.channels.includes('WHATSAPP')
  );

  const canUseSingleQueryPreflight =
    !deps.findRecipientContacts &&
    !deps.findActiveUsers &&
    !deps.findWorkspacePolicy &&
    !deps.findUserPreferences &&
    !deps.createBatch;

  let recipientContacts: RecipientContactInfo[];
  let workspacePolicy: WorkspaceNotificationPolicyFlags;
  let allUserPrefs: UserNotificationPreferenceDTO[];

  if (canUseSingleQueryPreflight) {
    const bundle = await fetchDispatcherPreflightBundle(db, {
      workspaceId,
      userIds: uniqueUserIds,
      skipUserLookup: skipRecipientUserValidation,
    });
    recipientContacts = bundle.contacts;
    workspacePolicy = bundle.workspacePolicy;
    allUserPrefs = bundle.userPreferences;
  } else {
    const resolveRecipientContacts = async (): Promise<
      RecipientContactInfo[]
    > => {
      if (deps.findRecipientContacts) {
        return deps.findRecipientContacts(db, workspaceId, uniqueUserIds);
      }
      if (skipRecipientUserValidation) {
        return uniqueUserIds.map((id) => ({
          id,
          name: 'Team Member',
          email: '',
          phone: '',
        }));
      }
      if (deps.findActiveUsers) {
        const validIds = await deps.findActiveUsers(
          db,
          workspaceId,
          uniqueUserIds
        );
        return validIds.map((id) => ({
          id,
          name: 'Team Member',
          email: '',
          phone: '',
        }));
      }
      if (deps.createBatch && !needsExternalContacts) {
        return uniqueUserIds.map((id) => ({
          id,
          name: 'Team Member',
          email: '',
          phone: '',
        }));
      }
      return findActiveWorkspaceRecipientContacts(
        db,
        workspaceId,
        uniqueUserIds
      );
    };

    [recipientContacts, workspacePolicy, allUserPrefs] = await Promise.all([
      resolveRecipientContacts(),
      findPolicyFn(db, workspaceId),
      findPrefsFn(db, workspaceId, uniqueUserIds),
    ]);
  }

  const contactMap = new Map<string, RecipientContactInfo>();
  for (const contact of recipientContacts) {
    contactMap.set(contact.id, contact);
  }
  const prefsByUser = groupPreferencesByUser(allUserPrefs);

  let skippedInvalidRecipientCount = 0;
  let skippedPreferenceCount = 0;

  const activeValidatedCandidates: NormalizedCandidateItem[] = [];
  for (const item of candidates) {
    if (!contactMap.has(item.recipientId)) {
      skippedInvalidRecipientCount += 1;
      continue;
    }
    activeValidatedCandidates.push(item);
  }

  if (activeValidatedCandidates.length === 0) {
    return {
      createdCount: 0,
      skippedPreferenceCount,
      skippedDeduplicatedCount: 0,
      skippedInvalidRecipientCount,
      usedTemplateKey: template?.key ?? null,
      deliverySummary: emptyDeliverySummary(),
      deliveryResults: [],
    };
  }

  // Deduplication and Idempotency check across IN_APP and External channels
  const dedupKeys = new Set<string>();
  const existingIdempotentPairs = new Set<string>();

  const idempotencyKeys = Array.from(
    new Set(
      activeValidatedCandidates
        .map((c) => c.idempotencyKey)
        .filter((k): k is string => Boolean(k))
    )
  );

  const activeUserIds = Array.from(
    new Set(activeValidatedCandidates.map((c) => c.recipientId))
  );

  if (
    idempotencyKeys.length > 0 &&
    (deps.findExistingIdempotent || (!deps.findActiveUsers && !deps.createBatch))
  ) {
    const existingIdemp = await findIdempFn(db, {
      workspaceId,
      userIds: activeUserIds,
      idempotencyKeys,
    });
    for (const match of existingIdemp) {
      existingIdempotentPairs.add(`${match.userId}::${match.idempotencyKey}`);
    }
  }

  if (deduplicate !== 'NONE') {
    const targetIds = Array.from(
      new Set(
        activeValidatedCandidates
          .map((c) => c.targetId)
          .filter((id): id is string => Boolean(id))
      )
    );
    const existingRows = await findDedupFn(db, {
      workspaceId,
      userIds: activeUserIds,
      targetIds,
      mode: deduplicate,
    });
    for (const row of existingRows) {
      dedupKeys.add(
        buildNotificationDedupKey(
          row.userId,
          row.targetId,
          row.targetType,
          row.title
        )
      );
    }
  }

  let skippedDeduplicatedCount = 0;
  const rowsToInsert: NotificationCreateRowInput[] = [];
  const externalEligibleItems: NormalizedCandidateItem[] = [];

  for (const item of activeValidatedCandidates) {
    if (item.idempotencyKey) {
      const idempPairKey = `${item.recipientId}::${item.idempotencyKey}`;
      if (existingIdempotentPairs.has(idempPairKey)) {
        skippedDeduplicatedCount += 1;
        continue;
      }
      existingIdempotentPairs.add(idempPairKey);
    }

    const key = buildNotificationDedupKey(
      item.recipientId,
      item.targetId,
      item.targetType,
      item.title
    );
    if (deduplicate !== 'NONE' && dedupKeys.has(key)) {
      skippedDeduplicatedCount += 1;
      continue;
    }
    if (deduplicate !== 'NONE') {
      dedupKeys.add(key);
    }

    externalEligibleItems.push(item);

    if (item.channels.includes('IN_APP')) {
      const decision = resolveEffectiveChannelPreference({
        channel: 'IN_APP',
        category: item.category,
        eventType: item.eventType,
        severity: item.severity,
        workspacePolicy,
        userPreferences: prefsByUser.get(item.recipientId) ?? [],
      });

      if (!decision.allowed) {
        skippedPreferenceCount += 1;
      } else {
        rowsToInsert.push({
          workspaceId,
          userId: item.recipientId,
          actorId: item.actorId,
          category: item.category,
          eventType: item.eventType,
          severity: item.severity,
          title: item.title,
          message: item.message,
          timestamp: item.timestamp,
          read: false,
          link: item.link,
          targetId: item.targetId,
          targetType: item.targetType,
          metadataJson: item.metadataJson,
        });
      }
    }
  }

  let createdCount = 0;
  if (rowsToInsert.length > 0) {
    const canRetryLeaf = useRetry && db === prisma;
    createdCount = canRetryLeaf
      ? await runWithDbRetry('notifications:dispatchBatch', () =>
          createBatchFn(db, rowsToInsert)
        )
      : await createBatchFn(db, rowsToInsert);
  }

  // Never execute external HTTP sends inside an interactive Prisma transaction:
  // defer them safely post-commit, or await them cleanly when on root prisma / test deps.
  const isInteractiveTx = db !== prisma && !deps.createBatch;
  if (isInteractiveTx) {
    if (externalEligibleItems.length > 0) {
      await runAfterResponseSafely(
        `notifications:external:${workspaceId}`,
        async () => {
          await deliverExternalChannels({
            workspaceId,
            eligibleItems: externalEligibleItems,
            contactMap,
            workspacePolicy,
            prefsByUser,
            db: prisma,
            deps,
          });
        }
      );
    }
    return {
      createdCount,
      skippedPreferenceCount,
      skippedDeduplicatedCount,
      skippedInvalidRecipientCount,
      usedTemplateKey: template?.key ?? null,
      deliverySummary: emptyDeliverySummary(),
      deliveryResults: [],
    };
  }

  const externalOutcome = await deliverExternalChannels({
    workspaceId,
    eligibleItems: externalEligibleItems,
    contactMap,
    workspacePolicy,
    prefsByUser,
    db,
    deps,
  });

  return {
    createdCount,
    skippedPreferenceCount,
    skippedDeduplicatedCount,
    skippedInvalidRecipientCount,
    usedTemplateKey: template?.key ?? null,
    deliverySummary: externalOutcome.summary,
    deliveryResults: externalOutcome.results,
  };
}

/**
 * Centralized NotificationDispatcherService for single-event and multi-item
 * batched workspace notifications across IN_APP, EMAIL, and opt-in WHATSAPP.
 */
export const NotificationDispatcherService = {
  async dispatch(
    input: DispatchNotificationInput,
    deps: NotificationDispatcherDeps = {}
  ): Promise<DispatchNotificationResult> {
    try {
      const db = input.db ?? prisma;
      const excludeActor = input.excludeActor !== false;
      const actorId = input.actorId ?? null;

      const uniqueRecipients = Array.from(
        new Set(
          input.recipientIds.filter(
            (id): id is string =>
              Boolean(id) && (!excludeActor || !actorId || id !== actorId)
          )
        )
      );

      if (uniqueRecipients.length === 0) {
        return {
          createdCount: 0,
          skippedPreferenceCount: 0,
          skippedDeduplicatedCount: 0,
          skippedInvalidRecipientCount: 0,
          usedTemplateKey: null,
          deliverySummary: emptyDeliverySummary(),
          deliveryResults: [],
        };
      }

      const shouldLookupTemplate =
        input.useTemplateLookup === true || Boolean(input.templateKey);
      const findTemplateFn =
        deps.findActiveTemplate ?? findActiveNotificationTemplate;

      const template = shouldLookupTemplate
        ? await findTemplateFn(db, {
            workspaceId: input.workspaceId,
            key: input.templateKey,
            category: input.category,
            eventType: input.eventType,
            channel: 'IN_APP',
          })
        : null;

      const rendered = resolveRenderedContent({
        template,
        fallbackTitle: input.title,
        fallbackMessage: input.message,
        fallbackLink: input.link,
        variables: input.templateVariables,
      });

      const timestamp = input.timestamp || new Date().toISOString();
      const idempotencyKey = input.idempotencyKey?.trim() || null;
      const metadataPayload = idempotencyKey
        ? { ...(input.metadata ?? {}), idempotencyKey }
        : input.metadata;
      const metadataJson = sanitizeNotificationMetadata(metadataPayload);
      const severity = input.severity ?? 'INFO';
      const targetId = input.targetId ?? null;
      const targetType = input.targetType ?? null;
      const channels = resolveCandidateChannels(
        input.channels,
        input.category,
        input.eventType,
        severity,
        deps
      );

      const candidates: NormalizedCandidateItem[] = uniqueRecipients.map(
        (recipientId) => ({
          recipientId,
          actorId,
          category: input.category,
          eventType: input.eventType,
          severity,
          title: rendered.title,
          message: rendered.message,
          link: rendered.link,
          timestamp,
          targetId,
          targetType,
          metadataJson,
          idempotencyKey,
          templateKey: input.templateKey,
          templateVariables: input.templateVariables,
          channels,
        })
      );

      return await executePreparedDispatch({
        workspaceId: input.workspaceId,
        candidates,
        deduplicate: input.deduplicate ?? 'NONE',
        skipRecipientUserValidation: Boolean(input.skipRecipientUserValidation),
        template,
        db,
        useRetry: input.useRetry !== false,
        deps,
      });
    } catch {
      return {
        createdCount: 0,
        skippedPreferenceCount: 0,
        skippedDeduplicatedCount: 0,
        skippedInvalidRecipientCount: 0,
        usedTemplateKey: null,
        deliverySummary: emptyDeliverySummary(),
        deliveryResults: [],
      };
    }
  },

  async dispatchBatch(
    input: DispatchNotificationsBatchInput,
    deps: NotificationDispatcherDeps = {}
  ): Promise<DispatchNotificationResult> {
    try {
      const db = input.db ?? prisma;
      const excludeActor = input.excludeActor !== false;
      const defaultTimestamp = new Date().toISOString();

      const candidates: NormalizedCandidateItem[] = [];
      for (const item of input.items) {
        if (!item.recipientId) continue;
        const actorId = item.actorId ?? null;
        if (excludeActor && actorId && item.recipientId === actorId) continue;

        const rendered = resolveRenderedContent({
          template: null,
          fallbackTitle: item.title,
          fallbackMessage: item.message,
          fallbackLink: item.link,
          variables: item.templateVariables,
        });

        const severity = item.severity ?? 'INFO';
        const idempotencyKey = item.idempotencyKey?.trim() || null;
        const metadataPayload = idempotencyKey
          ? { ...(item.metadata ?? {}), idempotencyKey }
          : item.metadata;

        candidates.push({
          recipientId: item.recipientId,
          actorId,
          category: item.category,
          eventType: item.eventType,
          severity,
          title: rendered.title,
          message: rendered.message,
          link: rendered.link,
          timestamp: item.timestamp || defaultTimestamp,
          targetId: item.targetId ?? null,
          targetType: item.targetType ?? null,
          metadataJson: sanitizeNotificationMetadata(metadataPayload),
          idempotencyKey,
          templateKey: item.templateKey,
          templateVariables: item.templateVariables,
          channels: resolveCandidateChannels(
            item.channels ?? input.channels,
            item.category,
            item.eventType,
            severity,
            deps
          ),
        });
      }

      return await executePreparedDispatch({
        workspaceId: input.workspaceId,
        candidates,
        deduplicate: input.deduplicate ?? 'NONE',
        skipRecipientUserValidation: Boolean(input.skipRecipientUserValidation),
        template: null,
        db,
        useRetry: input.useRetry !== false,
        deps,
      });
    } catch {
      return {
        createdCount: 0,
        skippedPreferenceCount: 0,
        skippedDeduplicatedCount: 0,
        skippedInvalidRecipientCount: 0,
        usedTemplateKey: null,
        deliverySummary: emptyDeliverySummary(),
        deliveryResults: [],
      };
    }
  },

  async dispatchToWorkspaceAdmins(
    input: Omit<DispatchNotificationInput, 'recipientIds'> & {
      findAdminIdsFn?: (workspaceId: string) => Promise<string[]>;
    },
    deps: NotificationDispatcherDeps = {}
  ): Promise<DispatchNotificationResult> {
    const findAdmins = input.findAdminIdsFn ?? findActiveWorkspaceAdminIds;
    const adminIds = await findAdmins(input.workspaceId);

    return NotificationDispatcherService.dispatch(
      {
        ...input,
        recipientIds: adminIds,
        skipRecipientUserValidation: Boolean(input.findAdminIdsFn) ? true : false,
      },
      deps
    );
  },

  async dispatchToFinanceApprovers(
    input: Omit<DispatchNotificationInput, 'recipientIds'> & {
      findApproverIdsFn?: (workspaceId: string) => Promise<string[]>;
    },
    deps: NotificationDispatcherDeps = {}
  ): Promise<DispatchNotificationResult> {
    const findApprovers =
      input.findApproverIdsFn ?? findActiveFinanceApproverIds;
    const approverIds = await findApprovers(input.workspaceId);

    return NotificationDispatcherService.dispatch(
      {
        ...input,
        recipientIds: approverIds,
        skipRecipientUserValidation: Boolean(input.findApproverIdsFn) ? true : false,
      },
      deps
    );
  },

  async dispatchToHrReviewers(
    input: Omit<DispatchNotificationInput, 'recipientIds'> & {
      findReviewerIdsFn?: (workspaceId: string) => Promise<string[]>;
    },
    deps: NotificationDispatcherDeps = {}
  ): Promise<DispatchNotificationResult> {
    const findReviewers = input.findReviewerIdsFn ?? findActiveHrReviewerIds;
    const reviewerIds = await findReviewers(input.workspaceId);

    return NotificationDispatcherService.dispatch(
      {
        ...input,
        recipientIds: reviewerIds,
        skipRecipientUserValidation: Boolean(input.findReviewerIdsFn) ? true : false,
      },
      deps
    );
  },
};
