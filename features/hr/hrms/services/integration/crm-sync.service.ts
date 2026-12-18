import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { ensureSystemCatalog } from '@/lib/bootstrap';
import { recordAuditLog } from '@/lib/audit';
import { hashPassword } from '@/lib/password';
import { AuthError, loadAuthUserById, type AuthUser } from '@/lib/rbac';
import {
  computeInitials,
  pickAvatarColor,
} from '@/lib/domain-helpers';
import { DEFAULT_HR_WORKSPACE_ID } from '@/features/hr/constants/navigation';
import { formatDateKeyInTimezone } from '../../utils/dateTime';

export const crmSyncEmployeeInputSchema = z.object({
  email: z.string().trim().email('Valid employee email is required.').max(200),
  name: z.string().trim().min(1, 'Employee name is required.').max(140),
  crmRole: z.string().trim().max(80).optional(),
  departmentName: z.string().trim().max(80).optional(),
  phone: z.string().trim().max(40).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});

export type CrmSyncEmployeeInput = z.infer<typeof crmSyncEmployeeInputSchema>;

export interface SyncedCrmEmployeeResult {
  userId: string;
  email: string;
  name: string;
  employeeCode: string | null;
  roleName: string;
  departmentName: string;
  status: string;
  created: boolean;
}

function sanitizeCrmRoleTitle(crmRole?: string): string {
  const raw = (crmRole ?? '').trim();
  if (!raw) return 'Sale Executive';
  const lower = raw.toLowerCase();
  if (lower.includes('admin')) return 'CRM Administrator';
  return raw.slice(0, 60);
}

async function ensureSalesOrNamedDepartment(
  workspaceId: string,
  requestedName?: string
): Promise<{ id: string; name: string }> {
  const targetName = (requestedName ?? '').trim() || 'Sales';
  const existing = await prisma.department.findFirst({
    where: {
      name: { equals: targetName, mode: 'insensitive' },
    },
    select: { id: true, name: true },
  });
  if (existing) {
    return existing;
  }

  try {
    return await prisma.department.create({
      data: {
        workspaceId,
        name: targetName,
        description:
          targetName === 'Sales'
            ? 'Sales CRM executives, lead management, and revenue team.'
            : `${targetName} department synced from CRM.`,
        isActive: true,
      },
      select: { id: true, name: true },
    });
  } catch (err) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code?: string }).code === 'P2002'
    ) {
      const concurrent = await prisma.department.findFirst({
        where: { name: { equals: targetName, mode: 'insensitive' } },
        select: { id: true, name: true },
      });
      if (concurrent) return concurrent;
    }
    throw err;
  }
}

async function generateNextEmployeeCode(workspaceId: string): Promise<string> {
  const rows = await prisma.user.findMany({
    where: {
      workspaceId,
      employeeCode: { startsWith: 'AV-EMP-' },
    },
    select: { employeeCode: true },
  });

  let maxNum = 0;
  for (const row of rows) {
    const match = /^AV-EMP-(\d+)$/i.exec(row.employeeCode ?? '');
    if (!match) continue;
    const num = Number(match[1]);
    if (Number.isFinite(num) && num > maxNum) {
      maxNum = num;
    }
  }

  return `AV-EMP-${String(maxNum + 1).padStart(4, '0')}`;
}

/**
 * Provision or link a Sales CRM employee inside Task Tracker's authoritative User table.
 * Security invariant: Never grants ADMIN or `hr.*` permissions, and never overwrites
 * existing Task Tracker users' roles/departments/passwords.
 */
export async function syncCrmEmployeeToTaskTracker(
  rawInput: CrmSyncEmployeeInput,
  workspaceId: string = DEFAULT_HR_WORKSPACE_ID
): Promise<SyncedCrmEmployeeResult> {
  const parsed = crmSyncEmployeeInputSchema.parse(rawInput);
  const cleanEmail = parsed.email.trim().toLowerCase();
  const cleanName = parsed.name.trim();

  await ensureSystemCatalog();

  const existing = await prisma.user.findUnique({
    where: { email: cleanEmail },
    select: {
      id: true,
      email: true,
      name: true,
      employeeCode: true,
      phone: true,
      status: true,
      deletedAt: true,
      role: { select: { name: true } },
      department: { select: { name: true } },
    },
  });

  if (existing) {
    if (existing.deletedAt) {
      throw new AuthError(
        `Employee ${cleanEmail} was removed in HRMS. Contact HR/Admin to restore.`,
        403
      );
    }

    let finalCode = existing.employeeCode;
    if (!finalCode || (!existing.phone && parsed.phone)) {
      const nextCode = finalCode || (await generateNextEmployeeCode(workspaceId));
      try {
        const updated = await prisma.user.update({
          where: { id: existing.id },
          data: {
            ...(!finalCode ? { employeeCode: nextCode } : {}),
            ...(!existing.phone && parsed.phone ? { phone: parsed.phone } : {}),
          },
          select: { employeeCode: true },
        });
        finalCode = updated.employeeCode;
      } catch {
        // Non-critical if employeeCode collided concurrently
      }
    }

    return {
      userId: existing.id,
      email: existing.email,
      name: existing.name,
      employeeCode: finalCode,
      roleName: existing.role.name,
      departmentName: existing.department.name,
      status: existing.status,
      created: false,
    };
  }

  const [employeeRole, department] = await Promise.all([
    prisma.role.findUnique({
      where: { name: 'EMPLOYEE' },
      select: { id: true, name: true },
    }),
    ensureSalesOrNamedDepartment(workspaceId, parsed.departmentName ?? 'Sales'),
  ]);

  if (!employeeRole) {
    throw new AuthError('HRMS EMPLOYEE role could not be resolved.', 500);
  }

  const safeRoleTitle = sanitizeCrmRoleTitle(parsed.crmRole);
  const passwordHash = hashPassword(crypto.randomBytes(24).toString('hex'));

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const employeeCode = await generateNextEmployeeCode(workspaceId);
    try {
      const created = await prisma.user.create({
        data: {
          workspaceId,
          email: cleanEmail,
          name: cleanName,
          passwordHash,
          loginRole: 'Other',
          roleTitle: safeRoleTitle,
          roleId: employeeRole.id,
          departmentId: department.id,
          employeeCode,
          employmentType: 'FULL_TIME',
          phone: (parsed.phone ?? '').trim(),
          onboardingStatus: 'NOT_STARTED',
          status: parsed.status ?? 'ACTIVE',
          availability: 'Available',
          avatarColor: pickAvatarColor(cleanEmail),
          initials: computeInitials(cleanName),
          location: 'ArthoVista HQ',
          joinedDate: formatDateKeyInTimezone(new Date(), 'Asia/Kolkata'),
          bio: 'Synced from ArthoVista Sales CRM',
        },
        select: {
          id: true,
          email: true,
          name: true,
          employeeCode: true,
          status: true,
        },
      });

      await recordAuditLog({
        actor: {
          id: null,
          name: 'Sales CRM Integration',
          email: 'crm-sync@arthovista.local',
          roleName: 'SYSTEM',
        },
        action: 'CRM_EMPLOYEE_SYNCED',
        targetType: 'USER',
        targetId: created.id,
        targetLabel: created.name,
        metadata: {
          email: created.email,
          departmentName: department.name,
          roleTitle: safeRoleTitle,
          employeeCode: created.employeeCode,
        },
      });

      return {
        userId: created.id,
        email: created.email,
        name: created.name,
        employeeCode: created.employeeCode,
        roleName: employeeRole.name,
        departmentName: department.name,
        status: created.status,
        created: true,
      };
    } catch (err) {
      if (
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        (err as { code?: string }).code === 'P2002'
      ) {
        // Check if email already created concurrently
        const raceUser = await prisma.user.findUnique({
          where: { email: cleanEmail },
          select: {
            id: true,
            email: true,
            name: true,
            employeeCode: true,
            status: true,
            role: { select: { name: true } },
            department: { select: { name: true } },
          },
        });
        if (raceUser) {
          return {
            userId: raceUser.id,
            email: raceUser.email,
            name: raceUser.name,
            employeeCode: raceUser.employeeCode,
            roleName: raceUser.role.name,
            departmentName: raceUser.department.name,
            status: raceUser.status,
            created: false,
          };
        }
        continue; // Retry with a fresh employeeCode
      }
      throw err;
    }
  }

  throw new AuthError('Could not allocate unique employee code during CRM sync.', 500);
}

export async function syncCrmEmployeesBatch(
  employees: CrmSyncEmployeeInput[],
  workspaceId: string = DEFAULT_HR_WORKSPACE_ID
): Promise<{
  synced: SyncedCrmEmployeeResult[];
  createdCount: number;
  existingCount: number;
}> {
  if (employees.length === 0) {
    return { synced: [], createdCount: 0, existingCount: 0 };
  }

  const parsedItems = employees.map((raw) => {
    const parsed = crmSyncEmployeeInputSchema.parse(raw);
    return {
      ...parsed,
      cleanEmail: parsed.email.trim().toLowerCase(),
      cleanName: parsed.name.trim(),
      deptTargetName: (parsed.departmentName ?? '').trim() || 'Sales',
    };
  });

  await ensureSystemCatalog();

  const uniqueEmails = Array.from(new Set(parsedItems.map((p) => p.cleanEmail)));

  const [existingUsers, employeeRole, allDepartments, existingCodeRows] =
    await Promise.all([
      prisma.user.findMany({
        where: { email: { in: uniqueEmails } },
        select: {
          id: true,
          email: true,
          name: true,
          employeeCode: true,
          phone: true,
          status: true,
          deletedAt: true,
          role: { select: { name: true } },
          department: { select: { name: true } },
        },
      }),
      prisma.role.findUnique({
        where: { name: 'EMPLOYEE' },
        select: { id: true, name: true },
      }),
      prisma.department.findMany({
        select: { id: true, name: true },
      }),
      prisma.user.findMany({
        where: {
          workspaceId,
          employeeCode: { startsWith: 'AV-EMP-' },
        },
        select: { employeeCode: true },
      }),
    ]);

  const existingByEmail = new Map(
    existingUsers.map((u) => [u.email.toLowerCase(), u])
  );

  for (const item of parsedItems) {
    const existing = existingByEmail.get(item.cleanEmail);
    if (existing?.deletedAt) {
      throw new AuthError(
        `Employee ${item.cleanEmail} was removed in HRMS. Contact HR/Admin to restore.`,
        403
      );
    }
  }

  let maxCodeNum = 0;
  for (const row of existingCodeRows) {
    const match = /^AV-EMP-(\d+)$/i.exec(row.employeeCode ?? '');
    if (!match) continue;
    const num = Number(match[1]);
    if (Number.isFinite(num) && num > maxCodeNum) {
      maxCodeNum = num;
    }
  }
  const allocateNextCode = () => {
    maxCodeNum += 1;
    return `AV-EMP-${String(maxCodeNum).padStart(4, '0')}`;
  };

  // Update existing users needing employeeCode or phone in bounded concurrency
  const existingResultByEmail = new Map<string, SyncedCrmEmployeeResult>();
  const existingToPatch: Array<{
    id: string;
    emailKey: string;
    nextCode?: string;
    nextPhone?: string;
    baseResult: SyncedCrmEmployeeResult;
  }> = [];

  for (const item of parsedItems) {
    const existing = existingByEmail.get(item.cleanEmail);
    if (!existing || existingResultByEmail.has(item.cleanEmail)) continue;

    const baseResult: SyncedCrmEmployeeResult = {
      userId: existing.id,
      email: existing.email,
      name: existing.name,
      employeeCode: existing.employeeCode,
      roleName: existing.role.name,
      departmentName: existing.department.name,
      status: existing.status,
      created: false,
    };

    if (!existing.employeeCode || (!existing.phone && item.phone)) {
      existingToPatch.push({
        id: existing.id,
        emailKey: item.cleanEmail,
        ...(!existing.employeeCode ? { nextCode: allocateNextCode() } : {}),
        ...(!existing.phone && item.phone ? { nextPhone: item.phone } : {}),
        baseResult,
      });
    }
    existingResultByEmail.set(item.cleanEmail, baseResult);
  }

  for (let i = 0; i < existingToPatch.length; i += 5) {
    const chunk = existingToPatch.slice(i, i + 5);
    await Promise.all(
      chunk.map(async (patch) => {
        try {
          const updated = await prisma.user.update({
            where: { id: patch.id },
            data: {
              ...(patch.nextCode ? { employeeCode: patch.nextCode } : {}),
              ...(patch.nextPhone ? { phone: patch.nextPhone } : {}),
            },
            select: { employeeCode: true },
          });
          patch.baseResult.employeeCode = updated.employeeCode;
        } catch {
          // Non-critical if employeeCode collided concurrently
        }
      })
    );
  }

  // Determine unique new users (deduplicated by cleanEmail)
  const newItemsByEmail = new Map<string, (typeof parsedItems)[number]>();
  for (const item of parsedItems) {
    if (!existingResultByEmail.has(item.cleanEmail) && !newItemsByEmail.has(item.cleanEmail)) {
      newItemsByEmail.set(item.cleanEmail, item);
    }
  }

  const createdResultByEmail = new Map<string, SyncedCrmEmployeeResult>();

  if (newItemsByEmail.size > 0) {
    if (!employeeRole) {
      throw new AuthError('HRMS EMPLOYEE role could not be resolved.', 500);
    }

    const deptByLower = new Map(
      allDepartments.map((d) => [d.name.trim().toLowerCase(), d])
    );
    const missingDeptsByLower = new Map<string, string>();
    for (const item of newItemsByEmail.values()) {
      const lower = item.deptTargetName.toLowerCase();
      if (!deptByLower.has(lower) && !missingDeptsByLower.has(lower)) {
        missingDeptsByLower.set(lower, item.deptTargetName);
      }
    }

    if (missingDeptsByLower.size > 0) {
      await prisma.department.createMany({
        data: Array.from(missingDeptsByLower.values()).map((name) => ({
          workspaceId,
          name,
          description:
            name === 'Sales'
              ? 'Sales CRM executives, lead management, and revenue team.'
              : `${name} department synced from CRM.`,
          isActive: true,
        })),
        skipDuplicates: true,
      });
      const refreshedDepts = await prisma.department.findMany({
        select: { id: true, name: true },
      });
      for (const d of refreshedDepts) {
        deptByLower.set(d.name.trim().toLowerCase(), d);
      }
    }

    let pendingCreateItems = Array.from(newItemsByEmail.values());
    const joinedDate = formatDateKeyInTimezone(new Date(), 'Asia/Kolkata');

    for (let attempt = 0; attempt < 3 && pendingCreateItems.length > 0; attempt += 1) {
      const prepared = pendingCreateItems.map((item) => {
        const dept = deptByLower.get(item.deptTargetName.toLowerCase());
        if (!dept) {
          throw new AuthError(`Department ${item.deptTargetName} could not be resolved.`, 500);
        }
        return {
          item,
          dept,
          safeRoleTitle: sanitizeCrmRoleTitle(item.crmRole),
          employeeCode: allocateNextCode(),
        };
      });

      try {
        const inserted = await prisma.user.createManyAndReturn({
          data: prepared.map((p) => ({
            workspaceId,
            email: p.item.cleanEmail,
            name: p.item.cleanName,
            passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
            loginRole: 'Other',
            roleTitle: p.safeRoleTitle,
            roleId: employeeRole.id,
            departmentId: p.dept.id,
            employeeCode: p.employeeCode,
            employmentType: 'FULL_TIME',
            phone: (p.item.phone ?? '').trim(),
            onboardingStatus: 'NOT_STARTED',
            status: p.item.status ?? 'ACTIVE',
            availability: 'Available',
            avatarColor: pickAvatarColor(p.item.cleanEmail),
            initials: computeInitials(p.item.cleanName),
            location: 'ArthoVista HQ',
            joinedDate,
            bio: 'Synced from ArthoVista Sales CRM',
          })),
          select: {
            id: true,
            email: true,
            name: true,
            employeeCode: true,
            status: true,
          },
        });

        const insertedByEmail = new Map(
          inserted.map((u) => [u.email.toLowerCase(), u])
        );

        const auditRows: Array<{
          actorId: null;
          actorName: string;
          actorEmail: string;
          actorRole: string;
          action: string;
          targetType: string;
          targetId: string;
          targetLabel: string;
          metadata: string;
        }> = [];

        for (const p of prepared) {
          const created = insertedByEmail.get(p.item.cleanEmail);
          if (!created) continue;
          createdResultByEmail.set(p.item.cleanEmail, {
            userId: created.id,
            email: created.email,
            name: created.name,
            employeeCode: created.employeeCode,
            roleName: employeeRole.name,
            departmentName: p.dept.name,
            status: created.status,
            created: true,
          });
          auditRows.push({
            actorId: null,
            actorName: 'Sales CRM Integration',
            actorEmail: 'crm-sync@arthovista.local',
            actorRole: 'SYSTEM',
            action: 'CRM_EMPLOYEE_SYNCED',
            targetType: 'USER',
            targetId: created.id,
            targetLabel: created.name,
            metadata: JSON.stringify({
              email: created.email,
              departmentName: p.dept.name,
              roleTitle: p.safeRoleTitle,
              employeeCode: created.employeeCode,
            }),
          });
        }

        if (auditRows.length > 0) {
          await prisma.auditLog.createMany({ data: auditRows });
        }

        pendingCreateItems = [];
      } catch (err) {
        if (
          typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          (err as { code?: string }).code === 'P2002'
        ) {
          const raceUsers = await prisma.user.findMany({
            where: {
              email: { in: pendingCreateItems.map((p) => p.cleanEmail) },
            },
            select: {
              id: true,
              email: true,
              name: true,
              employeeCode: true,
              status: true,
              deletedAt: true,
              role: { select: { name: true } },
              department: { select: { name: true } },
            },
          });
          const raceByEmail = new Map(
            raceUsers.map((r) => [r.email.toLowerCase(), r])
          );
          const remaining: typeof pendingCreateItems = [];
          for (const item of pendingCreateItems) {
            const raceUser = raceByEmail.get(item.cleanEmail);
            if (raceUser) {
              if (raceUser.deletedAt) {
                throw new AuthError(
                  `Employee ${item.cleanEmail} was removed in HRMS. Contact HR/Admin to restore.`,
                  403
                );
              }
              existingResultByEmail.set(item.cleanEmail, {
                userId: raceUser.id,
                email: raceUser.email,
                name: raceUser.name,
                employeeCode: raceUser.employeeCode,
                roleName: raceUser.role.name,
                departmentName: raceUser.department.name,
                status: raceUser.status,
                created: false,
              });
            } else {
              remaining.push(item);
            }
          }
          pendingCreateItems = remaining;
          if (pendingCreateItems.length > 0 && attempt === 2) {
            throw new AuthError(
              'Could not allocate unique employee code during CRM sync.',
              500
            );
          }
          continue;
        }
        throw err;
      }
    }
  }

  const synced: SyncedCrmEmployeeResult[] = [];
  for (const item of parsedItems) {
    const res =
      createdResultByEmail.get(item.cleanEmail) ??
      existingResultByEmail.get(item.cleanEmail);
    if (!res) {
      throw new AuthError('CRM batch sync could not resolve employee result.', 500);
    }
    synced.push(res);
  }

  return {
    synced,
    createdCount: createdResultByEmail.size,
    existingCount: parsedItems.length - createdResultByEmail.size,
  };
}

export async function resolveHrmsActorForCrm(params: {
  email: string;
  workspaceId?: string;
  autoSyncProfile?: Omit<CrmSyncEmployeeInput, 'email'>;
}): Promise<{ actor: AuthUser; workspaceId: string }> {
  const cleanEmail = (params.email ?? '').trim().toLowerCase();
  if (!cleanEmail) {
    throw new AuthError('Employee email is required.', 400);
  }

  const workspaceId = params.workspaceId || DEFAULT_HR_WORKSPACE_ID;

  let userRow = await prisma.user.findUnique({
    where: { email: cleanEmail },
    select: { id: true, workspaceId: true, status: true, deletedAt: true },
  });

  if (!userRow && params.autoSyncProfile?.name) {
    const synced = await syncCrmEmployeeToTaskTracker(
      {
        email: cleanEmail,
        name: params.autoSyncProfile.name,
        crmRole: params.autoSyncProfile.crmRole,
        departmentName: params.autoSyncProfile.departmentName ?? 'Sales',
        phone: params.autoSyncProfile.phone,
        status: params.autoSyncProfile.status,
      },
      workspaceId
    );
    userRow = {
      id: synced.userId,
      workspaceId,
      status: synced.status,
      deletedAt: null,
    };
  }

  if (!userRow || userRow.deletedAt || userRow.status !== 'ACTIVE') {
    throw new AuthError(
      'Employee profile is missing or inactive in HRMS. Run employee sync first.',
      404
    );
  }

  const actor = await loadAuthUserById(userRow.id);
  if (!actor) {
    throw new AuthError('Employee account is inactive in HRMS.', 403);
  }

  return {
    actor,
    workspaceId: actor.workspaceId || workspaceId,
  };
}
