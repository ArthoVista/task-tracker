import type { DbSlimTaskRow, DbUserWithRelations } from '@/lib/serializers';
import type {
  ActivityLogItem,
  AuditLogEntry,
  DepartmentItem,
  NotificationCategoryKey,
  NotificationItem,
  NotificationSeverityKey,
  PermissionDefinition,
  PermissionKey,
  RoleDefinition,
  TeamItem,
  WorkspaceSettings,
} from '@/types';
import type {
  ConsolidatedWorkspaceMetaRow,
  RawAuditActivityRow,
  RawNotificationFeedRow,
  RawWorkspaceSlimTaskRow,
  RawWorkspaceUserRow,
} from './types';

export const DEFAULT_SETTINGS_DTO: WorkspaceSettings = {
  workspaceName: 'ArthoVista Workspace',
  workspaceSlug: 'arthovista-hq',
  workspacePlan: 'Enterprise',
  timezone: 'Asia/Kolkata (IST, UTC+05:30)',
  dateFormat: 'MMM D, YYYY',
  workingDays: 'Mon – Fri (09:30 – 18:30)',
  defaultTaskView: 'list',
  density: 'comfortable',
  emailNotifications: true,
  deadlineReminders: true,
  commentMentions: true,
};

function toNullableDate(value: string | Date | null | undefined): Date | null {
  if (value instanceof Date) return value;
  return value ? new Date(value) : null;
}

function toIsoString(value: string | Date | null | undefined): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export function hydrateCatalogAndMeta(
  row: ConsolidatedWorkspaceMetaRow | undefined
): {
  departments: DepartmentItem[];
  teams: TeamItem[];
  roles: RoleDefinition[];
  permissionsCatalog: PermissionDefinition[];
  settings: WorkspaceSettings;
  hasFinanceAccess: boolean;
} {
  const s = row?.settingsRow;
  const settings: WorkspaceSettings = {
    workspaceName: s?.workspaceName ?? DEFAULT_SETTINGS_DTO.workspaceName,
    workspaceSlug: s?.workspaceSlug ?? DEFAULT_SETTINGS_DTO.workspaceSlug,
    workspacePlan: s?.workspacePlan ?? DEFAULT_SETTINGS_DTO.workspacePlan,
    timezone: s?.timezone ?? DEFAULT_SETTINGS_DTO.timezone,
    dateFormat: s?.dateFormat ?? DEFAULT_SETTINGS_DTO.dateFormat,
    workingDays: s?.workingDays ?? DEFAULT_SETTINGS_DTO.workingDays,
    defaultTaskView: s?.defaultTaskView === 'kanban' ? 'kanban' : 'list',
    density: s?.density === 'compact' ? 'compact' : 'comfortable',
    emailNotifications: s?.emailNotifications ?? true,
    deadlineReminders: s?.deadlineReminders ?? true,
    commentMentions: s?.commentMentions ?? true,
  };

  const roles: RoleDefinition[] = (row?.roles ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    isSystem: r.isSystem,
    isAdmin: r.isAdmin,
    userCount: Number(r.userCount ?? 0),
    permissions: (r.permissions ?? []) as PermissionKey[],
    createdAt: toIsoString(r.createdAt),
  }));

  return {
    departments: row?.departments ?? [],
    teams: row?.teams ?? [],
    roles,
    permissionsCatalog: row?.permissionsCatalog ?? [],
    settings,
    hasFinanceAccess: Boolean(row?.financeActive),
  };
}

export function hydrateRawUsers(
  rows: RawWorkspaceUserRow[]
): DbUserWithRelations[] {
  return rows.map((u) => ({
    ...u,
    offboardedAt: toNullableDate(u.offboardedAt),
    deletedAt: toNullableDate(u.deletedAt),
  }));
}

export function hydrateRawTasks(
  tasks: RawWorkspaceSlimTaskRow[]
): DbSlimTaskRow[] {
  return tasks.map((t) => ({
    ...t,
    completedAt: toNullableDate(t.completedAt),
  }));
}

export function mapNotificationRows(
  notifications: RawNotificationFeedRow[]
): NotificationItem[] {
  return notifications.map((n) => ({
    id: n.id,
    workspaceId: n.workspaceId,
    title: n.title,
    message: n.message,
    timestamp: n.timestamp,
    read: n.read,
    link: n.link,
    targetId: n.targetId ?? undefined,
    targetType: n.targetType ?? undefined,
    category: n.category as NotificationCategoryKey,
    eventType: n.eventType,
    severity: n.severity as NotificationSeverityKey,
    actorId: n.actorId ?? null,
    readAt:
      n.readAt instanceof Date ? n.readAt.toISOString() : (n.readAt ?? null),
    archivedAt:
      n.archivedAt instanceof Date
        ? n.archivedAt.toISOString()
        : (n.archivedAt ?? null),
    createdAt:
      n.createdAt instanceof Date
        ? n.createdAt.toISOString()
        : (n.createdAt ?? null),
  }));
}

export function mapAuditLogActivities(
  recentActivityLogs: RawAuditActivityRow[],
  fallbackActorId: string
): ActivityLogItem[] {
  return recentActivityLogs.map((log) => {
    let metadata: Record<string, unknown> = {};
    if (log.metadata && log.metadata !== '{}') {
      try {
        metadata = JSON.parse(log.metadata) as Record<string, unknown>;
      } catch {
        metadata = {};
      }
    }
    const entry: AuditLogEntry = {
      id: log.id,
      actorId: log.actorId,
      actorName: log.actorName,
      actorEmail: log.actorEmail,
      actorRole: log.actorRole,
      action: log.action,
      targetType: log.targetType,
      targetId: log.targetId,
      targetLabel: log.targetLabel,
      metadata,
      createdAt: toIsoString(log.createdAt),
    };
    return {
      id: entry.id,
      type: entry.action,
      actorId: entry.actorId ?? fallbackActorId,
      actorName: entry.actorName,
      actorRole: entry.actorRole,
      targetId: entry.targetId,
      targetType: entry.targetType.toLowerCase(),
      targetLabel: entry.targetLabel,
      message: `${entry.actorName} performed ${entry.action.toLowerCase().replace(/_/g, ' ')} on ${entry.targetLabel}`,
      detail: entry.targetType,
      metadata: entry.metadata,
      timestamp: entry.createdAt,
    };
  });
}
