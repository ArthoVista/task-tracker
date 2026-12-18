import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { recordAuditLog } from '@/lib/audit';
import { AuthError, type AuthUser } from '@/lib/rbac';
import { todayYmdLocal } from '@/lib/domain-helpers';
import { NotificationDispatcherService } from '@/features/notifications/services';
import type {
  NotificationCategory,
  NotificationSeverity,
} from '@/features/notifications/types';
import type { EmploymentType, UserStatus } from '@/types';
import {
  DEFAULT_ONBOARDING_CHECKLIST_ITEMS,
  DEFAULT_ONBOARDING_TEMPLATE_PRESETS,
  DEFAULT_REQUIRED_DOC_CATEGORIES,
} from '../constants/navigation';
import { assertSelfOnboardingItemEditable } from '../lib/authorization';
import {
  findHrActiveUsersByIds,
  findHrDepartmentInWorkspace,
  findHrRoleById,
} from '../repositories';
import {
  listEmployeeDocuments,
  parseRequiredDocumentCategories,
} from './employee-document.service';
import type {
  EmployeeDocumentCategoryKey,
  EmployeeOnboardingDetailDTO,
  EmployeeOnboardingItemDTO,
  EmployeeOnboardingSummaryDTO,
  OnboardingAcknowledgementDTO,
  OnboardingDashboardDTO,
  OnboardingItemStatusKey,
  OnboardingOwnerTypeKey,
  OnboardingPhaseKey,
  OnboardingRecordStatusKey,
  OnboardingTemplateDTO,
  OnboardingTemplateItemDTO,
} from '../types';

export function computeOffsetDateYmd(
  baseYmd: string,
  offsetDays: number
): string {
  const base = new Date(`${baseYmd}T00:00:00.000Z`);
  if (Number.isNaN(base.getTime())) return baseYmd;
  base.setUTCDate(base.getUTCDate() + offsetDays);
  return base.toISOString().slice(0, 10);
}

export function computeOnboardingProgressPct(
  items: Array<{ status: string }>
): number {
  if (items.length === 0) return 0;
  const completedCount = items.filter(
    (item) => item.status === 'COMPLETED' || item.status === 'SKIPPED'
  ).length;
  return Math.round((completedCount / items.length) * 100);
}

export function evaluateOnboardingCompletionReadiness(input: {
  items: Array<{ isMandatory: boolean; status: string }>;
  policyAcknowledged: boolean;
}): {
  ready: boolean;
  remainingMandatory: number;
  missingPolicyAck: boolean;
  blockers: string[];
} {
  const incompleteMandatory = input.items.filter(
    (i) => i.isMandatory && i.status !== 'COMPLETED' && i.status !== 'SKIPPED'
  );
  const blockers: string[] = [];
  if (incompleteMandatory.length > 0) {
    blockers.push(
      `${incompleteMandatory.length} mandatory onboarding item(s) remain incomplete.`
    );
  }
  const missingPolicyAck = !input.policyAcknowledged;
  if (missingPolicyAck) {
    blockers.push('Company policies acknowledgement has not been signed.');
  }

  return {
    ready: incompleteMandatory.length === 0 && !missingPolicyAck,
    remainingMandatory: incompleteMandatory.length,
    missingPolicyAck,
    blockers,
  };
}

/**
 * Creates an HR notification via NotificationDispatcherService using
 * `UNREAD_OR_SAME_DAY` deduplication (`OR: [{ read: false }, { createdAt: { gte: startOfDay } }]`).
 */
export async function createDeduplicatedNotification(
  db: Prisma.TransactionClient | typeof prisma,
  input: {
    workspaceId?: string;
    actorId?: string | null;
    category?: NotificationCategory;
    eventType?: string;
    severity?: NotificationSeverity;
    userId: string;
    title: string;
    message: string;
    link: string;
    targetId: string;
    targetType: string;
  }
): Promise<boolean> {
  const result = await NotificationDispatcherService.dispatch({
    workspaceId: input.workspaceId ?? 'default',
    recipientIds: [input.userId],
    actorId: input.actorId ?? null,
    category: input.category ?? 'HR',
    eventType: input.eventType ?? 'HR_NOTIFICATION',
    severity: input.severity ?? 'INFO',
    title: input.title,
    message: input.message,
    timestamp: 'Just now',
    link: input.link,
    targetId: input.targetId,
    targetType: input.targetType,
    deduplicate: 'UNREAD_OR_SAME_DAY',
    excludeActor: false,
    skipRecipientUserValidation: true,
    db,
  });
  return result.createdCount > 0;
}

export async function createDeduplicatedNotificationsBatch(
  db: Prisma.TransactionClient | typeof prisma,
  inputs: Array<{
    workspaceId?: string;
    actorId?: string | null;
    category?: NotificationCategory;
    eventType?: string;
    severity?: NotificationSeverity;
    userId: string;
    title: string;
    message: string;
    link: string;
    targetId: string;
    targetType: string;
  }>
): Promise<number> {
  if (inputs.length === 0) return 0;

  const workspaceId = inputs[0]?.workspaceId ?? 'default';
  const result = await NotificationDispatcherService.dispatchBatch({
    workspaceId,
    deduplicate: 'UNREAD_OR_SAME_DAY',
    excludeActor: false,
    skipRecipientUserValidation: true,
    db,
    items: inputs.map((input) => ({
      recipientId: input.userId,
      actorId: input.actorId ?? null,
      category: input.category ?? 'HR',
      eventType: input.eventType ?? 'HR_NOTIFICATION',
      severity: input.severity ?? 'INFO',
      title: input.title,
      message: input.message,
      timestamp: 'Just now',
      link: input.link,
      targetId: input.targetId,
      targetType: input.targetType,
    })),
  });

  return result.createdCount;
}

const TEMPLATE_INCLUDE = {
  department: { select: { id: true, name: true } },
  role: { select: { id: true, name: true } },
  items: {
    orderBy: [{ sortOrder: 'asc' as const }, { dueDaysOffset: 'asc' as const }],
    include: { assignedUser: { select: { id: true, name: true } } },
  },
  _count: { select: { onboardings: true } },
};

function mapTemplateRow(
  row: Prisma.OnboardingTemplateGetPayload<{ include: typeof TEMPLATE_INCLUDE }>
): OnboardingTemplateDTO {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    departmentId: row.departmentId,
    departmentName: row.department?.name ?? null,
    roleId: row.roleId,
    roleName: row.role?.name ?? null,
    employmentType: (row.employmentType as EmploymentType | null) ?? null,
    requiredDocCategories: parseRequiredDocumentCategories(
      row.requiredDocCategories
    ),
    policyTitle: row.policyTitle,
    policySummary: row.policySummary,
    isDefault: row.isDefault,
    isActive: row.isActive,
    isArchived: row.isArchived,
    itemCount: row.items.length,
    usageCount: row._count.onboardings,
    items: row.items.map(
      (it): OnboardingTemplateItemDTO => ({
        id: it.id,
        phase: it.phase as OnboardingPhaseKey,
        title: it.title,
        description: it.description,
        ownerType: it.ownerType as OnboardingOwnerTypeKey,
        assignedUserId: it.assignedUserId,
        assignedUserName: it.assignedUser?.name ?? null,
        dueDaysOffset: it.dueDaysOffset,
        isMandatory: it.isMandatory,
        requiresDocument: it.requiresDocument,
        documentCategory:
          (it.documentCategory as EmployeeDocumentCategoryKey | null) ?? null,
        sortOrder: it.sortOrder,
      })
    ),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function ensureDefaultOnboardingTemplates(
  workspaceId: string,
  actorId?: string
): Promise<OnboardingTemplateDTO[]> {
  const existingCount = await prisma.onboardingTemplate.count({
    where: { workspaceId },
  });

  if (existingCount === 0) {
    const depts = await prisma.department.findMany({
      where: { workspaceId, isActive: true },
      select: { id: true, name: true },
    });
    const deptByName = new Map(
      depts.map((d) => [d.name.trim().toLowerCase(), d.id])
    );

    await Promise.all(
      DEFAULT_ONBOARDING_TEMPLATE_PRESETS.map((preset) => {
        const deptId = preset.departmentNameHint
          ? deptByName.get(preset.departmentNameHint.toLowerCase()) ?? null
          : null;
        const mergedItems = [
          ...DEFAULT_ONBOARDING_CHECKLIST_ITEMS,
          ...(preset.extraItems ?? []),
        ];

        return prisma.onboardingTemplate.create({
          data: {
            workspaceId,
            name: preset.name,
            description: preset.description,
            departmentId: deptId,
            employmentType: preset.employmentType ?? null,
            requiredDocCategories: DEFAULT_REQUIRED_DOC_CATEGORIES.join(','),
            isDefault: preset.isDefault,
            isActive: true,
            isArchived: false,
            createdById: actorId ?? null,
            items: {
              create: mergedItems.map((item, idx) => ({
                workspaceId,
                phase: item.phase,
                title: item.title,
                description: item.description,
                ownerType: item.ownerType,
                dueDaysOffset: item.dueDaysOffset,
                isMandatory: item.isMandatory,
                requiresDocument: item.requiresDocument,
                documentCategory: item.documentCategory ?? null,
                sortOrder: idx,
              })),
            },
          },
        });
      })
    );
  }

  const templates = await prisma.onboardingTemplate.findMany({
    where: { workspaceId },
    orderBy: [{ isDefault: 'desc' }, { isArchived: 'asc' }, { name: 'asc' }],
    include: TEMPLATE_INCLUDE,
  });

  return templates.map(mapTemplateRow);
}

export async function listOnboardingTemplates(
  workspaceId: string,
  options?: { includeArchived?: boolean; activeOnly?: boolean }
): Promise<OnboardingTemplateDTO[]> {
  await ensureDefaultOnboardingTemplates(workspaceId);
  const templates = await prisma.onboardingTemplate.findMany({
    where: {
      workspaceId,
      ...(!options?.includeArchived && !options?.activeOnly
        ? { isArchived: false }
        : {}),
      ...(options?.activeOnly ? { isActive: true, isArchived: false } : {}),
    },
    orderBy: [{ isDefault: 'desc' }, { isArchived: 'asc' }, { name: 'asc' }],
    include: TEMPLATE_INCLUDE,
  });
  return templates.map(mapTemplateRow);
}

export async function createOnboardingTemplate(
  actor: AuthUser,
  workspaceId: string,
  input: {
    name: string;
    description: string;
    departmentId?: string | null;
    roleId?: string | null;
    employmentType?: EmploymentType | null;
    requiredDocCategories: EmployeeDocumentCategoryKey[];
    policyTitle?: string;
    policySummary?: string;
    items: Array<{
      phase: OnboardingPhaseKey;
      title: string;
      description: string;
      ownerType: OnboardingOwnerTypeKey;
      assignedUserId?: string | null;
      dueDaysOffset: number;
      isMandatory: boolean;
      requiresDocument: boolean;
      documentCategory?: EmployeeDocumentCategoryKey | null;
    }>;
  }
): Promise<OnboardingTemplateDTO> {
  const assigneeIds = Array.from(
    new Set(
      input.items
        .map((i) => i.assignedUserId)
        .filter((id): id is string => Boolean(id))
    )
  );
  const [dept, role, validAssignees] = await Promise.all([
    input.departmentId
      ? findHrDepartmentInWorkspace(input.departmentId, workspaceId)
      : Promise.resolve(null),
    input.roleId ? findHrRoleById(input.roleId) : Promise.resolve(null),
    findHrActiveUsersByIds(assigneeIds, workspaceId),
  ]);

  if (input.departmentId && !dept) {
    throw new AuthError(
      'Selected department does not belong to this workspace.',
      400
    );
  }
  if (input.roleId && !role) {
    throw new AuthError('Selected role not found.', 400);
  }
  if (validAssignees.length !== assigneeIds.length) {
    throw new AuthError(
      'All template task assignees must be active workspace members.',
      400
    );
  }

  const created = await prisma.onboardingTemplate.create({
    data: {
      workspaceId,
      name: input.name,
      description: input.description,
      departmentId: input.departmentId || null,
      roleId: input.roleId || null,
      employmentType: input.employmentType || null,
      requiredDocCategories:
        input.requiredDocCategories.length > 0
          ? input.requiredDocCategories.join(',')
          : DEFAULT_REQUIRED_DOC_CATEGORIES.join(','),
      ...(input.policyTitle ? { policyTitle: input.policyTitle } : {}),
      ...(input.policySummary ? { policySummary: input.policySummary } : {}),
      isDefault: false,
      isActive: true,
      isArchived: false,
      createdById: actor.id,
      items: {
        create: input.items.map((item, idx) => ({
          workspaceId,
          phase: item.phase,
          title: item.title,
          description: item.description,
          ownerType: item.ownerType,
          assignedUserId: item.assignedUserId || null,
          dueDaysOffset: item.dueDaysOffset,
          isMandatory: item.isMandatory,
          requiresDocument: item.requiresDocument,
          documentCategory: item.documentCategory || null,
          sortOrder: idx,
        })),
      },
    },
    include: TEMPLATE_INCLUDE,
  });

  await recordAuditLog({
    actor,
    action: 'ONBOARDING_TEMPLATE_CREATED',
    targetType: 'ONBOARDING_TEMPLATE',
    targetId: created.id,
    targetLabel: created.name,
    metadata: { itemCount: created.items.length },
  });

  return mapTemplateRow(created);
}

export async function updateOnboardingTemplate(
  actor: AuthUser,
  workspaceId: string,
  input: {
    templateId: string;
    name: string;
    description: string;
    departmentId?: string | null;
    roleId?: string | null;
    employmentType?: EmploymentType | null;
    requiredDocCategories: EmployeeDocumentCategoryKey[];
    policyTitle?: string;
    policySummary?: string;
    isActive?: boolean;
    items: Array<{
      phase: OnboardingPhaseKey;
      title: string;
      description: string;
      ownerType: OnboardingOwnerTypeKey;
      assignedUserId?: string | null;
      dueDaysOffset: number;
      isMandatory: boolean;
      requiresDocument: boolean;
      documentCategory?: EmployeeDocumentCategoryKey | null;
    }>;
  }
): Promise<OnboardingTemplateDTO> {
  const existing = await prisma.onboardingTemplate.findUnique({
    where: { id: input.templateId },
    select: { id: true, workspaceId: true, isArchived: true },
  });
  if (!existing || existing.workspaceId !== workspaceId) {
    throw new AuthError('Onboarding template not found.', 404);
  }
  if (existing.isArchived) {
    throw new AuthError('Archived templates cannot be edited directly. Restore or duplicate first.', 400);
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.onboardingTemplateItem.deleteMany({
      where: { templateId: existing.id },
    });

    return tx.onboardingTemplate.update({
      where: { id: existing.id },
      data: {
        name: input.name,
        description: input.description,
        departmentId: input.departmentId || null,
        roleId: input.roleId || null,
        employmentType: input.employmentType || null,
        requiredDocCategories:
          input.requiredDocCategories.length > 0
            ? input.requiredDocCategories.join(',')
            : DEFAULT_REQUIRED_DOC_CATEGORIES.join(','),
        ...(input.policyTitle ? { policyTitle: input.policyTitle } : {}),
        ...(input.policySummary ? { policySummary: input.policySummary } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        items: {
          create: input.items.map((item, idx) => ({
            workspaceId,
            phase: item.phase,
            title: item.title,
            description: item.description,
            ownerType: item.ownerType,
            assignedUserId: item.assignedUserId || null,
            dueDaysOffset: item.dueDaysOffset,
            isMandatory: item.isMandatory,
            requiresDocument: item.requiresDocument,
            documentCategory: item.documentCategory || null,
            sortOrder: idx,
          })),
        },
      },
      include: TEMPLATE_INCLUDE,
    });
  });

  await recordAuditLog({
    actor,
    action: 'ONBOARDING_TEMPLATE_UPDATED',
    targetType: 'ONBOARDING_TEMPLATE',
    targetId: updated.id,
    targetLabel: updated.name,
    metadata: { itemCount: updated.items.length },
  });

  return mapTemplateRow(updated);
}

export async function duplicateOnboardingTemplate(
  actor: AuthUser,
  workspaceId: string,
  templateId: string
): Promise<OnboardingTemplateDTO> {
  const source = await prisma.onboardingTemplate.findUnique({
    where: { id: templateId },
    include: { items: { orderBy: { sortOrder: 'asc' } } },
  });
  if (!source || source.workspaceId !== workspaceId) {
    throw new AuthError('Source onboarding template not found.', 404);
  }

  const copy = await prisma.onboardingTemplate.create({
    data: {
      workspaceId,
      name: `${source.name} (Copy)`,
      description: source.description,
      departmentId: source.departmentId,
      roleId: source.roleId,
      employmentType: source.employmentType,
      requiredDocCategories: source.requiredDocCategories,
      policyTitle: source.policyTitle,
      policySummary: source.policySummary,
      isDefault: false,
      isActive: true,
      isArchived: false,
      createdById: actor.id,
      items: {
        create: source.items.map((item, idx) => ({
          workspaceId,
          phase: item.phase,
          title: item.title,
          description: item.description,
          ownerType: item.ownerType,
          assignedUserId: item.assignedUserId,
          dueDaysOffset: item.dueDaysOffset,
          isMandatory: item.isMandatory,
          requiresDocument: item.requiresDocument,
          documentCategory: item.documentCategory,
          sortOrder: idx,
        })),
      },
    },
    include: TEMPLATE_INCLUDE,
  });

  await recordAuditLog({
    actor,
    action: 'ONBOARDING_TEMPLATE_DUPLICATED',
    targetType: 'ONBOARDING_TEMPLATE',
    targetId: copy.id,
    targetLabel: copy.name,
    metadata: { sourceTemplateId: source.id },
  });

  return mapTemplateRow(copy);
}

export async function toggleOnboardingTemplateState(
  actor: AuthUser,
  workspaceId: string,
  templateId: string,
  patch: { isActive?: boolean; isArchived?: boolean }
): Promise<OnboardingTemplateDTO> {
  const existing = await prisma.onboardingTemplate.findUnique({
    where: { id: templateId },
    select: { id: true, workspaceId: true, name: true },
  });
  if (!existing || existing.workspaceId !== workspaceId) {
    throw new AuthError('Onboarding template not found.', 404);
  }

  const updated = await prisma.onboardingTemplate.update({
    where: { id: existing.id },
    data: {
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
      ...(patch.isArchived !== undefined
        ? {
            isArchived: patch.isArchived,
            ...(patch.isArchived ? { isActive: false } : {}),
          }
        : {}),
    },
    include: TEMPLATE_INCLUDE,
  });

  await recordAuditLog({
    actor,
    action: patch.isArchived
      ? 'ONBOARDING_TEMPLATE_ARCHIVED'
      : 'ONBOARDING_TEMPLATE_STATE_UPDATED',
    targetType: 'ONBOARDING_TEMPLATE',
    targetId: updated.id,
    targetLabel: updated.name,
    metadata: patch,
  });

  return mapTemplateRow(updated);
}

const ONBOARDING_SUMMARY_INCLUDE = {
  employee: {
    select: {
      id: true,
      name: true,
      email: true,
      employeeCode: true,
      status: true,
      roleTitle: true,
      employmentType: true,
      department: { select: { id: true, name: true } },
      team: { select: { id: true, name: true } },
    },
  },
  template: { select: { id: true, name: true } },
  hrOwner: { select: { id: true, name: true } },
  manager: { select: { id: true, name: true } },
  items: {
    select: {
      id: true,
      status: true,
      isMandatory: true,
      dueDate: true,
    },
  },
  acknowledgements: { select: { id: true, policyKey: true } },
};

function mapOnboardingSummary(
  row: Prisma.EmployeeOnboardingGetPayload<{
    include: typeof ONBOARDING_SUMMARY_INCLUDE;
  }>,
  todayYmd: string
): EmployeeOnboardingSummaryDTO {
  const completedItems = row.items.filter(
    (i) => i.status === 'COMPLETED' || i.status === 'SKIPPED'
  ).length;
  const mandatoryRemaining = row.items.filter(
    (i) => i.isMandatory && i.status !== 'COMPLETED' && i.status !== 'SKIPPED'
  ).length;
  const overdueItems = row.items.filter(
    (i) =>
      i.status !== 'COMPLETED' &&
      i.status !== 'SKIPPED' &&
      Boolean(i.dueDate) &&
      i.dueDate < todayYmd
  ).length;

  return {
    id: row.id,
    onboardingCode: row.onboardingCode,
    employeeId: row.employeeId,
    employeeName: row.employee.name,
    employeeEmail: row.employee.email,
    employeeCode: row.employee.employeeCode,
    employeeStatus: row.employee.status as UserStatus,
    departmentName: row.employee.department.name,
    teamName: row.employee.team?.name ?? null,
    roleTitle: row.employee.roleTitle,
    employmentType: row.employee.employmentType as EmploymentType,
    templateId: row.templateId,
    templateName: row.template?.name ?? null,
    hrOwnerId: row.hrOwnerId,
    hrOwnerName: row.hrOwner?.name ?? null,
    managerId: row.managerId,
    managerName: row.manager?.name ?? null,
    joiningDate: row.joiningDate,
    targetEndDate: row.targetEndDate,
    status: row.status as OnboardingRecordStatusKey,
    progressPct: row.progressPct,
    totalItems: row.items.length,
    completedItems,
    mandatoryRemaining,
    overdueItems,
    policyAcknowledged: row.acknowledgements.length > 0,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  };
}

export async function initiateOnboardingInsideTransaction(
  tx: Prisma.TransactionClient,
  input: {
    workspaceId: string;
    actor: Pick<AuthUser, 'id' | 'name' | 'email' | 'roleName'>;
    employeeId: string;
    templateId?: string | null;
    joiningDate: string;
    hrOwnerId?: string | null;
    managerId?: string | null;
    hrNotes?: string;
  }
) {
  const employee = await tx.user.findUnique({
    where: { id: input.employeeId },
    select: {
      id: true,
      workspaceId: true,
      name: true,
      email: true,
      status: true,
      deletedAt: true,
      managerId: true,
      departmentId: true,
      employmentType: true,
    },
  });
  if (
    !employee ||
    employee.workspaceId !== input.workspaceId ||
    employee.status !== 'ACTIVE' ||
    employee.deletedAt !== null
  ) {
    throw new AuthError(
      'Onboarding can only be initiated for an active employee in this workspace.',
      400
    );
  }

  const openExisting = await tx.employeeOnboarding.findFirst({
    where: {
      workspaceId: input.workspaceId,
      employeeId: employee.id,
      status: { in: ['NOT_STARTED', 'IN_PROGRESS', 'ON_HOLD'] },
    },
    select: { id: true, onboardingCode: true },
  });
  if (openExisting) {
    throw new AuthError(
      `An active onboarding record (${openExisting.onboardingCode}) already exists for this employee.`,
      400
    );
  }

  const template = input.templateId
    ? await tx.onboardingTemplate.findFirst({
        where: {
          id: input.templateId,
          workspaceId: input.workspaceId,
          isArchived: false,
        },
        include: { items: { orderBy: [{ sortOrder: 'asc' }, { dueDaysOffset: 'asc' }] } },
      })
    : await tx.onboardingTemplate.findFirst({
        where: {
          workspaceId: input.workspaceId,
          isDefault: true,
          isArchived: false,
        },
        include: { items: { orderBy: [{ sortOrder: 'asc' }, { dueDaysOffset: 'asc' }] } },
      });

  if (!template) {
    throw new AuthError('Onboarding checklist template not found.', 404);
  }

  const resolvedHrOwnerId = input.hrOwnerId || input.actor.id;
  const resolvedManagerId = input.managerId || employee.managerId || null;

  const refEntries: Array<readonly [string, string]> = [
    ['HR Owner', resolvedHrOwnerId],
    ...(resolvedManagerId
      ? ([['Reporting Manager', resolvedManagerId]] as const)
      : []),
  ];
  if (refEntries.length > 0) {
    const uniqueRefIds = Array.from(new Set(refEntries.map(([, id]) => id)));
    const foundRefs = await tx.user.findMany({
      where: {
        id: { in: uniqueRefIds },
        workspaceId: input.workspaceId,
        status: 'ACTIVE',
        deletedAt: null,
      },
      select: { id: true },
    });
    const activeRefSet = new Set(foundRefs.map((u) => u.id));
    for (const [label, refId] of refEntries) {
      if (!activeRefSet.has(refId)) {
        throw new AuthError(`${label} must be an active employee in this workspace.`, 400);
      }
    }
  }

  const year =
    input.joiningDate.slice(0, 4) || String(new Date().getUTCFullYear());
  const totalCount = await tx.employeeOnboarding.count({
    where: { workspaceId: input.workspaceId },
  });
  const onboardingCode = `ONB-${year}-${String(totalCount + 1).padStart(3, '0')}`;
  const maxOffset = Math.max(
    30,
    ...template.items.map((item) => item.dueDaysOffset)
  );
  const targetEndDate = computeOffsetDateYmd(input.joiningDate, maxOffset);

  const created = await tx.employeeOnboarding.create({
    data: {
      workspaceId: input.workspaceId,
      onboardingCode,
      employeeId: employee.id,
      templateId: template.id,
      assignedById: input.actor.id,
      hrOwnerId: resolvedHrOwnerId,
      managerId: resolvedManagerId,
      joiningDate: input.joiningDate,
      targetEndDate,
      status: 'NOT_STARTED',
      progressPct: 0,
      hrNotes: input.hrNotes ?? '',
      items: {
        create: template.items.map((item, idx) => {
          const fallbackAssignee =
            item.assignedUserId ||
            (item.ownerType === 'EMPLOYEE'
              ? employee.id
              : item.ownerType === 'MANAGER'
              ? resolvedManagerId
              : item.ownerType === 'HR'
              ? resolvedHrOwnerId
              : null);
          return {
            workspaceId: input.workspaceId,
            templateItemId: item.id,
            phase: item.phase,
            title: item.title,
            description: item.description,
            ownerType: item.ownerType,
            assignedToId: fallbackAssignee,
            dueDate: computeOffsetDateYmd(input.joiningDate, item.dueDaysOffset),
            status: 'PENDING',
            isMandatory: item.isMandatory,
            requiresDocument: item.requiresDocument,
            documentCategory: item.documentCategory,
            sortOrder: idx,
          };
        }),
      },
    },
    include: ONBOARDING_SUMMARY_INCLUDE,
  });

  await tx.user.update({
    where: { id: employee.id },
    data: { onboardingStatus: 'IN_PROGRESS' },
  });

  await createDeduplicatedNotification(tx, {
    workspaceId: input.workspaceId,
    actorId: input.actor.id,
    category: 'HR',
    eventType: 'HR_ONBOARDING_ASSIGNED',
    userId: employee.id,
    title: 'Welcome! Onboarding checklist assigned',
    message: `Your onboarding checklist (${onboardingCode}) using "${template.name}" is ready. Joining date: ${input.joiningDate}.`,
    link: '/dashboard/my-onboarding',
    targetId: created.id,
    targetType: 'EMPLOYEE_ONBOARDING',
  });

  if (resolvedManagerId && resolvedManagerId !== employee.id) {
    await createDeduplicatedNotification(tx, {
      workspaceId: input.workspaceId,
      actorId: input.actor.id,
      category: 'HR',
      eventType: 'HR_ONBOARDING_MANAGER_ASSIGNED',
      userId: resolvedManagerId,
      title: 'New hire onboarding assigned to you',
      message: `${employee.name} starts on ${input.joiningDate}. Review your manager onboarding tasks.`,
      link: `/hr/onboarding/${created.id}`,
      targetId: created.id,
      targetType: 'EMPLOYEE_ONBOARDING',
    });
  }

  return created;
}

export async function initiateEmployeeOnboarding(
  actor: AuthUser,
  workspaceId: string,
  input: {
    employeeId: string;
    templateId?: string | null;
    joiningDate: string;
    hrOwnerId?: string | null;
    managerId?: string | null;
    hrNotes?: string;
  }
): Promise<EmployeeOnboardingSummaryDTO> {
  await ensureDefaultOnboardingTemplates(workspaceId, actor.id);

  const created = await prisma.$transaction((tx) =>
    initiateOnboardingInsideTransaction(tx, {
      workspaceId,
      actor,
      ...input,
    })
  );

  await recordAuditLog({
    actor,
    action: 'ONBOARDING_ASSIGNED',
    targetType: 'EMPLOYEE_ONBOARDING',
    targetId: created.id,
    targetLabel: `${created.onboardingCode} — ${created.employee.name}`,
    metadata: {
      employeeId: created.employeeId,
      templateId: created.templateId,
      joiningDate: created.joiningDate,
    },
  });

  return mapOnboardingSummary(created, todayYmdLocal());
}

export async function getOnboardingDashboardData(
  workspaceId: string,
  input: {
    search?: string;
    status?: 'ALL' | OnboardingRecordStatusKey;
    departmentId?: string;
    page?: number;
    pageSize?: number;
  }
): Promise<OnboardingDashboardDTO> {
  await ensureDefaultOnboardingTemplates(workspaceId);
  const todayYmd = todayYmdLocal();
  const in30DaysYmd = computeOffsetDateYmd(todayYmd, 30);
  const page = Math.max(1, input.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, input.pageSize ?? 10));
  const q = input.search?.trim() ?? '';

  const where: Prisma.EmployeeOnboardingWhereInput = {
    workspaceId,
    ...(input.status && input.status !== 'ALL' ? { status: input.status } : {}),
    ...(input.departmentId && input.departmentId !== 'ALL'
      ? { employee: { departmentId: input.departmentId } }
      : {}),
    ...(q
      ? {
          OR: [
            { onboardingCode: { contains: q, mode: 'insensitive' } },
            { employee: { name: { contains: q, mode: 'insensitive' } } },
            { employee: { email: { contains: q, mode: 'insensitive' } } },
            {
              employee: {
                department: { name: { contains: q, mode: 'insensitive' } },
              },
            },
          ],
        }
      : {}),
  };

  const awaitingWhere: Prisma.UserWhereInput = {
    workspaceId,
    status: 'ACTIVE',
    deletedAt: null,
    onboardingStatus: 'NOT_STARTED',
    onboardingRecords: { none: {} },
  };

  const [
    statusGroups,
    progressAgg,
    overdueTasks,
    upcomingJoinings,
    awaitingOnboardingCount,
    total,
    pagedRecords,
    awaitingUsers,
  ] = await Promise.all([
    prisma.employeeOnboarding.groupBy({
      by: ['status'],
      where: { workspaceId },
      _count: { _all: true },
    }),
    prisma.employeeOnboarding.aggregate({
      where: { workspaceId },
      _avg: { progressPct: true },
    }),
    prisma.employeeOnboardingItem.count({
      where: {
        workspaceId,
        status: { notIn: ['COMPLETED', 'SKIPPED'] },
        dueDate: { not: '', lt: todayYmd },
      },
    }),
    prisma.employeeOnboarding.count({
      where: {
        workspaceId,
        status: { not: 'COMPLETED' },
        joiningDate: { gte: todayYmd, lte: in30DaysYmd },
      },
    }),
    prisma.user.count({ where: awaitingWhere }),
    prisma.employeeOnboarding.count({ where }),
    prisma.employeeOnboarding.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      include: ONBOARDING_SUMMARY_INCLUDE,
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.user.findMany({
      where: awaitingWhere,
      orderBy: { joinedDate: 'desc' },
      select: {
        id: true,
        name: true,
        email: true,
        roleTitle: true,
        employmentType: true,
        joinedDate: true,
        department: { select: { name: true } },
      },
      take: 30,
    }),
  ]);

  let inProgressCount = 0;
  let completedCount = 0;
  for (const g of statusGroups) {
    if (g.status === 'IN_PROGRESS' || g.status === 'NOT_STARTED') {
      inProgressCount += g._count._all;
    } else if (g.status === 'COMPLETED') {
      completedCount += g._count._all;
    }
  }
  const averageCompletionPct =
    progressAgg._avg.progressPct !== null
      ? Math.round(progressAgg._avg.progressPct)
      : 0;

  return {
    metrics: {
      awaitingOnboarding: awaitingOnboardingCount,
      inProgress: inProgressCount,
      completedOnboarding: completedCount,
      overdueTasks,
      upcomingJoinings,
      averageCompletionPct,
    },
    records: pagedRecords.map((r) => mapOnboardingSummary(r, todayYmd)),
    total,
    page,
    pageSize,
    awaitingEmployees: awaitingUsers.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      departmentName: u.department.name,
      roleTitle: u.roleTitle,
      employmentType: u.employmentType as EmploymentType,
      joinedDate: u.joinedDate,
    })),
  };
}

async function buildOnboardingDetailDTO(
  row: Prisma.EmployeeOnboardingGetPayload<{
    include: {
      employee: {
        select: {
          id: true;
          name: true;
          email: true;
          employeeCode: true;
          status: true;
          roleTitle: true;
          employmentType: true;
          department: { select: { id: true, name: true } };
          team: { select: { id: true, name: true } };
        };
      };
      template: {
        select: {
          id: true;
          name: true;
          requiredDocCategories: true;
          policyTitle: true;
          policySummary: true;
        };
      };
      hrOwner: { select: { id: true, name: true } };
      manager: { select: { id: true, name: true } };
      items: {
        orderBy: [{ sortOrder: 'asc' }, { dueDate: 'asc' }];
        include: {
          assignedTo: { select: { id: true, name: true } };
          completedBy: { select: { id: true, name: true } };
          document: { select: { id: true, title: true } };
        };
      };
      acknowledgements: { orderBy: { acknowledgedAt: 'desc' } };
    };
  }>,
  workspaceId: string
): Promise<EmployeeOnboardingDetailDTO> {
  const todayYmd = todayYmdLocal();
  const docsResult = await listEmployeeDocuments(workspaceId, {
    employeeId: row.employeeId,
    includeArchived: false,
    page: 1,
    pageSize: 50,
  });

  const summary = mapOnboardingSummary(
    row as unknown as Prisma.EmployeeOnboardingGetPayload<{
      include: typeof ONBOARDING_SUMMARY_INCLUDE;
    }>,
    todayYmd
  );

  return {
    onboarding: {
      ...summary,
      hrNotes: row.hrNotes,
      holdReason: row.holdReason,
      requiredDocCategories: parseRequiredDocumentCategories(
        row.template?.requiredDocCategories ??
          DEFAULT_REQUIRED_DOC_CATEGORIES.join(',')
      ),
      policyTitle:
        row.template?.policyTitle ??
        'ArthoVista Employee Handbook & Workplace Policies',
      policySummary:
        row.template?.policySummary ??
        'Code of conduct, information security, confidentiality, leave policy, and acceptable workspace usage guidelines.',
    },
    items: row.items.map(
      (it): EmployeeOnboardingItemDTO => ({
        id: it.id,
        onboardingId: it.onboardingId,
        phase: it.phase as OnboardingPhaseKey,
        title: it.title,
        description: it.description,
        ownerType: it.ownerType as OnboardingOwnerTypeKey,
        assignedToId: it.assignedToId,
        assignedToName: it.assignedTo?.name ?? null,
        dueDate: it.dueDate,
        isOverdue:
          it.status !== 'COMPLETED' &&
          it.status !== 'SKIPPED' &&
          Boolean(it.dueDate) &&
          it.dueDate < todayYmd,
        status: it.status as OnboardingItemStatusKey,
        isMandatory: it.isMandatory,
        requiresDocument: it.requiresDocument,
        documentCategory:
          (it.documentCategory as EmployeeDocumentCategoryKey | null) ?? null,
        documentId: it.documentId,
        documentTitle: it.document?.title ?? null,
        employeeNotes: it.employeeNotes,
        reviewerComments: it.reviewerComments,
        completedById: it.completedById,
        completedByName: it.completedBy?.name ?? null,
        completedAt: it.completedAt?.toISOString() ?? null,
        sortOrder: it.sortOrder,
      })
    ),
    acknowledgements: row.acknowledgements.map(
      (ack): OnboardingAcknowledgementDTO => ({
        id: ack.id,
        policyKey: ack.policyKey,
        policyTitle: ack.policyTitle,
        policyVersion: ack.policyVersion,
        notes: ack.notes,
        acknowledgedAt: ack.acknowledgedAt.toISOString(),
      })
    ),
    documents: docsResult.items,
  };
}

const ONBOARDING_DETAIL_INCLUDE = {
  employee: {
    select: {
      id: true,
      name: true,
      email: true,
      employeeCode: true,
      status: true,
      roleTitle: true,
      employmentType: true,
      department: { select: { id: true, name: true } },
      team: { select: { id: true, name: true } },
    },
  },
  template: {
    select: {
      id: true,
      name: true,
      requiredDocCategories: true,
      policyTitle: true,
      policySummary: true,
    },
  },
  hrOwner: { select: { id: true, name: true } },
  manager: { select: { id: true, name: true } },
  items: {
    orderBy: [{ sortOrder: 'asc' as const }, { dueDate: 'asc' as const }],
    include: {
      assignedTo: { select: { id: true, name: true } },
      completedBy: { select: { id: true, name: true } },
      document: { select: { id: true, title: true } },
    },
  },
  acknowledgements: { orderBy: { acknowledgedAt: 'desc' as const } },
};

export async function getEmployeeOnboardingDetail(
  workspaceId: string,
  onboardingId: string
): Promise<EmployeeOnboardingDetailDTO> {
  const row = await prisma.employeeOnboarding.findUnique({
    where: { id: onboardingId },
    include: ONBOARDING_DETAIL_INCLUDE,
  });
  if (!row || row.workspaceId !== workspaceId) {
    throw new AuthError('Onboarding record not found.', 404);
  }
  return buildOnboardingDetailDTO(row, workspaceId);
}

export async function getMyOnboardingDetail(
  actor: AuthUser,
  workspaceId: string
): Promise<EmployeeOnboardingDetailDTO | null> {
  const row = await prisma.employeeOnboarding.findFirst({
    where: { workspaceId, employeeId: actor.id },
    orderBy: [{ createdAt: 'desc' }],
    include: ONBOARDING_DETAIL_INCLUDE,
  });
  if (!row) return null;
  return buildOnboardingDetailDTO(row, workspaceId);
}

async function recalculateOnboardingProgress(
  tx: Prisma.TransactionClient,
  onboardingId: string,
  employeeId: string,
  currentStatus: string
): Promise<{ progressPct: number; status: OnboardingRecordStatusKey }> {
  const items = await tx.employeeOnboardingItem.findMany({
    where: { onboardingId },
    select: { status: true },
  });
  const progressPct = computeOnboardingProgressPct(items);
  let nextStatus = currentStatus as OnboardingRecordStatusKey;
  if (
    currentStatus === 'NOT_STARTED' &&
    items.some((i) => i.status === 'IN_PROGRESS' || i.status === 'COMPLETED')
  ) {
    nextStatus = 'IN_PROGRESS';
  }

  await tx.employeeOnboarding.update({
    where: { id: onboardingId },
    data: {
      progressPct,
      status: nextStatus,
      ...(nextStatus === 'IN_PROGRESS' ? { startedAt: new Date() } : {}),
    },
  });

  if (nextStatus === 'IN_PROGRESS' || nextStatus === 'COMPLETED') {
    await tx.user.update({
      where: { id: employeeId },
      data: { onboardingStatus: nextStatus },
    });
  }

  return { progressPct, status: nextStatus };
}

export async function updateOnboardingItemByHr(
  actor: AuthUser,
  workspaceId: string,
  input: {
    itemId: string;
    status?: OnboardingItemStatusKey;
    assignedToId?: string | null;
    dueDate?: string;
    employeeNotes?: string;
    reviewerComments?: string;
    documentId?: string | null;
  }
): Promise<EmployeeOnboardingItemDTO> {
  const item = await prisma.employeeOnboardingItem.findUnique({
    where: { id: input.itemId },
    include: {
      onboarding: {
        select: { id: true, workspaceId: true, employeeId: true, status: true },
      },
    },
  });
  if (!item || item.workspaceId !== workspaceId) {
    throw new AuthError('Onboarding item not found.', 404);
  }
  if (item.onboarding.status === 'COMPLETED') {
    throw new AuthError('Completed onboarding records are read-only.', 400);
  }

  if (input.documentId) {
    const doc = await prisma.employeeDocument.findUnique({
      where: { id: input.documentId },
      select: { workspaceId: true, employeeId: true, archivedAt: true },
    });
    if (
      !doc ||
      doc.workspaceId !== workspaceId ||
      doc.employeeId !== item.onboarding.employeeId ||
      doc.archivedAt
    ) {
      throw new AuthError('Attached document must belong to this employee.', 400);
    }
  }

  const nextStatus = input.status ?? (item.status as OnboardingItemStatusKey);
  const completedPatch =
    input.status === 'COMPLETED' || input.status === 'SKIPPED'
      ? { completedById: actor.id, completedAt: new Date() }
      : input.status === 'PENDING' || input.status === 'IN_PROGRESS'
      ? { completedById: null, completedAt: null }
      : {};

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.employeeOnboardingItem.update({
      where: { id: item.id },
      data: {
        status: nextStatus,
        ...(input.assignedToId !== undefined
          ? { assignedToId: input.assignedToId || null }
          : {}),
        ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}),
        ...(input.employeeNotes !== undefined
          ? { employeeNotes: input.employeeNotes }
          : {}),
        ...(input.reviewerComments !== undefined
          ? { reviewerComments: input.reviewerComments }
          : {}),
        ...(input.documentId !== undefined
          ? { documentId: input.documentId || null }
          : {}),
        ...completedPatch,
      },
      include: {
        assignedTo: { select: { id: true, name: true } },
        completedBy: { select: { id: true, name: true } },
        document: { select: { id: true, title: true } },
      },
    });

    await recalculateOnboardingProgress(
      tx,
      item.onboarding.id,
      item.onboarding.employeeId,
      item.onboarding.status
    );

    return row;
  });

  await recordAuditLog({
    actor,
    action: 'ONBOARDING_ITEM_UPDATED',
    targetType: 'EMPLOYEE_ONBOARDING',
    targetId: item.onboarding.id,
    targetLabel: updated.title,
    metadata: { itemId: updated.id, status: updated.status },
  });

  const todayYmd = todayYmdLocal();
  return {
    id: updated.id,
    onboardingId: updated.onboardingId,
    phase: updated.phase as OnboardingPhaseKey,
    title: updated.title,
    description: updated.description,
    ownerType: updated.ownerType as OnboardingOwnerTypeKey,
    assignedToId: updated.assignedToId,
    assignedToName: updated.assignedTo?.name ?? null,
    dueDate: updated.dueDate,
    isOverdue:
      updated.status !== 'COMPLETED' &&
      updated.status !== 'SKIPPED' &&
      updated.dueDate < todayYmd,
    status: updated.status as OnboardingItemStatusKey,
    isMandatory: updated.isMandatory,
    requiresDocument: updated.requiresDocument,
    documentCategory:
      (updated.documentCategory as EmployeeDocumentCategoryKey | null) ?? null,
    documentId: updated.documentId,
    documentTitle: updated.document?.title ?? null,
    employeeNotes: updated.employeeNotes,
    reviewerComments: updated.reviewerComments,
    completedById: updated.completedById,
    completedByName: updated.completedBy?.name ?? null,
    completedAt: updated.completedAt?.toISOString() ?? null,
    sortOrder: updated.sortOrder,
  };
}

export async function updateSelfOnboardingItem(
  actor: AuthUser,
  workspaceId: string,
  input: {
    itemId: string;
    status: 'IN_PROGRESS' | 'COMPLETED';
    employeeNotes?: string;
    documentId?: string | null;
  }
): Promise<EmployeeOnboardingItemDTO> {
  const item = await prisma.employeeOnboardingItem.findUnique({
    where: { id: input.itemId },
    include: {
      onboarding: {
        select: { id: true, workspaceId: true, employeeId: true, status: true },
      },
    },
  });
  if (!item || item.workspaceId !== workspaceId) {
    throw new AuthError('Onboarding item not found.', 404);
  }
  assertSelfOnboardingItemEditable(
    actor.id,
    item.onboarding.employeeId,
    item.ownerType
  );
  if (item.onboarding.status === 'COMPLETED' || item.onboarding.status === 'ON_HOLD') {
    throw new AuthError(
      `Cannot update checklist items while onboarding is ${item.onboarding.status}.`,
      400
    );
  }

  if (input.documentId) {
    const doc = await prisma.employeeDocument.findUnique({
      where: { id: input.documentId },
      select: { workspaceId: true, employeeId: true, archivedAt: true },
    });
    if (
      !doc ||
      doc.workspaceId !== workspaceId ||
      doc.employeeId !== actor.id ||
      doc.archivedAt
    ) {
      throw new AuthError('Attached document must be one of your active Employee Documents.', 400);
    }
  }

  const effectiveDocumentId =
    input.documentId !== undefined ? input.documentId : item.documentId;
  if (
    item.requiresDocument &&
    input.status === 'COMPLETED' &&
    !effectiveDocumentId
  ) {
    throw new AuthError(
      'Please upload and attach the required document in Employee Documents before marking this item complete.',
      400
    );
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.employeeOnboardingItem.update({
      where: { id: item.id },
      data: {
        status: input.status,
        ...(input.employeeNotes !== undefined
          ? { employeeNotes: input.employeeNotes }
          : {}),
        ...(input.documentId !== undefined
          ? { documentId: input.documentId || null }
          : {}),
        ...(input.status === 'COMPLETED'
          ? { completedById: actor.id, completedAt: new Date() }
          : { completedById: null, completedAt: null }),
      },
      include: {
        assignedTo: { select: { id: true, name: true } },
        completedBy: { select: { id: true, name: true } },
        document: { select: { id: true, title: true } },
      },
    });

    await recalculateOnboardingProgress(
      tx,
      item.onboarding.id,
      item.onboarding.employeeId,
      item.onboarding.status
    );

    return row;
  });

  await recordAuditLog({
    actor,
    action: 'ONBOARDING_SELF_ITEM_UPDATED',
    targetType: 'EMPLOYEE_ONBOARDING',
    targetId: item.onboarding.id,
    targetLabel: updated.title,
    metadata: { itemId: updated.id, status: updated.status },
  });

  const todayYmd = todayYmdLocal();
  return {
    id: updated.id,
    onboardingId: updated.onboardingId,
    phase: updated.phase as OnboardingPhaseKey,
    title: updated.title,
    description: updated.description,
    ownerType: updated.ownerType as OnboardingOwnerTypeKey,
    assignedToId: updated.assignedToId,
    assignedToName: updated.assignedTo?.name ?? null,
    dueDate: updated.dueDate,
    isOverdue:
      updated.status !== 'COMPLETED' &&
      updated.status !== 'SKIPPED' &&
      updated.dueDate < todayYmd,
    status: updated.status as OnboardingItemStatusKey,
    isMandatory: updated.isMandatory,
    requiresDocument: updated.requiresDocument,
    documentCategory:
      (updated.documentCategory as EmployeeDocumentCategoryKey | null) ?? null,
    documentId: updated.documentId,
    documentTitle: updated.document?.title ?? null,
    employeeNotes: updated.employeeNotes,
    reviewerComments: updated.reviewerComments,
    completedById: updated.completedById,
    completedByName: updated.completedBy?.name ?? null,
    completedAt: updated.completedAt?.toISOString() ?? null,
    sortOrder: updated.sortOrder,
  };
}

export async function acknowledgeOnboardingPolicy(
  actor: AuthUser,
  workspaceId: string,
  input: {
    onboardingId: string;
    policyKey: string;
    notes?: string;
  }
): Promise<OnboardingAcknowledgementDTO> {
  const onboarding = await prisma.employeeOnboarding.findUnique({
    where: { id: input.onboardingId },
    include: {
      template: { select: { policyTitle: true } },
    },
  });
  if (!onboarding || onboarding.workspaceId !== workspaceId) {
    throw new AuthError('Onboarding record not found.', 404);
  }
  if (onboarding.employeeId !== actor.id) {
    throw new AuthError(
      'Forbidden: only the assigned employee can sign policy acknowledgements.',
      403
    );
  }

  const policyTitle =
    onboarding.template?.policyTitle ??
    'ArthoVista Employee Handbook & Workplace Policies';

  const ack = await prisma.$transaction(async (tx) => {
    const saved = await tx.onboardingAcknowledgement.upsert({
      where: {
        onboardingId_policyKey: {
          onboardingId: onboarding.id,
          policyKey: input.policyKey,
        },
      },
      update: {
        notes: input.notes ?? '',
        acknowledgedAt: new Date(),
      },
      create: {
        workspaceId,
        onboardingId: onboarding.id,
        employeeId: actor.id,
        policyKey: input.policyKey,
        policyTitle,
        policyVersion: '1.0',
        notes: input.notes ?? '',
      },
    });

    // Mark employee policy task completed automatically if present
    await tx.employeeOnboardingItem.updateMany({
      where: {
        onboardingId: onboarding.id,
        ownerType: 'EMPLOYEE',
        title: { contains: 'policies acknowledgement', mode: 'insensitive' },
        status: { in: ['PENDING', 'IN_PROGRESS'] },
      },
      data: {
        status: 'COMPLETED',
        completedById: actor.id,
        completedAt: new Date(),
      },
    });

    await recalculateOnboardingProgress(
      tx,
      onboarding.id,
      onboarding.employeeId,
      onboarding.status
    );

    return saved;
  });

  await recordAuditLog({
    actor,
    action: 'ONBOARDING_POLICY_ACKNOWLEDGED',
    targetType: 'EMPLOYEE_ONBOARDING',
    targetId: onboarding.id,
    targetLabel: `${onboarding.onboardingCode} — ${policyTitle}`,
    metadata: { policyKey: ack.policyKey },
  });

  return {
    id: ack.id,
    policyKey: ack.policyKey,
    policyTitle: ack.policyTitle,
    policyVersion: ack.policyVersion,
    notes: ack.notes,
    acknowledgedAt: ack.acknowledgedAt.toISOString(),
  };
}

export async function updateOnboardingRecordStatus(
  actor: AuthUser,
  workspaceId: string,
  input: {
    onboardingId: string;
    status: OnboardingRecordStatusKey;
    holdReason?: string;
    hrNotes?: string;
  }
): Promise<EmployeeOnboardingSummaryDTO> {
  const existing = await prisma.employeeOnboarding.findUnique({
    where: { id: input.onboardingId },
    include: ONBOARDING_SUMMARY_INCLUDE,
  });
  if (!existing || existing.workspaceId !== workspaceId) {
    throw new AuthError('Onboarding record not found.', 404);
  }

  if (input.status === 'COMPLETED') {
    const readiness = evaluateOnboardingCompletionReadiness({
      items: existing.items,
      policyAcknowledged: existing.acknowledgements.length > 0,
    });
    if (!readiness.ready) {
      throw new AuthError(
        `Cannot complete onboarding yet: ${readiness.blockers.join(' ')}`,
        400
      );
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const progressPct = computeOnboardingProgressPct(existing.items);
    const saved = await tx.employeeOnboarding.update({
      where: { id: existing.id },
      data: {
        status: input.status,
        progressPct: input.status === 'COMPLETED' ? 100 : progressPct,
        ...(input.holdReason !== undefined ? { holdReason: input.holdReason } : {}),
        ...(input.hrNotes !== undefined ? { hrNotes: input.hrNotes } : {}),
        ...(input.status === 'COMPLETED'
          ? { completedAt: new Date(), completedById: actor.id }
          : {}),
      },
      include: ONBOARDING_SUMMARY_INCLUDE,
    });

    await tx.user.update({
      where: { id: existing.employeeId },
      data: { onboardingStatus: input.status },
    });

    if (input.status === 'COMPLETED') {
      await createDeduplicatedNotification(tx, {
        workspaceId,
        actorId: actor.id,
        category: 'HR',
        eventType: 'HR_ONBOARDING_COMPLETED',
        severity: 'SUCCESS',
        userId: existing.employeeId,
        title: 'Onboarding completed!',
        message: `Congratulations! Your onboarding (${existing.onboardingCode}) has been finalized and signed off.`,
        link: '/dashboard/my-onboarding',
        targetId: existing.id,
        targetType: 'EMPLOYEE_ONBOARDING',
      });
    }

    return saved;
  });

  await recordAuditLog({
    actor,
    action:
      input.status === 'COMPLETED'
        ? 'ONBOARDING_COMPLETED'
        : 'ONBOARDING_STATUS_UPDATED',
    targetType: 'EMPLOYEE_ONBOARDING',
    targetId: updated.id,
    targetLabel: `${updated.onboardingCode} — ${updated.employee.name}`,
    metadata: {
      previousStatus: existing.status,
      nextStatus: updated.status,
    },
  });

  return mapOnboardingSummary(updated, todayYmdLocal());
}
