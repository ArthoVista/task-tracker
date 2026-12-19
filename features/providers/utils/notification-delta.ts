import { applyDeltaToNotificationList } from '@/features/notifications/utils';
import type {
  NotificationBroadcastMessage,
  NotificationDeltaSyncResult,
  NotificationRecordDTO,
} from '@/features/notifications/types';
import type { NotificationItem } from '@/types';

/**
 * Realtime notification sync should stay active whenever the user session is
 * authenticated, even if `skipAutoFetch` skipped the initial workspace RPC
 * (e.g. SSR-hydrated /dashboard and /hr routes).
 */
export function shouldEnableNotificationRealtimeSync(
  isAuthenticated: boolean
): boolean {
  return isAuthenticated;
}

export function applyNotificationDeltaToState(params: {
  prev: NotificationItem[];
  delta: NotificationDeltaSyncResult;
  activeWorkspaceId: string;
  currentUserId: string;
}): NotificationItem[] {
  const { prev, delta, activeWorkspaceId, currentUserId } = params;
  if (delta.newItems.length === 0) {
    if (delta.stateUpdates.length === 0) {
      return prev;
    }
    const stateMap = new Map(delta.stateUpdates.map((s) => [s.id, s]));
    let anyStateChanged = false;
    for (const existing of prev) {
      const s = stateMap.get(existing.id);
      if (!s) continue;
      if (
        s.read !== existing.read ||
        (s.readAt ?? null) !== (existing.readAt ?? null) ||
        (s.archivedAt ?? null) !== (existing.archivedAt ?? null) ||
        s.archivedAt !== null
      ) {
        anyStateChanged = true;
        break;
      }
    }
    if (!anyStateChanged) {
      return prev;
    }
  }

  const asDtos: NotificationRecordDTO[] = prev.map((n) => ({
    id: n.id,
    workspaceId: n.workspaceId ?? activeWorkspaceId,
    userId: currentUserId,
    actorId: n.actorId ?? null,
    category: n.category ?? 'GENERAL',
    eventType: n.eventType ?? 'GENERAL',
    severity: n.severity ?? 'INFO',
    title: n.title,
    message: n.message,
    timestamp: n.timestamp,
    read: n.read,
    readAt: n.readAt ?? null,
    archivedAt: n.archivedAt ?? null,
    link: n.link,
    targetId: n.targetId ?? null,
    targetType: n.targetType ?? null,
    metadataJson: '{}',
    createdAt: n.timestamp,
  }));

  const merged = applyDeltaToNotificationList({
    currentItems: asDtos,
    newItems: delta.newItems,
    stateUpdates: delta.stateUpdates,
    filters: { status: 'ALL', sort: 'newest' },
    prependNewItems: true,
    maxItems: 40,
  });

  if (!merged.changed) {
    return prev;
  }

  return merged.items.map((n) => ({
    id: n.id,
    userId: n.userId,
    workspaceId: n.workspaceId,
    actorId: n.actorId ?? undefined,
    category: n.category,
    eventType: n.eventType,
    severity: n.severity,
    title: n.title,
    message: n.message,
    timestamp: n.timestamp,
    read: n.read,
    readAt: n.readAt ?? undefined,
    archivedAt: n.archivedAt ?? undefined,
    link: n.link,
    targetId: n.targetId ?? undefined,
    targetType: n.targetType ?? undefined,
  }));
}

export function applyNotificationBroadcastToState(
  prev: NotificationItem[],
  broadcast: NotificationBroadcastMessage
): NotificationItem[] {
  const op = broadcast.operation;
  if (
    op !== 'MARK_ALL_READ' &&
    op !== 'MARK_READ' &&
    op !== 'MARK_UNREAD' &&
    op !== 'ARCHIVE' &&
    op !== 'ARCHIVE_ALL_READ' &&
    op !== 'DELETE' &&
    op !== 'DELETE_READ'
  ) {
    return prev;
  }

  const idSet = new Set(broadcast.notificationIds ?? []);
  let changed = false;
  const next: NotificationItem[] = [];

  for (const n of prev) {
    if ((op === 'ARCHIVE' || op === 'DELETE') && idSet.has(n.id)) {
      changed = true;
      continue;
    }
    if ((op === 'ARCHIVE_ALL_READ' || op === 'DELETE_READ') && n.read) {
      changed = true;
      continue;
    }
    if (op === 'MARK_ALL_READ' && !n.read) {
      changed = true;
      next.push({ ...n, read: true });
      continue;
    }
    if (op === 'MARK_READ' && idSet.has(n.id) && !n.read) {
      changed = true;
      next.push({ ...n, read: true });
      continue;
    }
    if (
      op === 'MARK_UNREAD' &&
      idSet.has(n.id) &&
      (n.read || n.readAt !== null)
    ) {
      changed = true;
      next.push({ ...n, read: false, readAt: null });
      continue;
    }
    next.push(n);
  }

  return changed ? next : prev;
}
