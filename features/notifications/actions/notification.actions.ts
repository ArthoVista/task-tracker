'use server';

import {
  getActionErrorMessage,
  requireAdmin,
  requireAuth,
  requirePermission,
} from '@/lib/rbac';
import type { ActionResult } from '@/types';
import {
  dispatchNotificationActionSchema,
  listNotificationsQuerySchema,
  notificationDeltaSyncQuerySchema,
  notificationFeedQuerySchema,
  notificationIdSchema,
  notificationTemplateUpsertSchema,
  toggleNotificationTemplateSchema,
  upsertUserNotificationPreferenceSchema,
} from '../schemas';
import {
  NotificationDispatcherService,
  archiveAllReadNotificationsService,
  archiveNotificationService,
  deleteNotificationService,
  deleteReadNotificationsService,
  getNotificationFeedService,
  getUnreadNotificationCountService,
  getUnreadNotificationSummaryService,
  getUserNotificationPreferencesService,
  listNotificationTemplatesService,
  listUserNotificationsService,
  markAllNotificationsReadService,
  markNotificationReadService,
  markNotificationUnreadService,
  resetUserNotificationPreferencesService,
  restoreNotificationService,
  syncNotificationDeltaService,
  toggleNotificationTemplateService,
  upsertNotificationTemplateService,
  upsertUserNotificationPreferenceService,
} from '../services';
import type {
  DispatchNotificationResult,
  ListNotificationsResult,
  NotificationDeltaSyncResult,
  NotificationFeedPageResult,
  NotificationMutationResult,
  NotificationTemplateDTO,
  UnreadCountSummary,
  UserNotificationPreferenceDTO,
} from '../types';

export async function syncNotificationDeltaAction(
  rawQuery: unknown = {}
): Promise<ActionResult<NotificationDeltaSyncResult>> {
  try {
    const user = await requireAuth();
    const parsed = notificationDeltaSyncQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) {
      return {
        ok: false,
        error:
          parsed.error.issues[0]?.message ??
          'Invalid notification sync parameters.',
      };
    }
    const data = await syncNotificationDeltaService(user, parsed.data);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to synchronize notifications.'),
    };
  }
}

export async function getNotificationFeedAction(
  rawQuery: unknown = {}
): Promise<ActionResult<NotificationFeedPageResult>> {
  try {
    const user = await requireAuth();
    const parsed = notificationFeedQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) {
      return {
        ok: false,
        error:
          parsed.error.issues[0]?.message ??
          'Invalid notification feed parameters.',
      };
    }
    const data = await getNotificationFeedService(user, parsed.data);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to load notification feed.'),
    };
  }
}

export async function listNotificationsAction(
  rawFilters: unknown = {}
): Promise<ActionResult<ListNotificationsResult>> {
  try {
    const user = await requireAuth();
    const parsed = listNotificationsQuerySchema.safeParse(rawFilters ?? {});
    if (!parsed.success) {
      return {
        ok: false,
        error:
          parsed.error.issues[0]?.message ??
          'Invalid notification filter parameters.',
      };
    }
    const data = await listUserNotificationsService(user, parsed.data);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to load notifications.'),
    };
  }
}

export async function getUnreadNotificationSummaryAction(): Promise<
  ActionResult<UnreadCountSummary>
> {
  try {
    const user = await requireAuth();
    const data = await getUnreadNotificationSummaryService(user);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to fetch unread summary.'),
    };
  }
}

export async function getUnreadNotificationCountAction(): Promise<
  ActionResult<{ unreadCount: number }>
> {
  try {
    const user = await requireAuth();
    const unreadCount = await getUnreadNotificationCountService(user);
    return { ok: true, data: { unreadCount } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to fetch unread count.'),
    };
  }
}

export async function markNotificationReadAction(
  notificationId: string
): Promise<ActionResult<NotificationMutationResult>> {
  try {
    const user = await requireAuth();
    const parsedId = notificationIdSchema.safeParse(notificationId);
    if (!parsedId.success) {
      return {
        ok: false,
        error: parsedId.error.issues[0]?.message ?? 'Invalid notification ID.',
      };
    }
    const data = await markNotificationReadService(user, parsedId.data);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to mark notification read.'),
    };
  }
}

export async function markNotificationUnreadAction(
  notificationId: string
): Promise<ActionResult<NotificationMutationResult>> {
  try {
    const user = await requireAuth();
    const parsedId = notificationIdSchema.safeParse(notificationId);
    if (!parsedId.success) {
      return {
        ok: false,
        error: parsedId.error.issues[0]?.message ?? 'Invalid notification ID.',
      };
    }
    const data = await markNotificationUnreadService(user, parsedId.data);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to mark notification unread.'),
    };
  }
}

export async function markAllNotificationsReadAction(): Promise<
  ActionResult<NotificationMutationResult>
> {
  try {
    const user = await requireAuth();
    const data = await markAllNotificationsReadService(user);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to mark notifications read.'),
    };
  }
}

export async function archiveNotificationAction(
  notificationId: string
): Promise<ActionResult<NotificationMutationResult>> {
  try {
    const user = await requireAuth();
    const parsedId = notificationIdSchema.safeParse(notificationId);
    if (!parsedId.success) {
      return {
        ok: false,
        error: parsedId.error.issues[0]?.message ?? 'Invalid notification ID.',
      };
    }
    const data = await archiveNotificationService(user, parsedId.data);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to archive notification.'),
    };
  }
}

export async function restoreNotificationAction(
  notificationId: string
): Promise<ActionResult<NotificationMutationResult>> {
  try {
    const user = await requireAuth();
    const parsedId = notificationIdSchema.safeParse(notificationId);
    if (!parsedId.success) {
      return {
        ok: false,
        error: parsedId.error.issues[0]?.message ?? 'Invalid notification ID.',
      };
    }
    const data = await restoreNotificationService(user, parsedId.data);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to restore notification.'),
    };
  }
}

export async function archiveAllReadNotificationsAction(): Promise<
  ActionResult<NotificationMutationResult>
> {
  try {
    const user = await requireAuth();
    const data = await archiveAllReadNotificationsService(user);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to archive read notifications.'),
    };
  }
}

export async function deleteNotificationAction(
  notificationId: string
): Promise<ActionResult<NotificationMutationResult>> {
  try {
    const user = await requireAuth();
    const parsedId = notificationIdSchema.safeParse(notificationId);
    if (!parsedId.success) {
      return {
        ok: false,
        error: parsedId.error.issues[0]?.message ?? 'Invalid notification ID.',
      };
    }
    const data = await deleteNotificationService(user, parsedId.data);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to delete notification.'),
    };
  }
}

export async function deleteReadNotificationsAction(): Promise<
  ActionResult<NotificationMutationResult>
> {
  try {
    const user = await requireAuth();
    const data = await deleteReadNotificationsService(user);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to delete read notifications.'),
    };
  }
}

export async function getMyNotificationPreferencesAction(): Promise<
  ActionResult<UserNotificationPreferenceDTO[]>
> {
  try {
    const user = await requireAuth();
    const data = await getUserNotificationPreferencesService(user);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to load notification preferences.'),
    };
  }
}

export async function upsertMyNotificationPreferenceAction(
  rawInput: unknown
): Promise<ActionResult<UserNotificationPreferenceDTO>> {
  try {
    const user = await requireAuth();
    const parsed = upsertUserNotificationPreferenceSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid notification preference.',
      };
    }
    const data = await upsertUserNotificationPreferenceService(user, parsed.data);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to update notification preference.'),
    };
  }
}

export async function resetMyNotificationPreferencesAction(): Promise<
  ActionResult<{ deletedCount: number }>
> {
  try {
    const user = await requireAuth();
    const data = await resetUserNotificationPreferencesService(user);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to reset notification preferences.'),
    };
  }
}

export async function listNotificationTemplatesAction(): Promise<
  ActionResult<NotificationTemplateDTO[]>
> {
  try {
    const user = await requirePermission(['settings.view', 'settings.manage']);
    const data = await listNotificationTemplatesService(user);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to load notification templates.'),
    };
  }
}

export async function upsertNotificationTemplateAction(
  rawInput: unknown
): Promise<ActionResult<NotificationTemplateDTO>> {
  try {
    const user = await requirePermission('settings.manage');
    const parsed = notificationTemplateUpsertSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid notification template.',
      };
    }
    const data = await upsertNotificationTemplateService(user, parsed.data);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to save notification template.'),
    };
  }
}

export async function toggleNotificationTemplateAction(
  rawInput: unknown
): Promise<ActionResult<NotificationTemplateDTO>> {
  try {
    const user = await requirePermission('settings.manage');
    const parsed = toggleNotificationTemplateSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid template toggle payload.',
      };
    }
    const data = await toggleNotificationTemplateService(
      user,
      parsed.data.templateId,
      parsed.data.isActive
    );
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to update notification template status.'),
    };
  }
}

export async function dispatchSystemNotificationAction(
  rawInput: unknown
): Promise<ActionResult<DispatchNotificationResult>> {
  try {
    const admin = await requireAdmin();
    const parsed = dispatchNotificationActionSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid notification payload.',
      };
    }
    const data = await NotificationDispatcherService.dispatch({
      workspaceId: admin.workspaceId,
      actorId: admin.id,
      recipientIds: parsed.data.recipientIds,
      category: parsed.data.category,
      eventType: parsed.data.eventType,
      severity: parsed.data.severity,
      title: parsed.data.title,
      message: parsed.data.message,
      templateKey: parsed.data.templateKey,
      templateVariables: parsed.data.templateVariables,
      link: parsed.data.link,
      targetId: parsed.data.targetId,
      targetType: parsed.data.targetType,
      deduplicate: parsed.data.deduplicate,
      excludeActor: false,
    });
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to dispatch system notification.'),
    };
  }
}
