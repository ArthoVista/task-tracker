import { cache } from 'react';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { recordPerfMetric } from '@/lib/perf';
import { getSessionFromCookies } from '@/lib/session';
import { LoginRole, PermissionKey, UserRole } from '@/types';

export class AuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
  }
}

export interface AuthUser {
  id: string;
  workspaceId: string;
  name: string;
  email: string;
  loginRole: LoginRole;
  roleTitle: string;
  roleId: string;
  roleName: UserRole;
  isAdmin: boolean;
  isSystemRole: boolean;
  departmentId: string;
  departmentName: string;
  teamId: string | null;
  managerId: string | null;
  teamLeadId: string | null;
  employeeCode: string | null;
  employmentType: string;
  phone: string;
  onboardingStatus: string;
  offboardedAt: Date | null;
  deletedAt: Date | null;
  tokenVersion: number;
  status: 'ACTIVE' | 'INACTIVE';
  availability: string;
  avatarColor: string;
  initials: string;
  location: string;
  joinedDate: string;
  createdAt?: Date;
  mustChangePassword?: boolean;
  bio: string;
  permissions: PermissionKey[];
  memberProjectIds: Set<string>;
  ownedProjectIds: Set<string>;
  assignedTaskProjectIds: Set<string>;
  directLeadReportIds: Set<string>;
  directManagerReportIds: Set<string>;
}

export interface ProjectScopeTarget {
  id: string;
  ownerId: string;
  departmentId: string;
  memberIds: string[];
}

export interface TaskScopeTarget {
  id: string;
  projectId: string;
  assigneeId: string;
  assignedById: string;
  taskSource?: string | null;
}

const AUTH_CACHE_TTL_MS = 5000;

const globalForAuthCache = globalThis as unknown as {
  __arthovistaAuthCache?: Map<string, { user: AuthUser; expiresAt: number }>;
};

function getAuthCache() {
  if (!globalForAuthCache.__arthovistaAuthCache) {
    globalForAuthCache.__arthovistaAuthCache = new Map();
  }
  return globalForAuthCache.__arthovistaAuthCache;
}

export function invalidateAuthCache(userId?: string): void {
  const cache = getAuthCache();
  if (userId) {
    cache.delete(userId);
  } else {
    cache.clear();
  }
}

export function invalidateAuthCacheForUsers(
  userIds: Iterable<string | null | undefined>
): void {
  const cache = getAuthCache();
  for (const userId of userIds) {
    if (userId) {
      cache.delete(userId);
    }
  }
}

export function setAuthCache(user: AuthUser): void {
  const authCache = getAuthCache();
  authCache.set(user.id, {
    user,
    expiresAt: Date.now() + AUTH_CACHE_TTL_MS,
  });
}

export const AUTH_USER_SELECT = {
  id: true,
  workspaceId: true,
  name: true,
  email: true,
  loginRole: true,
  roleTitle: true,
  roleId: true,
  departmentId: true,
  teamId: true,
  managerId: true,
  teamLeadId: true,
  employeeCode: true,
  employmentType: true,
  phone: true,
  onboardingStatus: true,
  offboardedAt: true,
  deletedAt: true,
  tokenVersion: true,
  status: true,
  availability: true,
  avatarColor: true,
  initials: true,
  location: true,
  joinedDate: true,
  createdAt: true,
  bio: true,
  role: {
    select: {
      name: true,
      isAdmin: true,
      isSystem: true,
      rolePermissions: {
        select: {
          permission: { select: { key: true } },
        },
      },
    },
  },
  department: { select: { name: true } },
} as const;

export type AuthUserDbRow = Prisma.UserGetPayload<{
  select: typeof AUTH_USER_SELECT;
}>;

export interface AuthScopeRelations {
  memberProjectIds: Set<string>;
  ownedProjectIds: Set<string>;
  assignedTaskProjectIds: Set<string>;
  directLeadReportIds: Set<string>;
  directManagerReportIds: Set<string>;
}

export function createEmptyAuthScopeRelations(): AuthScopeRelations {
  return {
    memberProjectIds: new Set<string>(),
    ownedProjectIds: new Set<string>(),
    assignedTaskProjectIds: new Set<string>(),
    directLeadReportIds: new Set<string>(),
    directManagerReportIds: new Set<string>(),
  };
}

const globalForAuthInFlight = globalThis as unknown as {
  __arthovistaAuthInFlight?: Map<string, Promise<AuthUser | null>>;
};

function getAuthInFlightMap() {
  if (!globalForAuthInFlight.__arthovistaAuthInFlight) {
    globalForAuthInFlight.__arthovistaAuthInFlight = new Map();
  }
  return globalForAuthInFlight.__arthovistaAuthInFlight;
}

export async function loadAuthScopeRelations(
  userId: string,
  isAdmin: boolean
): Promise<AuthScopeRelations> {
  if (isAdmin) {
    return createEmptyAuthScopeRelations();
  }

  const [row] = await prisma.$queryRaw<
    Array<{
      memberProjectIds: string[] | null;
      ownedProjectIds: string[] | null;
      assignedTaskProjectIds: string[] | null;
      directLeadReportIds: string[] | null;
      directManagerReportIds: string[] | null;
    }>
  >`
    SELECT
      COALESCE((SELECT ARRAY_AGG("projectId") FROM "ProjectMember" WHERE "userId" = ${userId}), ARRAY[]::text[]) AS "memberProjectIds",
      COALESCE((SELECT ARRAY_AGG("id") FROM "Project" WHERE "ownerId" = ${userId}), ARRAY[]::text[]) AS "ownedProjectIds",
      COALESCE((SELECT ARRAY_AGG(DISTINCT "projectId") FROM "Task" WHERE "assigneeId" = ${userId}), ARRAY[]::text[]) AS "assignedTaskProjectIds",
      COALESCE((SELECT ARRAY_AGG("id") FROM "User" WHERE "teamLeadId" = ${userId}), ARRAY[]::text[]) AS "directLeadReportIds",
      COALESCE((SELECT ARRAY_AGG("id") FROM "User" WHERE "managerId" = ${userId}), ARRAY[]::text[]) AS "directManagerReportIds"
  `;

  return {
    memberProjectIds: new Set(row?.memberProjectIds ?? []),
    ownedProjectIds: new Set(row?.ownedProjectIds ?? []),
    assignedTaskProjectIds: new Set(row?.assignedTaskProjectIds ?? []),
    directLeadReportIds: new Set(row?.directLeadReportIds ?? []),
    directManagerReportIds: new Set(row?.directManagerReportIds ?? []),
  };
}

export function hydrateAuthUserFromDbRow(
  user: Omit<AuthUserDbRow, 'createdAt'> & { createdAt?: Date; mustChangePassword?: boolean },
  scopes: AuthScopeRelations
): AuthUser {
  const isAdmin = user.role.isAdmin || user.role.name === 'ADMIN';
  const permissions = user.role.rolePermissions.map(
    (rp) => rp.permission.key as PermissionKey
  );

  return {
    id: user.id,
    workspaceId: user.workspaceId,
    name: user.name,
    email: user.email,
    loginRole: normalizeLoginRole(user.loginRole, user.department.name, isAdmin),
    roleTitle: user.roleTitle,
    roleId: user.roleId,
    roleName: user.role.name as UserRole,
    isAdmin,
    isSystemRole: user.role.isSystem,
    departmentId: user.departmentId,
    departmentName: user.department.name,
    teamId: user.teamId,
    managerId: user.managerId,
    teamLeadId: user.teamLeadId,
    employeeCode: user.employeeCode,
    employmentType: user.employmentType,
    phone: user.phone,
    onboardingStatus: user.onboardingStatus,
    offboardedAt: user.offboardedAt,
    deletedAt: user.deletedAt,
    tokenVersion: user.tokenVersion,
    status: user.status as 'ACTIVE' | 'INACTIVE',
    availability: user.availability,
    avatarColor: user.avatarColor,
    initials: user.initials,
    location: user.location,
    joinedDate: user.joinedDate,
    createdAt: user.createdAt,
    mustChangePassword: Boolean(user.mustChangePassword),
    bio: user.bio,
    permissions,
    ...scopes,
  };
}

interface ConsolidatedAuthUserRow {
  id: string;
  workspaceId: string;
  name: string;
  email: string;
  loginRole: string;
  roleTitle: string;
  roleId: string;
  roleName: string;
  roleIsAdmin: boolean;
  roleIsSystem: boolean;
  departmentId: string;
  departmentName: string;
  teamId: string | null;
  managerId: string | null;
  teamLeadId: string | null;
  employeeCode: string | null;
  employmentType: string;
  phone: string;
  onboardingStatus: string;
  offboardedAt: Date | string | null;
  deletedAt: Date | string | null;
  tokenVersion: number;
  status: string;
  availability: string;
  avatarColor: string;
  initials: string;
  location: string;
  joinedDate: string;
  createdAt: Date | string;
  mustChangePassword: boolean;
  bio: string;
  permissions: string[] | null;
  memberProjectIds: string[] | null;
  ownedProjectIds: string[] | null;
  assignedTaskProjectIds: string[] | null;
  directLeadReportIds: string[] | null;
  directManagerReportIds: string[] | null;
}

export async function loadAuthUserById(userId: string): Promise<AuthUser | null> {
  const start = performance.now();
  const cacheMap = getAuthCache();
  const cached = cacheMap.get(userId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }

  const inFlightMap = getAuthInFlightMap();
  const existingFlight = inFlightMap.get(userId);
  if (existingFlight) {
    return existingFlight;
  }

  const loadPromise = (async (): Promise<AuthUser | null> => {
    const queryStart = performance.now();
    const [row] = await prisma.$queryRaw<ConsolidatedAuthUserRow[]>`
      SELECT
        u."id",
        u."workspaceId",
        u."name",
        u."email",
        u."loginRole",
        u."roleTitle",
        u."roleId",
        r."name" AS "roleName",
        r."isAdmin" AS "roleIsAdmin",
        r."isSystem" AS "roleIsSystem",
        u."departmentId",
        d."name" AS "departmentName",
        u."teamId",
        u."managerId",
        u."teamLeadId",
        u."employeeCode",
        u."employmentType",
        u."phone",
        u."onboardingStatus",
        u."offboardedAt",
        u."deletedAt",
        u."tokenVersion",
        u."status",
        u."availability",
        u."avatarColor",
        u."initials",
        u."location",
        u."joinedDate",
        u."createdAt",
        u."bio",
        COALESCE((
          SELECT al."action" = 'AUTH_TEMP_PASSWORD_ISSUED'
          FROM "AuditLog" al
          WHERE al."targetType" = 'USER'
            AND al."targetId" = u."id"
            AND al."action" IN ('AUTH_TEMP_PASSWORD_ISSUED', 'AUTH_TEMP_PASSWORD_CHANGED')
          ORDER BY al."createdAt" DESC
          LIMIT 1
        ), false) AS "mustChangePassword",
        COALESCE(
          (
            SELECT ARRAY_AGG(p."key")
            FROM "RolePermission" rp
            JOIN "Permission" p ON p."id" = rp."permissionId"
            WHERE rp."roleId" = u."roleId"
          ),
          ARRAY[]::text[]
        ) AS "permissions",
        CASE WHEN (r."isAdmin" OR r."name" = 'ADMIN') THEN ARRAY[]::text[]
          ELSE COALESCE((SELECT ARRAY_AGG(pm."projectId") FROM "ProjectMember" pm WHERE pm."userId" = u."id"), ARRAY[]::text[])
        END AS "memberProjectIds",
        CASE WHEN (r."isAdmin" OR r."name" = 'ADMIN') THEN ARRAY[]::text[]
          ELSE COALESCE((SELECT ARRAY_AGG(pr."id") FROM "Project" pr WHERE pr."ownerId" = u."id"), ARRAY[]::text[])
        END AS "ownedProjectIds",
        CASE WHEN (r."isAdmin" OR r."name" = 'ADMIN') THEN ARRAY[]::text[]
          ELSE COALESCE((SELECT ARRAY_AGG(DISTINCT tk."projectId") FROM "Task" tk WHERE tk."assigneeId" = u."id"), ARRAY[]::text[])
        END AS "assignedTaskProjectIds",
        CASE WHEN (r."isAdmin" OR r."name" = 'ADMIN') THEN ARRAY[]::text[]
          ELSE COALESCE((SELECT ARRAY_AGG(tl."id") FROM "User" tl WHERE tl."teamLeadId" = u."id"), ARRAY[]::text[])
        END AS "directLeadReportIds",
        CASE WHEN (r."isAdmin" OR r."name" = 'ADMIN') THEN ARRAY[]::text[]
          ELSE COALESCE((SELECT ARRAY_AGG(mg."id") FROM "User" mg WHERE mg."managerId" = u."id"), ARRAY[]::text[])
        END AS "directManagerReportIds"
      FROM "User" u
      JOIN "Role" r ON r."id" = u."roleId"
      JOIN "Department" d ON d."id" = u."departmentId"
      WHERE u."id" = ${userId}
      LIMIT 1
    `;
    const queryDurationMs = performance.now() - queryStart;

    if (!row || row.status !== 'ACTIVE' || row.deletedAt !== null) {
      cacheMap.delete(userId);
      recordPerfMetric('auth:loadUserById', performance.now() - start, {
        category: 'auth',
        ok: false,
        breakdown: {
          queryCount: 1,
          queryDurationMs,
          cacheHit: false,
        },
      });
      return null;
    }

    const serStart = performance.now();
    const authUser = hydrateAuthUserFromDbRow(
      {
        id: row.id,
        workspaceId: row.workspaceId,
        name: row.name,
        email: row.email,
        loginRole: row.loginRole,
        roleTitle: row.roleTitle,
        roleId: row.roleId,
        departmentId: row.departmentId,
        teamId: row.teamId,
        managerId: row.managerId,
        teamLeadId: row.teamLeadId,
        employeeCode: row.employeeCode,
        employmentType: row.employmentType,
        phone: row.phone,
        onboardingStatus: row.onboardingStatus,
        offboardedAt:
          row.offboardedAt instanceof Date
            ? row.offboardedAt
            : row.offboardedAt
              ? new Date(row.offboardedAt)
              : null,
        deletedAt: null,
        tokenVersion: row.tokenVersion,
        status: row.status,
        availability: row.availability,
        avatarColor: row.avatarColor,
        initials: row.initials,
        location: row.location,
        joinedDate: row.joinedDate,
        createdAt:
          row.createdAt instanceof Date
            ? row.createdAt
            : new Date(row.createdAt),
        mustChangePassword: Boolean(row.mustChangePassword),
        bio: row.bio,
        role: {
          name: row.roleName,
          isAdmin: row.roleIsAdmin,
          isSystem: row.roleIsSystem,
          rolePermissions: (row.permissions ?? []).map((key) => ({
            permission: { key },
          })),
        },
        department: { name: row.departmentName },
      },
      {
        memberProjectIds: new Set(row.memberProjectIds ?? []),
        ownedProjectIds: new Set(row.ownedProjectIds ?? []),
        assignedTaskProjectIds: new Set(row.assignedTaskProjectIds ?? []),
        directLeadReportIds: new Set(row.directLeadReportIds ?? []),
        directManagerReportIds: new Set(row.directManagerReportIds ?? []),
      }
    );

    setAuthCache(authUser);
    const serializationDurationMs = performance.now() - serStart;
    recordPerfMetric('auth:loadUserById', performance.now() - start, {
      category: 'auth',
      ok: true,
      breakdown: {
        queryCount: 1,
        queryDurationMs,
        serializationDurationMs,
        cacheHit: false,
      },
    });
    return authUser;
  })();

  inFlightMap.set(userId, loadPromise);
  try {
    return await loadPromise;
  } finally {
    inFlightMap.delete(userId);
  }
}

export function isSessionStateValid(
  session: { userId: string; tokenVersion: number } | null | undefined,
  dbState:
    | { status: string; deletedAt: Date | null; tokenVersion: number }
    | null
    | undefined
): boolean {
  if (!session || !dbState) return false;
  if (dbState.status !== 'ACTIVE' || dbState.deletedAt !== null) return false;
  return dbState.tokenVersion === session.tokenVersion;
}

export const getAuthenticatedUser = cache(
  async (): Promise<AuthUser | null> => {
    const jwtStart = performance.now();
    const session = await getSessionFromCookies();
    const authVerificationDurationMs = performance.now() - jwtStart;
    if (!session) return null;

    const authCache = getAuthCache();
    const cached = authCache.get(session.userId);
    if (cached && cached.expiresAt > Date.now()) {
      if (!isSessionStateValid(session, cached.user)) {
        invalidateAuthCache(session.userId);
        return null;
      }

      recordPerfMetric(
        'auth:getAuthenticatedUser',
        authVerificationDurationMs,
        {
          category: 'auth',
          ok: true,
          breakdown: {
            authVerificationDurationMs,
            queryCount: 0,
            queryDurationMs: 0,
            cacheHit: true,
          },
        }
      );
      return cached.user;
    }

    // Cache miss or tokenVersion bump: single-query loadAuthUserById
    const fresh = await loadAuthUserById(session.userId);
    if (!fresh || !isSessionStateValid(session, fresh)) {
      invalidateAuthCache(session.userId);
      return null;
    }

    return fresh;
  }
);

export function hasPermission(
  user: Pick<AuthUser, 'isAdmin' | 'roleName' | 'permissions'>,
  permission: PermissionKey
): boolean {
  // HR permissions are explicit dynamic RBAC assignments — never auto-granted
  // to all admins or all employees by default.
  if (permission.startsWith('hr.')) {
    return user.permissions.includes(permission);
  }
  if (user.isAdmin || user.roleName === 'ADMIN') return true;
  return user.permissions.includes(permission);
}

export function hasAnyPermission(
  user: Pick<AuthUser, 'isAdmin' | 'roleName' | 'permissions'>,
  permissions: PermissionKey[]
): boolean {
  return permissions.some((p) => hasPermission(user, p));
}

export function hasRole(
  user: Pick<AuthUser, 'roleName'>,
  roleOrRoles: UserRole | UserRole[]
): boolean {
  if (Array.isArray(roleOrRoles)) {
    return roleOrRoles.includes(user.roleName);
  }
  return user.roleName === roleOrRoles;
}

export function canAccessProject(
  user: AuthUser,
  project: ProjectScopeTarget
): boolean {
  if (user.isAdmin || user.roleName === 'ADMIN') {
    return true;
  }

  if (!hasPermission(user, 'projects.view')) {
    return false;
  }

  const isMember =
    project.ownerId === user.id || project.memberIds.includes(user.id);

  if (user.roleName === 'VIEWER') {
    // Viewer strictly requires explicit project membership
    return project.memberIds.includes(user.id);
  }

  if (user.roleName === 'MANAGER') {
    return isMember || project.departmentId === user.departmentId;
  }

  if (user.roleName === 'TEAM_LEAD') {
    return isMember;
  }

  if (user.roleName === 'EMPLOYEE') {
    return isMember || user.assignedTaskProjectIds.has(project.id);
  }

  // Custom roles: authorized project membership or same department if granted project permissions
  return isMember;
}

export function canAccessTask(
  user: AuthUser,
  task: TaskScopeTarget,
  project?: ProjectScopeTarget
): boolean {
  if (user.isAdmin || user.roleName === 'ADMIN') {
    return true;
  }

  if (!hasPermission(user, 'tasks.view')) {
    return false;
  }

  if (user.roleName === 'VIEWER') {
    if (!project) return user.memberProjectIds.has(task.projectId);
    return project.memberIds.includes(user.id);
  }

  if (user.roleName === 'EMPLOYEE') {
    // Employees cannot access other employees' private tasks
    return task.assigneeId === user.id || task.assignedById === user.id;
  }

  if (user.roleName === 'TEAM_LEAD') {
    const projectAllowed = project
      ? canAccessProject(user, project)
      : user.memberProjectIds.has(task.projectId) ||
        user.ownedProjectIds.has(task.projectId);
    return (
      projectAllowed ||
      task.assigneeId === user.id ||
      task.assignedById === user.id ||
      user.directLeadReportIds.has(task.assigneeId)
    );
  }

  if (user.roleName === 'MANAGER') {
    const projectAllowed = project
      ? canAccessProject(user, project)
      : user.memberProjectIds.has(task.projectId) ||
        user.ownedProjectIds.has(task.projectId);
    return (
      projectAllowed ||
      task.assigneeId === user.id ||
      task.assignedById === user.id ||
      user.directManagerReportIds.has(task.assigneeId)
    );
  }

  // Custom role
  const memberOfProject = project
    ? project.ownerId === user.id || project.memberIds.includes(user.id)
    : user.memberProjectIds.has(task.projectId) ||
      user.ownedProjectIds.has(task.projectId);
  return (
    memberOfProject ||
    task.assigneeId === user.id ||
    task.assignedById === user.id
  );
}

/** Returns true when a task was created by and assigned to the same user. */
export function isSelfAssignedTask(
  task: Pick<TaskScopeTarget, 'assigneeId' | 'assignedById' | 'taskSource'>,
  userId: string
): boolean {
  if (task.taskSource === 'ADMIN_ASSIGNED') return false;
  return task.assignedById === userId && task.assigneeId === userId;
}

/** Employees can create self-assigned daily tasks; Viewer accounts remain read-only. */
export function canCreateSelfAssignedTask(user: AuthUser): boolean {
  if (user.roleName === 'VIEWER') return false;
  if (hasPermission(user, 'tasks.create')) return true;
  return user.roleName === 'EMPLOYEE' && hasPermission(user, 'tasks.view');
}

/**
 * Editing task details (title, priority, due date, etc.) is permitted for roles
 * with `tasks.edit`, EXCEPT Employee accounts can only edit tasks they created
 * for themselves — Admin/Manager-assigned task details remain locked.
 */
export function canEditTaskDetails(
  user: AuthUser,
  task: TaskScopeTarget,
  project?: ProjectScopeTarget
): boolean {
  if (!canAccessTask(user, task, project)) return false;
  if (user.roleName === 'VIEWER') return false;
  if (user.isAdmin || user.roleName === 'ADMIN') return true;
  if (user.roleName === 'EMPLOYEE') {
    return isSelfAssignedTask(task, user.id);
  }
  return hasPermission(user, 'tasks.edit') || isSelfAssignedTask(task, user.id);
}

/** Same ownership boundary applies cleanly for task deletion. */
export function canDeleteOwnedTask(
  user: AuthUser,
  task: TaskScopeTarget,
  project?: ProjectScopeTarget
): boolean {
  if (!canAccessTask(user, task, project)) return false;
  if (user.roleName === 'VIEWER') return false;
  if (user.isAdmin || user.roleName === 'ADMIN') return true;
  if (user.roleName === 'EMPLOYEE') {
    return isSelfAssignedTask(task, user.id);
  }
  return hasPermission(user, 'tasks.delete') || isSelfAssignedTask(task, user.id);
}

/**
 * Translates project authorization rules into a Prisma `where` clause so
 * unauthorized organization projects are excluded directly in SQL.
 */
export function buildProjectScopeWhere(user: AuthUser): Prisma.ProjectWhereInput {
  if (user.isAdmin || user.roleName === 'ADMIN') return {};

  const conditions: Prisma.ProjectWhereInput[] = [
    { ownerId: user.id },
    { members: { some: { userId: user.id } } },
  ];

  if (user.roleName === 'MANAGER') {
    conditions.push({ departmentId: user.departmentId });
  }
  if (user.roleName === 'EMPLOYEE' && user.assignedTaskProjectIds.size > 0) {
    conditions.push({ id: { in: Array.from(user.assignedTaskProjectIds) } });
  }

  return { OR: conditions };
}

/**
 * Translates task authorization rules into a Prisma `where` clause so
 * unauthorized tasks and nested attachments/comments are never hydrated from DB.
 */
export function buildTaskScopeWhere(user: AuthUser): Prisma.TaskWhereInput {
  if (user.isAdmin || user.roleName === 'ADMIN') return {};
  if (!hasPermission(user, 'tasks.view')) {
    return { id: '__unauthorized__' };
  }

  if (user.roleName === 'VIEWER') {
    return { project: { members: { some: { userId: user.id } } } };
  }

  if (user.roleName === 'EMPLOYEE') {
    return {
      OR: [{ assigneeId: user.id }, { assignedById: user.id }],
    };
  }

  const conditions: Prisma.TaskWhereInput[] = [
    { assigneeId: user.id },
    { assignedById: user.id },
    { project: { ownerId: user.id } },
    { project: { members: { some: { userId: user.id } } } },
  ];

  if (user.roleName === 'TEAM_LEAD' && user.directLeadReportIds.size > 0) {
    conditions.push({
      assigneeId: { in: Array.from(user.directLeadReportIds) },
    });
  } else if (user.roleName === 'MANAGER') {
    if (user.directManagerReportIds.size > 0) {
      conditions.push({
        assigneeId: { in: Array.from(user.directManagerReportIds) },
      });
    }
    conditions.push({ project: { departmentId: user.departmentId } });
  }

  return { OR: conditions };
}

export async function requireAuth(): Promise<AuthUser> {
  const user = await getAuthenticatedUser();
  if (!user) {
    throw new AuthError('Authentication required.', 401);
  }
  return user;
}

export async function requirePermission(
  permission: PermissionKey | PermissionKey[]
): Promise<AuthUser> {
  const user = await requireAuth();
  if (user.mustChangePassword) {
    throw new AuthError(
      'Temporary password change required before accessing workspace actions.',
      403
    );
  }
  const allowed = Array.isArray(permission)
    ? hasAnyPermission(user, permission)
    : hasPermission(user, permission);
  if (!allowed) {
    throw new AuthError(
      `Forbidden: missing required permission (${Array.isArray(permission) ? permission.join(' or ') : permission}).`,
      403
    );
  }
  return user;
}

export async function requireAdmin(): Promise<AuthUser> {
  const user = await requireAuth();
  if (user.mustChangePassword) {
    throw new AuthError(
      'Temporary password change required before accessing admin actions.',
      403
    );
  }
  if (!user.isAdmin && user.roleName !== 'ADMIN') {
    throw new AuthError('Forbidden: ADMIN authority required.', 403);
  }
  return user;
}

const VALID_LOGIN_ROLES = new Set<LoginRole>([
  'Admin',
  'IT',
  'Marketing',
  'Operation',
  'Backend',
  'Finance',
  'HR',
  'Other',
]);

export function normalizeLoginRole(
  rawLoginRole?: string | null,
  departmentName?: string | null,
  isAdmin?: boolean
): LoginRole {
  if (
    rawLoginRole &&
    VALID_LOGIN_ROLES.has(rawLoginRole as LoginRole) &&
    (rawLoginRole !== 'Admin' || Boolean(isAdmin))
  ) {
    return rawLoginRole as LoginRole;
  }
  if (isAdmin || (departmentName === 'Admin' && Boolean(isAdmin))) return 'Admin';
  if (
    departmentName &&
    departmentName !== 'Admin' &&
    VALID_LOGIN_ROLES.has(departmentName as LoginRole)
  ) {
    return departmentName as LoginRole;
  }
  return 'IT';
}

export function isUserAssignable(
  target:
    | { id: string; status: string; deletedAt?: Date | null }
    | null
    | undefined
): boolean {
  if (!target) return false;
  return target.status === 'ACTIVE' && (target.deletedAt ?? null) === null;
}

export function getActionErrorMessage(err: unknown, fallback = 'Operation failed.'): string {
  if (err instanceof AuthError) {
    return err.message;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}
