import type {
  AvailabilityStatus,
  DepartmentName,
  EmploymentType,
  LoginRole,
  OnboardingStatus,
  PermissionKey,
  Priority,
  Project,
  ProjectStatus,
  Task,
  TaskStatus,
  TeamMember,
  UserRole,
  UserStatus,
} from '@/types';
import { normalizeLoginRole, type AuthUser } from '@/lib/rbac';

export function serializeAuthUser(user: AuthUser): TeamMember {
  return {
    id: user.id,
    workspaceId: user.workspaceId,
    name: user.name,
    email: user.email,
    loginRole: user.loginRole,
    roleTitle: user.roleTitle,
    systemRole: user.roleName,
    roleId: user.roleId,
    isAdminRole: user.isAdmin,
    department: user.departmentName as DepartmentName,
    departmentId: user.departmentId,
    teamId: user.teamId,
    managerId: user.managerId,
    teamLeadId: user.teamLeadId,
    employeeCode: user.employeeCode,
    employmentType: user.employmentType as EmploymentType,
    phone: user.phone,
    onboardingStatus: user.onboardingStatus as OnboardingStatus,
    offboardedAt: user.offboardedAt ? user.offboardedAt.toISOString() : null,
    deletedAt: user.deletedAt ? user.deletedAt.toISOString() : null,
    tokenVersion: user.tokenVersion,
    status: user.status,
    availability: user.availability as AvailabilityStatus,
    avatarColor: user.avatarColor,
    initials: user.initials,
    location: user.location,
    joinedDate: user.joinedDate,
    createdAt: user.createdAt ? user.createdAt.toISOString() : undefined,
    mustChangePassword: Boolean(user.mustChangePassword),
    bio: user.bio,
    permissions: user.permissions,
  };
}

export interface DbUserWithRelations {
  id: string;
  workspaceId?: string;
  name: string;
  email: string;
  loginRole?: string | null;
  roleTitle: string;
  roleId: string;
  role: {
    id: string;
    name: string;
    isAdmin: boolean;
    rolePermissions?: Array<{ permission: { key: string } }>;
  };
  departmentId: string;
  department: { id: string; name: string };
  teamId: string | null;
  team?: { id: string; name: string } | null;
  managerId: string | null;
  manager?: { id: string; name: string } | null;
  teamLeadId: string | null;
  teamLead?: { id: string; name: string } | null;
  employeeCode?: string | null;
  employmentType?: string | null;
  phone?: string | null;
  onboardingStatus?: string | null;
  offboardedAt?: Date | null;
  deletedAt?: Date | null;
  tokenVersion?: number;
  status: string;
  availability: string;
  avatarColor: string;
  initials: string;
  location: string;
  joinedDate: string;
  createdAt?: Date;
  mustChangePassword?: boolean;
  bio: string;
}

export function serializeUser(u: DbUserWithRelations): TeamMember {
  const isAdmin = u.role.isAdmin || u.role.name === 'ADMIN';
  const loginRole: LoginRole = normalizeLoginRole(
    u.loginRole,
    u.department.name,
    isAdmin
  );
  return {
    id: u.id,
    workspaceId: u.workspaceId ?? 'default',
    name: u.name,
    email: u.email,
    loginRole,
    roleTitle: u.roleTitle,
    systemRole: u.role.name as UserRole,
    roleId: u.roleId,
    isAdminRole: isAdmin,
    department: u.department.name as DepartmentName,
    departmentId: u.departmentId,
    teamId: u.teamId,
    teamName: u.team?.name ?? null,
    managerId: u.managerId,
    managerName: u.manager?.name ?? null,
    teamLeadId: u.teamLeadId,
    teamLeadName: u.teamLead?.name ?? null,
    employeeCode: u.employeeCode ?? null,
    employmentType: (u.employmentType as EmploymentType) || 'FULL_TIME',
    phone: u.phone ?? '',
    onboardingStatus: (u.onboardingStatus as OnboardingStatus) || 'NOT_STARTED',
    offboardedAt: u.offboardedAt ? u.offboardedAt.toISOString() : null,
    deletedAt: u.deletedAt ? u.deletedAt.toISOString() : null,
    tokenVersion: u.tokenVersion ?? 1,
    status: u.status as UserStatus,
    availability: u.availability as AvailabilityStatus,
    avatarColor: u.avatarColor,
    initials: u.initials,
    location: u.location,
    joinedDate: u.joinedDate,
    ...(u.createdAt ? { createdAt: u.createdAt.toISOString() } : {}),
    ...(u.mustChangePassword !== undefined ? { mustChangePassword: u.mustChangePassword } : {}),
    bio: u.bio,
    permissions: u.role.rolePermissions
      ? (u.role.rolePermissions.map((rp) => rp.permission.key) as PermissionKey[])
      : undefined,
  };
}

export interface DbProjectWithMembers {
  id: string;
  code: string;
  name: string;
  description: string;
  ownerId: string;
  departmentId: string;
  department: { name: string };
  status: string;
  startDate: string;
  deadline: string;
  members: Array<{ userId: string; projectRole: string }>;
}

export function serializeProject(p: DbProjectWithMembers): Project {
  const memberRoles: Record<string, string> = {};
  for (const m of p.members) {
    memberRoles[m.userId] = m.projectRole;
  }
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    description: p.description,
    ownerId: p.ownerId,
    memberIds: p.members.map((m) => m.userId),
    memberRoles,
    startDate: p.startDate,
    deadline: p.deadline,
    status: p.status as ProjectStatus,
    department: p.department.name as DepartmentName,
    departmentId: p.departmentId,
  };
}

export interface DbTaskWithRelations {
  id: string;
  code: string;
  title: string;
  description: string;
  projectId: string;
  assignedById: string;
  assigneeId: string;
  priority: string;
  status: string;
  startDate: string;
  dueDate: string;
  plannedDate?: string | null;
  taskSource?: string;
  completedAt?: Date | string | null;
  carriedForwardFromId?: string | null;
  estimatedMinutes?: number | null;
  plannerNotes?: string;
  createdAt: string;
  attachments: Array<{
    id: string;
    name: string;
    size: string;
    type: string;
    mimeType?: string | null;
    hasFile?: boolean;
    uploadedAt: string;
  }>;
  comments: Array<{
    id: string;
    authorId: string;
    author?: { name: string; role?: { name: string } };
    content: string;
    kind: string;
    targetUserId: string | null;
    createdAt: string;
    replies: Array<{
      id: string;
      authorId: string;
      author?: { name: string; role?: { name: string } };
      content: string;
      createdAt: string;
    }>;
  }>;
  history: Array<{
    id: string;
    actorId: string;
    action: string;
    timestamp: string;
  }>;
}

export interface DbSlimTaskRow {
  id: string;
  code: string;
  title: string;
  description: string;
  projectId: string;
  assignedById: string;
  assigneeId: string;
  priority: string;
  status: string;
  startDate: string;
  dueDate: string;
  plannedDate?: string | null;
  taskSource?: string;
  completedAt?: Date | string | null;
  carriedForwardFromId?: string | null;
  estimatedMinutes?: number | null;
  plannerNotes?: string;
  createdAt: string;
  _count: {
    attachments: number;
    comments: number;
    history: number;
  };
}

export function serializeSlimTask(t: DbSlimTaskRow): Task {
  const hasAnyNested =
    t._count.attachments > 0 ||
    t._count.comments > 0 ||
    t._count.history > 0;
  return {
    id: t.id,
    code: t.code,
    title: t.title,
    description: t.description,
    projectId: t.projectId,
    assignedById: t.assignedById,
    assigneeId: t.assigneeId,
    priority: t.priority as Priority,
    status: t.status as TaskStatus,
    startDate: t.startDate,
    dueDate: t.dueDate,
    plannedDate: t.plannedDate ?? t.startDate,
    taskSource:
      t.taskSource === 'SELF_ASSIGNED' ? 'SELF_ASSIGNED' : 'ADMIN_ASSIGNED',
    completedAt:
      t.completedAt instanceof Date
        ? t.completedAt.toISOString()
        : t.completedAt ?? null,
    carriedForwardFromId: t.carriedForwardFromId ?? null,
    estimatedMinutes: t.estimatedMinutes ?? null,
    plannerNotes: t.plannerNotes ?? '',
    createdAt: t.createdAt,
    attachments: [],
    comments: [],
    history: [],
    attachmentCount: t._count.attachments,
    commentCount: t._count.comments,
    historyCount: t._count.history,
    detailsLoaded: !hasAnyNested,
  };
}

export function serializeTask(t: DbTaskWithRelations): Task {
  return {
    id: t.id,
    code: t.code,
    title: t.title,
    description: t.description,
    projectId: t.projectId,
    assignedById: t.assignedById,
    assigneeId: t.assigneeId,
    priority: t.priority as Priority,
    status: t.status as TaskStatus,
    startDate: t.startDate,
    dueDate: t.dueDate,
    plannedDate: t.plannedDate ?? t.startDate,
    taskSource: t.taskSource === 'SELF_ASSIGNED' ? 'SELF_ASSIGNED' : 'ADMIN_ASSIGNED',
    completedAt:
      t.completedAt instanceof Date
        ? t.completedAt.toISOString()
        : t.completedAt ?? null,
    carriedForwardFromId: t.carriedForwardFromId ?? null,
    estimatedMinutes: t.estimatedMinutes ?? null,
    plannerNotes: t.plannerNotes ?? '',
    createdAt: t.createdAt,
    attachmentCount: t.attachments.length,
    commentCount: t.comments.length,
    historyCount: t.history.length,
    detailsLoaded: true,
    attachments: t.attachments.map((a) => ({
      id: a.id,
      name: a.name,
      size: a.size,
      type: a.type,
      mimeType: a.mimeType ?? undefined,
      hasFile: Boolean(a.hasFile),
      uploadedAt: a.uploadedAt,
    })),
    comments: t.comments.map((c) => ({
      id: c.id,
      authorId: c.authorId,
      authorName: c.author?.name,
      authorRole: c.author?.role?.name,
      content: c.content,
      kind: (c.kind === 'admin_note' ? 'admin_note' : 'comment') as
        | 'comment'
        | 'admin_note',
      targetUserId: c.targetUserId ?? undefined,
      createdAt: c.createdAt,
      replies: c.replies.map((r) => ({
        id: r.id,
        authorId: r.authorId,
        authorName: r.author?.name,
        authorRole: r.author?.role?.name ?? 'MEMBER',
        content: r.content,
        createdAt: r.createdAt,
      })),
    })),
    history: t.history.map((h) => ({
      id: h.id,
      actorId: h.actorId,
      action: h.action,
      timestamp: h.timestamp,
    })),
  };
}
