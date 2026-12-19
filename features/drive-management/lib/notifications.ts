import { NotificationDispatcherService } from '@/features/notifications/services';
import type { NotificationSeverity } from '@/features/notifications/types';

function formatNotificationTimestamp(now = new Date()): string {
  return now.toISOString();
}

function assertNotificationWorkspaceId(workspaceId?: string): string {
  const normalized = workspaceId?.trim();
  if (!normalized) {
    throw new Error('Drive notification requires an explicit workspaceId.');
  }
  return normalized;
}

/**
 * Sends a notification through the centralized NotificationDispatcherService
 * while preventing duplicate unread notifications for the same event/target.
 */
export async function sendDeduplicatedDriveNotifications(input: {
  workspaceId?: string;
  actorId?: string | null;
  userIds: string[];
  title: string;
  message: string;
  link: string;
  targetId: string;
  targetType?: string;
  eventType?: string;
  severity?: NotificationSeverity;
}): Promise<number> {
  const uniqueUserIds = Array.from(new Set(input.userIds.filter(Boolean)));
  if (uniqueUserIds.length === 0) return 0;

  const result = await NotificationDispatcherService.dispatch({
    workspaceId: assertNotificationWorkspaceId(input.workspaceId),
    recipientIds: uniqueUserIds,
    actorId: input.actorId ?? null,
    category: 'DRIVE',
    eventType: input.eventType ?? 'DRIVE_ACCESS_REQUEST_DECISION',
    severity: input.severity ?? 'INFO',
    title: input.title,
    message: input.message,
    timestamp: formatNotificationTimestamp(),
    link: input.link,
    targetId: input.targetId,
    targetType: input.targetType ?? 'drive_access_request',
    deduplicate: 'UNREAD',
    excludeActor: false,
  });

  return result.createdCount;
}

export async function notifyWorkspaceAdminsOfAccessRequest(input: {
  workspaceId?: string;
  actorId?: string | null;
  requestId: string;
  requesterName: string;
  clientName: string;
  folderPath: string;
}): Promise<number> {
  const result = await NotificationDispatcherService.dispatchToWorkspaceAdmins({
    workspaceId: assertNotificationWorkspaceId(input.workspaceId),
    actorId: input.actorId ?? null,
    category: 'DRIVE',
    eventType: 'DRIVE_ACCESS_REQUEST_SUBMITTED',
    severity: 'INFO',
    title: 'New Drive Access Request',
    message: `${input.requesterName} requested access to ${input.clientName} (${input.folderPath}).`,
    timestamp: formatNotificationTimestamp(),
    link: '/admin/drive-management/requests',
    targetId: input.requestId,
    targetType: 'drive_access_request',
    deduplicate: 'UNREAD',
    excludeActor: false,
  });

  return result.createdCount;
}

export async function notifyEmployeeOfRequestDecision(input: {
  workspaceId?: string;
  actorId?: string | null;
  requesterId: string;
  requestId: string;
  decision: 'APPROVED' | 'REJECTED' | 'CANCELLED';
  folderPath: string;
  internalNote?: string;
}): Promise<number> {
  const titleMap = {
    APPROVED: 'Drive Access Request Approved',
    REJECTED: 'Drive Access Request Declined',
    CANCELLED: 'Drive Access Request Cancelled',
  } as const;

  const severityMap = {
    APPROVED: 'SUCCESS',
    REJECTED: 'WARNING',
    CANCELLED: 'INFO',
  } as const;

  const baseMessage =
    input.decision === 'APPROVED'
      ? `Your request for ${input.folderPath} has been approved.`
      : input.decision === 'REJECTED'
        ? `Your request for ${input.folderPath} was declined.`
        : `Your pending access request for ${input.folderPath} was cancelled.`;

  const message = input.internalNote?.trim()
    ? `${baseMessage} Note: ${input.internalNote.trim()}`
    : baseMessage;

  return sendDeduplicatedDriveNotifications({
    workspaceId: assertNotificationWorkspaceId(input.workspaceId),
    actorId: input.actorId ?? null,
    userIds: [input.requesterId],
    title: titleMap[input.decision],
    message,
    link: '/dashboard/my-drive/requests',
    targetId: input.requestId,
    targetType: 'drive_access_request',
    eventType: 'DRIVE_ACCESS_REQUEST_DECISION',
    severity: severityMap[input.decision],
  });
}
