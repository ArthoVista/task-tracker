import type { Prisma } from '@prisma/client';
import type { prisma } from '@/lib/prisma';

export type NotificationCategory =
  | 'GENERAL'
  | 'TASKS'
  | 'PROJECTS'
  | 'HR'
  | 'DRIVE'
  | 'ANALYTICS'
  | 'FINANCE'
  | 'SECURITY'
  | 'SYSTEM';

export type NotificationSeverity = 'INFO' | 'SUCCESS' | 'WARNING' | 'URGENT';

export type NotificationChannel = 'IN_APP' | 'EMAIL' | 'WHATSAPP';

export type NotificationPreferenceScope = 'GLOBAL' | 'CATEGORY' | 'EVENT';

export const NOTIFICATION_EVENT_TYPES = [
  'GENERAL',
  'SYSTEM_ANNOUNCEMENT',
  'TASK_ASSIGNED',
  'TASK_REASSIGNED',
  'TASK_STATUS_CHANGED',
  'TASK_COMPLETED',
  'TASK_REOPENED',
  'TASK_PRIORITY_CHANGED',
  'TASK_DEADLINE_CHANGED',
  'TASK_ATTACHMENT_ADDED',
  'TASK_DELETED',
  'TASK_COMMENT_ADDED',
  'TASK_COMMENT_REPLY',
  'TASK_MENTIONED',
  'WORKSPACE_NOTE_MENTION',
  'PROJECT_CREATED',
  'PROJECT_UPDATED',
  'PROJECT_STATUS_CHANGED',
  'PROJECT_COMPLETED',
  'PROJECT_MEMBER_ADDED',
  'PROJECT_MEMBER_REMOVED',
  'PROJECT_OWNER_CHANGED',
  'PROJECT_DELETED',
  'HR_DOCUMENT_UPLOADED',
  'HR_DOCUMENT_VERIFIED',
  'HR_DOCUMENT_ACTION_REQUIRED',
  'HR_DOCUMENT_EXPIRY_REMINDER',
  'HR_ONBOARDING_ASSIGNED',
  'HR_ONBOARDING_MANAGER_ASSIGNED',
  'HR_ONBOARDING_COMPLETED',
  'HR_TRAINING_ASSIGNED',
  'HR_TRAINING_COMPLETED',
  'HR_ONBOARDING_REMINDER',
  'HR_TRAINING_REMINDER',
  'HR_OFFBOARDING_INITIATED',
  'HR_OFFBOARDING_APPROVAL_DECIDED',
  'HR_OFFBOARDING_COMPLETED',
  'HR_ATTENDANCE_EXCEPTION',
  'HR_ATTENDANCE_CORRECTION_SUBMITTED',
  'HR_ATTENDANCE_CORRECTION_DECIDED',
  'HR_LEAVE_APPLIED',
  'HR_LEAVE_DECIDED',
  'HR_LEAVE_CANCELLED',
  'HR_HOLIDAY_CREATED',
  'HR_EVENT_CREATED',
  'HR_ANNOUNCEMENT_PUBLISHED',
  'FINANCE_PAYMENT_SUBMITTED',
  'FINANCE_PAYMENT_VERIFIED',
  'FINANCE_PAYMENT_REJECTED',
  'FINANCE_PAYMENT_CAPTURED',
  'FINANCE_PAYMENT_FAILED',
  'FINANCE_REFUND_REQUESTED',
  'FINANCE_REFUND_APPROVED',
  'FINANCE_REFUND_REJECTED',
  'FINANCE_REFUND_INITIATED',
  'FINANCE_MILESTONE_RELEASED',
  'FINANCE_CONTRACT_SUBMITTED',
  'FINANCE_CONTRACT_APPROVED',
  'FINANCE_CONTRACT_REJECTED',
  'FINANCE_CONTRACT_ACTIVATED',
  'DRIVE_ACCESS_REQUEST_SUBMITTED',
  'DRIVE_ACCESS_REQUEST_DECISION',
  'DRIVE_PERMISSION_GRANTED',
  'DRIVE_PERMISSION_REVOKED',
  'DRIVE_DOCUMENT_UPLOADED',
  'DRIVE_SHARED_DRIVE_UPDATED',
  'ANALYTICS_SCHEDULED_REPORT_READY',
  'ANALYTICS_SCHEDULED_REPORT_FAILED',
  'SECURITY_ROLE_PERMISSIONS_UPDATED',
  'SECURITY_USER_ROLE_OR_STATUS_CHANGED',
  'SECURITY_VAULT_ITEM_SHARED',
  'SECURITY_LOGIN_LOCKOUT',
] as const;

export type NotificationEventType =
  | (typeof NOTIFICATION_EVENT_TYPES)[number]
  | (string & {});

export type NotificationDeduplicationMode =
  | 'NONE'
  | 'UNREAD'
  | 'UNREAD_OR_SAME_DAY';

export type NotificationDbClient = Prisma.TransactionClient | typeof prisma;

export interface WorkspaceNotificationPolicyFlags {
  emailNotifications: boolean;
  deadlineReminders: boolean;
  commentMentions: boolean;
}

export interface UserNotificationPreferenceDTO {
  id: string;
  workspaceId: string;
  userId: string;
  preferenceScope: NotificationPreferenceScope;
  category: NotificationCategory;
  eventType: string;
  enabled: boolean;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  whatsAppEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationTemplateDTO {
  id: string;
  workspaceId: string;
  name: string;
  key: string;
  category: NotificationCategory;
  eventType: string;
  channel: NotificationChannel;
  subjectTemplate: string;
  messageTemplate: string;
  defaultLink: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RecipientContactInfo {
  id: string;
  name: string;
  email: string;
  phone: string;
}

export type NotificationDeliveryStatus =
  | 'ACCEPTED'
  | 'SENT'
  | 'SKIPPED_PREFERENCE'
  | 'SKIPPED_DEDUPLICATED'
  | 'SKIPPED_INVALID_RECIPIENT'
  | 'SKIPPED_NOT_CONFIGURED'
  | 'SKIPPED_TEMPLATE_REQUIRED'
  | 'FAILED';

export interface NotificationDeliveryChannelResult {
  recipientId: string;
  channel: NotificationChannel;
  eventType: string;
  status: NotificationDeliveryStatus;
  provider?: string | null;
  providerMessageId?: string | null;
  failureCode?: string | null;
  templateKey?: string | null;
}

export interface DispatchDeliverySummary {
  attemptedEmailCount: number;
  emailSentCount: number;
  emailFailedCount: number;
  emailSkippedCount: number;
  attemptedWhatsAppCount: number;
  whatsAppSentCount: number;
  whatsAppFailedCount: number;
  whatsAppSkippedCount: number;
}

export interface DispatchNotificationInput {
  workspaceId: string;
  recipientIds: string[];
  actorId?: string | null;
  category: NotificationCategory;
  eventType: NotificationEventType;
  severity?: NotificationSeverity;
  title: string;
  message: string;
  templateKey?: string;
  templateVariables?: Record<string, string | number | boolean | null | undefined>;
  channels?: NotificationChannel[];
  idempotencyKey?: string;
  link?: string;
  timestamp?: string;
  targetId?: string | null;
  targetType?: string | null;
  metadata?: Record<string, unknown>;
  deduplicate?: NotificationDeduplicationMode;
  excludeActor?: boolean;
  skipRecipientUserValidation?: boolean;
  useTemplateLookup?: boolean;
  db?: NotificationDbClient;
  useRetry?: boolean;
}

export interface DispatchBatchNotificationItem {
  recipientId: string;
  actorId?: string | null;
  category: NotificationCategory;
  eventType: NotificationEventType;
  severity?: NotificationSeverity;
  title: string;
  message: string;
  templateKey?: string;
  templateVariables?: Record<string, string | number | boolean | null | undefined>;
  channels?: NotificationChannel[];
  idempotencyKey?: string;
  link?: string;
  timestamp?: string;
  targetId?: string | null;
  targetType?: string | null;
  metadata?: Record<string, unknown>;
}

export interface DispatchNotificationsBatchInput {
  workspaceId: string;
  items: DispatchBatchNotificationItem[];
  deduplicate?: NotificationDeduplicationMode;
  excludeActor?: boolean;
  skipRecipientUserValidation?: boolean;
  channels?: NotificationChannel[];
  db?: NotificationDbClient;
  useRetry?: boolean;
}

export interface DispatchNotificationResult {
  createdCount: number;
  skippedPreferenceCount: number;
  skippedDeduplicatedCount: number;
  skippedInvalidRecipientCount: number;
  usedTemplateKey: string | null;
  deliverySummary?: DispatchDeliverySummary;
  deliveryResults?: NotificationDeliveryChannelResult[];
}

export interface NotificationRecordDTO {
  id: string;
  workspaceId: string;
  userId: string;
  actorId: string | null;
  category: NotificationCategory;
  eventType: string;
  severity: NotificationSeverity;
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  readAt: string | null;
  archivedAt: string | null;
  link: string;
  targetId: string | null;
  targetType: string | null;
  metadataJson: string;
  createdAt: string;
}

export interface ListNotificationsResult {
  items: NotificationRecordDTO[];
  total: number;
  unreadCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export type NotificationFeedStatusFilter = 'ALL' | 'UNREAD' | 'READ' | 'ARCHIVED';

export type NotificationSortOrder = 'newest' | 'oldest';

export interface NotificationCursorPayload {
  createdAt: string;
  id: string;
}

export interface UnreadCountSummary {
  unreadCount: number;
  byCategory: Record<NotificationCategory, number>;
}

export interface NotificationFeedQueryInput {
  cursor?: string;
  limit: number;
  status: NotificationFeedStatusFilter;
  category?: NotificationCategory;
  severity?: NotificationSeverity;
  search?: string;
  sort: NotificationSortOrder;
}

export interface NotificationFeedPageResult {
  items: NotificationRecordDTO[];
  nextCursor: string | null;
  hasMore: boolean;
  totalCount: number;
  unreadCount: number;
  byCategory: Record<NotificationCategory, number>;
}

export interface NotificationMutationResult {
  updated: boolean;
  count?: number;
  unreadCount: number;
  byCategory: Record<NotificationCategory, number>;
}

export type OwnedNotificationMutationOperation =
  | 'MARK_READ'
  | 'MARK_UNREAD'
  | 'ARCHIVE'
  | 'RESTORE'
  | 'DELETE';

export interface NotificationDeltaQueryInput {
  sinceCursor?: string;
  trackedIds?: string[];
  limit: number;
}

export interface NotificationStateDelta {
  id: string;
  read: boolean;
  readAt: string | null;
  archivedAt: string | null;
}

export interface NotificationDeltaSyncResult {
  newItems: NotificationRecordDTO[];
  stateUpdates: NotificationStateDelta[];
  latestCursor: string | null;
  unreadCount: number;
  byCategory: Record<NotificationCategory, number>;
  hasMoreNew: boolean;
  syncedAt: string;
}

export type NotificationSyncConnectionState =
  | 'idle'
  | 'syncing'
  | 'reconnecting'
  | 'paused'
  | 'offline'
  | 'error';

export type NotificationBroadcastOperation =
  | 'MARK_READ'
  | 'MARK_UNREAD'
  | 'MARK_ALL_READ'
  | 'ARCHIVE'
  | 'RESTORE'
  | 'ARCHIVE_ALL_READ'
  | 'DELETE'
  | 'DELETE_READ'
  | 'DELTA';

export interface NotificationBroadcastMessage {
  channel: 'arthovista_notifications_sync';
  tabId: string;
  operation: NotificationBroadcastOperation;
  notificationIds?: string[];
  unreadCount: number;
  sentAt: number;
}

