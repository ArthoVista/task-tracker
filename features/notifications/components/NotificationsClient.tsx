'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Archive,
  ArchiveRestore,
  Bell,
  CheckCheck,
  ExternalLink,
  Eye,
  Loader2,
  Mail,
  MailOpen,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { useWorkspace } from '@/features/providers';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/common/EmptyState';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { cn } from '@/lib/utils';
import { getNotificationFeedAction } from '../actions';
import {
  formatNotificationExactTime,
  formatNotificationRelativeTime,
} from '../constants';
import { useNotificationRealtimeSync } from '../hooks/useNotificationRealtimeSync';
import {
  applyDeltaToNotificationList,
  compareNotificationsOrder,
  matchesNotificationFeedFilter,
} from '../utils';
import type {
  NotificationCategory,
  NotificationFeedStatusFilter,
  NotificationRecordDTO,
  NotificationSeverity,
  NotificationSortOrder,
} from '../types';
import {
  getNotificationSeverityBadgeClass,
  NotificationCategoryIcon,
} from './NotificationCategoryVisuals';
import { NotificationDetailModal } from './NotificationDetailModal';

const PAGE_LIMIT = 20;

const STATUS_TABS: Array<{ key: NotificationFeedStatusFilter; label: string }> = [
  { key: 'ALL', label: 'All' },
  { key: 'UNREAD', label: 'Unread' },
  { key: 'READ', label: 'Read' },
  { key: 'ARCHIVED', label: 'Archived' },
];

const CATEGORY_OPTIONS: Array<{ value: '' | NotificationCategory; label: string }> = [
  { value: '', label: 'All modules' },
  { value: 'TASKS', label: 'Tasks' },
  { value: 'PROJECTS', label: 'Projects' },
  { value: 'HR', label: 'HR' },
  { value: 'DRIVE', label: 'Drive' },
  { value: 'ANALYTICS', label: 'Analytics' },
  { value: 'FINANCE', label: 'Finance' },
  { value: 'SECURITY', label: 'Security' },
  { value: 'SYSTEM', label: 'System' },
  { value: 'GENERAL', label: 'General' },
];

const SEVERITY_OPTIONS: Array<{ value: '' | NotificationSeverity; label: string }> = [
  { value: '', label: 'All severities' },
  { value: 'INFO', label: 'Info' },
  { value: 'SUCCESS', label: 'Success' },
  { value: 'WARNING', label: 'Warning' },
  { value: 'URGENT', label: 'Urgent' },
];

function getSafeNotificationHref(rawLink: string): string {
  const trimmed = rawLink.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    /[\r\n]/.test(trimmed)
  ) {
    return '/dashboard';
  }
  return trimmed;
}

export function NotificationsClient() {
  const router = useRouter();
  const {
    notifications: initialWorkspaceNotifications,
    unreadNotificationCount,
    markNotificationRead,
    markNotificationUnread,
    markAllNotificationsRead,
    archiveNotification,
    restoreNotification,
    archiveAllReadNotifications,
    deleteNotification,
    deleteReadNotifications,
    syncNotificationUnreadCount,
    openTaskDrawer,
  } = useWorkspace();

  const [status, setStatus] = useState<NotificationFeedStatusFilter>('ALL');
  const [category, setCategory] = useState<'' | NotificationCategory>('');
  const [severity, setSeverity] = useState<'' | NotificationSeverity>('');
  const [sort, setSort] = useState<NotificationSortOrder>('newest');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [items, setItems] = useState<NotificationRecordDTO[]>(() =>
    initialWorkspaceNotifications.map((n) => ({
      id: n.id,
      workspaceId: n.workspaceId ?? 'default',
      userId: '',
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
      createdAt: '',
    }))
  );
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [totalCount, setTotalCount] = useState<number>(
    initialWorkspaceNotifications.length
  );
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [archiveReadConfirmOpen, setArchiveReadConfirmOpen] = useState(false);
  const [deleteReadConfirmOpen, setDeleteReadConfirmOpen] = useState(false);
  const [viewingNotification, setViewingNotification] =
    useState<NotificationRecordDTO | null>(null);
  const [loadedPageCount, setLoadedPageCount] = useState(1);
  const [pendingNewItems, setPendingNewItems] = useState<NotificationRecordDTO[]>([]);

  const requestSeqRef = useRef(0);
  const filtersRef = useRef({
    status,
    category,
    severity,
    search: debouncedSearch,
    sort,
    loading,
    loadedPageCount,
  });
  useEffect(() => {
    filtersRef.current = {
      status,
      category,
      severity,
      search: debouncedSearch,
      sort,
      loading,
      loadedPageCount,
    };
  }, [status, category, severity, debouncedSearch, sort, loading, loadedPageCount]);

  const trackedIds = useMemo(
    () => [
      ...items.map((item) => item.id),
      ...pendingNewItems.map((item) => item.id),
    ],
    [items, pendingNewItems]
  );

  const { snapshot: realtimeSnapshot } = useNotificationRealtimeSync({
    trackedIds,
    enabled: true,
    onDelta: (delta) => {
      const f = filtersRef.current;
      if (f.loading) return;

      const scrolledDown =
        typeof window !== 'undefined' && window.scrollY > 120;
      const shouldBufferNew =
        f.loadedPageCount > 1 || f.sort === 'oldest' || scrolledDown;

      setItems((prev) => {
        const merged = applyDeltaToNotificationList({
          currentItems: prev,
          newItems: delta.newItems,
          stateUpdates: delta.stateUpdates,
          filters: {
            status: f.status,
            category: f.category,
            severity: f.severity,
            search: f.search,
            sort: f.sort,
          },
          prependNewItems: !shouldBufferNew,
        });

        if (shouldBufferNew && merged.deferredNewItems.length > 0) {
          const currentIdSet = new Set(merged.items.map((item) => item.id));
          setPendingNewItems((existingPending) => {
            const seen = new Set(existingPending.map((item) => item.id));
            const additions = merged.deferredNewItems.filter(
              (item) => !seen.has(item.id) && !currentIdSet.has(item.id)
            );
            if (additions.length === 0) return existingPending;
            return [...additions, ...existingPending].sort((a, b) =>
              compareNotificationsOrder(a, b, 'newest')
            );
          });
        }

        if (!shouldBufferNew) {
          const addedCount = merged.items.filter(
            (item) => !prev.some((old) => old.id === item.id)
          ).length;
          const removedCount = prev.filter(
            (old) => !merged.items.some((cur) => cur.id === old.id)
          ).length;
          if (addedCount > 0 || removedCount > 0) {
            setTotalCount((c) => Math.max(0, c + addedCount - removedCount));
          }
        }

        return merged.items;
      });

      syncNotificationUnreadCount(delta.unreadCount);
    },
    onBroadcast: (broadcast) => {
      const f = filtersRef.current;
      syncNotificationUnreadCount(broadcast.unreadCount);

      const idSet = new Set(broadcast.notificationIds ?? []);
      if (
        broadcast.operation === 'MARK_ALL_READ' ||
        broadcast.operation === 'MARK_READ' ||
        broadcast.operation === 'MARK_UNREAD' ||
        broadcast.operation === 'ARCHIVE' ||
        broadcast.operation === 'ARCHIVE_ALL_READ' ||
        broadcast.operation === 'DELETE' ||
        broadcast.operation === 'DELETE_READ'
      ) {
        setItems((prev) => {
          const next: NotificationRecordDTO[] = [];
          for (const item of prev) {
            if (broadcast.operation === 'DELETE' && idSet.has(item.id)) {
              continue;
            }
            if (broadcast.operation === 'DELETE_READ' && item.read) {
              continue;
            }
            let updated = item;
            if (broadcast.operation === 'MARK_ALL_READ') {
              updated = {
                ...item,
                read: true,
                readAt: item.readAt ?? new Date().toISOString(),
              };
            } else if (broadcast.operation === 'MARK_READ' && idSet.has(item.id)) {
              updated = {
                ...item,
                read: true,
                readAt: item.readAt ?? new Date().toISOString(),
              };
            } else if (broadcast.operation === 'MARK_UNREAD' && idSet.has(item.id)) {
              updated = { ...item, read: false, readAt: null };
            } else if (broadcast.operation === 'ARCHIVE' && idSet.has(item.id)) {
              updated = { ...item, archivedAt: new Date().toISOString() };
            } else if (broadcast.operation === 'ARCHIVE_ALL_READ' && item.read) {
              updated = { ...item, archivedAt: new Date().toISOString() };
            }
            if (
              matchesNotificationFeedFilter(updated, {
                status: f.status,
                category: f.category,
                severity: f.severity,
                search: f.search,
              })
            ) {
              next.push(updated);
            }
          }
          return next;
        });
      }
    },
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = searchInput.trim();
      setDebouncedSearch((prev) => {
        if (prev !== next) {
          setLoading(true);
        }
        return next;
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    const seq = ++requestSeqRef.current;

    void getNotificationFeedAction({
      limit: PAGE_LIMIT,
      status,
      category: category || undefined,
      severity: severity || undefined,
      search: debouncedSearch || undefined,
      sort,
    }).then((res) => {
      if (!active || seq !== requestSeqRef.current) return;
      if (!res.ok) {
        setError(res.error);
        setLoading(false);
        return;
      }
      setError(null);
      setLoadedPageCount(1);
      setPendingNewItems([]);
      setItems(res.data.items);
      setNextCursor(res.data.nextCursor);
      setHasMore(res.data.hasMore);
      setTotalCount(res.data.totalCount);
      syncNotificationUnreadCount(res.data.unreadCount);
      setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [status, category, severity, debouncedSearch, sort, syncNotificationUnreadCount]);





  const loadFeed = useCallback(
    async (opts: { cursor?: string; append?: boolean } = {}) => {
      const seq = ++requestSeqRef.current;
      const res = await getNotificationFeedAction({
        cursor: opts.cursor,
        limit: PAGE_LIMIT,
        status,
        category: category || undefined,
        severity: severity || undefined,
        search: debouncedSearch || undefined,
        sort,
      });

      if (seq !== requestSeqRef.current) return;

      if (!res.ok) {
        setError(res.error);
        setLoading(false);
        setLoadingMore(false);
        return;
      }

      setError(null);
      setItems((prev) => {
        if (!opts.append) return res.data.items;
        const existingIds = new Set(prev.map((item) => item.id));
        const dedupedNew = res.data.items.filter(
          (item) => !existingIds.has(item.id)
        );
        return [...prev, ...dedupedNew];
      });
      if (opts.append) {
        setLoadedPageCount((p) => p + 1);
      } else {
        setLoadedPageCount(1);
        setPendingNewItems([]);
      }
      setNextCursor(res.data.nextCursor);
      setHasMore(res.data.hasMore);
      setTotalCount(res.data.totalCount);
      syncNotificationUnreadCount(res.data.unreadCount);
      setLoading(false);
      setLoadingMore(false);
    },
    [status, category, severity, debouncedSearch, sort, syncNotificationUnreadCount]
  );

  const handleMarkRead = async (n: NotificationRecordDTO) => {
    setBusyId(n.id);
    const ok = await markNotificationRead(n.id);
    if (ok) {
      setItems((prev) => {
        if (status === 'UNREAD') {
          return prev.filter((item) => item.id !== n.id);
        }
        return prev.map((item) =>
          item.id === n.id
            ? { ...item, read: true, readAt: new Date().toISOString() }
            : item
        );
      });
    }
    setBusyId(null);
  };

  const handleMarkUnread = async (n: NotificationRecordDTO) => {
    setBusyId(n.id);
    const ok = await markNotificationUnread(n.id);
    if (ok) {
      setItems((prev) => {
        if (status === 'READ') {
          return prev.filter((item) => item.id !== n.id);
        }
        return prev.map((item) =>
          item.id === n.id ? { ...item, read: false, readAt: null } : item
        );
      });
    }
    setBusyId(null);
  };

  const handleArchive = async (n: NotificationRecordDTO) => {
    setBusyId(n.id);
    const ok = await archiveNotification(n.id);
    if (ok) {
      setItems((prev) => prev.filter((item) => item.id !== n.id));
      setTotalCount((c) => Math.max(0, c - 1));
    }
    setBusyId(null);
  };

  const handleRestore = async (n: NotificationRecordDTO) => {
    setBusyId(n.id);
    const ok = await restoreNotification(n.id);
    if (ok) {
      setItems((prev) => prev.filter((item) => item.id !== n.id));
      setTotalCount((c) => Math.max(0, c - 1));
    }
    setBusyId(null);
  };

  const handleMarkAllRead = async () => {
    const ok = await markAllNotificationsRead();
    if (ok) {
      setLoading(true);
      await loadFeed({ append: false });
    }
  };

  const handleArchiveAllRead = async () => {
    setArchiveReadConfirmOpen(false);
    const ok = await archiveAllReadNotifications();
    if (ok) {
      setLoading(true);
      await loadFeed({ append: false });
    }
  };

  const handleDelete = async (n: NotificationRecordDTO) => {
    setBusyId(n.id);
    const ok = await deleteNotification(n.id);
    if (ok) {
      setItems((prev) => prev.filter((item) => item.id !== n.id));
      setTotalCount((c) => Math.max(0, c - 1));
      setViewingNotification((cur) => (cur?.id === n.id ? null : cur));
    }
    setBusyId(null);
  };

  const handleDeleteReadNotifications = async () => {
    setDeleteReadConfirmOpen(false);
    const ok = await deleteReadNotifications();
    if (ok) {
      setLoading(true);
      await loadFeed({ append: false });
    }
  };

  const handleViewNotification = (n: NotificationRecordDTO) => {
    if (!n.read && status !== 'ARCHIVED') {
      void handleMarkRead(n);
    }
    setViewingNotification(n);
  };

  const activeViewingNotification = viewingNotification
    ? (items.find((item) => item.id === viewingNotification.id) ??
      viewingNotification)
    : null;

  return (
    <div className="mx-auto max-w-[960px] space-y-5">
      <PageHeader
        title="Notifications"
        subtitle="Task assignments, project updates, HR milestones, Drive requests, and workspace alerts."
        badge={
          <div className="flex items-center gap-1.5">
            <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-600 tabular-nums">
              {unreadNotificationCount} unread
            </span>
            {(realtimeSnapshot.connectionState === 'reconnecting' ||
              realtimeSnapshot.connectionState === 'offline') && (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                <WifiOff className="h-3 w-3" />
                {realtimeSnapshot.connectionState === 'offline'
                  ? 'Offline'
                  : 'Reconnecting'}
              </span>
            )}
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void loadFeed({ append: false });
              }}
              aria-label="Refresh notifications"
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5 text-slate-500', loading && 'animate-spin')}
              />
              Refresh
            </button>
            {unreadNotificationCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <CheckCheck className="h-3.5 w-3.5 text-[#635BDB]" />
                Mark All Read
              </button>
            )}
            {status !== 'ARCHIVED' && (
              <>
                <button
                  type="button"
                  onClick={() => setArchiveReadConfirmOpen(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Archive className="h-3.5 w-3.5 text-slate-500" />
                  Archive Read
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteReadConfirmOpen(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-rose-200 bg-white px-3.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete Read
                </button>
              </>
            )}
            <Link
              href="/dashboard/settings/notifications"
              prefetch={false}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
              Preferences
            </Link>
          </div>
        }
      />

      {/* Filter & Search Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Notification status filter">
            {STATUS_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={status === tab.key}
                onClick={() => {
                  setLoading(true);
                  setStatus(tab.key);
                }}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                  status === tab.key
                    ? 'bg-[#635BDB] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-slate-400 tabular-nums">
            {totalCount} {totalCount === 1 ? 'notification' : 'notifications'}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search title or message..."
              aria-label="Search notifications"
              className="h-8.5 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#635BDB] focus:outline-none"
            />
          </div>
          <select
            value={category}
            onChange={(e) => {
              setLoading(true);
              setCategory(e.target.value as '' | NotificationCategory);
            }}
            aria-label="Filter by module"
            className="h-8.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-[#635BDB] focus:outline-none"
          >
            {CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value || 'ALL'} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <select
              value={severity}
              onChange={(e) => {
                setLoading(true);
                setSeverity(e.target.value as '' | NotificationSeverity);
              }}
              aria-label="Filter by severity"
              className="h-8.5 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-[#635BDB] focus:outline-none"
            >
              {SEVERITY_OPTIONS.map((opt) => (
                <option key={opt.value || 'ALL'} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <select
              value={sort}
              onChange={(e) => {
                setLoading(true);
                setSort(e.target.value as NotificationSortOrder);
              }}
              aria-label="Sort order"
              className="h-8.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-[#635BDB] focus:outline-none"
            >
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
            </select>
          </div>
        </div>
      </div>

      {pendingNewItems.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/80 px-4 py-2.5 text-xs text-slate-800"
        >
          <span className="inline-flex items-center gap-1.5 font-medium text-[#4F46E5]">
            <Sparkles className="h-3.5 w-3.5" />
            {pendingNewItems.length}{' '}
            {pendingNewItems.length === 1
              ? 'new notification arrived'
              : 'new notifications arrived'}
          </span>
          <button
            type="button"
            onClick={() => {
              const incoming = pendingNewItems;
              setPendingNewItems([]);
              setItems((prev) => {
                const seen = new Set(prev.map((i) => i.id));
                const filteredIncoming = incoming.filter(
                  (i) =>
                    !seen.has(i.id) &&
                    matchesNotificationFeedFilter(i, {
                      status,
                      category,
                      severity,
                      search: debouncedSearch,
                    })
                );
                return [...filteredIncoming, ...prev].sort((a, b) =>
                  compareNotificationsOrder(a, b, sort)
                );
              });
              setTotalCount((c) => c + incoming.length);
              if (typeof window !== 'undefined') {
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
            className="inline-flex h-7 items-center rounded-lg bg-[#635BDB] px-3 text-[11px] font-semibold text-white hover:bg-[#5249c9]"
          >
            Show latest
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadFeed({ append: false });
            }}
            className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100"
          >
            <RotateCcw className="h-3 w-3" />
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
          {[1, 2, 3, 4].map((skeleton) => (
            <div key={skeleton} className="flex items-start gap-3 px-5 py-4 animate-pulse">
              <div className="h-8 w-8 rounded-lg bg-slate-100 shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-1/3 rounded bg-slate-100" />
                <div className="h-3 w-2/3 rounded bg-slate-100" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title={
            status === 'ARCHIVED'
              ? 'No archived notifications'
              : "You're all caught up"
          }
          description={
            status === 'ARCHIVED'
              ? 'Archived notifications will appear here and can be restored anytime.'
              : 'Notifications matching your active filters will appear here.'
          }
          icon={<Bell className="h-5 w-5" />}
        />
      ) : (
        <div className="space-y-3">
          <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {items.map((n) => {
              const safeHref = getSafeNotificationHref(n.link);
              const handleNavigate = () => {
                if (!n.read && status !== 'ARCHIVED') {
                  void handleMarkRead(n);
                }
                if (n.targetType === 'task' && n.targetId) {
                  openTaskDrawer(n.targetId);
                } else {
                  router.push(safeHref);
                }
              };

              return (
                <div
                  key={n.id}
                  className={cn(
                    'flex items-start gap-3 px-5 py-4 transition-colors hover:bg-slate-50',
                    !n.read && status !== 'ARCHIVED' && 'bg-indigo-50/30'
                  )}
                >
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200/80 bg-white">
                    <NotificationCategoryIcon category={n.category} />
                  </div>

                  <button
                    type="button"
                    onClick={handleNavigate}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        {!n.read && status !== 'ARCHIVED' && (
                          <span
                            aria-label="Unread notification"
                            className="h-2 w-2 shrink-0 rounded-full bg-[#635BDB]"
                          />
                        )}
                        <span className="text-xs font-semibold text-slate-900">
                          {n.title}
                        </span>
                        <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                          {n.category}
                        </span>
                        {n.severity !== 'INFO' && (
                          <span
                            className={cn(
                              'rounded border px-1.5 py-0.5 text-[10px] font-medium',
                              getNotificationSeverityBadgeClass(n.severity)
                            )}
                          >
                            {n.severity}
                          </span>
                        )}
                      </div>
                      <span
                        title={formatNotificationExactTime(n.timestamp, n.createdAt)}
                        className="text-[11px] text-slate-400 shrink-0 tabular-nums"
                      >
                        {formatNotificationRelativeTime(n.timestamp, n.createdAt)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">{n.message}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-3">
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#635BDB]">
                        <ExternalLink className="h-3 w-3" />
                        {n.targetType === 'task' && n.targetId
                          ? 'Open task details'
                          : 'Open destination'}
                      </span>
                      {formatNotificationExactTime(n.timestamp, n.createdAt) && (
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          {formatNotificationExactTime(n.timestamp, n.createdAt)}
                        </span>
                      )}
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={busyId === n.id}
                      onClick={() => handleViewNotification(n)}
                      title="View notification"
                      aria-label="View notification"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-indigo-50 hover:text-[#635BDB] disabled:opacity-50"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </button>
                    {status !== 'ARCHIVED' && (
                      <button
                        type="button"
                        disabled={busyId === n.id}
                        onClick={() =>
                          void (n.read ? handleMarkUnread(n) : handleMarkRead(n))
                        }
                        title={n.read ? 'Mark as unread' : 'Mark as read'}
                        aria-label={n.read ? 'Mark as unread' : 'Mark as read'}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
                      >
                        {n.read ? (
                          <Mail className="h-3.5 w-3.5" />
                        ) : (
                          <MailOpen className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === n.id}
                      onClick={() =>
                        void (status === 'ARCHIVED'
                          ? handleRestore(n)
                          : handleArchive(n))
                      }
                      title={status === 'ARCHIVED' ? 'Restore' : 'Archive'}
                      aria-label={status === 'ARCHIVED' ? 'Restore' : 'Archive'}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
                    >
                      {status === 'ARCHIVED' ? (
                        <ArchiveRestore className="h-3.5 w-3.5" />
                      ) : (
                        <Archive className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === n.id}
                      onClick={() => void handleDelete(n)}
                      title="Delete notification"
                      aria-label="Delete notification"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {hasMore && nextCursor && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => {
                  setLoadingMore(true);
                  void loadFeed({ cursor: nextCursor, append: true });
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {loadingMore ? 'Loading more...' : 'Load more notifications'}
              </button>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={archiveReadConfirmOpen}
        onClose={() => setArchiveReadConfirmOpen(false)}
        title="Archive all read notifications?"
        description="Read notifications will move to the Archived tab. Unread notifications will remain active."
        confirmLabel="Archive Read"
        noteLabel=""
        onConfirm={() => void handleArchiveAllRead()}
      />

      <ConfirmDialog
        open={deleteReadConfirmOpen}
        onClose={() => setDeleteReadConfirmOpen(false)}
        title="Delete all read notifications?"
        description="Read notifications in your active feed will be permanently deleted. Unread and archived notifications will remain."
        confirmLabel="Delete Read"
        variant="danger"
        noteLabel=""
        onConfirm={() => void handleDeleteReadNotifications()}
      />

      <NotificationDetailModal
        notification={activeViewingNotification}
        open={Boolean(activeViewingNotification)}
        onClose={() => setViewingNotification(null)}
        onMarkRead={
          status !== 'ARCHIVED'
            ? (id) => {
                const target = items.find((item) => item.id === id);
                if (target) return handleMarkRead(target);
              }
            : undefined
        }
        onMarkUnread={
          status !== 'ARCHIVED'
            ? (id) => {
                const target = items.find((item) => item.id === id);
                if (target) return handleMarkUnread(target);
              }
            : undefined
        }
        onDelete={(id) => {
          const target = items.find((item) => item.id === id) ?? activeViewingNotification;
          if (target) return handleDelete(target);
        }}
        onOpenTask={openTaskDrawer}
        busy={
          Boolean(activeViewingNotification) &&
          busyId === activeViewingNotification?.id
        }
      />
    </div>
  );
}
