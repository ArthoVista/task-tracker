'use server';

import { resolveDriveWorkspaceId } from '../repositories/drive.repository';

import { prisma } from '@/lib/prisma';
import { getActionErrorMessage, requireAuth } from '@/lib/rbac';
import type { ActionResult } from '@/types';
import { PREVIEWABLE_DOCUMENT_MIMES } from '../constants';
import { recordDriveActivityLog } from '../lib/audit';
import { myDriveQuerySchema } from '../schemas';
import {
  assertDriveFolderAccess,
  evaluateEffectiveFolderPermission,
  touchFolderPermissionAccess,
} from '../services/authorization.service';
import type {
  DriveDocumentDTO,
  MyDriveFolderNodeDTO,
  MyDriveWorkspaceDataDTO,
} from '../types';


/**
 * Loads ONLY the clients, folders, and documents the authenticated user is currently permitted to VIEW.
 * Unassigned clients, expired permissions, and revoked permissions are completely excluded server-side.
 */
export async function getMyDriveWorkspaceAction(
  rawInput?: unknown
): Promise<ActionResult<MyDriveWorkspaceDataDTO>> {
  try {
    const user = await requireAuth();
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const parsed = myDriveQuerySchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      return { ok: false, error: 'Invalid My Drive query.' };
    }

    const { clientId: requestedClientId, folderId: requestedFolderId, search } = parsed.data;
    const isAdmin = user.isAdmin || user.roleName === 'ADMIN';
    const now = new Date();

    const [clients, allFolders, userPerms] = await Promise.all([
      prisma.driveClient.findMany({
        where: { workspaceId: workspaceId, status: 'ACTIVE' },
        select: { id: true, name: true, code: true, industry: true },
        orderBy: { name: 'asc' },
      }),
      prisma.driveFolder.findMany({
        where: { workspaceId: workspaceId, isArchived: false },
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
      isAdmin
        ? Promise.resolve([])
        : prisma.driveFolderPermission.findMany({
            where: { workspaceId: workspaceId, userId: user.id },
            include: { folder: { select: { path: true } } },
          }),
    ]);

    const foldersByClient = new Map<string, typeof allFolders>();
    for (const f of allFolders) {
      const list = foldersByClient.get(f.clientId) ?? [];
      list.push(f);
      foldersByClient.set(f.clientId, list);
    }

    const permsByClient = new Map<string, typeof userPerms>();
    for (const p of userPerms) {
      const list = permsByClient.get(p.clientId) ?? [];
      list.push(p);
      permsByClient.set(p.clientId, list);
    }

    const authorizedFolders: MyDriveFolderNodeDTO[] = [];
    const folderCountByClient = new Map<string, number>();

    for (const client of clients) {
      const clientFolders = foldersByClient.get(client.id) ?? [];
      const parentMap = new Map(
        clientFolders.map((f) => [f.id, { parentId: f.parentId, path: f.path }])
      );
      const clientGrants = (permsByClient.get(client.id) ?? []).map((p) => ({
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
      }));

      for (const f of clientFolders) {
        const eff = evaluateEffectiveFolderPermission({
          user,
          targetFolderId: f.id,
          targetWorkspaceId: f.workspaceId,
          userWorkspaceId: workspaceId,
          parentMap,
          grants: clientGrants,
          now,
        });

        if (eff.status === 'ACTIVE' && eff.canView) {
          authorizedFolders.push({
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
            effectivePermission: eff,
          });
          folderCountByClient.set(client.id, (folderCountByClient.get(client.id) ?? 0) + 1);
        }
      }
    }

    const authorizedClients = clients
      .filter((c) => (folderCountByClient.get(c.id) ?? 0) > 0)
      .map((c) => ({
        id: c.id,
        name: c.name,
        code: c.code,
        businessType: c.industry,
        folderCount: folderCountByClient.get(c.id) ?? 0,
      }));

    const authorizedFolderMap = new Map(authorizedFolders.map((f) => [f.id, f]));
    const authorizedFolderIds = Array.from(authorizedFolderMap.keys());

    // Prevent ID tampering on direct folderId/clientId selection
    if (requestedFolderId) {
      await assertDriveFolderAccess(user, requestedFolderId, 'VIEW', workspaceId);
      const selectedFolder = authorizedFolderMap.get(requestedFolderId);
      if (selectedFolder && !isAdmin) {
        await touchFolderPermissionAccess(user.id, selectedFolder.effectivePermission, workspaceId);
        await recordDriveActivityLog({
          workspaceId: workspaceId,
          actorId: user.id,
          action: 'FOLDER_ACCESSED',
          clientId: selectedFolder.clientId,
          folderId: selectedFolder.id,
          targetLabel: selectedFolder.path,
        });
      }
    }

    const scopedFolders = requestedFolderId
      ? [requestedFolderId]
      : requestedClientId
      ? authorizedFolders
          .filter((f) => f.clientId === requestedClientId)
          .map((f) => f.id)
      : authorizedFolderIds;

    const q = search.trim().toLowerCase();
    const filteredVisibleFolders = q
      ? authorizedFolders.filter(
          (f) => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)
        )
      : authorizedFolders;

    const docRows =
      scopedFolders.length === 0
        ? []
        : await prisma.driveDocument.findMany({
            where: {
              workspaceId: workspaceId,
              isArchived: false,
              folderId: { in: scopedFolders },
              ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}),
            },
            include: {
              client: { select: { name: true } },
              folder: { select: { path: true } },
              owner: { select: { name: true } },
              uploader: { select: { name: true } },
            },
            orderBy: { updatedAt: 'desc' },
            take: 150,
          });

    const documents: DriveDocumentDTO[] = docRows.map((row) => ({
      id: row.id,
      workspaceId: row.workspaceId,
      clientId: row.clientId,
      clientName: row.client.name,
      folderId: row.folderId,
      folderPath: row.folder.path,
      name: row.name,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      storageProvider: row.storageProvider,
      isArchived: row.isArchived,
      previewable: PREVIEWABLE_DOCUMENT_MIMES.has(row.mimeType),
      ownerId: row.ownerId,
      ownerName: row.owner?.name ?? null,
      uploaderId: row.uploaderId,
      uploaderName: row.uploader?.name ?? null,
      accessUrl: `/api/drive/documents/${row.id}`,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));

    return {
      ok: true,
      data: {
        clients: authorizedClients,
        folders: filteredVisibleFolders,
        documents,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to load My Drive workspace.'),
    };
  }
}
