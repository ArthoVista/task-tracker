import { randomBytes } from 'node:crypto';
import { hashPassword } from '@/lib/password';
import { invalidateAuthCache, normalizeLoginRole, type AuthUser } from '@/lib/rbac';
import { serializeUser } from '@/lib/serializers';
import { recordAuditLog } from '@/lib/audit';
import { runAfterResponseSafely } from '@/lib/server-after';
import { NotificationDispatcherService } from '@/features/notifications/services';
import {
  computeInitials,
  pickAvatarColor,
  todayYmdLocal,
} from '@/lib/domain-helpers';
import type {
  ActionResult,
  AvailabilityStatus,
  DepartmentName,
  EmploymentType,
  LoginRole,
  OnboardingStatus,
  TeamMember,
  UserRole,
  UserStatus,
} from '@/types';
import {
  getEmployeeDependencySummary,
  queryEmployeesPaginated,
} from '@/features/hr/services/employee-directory.service';
import { softDeleteEmployee } from '@/features/hr/services/employee-lifecycle.service';
import {
  ensureDefaultOnboardingTemplates,
  initiateOnboardingInsideTransaction,
} from '@/features/hr/services/onboarding.service';
import type {
  HrEmployeeDTO,
  HrEmployeeDependencySummaryDTO,
  PaginatedResult,
} from '@/features/hr/types';
import {
  createTeamMemberSchema,
  deleteTeamMemberOptionsSchema,
  resetEmployeePasswordSchema,
  teamUserIdSchema,
  updateTeamMemberSchema,
  usersDirectoryQuerySchema,
} from '../schemas/team.schemas';
import {
  countActiveAdminsInWorkspace,
  createTeamUserRecord,
  findActiveUsersByIdsInWorkspace,
  findDepartmentForTeamAssignment,
  findEmployeeCodeConflict,
  findTeamByIdForAssignment,
  findTeamRoleByIdOrName,
  findTeamUserById,
  findTeamUserIdByEmail,
  resetTeamUserPasswordRecord,
  runTeamTransaction,
  updateTeamUserRecord,
} from '../repositories/team.repository';

function isAdminActor(actor: AuthUser): boolean {
  return Boolean(actor.isAdmin || actor.roleName === 'ADMIN');
}

function generateStrongTemporaryPassword(length = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*';
  const all = upper + lower + digits + symbols;
  const pick = (charset: string, byte: number) => charset[byte % charset.length]!;
  const bytes = randomBytes(Math.max(length, 12) + 8);
  const chars = [
    pick(upper, bytes[0]!),
    pick(lower, bytes[1]!),
    pick(digits, bytes[2]!),
    pick(symbols, bytes[3]!),
  ];
  for (let i = 4; i < Math.max(length, 12); i++) {
    chars.push(pick(all, bytes[i]!));
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[i]! % (i + 1);
    const tmp = chars[i]!;
    chars[i] = chars[j]!;
    chars[j] = tmp;
  }
  return chars.join('');
}

export interface CreateTeamMemberInputData {
  name: string;
  email: string;
  password?: string;
  autoGeneratePassword?: boolean;
  requirePasswordChange?: boolean;
  roleTitle: string;
  systemRole?: UserRole;
  roleId?: string;
  department?: DepartmentName;
  departmentId?: string;
  loginRole?: LoginRole;
  availability?: AvailabilityStatus;
  location?: string;
  bio?: string;
  teamId?: string | null;
  managerId?: string | null;
  teamLeadId?: string | null;
  employeeCode?: string | null;
  employmentType?: EmploymentType;
  phone?: string;
  onboardingStatus?: OnboardingStatus;
  onboardingTemplateId?: string | null;
  joiningDate?: string;
}

export async function createEmployeeWithCredentialsService(
  actor: AuthUser,
  input: CreateTeamMemberInputData
): Promise<ActionResult<{ user: TeamMember; temporaryPassword?: string }>> {
  if (!isAdminActor(actor)) {
    return {
      ok: false,
      error: 'Forbidden: only Admin users can create employee accounts.',
    };
  }

  const parsed = createTeamMemberSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error:
        parsed.error.issues[0]?.message ??
        'Name, email, and role title are required.',
    };
  }

  const data = parsed.data;
  const email = data.email.toLowerCase();
  const roleLookup = data.roleId || data.systemRole || 'EMPLOYEE';
  const normalizedEmployeeCode = data.employeeCode?.trim()
    ? data.employeeCode.trim().toUpperCase()
    : null;
  const supervisorIds = Array.from(
    new Set(
      [data.managerId, data.teamLeadId].filter(
        (id): id is string => Boolean(id && id.length > 0)
      )
    )
  );

  // Run independent validation lookups in parallel
  const [existingEmail, targetRole, dept, codeExists, team, activeSupervisors] =
    await Promise.all([
      findTeamUserIdByEmail(email),
      findTeamRoleByIdOrName(roleLookup),
      findDepartmentForTeamAssignment(
        data.departmentId,
        data.department || actor.departmentName || 'IT'
      ),
      normalizedEmployeeCode
        ? findEmployeeCodeConflict(actor.workspaceId, normalizedEmployeeCode)
        : Promise.resolve(null),
      data.teamId
        ? findTeamByIdForAssignment(data.teamId)
        : Promise.resolve(null),
      findActiveUsersByIdsInWorkspace(actor.workspaceId, supervisorIds),
    ]);

  if (existingEmail) {
    return { ok: false, error: 'A user with this email already exists.' };
  }
  if (!targetRole) {
    return { ok: false, error: `Role "${roleLookup}" not found.` };
  }

  const grantsAdminAuthority =
    targetRole.isAdmin ||
    targetRole.name === 'ADMIN' ||
    targetRole.rolePermissions.some((rp) => rp.permission.isAdminOnly);

  if (grantsAdminAuthority && !actor.isAdmin) {
    return {
      ok: false,
      error:
        'Forbidden: only Admin users can assign ADMIN or privileged roles.',
    };
  }

  if (!dept || dept.workspaceId !== actor.workspaceId) {
    return { ok: false, error: 'Department not found.' };
  }
  if (!dept.isActive) {
    return {
      ok: false,
      error: 'Cannot assign new users to an inactive department.',
    };
  }
  if (codeExists) {
    return {
      ok: false,
      error: `Employee code "${normalizedEmployeeCode}" already exists.`,
    };
  }
  if (data.teamId) {
    if (!team || team.workspaceId !== actor.workspaceId || !team.isActive) {
      return { ok: false, error: 'Selected team must exist and be active.' };
    }
    if (team.departmentId !== dept.id) {
      return {
        ok: false,
        error: 'Selected team does not belong to the chosen department.',
      };
    }
  }

  const supervisorSet = new Set(activeSupervisors.map((u) => u.id));
  if (data.managerId && !supervisorSet.has(data.managerId)) {
    return {
      ok: false,
      error: 'Selected manager must be an active user in this workspace.',
    };
  }
  if (data.teamLeadId && !supervisorSet.has(data.teamLeadId)) {
    return {
      ok: false,
      error: 'Selected team lead must be an active user in this workspace.',
    };
  }

  const loginRole = normalizeLoginRole(
    data.loginRole,
    dept.name,
    targetRole.isAdmin || targetRole.name === 'ADMIN'
  );

  const hasManualPassword = Boolean(data.password && data.password.length >= 6);
  const useGeneratedPassword = Boolean(data.autoGeneratePassword) || !hasManualPassword;
  const initialPassword = useGeneratedPassword
    ? generateStrongTemporaryPassword()
    : data.password!;
  const requireTempPasswordChange = useGeneratedPassword
    ? data.requirePasswordChange !== false
    : Boolean(data.requirePasswordChange);

  const requestedTemplateId = data.onboardingTemplateId?.trim() || null;
  if (requestedTemplateId) {
    const canAssignOnboarding =
      actor.isAdmin ||
      actor.roleName === 'ADMIN' ||
      actor.permissions.includes('hr.onboarding.assign') ||
      actor.permissions.includes('hr.onboarding.manage');
    if (!canAssignOnboarding) {
      return {
        ok: false,
        error:
          'Forbidden: missing hr.onboarding.assign or hr.onboarding.manage permission to assign an onboarding template.',
      };
    }
    await ensureDefaultOnboardingTemplates(actor.workspaceId, actor.id);
  }

  const joinedDateYmd = data.joiningDate?.trim() || todayYmdLocal();

  const created = await runTeamTransaction(async (tx) => {
    const createdUser = await createTeamUserRecord(
      {
        workspaceId: actor.workspaceId,
        name: data.name,
        email,
        passwordHash: hashPassword(initialPassword),
        loginRole,
        roleTitle: data.roleTitle,
        roleId: targetRole.id,
        departmentId: dept.id,
        teamId: data.teamId ?? null,
        managerId: data.managerId ?? null,
        teamLeadId: data.teamLeadId ?? null,
        employeeCode: normalizedEmployeeCode,
        employmentType: data.employmentType ?? 'FULL_TIME',
        phone: data.phone ?? '',
        onboardingStatus:
          data.onboardingStatus === 'IN_PROGRESS' ||
          data.onboardingStatus === 'ON_HOLD'
            ? data.onboardingStatus
            : 'NOT_STARTED',
        status: 'ACTIVE',
        availability: data.availability || 'Available',
        avatarColor: pickAvatarColor(email),
        initials: computeInitials(data.name),
        location: data.location || 'Remote',
        joinedDate: joinedDateYmd,
        bio: data.bio || `${data.roleTitle} in ${dept.name}.`,
      },
      tx
    );

    if (requestedTemplateId) {
      await initiateOnboardingInsideTransaction(tx, {
        workspaceId: actor.workspaceId,
        actor,
        employeeId: createdUser.id,
        templateId: requestedTemplateId,
        joiningDate: joinedDateYmd,
        managerId: createdUser.managerId,
      });
      const refreshed = await findTeamUserById(createdUser.id, tx);
      if (refreshed) return refreshed;
    }

    return createdUser;
  });

  await runAfterResponseSafely('team:createMember:postWrite', async () => {
    const audits: Promise<unknown>[] = [
      recordAuditLog({
        actor,
        action: 'USER_CREATED',
        targetType: 'USER',
        targetId: created.id,
        targetLabel: `${created.name} (${created.email})`,
        metadata: {
          role: targetRole.name,
          department: dept.name,
          loginRole,
          temporaryPasswordIssued: requireTempPasswordChange,
        },
      }),
    ];

    if (requireTempPasswordChange) {
      audits.push(
        recordAuditLog({
          actor,
          action: 'AUTH_TEMP_PASSWORD_ISSUED',
          targetType: 'USER',
          targetId: created.id,
          targetLabel: `${created.name} (${created.email})`,
          metadata: {
            reason: 'ADMIN_ACCOUNT_CREATED',
            generated: useGeneratedPassword,
          },
        })
      );
    }

    await Promise.all(audits);
  });

  return {
    ok: true,
    data: {
      user: {
        ...serializeUser(created),
        mustChangePassword: requireTempPasswordChange,
      },
      ...(useGeneratedPassword || requireTempPasswordChange
        ? { temporaryPassword: initialPassword }
        : {}),
    },
  };
}

export async function createTeamMemberService(
  actor: AuthUser,
  input: CreateTeamMemberInputData
): Promise<ActionResult<TeamMember>> {
  const result = await createEmployeeWithCredentialsService(actor, input);
  if (!result.ok) return result;
  return { ok: true, data: result.data.user };
}

export async function updateTeamMemberService(
  actor: AuthUser,
  userId: string,
  updates: Partial<{
    name: string;
    email: string;
    password: string;
    requirePasswordChange: boolean;
    roleTitle: string;
    systemRole: UserRole;
    roleId: string;
    department: DepartmentName;
    departmentId: string;
    loginRole: LoginRole;
    status: UserStatus;
    availability: AvailabilityStatus;
    location: string;
    bio: string;
    initials: string;
    teamId: string | null;
    managerId: string | null;
    teamLeadId: string | null;
    employeeCode: string | null;
    employmentType: EmploymentType;
    phone: string;
    onboardingStatus: OnboardingStatus;
  }>
): Promise<ActionResult<TeamMember>> {
  if (!isAdminActor(actor)) {
    return {
      ok: false,
      error: 'Forbidden: only Admin users can modify employee accounts.',
    };
  }

  const parsedId = teamUserIdSchema.safeParse(userId);
  const parsedUpdates = updateTeamMemberSchema.safeParse(updates);
  if (!parsedId.success || !parsedUpdates.success) {
    return {
      ok: false,
      error:
        parsedId.error?.issues[0]?.message ??
        parsedUpdates.error?.issues[0]?.message ??
        'Invalid team member update.',
    };
  }

  const safeUserId = parsedId.data;
  const safeUpdates = parsedUpdates.data;

  const existing = await findTeamUserById(safeUserId);
  if (!existing || existing.workspaceId !== actor.workspaceId) {
    return { ok: false, error: 'Team member not found.' };
  }
  if (existing.deletedAt !== null) {
    return {
      ok: false,
      error: 'Soft-deleted accounts cannot be edited until restored in HR.',
    };
  }

  const existingIsAdmin =
    existing.role.isAdmin || existing.role.name === 'ADMIN';
  if (existingIsAdmin && !actor.isAdmin) {
    return {
      ok: false,
      error:
        'Forbidden: ADMIN accounts cannot be modified or deactivated by non-ADMIN roles.',
    };
  }
  if (safeUpdates.status === 'INACTIVE' && existing.id === actor.id) {
    return { ok: false, error: 'You cannot deactivate your own active session.' };
  }

  const requestedRoleKey = safeUpdates.roleId ?? safeUpdates.systemRole;
  const normalizedEmployeeCode =
    safeUpdates.employeeCode === undefined
      ? undefined
      : safeUpdates.employeeCode?.trim()
        ? safeUpdates.employeeCode.trim().toUpperCase()
        : null;
  const supervisorIds = Array.from(
    new Set(
      [safeUpdates.managerId, safeUpdates.teamLeadId].filter(
        (id): id is string => Boolean(id && id.length > 0)
      )
    )
  );
  const nextEmail = safeUpdates.email?.trim().toLowerCase();

  const [nextRole, dept, targetTeam, dupCode, dupEmail, activeSupervisors] =
    await Promise.all([
      requestedRoleKey
        ? findTeamRoleByIdOrName(requestedRoleKey)
        : Promise.resolve(null),
      safeUpdates.departmentId || safeUpdates.department
        ? findDepartmentForTeamAssignment(
            safeUpdates.departmentId,
            safeUpdates.department
          )
        : Promise.resolve(null),
      safeUpdates.teamId
        ? findTeamByIdForAssignment(safeUpdates.teamId)
        : Promise.resolve(null),
      normalizedEmployeeCode
        ? findEmployeeCodeConflict(
            actor.workspaceId,
            normalizedEmployeeCode,
            existing.id
          )
        : Promise.resolve(null),
      nextEmail && nextEmail !== existing.email
        ? findTeamUserIdByEmail(nextEmail, existing.id)
        : Promise.resolve(null),
      findActiveUsersByIdsInWorkspace(actor.workspaceId, supervisorIds),
    ]);

  if (dupEmail) {
    return { ok: false, error: 'A user with this email already exists.' };
  }

  let nextRoleId = existing.roleId;
  let nextRoleName = existing.role.name;
  let nextRoleIsAdmin = existingIsAdmin;

  if (requestedRoleKey) {
    if (!nextRole) {
      return { ok: false, error: `Role "${requestedRoleKey}" not found.` };
    }
    if (nextRole.id !== existing.roleId) {
      if (!actor.isAdmin) {
        return {
          ok: false,
          error: 'Forbidden: only Admin can reassign user roles.',
        };
      }
      nextRoleId = nextRole.id;
      nextRoleName = nextRole.name;
      nextRoleIsAdmin = nextRole.isAdmin || nextRole.name === 'ADMIN';
    }
  }

  if (
    existingIsAdmin &&
    ((nextRoleId !== existing.roleId && !nextRoleIsAdmin) ||
      safeUpdates.status === 'INACTIVE')
  ) {
    const activeAdminsCount = await countActiveAdminsInWorkspace(
      actor.workspaceId
    );
    if (activeAdminsCount <= 1) {
      return {
        ok: false,
        error: 'Cannot demote or deactivate the last active ADMIN account.',
      };
    }
  }

  let nextDepartmentId = existing.departmentId;
  let nextDepartmentName = existing.department.name;
  if (safeUpdates.departmentId || safeUpdates.department) {
    if (!dept || dept.workspaceId !== actor.workspaceId) {
      return { ok: false, error: 'Department not found.' };
    }
    if (!dept.isActive && dept.id !== existing.departmentId) {
      return {
        ok: false,
        error: 'Cannot reassign users to an inactive department.',
      };
    }
    nextDepartmentId = dept.id;
    nextDepartmentName = dept.name;
  }

  if (safeUpdates.teamId) {
    if (
      !targetTeam ||
      targetTeam.workspaceId !== actor.workspaceId ||
      !targetTeam.isActive
    ) {
      return { ok: false, error: 'Selected team must exist and be active.' };
    }
    if (targetTeam.departmentId !== nextDepartmentId) {
      return {
        ok: false,
        error: 'Selected team does not belong to the employee’s department.',
      };
    }
  }

  if (dupCode) {
    return {
      ok: false,
      error: `Employee code "${normalizedEmployeeCode}" is already in use.`,
    };
  }

  const supervisorSet = new Set(activeSupervisors.map((u) => u.id));
  if (safeUpdates.managerId) {
    if (
      safeUpdates.managerId === existing.id ||
      !supervisorSet.has(safeUpdates.managerId)
    ) {
      return {
        ok: false,
        error: 'Manager must be another active user in this workspace.',
      };
    }
  }
  if (safeUpdates.teamLeadId) {
    if (
      safeUpdates.teamLeadId === existing.id ||
      !supervisorSet.has(safeUpdates.teamLeadId)
    ) {
      return {
        ok: false,
        error: 'Team lead must be another active user in this workspace.',
      };
    }
  }

  const nextName = safeUpdates.name?.trim() ?? existing.name;
  const resolvedEmail = nextEmail ?? existing.email;
  const nextLoginRole = normalizeLoginRole(
    safeUpdates.loginRole ??
      (safeUpdates.department ? undefined : existing.loginRole),
    nextDepartmentName,
    nextRoleIsAdmin
  );

  const passwordReset = Boolean(
    safeUpdates.password && safeUpdates.password.length >= 6
  );
  const shouldRevokeSessions =
    safeUpdates.status === 'INACTIVE' ||
    nextRoleId !== existing.roleId ||
    passwordReset;

  const updated = await updateTeamUserRecord(safeUserId, {
    ...(safeUpdates.name !== undefined && {
      name: nextName,
      initials: safeUpdates.initials || computeInitials(nextName),
    }),
    ...(safeUpdates.email !== undefined && { email: resolvedEmail }),
    ...(passwordReset && {
      passwordHash: hashPassword(safeUpdates.password!),
    }),
    ...(safeUpdates.roleTitle !== undefined && {
      roleTitle: safeUpdates.roleTitle,
    }),
    ...(nextRoleId !== existing.roleId && { roleId: nextRoleId }),
    ...(nextDepartmentId !== existing.departmentId && {
      departmentId: nextDepartmentId,
    }),
    loginRole: nextLoginRole,
    ...(safeUpdates.status !== undefined && { status: safeUpdates.status }),
    ...(safeUpdates.availability !== undefined && {
      availability: safeUpdates.availability,
    }),
    ...(safeUpdates.location !== undefined && {
      location: safeUpdates.location,
    }),
    ...(safeUpdates.bio !== undefined && { bio: safeUpdates.bio }),
    ...(safeUpdates.teamId !== undefined && { teamId: safeUpdates.teamId }),
    ...(safeUpdates.managerId !== undefined && {
      managerId: safeUpdates.managerId,
    }),
    ...(safeUpdates.teamLeadId !== undefined && {
      teamLeadId: safeUpdates.teamLeadId,
    }),
    ...(normalizedEmployeeCode !== undefined && {
      employeeCode: normalizedEmployeeCode,
    }),
    ...(safeUpdates.employmentType !== undefined && {
      employmentType: safeUpdates.employmentType,
    }),
    ...(safeUpdates.phone !== undefined && { phone: safeUpdates.phone }),
    ...(safeUpdates.onboardingStatus !== undefined && {
      onboardingStatus: safeUpdates.onboardingStatus,
    }),
    ...(shouldRevokeSessions && { tokenVersion: { increment: 1 } }),
  });

  const roleChanged = nextRoleId !== existing.roleId;
  const statusChanged =
    safeUpdates.status !== undefined && safeUpdates.status !== existing.status;

  if (roleChanged || statusChanged || shouldRevokeSessions) {
    invalidateAuthCache(updated.id);
  }

  await runAfterResponseSafely('team:updateMember:postWrite', async () => {
    const notifications: Promise<unknown>[] = [];
    if (roleChanged || statusChanged || passwordReset) {
      const changeSummary = roleChanged
        ? `Role updated from ${existing.role.name} to ${nextRoleName}.`
        : statusChanged
          ? `Account status changed from ${existing.status} to ${updated.status}.`
          : 'An administrator reset your workspace password.';
      notifications.push(
        NotificationDispatcherService.dispatch({
          workspaceId: actor.workspaceId,
          recipientIds: [updated.id],
          actorId: actor.id,
          category: 'SECURITY',
          eventType: 'SECURITY_USER_ROLE_OR_STATUS_CHANGED',
          severity: passwordReset || statusChanged ? 'WARNING' : 'INFO',
          title: 'Account security settings updated',
          message: `${actor.name}: ${changeSummary}`,
          link: '/dashboard/profile',
          targetId: updated.id,
          targetType: 'user_security',
          excludeActor: false,
        })
      );
    }

    const audits: Promise<unknown>[] = [
      recordAuditLog({
        actor,
        action: roleChanged
          ? 'USER_ROLE_CHANGED'
          : statusChanged
          ? updated.status === 'ACTIVE'
            ? 'USER_ACTIVATED'
            : 'USER_DEACTIVATED'
          : passwordReset
          ? 'USER_PASSWORD_RESET'
          : 'USER_UPDATED',
        targetType: 'USER',
        targetId: updated.id,
        targetLabel: `${updated.name} (${updated.email})`,
        metadata: roleChanged
          ? { previousRole: existing.role.name, newRole: nextRoleName }
          : statusChanged
          ? { previousStatus: existing.status, newStatus: updated.status }
          : passwordReset
          ? { reason: 'ADMIN_PASSWORD_RESET', temporary: Boolean(safeUpdates.requirePasswordChange) }
          : {},
      }),
    ];

    if (passwordReset && (roleChanged || statusChanged)) {
      audits.push(
        recordAuditLog({
          actor,
          action: 'USER_PASSWORD_RESET',
          targetType: 'USER',
          targetId: updated.id,
          targetLabel: `${updated.name} (${updated.email})`,
          metadata: {
            reason: 'ADMIN_PASSWORD_RESET',
            temporary: Boolean(safeUpdates.requirePasswordChange),
          },
        })
      );
    }

    if (passwordReset && safeUpdates.requirePasswordChange) {
      audits.push(
        recordAuditLog({
          actor,
          action: 'AUTH_TEMP_PASSWORD_ISSUED',
          targetType: 'USER',
          targetId: updated.id,
          targetLabel: `${updated.name} (${updated.email})`,
          metadata: { reason: 'ADMIN_PASSWORD_RESET', generated: false },
        })
      );
    }

    await Promise.all([...notifications, ...audits]);
  });

  return {
    ok: true,
    data: {
      ...serializeUser(updated),
      ...(passwordReset && safeUpdates.requirePasswordChange
        ? { mustChangePassword: true }
        : {}),
    },
  };
}

export async function resetEmployeePasswordService(
  actor: AuthUser,
  userId: string,
  input: {
    password?: string;
    autoGenerate?: boolean;
    requirePasswordChange?: boolean;
  }
): Promise<ActionResult<{ user: TeamMember; temporaryPassword?: string }>> {
  if (!isAdminActor(actor)) {
    return {
      ok: false,
      error: 'Forbidden: only Admin users can reset employee passwords.',
    };
  }

  const parsedId = teamUserIdSchema.safeParse(userId);
  const parsedBody = resetEmployeePasswordSchema.safeParse(input);
  if (!parsedId.success || !parsedBody.success) {
    return {
      ok: false,
      error:
        parsedId.error?.issues[0]?.message ??
        parsedBody.error?.issues[0]?.message ??
        'Invalid password reset request.',
    };
  }

  const existing = await findTeamUserById(parsedId.data);
  if (!existing || existing.workspaceId !== actor.workspaceId) {
    return { ok: false, error: 'Employee account not found.' };
  }
  if (existing.deletedAt !== null) {
    return {
      ok: false,
      error: 'Soft-deleted accounts cannot have their password reset until restored.',
    };
  }

  const data = parsedBody.data;
  const useGenerated = Boolean(data.autoGenerate) || !data.password;
  const nextPassword = useGenerated
    ? generateStrongTemporaryPassword()
    : data.password!;
  const requireTempChange = useGenerated
    ? data.requirePasswordChange !== false
    : Boolean(data.requirePasswordChange);

  const updated = await resetTeamUserPasswordRecord(
    existing.id,
    hashPassword(nextPassword)
  );
  invalidateAuthCache(updated.id);

  await runAfterResponseSafely('team:resetPassword:postWrite', async () => {
    const audits: Promise<unknown>[] = [
      NotificationDispatcherService.dispatch({
        workspaceId: actor.workspaceId,
        recipientIds: [updated.id],
        actorId: actor.id,
        category: 'SECURITY',
        eventType: 'SECURITY_USER_ROLE_OR_STATUS_CHANGED',
        severity: 'WARNING',
        title: 'Account password reset by Admin',
        message: `${actor.name} reset your workspace password.${requireTempChange ? ' You will be prompted to choose a new password on your next sign-in.' : ''}`,
        link: '/dashboard/profile',
        targetId: updated.id,
        targetType: 'user_security',
        excludeActor: false,
      }),
      recordAuditLog({
        actor,
        action: 'USER_PASSWORD_RESET',
        targetType: 'USER',
        targetId: updated.id,
        targetLabel: `${updated.name} (${updated.email})`,
        metadata: {
          generated: useGenerated,
          requirePasswordChange: requireTempChange,
          sessionRevoked: true,
        },
      }),
    ];

    if (requireTempChange) {
      audits.push(
        recordAuditLog({
          actor,
          action: 'AUTH_TEMP_PASSWORD_ISSUED',
          targetType: 'USER',
          targetId: updated.id,
          targetLabel: `${updated.name} (${updated.email})`,
          metadata: {
            reason: 'ADMIN_PASSWORD_RESET',
            generated: useGenerated,
          },
        })
      );
    } else {
      audits.push(
        recordAuditLog({
          actor,
          action: 'AUTH_TEMP_PASSWORD_CHANGED',
          targetType: 'USER',
          targetId: updated.id,
          targetLabel: `${updated.name} (${updated.email})`,
          metadata: {
            reason: 'ADMIN_NON_TEMP_PASSWORD_RESET',
          },
        })
      );
    }

    await Promise.all(audits);
  });

  return {
    ok: true,
    data: {
      user: {
        ...serializeUser(updated),
        mustChangePassword: requireTempChange,
      },
      ...(useGenerated || requireTempChange
        ? { temporaryPassword: nextPassword }
        : {}),
    },
  };
}

export async function getUserByIdService(
  actor: AuthUser,
  userId: string
): Promise<ActionResult<TeamMember>> {
  const parsedId = teamUserIdSchema.safeParse(userId);
  if (!parsedId.success) {
    return {
      ok: false,
      error: parsedId.error.issues[0]?.message ?? 'Invalid user ID.',
    };
  }
  const target = await findTeamUserById(parsedId.data);
  if (!target || target.workspaceId !== actor.workspaceId) {
    return { ok: false, error: 'User not found.' };
  }
  if (
    !actor.isAdmin &&
    actor.id !== target.id &&
    actor.departmentId !== target.departmentId
  ) {
    return {
      ok: false,
      error: 'Forbidden: outside your department directory scope.',
    };
  }
  return { ok: true, data: serializeUser(target) };
}

export async function deleteTeamMemberService(
  actor: AuthUser,
  userId: string,
  options?: {
    reassignToUserId?: string | null;
    acknowledgeOutstanding?: boolean;
  }
): Promise<ActionResult> {
  if (!isAdminActor(actor)) {
    return {
      ok: false,
      error: 'Forbidden: only Admin users can deactivate or delete accounts.',
    };
  }
  const parsedId = teamUserIdSchema.safeParse(userId);
  const parsedOpts = deleteTeamMemberOptionsSchema.safeParse(options);
  if (!parsedId.success || !parsedOpts.success) {
    return {
      ok: false,
      error:
        parsedId.error?.issues[0]?.message ??
        parsedOpts.error?.issues[0]?.message ??
        'Invalid delete request.',
    };
  }

  await softDeleteEmployee(actor, actor.workspaceId, {
    userId: parsedId.data,
    reassignToUserId: parsedOpts.data?.reassignToUserId ?? null,
    acknowledgeOutstanding: parsedOpts.data?.acknowledgeOutstanding ?? false,
  });

  return { ok: true, data: undefined };
}

export async function listUsersDirectoryService(
  actor: AuthUser,
  input?: {
    search?: string;
    departmentId?: string;
    teamId?: string;
    roleId?: string;
    status?: 'ALL' | 'ACTIVE' | 'INACTIVE' | 'DELETED';
    employmentType?: 'ALL' | 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERN';
    page?: number;
    pageSize?: number;
  }
): Promise<ActionResult<PaginatedResult<HrEmployeeDTO>>> {
  if (!isAdminActor(actor)) {
    return {
      ok: false,
      error: 'Forbidden: only Admin users can access the user management directory.',
    };
  }
  const parsed = usersDirectoryQuerySchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error:
        parsed.error.issues[0]?.message ?? 'Invalid directory filter query.',
    };
  }

  const q = parsed.data;
  const data = await queryEmployeesPaginated(actor.workspaceId, {
    search: q?.search ?? '',
    departmentId: q?.departmentId ?? 'ALL',
    teamId: q?.teamId ?? 'ALL',
    roleId: q?.roleId ?? 'ALL',
    status: q?.status ?? 'ALL',
    employmentType: q?.employmentType ?? 'ALL',
    includeDeleted: q?.status === 'DELETED',
    page: q?.page ?? 1,
    pageSize: q?.pageSize ?? 12,
  });
  return { ok: true, data };
}

export async function getUserLifecycleDependenciesService(
  actor: AuthUser,
  userId: string
): Promise<ActionResult<HrEmployeeDependencySummaryDTO>> {
  if (!isAdminActor(actor)) {
    return {
      ok: false,
      error: 'Forbidden: only Admin users can inspect account lifecycle dependencies.',
    };
  }
  const parsedId = teamUserIdSchema.safeParse(userId);
  if (!parsedId.success) {
    return { ok: false, error: 'Invalid user ID.' };
  }
  const data = await getEmployeeDependencySummary(
    actor.workspaceId,
    parsedId.data
  );
  return { ok: true, data };
}
