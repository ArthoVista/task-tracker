'use client';

import React, { useCallback, useState } from 'react';
import {
  deleteNotificationAction,
  getNotificationFeedAction,
  markAllNotificationsReadAction,
  markNotificationReadAction,
  markNotificationUnreadAction,
} from '../actions';
import { useNotificationRealtimeSync } from '../hooks/useNotificationRealtimeSync';
import { NotificationBellDropdown } from './NotificationBellDropdown';

/**
 * Standalone notification bell for portals (Finance, Business Analytics, Drive)
 * that do not wrap in WorkspaceProvider. Shares the singleton visibility-aware
 * delta polling & BroadcastChannel synchronization engine across renders.
 */
export function PortalNotificationBell({
  buttonClassName,
}: {
  buttonClassName?: string;
}) {
  const [manualItems, setManualItems] = useState<typeof snapshot.items>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasLoadedFeed, setHasLoadedFeed] = useState(false);

  const { snapshot, refreshNow, notifyLocalMutation } =
    useNotificationRealtimeSync({
      enabled: true,
      onDelta: (delta) => {
        if (delta.newItems.length > 0) {
          setHasLoadedFeed(true);
        }
      },
    });

  const resolvedHasLoaded = hasLoadedFeed || snapshot.items.length > 0;
  const displayItems = snapshot.items.length > 0 ? snapshot.items : manualItems;

  const loadRecent = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [delta, feedRes] = await Promise.all([
      refreshNow(true),
      snapshot.items.length === 0
        ? getNotificationFeedAction({ limit: 12, status: 'ALL', sort: 'newest' })
        : Promise.resolve(null),
    ]);
    setLoading(false);

    if (feedRes) {
      if (!feedRes.ok) {
        setError(feedRes.error);
        return;
      }
      setManualItems(feedRes.data.items);
      notifyLocalMutation({
        operation: 'DELTA',
        unreadCount: feedRes.data.unreadCount,
      });
      setHasLoadedFeed(true);
      return;
    }

    if (!delta && snapshot.lastError) {
      setError(snapshot.lastError);
    } else {
      setHasLoadedFeed(true);
    }
  }, [refreshNow, snapshot.items.length, snapshot.lastError, notifyLocalMutation]);

  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (open && !resolvedHasLoaded && !loading) {
        void loadRecent();
      }
    },
    [resolvedHasLoaded, loading, loadRecent]
  );

  const handleMarkRead = useCallback(
    async (id: string) => {
      const prevItems = displayItems;
      const target = displayItems.find((item) => item.id === id);
      const nextUnread =
        target && !target.read
          ? Math.max(0, snapshot.unreadCount - 1)
          : snapshot.unreadCount;

      if (target && !target.read) {
        setManualItems((cur) =>
          cur.map((item) => (item.id === id ? { ...item, read: true } : item))
        );
      }

      const res = await markNotificationReadAction(id);
      if (!res.ok) {
        setManualItems(prevItems);
        setError(res.error);
        return;
      }

      notifyLocalMutation({
        operation: 'MARK_READ',
        notificationIds: [id],
        unreadCount: res.data.unreadCount ?? nextUnread,
      });
    },
    [displayItems, snapshot.unreadCount, notifyLocalMutation]
  );

  const handleMarkAllRead = useCallback(async () => {
    const prevItems = displayItems;
    setManualItems((cur) => cur.map((item) => ({ ...item, read: true })));

    const res = await markAllNotificationsReadAction();
    if (!res.ok) {
      setManualItems(prevItems);
      setError(res.error);
      return;
    }

    notifyLocalMutation({
      operation: 'MARK_ALL_READ',
      unreadCount: res.data.unreadCount,
    });
  }, [displayItems, notifyLocalMutation]);

  const handleMarkUnread = useCallback(
    async (id: string) => {
      const prevItems = displayItems;
      const target = displayItems.find((item) => item.id === id);
      const nextUnread =
        target && target.read
          ? snapshot.unreadCount + 1
          : snapshot.unreadCount;

      if (target && target.read) {
        setManualItems((cur) =>
          cur.map((item) =>
            item.id === id ? { ...item, read: false, readAt: null } : item
          )
        );
      }

      const res = await markNotificationUnreadAction(id);
      if (!res.ok) {
        setManualItems(prevItems);
        setError(res.error);
        return;
      }

      notifyLocalMutation({
        operation: 'MARK_UNREAD',
        notificationIds: [id],
        unreadCount: res.data.unreadCount ?? nextUnread,
      });
    },
    [displayItems, snapshot.unreadCount, notifyLocalMutation]
  );

  const handleDelete = useCallback(
    async (id: string) => {
      const prevItems = displayItems;
      const target = displayItems.find((item) => item.id === id);
      const nextUnread =
        target && !target.read
          ? Math.max(0, snapshot.unreadCount - 1)
          : snapshot.unreadCount;

      setManualItems((cur) => cur.filter((item) => item.id !== id));

      const res = await deleteNotificationAction(id);
      if (!res.ok) {
        setManualItems(prevItems);
        setError(res.error);
        return;
      }

      notifyLocalMutation({
        operation: 'DELETE',
        notificationIds: [id],
        unreadCount: res.data.unreadCount ?? nextUnread,
      });
    },
    [displayItems, snapshot.unreadCount, notifyLocalMutation]
  );

  return (
    <NotificationBellDropdown
      notifications={displayItems}
      unreadCount={snapshot.unreadCount}
      loading={loading || snapshot.connectionState === 'syncing'}
      error={error ?? snapshot.lastError}
      connectionState={snapshot.connectionState}
      onMarkRead={handleMarkRead}
      onMarkUnread={handleMarkUnread}
      onMarkAllRead={handleMarkAllRead}
      onDelete={handleDelete}
      onRefresh={loadRecent}
      onOpenChange={handleOpenChange}
      buttonClassName={buttonClassName}
    />
  );
}
