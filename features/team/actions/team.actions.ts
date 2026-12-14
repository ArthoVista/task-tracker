'use server';

import { measurePerf } from '@/lib/perf';
import {
  getActionErrorMessage,
  invalidateAuthCache,
  requireAdmin,
  requirePermission,
} from '@/lib/rbac';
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
import type {
  HrEmployeeDTO,
  HrEmployeeDependencySummaryDTO,
  PaginatedResult,
} from '@/features/hr/types';
import {
  createEmployeeWithCredentialsService,
  createTeamMemberService,
  deleteTeamMemberService,
  getUserByIdService,
  getUserLifecycleDependenciesService,
  listUsersDirectoryService,
  resetEmployeePasswordService,
  updateTeamMemberService,
  type CreateTeamMemberInputData,
} from '../services/team.service';

export type CreateTeamMemberInputAction = CreateTeamMemberInputData;

export async function createEmployeeAccountAction(
  input: CreateTeamMemberInputAction
): Promise<ActionResult<{ user: TeamMember; temporaryPassword?: string }>> {
  return measurePerf(
    'team:createEmployee',
    async () => {
      try {
        const actor = await requireAdmin();
        return await createEmployeeWithCredentialsService(actor, input);
      } catch (err) {
        return {
          ok: false,
          error: getActionErrorMessage(err, 'Failed to create employee account.'),
        };
      }
    },
    'action'
  );
}

export async function createTeamMemberAction(
  input: CreateTeamMemberInputAction
): Promise<ActionResult<TeamMember>> {
  return measurePerf(
    'team:createMember',
    async () => {
      try {
        const actor = await requireAdmin();
        return await createTeamMemberService(actor, input);
      } catch (err) {
        return {
          ok: false,
          error: getActionErrorMessage(err, 'Failed to create team member.'),
        };
      }
    },
    'action'
  );
}

export async function updateTeamMemberAction(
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
  try {
    return await measurePerf(
      'team:updateMember',
      async () => {
        const actor = await requireAdmin();
        const result = await updateTeamMemberService(actor, userId, updates);
        if (result.ok) {
          invalidateAuthCache(userId);
        }
        return result;
      },
      'action'
    );
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to update team member.'),
    };
  }
}

export async function resetEmployeePasswordAction(
  userId: string,
  input: {
    password?: string;
    autoGenerate?: boolean;
    requirePasswordChange?: boolean;
  }
): Promise<ActionResult<{ user: TeamMember; temporaryPassword?: string }>> {
  try {
    const actor = await requireAdmin();
    return await resetEmployeePasswordService(actor, userId, input);
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to reset employee password.'),
    };
  }
}

export async function getUserByIdAction(
  userId: string
): Promise<ActionResult<TeamMember>> {
  try {
    const actor = await requirePermission('users.view');
    return await getUserByIdService(actor, userId);
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err, 'Unable to load user.') };
  }
}

export async function deleteTeamMemberAction(
  userId: string,
  options?: {
    reassignToUserId?: string | null;
    acknowledgeOutstanding?: boolean;
  }
): Promise<ActionResult> {
  try {
    const actor = await requireAdmin();
    return await deleteTeamMemberService(actor, userId, options);
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(
        err,
        'Failed to soft-delete user. Check active assignments or provide a reassignment target.'
      ),
    };
  }
}

export async function listUsersDirectoryAction(input?: {
  search?: string;
  departmentId?: string;
  teamId?: string;
  roleId?: string;
  status?: 'ALL' | 'ACTIVE' | 'INACTIVE' | 'DELETED';
  employmentType?: 'ALL' | 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERN';
  page?: number;
  pageSize?: number;
}): Promise<ActionResult<PaginatedResult<HrEmployeeDTO>>> {
  try {
    const actor = await requireAdmin();
    return await listUsersDirectoryService(actor, input);
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(
        err,
        'Failed to load paginated user directory.'
      ),
    };
  }
}

export async function getUserLifecycleDependenciesAction(
  userId: string
): Promise<ActionResult<HrEmployeeDependencySummaryDTO>> {
  try {
    const actor = await requireAdmin();
    return await getUserLifecycleDependenciesService(actor, userId);
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to load dependency summary.'),
    };
  }
}
