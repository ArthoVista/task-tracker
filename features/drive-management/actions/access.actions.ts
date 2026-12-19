'use server';

import { prisma } from '@/lib/prisma';
import { getActionErrorMessage } from '@/lib/rbac';
import { NotificationDispatcherService } from '@/features/notifications/services';
import type { ActionResult } from '@/types';
import { requireDrivePortalPermission } from '../lib/authorization';
import {
  recordDriveActivityLog,
  recordDriveActivityLogsBatch,
} from '../lib/audit';
import {
  assignFolderPermissionSchema,
  bulkAssignPermissionsSchema,
  listAccessAssignmentsSchema,
  revokeFolderPermissionSchema,
} from '../schemas';
import { evaluateEffectiveFolderPermission } from '../services/authorization.service';
import { syncSinglePermissionWithGoogle } from '../lib/google-drive/sync';
import {
  getWorkspaceSecurityPolicy,
  validatePermissionAgainstSecurityPolicy,
} from '../services/security-center.service';
import {
  findActiveDriveWorkspaceUsers,
  findActiveDriveWorkspaceUsersByIds,
  findDriveWorkspaceDepartments,
  resolveDriveWorkspaceId,
} from '../repositories/drive.repository';
import type {
  DriveAccessAssignmentDTO,
  DriveAccessManagementDataDTO,
  DrivePermissionHistoryItemDTO,
  DrivePermissionMatrixRowDTO,
  DrivePermissionStatus,
} from '../types';


const PERMISSION_HISTORY_ACTIONS = [
  'PERMISSION_GRANTED',
  'PERMISSION_UPDATED',
  'PERMISSION_REVOKED',
  'PERMISSION_EXPIRED',
  'BULK_PERMISSION_ASSIGNED',
  'ACCESS_REQUEST_APPROVED',
  'ACCESS_REQUEST_REJECTED',
];

function computeAssignmentStatus(
  revokedAt: Date | null,
  expiresAt: Date | null,
  now: Date
): DrivePermissionStatus {
  if (revokedAt) return 'REVOKED';
  if (expiresAt && expiresAt <= now) return 'EXPIRED';
  return 'ACTIVE';
}

export async function listAccessManagementDataAction(
  rawInput?: unknown
): Promise<ActionResult<DriveAccessManagementDataDTO>> {
  try {
    const admin = await requireDrivePortalPermission('drive.access.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = listAccessAssignmentsSchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      return { ok: false, error: 'Invalid Access Management filter parameters.' };
    }

    const {
      searchEmployee,
      searchClient,
      departmentId,
      roleName,
      status,
      clientId,
      folderId,
      sortBy,
    } = parsed.data;
    const now = new Date();
    const soonCutoff = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    const [
      allPermRows,
      userRows,
      clientRows,
      folderRows,
      departmentRows,
      pendingRequestsCount,
      historyRows,
    ] = await Promise.all([
      prisma.driveFolderPermission.findMany({
        where: { workspaceId },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              roleTitle: true,
              departmentId: true,
              department: { select: { name: true } },
              role: { select: { name: true } },
            },
          },
          client: { select: { id: true, name: true, code: true } },
          folder: {
            select: { id: true, name: true, path: true, isSensitive: true },
          },
          assignedBy: { select: { id: true, name: true } },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      findActiveDriveWorkspaceUsers(workspaceId),
      prisma.driveClient.findMany({
        where: { workspaceId },
        select: { id: true, name: true, code: true, status: true, rootFolderId: true },
        orderBy: { name: 'asc' },
      }),
      prisma.driveFolder.findMany({
        where: { workspaceId, isArchived: false },
        include: {
          owner: { select: { name: true } },
          _count: {
            select: {
              documents: { where: { isArchived: false } },
              children: { where: { isArchived: false } },
            },
          },
        },
        orderBy: [{ path: 'asc' }],
      }),
      findDriveWorkspaceDepartments(workspaceId),
      prisma.driveAccessRequest.count({
        where: { workspaceId, status: 'PENDING' },
      }),
      prisma.driveActivityLog.findMany({
        where: {
          workspaceId,
          action: { in: PERMISSION_HISTORY_ACTIONS },
        },
        include: {
          actor: { select: { name: true } },
          client: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
    ]);

    const mappedAll: DriveAccessAssignmentDTO[] = allPermRows.map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      userId: r.userId,
      userName: r.user.name,
      userEmail: r.user.email,
      userRoleTitle: r.user.roleTitle,
      userSystemRole: r.user.role.name,
      departmentId: r.user.departmentId,
      departmentName: r.user.department.name,
      clientId: r.clientId,
      clientName: r.client.name,
      clientCode: r.client.code,
      folderId: r.folderId,
      folderName: r.folder.name,
      folderPath: r.folder.path,
      isSensitiveFolder: r.folder.isSensitive,
      capabilities: {
        canView: r.canView,
        canUpload: r.canUpload,
        canEdit: r.canEdit,
        canDownload: r.canDownload,
        canDelete: r.canDelete,
        canShare: r.canShare,
      },
      inheritChildren: r.inheritChildren,
      isOverride: r.isOverride,
      status: computeAssignmentStatus(r.revokedAt, r.expiresAt, now),
      assignedById: r.assignedById,
      assignedByName: r.assignedBy?.name ?? null,
      expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
      revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
      lastAccessedAt: r.lastAccessedAt ? r.lastAccessedAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));

    const activeAssignments = mappedAll.filter((a) => a.status === 'ACTIVE');
    const employeesWithAccessSet = new Set(activeAssignments.map((a) => a.userId));
    const expiringPermissions = activeAssignments.filter(
      (a) => a.expiresAt && new Date(a.expiresAt) <= soonCutoff
    ).length;
    const revokedPermissions = mappedAll.filter((a) => a.status === 'REVOKED').length;

    const qEmp = searchEmployee.trim().toLowerCase();
    const qClient = searchClient.trim().toLowerCase();

    let filtered = mappedAll.filter((a) => {
      if (qEmp && !`${a.userName} ${a.userEmail}`.toLowerCase().includes(qEmp)) {
        return false;
      }
      if (qClient && !`${a.clientName} ${a.clientCode}`.toLowerCase().includes(qClient)) {
        return false;
      }
      if (departmentId !== 'ALL' && a.departmentId !== departmentId) return false;
      if (roleName !== 'ALL' && a.userSystemRole !== roleName) return false;
      if (status !== 'ALL' && a.status !== status) return false;
      if (clientId !== 'ALL' && a.clientId !== clientId) return false;
      if (folderId !== 'ALL' && a.folderId !== folderId) return false;
      return true;
    });

    if (sortBy === 'employeeName') {
      filtered = [...filtered].sort((a, b) => a.userName.localeCompare(b.userName));
    } else if (sortBy === 'expiresAt') {
      filtered = [...filtered].sort((a, b) => {
        if (!a.expiresAt && !b.expiresAt) return 0;
        if (!a.expiresAt) return 1;
        if (!b.expiresAt) return -1;
        return new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime();
      });
    }

    const recentHistory: DrivePermissionHistoryItemDTO[] = historyRows.map((h) => {
      let metadata: Record<string, unknown> = {};
      try {
        metadata = JSON.parse(h.metadata) as Record<string, unknown>;
      } catch {
        metadata = {};
      }
      return {
        id: h.id,
        action: h.action,
        actorName: h.actor?.name ?? 'Admin',
        clientName: h.client?.name ?? null,
        targetLabel: h.targetLabel,
        metadata,
        createdAt: h.createdAt.toISOString(),
      };
    });

    const roles = Array.from(new Set(userRows.map((u) => u.role.name))).sort();

    return {
      ok: true,
      data: {
        metrics: {
          totalEmployees: userRows.length,
          employeesWithAccess: employeesWithAccessSet.size,
          totalActivePermissions: activeAssignments.length,
          pendingAccessAssignments: pendingRequestsCount,
          expiringPermissions,
          revokedPermissions,
        },
        assignments: filtered,
        employees: userRows.map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          roleTitle: u.roleTitle,
          systemRole: u.role.name,
          departmentId: u.departmentId,
          departmentName: u.department.name,
          status: u.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
        })),
        clients: clientRows.map((c) => ({
          id: c.id,
          name: c.name,
          code: c.code,
          status: c.status === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
          rootFolderId: c.rootFolderId,
        })),
        folders: folderRows.map((f) => ({
          id: f.id,
          workspaceId: f.workspaceId,
          clientId: f.clientId,
          parentId: f.parentId,
          name: f.name,
          serviceName: f.serviceName,
          path: f.path,
          isSensitive: f.isSensitive,
          isArchived: f.isArchived,
          ownerId: f.ownerId,
          ownerName: f.owner?.name ?? null,
          documentCount: f._count.documents,
          childCount: f._count.children,
          createdAt: f.createdAt.toISOString(),
          updatedAt: f.updatedAt.toISOString(),
        })),
        departments: departmentRows,
        roles,
        recentHistory,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to load Access Management data.'),
    };
  }
}

export async function assignFolderPermissionAction(
  rawInput: unknown
): Promise<ActionResult<{ assignedCount: number; googleSyncStatus?: string; googleSyncWarning?: string }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.access.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = assignFolderPermissionSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid permission assignment payload.',
      };
    }

    const { userId, clientId, folderIds, capabilities, inheritChildren, isOverride, expiresAt } =
      parsed.data;
    const expiryDate = expiresAt ? new Date(expiresAt) : null;
    if (expiryDate && expiryDate <= new Date()) {
      return { ok: false, error: 'Expiry date must be in the future.' };
    }

    const [targetUser, client, validFolders, securityPolicy] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, name: true, email: true, status: true },
      }),
      prisma.driveClient.findUnique({
        where: { id: clientId },
        select: { id: true, name: true, workspaceId: true },
      }),
      prisma.driveFolder.findMany({
        where: {
          id: { in: folderIds },
          clientId,
          workspaceId: workspaceId,
          isArchived: false,
        },
        select: { id: true, path: true, isSensitive: true },
      }),
      getWorkspaceSecurityPolicy(workspaceId),
    ]);

    if (!targetUser || targetUser.status !== 'ACTIVE') {
      return { ok: false, error: 'Target employee must be an active workspace member.' };
    }
    if (!client || client.workspaceId !== workspaceId) {
      return { ok: false, error: 'Client not found.' };
    }
    if (validFolders.length !== folderIds.length) {
      return {
        ok: false,
        error: 'One or more selected folders are invalid, archived, or belong to another client.',
      };
    }

    for (const vf of validFolders) {
      const policyCheck = validatePermissionAgainstSecurityPolicy({
        policy: securityPolicy,
        folderIsSensitive: vf.isSensitive,
        capabilities,
        expiresAt: expiryDate,
      });
      if (!policyCheck.allowed) {
        return {
          ok: false,
          error: `Blocked by Security Policy (${vf.path}): ${policyCheck.violations[0]}`,
        };
      }
    }

    const auditPayloads: Array<{
      folderId: string;
      path: string;
      isUpdate: boolean;
      previousPermissions: Record<string, unknown> | null;
    }> = [];

    const existingPerms = await prisma.driveFolderPermission.findMany({
      where: {
        folderId: { in: validFolders.map((f) => f.id) },
        userId,
      },
    });
    const existingByFolderId = new Map(
      existingPerms.map((p) => [p.folderId, p])
    );

    const upsertedIds: string[] = [];
    const toCreatePayloads: Array<{
      workspaceId: string;
      clientId: string;
      folderId: string;
      userId: string;
      assignedById: string;
      canView: boolean;
      canUpload: boolean;
      canEdit: boolean;
      canDownload: boolean;
      canDelete: boolean;
      canShare: boolean;
      inheritChildren: boolean;
      isOverride: boolean;
      expiresAt: Date | null;
      revokedAt: null;
    }> = [];
    const toUpdateIds: string[] = [];

    for (const folder of validFolders) {
      const existing = existingByFolderId.get(folder.id) ?? null;

      auditPayloads.push({
        folderId: folder.id,
        path: folder.path,
        isUpdate: Boolean(existing),
        previousPermissions: existing
          ? {
              canView: existing.canView,
              canUpload: existing.canUpload,
              canEdit: existing.canEdit,
              canDownload: existing.canDownload,
              canDelete: existing.canDelete,
              canShare: existing.canShare,
              inheritChildren: existing.inheritChildren,
              isOverride: existing.isOverride,
              revokedAt: existing.revokedAt?.toISOString() ?? null,
            }
          : null,
      });

      if (existing) {
        toUpdateIds.push(existing.id);
      } else {
        toCreatePayloads.push({
          workspaceId: workspaceId,
          clientId,
          folderId: folder.id,
          userId,
          assignedById: admin.id,
          canView: capabilities.canView,
          canUpload: capabilities.canUpload,
          canEdit: capabilities.canEdit,
          canDownload: capabilities.canDownload,
          canDelete: capabilities.canDelete,
          canShare: capabilities.canShare,
          inheritChildren,
          isOverride,
          expiresAt: expiryDate,
          revokedAt: null,
        });
      }
    }

    await prisma.$transaction(async (tx) => {
      if (toUpdateIds.length > 0) {
        await tx.driveFolderPermission.updateMany({
          where: { id: { in: toUpdateIds } },
          data: {
            assignedById: admin.id,
            canView: capabilities.canView,
            canUpload: capabilities.canUpload,
            canEdit: capabilities.canEdit,
            canDownload: capabilities.canDownload,
            canDelete: capabilities.canDelete,
            canShare: capabilities.canShare,
            inheritChildren,
            isOverride,
            expiresAt: expiryDate,
            revokedAt: null,
          },
        });
        upsertedIds.push(...toUpdateIds);
      }
      if (toCreatePayloads.length > 0) {
        const created = await tx.driveFolderPermission.createManyAndReturn({
          data: toCreatePayloads,
          select: { id: true },
        });
        upsertedIds.push(...created.map((r) => r.id));
      }
    });

    const googleSyncErrors: string[] = [];
    const GOOGLE_SYNC_CONCURRENCY = 4;
    for (let i = 0; i < upsertedIds.length; i += GOOGLE_SYNC_CONCURRENCY) {
      const chunk = upsertedIds.slice(i, i + GOOGLE_SYNC_CONCURRENCY);
      const chunkResults = await Promise.all(
        chunk.map((permId) =>
          syncSinglePermissionWithGoogle({
            permissionId: permId,
            actorId: admin.id,
            workspaceId: workspaceId,
          })
        )
      );
      for (const syncRes of chunkResults) {
        if (!syncRes.skipped && !syncRes.synced && syncRes.error) {
          googleSyncErrors.push(syncRes.error);
        }
      }
    }

    await recordDriveActivityLogsBatch(
      auditPayloads.map((item) => ({
        workspaceId: workspaceId,
        actorId: admin.id,
        action: item.isUpdate ? 'PERMISSION_UPDATED' : 'PERMISSION_GRANTED',
        clientId,
        folderId: item.folderId,
        targetLabel: `${targetUser.name} -> ${item.path}`,
        metadata: {
          affectedUserId: targetUser.id,
          affectedUserName: targetUser.name,
          previousPermissions: item.previousPermissions,
          newPermissions: {
            ...capabilities,
            inheritChildren,
            isOverride,
            expiresAt: expiryDate?.toISOString() ?? null,
          },
        },
      }))
    );

    await NotificationDispatcherService.dispatch({
      workspaceId: workspaceId,
      recipientIds: [targetUser.id],
      actorId: admin.id,
      category: 'DRIVE',
      eventType: 'DRIVE_PERMISSION_GRANTED',
      severity: 'INFO',
      title: `Drive folder access granted (${validFolders.length})`,
      message: `${admin.name} granted folder access permissions across ${validFolders.length} Drive folder(s).`,
      link: '/dashboard/my-drive',
      targetId: validFolders[0]?.id ?? null,
      targetType: 'drive_folder',
    });

    return {
      ok: true,
      data: {
        assignedCount: validFolders.length,
        googleSyncStatus: googleSyncErrors.length > 0 ? 'FAILED' : 'OK',
        ...(googleSyncErrors.length > 0
          ? {
              googleSyncWarning: `APPLICATION ACCESS UPDATED – GOOGLE DRIVE SYNC FAILED: ${googleSyncErrors[0]}`,
            }
          : {}),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to assign folder permissions.'),
    };
  }
}

export async function bulkAssignPermissionsAction(
  rawInput: unknown
): Promise<ActionResult<{ totalAssignedPairs: number }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.access.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = bulkAssignPermissionsSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid bulk assignment payload.',
      };
    }

    const { userIds, folderIds, capabilities, inheritChildren, isOverride, expiresAt } =
      parsed.data;
    const expiryDate = expiresAt ? new Date(expiresAt) : null;
    if (expiryDate && expiryDate <= new Date()) {
      return { ok: false, error: 'Expiry date must be in the future.' };
    }

    const [users, folders] = await Promise.all([
      findActiveDriveWorkspaceUsersByIds(workspaceId, userIds),
      prisma.driveFolder.findMany({
        where: { id: { in: folderIds }, workspaceId, isArchived: false },
        select: { id: true, clientId: true, path: true },
      }),
    ]);

    if (users.length !== userIds.length) {
      return { ok: false, error: 'One or more selected employees are invalid or inactive.' };
    }
    if (folders.length !== folderIds.length) {
      return { ok: false, error: 'One or more selected folders are invalid or archived.' };
    }

    const existingBulkPerms = await prisma.driveFolderPermission.findMany({
      where: {
        workspaceId,
        userId: { in: users.map((u) => u.id) },
        folderId: { in: folders.map((f) => f.id) },
      },
      select: { id: true, folderId: true, userId: true },
    });
    const existingBulkIdByPair = new Map(
      existingBulkPerms.map((p) => [`${p.folderId}::${p.userId}`, p.id])
    );

    const bulkUpdateIds: string[] = [];
    const bulkCreatePayloads: Array<{
      workspaceId: string;
      clientId: string;
      folderId: string;
      userId: string;
      assignedById: string;
      canView: boolean;
      canUpload: boolean;
      canEdit: boolean;
      canDownload: boolean;
      canDelete: boolean;
      canShare: boolean;
      inheritChildren: boolean;
      isOverride: boolean;
      expiresAt: Date | null;
      revokedAt: null;
    }> = [];

    for (const user of users) {
      for (const folder of folders) {
        const existingId = existingBulkIdByPair.get(`${folder.id}::${user.id}`);
        if (existingId) {
          bulkUpdateIds.push(existingId);
        } else {
          bulkCreatePayloads.push({
            workspaceId,
            clientId: folder.clientId,
            folderId: folder.id,
            userId: user.id,
            assignedById: admin.id,
            ...capabilities,
            inheritChildren,
            isOverride,
            expiresAt: expiryDate,
            revokedAt: null,
          });
        }
      }
    }

    await prisma.$transaction(async (tx) => {
      if (bulkUpdateIds.length > 0) {
        await tx.driveFolderPermission.updateMany({
          where: { id: { in: bulkUpdateIds } },
          data: {
            assignedById: admin.id,
            ...capabilities,
            inheritChildren,
            isOverride,
            expiresAt: expiryDate,
            revokedAt: null,
          },
        });
      }
      if (bulkCreatePayloads.length > 0) {
        await tx.driveFolderPermission.createMany({
          data: bulkCreatePayloads,
          skipDuplicates: true,
        });
      }
    });

    // Record all affected employee-folder assignments in a single sanitized batch
    const newPermSnapshot = {
      ...capabilities,
      inheritChildren,
      isOverride,
      expiresAt: expiryDate?.toISOString() ?? null,
    };
    const batchLogs: Parameters<typeof recordDriveActivityLogsBatch>[0] = [];
    for (const user of users) {
      for (const folder of folders) {
        batchLogs.push({
          workspaceId: workspaceId,
          actorId: admin.id,
          action: 'BULK_PERMISSION_ASSIGNED',
          clientId: folder.clientId,
          folderId: folder.id,
          targetLabel: `${user.name} -> ${folder.path}`,
          metadata: {
            affectedUserId: user.id,
            affectedUserName: user.name,
            newPermissions: newPermSnapshot,
          },
        });
      }
    }
    await recordDriveActivityLogsBatch(batchLogs);

    await NotificationDispatcherService.dispatch({
      workspaceId: workspaceId,
      recipientIds: users.map((u) => u.id),
      actorId: admin.id,
      category: 'DRIVE',
      eventType: 'DRIVE_PERMISSION_GRANTED',
      severity: 'INFO',
      title: `Drive folder access granted (${folders.length})`,
      message: `${admin.name} assigned folder access permissions across ${folders.length} Drive folder(s).`,
      link: '/dashboard/my-drive',
      targetId: folders[0]?.id ?? null,
      targetType: 'drive_folder',
    });

    return { ok: true, data: { totalAssignedPairs: users.length * folders.length } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Bulk permission assignment failed.'),
    };
  }
}

export async function revokeFolderPermissionAction(
  rawInput: unknown
): Promise<ActionResult<{ permissionId: string; googleSyncWarning?: string }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.access.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = revokeFolderPermissionSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid revocation request.' };
    }

    const existing = await prisma.driveFolderPermission.findUnique({
      where: { id: parsed.data.permissionId },
      include: {
        user: { select: { id: true, name: true } },
        folder: { select: { id: true, path: true } },
      },
    });
    if (!existing || existing.workspaceId !== workspaceId) {
      return { ok: false, error: 'Permission assignment not found.' };
    }

    await prisma.driveFolderPermission.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });

    const syncRes = await syncSinglePermissionWithGoogle({
      permissionId: existing.id,
      actorId: admin.id,
      workspaceId: workspaceId,
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'PERMISSION_REVOKED',
      clientId: existing.clientId,
      folderId: existing.folderId,
      targetLabel: `${existing.user.name} -> ${existing.folder.path}`,
      metadata: {
        affectedUserId: existing.user.id,
        affectedUserName: existing.user.name,
        previousPermissions: {
          canView: existing.canView,
          canUpload: existing.canUpload,
          canEdit: existing.canEdit,
          canDownload: existing.canDownload,
          canDelete: existing.canDelete,
          canShare: existing.canShare,
          inheritChildren: existing.inheritChildren,
        },
      },
    });

    await NotificationDispatcherService.dispatch({
      workspaceId: workspaceId,
      recipientIds: [existing.user.id],
      actorId: admin.id,
      category: 'DRIVE',
      eventType: 'DRIVE_PERMISSION_REVOKED',
      severity: 'WARNING',
      title: 'Drive folder access revoked',
      message: `${admin.name} revoked your access to folder "${existing.folder.path}".`,
      link: '/dashboard/my-drive',
      targetId: existing.folderId,
      targetType: 'drive_folder',
    });

    return {
      ok: true,
      data: {
        permissionId: existing.id,
        ...(!syncRes.skipped && !syncRes.synced && syncRes.error
          ? {
              googleSyncWarning: `APPLICATION ACCESS UPDATED – GOOGLE DRIVE SYNC FAILED: ${syncRes.error}`,
            }
          : {}),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to revoke folder permission.'),
    };
  }
}

export async function listPermissionMatrixRowsAction(): Promise<
  ActionResult<{ rows: DrivePermissionMatrixRowDTO[] }>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.access.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const now = new Date();

    const [permRows, allFolders] = await Promise.all([
      prisma.driveFolderPermission.findMany({
        where: { workspaceId: workspaceId },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              department: { select: { name: true } },
              role: { select: { name: true } },
            },
          },
          client: { select: { id: true, name: true } },
          folder: { select: { id: true, name: true, path: true, isSensitive: true } },
          assignedBy: { select: { name: true } },
        },
        orderBy: [{ updatedAt: 'desc' }],
      }),
      prisma.driveFolder.findMany({
        where: { workspaceId: workspaceId, isArchived: false },
        include: { client: { select: { id: true, name: true } } },
      }),
    ]);

    const parentMap = new Map(
      allFolders.map((f) => [f.id, { parentId: f.parentId, path: f.path }])
    );
    const permsByUserClient = new Map<string, typeof permRows>();
    for (const p of permRows) {
      const k = `${p.userId}:${p.clientId}`;
      const list = permsByUserClient.get(k) ?? [];
      list.push(p);
      permsByUserClient.set(k, list);
    }

    const matrixRows: DrivePermissionMatrixRowDTO[] = [];
    for (const p of permRows) {
      const userClientGrants = permsByUserClient.get(`${p.userId}:${p.clientId}`) ?? [];
      // Also resolve parent inherited baseline excluding this exact row
      const ancestorGrants = userClientGrants
        .filter((g) => g.folderId !== p.folderId)
        .map((g) => ({
          folderId: g.folderId,
          folderPath: g.folder.path,
          inheritChildren: g.inheritChildren,
          isOverride: g.isOverride,
          canView: g.canView,
          canUpload: g.canUpload,
          canEdit: g.canEdit,
          canDownload: g.canDownload,
          canDelete: g.canDelete,
          canShare: g.canShare,
          expiresAt: g.expiresAt,
          revokedAt: g.revokedAt,
        }));

      const inheritedEval = evaluateEffectiveFolderPermission({
        user: { id: p.userId, isAdmin: false, roleName: p.user.role.name },
        targetFolderId: p.folderId,
        targetWorkspaceId: workspaceId,
        parentMap,
        grants: ancestorGrants,
        now,
      });

      const effectiveEval = evaluateEffectiveFolderPermission({
        user: { id: p.userId, isAdmin: false, roleName: p.user.role.name },
        targetFolderId: p.folderId,
        targetWorkspaceId: workspaceId,
        parentMap,
        grants: userClientGrants.map((g) => ({
          folderId: g.folderId,
          folderPath: g.folder.path,
          inheritChildren: g.inheritChildren,
          isOverride: g.isOverride,
          canView: g.canView,
          canUpload: g.canUpload,
          canEdit: g.canEdit,
          canDownload: g.canDownload,
          canDelete: g.canDelete,
          canShare: g.canShare,
          expiresAt: g.expiresAt,
          revokedAt: g.revokedAt,
        })),
        now,
      });

      matrixRows.push({
        assignmentId: p.id,
        userId: p.userId,
        userName: p.user.name,
        userEmail: p.user.email,
        departmentName: p.user.department.name,
        userSystemRole: p.user.role.name,
        clientId: p.clientId,
        clientName: p.client.name,
        folderId: p.folderId,
        folderName: p.folder.name,
        folderPath: p.folder.path,
        isSensitiveFolder: p.folder.isSensitive,
        directCapabilities: {
          canView: p.canView,
          canUpload: p.canUpload,
          canEdit: p.canEdit,
          canDownload: p.canDownload,
          canDelete: p.canDelete,
          canShare: p.canShare,
        },
        inheritedCapabilities:
          inheritedEval.source === 'INHERITED'
            ? {
                canView: inheritedEval.canView,
                canUpload: inheritedEval.canUpload,
                canEdit: inheritedEval.canEdit,
                canDownload: inheritedEval.canDownload,
                canDelete: inheritedEval.canDelete,
                canShare: inheritedEval.canShare,
              }
            : null,
        effectiveCapabilities: {
          canView: effectiveEval.canView,
          canUpload: effectiveEval.canUpload,
          canEdit: effectiveEval.canEdit,
          canDownload: effectiveEval.canDownload,
          canDelete: effectiveEval.canDelete,
          canShare: effectiveEval.canShare,
        },
        source: effectiveEval.source,
        assignedByName: p.assignedBy?.name ?? null,
        expiresAt: p.expiresAt ? p.expiresAt.toISOString() : null,
        status: computeAssignmentStatus(p.revokedAt, p.expiresAt, now),
      });
    }

    return { ok: true, data: { rows: matrixRows } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to load Permission Matrix.'),
    };
  }
}
