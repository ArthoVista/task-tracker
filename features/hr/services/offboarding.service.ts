import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { recordAuditLog } from '@/lib/audit';
import { recordDriveActivityLog } from '@/features/drive-management/lib/audit';
import { NotificationDispatcherService } from '@/features/notifications/services';
import { AuthError, invalidateAuthCache, type AuthUser } from '@/lib/rbac';
import type { UserStatus } from '@/types';
import { DEFAULT_OFFBOARDING_CHECKLIST_ITEMS } from '../constants/navigation';
import { assertNotSelfOffboardingAction } from '../lib/authorization';
import {
  getHrPrivateStorageStatus,
  listEmployeeDocuments,
} from './employee-document.service';
import { purgeEmployeeBiometricsInTransaction } from '../hrms/services/biometric/biometric.service';
import { removeBiometricSnapshotPrivate } from '../hrms/utils/biometricStorage';
import type {
  OffboardingApprovalDTO,
  OffboardingApprovalStatusKey,
  OffboardingApprovalTypeKey,
  OffboardingCaseDetailDTO,
  OffboardingCaseDTO,
  OffboardingCaseStatusKey,
  OffboardingChecklistTemplateDTO,
  OffboardingDashboardDTO,
  OffboardingExitTypeKey,
  OffboardingHandoverInventoryDTO,
  OffboardingHistoryDTO,
  OffboardingTaskDTO,
  OffboardingTaskStatusKey,
} from '../types';

export function computeChecklistItemDueDate(
  lastWorkingDayYmd: string,
  offsetDays: number
): string {
  const base = new Date(`${lastWorkingDayYmd}T00:00:00.000Z`);
  if (Number.isNaN(base.getTime())) return lastWorkingDayYmd;
  base.setUTCDate(base.getUTCDate() + offsetDays);
  return base.toISOString().slice(0, 10);
}

export function evaluateOffboardingCompletionReadiness(input: {
  tasks: Array<{ isRequired: boolean; status: string; title?: string }>;
  approvals: Array<{ approvalType: string; status: string }>;
  overrideUsed?: boolean;
  overrideReason?: string;
}): {
  ready: boolean;
  canCompleteNormally: boolean;
  incompleteRequiredTasks: number;
  pendingOrRejectedApprovals: number;
  blockers: string[];
} {
  const incompleteTasks = input.tasks.filter(
    (t) => t.isRequired && t.status !== 'COMPLETED' && t.status !== 'SKIPPED'
  );
  const nonApproved = input.approvals.filter((a) => a.status !== 'APPROVED');

  const blockers: string[] = [];
  if (incompleteTasks.length > 0) {
    blockers.push(
      `${incompleteTasks.length} required checklist task(s) remain incomplete.`
    );
  }
  if (nonApproved.length > 0) {
    blockers.push(
      `Pending or rejected approvals: ${nonApproved.map((a) => a.approvalType).join(', ')}.`
    );
  }

  const canCompleteNormally =
    incompleteTasks.length === 0 && nonApproved.length === 0;
  const validOverride =
    Boolean(input.overrideUsed) &&
    Boolean(input.overrideReason && input.overrideReason.trim().length >= 10);

  return {
    ready: canCompleteNormally || validOverride,
    canCompleteNormally,
    incompleteRequiredTasks: incompleteTasks.length,
    pendingOrRejectedApprovals: nonApproved.length,
    blockers,
  };
}

export async function ensureDefaultOffboardingTemplate(
  workspaceId: string,
  actorId?: string
): Promise<OffboardingChecklistTemplateDTO> {
  const existing = await prisma.offboardingChecklistTemplate.findFirst({
    where: { workspaceId, isDefault: true, isActive: true },
    include: { items: { orderBy: { sortOrder: 'asc' } } },
  });

  if (existing && existing.items.length > 0) {
    return {
      id: existing.id,
      name: existing.name,
      description: existing.description,
      exitType: existing.exitType as OffboardingExitTypeKey | null,
      isDefault: existing.isDefault,
      isActive: existing.isActive,
      items: existing.items.map((it) => ({
        id: it.id,
        title: it.title,
        description: it.description,
        defaultRoleHint: it.defaultRoleHint,
        dueDaysOffset: it.dueDaysOffset,
        isRequired: it.isRequired,
        sortOrder: it.sortOrder,
      })),
    };
  }

  const created = await prisma.offboardingChecklistTemplate.upsert({
    where: {
      workspaceId_name: {
        workspaceId,
        name: 'Standard Employee Offboarding Checklist',
      },
    },
    update: { isDefault: true, isActive: true },
    create: {
      workspaceId,
      name: 'Standard Employee Offboarding Checklist',
      description:
        'Standard compliance, handover, asset recovery, and cross-module access revocation checklist.',
      isDefault: true,
      isActive: true,
      createdById: actorId ?? null,
      items: {
        create: DEFAULT_OFFBOARDING_CHECKLIST_ITEMS.map((item, idx) => ({
          workspaceId,
          title: item.title,
          description: item.description,
          defaultRoleHint: item.defaultRoleHint,
          dueDaysOffset: item.dueDaysOffset,
          isRequired: item.isRequired,
          sortOrder: idx + 1,
        })),
      },
    },
    include: { items: { orderBy: { sortOrder: 'asc' } } },
  });

  return {
    id: created.id,
    name: created.name,
    description: created.description,
    exitType: created.exitType as OffboardingExitTypeKey | null,
    isDefault: created.isDefault,
    isActive: created.isActive,
    items: created.items.map((it) => ({
      id: it.id,
      title: it.title,
      description: it.description,
      defaultRoleHint: it.defaultRoleHint,
      dueDaysOffset: it.dueDaysOffset,
      isRequired: it.isRequired,
      sortOrder: it.sortOrder,
    })),
  };
}

export async function listOffboardingTemplates(
  workspaceId: string
): Promise<OffboardingChecklistTemplateDTO[]> {
  await ensureDefaultOffboardingTemplate(workspaceId);
  const rows = await prisma.offboardingChecklistTemplate.findMany({
    where: { workspaceId, isActive: true },
    include: { items: { orderBy: { sortOrder: 'asc' } } },
    orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
  });

  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    exitType: t.exitType as OffboardingExitTypeKey | null,
    isDefault: t.isDefault,
    isActive: t.isActive,
    items: t.items.map((it) => ({
      id: it.id,
      title: it.title,
      description: it.description,
      defaultRoleHint: it.defaultRoleHint,
      dueDaysOffset: it.dueDaysOffset,
      isRequired: it.isRequired,
      sortOrder: it.sortOrder,
    })),
  }));
}

export async function createOffboardingTemplate(
  actor: AuthUser,
  workspaceId: string,
  input: {
    name: string;
    description?: string;
    exitType?: OffboardingExitTypeKey | null;
    items: Array<{
      title: string;
      description?: string;
      defaultRoleHint: 'HR' | 'MANAGER' | 'FINANCE' | 'IT';
      dueDaysOffset: number;
      isRequired: boolean;
    }>;
  }
): Promise<OffboardingChecklistTemplateDTO> {
  const existing = await prisma.offboardingChecklistTemplate.findUnique({
    where: {
      workspaceId_name: { workspaceId, name: input.name.trim() },
    },
    select: { id: true },
  });
  if (existing) {
    throw new AuthError(
      `Offboarding checklist template "${input.name.trim()}" already exists.`,
      400
    );
  }

  const created = await prisma.offboardingChecklistTemplate.create({
    data: {
      workspaceId,
      name: input.name.trim(),
      description: input.description?.trim() ?? '',
      exitType: input.exitType ?? null,
      isDefault: false,
      isActive: true,
      createdById: actor.id,
      items: {
        create: input.items.map((item, idx) => ({
          workspaceId,
          title: item.title.trim(),
          description: item.description?.trim() ?? '',
          defaultRoleHint: item.defaultRoleHint,
          dueDaysOffset: item.dueDaysOffset,
          isRequired: item.isRequired,
          sortOrder: idx + 1,
        })),
      },
    },
    include: { items: { orderBy: { sortOrder: 'asc' } } },
  });

  await recordAuditLog({
    actor,
    action: 'OFFBOARDING_TEMPLATE_CREATED',
    targetType: 'OFFBOARDING_CASE',
    targetId: created.id,
    targetLabel: created.name,
    metadata: { itemCount: created.items.length },
  });

  return {
    id: created.id,
    name: created.name,
    description: created.description,
    exitType: created.exitType as OffboardingExitTypeKey | null,
    isDefault: created.isDefault,
    isActive: created.isActive,
    items: created.items.map((it) => ({
      id: it.id,
      title: it.title,
      description: it.description,
      defaultRoleHint: it.defaultRoleHint,
      dueDaysOffset: it.dueDaysOffset,
      isRequired: it.isRequired,
      sortOrder: it.sortOrder,
    })),
  };
}

const CASE_INCLUDE = {
  employee: {
    select: {
      id: true,
      name: true,
      email: true,
      employeeCode: true,
      roleTitle: true,
      status: true,
      departmentId: true,
      department: { select: { name: true } },
    },
  },
  initiatedBy: { select: { id: true, name: true } },
  hrOwner: { select: { id: true, name: true } },
  manager: { select: { id: true, name: true } },
  tasks: { select: { status: true } },
  approvals: { select: { status: true } },
};

type CaseListRow = Prisma.OffboardingCaseGetPayload<{
  include: typeof CASE_INCLUDE;
}>;

function serializeOffboardingCase(row: CaseListRow): OffboardingCaseDTO {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    caseNumber: row.caseNumber,
    employeeId: row.employeeId,
    employeeName: row.employee.name,
    employeeEmail: row.employee.email,
    employeeCode: row.employee.employeeCode,
    departmentId: row.employee.departmentId,
    departmentName: row.employee.department.name,
    employeeStatus: row.employee.status as UserStatus,
    roleTitle: row.employee.roleTitle,
    initiatedById: row.initiatedById,
    initiatedByName: row.initiatedBy.name,
    hrOwnerId: row.hrOwnerId,
    hrOwnerName: row.hrOwner?.name ?? null,
    managerId: row.managerId,
    managerName: row.manager?.name ?? null,
    exitType: row.exitType as OffboardingExitTypeKey,
    status: row.status as OffboardingCaseStatusKey,
    initiationDate: row.initiationDate,
    lastWorkingDay: row.lastWorkingDay,
    noticePeriodDays: row.noticePeriodDays,
    exitReason: row.exitReason,
    internalRemarks: row.internalRemarks,
    completedTaskCount: row.tasks.filter(
      (t) => t.status === 'COMPLETED' || t.status === 'SKIPPED'
    ).length,
    totalTaskCount: row.tasks.length,
    approvedCount: row.approvals.filter((a) => a.status === 'APPROVED').length,
    totalApprovalCount: row.approvals.length,
    handoverCompletedAt: row.handoverCompletedAt
      ? row.handoverCompletedAt.toISOString()
      : null,
    accessRevokedAt: row.accessRevokedAt
      ? row.accessRevokedAt.toISOString()
      : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    overrideUsed: row.overrideUsed,
    overrideReason: row.overrideReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getOffboardingDashboardData(
  workspaceId: string,
  params: {
    search?: string;
    status?: 'ALL' | OffboardingCaseStatusKey;
    exitType?: 'ALL' | OffboardingExitTypeKey;
    page?: number;
    pageSize?: number;
  }
): Promise<OffboardingDashboardDTO> {
  const templates = await listOffboardingTemplates(workspaceId);
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 10));
  const search = params.search?.trim() ?? '';

  const where: Prisma.OffboardingCaseWhereInput = {
    workspaceId,
    ...(params.status && params.status !== 'ALL' && { status: params.status }),
    ...(params.exitType &&
      params.exitType !== 'ALL' && { exitType: params.exitType }),
    ...(search && {
      OR: [
        { caseNumber: { contains: search, mode: 'insensitive' } },
        { exitReason: { contains: search, mode: 'insensitive' } },
        { employee: { name: { contains: search, mode: 'insensitive' } } },
        { employee: { email: { contains: search, mode: 'insensitive' } } },
        { employee: { employeeCode: { contains: search, mode: 'insensitive' } } },
      ],
    }),
  };

  const todayYmd = new Date().toISOString().slice(0, 10);
  const next14Ymd = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  const activeStatuses: OffboardingCaseStatusKey[] = [
    'INITIATED',
    'IN_PROGRESS',
    'PENDING_APPROVAL',
  ];

  const [
    activeCasesCount,
    pendingApprovalsCount,
    upcomingLastWorkingDaysCount,
    inProgressHandoversCount,
    completedExitsCount,
    total,
    rows,
  ] = await Promise.all([
    prisma.offboardingCase.count({
      where: { workspaceId, status: { in: activeStatuses } },
    }),
    prisma.offboardingCase.count({
      where: {
        workspaceId,
        status: { in: activeStatuses },
        approvals: { some: { status: 'PENDING' } },
      },
    }),
    prisma.offboardingCase.count({
      where: {
        workspaceId,
        status: { in: activeStatuses },
        lastWorkingDay: { gte: todayYmd, lte: next14Ymd },
      },
    }),
    prisma.offboardingCase.count({
      where: {
        workspaceId,
        status: { in: activeStatuses },
        handoverCompletedAt: null,
      },
    }),
    prisma.offboardingCase.count({
      where: { workspaceId, status: 'COMPLETED' },
    }),
    prisma.offboardingCase.count({ where }),
    prisma.offboardingCase.findMany({
      where,
      include: CASE_INCLUDE,
      orderBy: [{ status: 'asc' }, { lastWorkingDay: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return {
    metrics: {
      activeCases: activeCasesCount,
      pendingApprovals: pendingApprovalsCount,
      upcomingLastWorkingDays: upcomingLastWorkingDaysCount,
      inProgressHandovers: inProgressHandoversCount,
      completedExits: completedExitsCount,
    },
    cases: {
      items: rows.map(serializeOffboardingCase),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
    templates,
  };
}

export async function initiateOffboardingCase(
  actor: AuthUser,
  workspaceId: string,
  input: {
    employeeId: string;
    initiationDate: string;
    lastWorkingDay: string;
    noticePeriodDays?: number;
    exitType: OffboardingExitTypeKey;
    exitReason: string;
    hrOwnerId?: string | null;
    managerId?: string | null;
    templateId?: string | null;
    internalRemarks?: string;
  }
): Promise<OffboardingCaseDTO> {
  const employee = await prisma.user.findUnique({
    where: { id: input.employeeId },
    select: {
      id: true,
      workspaceId: true,
      name: true,
      email: true,
      managerId: true,
      deletedAt: true,
      role: { select: { isAdmin: true, name: true } },
    },
  });
  if (!employee || employee.workspaceId !== workspaceId) {
    throw new AuthError('Employee not found in this workspace.', 404);
  }
  if (employee.deletedAt !== null) {
    throw new AuthError('Cannot initiate offboarding for a soft-deleted account.', 400);
  }
  if ((employee.role.isAdmin || employee.role.name === 'ADMIN') && !actor.isAdmin) {
    throw new AuthError(
      'Forbidden: only a Workspace Admin can initiate offboarding for an ADMIN account.',
      403
    );
  }

  const openExisting = await prisma.offboardingCase.findFirst({
    where: {
      workspaceId,
      employeeId: employee.id,
      status: { in: ['INITIATED', 'IN_PROGRESS', 'PENDING_APPROVAL'] },
    },
    select: { id: true, caseNumber: true },
  });
  if (openExisting) {
    throw new AuthError(
      `An active offboarding case (${openExisting.caseNumber}) already exists for this employee.`,
      400
    );
  }

  const resolvedHrOwnerId = input.hrOwnerId || actor.id;
  const resolvedManagerId = input.managerId || employee.managerId || null;

  const refEntries: Array<readonly [string, string]> = [
    ['HR Owner', resolvedHrOwnerId],
    ...(resolvedManagerId
      ? ([['Reporting Manager', resolvedManagerId]] as const)
      : []),
  ];
  if (refEntries.length > 0) {
    const uniqueRefIds = Array.from(new Set(refEntries.map(([, id]) => id)));
    const foundRefs = await prisma.user.findMany({
      where: {
        id: { in: uniqueRefIds },
        workspaceId,
        status: 'ACTIVE',
        deletedAt: null,
      },
      select: { id: true },
    });
    const activeRefSet = new Set(foundRefs.map((u) => u.id));
    for (const [label, userId] of refEntries) {
      if (!activeRefSet.has(userId)) {
        throw new AuthError(`${label} must be an active employee in this workspace.`, 400);
      }
    }
  }

  const defaultTemplate = await ensureDefaultOffboardingTemplate(workspaceId, actor.id);
  let chosenTemplate = defaultTemplate;
  if (input.templateId && input.templateId !== defaultTemplate.id) {
    const custom = await prisma.offboardingChecklistTemplate.findUnique({
      where: { id: input.templateId },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!custom || custom.workspaceId !== workspaceId || !custom.isActive) {
      throw new AuthError('Selected checklist template is unavailable.', 400);
    }
    chosenTemplate = {
      id: custom.id,
      name: custom.name,
      description: custom.description,
      exitType: custom.exitType as OffboardingExitTypeKey | null,
      isDefault: custom.isDefault,
      isActive: custom.isActive,
      items: custom.items.map((it) => ({
        id: it.id,
        title: it.title,
        description: it.description,
        defaultRoleHint: it.defaultRoleHint,
        dueDaysOffset: it.dueDaysOffset,
        isRequired: it.isRequired,
        sortOrder: it.sortOrder,
      })),
    };
  }

  const year = input.initiationDate.slice(0, 4) || String(new Date().getUTCFullYear());
  const totalCases = await prisma.offboardingCase.count({ where: { workspaceId } });
  const caseNumber = `OFF-${year}-${String(totalCases + 1).padStart(3, '0')}`;

  // Note: We intentionally do NOT deactivate the employee on case initiation.
  const created = await prisma.offboardingCase.create({
    data: {
      workspaceId,
      caseNumber,
      employeeId: employee.id,
      initiatedById: actor.id,
      hrOwnerId: resolvedHrOwnerId,
      managerId: resolvedManagerId,
      templateId: chosenTemplate.id,
      exitType: input.exitType,
      status: 'INITIATED',
      initiationDate: input.initiationDate,
      lastWorkingDay: input.lastWorkingDay,
      noticePeriodDays: input.noticePeriodDays ?? 0,
      exitReason: input.exitReason.trim(),
      internalRemarks: input.internalRemarks?.trim() ?? '',
      tasks: {
        create: chosenTemplate.items.map((item) => ({
          workspaceId,
          templateItemId: item.id,
          title: item.title,
          description: item.description,
          assignedToId:
            item.defaultRoleHint === 'MANAGER'
              ? resolvedManagerId ?? resolvedHrOwnerId
              : resolvedHrOwnerId,
          dueDate: computeChecklistItemDueDate(
            input.lastWorkingDay,
            item.dueDaysOffset
          ),
          status: 'PENDING',
          isRequired: item.isRequired,
          sortOrder: item.sortOrder,
        })),
      },
      approvals: {
        create: [
          {
            workspaceId,
            approvalType: 'HR',
            assignedApproverId: resolvedHrOwnerId,
          },
          {
            workspaceId,
            approvalType: 'MANAGER',
            assignedApproverId: resolvedManagerId,
          },
          {
            workspaceId,
            approvalType: 'FINANCE',
          },
        ],
      },
      history: {
        create: {
          workspaceId,
          actionType: 'CASE_INITIATED',
          actorId: actor.id,
          actorName: actor.name,
          actorEmail: actor.email,
          details: `Initiated ${input.exitType} offboarding for ${employee.name} (LWD: ${input.lastWorkingDay}).`,
          metadataJson: JSON.stringify({
            exitType: input.exitType,
            lastWorkingDay: input.lastWorkingDay,
            checklistCount: chosenTemplate.items.length,
          }),
        },
      },
    },
    include: CASE_INCLUDE,
  });

  await recordAuditLog({
    actor,
    action: 'OFFBOARDING_INITIATED',
    targetType: 'OFFBOARDING_CASE',
    targetId: created.id,
    targetLabel: `${created.caseNumber} · ${employee.name}`,
    metadata: {
      employeeId: employee.id,
      exitType: created.exitType,
      lastWorkingDay: created.lastWorkingDay,
    },
  });

  // Notify only designated HR owner & reporting manager with sanitized details (never expose internal remarks or exit reason)
  await NotificationDispatcherService.dispatch({
    workspaceId,
    recipientIds: [resolvedHrOwnerId, resolvedManagerId].filter(
      (id): id is string => Boolean(id) && id !== employee.id
    ),
    actorId: actor.id,
    category: 'HR',
    eventType: 'HR_OFFBOARDING_INITIATED',
    severity: 'WARNING',
    title: `Offboarding case initiated: ${created.caseNumber}`,
    message: `${actor.name} opened offboarding workflow ${created.caseNumber} (LWD: ${created.lastWorkingDay}).`,
    link: `/hr/offboarding/${created.id}`,
    targetId: created.id,
    targetType: 'offboarding_case',
    idempotencyKey: `offboarding-initiated:${created.id}`,
  });

  return serializeOffboardingCase(created);
}

export async function getOffboardingHandoverInventory(
  workspaceId: string,
  employeeId: string
): Promise<OffboardingHandoverInventoryDTO> {
  const [
    user,
    ownedProjects,
    memberships,
    openAssignedTasks,
    tasksAssignedByEmployeeCount,
    completedTaskHistoryCount,
    ledTeams,
    headedDepartments,
    directReports,
    leadReports,
    financeAccess,
    activeDrivePermissionCount,
    vaultMemberships,
    activeVaultDeviceCount,
  ] = await Promise.all([
    prisma.user.findFirst({
      where: { id: employeeId, workspaceId },
      select: { status: true, tokenVersion: true },
    }),
    prisma.project.findMany({
      where: { ownerId: employeeId, department: { workspaceId } },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        _count: {
          select: {
            tasks: { where: { status: { not: 'Completed' } } },
          },
        },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.projectMember.findMany({
      where: {
        userId: employeeId,
        project: { department: { workspaceId } },
      },
      include: {
        project: { select: { id: true, code: true, name: true, ownerId: true } },
      },
    }),
    prisma.task.findMany({
      where: {
        assigneeId: employeeId,
        status: { not: 'Completed' },
        project: { department: { workspaceId } },
      },
      select: {
        id: true,
        code: true,
        title: true,
        status: true,
        priority: true,
        dueDate: true,
        project: { select: { name: true } },
      },
      orderBy: { dueDate: 'asc' },
    }),
    prisma.task.count({
      where: { assignedById: employeeId, project: { department: { workspaceId } } },
    }),
    prisma.task.count({
      where: {
        assigneeId: employeeId,
        status: 'Completed',
        project: { department: { workspaceId } },
      },
    }),
    prisma.team.findMany({
      where: { workspaceId, leadId: employeeId },
      select: { id: true, name: true, department: { select: { name: true } } },
    }),
    prisma.department.findMany({
      where: { workspaceId, headId: employeeId },
      select: { id: true, name: true },
    }),
    prisma.user.findMany({
      where: { workspaceId, managerId: employeeId, deletedAt: null },
      select: { id: true, name: true, roleTitle: true },
    }),
    prisma.user.findMany({
      where: { workspaceId, teamLeadId: employeeId, deletedAt: null },
      select: { id: true, name: true, roleTitle: true },
    }),
    prisma.financeModuleAccess.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: employeeId } },
      select: { isActive: true, financeRole: true },
    }),
    prisma.driveFolderPermission.count({
      where: { workspaceId, userId: employeeId, revokedAt: null },
    }),
    prisma.vaultMember.findMany({
      where: { userId: employeeId, vault: { workspaceId } },
      select: { vault: { select: { isPersonal: true } } },
    }),
    prisma.vaultDevice.count({
      where: { workspaceId, userId: employeeId, revokedAt: null },
    }),
  ]);

  return {
    ownedProjects: ownedProjects.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      status: p.status,
      openTaskCount: p._count.tasks,
    })),
    memberProjects: memberships.map((m) => ({
      id: m.project.id,
      code: m.project.code,
      name: m.project.name,
      projectRole: m.projectRole,
      isOwner: m.project.ownerId === employeeId,
    })),
    openAssignedTasks: openAssignedTasks.map((t) => ({
      id: t.id,
      code: t.code,
      title: t.title,
      status: t.status,
      priority: t.priority,
      projectName: t.project.name,
      dueDate: t.dueDate,
    })),
    tasksAssignedByEmployeeCount,
    completedTaskHistoryCount,
    ledTeams: ledTeams.map((t) => ({
      id: t.id,
      name: t.name,
      departmentName: t.department.name,
    })),
    headedDepartments,
    directReports,
    leadReports,
    accessSnapshot: {
      userStatus: (user?.status ?? 'INACTIVE') as UserStatus,
      tokenVersion: user?.tokenVersion ?? 1,
      hasActiveFinanceAccess: Boolean(financeAccess?.isActive),
      financeRole: financeAccess?.isActive ? financeAccess.financeRole : null,
      activeDrivePermissionCount,
      sharedVaultMembershipCount: vaultMemberships.filter(
        (m) => !m.vault.isPersonal
      ).length,
      personalVaultCount: vaultMemberships.filter((m) => m.vault.isPersonal).length,
      activeVaultDeviceCount,
    },
  };
}

export async function getOffboardingCaseDetail(
  workspaceId: string,
  caseId: string
): Promise<OffboardingCaseDetailDTO> {
  const row = await prisma.offboardingCase.findUnique({
    where: { id: caseId },
    include: {
      ...CASE_INCLUDE,
      tasks: {
        include: {
          assignedTo: { select: { name: true } },
          completedBy: { select: { name: true } },
          document: { select: { title: true } },
        },
        orderBy: { sortOrder: 'asc' },
      },
      approvals: {
        include: {
          assignedApprover: { select: { name: true } },
          approver: { select: { name: true } },
        },
        orderBy: { approvalType: 'asc' },
      },
      history: {
        orderBy: { createdAt: 'desc' },
      },
    },
  });

  if (!row || row.workspaceId !== workspaceId) {
    throw new AuthError('Offboarding case not found.', 404);
  }

  const [handoverInventory, docsPage] = await Promise.all([
    getOffboardingHandoverInventory(workspaceId, row.employeeId),
    listEmployeeDocuments(workspaceId, {
      employeeId: row.employeeId,
      includeArchived: false,
      page: 1,
      pageSize: 50,
    }),
  ]);

  const tasks: OffboardingTaskDTO[] = row.tasks.map((t) => ({
    id: t.id,
    caseId: t.caseId,
    title: t.title,
    description: t.description,
    assignedToId: t.assignedToId,
    assignedToName: t.assignedTo?.name ?? null,
    dueDate: t.dueDate,
    status: t.status as OffboardingTaskStatusKey,
    isRequired: t.isRequired,
    sortOrder: t.sortOrder,
    remarks: t.remarks,
    documentId: t.documentId,
    documentTitle: t.document?.title ?? null,
    completedById: t.completedById,
    completedByName: t.completedBy?.name ?? null,
    completedAt: t.completedAt ? t.completedAt.toISOString() : null,
  }));

  const approvals: OffboardingApprovalDTO[] = row.approvals.map((a) => ({
    id: a.id,
    caseId: a.caseId,
    approvalType: a.approvalType as OffboardingApprovalTypeKey,
    status: a.status as OffboardingApprovalStatusKey,
    assignedApproverId: a.assignedApproverId,
    assignedApproverName: a.assignedApprover?.name ?? null,
    approverId: a.approverId,
    approverName: a.approver?.name ?? null,
    comments: a.comments,
    decidedAt: a.decidedAt ? a.decidedAt.toISOString() : null,
  }));

  const history: OffboardingHistoryDTO[] = row.history.map((h) => ({
    id: h.id,
    caseId: h.caseId,
    actionType: h.actionType,
    actorId: h.actorId,
    actorName: h.actorName,
    actorEmail: h.actorEmail,
    details: h.details,
    createdAt: h.createdAt.toISOString(),
  }));

  const readiness = evaluateOffboardingCompletionReadiness({
    tasks,
    approvals,
    overrideUsed: row.overrideUsed,
    overrideReason: row.overrideReason,
  });

  const storageStatus = getHrPrivateStorageStatus();

  return {
    caseData: serializeOffboardingCase({
      ...row,
      tasks: row.tasks.map((t) => ({ status: t.status })),
      approvals: row.approvals.map((a) => ({ status: a.status })),
    }),
    tasks,
    approvals,
    history,
    handoverInventory,
    exitDocuments: docsPage.items,
    storageConfigured: storageStatus.configured,
    storageNotice: storageStatus.notice,
    completionReadiness: {
      canCompleteNormally: readiness.canCompleteNormally,
      incompleteRequiredTasks: readiness.incompleteRequiredTasks,
      pendingOrRejectedApprovals: readiness.pendingOrRejectedApprovals,
      blockers: readiness.blockers,
    },
  };
}

export async function updateOffboardingTask(
  actor: AuthUser,
  workspaceId: string,
  input: {
    taskId: string;
    status?: OffboardingTaskStatusKey;
    assignedToId?: string | null;
    dueDate?: string | null;
    remarks?: string;
    documentId?: string | null;
  }
): Promise<OffboardingTaskDTO> {
  const existing = await prisma.offboardingTask.findUnique({
    where: { id: input.taskId },
    include: {
      offboardingCase: {
        select: { id: true, workspaceId: true, employeeId: true, status: true, caseNumber: true },
      },
    },
  });
  if (!existing || existing.workspaceId !== workspaceId) {
    throw new AuthError('Offboarding task not found.', 404);
  }
  if (
    existing.offboardingCase.status === 'COMPLETED' ||
    existing.offboardingCase.status === 'CANCELLED'
  ) {
    throw new AuthError(
      'Checklist tasks cannot be modified on a completed or cancelled case.',
      400
    );
  }

  if (input.assignedToId) {
    const assignee = await prisma.user.findUnique({
      where: { id: input.assignedToId },
      select: { id: true, workspaceId: true, status: true, deletedAt: true },
    });
    if (
      !assignee ||
      assignee.workspaceId !== workspaceId ||
      assignee.status !== 'ACTIVE' ||
      assignee.deletedAt !== null
    ) {
      throw new AuthError('Assigned task owner must be an active employee.', 400);
    }
  }

  if (input.documentId) {
    const doc = await prisma.employeeDocument.findUnique({
      where: { id: input.documentId },
      select: { id: true, workspaceId: true, employeeId: true },
    });
    if (
      !doc ||
      doc.workspaceId !== workspaceId ||
      doc.employeeId !== existing.offboardingCase.employeeId
    ) {
      throw new AuthError('Linked document must belong to this employee.', 400);
    }
  }

  const nextStatus = input.status ?? (existing.status as OffboardingTaskStatusKey);
  const completedNow =
    nextStatus === 'COMPLETED' || nextStatus === 'SKIPPED';

  const updated = await prisma.$transaction(async (tx) => {
    const task = await tx.offboardingTask.update({
      where: { id: existing.id },
      data: {
        ...(input.status !== undefined && { status: input.status }),
        ...(input.assignedToId !== undefined && {
          assignedToId: input.assignedToId || null,
        }),
        ...(input.dueDate !== undefined && { dueDate: input.dueDate || null }),
        ...(input.remarks !== undefined && { remarks: input.remarks.trim() }),
        ...(input.documentId !== undefined && {
          documentId: input.documentId || null,
        }),
        ...(input.status !== undefined && {
          completedById: completedNow ? actor.id : null,
          completedAt: completedNow ? new Date() : null,
        }),
      },
      include: {
        assignedTo: { select: { name: true } },
        completedBy: { select: { name: true } },
        document: { select: { title: true } },
      },
    });

    if (existing.offboardingCase.status === 'INITIATED') {
      await tx.offboardingCase.update({
        where: { id: existing.caseId },
        data: { status: 'IN_PROGRESS' },
      });
    }

    await tx.offboardingHistory.create({
      data: {
        workspaceId,
        caseId: existing.caseId,
        actionType: 'TASK_UPDATED',
        actorId: actor.id,
        actorName: actor.name,
        actorEmail: actor.email,
        details: `Checklist "${task.title}" updated to ${task.status}.`,
      },
    });

    return task;
  });

  await recordAuditLog({
    actor,
    action: 'OFFBOARDING_TASK_UPDATED',
    targetType: 'OFFBOARDING_CASE',
    targetId: existing.caseId,
    targetLabel: `${existing.offboardingCase.caseNumber} · ${updated.title}`,
    metadata: { taskId: updated.id, status: updated.status },
  });

  return {
    id: updated.id,
    caseId: updated.caseId,
    title: updated.title,
    description: updated.description,
    assignedToId: updated.assignedToId,
    assignedToName: updated.assignedTo?.name ?? null,
    dueDate: updated.dueDate,
    status: updated.status as OffboardingTaskStatusKey,
    isRequired: updated.isRequired,
    sortOrder: updated.sortOrder,
    remarks: updated.remarks,
    documentId: updated.documentId,
    documentTitle: updated.document?.title ?? null,
    completedById: updated.completedById,
    completedByName: updated.completedBy?.name ?? null,
    completedAt: updated.completedAt ? updated.completedAt.toISOString() : null,
  };
}

export async function executeProjectAndTaskHandover(
  actor: AuthUser,
  workspaceId: string,
  input: {
    caseId: string;
    projectOwnerTransfers: Array<{ projectId: string; newOwnerId: string }>;
    removeMembershipProjectIds: string[];
    openTasksReassignToUserId?: string | null;
    reportingReassignToUserId?: string | null;
    leadTeamReassignToUserId?: string | null;
  }
): Promise<{
  transferredProjects: number;
  removedMemberships: number;
  reassignedOpenTasks: number;
  reassignedReports: number;
}> {
  const offCase = await prisma.offboardingCase.findUnique({
    where: { id: input.caseId },
  });
  if (!offCase || offCase.workspaceId !== workspaceId) {
    throw new AuthError('Offboarding case not found.', 404);
  }
  if (offCase.status === 'COMPLETED' || offCase.status === 'CANCELLED') {
    throw new AuthError('Cannot run handover on a closed offboarding case.', 400);
  }

  const targetIds = Array.from(
    new Set(
      [
        ...input.projectOwnerTransfers.map((t) => t.newOwnerId),
        input.openTasksReassignToUserId,
        input.reportingReassignToUserId,
        input.leadTeamReassignToUserId,
      ].filter((id): id is string => Boolean(id))
    )
  );

  if (targetIds.includes(offCase.employeeId)) {
    throw new AuthError(
      'Handover successor cannot be the departing employee.',
      400
    );
  }

  if (targetIds.length > 0) {
    const validTargets = await prisma.user.findMany({
      where: {
        id: { in: targetIds },
        workspaceId,
        status: 'ACTIVE',
        deletedAt: null,
      },
      select: { id: true },
    });
    const validSet = new Set(validTargets.map((u) => u.id));
    for (const tid of targetIds) {
      if (!validSet.has(tid)) {
        throw new AuthError(
          'Every handover replacement employee must be active in this workspace.',
          400
        );
      }
    }
  }

  const summary = await prisma.$transaction(async (tx) => {
    let transferredProjects = 0;
    if (input.projectOwnerTransfers.length > 0) {
      const transferProjectIds = Array.from(
        new Set(input.projectOwnerTransfers.map((t) => t.projectId))
      );
      const ownedProjects = await tx.project.findMany({
        where: { id: { in: transferProjectIds }, ownerId: offCase.employeeId },
        select: { id: true },
      });
      const ownedSet = new Set(ownedProjects.map((p) => p.id));
      for (const transfer of input.projectOwnerTransfers) {
        if (!ownedSet.has(transfer.projectId)) {
          throw new AuthError(
            'Project ownership transfer requested for a project not owned by this employee.',
            400
          );
        }
      }
      await Promise.all(
        input.projectOwnerTransfers.flatMap((transfer) => [
          tx.project.update({
            where: { id: transfer.projectId },
            data: { ownerId: transfer.newOwnerId },
          }),
          tx.projectMember.upsert({
            where: {
              projectId_userId: {
                projectId: transfer.projectId,
                userId: transfer.newOwnerId,
              },
            },
            update: { projectRole: 'OWNER' },
            create: {
              projectId: transfer.projectId,
              userId: transfer.newOwnerId,
              projectRole: 'OWNER',
            },
          }),
        ])
      );
      transferredProjects = input.projectOwnerTransfers.length;
    }

    let removedMemberships = 0;
    if (input.removeMembershipProjectIds.length > 0) {
      const del = await tx.projectMember.deleteMany({
        where: {
          userId: offCase.employeeId,
          projectId: { in: input.removeMembershipProjectIds },
          project: { ownerId: { not: offCase.employeeId } },
        },
      });
      removedMemberships = del.count;
    }

    let reassignedOpenTasks = 0;
    if (input.openTasksReassignToUserId) {
      // Preserve completed tasks; only reassign incomplete tasks.
      const res = await tx.task.updateMany({
        where: {
          assigneeId: offCase.employeeId,
          status: { not: 'Completed' },
        },
        data: { assigneeId: input.openTasksReassignToUserId },
      });
      reassignedOpenTasks = res.count;
    }

    let reassignedReports = 0;
    if (input.reportingReassignToUserId) {
      const mgrRes = await tx.user.updateMany({
        where: { workspaceId, managerId: offCase.employeeId },
        data: { managerId: input.reportingReassignToUserId },
      });
      const leadRes = await tx.user.updateMany({
        where: { workspaceId, teamLeadId: offCase.employeeId },
        data: { teamLeadId: input.reportingReassignToUserId },
      });
      reassignedReports = mgrRes.count + leadRes.count;
    }

    if (input.leadTeamReassignToUserId) {
      await tx.team.updateMany({
        where: { workspaceId, leadId: offCase.employeeId },
        data: { leadId: input.leadTeamReassignToUserId },
      });
      await tx.department.updateMany({
        where: { workspaceId, headId: offCase.employeeId },
        data: { headId: input.leadTeamReassignToUserId },
      });
    }

    await tx.offboardingCase.update({
      where: { id: offCase.id },
      data: {
        status:
          offCase.status === 'INITIATED' ? 'IN_PROGRESS' : offCase.status,
        handoverCompletedAt: new Date(),
      },
    });

    await tx.offboardingHistory.create({
      data: {
        workspaceId,
        caseId: offCase.id,
        actionType: 'HANDOVER_EXECUTED',
        actorId: actor.id,
        actorName: actor.name,
        actorEmail: actor.email,
        details: `Handover executed: ${transferredProjects} project owner(s), ${reassignedOpenTasks} open task(s), ${removedMemberships} membership(s) removed, ${reassignedReports} report line(s) updated.`,
        metadataJson: JSON.stringify({
          transferredProjects,
          removedMemberships,
          reassignedOpenTasks,
          reassignedReports,
        }),
      },
    });

    return {
      transferredProjects,
      removedMemberships,
      reassignedOpenTasks,
      reassignedReports,
    };
  });

  await recordAuditLog({
    actor,
    action: 'OFFBOARDING_HANDOVER_EXECUTED',
    targetType: 'OFFBOARDING_CASE',
    targetId: offCase.id,
    targetLabel: offCase.caseNumber,
    metadata: summary,
  });

  invalidateAuthCache();
  return summary;
}

export async function decideOffboardingApproval(
  actor: AuthUser,
  workspaceId: string,
  input: {
    caseId: string;
    approvalType: OffboardingApprovalTypeKey;
    decision: 'APPROVED' | 'REJECTED';
    comments?: string;
  }
): Promise<OffboardingApprovalDTO> {
  const offCase = await prisma.offboardingCase.findUnique({
    where: { id: input.caseId },
    select: {
      id: true,
      workspaceId: true,
      employeeId: true,
      status: true,
      caseNumber: true,
      hrOwnerId: true,
      managerId: true,
      initiatedById: true,
    },
  });
  if (!offCase || offCase.workspaceId !== workspaceId) {
    throw new AuthError('Offboarding case not found.', 404);
  }
  if (offCase.status === 'COMPLETED' || offCase.status === 'CANCELLED') {
    throw new AuthError('Cannot update approvals on a closed offboarding case.', 400);
  }

  assertNotSelfOffboardingAction(actor.id, offCase.employeeId, 'approve');

  const updated = await prisma.$transaction(async (tx) => {
    const approval = await tx.offboardingApproval.upsert({
      where: {
        caseId_approvalType: {
          caseId: offCase.id,
          approvalType: input.approvalType,
        },
      },
      create: {
        workspaceId,
        caseId: offCase.id,
        approvalType: input.approvalType,
        status: input.decision,
        approverId: actor.id,
        comments: input.comments?.trim() ?? '',
        decidedAt: new Date(),
      },
      update: {
        status: input.decision,
        approverId: actor.id,
        comments: input.comments?.trim() ?? '',
        decidedAt: new Date(),
      },
      include: {
        assignedApprover: { select: { name: true } },
        approver: { select: { name: true } },
      },
    });

    if (input.decision === 'APPROVED') {
      await tx.offboardingCase.update({
        where: { id: offCase.id },
        data: { status: 'PENDING_APPROVAL' },
      });
    } else {
      await tx.offboardingCase.update({
        where: { id: offCase.id },
        data: { status: 'IN_PROGRESS' },
      });
    }

    await tx.offboardingHistory.create({
      data: {
        workspaceId,
        caseId: offCase.id,
        actionType: `APPROVAL_${input.decision}`,
        actorId: actor.id,
        actorName: actor.name,
        actorEmail: actor.email,
        details: `${input.approvalType} clearance ${input.decision.toLowerCase()}${input.comments?.trim() ? `: ${input.comments.trim()}` : '.'}`,
      },
    });

    return approval;
  });

  await recordAuditLog({
    actor,
    action: 'OFFBOARDING_APPROVAL_DECIDED',
    targetType: 'OFFBOARDING_CASE',
    targetId: offCase.id,
    targetLabel: `${offCase.caseNumber} · ${input.approvalType}`,
    metadata: {
      approvalType: input.approvalType,
      decision: input.decision,
    },
  });

  await NotificationDispatcherService.dispatch({
    workspaceId,
    recipientIds: [
      offCase.hrOwnerId,
      offCase.initiatedById,
      offCase.managerId,
    ].filter((id): id is string => Boolean(id) && id !== offCase.employeeId),
    actorId: actor.id,
    category: 'HR',
    eventType: 'HR_OFFBOARDING_APPROVAL_DECIDED',
    severity: input.decision === 'REJECTED' ? 'WARNING' : 'INFO',
    title: `Offboarding ${input.approvalType} gate ${input.decision.toLowerCase()}: ${offCase.caseNumber}`,
    message: `${actor.name} marked the ${input.approvalType} offboarding gate as ${input.decision}.`,
    link: `/hr/offboarding/${offCase.id}`,
    targetId: offCase.id,
    targetType: 'offboarding_case',
  });

  return {
    id: updated.id,
    caseId: updated.caseId,
    approvalType: updated.approvalType as OffboardingApprovalTypeKey,
    status: updated.status as OffboardingApprovalStatusKey,
    assignedApproverId: updated.assignedApproverId,
    assignedApproverName: updated.assignedApprover?.name ?? null,
    approverId: updated.approverId,
    approverName: updated.approver?.name ?? null,
    comments: updated.comments,
    decidedAt: updated.decidedAt ? updated.decidedAt.toISOString() : null,
  };
}

export async function completeOffboardingCase(
  actor: AuthUser,
  workspaceId: string,
  input: {
    caseId: string;
    overrideUsed?: boolean;
    overrideReason?: string;
  }
): Promise<OffboardingCaseDTO> {
  const existing = await prisma.offboardingCase.findUnique({
    where: { id: input.caseId },
    include: {
      employee: {
        select: {
          id: true,
          name: true,
          email: true,
          role: { select: { isAdmin: true, name: true } },
        },
      },
      tasks: { select: { isRequired: true, status: true, title: true } },
      approvals: { select: { approvalType: true, status: true } },
    },
  });
  if (!existing || existing.workspaceId !== workspaceId) {
    throw new AuthError('Offboarding case not found.', 404);
  }
  if (existing.status === 'COMPLETED') {
    throw new AuthError('This offboarding case is already completed.', 400);
  }
  if (existing.status === 'CANCELLED') {
    throw new AuthError('Cancelled offboarding cases cannot be completed.', 400);
  }

  assertNotSelfOffboardingAction(actor.id, existing.employeeId, 'complete');

  if (
    (existing.employee.role.isAdmin || existing.employee.role.name === 'ADMIN') &&
    !actor.isAdmin
  ) {
    throw new AuthError(
      'Forbidden: only a Workspace Admin can finalize offboarding for an ADMIN account.',
      403
    );
  }

  const readiness = evaluateOffboardingCompletionReadiness({
    tasks: existing.tasks,
    approvals: existing.approvals,
    overrideUsed: input.overrideUsed,
    overrideReason: input.overrideReason,
  });

  if (!readiness.ready) {
    if (input.overrideUsed) {
      throw new AuthError(
        'Completion override requires a detailed mandatory reason (at least 10 characters).',
        400
      );
    }
    throw new AuthError(
      `Cannot complete offboarding yet: ${readiness.blockers.join(' ')}`,
      400
    );
  }

  const now = new Date();
  const revocationSummary = await prisma.$transaction(async (tx) => {
    // 1. Deactivate user & bump tokenVersion for immediate session invalidation
    await tx.user.update({
      where: { id: existing.employeeId },
      data: {
        status: 'INACTIVE',
        offboardedAt: now,
        tokenVersion: { increment: 1 },
        teamId: null,
      },
    });

    // Clear active lead/head positions cleanly
    await tx.team.updateMany({
      where: { workspaceId, leadId: existing.employeeId },
      data: { leadId: null },
    });
    await tx.department.updateMany({
      where: { workspaceId, headId: existing.employeeId },
      data: { headId: null },
    });

    // 2. Idempotently revoke active FinanceModuleAccess (preserves historical schedules/payments)
    const finRevoked = await tx.financeModuleAccess.updateMany({
      where: { workspaceId, userId: existing.employeeId, isActive: true },
      data: {
        isActive: false,
        revokedAt: now,
        notes: `Revoked automatically during offboarding case ${existing.caseNumber}`,
      },
    });

    // 3. Idempotently revoke active DriveFolderPermission rows
    const driveRevoked = await tx.driveFolderPermission.updateMany({
      where: { workspaceId, userId: existing.employeeId, revokedAt: null },
      data: { revokedAt: now },
    });

    // 4. Idempotently remove shared Vault memberships & key envelopes and revoke Vault devices
    const sharedVaults = await tx.vault.findMany({
      where: { workspaceId, isPersonal: false },
      select: { id: true },
    });
    const sharedVaultIds = sharedVaults.map((v) => v.id);

    let vaultMembersRemoved = 0;
    if (sharedVaultIds.length > 0) {
      const delMembers = await tx.vaultMember.deleteMany({
        where: {
          userId: existing.employeeId,
          vaultId: { in: sharedVaultIds },
        },
      });
      await tx.vaultKeyEnvelope.deleteMany({
        where: {
          userId: existing.employeeId,
          vaultId: { in: sharedVaultIds },
        },
      });
      vaultMembersRemoved = delMembers.count;
    }

    const vaultDevicesRevoked = await tx.vaultDevice.updateMany({
      where: { workspaceId, userId: existing.employeeId, revokedAt: null },
      data: { revokedAt: now },
    });

    // 4b. Purge encrypted biometric embeddings and consent state on offboarding
    const biometricPurge = await purgeEmployeeBiometricsInTransaction(tx, {
      workspaceId,
      employeeId: existing.employeeId,
    });

    // 5. Mark case completed
    const completedCase = await tx.offboardingCase.update({
      where: { id: existing.id },
      data: {
        status: 'COMPLETED',
        accessRevokedAt: now,
        completedAt: now,
        completedById: actor.id,
        overrideUsed: !readiness.canCompleteNormally && Boolean(input.overrideUsed),
        overrideReason:
          !readiness.canCompleteNormally && input.overrideUsed
            ? (input.overrideReason?.trim() ?? '')
            : '',
      },
      include: CASE_INCLUDE,
    });

    await tx.offboardingHistory.create({
      data: {
        workspaceId,
        caseId: existing.id,
        actionType:
          !readiness.canCompleteNormally && input.overrideUsed
            ? 'CASE_COMPLETED_WITH_OVERRIDE'
            : 'CASE_COMPLETED',
        actorId: actor.id,
        actorName: actor.name,
        actorEmail: actor.email,
        details: `Offboarding completed and cross-module access revoked (Finance: ${finRevoked.count}, Drive: ${driveRevoked.count}, Shared Vaults: ${vaultMembersRemoved}, Vault Devices: ${vaultDevicesRevoked.count}).`,
        metadataJson: JSON.stringify({
          overrideUsed: !readiness.canCompleteNormally && Boolean(input.overrideUsed),
          financeRevoked: finRevoked.count,
          driveRevoked: driveRevoked.count,
          vaultMembersRemoved,
          vaultDevicesRevoked: vaultDevicesRevoked.count,
        }),
      },
    });

    return {
      completedCase,
      financeRevoked: finRevoked.count,
      driveRevoked: driveRevoked.count,
      vaultMembersRemoved,
      vaultDevicesRevoked: vaultDevicesRevoked.count,
      biometricPurgedCount: biometricPurge.purgedCount,
      biometricSnapshotKeys: biometricPurge.snapshotStorageKeys,
    };
  });

  if (revocationSummary.biometricSnapshotKeys.length > 0) {
    for (const key of revocationSummary.biometricSnapshotKeys) {
      await removeBiometricSnapshotPrivate(key);
    }
  }

  if (revocationSummary.biometricPurgedCount > 0) {
    await recordAuditLog({
      actor,
      action: 'BIOMETRIC_RETENTION_PURGED',
      targetType: 'EMPLOYEE_BIOMETRIC',
      targetId: existing.employeeId,
      targetLabel: `${existing.employee.name} (Offboarding ${existing.caseNumber})`,
      metadata: {
        offboardingCaseId: existing.id,
        snapshotsDeleted: revocationSummary.biometricSnapshotKeys.length,
      },
    });
  }

  if (revocationSummary.driveRevoked > 0) {
    await recordDriveActivityLog({
      workspaceId,
      actorId: actor.id,
      action: 'PERMISSION_REVOKED',
      targetLabel: `${existing.employee.name} (${revocationSummary.driveRevoked} Drive grants via ${existing.caseNumber})`,
    });
  }

  if (revocationSummary.financeRevoked > 0) {
    await recordAuditLog({
      actor,
      action: 'finance.access.revoked',
      targetType: 'FINANCE_ACCESS',
      targetId: existing.employeeId,
      targetLabel: `${existing.employee.name} (${existing.employee.email})`,
      metadata: {
        workspaceId,
        offboardingCaseId: existing.id,
        caseNumber: existing.caseNumber,
      },
    });
  }

  await recordAuditLog({
    actor,
    action:
      !readiness.canCompleteNormally && input.overrideUsed
        ? 'OFFBOARDING_OVERRIDE_COMPLETED'
        : 'OFFBOARDING_COMPLETED',
    targetType: 'OFFBOARDING_CASE',
    targetId: existing.id,
    targetLabel: `${existing.caseNumber} · ${existing.employee.name}`,
    metadata: {
      employeeId: existing.employeeId,
      overrideUsed: !readiness.canCompleteNormally && Boolean(input.overrideUsed),
      overrideReason:
        !readiness.canCompleteNormally && input.overrideUsed
          ? (input.overrideReason?.trim() ?? '')
          : undefined,
      financeRevoked: revocationSummary.financeRevoked,
      driveRevoked: revocationSummary.driveRevoked,
      vaultMembersRemoved: revocationSummary.vaultMembersRemoved,
      vaultDevicesRevoked: revocationSummary.vaultDevicesRevoked,
      sessionRevoked: true,
    },
  });

  await NotificationDispatcherService.dispatch({
    workspaceId,
    recipientIds: [
      existing.hrOwnerId,
      existing.managerId,
      existing.initiatedById,
    ].filter((id): id is string => Boolean(id) && id !== existing.employeeId),
    actorId: actor.id,
    category: 'HR',
    eventType: 'HR_OFFBOARDING_COMPLETED',
    severity: 'SUCCESS',
    title: `Offboarding finalized: ${existing.caseNumber}`,
    message: `${actor.name} completed offboarding case ${existing.caseNumber} and revoked module access.`,
    link: `/hr/offboarding/${existing.id}`,
    targetId: existing.id,
    targetType: 'offboarding_case',
    idempotencyKey: `offboarding-completed:${existing.id}`,
  });

  invalidateAuthCache(existing.employeeId);
  return serializeOffboardingCase(revocationSummary.completedCase);
}

export async function cancelOffboardingCase(
  actor: AuthUser,
  workspaceId: string,
  caseId: string,
  reason: string
): Promise<OffboardingCaseDTO> {
  const existing = await prisma.offboardingCase.findUnique({
    where: { id: caseId },
    select: { id: true, workspaceId: true, status: true, caseNumber: true },
  });
  if (!existing || existing.workspaceId !== workspaceId) {
    throw new AuthError('Offboarding case not found.', 404);
  }
  if (existing.status === 'COMPLETED' || existing.status === 'CANCELLED') {
    throw new AuthError('Completed or already cancelled cases cannot be cancelled.', 400);
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.offboardingCase.update({
      where: { id: existing.id },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancellationReason: reason.trim(),
      },
      include: CASE_INCLUDE,
    });

    await tx.offboardingHistory.create({
      data: {
        workspaceId,
        caseId: existing.id,
        actionType: 'CASE_CANCELLED',
        actorId: actor.id,
        actorName: actor.name,
        actorEmail: actor.email,
        details: `Offboarding case cancelled: ${reason.trim()}`,
      },
    });

    return row;
  });

  await recordAuditLog({
    actor,
    action: 'OFFBOARDING_CANCELLED',
    targetType: 'OFFBOARDING_CASE',
    targetId: existing.id,
    targetLabel: existing.caseNumber,
    metadata: { reason: reason.trim() },
  });

  return serializeOffboardingCase(updated);
}
