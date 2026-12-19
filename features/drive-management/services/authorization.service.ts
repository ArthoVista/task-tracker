import { prisma } from '@/lib/prisma';
import { AuthError, type AuthUser } from '@/lib/rbac';
import { recordDriveActivityLog, recordDriveActivityLogsBatch } from '../lib/audit';
import type { DriveEffectivePermissionDTO } from '../types';

export type DriveCapability = 'VIEW' | 'UPLOAD' | 'EDIT' | 'DOWNLOAD' | 'DELETE' | 'SHARE';

const CAPABILITY_COLUMN_MAP: Record<
  DriveCapability,
  'canView' | 'canUpload' | 'canEdit' | 'canDownload' | 'canDelete' | 'canShare'
> = {
  VIEW: 'canView',
  UPLOAD: 'canUpload',
  EDIT: 'canEdit',
  DOWNLOAD: 'canDownload',
  DELETE: 'canDelete',
  SHARE: 'canShare',
};

export interface EvaluatablePermissionGrant {
  folderId: string;
  folderPath?: string;
  inheritChildren: boolean;
  isOverride: boolean;
  canView: boolean;
  canUpload: boolean;
  canEdit: boolean;
  canDownload: boolean;
  canDelete: boolean;
  canShare: boolean;
  expiresAt?: Date | null;
  revokedAt?: Date | null;
}

const NONE_CAPABILITIES = {
  canView: false,
  canUpload: false,
  canEdit: false,
  canDownload: false,
  canDelete: false,
  canShare: false,
};

const FULL_CAPABILITIES = {
  canView: true,
  canUpload: true,
  canEdit: true,
  canDownload: true,
  canDelete: true,
  canShare: true,
};

/**
 * Deterministic evaluator resolving effective folder permissions across:
 * 1. Workspace/organization isolation
 * 2. Admin role full authorization
 * 3. Active vs revoked/expired grants (enforced immediately by current timestamp)
 * 4. Explicit child-folder overrides vs nearest-ancestor inheritance (`inheritChildren`)
 */
export function evaluateEffectiveFolderPermission(input: {
  user: Pick<AuthUser, 'id' | 'isAdmin' | 'roleName'>;
  targetFolderId: string;
  targetWorkspaceId: string;
  userWorkspaceId?: string;
  parentMap: Map<string, { parentId: string | null; path: string }>;
  grants: EvaluatablePermissionGrant[];
  now?: Date;
}): DriveEffectivePermissionDTO {
  const expectedWs = input.userWorkspaceId?.trim();
  const targetWs = input.targetWorkspaceId?.trim();
  if (!expectedWs || !targetWs || targetWs !== expectedWs) {
    return {
      folderId: input.targetFolderId,
      ...NONE_CAPABILITIES,
      source: 'NONE',
      status: 'NONE',
      inheritedFromFolderId: null,
      inheritedFromPath: null,
      isOverride: false,
      inheritChildren: false,
      expiresAt: null,
    };
  }

  if (input.user.isAdmin || input.user.roleName === 'ADMIN') {
    return {
      folderId: input.targetFolderId,
      ...FULL_CAPABILITIES,
      source: 'DIRECT',
      status: 'ACTIVE',
      inheritedFromFolderId: null,
      inheritedFromPath: null,
      isOverride: false,
      inheritChildren: true,
      expiresAt: null,
    };
  }

  const now = input.now ?? new Date();
  const activeGrants = input.grants.filter(
    (g) => !g.revokedAt && (!g.expiresAt || g.expiresAt > now)
  );
  const activeByFolder = new Map(activeGrants.map((g) => [g.folderId, g]));

  // 1. Direct grant / explicit child override takes deterministic precedence
  const direct = activeByFolder.get(input.targetFolderId);
  if (direct) {
    return {
      folderId: input.targetFolderId,
      canView: direct.canView,
      canUpload: direct.canUpload,
      canEdit: direct.canEdit,
      canDownload: direct.canDownload,
      canDelete: direct.canDelete,
      canShare: direct.canShare,
      source: direct.isOverride ? 'EXPLICIT_OVERRIDE' : 'DIRECT',
      status: 'ACTIVE',
      inheritedFromFolderId: null,
      inheritedFromPath: null,
      isOverride: direct.isOverride,
      inheritChildren: direct.inheritChildren,
      expiresAt: direct.expiresAt ? direct.expiresAt.toISOString() : null,
    };
  }

  // 2. Nearest active ancestor grant with `inheritChildren = true`
  let cursor = input.parentMap.get(input.targetFolderId)?.parentId ?? null;
  const visited = new Set<string>([input.targetFolderId]);
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    const grant = activeByFolder.get(cursor);
    if (grant && grant.inheritChildren) {
      const ancestorNode = input.parentMap.get(cursor);
      return {
        folderId: input.targetFolderId,
        canView: grant.canView,
        canUpload: grant.canUpload,
        canEdit: grant.canEdit,
        canDownload: grant.canDownload,
        canDelete: grant.canDelete,
        canShare: grant.canShare,
        source: 'INHERITED',
        status: 'ACTIVE',
        inheritedFromFolderId: cursor,
        inheritedFromPath: grant.folderPath ?? ancestorNode?.path ?? null,
        isOverride: false,
        inheritChildren: true,
        expiresAt: grant.expiresAt ? grant.expiresAt.toISOString() : null,
      };
    }
    cursor = input.parentMap.get(cursor)?.parentId ?? null;
  }

  // 3. Report explicit EXPIRED / REVOKED status on target folder if an inactive direct row exists
  const directInactive = input.grants.find((g) => g.folderId === input.targetFolderId);
  const inactiveStatus = directInactive?.revokedAt
    ? 'REVOKED'
    : directInactive?.expiresAt && directInactive.expiresAt <= now
    ? 'EXPIRED'
    : 'NONE';

  return {
    folderId: input.targetFolderId,
    ...NONE_CAPABILITIES,
    source: 'NONE',
    status: inactiveStatus,
    inheritedFromFolderId: null,
    inheritedFromPath: null,
    isOverride: false,
    inheritChildren: false,
    expiresAt: directInactive?.expiresAt ? directInactive.expiresAt.toISOString() : null,
  };
}

/**
 * Legacy-compatible single-capability evaluation wrapper.
 */
export function evaluateFolderPermission(input: {
  user: Pick<AuthUser, 'id' | 'isAdmin' | 'roleName'>;
  targetFolderId: string;
  targetWorkspaceId: string;
  userWorkspaceId?: string;
  capability: DriveCapability;
  parentMap: Map<string, string | null>;
  grants: EvaluatablePermissionGrant[];
  now?: Date;
}): boolean {
  const mappedParent = new Map<string, { parentId: string | null; path: string }>();
  for (const [id, parentId] of input.parentMap.entries()) {
    mappedParent.set(id, { parentId, path: '' });
  }
  const effective = evaluateEffectiveFolderPermission({
    user: input.user,
    targetFolderId: input.targetFolderId,
    targetWorkspaceId: input.targetWorkspaceId,
    userWorkspaceId: input.userWorkspaceId,
    parentMap: mappedParent,
    grants: input.grants,
    now: input.now,
  });
  return Boolean(effective[CAPABILITY_COLUMN_MAP[input.capability]]);
}

export async function getEffectiveFolderPermissions(
  user: Pick<AuthUser, 'id' | 'isAdmin' | 'roleName'> & {
    permissions?: string[];
  },
  folderId: string,
  workspaceId: string
): Promise<DriveEffectivePermissionDTO> {
  const folder = await prisma.driveFolder.findUnique({
    where: { id: folderId },
    select: { id: true, clientId: true, parentId: true, path: true, workspaceId: true },
  });

  if (!folder || folder.workspaceId !== workspaceId) {
    return {
      folderId,
      ...NONE_CAPABILITIES,
      source: 'NONE',
      status: 'NONE',
      inheritedFromFolderId: null,
      inheritedFromPath: null,
      isOverride: false,
      inheritChildren: false,
      expiresAt: null,
    };
  }

  if (user.isAdmin || user.roleName === 'ADMIN') {
    return {
      folderId,
      ...FULL_CAPABILITIES,
      source: 'DIRECT',
      status: 'ACTIVE',
      inheritedFromFolderId: null,
      inheritedFromPath: null,
      isOverride: false,
      inheritChildren: true,
      expiresAt: null,
    };
  }

  const [perms, clientFolders] = await Promise.all([
    prisma.driveFolderPermission.findMany({
      where: { workspaceId, clientId: folder.clientId, userId: user.id },
      include: { folder: { select: { path: true } } },
    }),
    prisma.driveFolder.findMany({
      where: { clientId: folder.clientId, workspaceId },
      select: { id: true, parentId: true, path: true },
    }),
  ]);

  const parentMap = new Map(
    clientFolders.map((f) => [f.id, { parentId: f.parentId, path: f.path }])
  );
  return evaluateEffectiveFolderPermission({
    user,
    targetFolderId: folderId,
    targetWorkspaceId: folder.workspaceId,
    userWorkspaceId: workspaceId,
    parentMap,
    grants: perms.map((p) => ({
      folderId: p.folderId,
      folderPath: p.folder.path,
      inheritChildren: p.inheritChildren,
      isOverride: p.isOverride,
      canView: p.canView,
      canUpload: p.canUpload,
      canEdit: p.canEdit,
      canDownload: p.canDownload,
      canDelete: p.canDelete,
      canShare: p.canShare,
      expiresAt: p.expiresAt,
      revokedAt: p.revokedAt,
    })),
  });
}

export async function canAccessDriveFolder(
  user: Pick<AuthUser, 'id' | 'isAdmin' | 'roleName'>,
  folderId: string,
  capability: DriveCapability = 'VIEW',
  workspaceId: string
): Promise<boolean> {
  const effective = await getEffectiveFolderPermissions(user, folderId, workspaceId);
  return Boolean(effective[CAPABILITY_COLUMN_MAP[capability]]);
}

export async function assertDriveFolderAccess(
  user: Pick<AuthUser, 'id' | 'isAdmin' | 'roleName'>,
  folderId: string,
  capability: DriveCapability = 'VIEW',
  workspaceId: string,
  precomputedBatchMap?: Map<string, boolean>
): Promise<DriveEffectivePermissionDTO> {
  if (precomputedBatchMap) {
    const allowed = Boolean(precomputedBatchMap.get(`${folderId}::${capability}`));
    if (!allowed) {
      throw new AuthError(`Forbidden: missing Drive ${capability} access on folder.`, 403);
    }
    return {
      folderId,
      ...NONE_CAPABILITIES,
      [CAPABILITY_COLUMN_MAP[capability]]: true,
      source: 'DIRECT',
      status: 'ACTIVE',
      inheritedFromFolderId: null,
      inheritedFromPath: null,
      isOverride: false,
      inheritChildren: false,
      expiresAt: null,
    };
  }

  const effective = await getEffectiveFolderPermissions(user, folderId, workspaceId);
  if (!effective[CAPABILITY_COLUMN_MAP[capability]]) {
    const folderMeta = await prisma.driveFolder
      .findUnique({
        where: { id: folderId },
        select: { clientId: true, path: true },
      })
      .catch(() => null);

    await recordDriveActivityLog({
      workspaceId,
      actorId: user.id,
      action: 'UNAUTHORIZED_ACCESS_ATTEMPT',
      clientId: folderMeta?.clientId ?? null,
      folderId: folderMeta ? folderId : null,
      targetLabel: folderMeta?.path ?? folderId,
      success: false,
      metadata: {
        requestedCapability: capability,
        effectiveSource: effective.source,
        effectiveStatus: effective.status,
      },
    });

    throw new AuthError(`Forbidden: missing Drive ${capability} access on folder.`, 403);
  }
  return effective;
}

/**
 * Batch folder-capability evaluator to eliminate N+1 permission queries
 * during bulk document operations while preserving exact per-folder RBAC
 * evaluation, inheritance, workspace isolation, and denial audit logging.
 */
export async function checkDriveFoldersAccessBatch(
  user: Pick<AuthUser, 'id' | 'isAdmin' | 'roleName'>,
  requests: Array<{ folderId: string; capability: DriveCapability }>,
  workspaceId: string
): Promise<Map<string, boolean>> {
  const result = new Map<string, boolean>();
  if (requests.length === 0) return result;

  const uniqueFolderIds = Array.from(new Set(requests.map((r) => r.folderId)));
  const uniquePairs = Array.from(
    new Map(
      requests.map((r) => [`${r.folderId}::${r.capability}`, r])
    ).values()
  );

  const targetFolders = await prisma.driveFolder.findMany({
    where: { id: { in: uniqueFolderIds } },
    select: {
      id: true,
      clientId: true,
      parentId: true,
      path: true,
      workspaceId: true,
    },
  });

  const targetById = new Map(targetFolders.map((f) => [f.id, f]));
  const isAdminUser = user.isAdmin || user.roleName === 'ADMIN';

  if (isAdminUser) {
    const deniedLogs: Parameters<typeof recordDriveActivityLogsBatch>[0] = [];
    for (const req of uniquePairs) {
      const folder = targetById.get(req.folderId);
      const allowed = Boolean(folder && folder.workspaceId === workspaceId);
      result.set(`${req.folderId}::${req.capability}`, allowed);
      if (!allowed) {
        deniedLogs.push({
          workspaceId,
          actorId: user.id,
          action: 'UNAUTHORIZED_ACCESS_ATTEMPT',
          clientId: folder?.clientId ?? null,
          folderId: folder ? req.folderId : null,
          targetLabel: folder?.path ?? req.folderId,
          success: false,
          metadata: {
            requestedCapability: req.capability,
            effectiveSource: 'NONE',
            effectiveStatus: 'NONE',
          },
        });
      }
    }
    if (deniedLogs.length > 0) {
      await recordDriveActivityLogsBatch(deniedLogs);
    }
    return result;
  }

  const validClientIds = Array.from(
    new Set(
      targetFolders
        .filter((f) => f.workspaceId === workspaceId)
        .map((f) => f.clientId)
    )
  );

  const [perms, clientFolders] =
    validClientIds.length > 0
      ? await Promise.all([
          prisma.driveFolderPermission.findMany({
            where: {
              workspaceId,
              clientId: { in: validClientIds },
              userId: user.id,
            },
            include: { folder: { select: { path: true } } },
          }),
          prisma.driveFolder.findMany({
            where: { clientId: { in: validClientIds }, workspaceId },
            select: { id: true, clientId: true, parentId: true, path: true },
          }),
        ])
      : [[], []];

  const parentMapsByClient = new Map<
    string,
    Map<string, { parentId: string | null; path: string }>
  >();
  for (const cf of clientFolders) {
    let map = parentMapsByClient.get(cf.clientId);
    if (!map) {
      map = new Map();
      parentMapsByClient.set(cf.clientId, map);
    }
    map.set(cf.id, { parentId: cf.parentId, path: cf.path });
  }

  const grantsByClient = new Map<string, EvaluatablePermissionGrant[]>();
  for (const p of perms) {
    let list = grantsByClient.get(p.clientId);
    if (!list) {
      list = [];
      grantsByClient.set(p.clientId, list);
    }
    list.push({
      folderId: p.folderId,
      folderPath: p.folder.path,
      inheritChildren: p.inheritChildren,
      isOverride: p.isOverride,
      canView: p.canView,
      canUpload: p.canUpload,
      canEdit: p.canEdit,
      canDownload: p.canDownload,
      canDelete: p.canDelete,
      canShare: p.canShare,
      expiresAt: p.expiresAt,
      revokedAt: p.revokedAt,
    });
  }

  const deniedLogs: Parameters<typeof recordDriveActivityLogsBatch>[0] = [];
  const effectiveCache = new Map<string, DriveEffectivePermissionDTO>();

  for (const req of uniquePairs) {
    const folder = targetById.get(req.folderId);
    if (!folder || folder.workspaceId !== workspaceId) {
      result.set(`${req.folderId}::${req.capability}`, false);
      deniedLogs.push({
        workspaceId,
        actorId: user.id,
        action: 'UNAUTHORIZED_ACCESS_ATTEMPT',
        clientId: folder?.clientId ?? null,
        folderId: folder ? req.folderId : null,
        targetLabel: folder?.path ?? req.folderId,
        success: false,
        metadata: {
          requestedCapability: req.capability,
          effectiveSource: 'NONE',
          effectiveStatus: 'NONE',
        },
      });
      continue;
    }

    let effective = effectiveCache.get(req.folderId);
    if (!effective) {
      effective = evaluateEffectiveFolderPermission({
        user,
        targetFolderId: req.folderId,
        targetWorkspaceId: folder.workspaceId,
        userWorkspaceId: workspaceId,
        parentMap: parentMapsByClient.get(folder.clientId) ?? new Map(),
        grants: grantsByClient.get(folder.clientId) ?? [],
      });
      effectiveCache.set(req.folderId, effective);
    }

    const allowed = Boolean(effective[CAPABILITY_COLUMN_MAP[req.capability]]);
    result.set(`${req.folderId}::${req.capability}`, allowed);
    if (!allowed) {
      deniedLogs.push({
        workspaceId,
        actorId: user.id,
        action: 'UNAUTHORIZED_ACCESS_ATTEMPT',
        clientId: folder.clientId,
        folderId: req.folderId,
        targetLabel: folder.path,
        success: false,
        metadata: {
          requestedCapability: req.capability,
          effectiveSource: effective.source,
          effectiveStatus: effective.status,
        },
      });
    }
  }

  if (deniedLogs.length > 0) {
    await recordDriveActivityLogsBatch(deniedLogs);
  }

  return result;
}

export const canViewDriveFolder = (
  user: Pick<AuthUser, 'id' | 'isAdmin' | 'roleName'>,
  folderId: string,
  workspaceId: string
) => canAccessDriveFolder(user, folderId, 'VIEW', workspaceId);

export const canUploadDriveDocument = (
  user: Pick<AuthUser, 'id' | 'isAdmin' | 'roleName'>,
  folderId: string,
  workspaceId: string
) => canAccessDriveFolder(user, folderId, 'UPLOAD', workspaceId);

export const canEditDriveDocument = (
  user: Pick<AuthUser, 'id' | 'isAdmin' | 'roleName'>,
  folderId: string,
  workspaceId: string
) => canAccessDriveFolder(user, folderId, 'EDIT', workspaceId);

export const canDownloadDriveDocument = (
  user: Pick<AuthUser, 'id' | 'isAdmin' | 'roleName'>,
  folderId: string,
  workspaceId: string
) => canAccessDriveFolder(user, folderId, 'DOWNLOAD', workspaceId);

export const canDeleteDriveDocument = (
  user: Pick<AuthUser, 'id' | 'isAdmin' | 'roleName'>,
  folderId: string,
  workspaceId: string
) => canAccessDriveFolder(user, folderId, 'DELETE', workspaceId);

export const canShareDriveFolder = (
  user: Pick<AuthUser, 'id' | 'isAdmin' | 'roleName'>,
  folderId: string,
  workspaceId: string
) => canAccessDriveFolder(user, folderId, 'SHARE', workspaceId);

export async function touchFolderPermissionAccess(
  userId: string,
  effective: DriveEffectivePermissionDTO,
  workspaceId: string
): Promise<void> {
  const targetGrantFolderId = effective.inheritedFromFolderId ?? effective.folderId;
  if (!targetGrantFolderId || effective.source === 'NONE') return;

  await prisma.driveFolderPermission
    .updateMany({
      where: {
        workspaceId,
        userId,
        folderId: targetGrantFolderId,
        revokedAt: null,
      },
      data: { lastAccessedAt: new Date() },
    })
    .catch(() => {});
}
