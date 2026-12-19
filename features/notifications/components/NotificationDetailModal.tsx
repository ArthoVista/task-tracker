'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ExternalLink,
  Loader2,
  Mail,
  MailOpen,
  Trash2,
} from 'lucide-react';
import { Modal } from '@/components/common/Modal';
import { cn } from '@/lib/utils';
import {
  formatNotificationExactTime,
  formatNotificationRelativeTime,
  getSafeNotificationHref,
} from '../constants';
import type { BellNotificationItem } from './NotificationBellDropdown';
import {
  getNotificationSeverityBadgeClass,
  NotificationCategoryIcon,
} from './NotificationCategoryVisuals';

export interface NotificationDetailModalProps {
  notification: BellNotificationItem | null;
  open: boolean;
  onClose: () => void;
  onMarkRead?: (id: string) => void | Promise<unknown>;
  onMarkUnread?: (id: string) => void | Promise<unknown>;
  onDelete?: (id: string) => void | Promise<unknown>;
  onOpenTask?: (taskId: string) => void;
  busy?: boolean;
}

/**
 * Full-detail viewer modal for a single notification so truncated titles,
 * multi-line messages, timestamps, and delete/navigation actions stay readable.
 */
export function NotificationDetailModal({
  notification,
  open,
  onClose,
  onMarkRead,
  onMarkUnread,
  onDelete,
  onOpenTask,
  busy = false,
}: NotificationDetailModalProps) {
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);

  if (!notification) {
    return null;
  }

  const isBusy = busy || deleting;
  const safeHref = getSafeNotificationHref(
    notification.link,
    '/dashboard/notifications'
  );
  const exactTime = formatNotificationExactTime(
    notification.timestamp,
    notification.createdAt
  );
  const relativeTime = formatNotificationRelativeTime(
    notification.timestamp,
    notification.createdAt
  );

  const handleOpenDestination = () => {
    if (!notification.read && onMarkRead) {
      void onMarkRead(notification.id);
    }
    onClose();
    if (
      notification.targetType === 'task' &&
      notification.targetId &&
      onOpenTask
    ) {
      onOpenTask(notification.targetId);
    } else {
      router.push(safeHref);
    }
  };

  const handleDelete = async () => {
    if (!onDelete || isBusy) return;
    setDeleting(true);
    try {
      await onDelete(notification.id);
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Notification Details"
      subtitle={exactTime || relativeTime}
      maxWidth="540px"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {onDelete && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleDelete()}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-rose-200 bg-rose-50 px-3 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-50"
              >
                {deleting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                Delete
              </button>
            )}
            {notification.read && onMarkUnread && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onMarkUnread(notification.id)}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Mail className="h-3.5 w-3.5 text-slate-500" />
                Mark unread
              </button>
            )}
            {!notification.read && onMarkRead && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onMarkRead(notification.id)}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <MailOpen className="h-3.5 w-3.5 text-[#635BDB]" />
                Mark read
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-[10px] border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleOpenDestination}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#635BDB] px-3.5 text-xs font-medium text-white hover:bg-[#5249C9]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {notification.targetType === 'task' && notification.targetId
                ? 'Open task'
                : 'Open page'}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white">
            <NotificationCategoryIcon
              category={notification.category}
              className="h-4 w-4"
            />
          </div>
          {notification.category && (
            <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
              {notification.category}
            </span>
          )}
          {notification.severity && notification.severity !== 'INFO' && (
            <span
              className={cn(
                'rounded border px-2 py-0.5 text-[10px] font-semibold uppercase',
                getNotificationSeverityBadgeClass(notification.severity)
              )}
            >
              {notification.severity}
            </span>
          )}
          <span
            className={cn(
              'rounded-full px-2 py-0.5 text-[10px] font-semibold',
              notification.read
                ? 'bg-slate-100 text-slate-600'
                : 'bg-indigo-50 text-[#635BDB]'
            )}
          >
            {notification.read ? 'Read' : 'Unread'}
          </span>
          {relativeTime && (
            <span className="ml-auto text-[11px] text-slate-400 tabular-nums">
              {relativeTime}
            </span>
          )}
        </div>

        <div className="space-y-2">
          <h4 className="text-sm font-semibold text-slate-900 break-words">
            {notification.title}
          </h4>
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs sm:text-[13px] leading-relaxed text-slate-700 whitespace-pre-wrap break-words">
            {notification.message}
          </div>
        </div>
      </div>
    </Modal>
  );
}
