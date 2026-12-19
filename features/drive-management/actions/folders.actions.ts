'use server';

import { resolveDriveWorkspaceId } from '../repositories/drive.repository';

import { prisma } from '@/lib/prisma';
import { getActionErrorMessage } from '@/lib/rbac';
import type { ActionResult } from '@/types';
import { requireDrivePortalPermission } from '../lib/authorization';
import { recordDriveActivityLog } from '../lib/audit';
import { getDriveStorageStatus } from '../lib/storage';
import {
  archiveFolderSchema,
  createFolderSchema,
  deleteFolderSchema,
  listClientFoldersSchema,
  moveFolderSchema,
  renameFolderSchema,
} from '../schemas';
import type { DriveFolderDTO, DriveStorageStatusDTO } from '../types';
import { computeUpdatedFolderPath } from '../utils';


function mapFolderRow(row: {
  id: string;
  workspaceId: string;
  clientId: string;
  parentId: string | null;
  name: string;
  serviceName: string;
  path: string;
  isSensitive: boolean;
  isArchived: boolean;
  ownerId: string | null;
  owner: { name: string } | null;
  _count: { documents: number; children: number };
  createdAt: Date;
  updatedAt: Date;
}): DriveFolderDTO {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    clientId: row.clientId,
    parentId: row.parentId,
    name: row.name,
    serviceName: row.serviceName,
    path: row.path,
    isSensitive: row.isSensitive,
    isArchived: row.isArchived,
    ownerId: row.ownerId,
    ownerName: row.owner?.name ?? null,
    documentCount: row._count.documents,
    childCount: row._count.children,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listClientFolderTreeAction(rawInput: unknown): Promise<
  ActionResult<{
    folders: DriveFolderDTO[];
    rootFolderId: string | null;
    storageStatus: DriveStorageStatusDTO;
  }>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.clients.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = listClientFoldersSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid folder query.' };
    }

    const client = await prisma.driveClient.findUnique({
      where: { id: parsed.data.clientId },
      select: { id: true, workspaceId: true, rootFolderId: true },
    });
    if (!client || client.workspaceId !== workspaceId) {
      return { ok: false, error: 'Client not found.' };
    }

    const rows = await prisma.driveFolder.findMany({
      where: {
        clientId: client.id,
        workspaceId: workspaceId,
        ...(parsed.data.includeArchived ? {} : { isArchived: false }),
      },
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
    });

    return {
      ok: true,
      data: {
        folders: rows.map(mapFolderRow),
        rootFolderId: client.rootFolderId,
        storageStatus: getDriveStorageStatus(),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to load client folders.'),
    };
  }
}

export async function createDriveFolderAction(
  rawInput: unknown
): Promise<ActionResult<{ folder: DriveFolderDTO }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.clients.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = createFolderSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid folder payload.',
      };
    }

    const { clientId, name, isSensitive } = parsed.data;
    const client = await prisma.driveClient.findUnique({
      where: { id: clientId },
      select: { id: true, workspaceId: true, rootFolderId: true, name: true },
    });
    if (!client || client.workspaceId !== workspaceId) {
      return { ok: false, error: 'Client not found.' };
    }

    const resolvedParentId = parsed.data.parentId ?? client.rootFolderId;
    if (!resolvedParentId) {
      return { ok: false, error: 'Parent folder could not be resolved.' };
    }

    const parent = await prisma.driveFolder.findUnique({
      where: { id: resolvedParentId },
      select: {
        id: true,
        clientId: true,
        workspaceId: true,
        path: true,
        serviceName: true,
        isArchived: true,
      },
    });
    if (
      !parent ||
      parent.workspaceId !== workspaceId ||
      parent.clientId !== client.id
    ) {
      return { ok: false, error: 'Invalid parent folder for this client.' };
    }
    if (parent.isArchived) {
      return { ok: false, error: 'Cannot create subfolders inside an archived folder.' };
    }

    const path = computeUpdatedFolderPath(parent.path, name);
    const existing = await prisma.driveFolder.findUnique({
      where: { clientId_path: { clientId: client.id, path } },
      select: { id: true },
    });
    if (existing) {
      return { ok: false, error: `A folder named "${name}" already exists in this location.` };
    }

    const folder = await prisma.driveFolder.create({
      data: {
        workspaceId: workspaceId,
        clientId: client.id,
        parentId: parent.id,
        name,
        serviceName: parsed.data.serviceName || parent.serviceName || (parent.id === client.rootFolderId ? name : ''),
        path,
        isSensitive,
        ownerId: admin.id,
      },
      include: {
        owner: { select: { name: true } },
        _count: {
          select: {
            documents: { where: { isArchived: false } },
            children: { where: { isArchived: false } },
          },
        },
      },
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'FOLDER_CREATED',
      clientId: client.id,
      folderId: folder.id,
      targetLabel: folder.path,
    });

    return { ok: true, data: { folder: mapFolderRow(folder) } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to create folder.'),
    };
  }
}

export async function renameDriveFolderAction(
  rawInput: unknown
): Promise<ActionResult<{ folders: DriveFolderDTO[] }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.clients.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = renameFolderSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid folder name.',
      };
    }

    const folder = await prisma.driveFolder.findUnique({
      where: { id: parsed.data.folderId },
      include: { parent: { select: { path: true } } },
    });
    if (!folder || folder.workspaceId !== workspaceId) {
      return { ok: false, error: 'Folder not found.' };
    }
    if (!folder.parentId || !folder.parent) {
      return { ok: false, error: 'Rename client root folders from client details.' };
    }

    const oldPath = folder.path;
    const newPath = computeUpdatedFolderPath(folder.parent.path, parsed.data.name);

    if (oldPath !== newPath) {
      const collision = await prisma.driveFolder.findUnique({
        where: { clientId_path: { clientId: folder.clientId, path: newPath } },
        select: { id: true },
      });
      if (collision) {
        return { ok: false, error: `A folder named "${parsed.data.name}" already exists here.` };
      }
    }

    const updatedList = await prisma.$transaction(async (tx) => {
      const oldLikePrefix = `${oldPath}/`;

      await tx.driveFolder.update({
        where: { id: folder.id },
        data: { name: parsed.data.name, path: newPath },
      });

      await tx.$executeRaw`
        UPDATE "DriveFolder"
        SET "path" = ${newPath} || SUBSTRING("path" FROM ${oldPath.length + 1})
        WHERE "clientId" = ${folder.clientId}
          AND "id" <> ${folder.id}
          AND LEFT("path", ${oldLikePrefix.length}) = ${oldLikePrefix}
      `;

      return tx.driveFolder.findMany({
        where: { clientId: folder.clientId, workspaceId: workspaceId, isArchived: false },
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
      });
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'FOLDER_RENAMED',
      clientId: folder.clientId,
      folderId: folder.id,
      targetLabel: `${oldPath} -> ${newPath}`,
    });

    return { ok: true, data: { folders: updatedList.map(mapFolderRow) } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to rename folder.'),
    };
  }
}

export async function archiveDriveFolderAction(
  rawInput: unknown
): Promise<ActionResult<{ folderId: string; isArchived: boolean }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.clients.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = archiveFolderSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid folder archive request.' };
    }

    const folder = await prisma.driveFolder.findUnique({
      where: { id: parsed.data.folderId },
    });
    if (!folder || folder.workspaceId !== workspaceId) {
      return { ok: false, error: 'Folder not found.' };
    }
    if (!folder.parentId) {
      return { ok: false, error: 'Archive the client instead of archiving the root folder.' };
    }

    await prisma.driveFolder.update({
      where: { id: folder.id },
      data: { isArchived: parsed.data.archived },
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'FOLDER_RENAMED',
      clientId: folder.clientId,
      folderId: folder.id,
      targetLabel: folder.path,
      metadata: { archived: parsed.data.archived },
    });

    return { ok: true, data: { folderId: folder.id, isArchived: parsed.data.archived } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to archive folder.'),
    };
  }
}

export async function moveDriveFolderAction(
  rawInput: unknown
): Promise<ActionResult<{ folders: DriveFolderDTO[] }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.clients.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = moveFolderSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid folder move parameters.' };
    }

    const { folderId, targetParentId } = parsed.data;
    if (folderId === targetParentId) {
      return { ok: false, error: 'Cannot move a folder inside itself.' };
    }

    const [folder, targetParent] = await Promise.all([
      prisma.driveFolder.findUnique({ where: { id: folderId } }),
      prisma.driveFolder.findUnique({ where: { id: targetParentId } }),
    ]);

    if (!folder || folder.workspaceId !== workspaceId || !targetParent || targetParent.workspaceId !== workspaceId) {
      return { ok: false, error: 'Source or target folder not found.' };
    }
    if (!folder.parentId) {
      return { ok: false, error: 'Client root folder cannot be moved.' };
    }
    if (folder.clientId !== targetParent.clientId) {
      return { ok: false, error: 'Folders can only be moved within the same client.' };
    }
    if (targetParent.isArchived) {
      return { ok: false, error: 'Cannot move folder into an archived destination.' };
    }

    const oldPath = folder.path;
    if (targetParent.path === oldPath || targetParent.path.startsWith(`${oldPath}/`)) {
      return { ok: false, error: 'Cannot move a folder into one of its own subfolders.' };
    }

    const newPath = computeUpdatedFolderPath(targetParent.path, folder.name);
    const collision = await prisma.driveFolder.findUnique({
      where: { clientId_path: { clientId: folder.clientId, path: newPath } },
      select: { id: true },
    });
    if (collision && collision.id !== folder.id) {
      return { ok: false, error: `Destination already contains a folder named "${folder.name}".` };
    }

    const folders = await prisma.$transaction(async (tx) => {
      const oldLikePrefix = `${oldPath}/`;

      await tx.driveFolder.update({
        where: { id: folder.id },
        data: {
          parentId: targetParent.id,
          path: newPath,
          serviceName: targetParent.serviceName || folder.serviceName,
        },
      });

      await tx.$executeRaw`
        UPDATE "DriveFolder"
        SET "path" = ${newPath} || SUBSTRING("path" FROM ${oldPath.length + 1})
        WHERE "clientId" = ${folder.clientId}
          AND "id" <> ${folder.id}
          AND LEFT("path", ${oldLikePrefix.length}) = ${oldLikePrefix}
      `;

      return tx.driveFolder.findMany({
        where: { clientId: folder.clientId, workspaceId: workspaceId, isArchived: false },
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
      });
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'FOLDER_MOVED',
      clientId: folder.clientId,
      folderId: folder.id,
      targetLabel: `${oldPath} -> ${newPath}`,
    });

    return { ok: true, data: { folders: folders.map(mapFolderRow) } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to move folder.'),
    };
  }
}

export async function deleteDriveFolderAction(
  rawInput: unknown
): Promise<ActionResult<{ deletedFolderId: string }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.clients.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = deleteFolderSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid folder deletion request.' };
    }

    const folder = await prisma.driveFolder.findUnique({
      where: { id: parsed.data.folderId },
      include: {
        _count: {
          select: {
            children: true,
            documents: true,
          },
        },
      },
    });
    if (!folder || folder.workspaceId !== workspaceId) {
      return { ok: false, error: 'Folder not found.' };
    }
    if (!folder.parentId) {
      return { ok: false, error: 'Client root folder cannot be deleted directly.' };
    }
    if (folder._count.children > 0 || folder._count.documents > 0) {
      return {
        ok: false,
        error: 'Remove or move all subfolders and documents before permanently deleting this folder.',
      };
    }

    await prisma.driveFolder.delete({ where: { id: folder.id } });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'FOLDER_RENAMED',
      clientId: folder.clientId,
      targetLabel: `Deleted empty folder ${folder.path}`,
    });

    return { ok: true, data: { deletedFolderId: folder.id } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to delete folder.'),
    };
  }
}
