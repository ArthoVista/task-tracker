import type {
  NotificationCategory,
  NotificationEventType,
  NotificationSeverity,
} from '../types';

export const ALL_NOTIFICATION_CATEGORIES: readonly NotificationCategory[] = [
  'GENERAL',
  'TASKS',
  'PROJECTS',
  'HR',
  'DRIVE',
  'ANALYTICS',
  'FINANCE',
  'SECURITY',
  'SYSTEM',
] as const;

export interface NotificationCategoryMeta {
  category: NotificationCategory;
  label: string;
  description: string;
  mandatoryInApp: boolean;
}

export const NOTIFICATION_CATEGORY_META: readonly NotificationCategoryMeta[] = [
  {
    category: 'TASKS',
    label: 'Tasks',
    description: 'Task assignments, reassignments, comments, and note mentions.',
    mandatoryInApp: false,
  },
  {
    category: 'PROJECTS',
    label: 'Projects',
    description: 'Project membership and project workspace updates.',
    mandatoryInApp: false,
  },
  {
    category: 'HR',
    label: 'HR',
    description: 'Employee documents, onboarding checklists, and training deadlines.',
    mandatoryInApp: false,
  },
  {
    category: 'DRIVE',
    label: 'Drive',
    description: 'Folder access requests and administrator review decisions.',
    mandatoryInApp: false,
  },
  {
    category: 'ANALYTICS',
    label: 'Analytics',
    description: 'Scheduled Business Analytics and MIS report delivery alerts.',
    mandatoryInApp: false,
  },
  {
    category: 'FINANCE',
    label: 'Finance',
    description: 'Internal financial and billing notifications.',
    mandatoryInApp: false,
  },
  {
    category: 'SECURITY',
    label: 'Security',
    description: 'Mandatory account, vault, and security protection notices.',
    mandatoryInApp: true,
  },
  {
    category: 'SYSTEM',
    label: 'System',
    description: 'Workspace-wide announcements and critical platform notices.',
    mandatoryInApp: false,
  },
  {
    category: 'GENERAL',
    label: 'General',
    description: 'Uncategorized workspace notifications and legacy alerts.',
    mandatoryInApp: false,
  },
] as const;

export interface NotificationEventCatalogItem {
  eventType: NotificationEventType;
  category: NotificationCategory;
  label: string;
  description: string;
  severityHint?: NotificationSeverity;
}

export const NOTIFICATION_EVENT_CATALOG: readonly NotificationEventCatalogItem[] = [
  {
    eventType: 'TASK_ASSIGNED',
    category: 'TASKS',
    label: 'Task Assigned',
    description: 'When a teammate or manager assigns a task to you.',
  },
  {
    eventType: 'TASK_REASSIGNED',
    category: 'TASKS',
    label: 'Task Reassigned',
    description: 'When an existing task is reassigned to your queue.',
  },
  {
    eventType: 'TASK_STATUS_CHANGED',
    category: 'TASKS',
    label: 'Task Status Changed',
    description: 'When a task you manage or own moves to a different workflow status.',
  },
  {
    eventType: 'TASK_COMPLETED',
    category: 'TASKS',
    label: 'Task Completed',
    description: 'When a task assigned by you is marked Done.',
    severityHint: 'SUCCESS',
  },
  {
    eventType: 'TASK_REOPENED',
    category: 'TASKS',
    label: 'Task Reopened',
    description: 'When a completed task is reopened for additional work.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'TASK_PRIORITY_CHANGED',
    category: 'TASKS',
    label: 'Task Priority Changed',
    description: 'When a task priority level is escalated or updated.',
  },
  {
    eventType: 'TASK_DEADLINE_CHANGED',
    category: 'TASKS',
    label: 'Task Deadline Changed',
    description: 'When a task due date is updated or rescheduled.',
  },
  {
    eventType: 'TASK_ATTACHMENT_ADDED',
    category: 'TASKS',
    label: 'Task Attachment Added',
    description: 'When a new file or reference link is attached to a task.',
  },
  {
    eventType: 'TASK_DELETED',
    category: 'TASKS',
    label: 'Task Deleted',
    description: 'When a task assigned to you is removed from the workspace.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'TASK_COMMENT_ADDED',
    category: 'TASKS',
    label: 'Task Comments & Admin Notes',
    description: 'When comments or admin change notes are posted on your tasks.',
  },
  {
    eventType: 'TASK_COMMENT_REPLY',
    category: 'TASKS',
    label: 'Comment Replies',
    description: 'When someone replies to one of your task comments.',
  },
  {
    eventType: 'TASK_MENTIONED',
    category: 'TASKS',
    label: 'Task Mentions',
    description: 'When someone mentions you inside a task comment.',
  },
  {
    eventType: 'WORKSPACE_NOTE_MENTION',
    category: 'TASKS',
    label: 'Workspace Note Mentions',
    description: 'When a colleague mentions you inside a shared workspace note.',
  },
  {
    eventType: 'PROJECT_CREATED',
    category: 'PROJECTS',
    label: 'Project Created',
    description: 'When you are assigned to lead or manage a newly created project.',
  },
  {
    eventType: 'PROJECT_UPDATED',
    category: 'PROJECTS',
    label: 'Project Timeline Updated',
    description: 'When a project deadline or target scope is updated.',
  },
  {
    eventType: 'PROJECT_STATUS_CHANGED',
    category: 'PROJECTS',
    label: 'Project Status Changed',
    description: 'When an active project changes phase or health status.',
  },
  {
    eventType: 'PROJECT_COMPLETED',
    category: 'PROJECTS',
    label: 'Project Completed',
    description: 'When a project you belong to reaches completion.',
    severityHint: 'SUCCESS',
  },
  {
    eventType: 'PROJECT_MEMBER_ADDED',
    category: 'PROJECTS',
    label: 'Added to Project',
    description: 'When you are added as a member of a project.',
  },
  {
    eventType: 'PROJECT_MEMBER_REMOVED',
    category: 'PROJECTS',
    label: 'Removed from Project',
    description: 'When your membership on a project is ended.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'PROJECT_OWNER_CHANGED',
    category: 'PROJECTS',
    label: 'Project Ownership Changed',
    description: 'When primary ownership of a project changes.',
  },
  {
    eventType: 'PROJECT_DELETED',
    category: 'PROJECTS',
    label: 'Project Deleted',
    description: 'When a project you participated in is removed.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'HR_DOCUMENT_UPLOADED',
    category: 'HR',
    label: 'HR Document Uploaded',
    description: 'When an employee uploads a document for verification or HR shares one with you.',
  },
  {
    eventType: 'HR_DOCUMENT_VERIFIED',
    category: 'HR',
    label: 'HR Document Verified',
    description: 'Confirmation when your submitted HR document is verified.',
    severityHint: 'SUCCESS',
  },
  {
    eventType: 'HR_DOCUMENT_ACTION_REQUIRED',
    category: 'HR',
    label: 'Document Verification Action',
    description: 'When an uploaded HR document is rejected or requires renewal.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'HR_DOCUMENT_EXPIRY_REMINDER',
    category: 'HR',
    label: 'Document Expiry Reminder',
    description: 'Manual HR reminders when an employee document is expiring or expired.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'HR_ONBOARDING_ASSIGNED',
    category: 'HR',
    label: 'Onboarding Assigned',
    description: 'When a new onboarding checklist is assigned to you.',
  },
  {
    eventType: 'HR_ONBOARDING_MANAGER_ASSIGNED',
    category: 'HR',
    label: 'Manager Onboarding Tasks',
    description: 'When a direct report starts onboarding with manager tasks.',
  },
  {
    eventType: 'HR_ONBOARDING_COMPLETED',
    category: 'HR',
    label: 'Onboarding Completed',
    description: 'Confirmation when your onboarding process is signed off.',
    severityHint: 'SUCCESS',
  },
  {
    eventType: 'HR_ONBOARDING_REMINDER',
    category: 'HR',
    label: 'Onboarding Deadline Reminder',
    description: 'Due or overdue onboarding task alerts triggered by HR.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'HR_TRAINING_ASSIGNED',
    category: 'HR',
    label: 'Training Assigned',
    description: 'When you are enrolled in a required or optional training course.',
  },
  {
    eventType: 'HR_TRAINING_COMPLETED',
    category: 'HR',
    label: 'Training Certified',
    description: 'Verification and certificate issuance for completed training.',
    severityHint: 'SUCCESS',
  },
  {
    eventType: 'HR_TRAINING_REMINDER',
    category: 'HR',
    label: 'Training Deadline Reminder',
    description: 'Upcoming or overdue training alerts triggered by HR.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'HR_OFFBOARDING_INITIATED',
    category: 'HR',
    label: 'Offboarding Initiated',
    description: 'Workflow alert for HR owners, reporting managers, and designated approvers.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'HR_OFFBOARDING_APPROVAL_DECIDED',
    category: 'HR',
    label: 'Offboarding Approval Decision',
    description: 'Updates when an offboarding clearance gate is approved or declined.',
  },
  {
    eventType: 'HR_OFFBOARDING_COMPLETED',
    category: 'HR',
    label: 'Offboarding Completed',
    description: 'Final confirmation when all offboarding gates are finalized.',
    severityHint: 'SUCCESS',
  },
  {
    eventType: 'FINANCE_PAYMENT_SUBMITTED',
    category: 'FINANCE',
    label: 'Manual Payment Submitted',
    description: 'Alert for Finance verifiers when a new manual payment is logged for review.',
  },
  {
    eventType: 'FINANCE_PAYMENT_VERIFIED',
    category: 'FINANCE',
    label: 'Manual Payment Verified',
    description: 'Confirmation when a submitted manual payment is verified.',
    severityHint: 'SUCCESS',
  },
  {
    eventType: 'FINANCE_PAYMENT_REJECTED',
    category: 'FINANCE',
    label: 'Manual Payment Rejected',
    description: 'Alert when a submitted manual payment fails verification.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'FINANCE_PAYMENT_CAPTURED',
    category: 'FINANCE',
    label: 'Gateway Payment Captured',
    description: 'Notification when an online Razorpay payment is successfully captured.',
    severityHint: 'SUCCESS',
  },
  {
    eventType: 'FINANCE_PAYMENT_FAILED',
    category: 'FINANCE',
    label: 'Gateway Payment Failed',
    description: 'Alert when an online Razorpay payment fails.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'FINANCE_REFUND_REQUESTED',
    category: 'FINANCE',
    label: 'Refund Approval Requested',
    description: 'Alert for Finance Admins when a payment refund requires approval.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'FINANCE_REFUND_APPROVED',
    category: 'FINANCE',
    label: 'Refund Approved',
    description: 'Confirmation when a requested refund is approved.',
    severityHint: 'SUCCESS',
  },
  {
    eventType: 'FINANCE_REFUND_REJECTED',
    category: 'FINANCE',
    label: 'Refund Rejected',
    description: 'Notice when a requested refund is declined.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'FINANCE_REFUND_INITIATED',
    category: 'FINANCE',
    label: 'Gateway Refund Initiated',
    description: 'Update when an approved refund is dispatched to the payment gateway.',
    severityHint: 'SUCCESS',
  },
  {
    eventType: 'FINANCE_MILESTONE_RELEASED',
    category: 'FINANCE',
    label: 'Project Milestone Released',
    description: 'Notice when a funded project milestone is unlocked and released.',
    severityHint: 'SUCCESS',
  },
  {
    eventType: 'FINANCE_CONTRACT_SUBMITTED',
    category: 'FINANCE',
    label: 'Contract Submitted for Review',
    description: 'Alert for Finance approvers when a contract awaits sign-off.',
  },
  {
    eventType: 'FINANCE_CONTRACT_APPROVED',
    category: 'FINANCE',
    label: 'Contract Approved',
    description: 'Confirmation when a finance contract passes review.',
    severityHint: 'SUCCESS',
  },
  {
    eventType: 'FINANCE_CONTRACT_REJECTED',
    category: 'FINANCE',
    label: 'Contract Rejected',
    description: 'Notice when a finance contract is returned to draft.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'FINANCE_CONTRACT_ACTIVATED',
    category: 'FINANCE',
    label: 'Contract Activated',
    description: 'Confirmation when an approved finance contract becomes active.',
    severityHint: 'SUCCESS',
  },
  {
    eventType: 'DRIVE_ACCESS_REQUEST_SUBMITTED',
    category: 'DRIVE',
    label: 'Drive Access Request Submitted',
    description: 'Administrator alerts when a team member requests folder access.',
  },
  {
    eventType: 'DRIVE_ACCESS_REQUEST_DECISION',
    category: 'DRIVE',
    label: 'Drive Access Decision',
    description: 'Updates when your folder access request is approved, declined, or cancelled.',
  },
  {
    eventType: 'DRIVE_PERMISSION_GRANTED',
    category: 'DRIVE',
    label: 'Drive Folder Access Granted',
    description: 'Notification when folder access permissions are assigned to you.',
  },
  {
    eventType: 'DRIVE_PERMISSION_REVOKED',
    category: 'DRIVE',
    label: 'Drive Folder Access Revoked',
    description: 'Notification when folder access permissions are revoked.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'DRIVE_DOCUMENT_UPLOADED',
    category: 'DRIVE',
    label: 'Drive Document Uploaded',
    description: 'Update when a document or version is uploaded to a managed folder.',
  },
  {
    eventType: 'DRIVE_SHARED_DRIVE_UPDATED',
    category: 'DRIVE',
    label: 'Shared Drive Membership Updated',
    description: 'Notification when your workspace account is added or updated on a Shared Drive.',
  },
  {
    eventType: 'ANALYTICS_SCHEDULED_REPORT_READY',
    category: 'ANALYTICS',
    label: 'Scheduled Report Ready',
    description: 'Delivery notices when a Business Analytics or MIS report completes.',
  },
  {
    eventType: 'ANALYTICS_SCHEDULED_REPORT_FAILED',
    category: 'ANALYTICS',
    label: 'Scheduled Report Failed',
    description: 'Alert when a scheduled MIS report execution fails.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'SECURITY_ROLE_PERMISSIONS_UPDATED',
    category: 'SECURITY',
    label: 'Role Permissions Updated',
    description: 'Mandatory alert when permissions on your assigned role change.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'SECURITY_USER_ROLE_OR_STATUS_CHANGED',
    category: 'SECURITY',
    label: 'Account Role, Status, or Password Reset',
    description: 'Mandatory security notice for role, account status, or admin password resets.',
    severityHint: 'WARNING',
  },
  {
    eventType: 'SECURITY_VAULT_ITEM_SHARED',
    category: 'SECURITY',
    label: 'Password Vault Item Shared',
    description: 'Mandatory notification when an encrypted vault item is shared with you.',
    severityHint: 'INFO',
  },
  {
    eventType: 'SECURITY_LOGIN_LOCKOUT',
    category: 'SECURITY',
    label: 'Login Attempt Lockout Warning',
    description: 'Mandatory security alert when repeated failed sign-in attempts trigger protection.',
    severityHint: 'URGENT',
  },
  {
    eventType: 'SYSTEM_ANNOUNCEMENT',
    category: 'SYSTEM',
    label: 'System Announcements',
    description: 'Workspace-wide operational notices sent by administrators.',
  },
] as const;

export function resolveDefaultDeliveryChannels(
  category: NotificationCategory,
  eventType: string,
  severity: NotificationSeverity = 'INFO'
): readonly ('IN_APP' | 'EMAIL' | 'WHATSAPP')[] {
  // Security & Urgent notices and major operational events support IN_APP + EMAIL + opt-in WHATSAPP
  if (
    category === 'SECURITY' ||
    severity === 'URGENT' ||
    eventType.startsWith('FINANCE_') ||
    eventType.startsWith('HR_OFFBOARDING_') ||
    eventType === 'HR_DOCUMENT_ACTION_REQUIRED' ||
    eventType === 'HR_ONBOARDING_ASSIGNED' ||
    eventType === 'HR_TRAINING_ASSIGNED' ||
    eventType === 'TASK_ASSIGNED' ||
    eventType === 'TASK_REASSIGNED' ||
    eventType === 'TASK_MENTIONED' ||
    eventType === 'WORKSPACE_NOTE_MENTION' ||
    eventType === 'PROJECT_MEMBER_ADDED' ||
    eventType === 'PROJECT_OWNER_CHANGED' ||
    eventType === 'DRIVE_ACCESS_REQUEST_SUBMITTED' ||
    eventType === 'DRIVE_ACCESS_REQUEST_DECISION' ||
    eventType === 'ANALYTICS_SCHEDULED_REPORT_FAILED'
  ) {
    return ['IN_APP', 'EMAIL', 'WHATSAPP'];
  }

  // Routine updates stay in-app + optional email without high-noise WhatsApp pings
  return ['IN_APP', 'EMAIL'];
}

export function getSafeNotificationHref(
  rawLink?: string | null,
  fallback = '/dashboard/notifications'
): string {
  const trimmed = (rawLink ?? '').trim();
  if (
    !trimmed ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    /[\r\n\u0000-\u001F\u007F]/.test(trimmed)
  ) {
    return fallback;
  }
  return trimmed;
}

export function formatNotificationUnreadBadge(unreadCount: number): string {
  if (unreadCount <= 0) return '0';
  if (unreadCount > 99) return '99+';
  return String(unreadCount);
}

function resolveNotificationDate(
  timestamp: string,
  createdAt?: string | null
): Date | null {
  const candidate = createdAt || timestamp;
  if (!candidate) return null;
  const parsed = new Date(candidate);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatNotificationRelativeTime(
  timestamp: string,
  createdAt?: string | null,
  nowMs = Date.now()
): string {
  const parsed = resolveNotificationDate(timestamp, createdAt);
  if (!parsed) {
    return timestamp || 'Just now';
  }
  const diffSeconds = Math.floor((nowMs - parsed.getTime()) / 1000);
  if (diffSeconds < 45) return 'Just now';
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export function formatNotificationExactTime(
  timestamp: string,
  createdAt?: string | null
): string {
  const parsed = resolveNotificationDate(timestamp, createdAt);
  if (!parsed) {
    return timestamp || '';
  }
  return parsed.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}
