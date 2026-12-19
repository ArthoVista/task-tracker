import type {
  NotificationBroadcastMessage,
  NotificationBroadcastOperation,
  NotificationCategory,
  NotificationFeedStatusFilter,
  NotificationRecordDTO,
  NotificationSeverity,
  NotificationSortOrder,
  NotificationStateDelta,
} from '../types';
import { encodeNotificationCursor } from './notification.utils';

export const NOTIFICATION_POLL_BASE_MS = 25_000;
export const NOTIFICATION_POLL_JITTER_MS = 3_000;
export const NOTIFICATION_POLL_MAX_BACKOFF_MS = 120_000;
export const NOTIFICATION_REFRESH_COALESCE_MS = 4_000;
export const NOTIFICATION_BROADCAST_CHANNEL_NAME = 'arthovista_notifications_sync';

/**
 * Computes next poll delay with bounded jitter (default 22s–28s) to avoid
 * synchronized multi-client polling storms.
 */
export function computePollDelayWithJitter(
  baseMs = NOTIFICATION_POLL_BASE_MS,
  jitterMs = NOTIFICATION_POLL_JITTER_MS,
  randomFn: () => number = Math.random
): number {
  const offset = (randomFn() * 2 - 1) * jitterMs;
  return Math.max(5_000, Math.round(baseMs + offset));
}

/**
 * Exponential backoff delay after consecutive failures, capped at maxBackoffMs,
 * plus small positive jitter.
 */
export function computeExponentialBackoffMs(
  consecutiveFailures: number,
  baseMs = NOTIFICATION_POLL_BASE_MS,
  maxBackoffMs = NOTIFICATION_POLL_MAX_BACKOFF_MS,
  randomFn: () => number = Math.random
): number {
  if (consecutiveFailures <= 0) {
    return computePollDelayWithJitter(baseMs, NOTIFICATION_POLL_JITTER_MS, randomFn);
  }
  const exp = Math.min(maxBackoffMs, baseMs * Math.pow(2, consecutiveFailures));
  const jitter = Math.round(randomFn() * 2_000);
  return Math.min(maxBackoffMs, exp + jitter);
}

/**
 * Deterministic ordering comparator matching PostgreSQL (createdAt DESC, id DESC)
 * or (createdAt ASC, id ASC).
 */
export function compareNotificationsOrder(
  a: Pick<NotificationRecordDTO, 'createdAt' | 'id' | 'timestamp'>,
  b: Pick<NotificationRecordDTO, 'createdAt' | 'id' | 'timestamp'>,
  sort: NotificationSortOrder = 'newest'
): number {
  const timeA = Date.parse(a.createdAt || a.timestamp) || 0;
  const timeB = Date.parse(b.createdAt || b.timestamp) || 0;
  if (timeA !== timeB) {
    return sort === 'oldest' ? timeA - timeB : timeB - timeA;
  }
  if (a.id === b.id) return 0;
  return sort === 'oldest'
    ? a.id.localeCompare(b.id)
    : b.id.localeCompare(a.id);
}

export function deriveLatestCursorFromItems(
  items: Array<Pick<NotificationRecordDTO, 'createdAt' | 'id' | 'timestamp'>>
): string | null {
  if (items.length === 0) return null;
  let newest = items[0]!;
  for (const item of items) {
    if (compareNotificationsOrder(item, newest, 'newest') < 0) {
      newest = item;
    }
  }
  const createdAtIso = newest.createdAt || newest.timestamp;
  if (!createdAtIso || !newest.id) return null;
  return encodeNotificationCursor({ createdAt: createdAtIso, id: newest.id });
}

export function matchesNotificationFeedFilter(
  item: Pick<
    NotificationRecordDTO,
    'read' | 'archivedAt' | 'category' | 'severity' | 'title' | 'message'
  >,
  filters: {
    status: NotificationFeedStatusFilter;
    category?: NotificationCategory | '';
    severity?: NotificationSeverity | '';
    search?: string;
  }
): boolean {
  const isArchived = item.archivedAt !== null && item.archivedAt !== undefined;
  if (filters.status === 'ARCHIVED') {
    if (!isArchived) return false;
  } else {
    if (isArchived) return false;
    if (filters.status === 'UNREAD' && item.read) return false;
    if (filters.status === 'READ' && !item.read) return false;
  }

  if (filters.category && item.category !== filters.category) {
    return false;
  }
  if (filters.severity && item.severity !== filters.severity) {
    return false;
  }

  const term = filters.search?.trim().toLowerCase();
  if (term) {
    const inTitle = item.title.toLowerCase().includes(term);
    const inMsg = item.message.toLowerCase().includes(term);
    if (!inTitle && !inMsg) return false;
  }

  return true;
}

/**
 * Applies server delta (newItems + stateUpdates) cleanly without duplicates:
 * - Updates read/readAt/archivedAt in-place on existing items.
 * - Excludes items that no longer match active filters (e.g., newly archived in ALL/UNREAD).
 * - Optionally merges matching new items (or returns them separately for buffered display).
 */
export function applyDeltaToNotificationList(params: {
  currentItems: NotificationRecordDTO[];
  newItems: NotificationRecordDTO[];
  stateUpdates: NotificationStateDelta[];
  filters: {
    status: NotificationFeedStatusFilter;
    category?: NotificationCategory | '';
    severity?: NotificationSeverity | '';
    search?: string;
    sort: NotificationSortOrder;
  };
  prependNewItems: boolean;
  maxItems?: number;
}): {
  items: NotificationRecordDTO[];
  deferredNewItems: NotificationRecordDTO[];
  changed: boolean;
} {
  const stateMap = new Map(params.stateUpdates.map((s) => [s.id, s]));
  const seenIds = new Set<string>();
  const updatedCurrent: NotificationRecordDTO[] = [];
  let hasStateChange = false;
  let hasFilterChange = false;

  for (const existing of params.currentItems) {
    if (seenIds.has(existing.id)) {
      hasFilterChange = true;
      continue;
    }
    seenIds.add(existing.id);

    const deltaState = stateMap.get(existing.id);
    const stateDiffers = Boolean(
      deltaState &&
        (deltaState.read !== existing.read ||
          deltaState.readAt !== existing.readAt ||
          deltaState.archivedAt !== existing.archivedAt)
    );
    if (stateDiffers) {
      hasStateChange = true;
    }

    const merged: NotificationRecordDTO = stateDiffers && deltaState
      ? {
          ...existing,
          read: deltaState.read,
          readAt: deltaState.readAt,
          archivedAt: deltaState.archivedAt,
        }
      : existing;

    if (matchesNotificationFeedFilter(merged, params.filters)) {
      updatedCurrent.push(merged);
    } else {
      hasFilterChange = true;
    }
  }

  const matchingNew: NotificationRecordDTO[] = [];
  for (const fresh of params.newItems) {
    if (seenIds.has(fresh.id)) continue;
    seenIds.add(fresh.id);
    if (matchesNotificationFeedFilter(fresh, params.filters)) {
      matchingNew.push(fresh);
    }
  }

  if (matchingNew.length === 0 && !hasStateChange && !hasFilterChange) {
    const unchangedItems =
      typeof params.maxItems === 'number' &&
      params.currentItems.length > params.maxItems
        ? params.currentItems.slice(0, params.maxItems)
        : params.currentItems;
    return {
      items: unchangedItems,
      deferredNewItems: [],
      changed: unchangedItems.length !== params.currentItems.length,
    };
  }

  if (!params.prependNewItems) {
    return {
      items: updatedCurrent,
      deferredNewItems: matchingNew.sort((a, b) =>
        compareNotificationsOrder(a, b, params.filters.sort)
      ),
      changed: hasStateChange || hasFilterChange,
    };
  }

  const combined = [...matchingNew, ...updatedCurrent].sort((a, b) =>
    compareNotificationsOrder(a, b, params.filters.sort)
  );
  return {
    items:
      typeof params.maxItems === 'number'
        ? combined.slice(0, params.maxItems)
        : combined,
    deferredNewItems: [],
    changed: matchingNew.length > 0 || hasStateChange || hasFilterChange,
  };
}

/**
 * Validates and sanitizes BroadcastChannel payloads so untrusted/malformed
 * messages or forbidden fields never enter client state.
 */
export function buildSanitizedBroadcastMessage(params: {
  tabId: string;
  operation: NotificationBroadcastOperation;
  notificationIds?: string[];
  unreadCount: number;
}): NotificationBroadcastMessage {
  return {
    channel: NOTIFICATION_BROADCAST_CHANNEL_NAME,
    tabId: params.tabId.slice(0, 64),
    operation: params.operation,
    ...(params.notificationIds && params.notificationIds.length > 0
      ? { notificationIds: params.notificationIds.slice(0, 100) }
      : {}),
    unreadCount: Math.max(0, Math.floor(params.unreadCount)),
    sentAt: Date.now(),
  };
}

export function parseSanitizedBroadcastMessage(
  raw: unknown
): NotificationBroadcastMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (candidate.channel !== NOTIFICATION_BROADCAST_CHANNEL_NAME) return null;
  if (typeof candidate.tabId !== 'string' || !candidate.tabId) return null;
  if (
    candidate.operation !== 'MARK_READ' &&
    candidate.operation !== 'MARK_UNREAD' &&
    candidate.operation !== 'MARK_ALL_READ' &&
    candidate.operation !== 'ARCHIVE' &&
    candidate.operation !== 'RESTORE' &&
    candidate.operation !== 'ARCHIVE_ALL_READ' &&
    candidate.operation !== 'DELETE' &&
    candidate.operation !== 'DELETE_READ' &&
    candidate.operation !== 'DELTA'
  ) {
    return null;
  }
  if (
    typeof candidate.unreadCount !== 'number' ||
    !Number.isFinite(candidate.unreadCount)
  ) {
    return null;
  }

  const notificationIds = Array.isArray(candidate.notificationIds)
    ? candidate.notificationIds
        .filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 80)
        .slice(0, 100)
    : undefined;

  return {
    channel: NOTIFICATION_BROADCAST_CHANNEL_NAME,
    tabId: candidate.tabId.slice(0, 64),
    operation: candidate.operation,
    ...(notificationIds ? { notificationIds } : {}),
    unreadCount: Math.max(0, Math.floor(candidate.unreadCount)),
    sentAt: typeof candidate.sentAt === 'number' ? candidate.sentAt : Date.now(),
  };
}
