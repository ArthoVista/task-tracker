'use client';

import { useCallback, useMemo, useState } from 'react';
import {
  archiveAllReadNotificationsAction,
  archiveNotificationAction,
  deleteNotificationAction,
  deleteReadNotificationsAction,
  markNotificationUnreadAction,
  restoreNotificationAction,
} from '@/features/notifications/actions';
import { useNotificationRealtimeSync } from '@/features/notifications/hooks/useNotificationRealtimeSync';
import {
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from '@/features/providers/actions/workspace.actions';
import type { NotificationItem, WorkspaceBundle } from '@/types';
import type {
  ToastMessage,
  WorkspaceNotificationsSlice,
} from '../types/workspace-context.types';
import {
  applyNotificationBroadcastToState,
  applyNotificationDeltaToState,
  shouldEnableNotificationRealtimeSync,
} from '../utils/notification-delta';
import { useSyncedRef } from './useSyncedRef';

export function useWorkspaceNotifications(params: {
  initialBundle: WorkspaceBundle | null;
  isAuthenticated: boolean;
  activeWorkspaceId: string;
  currentUserId: string;
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
}): WorkspaceNotificationsSlice & {
  setNotifications: React.Dispatch<React.SetStateAction<NotificationItem[]>>;
  setUnreadNotificationCount: React.Dispatch<React.SetStateAction<number>>;
} {
  const {
    initialBundle,
    isAuthenticated,
    activeWorkspaceId,
    currentUserId,
    pushToast,
  } = params;

  const [notifications, setNotifications] = useState<NotificationItem[]>(
    () => initialBundle?.notifications ?? []
  );
  const [unreadNotificationCount, setUnreadNotificationCount] = useState<number>(
    () =>
      initialBundle?.notificationUnreadCount ??
      (initialBundle?.notifications ?? []).filter((n) => !n.read).length
  );

  const notificationsRef = useSyncedRef(notifications);
  const unreadCountRef = useSyncedRef(unreadNotificationCount);
  const currentUserIdRef = useSyncedRef(currentUserId);
  const activeWorkspaceIdRef = useSyncedRef(activeWorkspaceId);

  const trackedNotificationIds = useMemo(
    () => notifications.map((n) => n.id),
    [notifications]
  );

  const { notifyLocalMutation } = useNotificationRealtimeSync({
    initialUnreadCount: initialBundle?.notificationUnreadCount,
    trackedIds: trackedNotificationIds,
    enabled: shouldEnableNotificationRealtimeSync(isAuthenticated),
    trackSnapshot: false,
    onDelta: (delta) => {
      setNotifications((prev) =>
        applyNotificationDeltaToState({
          prev,
          delta,
          activeWorkspaceId: activeWorkspaceIdRef.current,
          currentUserId: currentUserIdRef.current,
        })
      );
      setUnreadNotificationCount((prevCount) =>
        prevCount === delta.unreadCount ? prevCount : delta.unreadCount
      );
    },
    onBroadcast: (broadcast) => {
      setUnreadNotificationCount((prevCount) =>
        prevCount === broadcast.unreadCount ? prevCount : broadcast.unreadCount
      );
      setNotifications((prev) =>
        applyNotificationBroadcastToState(prev, broadcast)
      );
    },
  });

  const syncNotificationUnreadCount = useCallback((count: number) => {
    setUnreadNotificationCount(Math.max(0, count));
  }, []);

  const markNotificationRead = useCallback(
    async (id: string): Promise<boolean> => {
      const prevList = notificationsRef.current;
      const prevUnread = unreadCountRef.current;
      const target = prevList.find((n) => n.id === id);

      if (target && !target.read) {
        setNotifications((prev) =>
          prev.map((n) => (n.id === id ? { ...n, read: true } : n))
        );
        setUnreadNotificationCount((c) => Math.max(0, c - 1));
      }

      const res = await markNotificationReadAction(id);
      if (!res.ok) {
        setNotifications(prevList);
        setUnreadNotificationCount(prevUnread);
        pushToast({
          title: 'Failed to update notification',
          description: res.error,
          variant: 'danger',
        });
        return false;
      }

      const nextUnread =
        typeof res.data?.unreadCount === 'number'
          ? res.data.unreadCount
          : Math.max(0, prevUnread - (target && !target.read ? 1 : 0));
      setUnreadNotificationCount(nextUnread);
      notifyLocalMutation({
        operation: 'MARK_READ',
        notificationIds: [id],
        unreadCount: nextUnread,
      });
      return true;
    },
    [notificationsRef, unreadCountRef, pushToast, notifyLocalMutation]
  );

  const markNotificationUnread = useCallback(
    async (id: string): Promise<boolean> => {
      const prevList = notificationsRef.current;
      const prevUnread = unreadCountRef.current;
      const target = prevList.find((n) => n.id === id);

      if (target && target.read) {
        setNotifications((prev) =>
          prev.map((n) =>
            n.id === id ? { ...n, read: false, readAt: null } : n
          )
        );
        setUnreadNotificationCount((c) => c + 1);
      }

      const res = await markNotificationUnreadAction(id);
      if (!res.ok) {
        setNotifications(prevList);
        setUnreadNotificationCount(prevUnread);
        pushToast({
          title: 'Failed to mark notification unread',
          description: res.error,
          variant: 'danger',
        });
        return false;
      }

      setUnreadNotificationCount(res.data.unreadCount);
      notifyLocalMutation({
        operation: 'MARK_UNREAD',
        notificationIds: [id],
        unreadCount: res.data.unreadCount,
      });
      return true;
    },
    [notificationsRef, unreadCountRef, pushToast, notifyLocalMutation]
  );

  const markAllNotificationsRead = useCallback(async (): Promise<boolean> => {
    const prevList = notificationsRef.current;
    const prevUnread = unreadCountRef.current;
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setUnreadNotificationCount(0);

    const res = await markAllNotificationsReadAction();
    if (!res.ok) {
      setNotifications(prevList);
      setUnreadNotificationCount(prevUnread);
      pushToast({
        title: 'Failed to mark notifications read',
        description: res.error,
        variant: 'danger',
      });
      return false;
    }

    const nextUnread =
      typeof res.data?.unreadCount === 'number' ? res.data.unreadCount : 0;
    setUnreadNotificationCount(nextUnread);
    notifyLocalMutation({ operation: 'MARK_ALL_READ', unreadCount: nextUnread });
    pushToast({ title: 'All notifications marked as read', variant: 'default' });
    return true;
  }, [notificationsRef, unreadCountRef, pushToast, notifyLocalMutation]);

  const archiveNotification = useCallback(
    async (id: string): Promise<boolean> => {
      const prevList = notificationsRef.current;
      const prevUnread = unreadCountRef.current;
      const target = prevList.find((n) => n.id === id);

      setNotifications((prev) => prev.filter((n) => n.id !== id));
      if (target && !target.read) {
        setUnreadNotificationCount((c) => Math.max(0, c - 1));
      }

      const res = await archiveNotificationAction(id);
      if (!res.ok) {
        setNotifications(prevList);
        setUnreadNotificationCount(prevUnread);
        pushToast({
          title: 'Failed to archive notification',
          description: res.error,
          variant: 'danger',
        });
        return false;
      }

      setUnreadNotificationCount(res.data.unreadCount);
      notifyLocalMutation({
        operation: 'ARCHIVE',
        notificationIds: [id],
        unreadCount: res.data.unreadCount,
      });
      return true;
    },
    [notificationsRef, unreadCountRef, pushToast, notifyLocalMutation]
  );

  const restoreNotification = useCallback(
    async (id: string): Promise<boolean> => {
      const res = await restoreNotificationAction(id);
      if (!res.ok) {
        pushToast({
          title: 'Failed to restore notification',
          description: res.error,
          variant: 'danger',
        });
        return false;
      }
      setUnreadNotificationCount(res.data.unreadCount);
      notifyLocalMutation({
        operation: 'RESTORE',
        notificationIds: [id],
        unreadCount: res.data.unreadCount,
      });
      return true;
    },
    [pushToast, notifyLocalMutation]
  );

  const archiveAllReadNotifications = useCallback(async (): Promise<boolean> => {
    const prevList = notificationsRef.current;
    setNotifications((prev) => prev.filter((n) => !n.read));

    const res = await archiveAllReadNotificationsAction();
    if (!res.ok) {
      setNotifications(prevList);
      pushToast({
        title: 'Failed to archive read notifications',
        description: res.error,
        variant: 'danger',
      });
      return false;
    }

    setUnreadNotificationCount(res.data.unreadCount);
    notifyLocalMutation({
      operation: 'ARCHIVE_ALL_READ',
      unreadCount: res.data.unreadCount,
    });
    pushToast({ title: 'Read notifications archived', variant: 'default' });
    return true;
  }, [notificationsRef, pushToast, notifyLocalMutation]);

  const deleteNotification = useCallback(
    async (id: string): Promise<boolean> => {
      const prevList = notificationsRef.current;
      const prevUnread = unreadCountRef.current;
      const target = prevList.find((n) => n.id === id);

      setNotifications((prev) => prev.filter((n) => n.id !== id));
      if (target && !target.read) {
        setUnreadNotificationCount((c) => Math.max(0, c - 1));
      }

      const res = await deleteNotificationAction(id);
      if (!res.ok) {
        setNotifications(prevList);
        setUnreadNotificationCount(prevUnread);
        pushToast({
          title: 'Failed to delete notification',
          description: res.error,
          variant: 'danger',
        });
        return false;
      }

      setUnreadNotificationCount(res.data.unreadCount);
      notifyLocalMutation({
        operation: 'DELETE',
        notificationIds: [id],
        unreadCount: res.data.unreadCount,
      });
      return true;
    },
    [notificationsRef, unreadCountRef, pushToast, notifyLocalMutation]
  );

  const deleteReadNotifications = useCallback(async (): Promise<boolean> => {
    const prevList = notificationsRef.current;
    setNotifications((prev) => prev.filter((n) => !n.read));

    const res = await deleteReadNotificationsAction();
    if (!res.ok) {
      setNotifications(prevList);
      pushToast({
        title: 'Failed to delete read notifications',
        description: res.error,
        variant: 'danger',
      });
      return false;
    }

    setUnreadNotificationCount(res.data.unreadCount);
    notifyLocalMutation({
      operation: 'DELETE_READ',
      unreadCount: res.data.unreadCount,
    });
    pushToast({ title: 'Read notifications deleted', variant: 'default' });
    return true;
  }, [notificationsRef, pushToast, notifyLocalMutation]);

  return {
    notifications,
    setNotifications,
    unreadNotificationCount,
    setUnreadNotificationCount,
    markNotificationRead,
    markNotificationUnread,
    markAllNotificationsRead,
    archiveNotification,
    restoreNotification,
    archiveAllReadNotifications,
    deleteNotification,
    deleteReadNotifications,
    syncNotificationUnreadCount,
  };
}
