import { measurePerf } from '@/lib/perf';
import { AuthError, type AuthUser } from '@/lib/rbac';
import { decodeNotificationCursor } from '../utils';
import {
  archiveAllReadUserNotificationsTx,
  deleteReadUserNotificationsTx,
  executeOwnedNotificationMutation,
  fetchNotificationDeltaRecords,
  fetchNotificationFeedPageRecords,
  listUserNotificationRecords,
  markAllUserNotificationsReadTx,
} from '../repositories';
import type {
  ListNotificationsResult,
  NotificationCategory,
  NotificationDeltaQueryInput,
  NotificationDeltaSyncResult,
  NotificationFeedPageResult,
  NotificationFeedQueryInput,
  NotificationMutationResult,
  NotificationSeverity,
  NotificationSortOrder,
  NotificationFeedStatusFilter,
  OwnedNotificationMutationOperation,
  UnreadCountSummary,
} from '../types';

export interface NotificationFeedDeps {
  fetchFeedPageFn?: (params: {
    workspaceId: string;
    userId: string;
    cursor?: { createdAt: Date; id: string };
    limit: number;
    status: NotificationFeedStatusFilter;
    category?: NotificationCategory;
    severity?: NotificationSeverity;
    search?: string;
    sort: NotificationSortOrder;
  }) => Promise<NotificationFeedPageResult>;
  mutateOwnedFn?: (params: {
    workspaceId: string;
    userId: string;
    notificationId: string;
    operation: OwnedNotificationMutationOperation;
  }) => Promise<
    | { found: false }
    | { found: true; updated: boolean; summary: UnreadCountSummary }
  >;
  markAllReadFn?: (
    workspaceId: string,
    userId: string
  ) => Promise<{ count: number; summary: UnreadCountSummary }>;
  archiveAllReadFn?: (
    workspaceId: string,
    userId: string
  ) => Promise<{ count: number; summary: UnreadCountSummary }>;
  deleteReadFn?: (
    workspaceId: string,
    userId: string
  ) => Promise<{ count: number; summary: UnreadCountSummary }>;
  fetchDeltaFn?: (params: {
    workspaceId: string;
    userId: string;
    since?: { createdAt: Date; id: string };
    trackedIds?: string[];
    limit: number;
  }) => Promise<NotificationDeltaSyncResult>;
  bypassRateLimit?: boolean;
}

const SYNC_RATE_WINDOW_MS = 60_000;
const SYNC_MAX_REQUESTS_PER_WINDOW = 45;
const syncRateStore = new Map<string, { count: number; resetAt: number }>();

function checkNotificationSyncRateLimit(
  workspaceId: string,
  userId: string
): boolean {
  const key = `${workspaceId}:${userId}`;
  const now = Date.now();
  const entry = syncRateStore.get(key);
  if (!entry || now >= entry.resetAt) {
    if (syncRateStore.size >= 2000) {
      const oldest = syncRateStore.keys().next().value;
      if (oldest) syncRateStore.delete(oldest);
    }
    syncRateStore.set(key, { count: 1, resetAt: now + SYNC_RATE_WINDOW_MS });
    return true;
  }
  if (entry.count >= SYNC_MAX_REQUESTS_PER_WINDOW) {
    return false;
  }
  entry.count += 1;
  return true;
}

export async function syncNotificationDeltaService(
  user: Pick<AuthUser, 'id' | 'workspaceId'>,
  query: NotificationDeltaQueryInput,
  deps: NotificationFeedDeps = {}
): Promise<NotificationDeltaSyncResult> {
  return measurePerf(
    'notifications:syncDelta',
    async () => {
      if (
        !deps.bypassRateLimit &&
        !checkNotificationSyncRateLimit(user.workspaceId, user.id)
      ) {
        throw new AuthError(
          'Notification sync rate limit exceeded. Retrying shortly.',
          429
        );
      }

      let decodedSince: { createdAt: Date; id: string } | undefined;
      if (query.sinceCursor !== undefined) {
        const parsed = decodeNotificationCursor(query.sinceCursor);
        if (!parsed.ok) {
          throw new AuthError('Invalid synchronization cursor.', 400);
        }
        decodedSince = parsed.value;
      }

      const fetchDeltaFn = deps.fetchDeltaFn ?? fetchNotificationDeltaRecords;
      return fetchDeltaFn({
        workspaceId: user.workspaceId,
        userId: user.id,
        since: decodedSince,
        trackedIds: query.trackedIds,
        limit: query.limit,
      });
    },
    'action'
  );
}

async function runSingleOwnedNotificationMutation(
  user: Pick<AuthUser, 'id' | 'workspaceId'>,
  notificationId: string,
  operation: OwnedNotificationMutationOperation,
  perfLabel: string,
  deps: NotificationFeedDeps
): Promise<NotificationMutationResult> {
  return measurePerf(
    perfLabel,
    async () => {
      const mutateFn = deps.mutateOwnedFn ?? executeOwnedNotificationMutation;
      const result = await mutateFn({
        workspaceId: user.workspaceId,
        userId: user.id,
        notificationId,
        operation,
      });

      if (!result.found) {
        throw new AuthError('Notification not found.', 404);
      }

      return {
        updated: result.updated,
        unreadCount: result.summary.unreadCount,
        byCategory: result.summary.byCategory,
      };
    },
    'action'
  );
}

export async function getNotificationFeedService(
  user: Pick<AuthUser, 'id' | 'workspaceId'>,
  query: NotificationFeedQueryInput,
  deps: NotificationFeedDeps = {}
): Promise<NotificationFeedPageResult> {
  return measurePerf(
    'notifications:feed',
    async () => {
      let decodedCursor: { createdAt: Date; id: string } | undefined;
      if (query.cursor !== undefined) {
        const parsed = decodeNotificationCursor(query.cursor);
        if (!parsed.ok) {
          throw new AuthError('Invalid pagination cursor.', 400);
        }
        decodedCursor = parsed.value;
      }

      const fetchFn = deps.fetchFeedPageFn ?? fetchNotificationFeedPageRecords;
      return fetchFn({
        workspaceId: user.workspaceId,
        userId: user.id,
        cursor: decodedCursor,
        limit: query.limit,
        status: query.status,
        category: query.category,
        severity: query.severity,
        search: query.search,
        sort: query.sort,
      });
    },
    'action'
  );
}

export async function listUserNotificationsService(
  user: AuthUser,
  filters: {
    page: number;
    pageSize: number;
    unreadOnly?: boolean;
    category?: NotificationCategory;
    search?: string;
    includeArchived?: boolean;
  }
): Promise<ListNotificationsResult> {
  return measurePerf(
    'notifications:list',
    async () => {
      const { items, total, unreadCount } = await listUserNotificationRecords({
        workspaceId: user.workspaceId,
        userId: user.id,
        page: filters.page,
        pageSize: filters.pageSize,
        unreadOnly: filters.unreadOnly,
        category: filters.category,
        search: filters.search,
        includeArchived: filters.includeArchived,
      });

      const totalPages = Math.max(1, Math.ceil(total / filters.pageSize));
      return {
        items,
        total,
        unreadCount,
        page: filters.page,
        pageSize: filters.pageSize,
        totalPages,
      };
    },
    'action'
  );
}

export async function markNotificationReadService(
  user: Pick<AuthUser, 'id' | 'workspaceId'>,
  notificationId: string,
  deps: NotificationFeedDeps = {}
): Promise<NotificationMutationResult> {
  return runSingleOwnedNotificationMutation(
    user,
    notificationId,
    'MARK_READ',
    'notifications:markRead',
    deps
  );
}

export async function markNotificationUnreadService(
  user: Pick<AuthUser, 'id' | 'workspaceId'>,
  notificationId: string,
  deps: NotificationFeedDeps = {}
): Promise<NotificationMutationResult> {
  return runSingleOwnedNotificationMutation(
    user,
    notificationId,
    'MARK_UNREAD',
    'notifications:markUnread',
    deps
  );
}

export async function archiveNotificationService(
  user: Pick<AuthUser, 'id' | 'workspaceId'>,
  notificationId: string,
  deps: NotificationFeedDeps = {}
): Promise<NotificationMutationResult> {
  return runSingleOwnedNotificationMutation(
    user,
    notificationId,
    'ARCHIVE',
    'notifications:archive',
    deps
  );
}

export async function restoreNotificationService(
  user: Pick<AuthUser, 'id' | 'workspaceId'>,
  notificationId: string,
  deps: NotificationFeedDeps = {}
): Promise<NotificationMutationResult> {
  return runSingleOwnedNotificationMutation(
    user,
    notificationId,
    'RESTORE',
    'notifications:restore',
    deps
  );
}

export async function markAllNotificationsReadService(
  user: Pick<AuthUser, 'id' | 'workspaceId'>,
  deps: NotificationFeedDeps = {}
): Promise<NotificationMutationResult> {
  return measurePerf(
    'notifications:markAllRead',
    async () => {
      const fn = deps.markAllReadFn ?? markAllUserNotificationsReadTx;
      const { count, summary } = await fn(user.workspaceId, user.id);
      return {
        updated: count > 0,
        count,
        unreadCount: summary.unreadCount,
        byCategory: summary.byCategory,
      };
    },
    'action'
  );
}

export async function archiveAllReadNotificationsService(
  user: Pick<AuthUser, 'id' | 'workspaceId'>,
  deps: NotificationFeedDeps = {}
): Promise<NotificationMutationResult> {
  return measurePerf(
    'notifications:archiveAllRead',
    async () => {
      const fn = deps.archiveAllReadFn ?? archiveAllReadUserNotificationsTx;
      const { count, summary } = await fn(user.workspaceId, user.id);
      return {
        updated: count > 0,
        count,
        unreadCount: summary.unreadCount,
        byCategory: summary.byCategory,
      };
    },
    'action'
  );
}

export async function deleteNotificationService(
  user: Pick<AuthUser, 'id' | 'workspaceId'>,
  notificationId: string,
  deps: NotificationFeedDeps = {}
): Promise<NotificationMutationResult> {
  return runSingleOwnedNotificationMutation(
    user,
    notificationId,
    'DELETE',
    'notifications:delete',
    deps
  );
}

export async function deleteReadNotificationsService(
  user: Pick<AuthUser, 'id' | 'workspaceId'>,
  deps: NotificationFeedDeps = {}
): Promise<NotificationMutationResult> {
  return measurePerf(
    'notifications:deleteRead',
    async () => {
      const fn = deps.deleteReadFn ?? deleteReadUserNotificationsTx;
      const { count, summary } = await fn(user.workspaceId, user.id);
      return {
        updated: count > 0,
        count,
        unreadCount: summary.unreadCount,
        byCategory: summary.byCategory,
      };
    },
    'action'
  );
}
