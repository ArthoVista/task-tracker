'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell,
  Check,
  CheckCheck,
  Eye,
  Loader2,
  RefreshCw,
  RotateCcw,
  Settings,
  Trash2,
  WifiOff,
} from 'lucide-react';
import type { NotificationCategoryKey, NotificationSeverityKey } from '@/types';
import { cn } from '@/lib/utils';
import {
  formatNotificationExactTime,
  formatNotificationRelativeTime,
  formatNotificationUnreadBadge,
  getSafeNotificationHref,
} from '../constants';
import type { NotificationSyncConnectionState } from '../types';
import {
  getNotificationSeverityBadgeClass,
  NotificationCategoryIcon,
} from './NotificationCategoryVisuals';
import { NotificationDetailModal } from './NotificationDetailModal';

export interface BellNotificationItem {
  id: string;
  title: string;
  message: string;
  timestamp: string;
  createdAt?: string | null;
  read: boolean;
  link: string;
  targetId?: string | null;
  targetType?: string | null;
  category?: NotificationCategoryKey;
  severity?: NotificationSeverityKey;
}

export interface NotificationBellDropdownProps {
  notifications: BellNotificationItem[];
  unreadCount: number;
  loading?: boolean;
  error?: string | null;
  connectionState?: NotificationSyncConnectionState;
  onMarkRead: (id: string) => void | Promise<unknown>;
  onMarkUnread?: (id: string) => void | Promise<unknown>;
  onMarkAllRead: () => void | Promise<unknown>;
  onDelete?: (id: string) => void | Promise<unknown>;
  onRefresh?: () => void | Promise<unknown>;
  onOpenTask?: (taskId: string) => void;
  onOpenChange?: (open: boolean) => void;
  buttonClassName?: string;
}

export function NotificationBellDropdown({
  notifications,
  unreadCount,
  loading = false,
  error = null,
  connectionState = 'idle',
  onMarkRead,
  onMarkUnread,
  onMarkAllRead,
  onDelete,
  onRefresh,
  onOpenTask,
  onOpenChange,
  buttonClassName,
}: NotificationBellDropdownProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [viewingNotification, setViewingNotification] =
    useState<BellNotificationItem | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollListRef = useRef<HTMLDivElement>(null);
  const prevScrollMetaRef = useRef<{ topId: string | null; scrollHeight: number }>({
    topId: null,
    scrollHeight: 0,
  });

  // Preserve dropdown scroll offset if new notifications prepend while user scrolled down
  useLayoutEffect(() => {
    const el = scrollListRef.current;
    const nextTopId = notifications[0]?.id ?? null;
    if (
      open &&
      el &&
      el.scrollTop > 0 &&
      prevScrollMetaRef.current.topId &&
      nextTopId &&
      nextTopId !== prevScrollMetaRef.current.topId
    ) {
      const deltaHeight = el.scrollHeight - prevScrollMetaRef.current.scrollHeight;
      if (deltaHeight > 0) {
        el.scrollTop += deltaHeight;
      }
    }
    prevScrollMetaRef.current = {
      topId: nextTopId,
      scrollHeight: el?.scrollHeight ?? 0,
    };
  }, [notifications, open]);

  const setOpenState = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };

  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const badgeText = formatNotificationUnreadBadge(unreadCount);

  const activeViewingNotification = viewingNotification
    ? (notifications.find((n) => n.id === viewingNotification.id) ??
      viewingNotification)
    : null;

  const handleViewNotification = (n: BellNotificationItem) => {
    if (!n.read) {
      void onMarkRead(n.id);
    }
    setOpen(false);
    setViewingNotification(n);
  };

  const handleDeleteNotification = async (id: string) => {
    if (!onDelete || deletingId === id) return;
    setDeletingId(id);
    try {
      await onDelete(id);
      setViewingNotification((cur) => (cur?.id === id ? null : cur));
    } finally {
      setDeletingId((cur) => (cur === id ? null : cur));
    }
  };

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpenState(!open)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          unreadCount > 0
            ? `Notifications (${badgeText} unread)`
            : 'Notifications'
        }
        className={cn(
          'relative inline-flex h-8 w-8 items-center justify-center rounded-[10px] border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900',
          buttonClassName
        )}
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#635BDB] px-1 text-[10px] font-semibold text-white shadow-xs tabular-nums">
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notification dropdown"
          className="fixed inset-x-3 top-14 z-50 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-1.5 sm:w-[min(92vw,370px)]"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-3.5 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-semibold text-slate-900">
                Notifications
              </span>
              {unreadCount > 0 && (
                <span className="rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#635BDB] tabular-nums">
                  {badgeText} unread
                </span>
              )}
              {(connectionState === 'reconnecting' || connectionState === 'offline') && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                  <WifiOff className="h-2.5 w-2.5" />
                  {connectionState === 'offline' ? 'Offline' : 'Reconnecting'}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {onRefresh && (
                <button
                  type="button"
                  onClick={() => void onRefresh()}
                  aria-label="Refresh notifications"
                  title="Refresh"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-700"
                >
                  <RefreshCw
                    className={cn('h-3.5 w-3.5', loading && 'animate-spin')}
                  />
                </button>
              )}
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void onMarkAllRead()}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-[#635BDB] hover:bg-indigo-50"
                >
                  <CheckCheck className="h-3 w-3" />
                  Mark all read
                </button>
              )}
              <Link
                href="/dashboard/settings/notifications"
                prefetch={false}
                onClick={() => setOpen(false)}
                aria-label="Notification preferences"
                title="Notification preferences"
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-700"
              >
                <Settings className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>

          {error && (
            <div className="flex items-center justify-between gap-2 border-b border-rose-100 bg-rose-50 px-3.5 py-2 text-[11px] text-rose-700">
              <span className="truncate">{error}</span>
              {onRefresh && (
                <button
                  type="button"
                  onClick={() => void onRefresh()}
                  className="inline-flex shrink-0 items-center gap-1 font-medium underline"
                >
                  <RotateCcw className="h-3 w-3" />
                  Retry
                </button>
              )}
            </div>
          )}

          <div ref={scrollListRef} className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
            {loading && notifications.length === 0 ? (
              <div className="flex items-center justify-center gap-2 px-4 py-8 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-[#635BDB]" />
                Loading notifications...
              </div>
            ) : notifications.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <Bell className="mx-auto h-5 w-5 text-slate-300" />
                <p className="mt-2 text-xs font-medium text-slate-700">
                  You&apos;re all caught up
                </p>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  New task, project, HR, Drive, and system updates appear here.
                </p>
              </div>
            ) : (
              notifications.slice(0, 12).map((n) => (
                <div
                  key={n.id}
                  className={cn(
                    'group flex items-start gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-slate-50',
                    !n.read && 'bg-indigo-50/35'
                  )}
                >
                  <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-200/80 bg-white">
                    <NotificationCategoryIcon
                      category={n.category}
                      className="h-3.5 w-3.5"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (!n.read) {
                        void onMarkRead(n.id);
                      }
                      setOpen(false);
                      if (n.targetType === 'task' && n.targetId && onOpenTask) {
                        onOpenTask(n.targetId);
                      } else {
                        const targetHref = getSafeNotificationHref(
                          n.link,
                          '/dashboard/notifications'
                        );
                        if (targetHref === pathname) {
                          setViewingNotification(n);
                        } else {
                          router.push(targetHref);
                        }
                      }
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-slate-900">
                        {n.title}
                      </span>
                      <span
                        title={formatNotificationExactTime(n.timestamp, n.createdAt)}
                        className="shrink-0 text-[10px] text-slate-400 tabular-nums"
                      >
                        {formatNotificationRelativeTime(n.timestamp, n.createdAt)}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-xs text-slate-600">
                      {n.message}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {n.severity && n.severity !== 'INFO' && (
                        <span
                          className={cn(
                            'inline-flex rounded border px-1.5 py-0.2 text-[9px] font-semibold uppercase',
                            getNotificationSeverityBadgeClass(n.severity)
                          )}
                        >
                          {n.severity}
                        </span>
                      )}
                      {formatNotificationExactTime(n.timestamp, n.createdAt) && (
                        <span className="text-[10px] text-slate-400 tabular-nums">
                          {formatNotificationExactTime(n.timestamp, n.createdAt)}
                        </span>
                      )}
                    </div>
                  </button>
                  <div className="mt-1 flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleViewNotification(n);
                      }}
                      title="View notification"
                      aria-label="View notification"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-indigo-50 hover:text-[#635BDB]"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </button>
                    {!n.read && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void onMarkRead(n.id);
                        }}
                        title="Mark as read"
                        aria-label="Mark as read"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-indigo-50 hover:text-[#635BDB]"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {onDelete && (
                      <button
                        type="button"
                        disabled={deletingId === n.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteNotification(n.id);
                        }}
                        title="Delete notification"
                        aria-label="Delete notification"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                      >
                        {deletingId === n.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                    <span
                      className={cn(
                        'ml-0.5 h-2 w-2 rounded-full',
                        n.read ? 'bg-slate-200' : 'bg-[#635BDB]'
                      )}
                    />
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-3.5 py-2">
            <Link
              href="/dashboard/notifications"
              prefetch={false}
              onClick={() => setOpen(false)}
              className="text-xs font-semibold text-[#635BDB] hover:underline"
            >
              View all notifications
            </Link>
            <Link
              href="/dashboard/settings/notifications"
              prefetch={false}
              onClick={() => setOpen(false)}
              className="text-[11px] font-medium text-slate-500 hover:text-slate-800"
            >
              Preferences
            </Link>
          </div>
        </div>
      )}

      <NotificationDetailModal
        notification={activeViewingNotification}
        open={Boolean(activeViewingNotification)}
        onClose={() => setViewingNotification(null)}
        onMarkRead={onMarkRead}
        onMarkUnread={onMarkUnread}
        onDelete={onDelete ? handleDeleteNotification : undefined}
        onOpenTask={onOpenTask}
        busy={
          Boolean(activeViewingNotification) &&
          deletingId === activeViewingNotification?.id
        }
      />
    </div>
  );
}
