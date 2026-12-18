import type {
  DbProjectWithMembers,
  DbSlimTaskRow,
} from '@/lib/serializers';
import type {
  DepartmentItem,
  PermissionDefinition,
  RoleDefinition,
  TeamItem,
} from '@/types';

export interface WorkspaceNoteRow {
  id: string;
  title: string;
  content: string;
  projectId: string | null;
  taskId: string | null;
  mentionedUserId: string | null;
  authorId: string;
  authorLoginRole: string;
  authorWorkspaceId?: string;
  pinned: boolean;
  updatedAt: string;
}

export interface ConsolidatedWorkspaceMetaRow {
  departments: DepartmentItem[];
  teams: TeamItem[];
  roles: Array<Omit<RoleDefinition, 'createdAt'> & { createdAt?: string | Date }>;
  permissionsCatalog: PermissionDefinition[];
  settingsRow: {
    workspaceName: string;
    workspaceSlug: string;
    workspacePlan: string;
    timezone: string;
    dateFormat: string;
    workingDays: string;
    defaultTaskView: string;
    density: string;
    emailNotifications: boolean;
    deadlineReminders: boolean;
    commentMentions: boolean;
  } | null;
  financeActive: boolean;
}

export interface RawNotificationFeedRow {
  id: string;
  workspaceId: string;
  userId: string;
  actorId: string | null;
  category: string;
  eventType: string;
  severity: string;
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  readAt: string | Date | null;
  archivedAt: string | Date | null;
  link: string;
  targetId: string | null;
  targetType: string | null;
  createdAt?: string | Date | null;
}

export interface RawAuditActivityRow {
  id: string;
  actorId: string | null;
  actorName: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  targetLabel: string;
  metadata: string;
  createdAt: string | Date;
}

export interface ConsolidatedUserFeedsRow {
  notifications: RawNotificationFeedRow[];
  notificationUnreadCount: number;
  notes: WorkspaceNoteRow[];
  recentActivityLogs: RawAuditActivityRow[];
}

export interface RawWorkspaceUserRow {
  id: string;
  workspaceId: string;
  name: string;
  email: string;
  loginRole: string | null;
  roleTitle: string;
  roleId: string;
  role: { id: string; name: string; isAdmin: boolean };
  departmentId: string;
  department: { id: string; name: string };
  teamId: string | null;
  team: { id: string; name: string } | null;
  managerId: string | null;
  manager: { id: string; name: string } | null;
  teamLeadId: string | null;
  teamLead: { id: string; name: string } | null;
  employeeCode: string | null;
  employmentType: string | null;
  phone: string | null;
  onboardingStatus: string | null;
  offboardedAt: string | Date | null;
  deletedAt: string | Date | null;
  tokenVersion: number;
  status: string;
  availability: string;
  avatarColor: string;
  initials: string;
  location: string;
  joinedDate: string;
  bio: string;
}

export interface RawWorkspaceSlimTaskRow extends Omit<DbSlimTaskRow, 'completedAt'> {
  completedAt: string | Date | null;
}

export interface ConsolidatedWorkspaceEntitiesRow {
  projects: DbProjectWithMembers[];
  tasks: RawWorkspaceSlimTaskRow[];
  users: RawWorkspaceUserRow[];
}

export type ConsolidatedFullWorkspaceRow = ConsolidatedWorkspaceMetaRow &
  ConsolidatedWorkspaceEntitiesRow &
  ConsolidatedUserFeedsRow;
