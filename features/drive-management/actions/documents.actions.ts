'use server';

import { createHash } from 'node:crypto';
import path from 'node:path';
import { prisma } from '@/lib/prisma';
import { getActionErrorMessage, requireAuth } from '@/lib/rbac';
import { NotificationDispatcherService } from '@/features/notifications/services';
import type { ActionResult } from '@/types';
import { requireDrivePortalPermission } from '../lib/authorization';
import { PREVIEWABLE_DOCUMENT_MIMES } from '../constants';
import {
  recordDriveActivityLog,
  recordDriveActivityLogsBatch,
} from '../lib/audit';
import {
  buildSafeOfficePreview,
  type StructuredPreviewPayload,
} from '../lib/document-preview';
import { getValidWorkspaceGoogleToken } from '../lib/google-drive/auth';
import { googleDriveFetchJson } from '../lib/google-drive/client';
import {
  deleteGoogleDriveFile,
  downloadGoogleDriveFile,
  uploadGoogleDriveFile,
} from '../lib/google-drive/files';
import {
  deletePrivateDriveObject,
  getDriveStorageStatus,
  readPrivateDriveObject,
  validateUploadFileMetadata,
  writePrivateDriveObject,
} from '../lib/storage';
import {
  archiveDocumentSchema,
  bulkDocumentActionSchema,
  copyDocumentSchema,
  deleteDocumentSchema,
  documentExplorerQuerySchema,
  driveEntityIdSchema,
  listFolderDocumentsSchema,
  moveDocumentSchema,
  renameDocumentSchema,
  restoreDocumentVersionSchema,
} from '../schemas';
import { resolveDriveWorkspaceId } from '../repositories/drive.repository';
import {
  assertDriveFolderAccess,
  checkDriveFoldersAccessBatch,
} from '../services/authorization.service';
import type {
  BulkDocumentOperationResultDTO,
  DriveDocumentDTO,
  DriveDocumentVersionDTO,
} from '../types';


function mapDocumentRow(row: {
  id: string;
  workspaceId: string;
  clientId: string;
  client: { name: string };
  folderId: string;
  folder: { path: string };
  name: string;
  mimeType: string;
  sizeBytes: number;
  storageProvider: string;
  isArchived: boolean;
  currentVersion: number;
  description: string;
  syncStatus: string;
  googleFileId: string | null;
  ownerId: string | null;
  owner: { name: string } | null;
  uploaderId: string | null;
  uploader: { name: string } | null;
  createdAt: Date;
  updatedAt: Date;
}): DriveDocumentDTO {
  return {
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
    currentVersion: row.currentVersion,
    description: row.description,
    syncStatus: row.syncStatus,
    googleFileId: row.googleFileId,
    ownerId: row.ownerId,
    ownerName: row.owner?.name ?? null,
    uploaderId: row.uploaderId,
    uploaderName: row.uploader?.name ?? null,
    accessUrl: `/api/drive/documents/${row.id}`,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listFolderDocumentsAction(
  rawInput: unknown
): Promise<ActionResult<{ documents: DriveDocumentDTO[] }>> {
  try {
    const user = await requireAuth();
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const parsed = listFolderDocumentsSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid document filter parameters.' };
    }

    const { clientId, folderId, search, fileType, dateRange, includeArchived } = parsed.data;
    if (folderId) {
      await assertDriveFolderAccess(user, folderId, 'VIEW', workspaceId);
    } else {
      await requireDrivePortalPermission('drive.clients.manage');
    }

    const where: Record<string, unknown> = {
      workspaceId: workspaceId,
      clientId,
      ...(folderId ? { folderId } : {}),
      ...(includeArchived ? {} : { isArchived: false }),
    };

    if (search) {
      where.name = { contains: search, mode: 'insensitive' };
    }

    if (fileType === 'pdf') {
      where.mimeType = 'application/pdf';
    } else if (fileType === 'word') {
      where.mimeType = {
        in: [
          'application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ],
      };
    } else if (fileType === 'excel') {
      where.mimeType = {
        in: [
          'application/vnd.ms-excel',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        ],
      };
    } else if (fileType === 'image') {
      where.mimeType = { startsWith: 'image/' };
    }

    if (dateRange !== 'all') {
      const days = dateRange === '7d' ? 7 : dateRange === '30d' ? 30 : 90;
      const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      where.createdAt = { gte: cutoff };
    }

    const rows = await prisma.driveDocument.findMany({
      where,
      include: {
        client: { select: { name: true } },
        folder: { select: { path: true } },
        owner: { select: { name: true } },
        uploader: { select: { name: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });

    return { ok: true, data: { documents: rows.map(mapDocumentRow) } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to load documents.'),
    };
  }
}

export async function searchWorkspaceDocumentsAction(rawInput?: unknown): Promise<
  ActionResult<{
    documents: DriveDocumentDTO[];
    total: number;
    page: number;
    pageSize: number;
    uploaders: Array<{ id: string; name: string }>;
  }>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.clients.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = documentExplorerQuerySchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      return { ok: false, error: 'Invalid document explorer filter parameters.' };
    }

    const {
      clientId,
      folderId,
      search,
      fileType,
      uploaderId,
      dateFrom,
      dateTo,
      includeArchived,
      sortBy,
      sortDir,
      page,
      pageSize,
    } = parsed.data;

    const where: Record<string, unknown> = {
      workspaceId: workspaceId,
      ...(clientId !== 'ALL' ? { clientId } : {}),
      ...(folderId !== 'ALL' ? { folderId } : {}),
      ...(uploaderId !== 'ALL' ? { uploaderId } : {}),
      ...(includeArchived ? {} : { isArchived: false }),
    };

    if (search) {
      where.name = { contains: search, mode: 'insensitive' };
    }
    if (fileType === 'pdf') {
      where.mimeType = 'application/pdf';
    } else if (fileType === 'word') {
      where.mimeType = {
        in: [
          'application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ],
      };
    } else if (fileType === 'excel') {
      where.mimeType = {
        in: [
          'application/vnd.ms-excel',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        ],
      };
    } else if (fileType === 'image') {
      where.mimeType = { startsWith: 'image/' };
    }

    const createdAtFilter: { gte?: Date; lte?: Date } = {};
    if (dateFrom) {
      const fromD = new Date(`${dateFrom}T00:00:00.000Z`);
      if (!Number.isNaN(fromD.getTime())) createdAtFilter.gte = fromD;
    }
    if (dateTo) {
      const toD = new Date(`${dateTo}T23:59:59.999Z`);
      if (!Number.isNaN(toD.getTime())) createdAtFilter.lte = toD;
    }
    if (createdAtFilter.gte || createdAtFilter.lte) {
      where.createdAt = createdAtFilter;
    }

    const [total, rows, users] = await Promise.all([
      prisma.driveDocument.count({ where }),
      prisma.driveDocument.findMany({
        where,
        include: {
          client: { select: { name: true } },
          folder: { select: { path: true } },
          owner: { select: { name: true } },
          uploader: { select: { name: true } },
        },
        orderBy: { [sortBy]: sortDir },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.user.findMany({
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    return {
      ok: true,
      data: {
        documents: rows.map(mapDocumentRow),
        total,
        page,
        pageSize,
        uploaders: users,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to search workspace documents.'),
    };
  }
}

export async function uploadDriveDocumentAction(
  formData: FormData
): Promise<ActionResult<{ document: DriveDocumentDTO }>> {
  let writtenStorageKey = '';
  try {
    const user = await requireAuth();
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const folderId = String(formData.get('folderId') ?? '').trim();
    const clientId = String(formData.get('clientId') ?? '').trim();
    const fileEntry = formData.get('file');

    if (!folderId || !clientId) {
      return { ok: false, error: 'Client and target folder are required.' };
    }
    if (!(fileEntry instanceof File)) {
      return { ok: false, error: 'Please select a document file to upload.' };
    }

    await assertDriveFolderAccess(user, folderId, 'UPLOAD', workspaceId);

    const folder = await prisma.driveFolder.findUnique({
      where: { id: folderId },
      select: {
        id: true,
        clientId: true,
        workspaceId: true,
        path: true,
        isArchived: true,
        googleFolderId: true,
        googleDriveId: true,
      },
    });
    if (!folder || folder.workspaceId !== workspaceId || folder.clientId !== clientId) {
      return { ok: false, error: 'Target folder does not belong to the selected client.' };
    }
    if (folder.isArchived) {
      return { ok: false, error: 'Cannot upload documents into an archived folder.' };
    }

    const storageStatus = getDriveStorageStatus();
    if (!storageStatus.configured) {
      return { ok: false, error: storageStatus.notice };
    }

    const validated = validateUploadFileMetadata({
      fileName: fileEntry.name,
      declaredMimeType: fileEntry.type,
      sizeBytes: fileEntry.size,
    });
    if (!validated.ok) {
      return { ok: false, error: validated.error };
    }

    const buffer = Buffer.from(await fileEntry.arrayBuffer());
    const now = new Date();

    if (storageStatus.provider === 'GOOGLE_DRIVE') {
      if (!folder.googleFolderId) {
        return {
          ok: false,
          error:
            'Google Drive storage is selected, but this folder is not yet mapped to a Google Drive folder.',
        };
      }
      const { accessToken } = await getValidWorkspaceGoogleToken(workspaceId);
      const uploadedRemote = await uploadGoogleDriveFile({
        token: accessToken,
        name: validated.cleanFileName,
        mimeType: validated.canonicalMime,
        bytes: buffer,
        parentId: folder.googleFolderId,
      });

      const checksumSha256 = createHash('sha256').update(buffer).digest('hex');
      const created = await prisma.driveDocument.create({
        data: {
          workspaceId: workspaceId,
          clientId,
          folderId,
          name: validated.cleanFileName,
          mimeType: validated.canonicalMime,
          sizeBytes: buffer.byteLength,
          storageKey: '',
          storageProvider: 'GOOGLE_DRIVE',
          checksumSha256,
          googleFileId: uploadedRemote.id,
          googleDriveId: uploadedRemote.driveId ?? folder.googleDriveId,
          googleParentFolderId: folder.googleFolderId,
          remoteMd5Checksum: uploadedRemote.md5Checksum ?? '',
          remoteModifiedAt: uploadedRemote.modifiedTime
            ? new Date(uploadedRemote.modifiedTime)
            : now,
          localModifiedAt: now,
          lastSyncedAt: now,
          syncStatus: 'SYNCED',
          ownerId: user.id,
          uploaderId: user.id,
          currentVersion: 1,
        },
        include: {
          client: { select: { name: true } },
          folder: { select: { path: true } },
          owner: { select: { name: true } },
          uploader: { select: { name: true } },
        },
      });

      await recordDriveActivityLog({
        workspaceId: workspaceId,
        actorId: user.id,
        action: 'DOCUMENT_UPLOADED',
        clientId,
        folderId,
        documentId: created.id,
        targetLabel: `${folder.path}/${created.name}`,
        metadata: {
          sizeBytes: created.sizeBytes,
          mimeType: created.mimeType,
          storageProvider: 'GOOGLE_DRIVE',
        },
      });

      return { ok: true, data: { document: mapDocumentRow(created) } };
    }

    // LOCAL_PRIVATE vault with immutable v1 snapshot
    const stored = await writePrivateDriveObject({
      workspaceId: workspaceId,
      clientId,
      buffer: new Uint8Array(buffer),
    });
    writtenStorageKey = stored.storageKey;

    const created = await prisma.$transaction(async (tx) => {
      const doc = await tx.driveDocument.create({
        data: {
          workspaceId: workspaceId,
          clientId,
          folderId,
          name: validated.cleanFileName,
          mimeType: validated.canonicalMime,
          sizeBytes: buffer.byteLength,
          storageKey: stored.storageKey,
          storageProvider: stored.provider,
          checksumSha256: stored.checksumSha256,
          localModifiedAt: now,
          ownerId: user.id,
          uploaderId: user.id,
          currentVersion: 1,
        },
        include: {
          client: { select: { name: true } },
          folder: { select: { path: true } },
          owner: { select: { name: true } },
          uploader: { select: { name: true } },
        },
      });

      await tx.driveDocumentVersion.create({
        data: {
          workspaceId: workspaceId,
          documentId: doc.id,
          versionNumber: 1,
          storageKey: stored.storageKey,
          sizeBytes: buffer.byteLength,
          mimeType: validated.canonicalMime,
          checksumSha256: stored.checksumSha256,
          modifiedById: user.id,
          modifiedByName: user.name,
        },
      });

      return doc;
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: user.id,
      action: 'DOCUMENT_UPLOADED',
      clientId,
      folderId,
      documentId: created.id,
      targetLabel: `${folder.path}/${created.name}`,
      metadata: {
        sizeBytes: created.sizeBytes,
        mimeType: created.mimeType,
        storageProvider: created.storageProvider,
        version: 1,
      },
    });

    const folderHolders = await prisma.driveFolderPermission.findMany({
      where: {
        workspaceId: workspaceId,
        folderId,
        canView: true,
        revokedAt: null,
      },
      select: { userId: true },
    });
    if (folderHolders.length > 0) {
      await NotificationDispatcherService.dispatch({
        workspaceId: workspaceId,
        recipientIds: folderHolders.map((h) => h.userId),
        actorId: user.id,
        category: 'DRIVE',
        eventType: 'DRIVE_DOCUMENT_UPLOADED',
        severity: 'INFO',
        title: `New file uploaded: ${created.name}`,
        message: `${user.name} uploaded "${created.name}" to ${folder.path}.`,
        link: '/dashboard/my-drive',
        targetId: created.id,
        targetType: 'drive_document',
      });
    }

    return { ok: true, data: { document: mapDocumentRow(created) } };
  } catch (err) {
    if (writtenStorageKey) {
      await deletePrivateDriveObject(writtenStorageKey);
    }
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to upload document.'),
    };
  }
}

export async function uploadNewDocumentVersionAction(
  formData: FormData
): Promise<ActionResult<{ document: DriveDocumentDTO; versionNumber: number }>> {
  let writtenStorageKey = '';
  try {
    const user = await requireAuth();
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const documentId = String(formData.get('documentId') ?? '').trim();
    const fileEntry = formData.get('file');
    if (!documentId || !(fileEntry instanceof File)) {
      return { ok: false, error: 'Document ID and replacement file are required.' };
    }

    const doc = await prisma.driveDocument.findUnique({ where: { id: documentId } });
    if (!doc || doc.workspaceId !== workspaceId) {
      return { ok: false, error: 'Document not found.' };
    }

    await assertDriveFolderAccess(user, doc.folderId, 'EDIT', workspaceId);

    if (doc.storageProvider !== 'LOCAL_PRIVATE') {
      return {
        ok: false,
        error: 'New local versions are supported only for private-vault hosted documents.',
      };
    }

    const validated = validateUploadFileMetadata({
      fileName: fileEntry.name,
      declaredMimeType: fileEntry.type,
      sizeBytes: fileEntry.size,
    });
    if (!validated.ok) {
      return { ok: false, error: validated.error };
    }

    const buffer = new Uint8Array(await fileEntry.arrayBuffer());
    const stored = await writePrivateDriveObject({
      workspaceId: workspaceId,
      clientId: doc.clientId,
      buffer,
    });
    writtenStorageKey = stored.storageKey;

    const nextVersionNumber = doc.currentVersion + 1;
    const now = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      await tx.driveDocumentVersion.create({
        data: {
          workspaceId: workspaceId,
          documentId: doc.id,
          versionNumber: nextVersionNumber,
          storageKey: stored.storageKey,
          sizeBytes: buffer.byteLength,
          mimeType: validated.canonicalMime,
          checksumSha256: stored.checksumSha256,
          modifiedById: user.id,
          modifiedByName: user.name,
        },
      });

      return tx.driveDocument.update({
        where: { id: doc.id },
        data: {
          mimeType: validated.canonicalMime,
          sizeBytes: buffer.byteLength,
          storageKey: stored.storageKey,
          checksumSha256: stored.checksumSha256,
          currentVersion: nextVersionNumber,
          localModifiedAt: now,
        },
        include: {
          client: { select: { name: true } },
          folder: { select: { path: true } },
          owner: { select: { name: true } },
          uploader: { select: { name: true } },
        },
      });
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: user.id,
      action: 'DOCUMENT_UPLOADED',
      clientId: doc.clientId,
      folderId: doc.folderId,
      documentId: doc.id,
      targetLabel: `${doc.name} (Uploaded v${nextVersionNumber})`,
      metadata: { versionNumber: nextVersionNumber, sizeBytes: buffer.byteLength },
    });

    const folderHolders = await prisma.driveFolderPermission.findMany({
      where: {
        workspaceId: workspaceId,
        folderId: doc.folderId,
        canView: true,
        revokedAt: null,
      },
      select: { userId: true },
    });
    if (folderHolders.length > 0) {
      await NotificationDispatcherService.dispatch({
        workspaceId: workspaceId,
        recipientIds: folderHolders.map((h) => h.userId),
        actorId: user.id,
        category: 'DRIVE',
        eventType: 'DRIVE_DOCUMENT_UPLOADED',
        severity: 'INFO',
        title: `Document updated: ${doc.name} (v${nextVersionNumber})`,
        message: `${user.name} uploaded version ${nextVersionNumber} of "${doc.name}".`,
        link: '/dashboard/my-drive',
        targetId: doc.id,
        targetType: 'drive_document',
      });
    }

    return {
      ok: true,
      data: { document: mapDocumentRow(updated), versionNumber: nextVersionNumber },
    };
  } catch (err) {
    if (writtenStorageKey) {
      await deletePrivateDriveObject(writtenStorageKey);
    }
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function listDocumentVersionsAction(
  documentId: string
): Promise<ActionResult<{ versions: DriveDocumentVersionDTO[]; provider: string }>> {
  try {
    const user = await requireAuth();
    const parsedId = driveEntityIdSchema.safeParse(documentId);
    if (!parsedId.success) {
      return { ok: false, error: 'Invalid document identifier.' };
    }
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const doc = await prisma.driveDocument.findUnique({ where: { id: parsedId.data } });
    if (!doc || doc.workspaceId !== workspaceId) {
      return { ok: false, error: 'Document not found.' };
    }

    await assertDriveFolderAccess(user, doc.folderId, 'VIEW', workspaceId);

    if (doc.storageProvider === 'GOOGLE_DRIVE' && doc.googleFileId) {
      const { accessToken } = await getValidWorkspaceGoogleToken(workspaceId);
      const url = new URL(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          doc.googleFileId
        )}/revisions`
      );
      url.searchParams.set('supportsAllDrives', 'true');
      url.searchParams.set(
        'fields',
        'revisions(id,modifiedTime,size,mimeType,lastModifyingUser(displayName))'
      );

      const res = await googleDriveFetchJson<{
        revisions?: Array<{
          id: string;
          modifiedTime?: string;
          size?: string;
          mimeType?: string;
          lastModifyingUser?: { displayName?: string };
        }>;
      }>({ token: accessToken, url: url.toString() });

      const revisions = (res.revisions ?? []).map((rev, idx) => ({
        id: rev.id,
        versionNumber: idx + 1,
        sizeBytes: Number(rev.size ?? doc.sizeBytes),
        mimeType: rev.mimeType ?? doc.mimeType,
        checksumSha256: '',
        modifiedByName: rev.lastModifyingUser?.displayName ?? 'Google Workspace User',
        createdAt: rev.modifiedTime ?? doc.updatedAt.toISOString(),
        source: 'GOOGLE_DRIVE' as const,
        downloadUrl: `/api/drive/documents/${doc.id}`,
      }));

      return { ok: true, data: { versions: revisions.reverse(), provider: 'GOOGLE_DRIVE' } };
    }

    const versionRows = await prisma.driveDocumentVersion.findMany({
      where: { documentId: doc.id, workspaceId },
      orderBy: { versionNumber: 'desc' },
    });

    const versions: DriveDocumentVersionDTO[] = versionRows.map((v) => ({
      id: v.id,
      versionNumber: v.versionNumber,
      sizeBytes: v.sizeBytes,
      mimeType: v.mimeType,
      checksumSha256: v.checksumSha256,
      modifiedByName: v.modifiedByName,
      createdAt: v.createdAt.toISOString(),
      source: 'LOCAL_PRIVATE',
      downloadUrl: `/api/drive/documents/${doc.id}?versionId=${encodeURIComponent(v.id)}`,
    }));

    return { ok: true, data: { versions, provider: doc.storageProvider } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function restoreDocumentVersionAction(input: {
  documentId: string;
  versionId: string;
}): Promise<ActionResult<{ document: DriveDocumentDTO; restoredVersion: number }>> {
  try {
    const user = await requireAuth();
    const parsed = restoreDocumentVersionSchema.safeParse(input);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid version restore payload.' };
    }
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const doc = await prisma.driveDocument.findUnique({ where: { id: parsed.data.documentId } });
    if (!doc || doc.workspaceId !== workspaceId) {
      return { ok: false, error: 'Document not found.' };
    }

    await assertDriveFolderAccess(user, doc.folderId, 'EDIT', workspaceId);

    if (doc.storageProvider !== 'LOCAL_PRIVATE') {
      return {
        ok: false,
        error: 'Version rollback via ArthoVista is supported only for private-vault documents.',
      };
    }

    const targetVersion = await prisma.driveDocumentVersion.findUnique({
      where: { id: input.versionId },
    });
    if (
      !targetVersion ||
      targetVersion.documentId !== doc.id ||
      targetVersion.workspaceId !== workspaceId
    ) {
      return { ok: false, error: 'Target version snapshot not found.' };
    }

    const bytes = await readPrivateDriveObject(targetVersion.storageKey);
    const cloned = await writePrivateDriveObject({
      workspaceId: workspaceId,
      clientId: doc.clientId,
      buffer: new Uint8Array(bytes),
    });

    const newVerNum = doc.currentVersion + 1;
    const now = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      await tx.driveDocumentVersion.create({
        data: {
          workspaceId: workspaceId,
          documentId: doc.id,
          versionNumber: newVerNum,
          storageKey: cloned.storageKey,
          sizeBytes: bytes.byteLength,
          mimeType: targetVersion.mimeType,
          checksumSha256: cloned.checksumSha256,
          modifiedById: user.id,
          modifiedByName: `${user.name} (restored v${targetVersion.versionNumber})`,
        },
      });

      return tx.driveDocument.update({
        where: { id: doc.id },
        data: {
          storageKey: cloned.storageKey,
          sizeBytes: bytes.byteLength,
          mimeType: targetVersion.mimeType,
          checksumSha256: cloned.checksumSha256,
          currentVersion: newVerNum,
          localModifiedAt: now,
        },
        include: {
          client: { select: { name: true } },
          folder: { select: { path: true } },
          owner: { select: { name: true } },
          uploader: { select: { name: true } },
        },
      });
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: user.id,
      action: 'DOCUMENT_UPLOADED',
      clientId: doc.clientId,
      folderId: doc.folderId,
      documentId: doc.id,
      targetLabel: `${doc.name} (Restored v${targetVersion.versionNumber} -> v${newVerNum})`,
    });

    return { ok: true, data: { document: mapDocumentRow(updated), restoredVersion: newVerNum } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function getDocumentPreviewContentAction(
  documentId: string
): Promise<ActionResult<StructuredPreviewPayload>> {
  try {
    const user = await requireAuth();
    const parsedId = driveEntityIdSchema.safeParse(documentId);
    if (!parsedId.success) {
      return { ok: false, error: 'Invalid document identifier.' };
    }
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const doc = await prisma.driveDocument.findUnique({ where: { id: parsedId.data } });
    if (!doc || doc.workspaceId !== workspaceId) {
      return { ok: false, error: 'Document not found.' };
    }

    await assertDriveFolderAccess(user, doc.folderId, 'VIEW', workspaceId);

    let fileBytes: Buffer;
    if (doc.storageProvider === 'GOOGLE_DRIVE' && doc.googleFileId) {
      const { accessToken } = await getValidWorkspaceGoogleToken(workspaceId);
      fileBytes = await downloadGoogleDriveFile({ token: accessToken, fileId: doc.googleFileId });
    } else if (doc.storageProvider === 'LOCAL_PRIVATE' && doc.storageKey) {
      fileBytes = await readPrivateDriveObject(doc.storageKey);
    } else {
      return {
        ok: true,
        data: {
          kind: 'UNSUPPORTED',
          message: 'Binary file not available for preview.',
        },
      };
    }

    const payload = buildSafeOfficePreview(doc.mimeType, fileBytes);
    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: user.id,
      action: 'DOCUMENT_PREVIEWED',
      clientId: doc.clientId,
      folderId: doc.folderId,
      documentId: doc.id,
      targetLabel: doc.name,
    });

    return { ok: true, data: payload };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function renameDriveDocumentAction(
  rawInput: unknown
): Promise<ActionResult<{ document: DriveDocumentDTO }>> {
  try {
    const user = await requireAuth();
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const parsed = renameDocumentSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid document name.' };
    }

    const doc = await prisma.driveDocument.findUnique({
      where: { id: parsed.data.documentId },
    });
    if (!doc || doc.workspaceId !== workspaceId) {
      return { ok: false, error: 'Document not found.' };
    }

    await assertDriveFolderAccess(user, doc.folderId, 'EDIT', workspaceId);

    const origExt = path.extname(doc.name);
    const nextExt = path.extname(parsed.data.name);
    const finalName =
      origExt && !nextExt ? `${parsed.data.name}${origExt}` : parsed.data.name;

    const updated = await prisma.driveDocument.update({
      where: { id: doc.id },
      data: { name: finalName, localModifiedAt: new Date() },
      include: {
        client: { select: { name: true } },
        folder: { select: { path: true } },
        owner: { select: { name: true } },
        uploader: { select: { name: true } },
      },
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: user.id,
      action: 'DOCUMENT_RENAMED',
      clientId: doc.clientId,
      folderId: doc.folderId,
      documentId: doc.id,
      targetLabel: `${doc.name} -> ${finalName}`,
    });

    return { ok: true, data: { document: mapDocumentRow(updated) } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to rename document.'),
    };
  }
}

export async function moveDriveDocumentAction(
  rawInput: unknown
): Promise<ActionResult<{ document: DriveDocumentDTO }>> {
  try {
    const user = await requireAuth();
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const parsed = moveDocumentSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid document move request.' };
    }

    const [doc, targetFolder] = await Promise.all([
      prisma.driveDocument.findUnique({ where: { id: parsed.data.documentId } }),
      prisma.driveFolder.findUnique({ where: { id: parsed.data.targetFolderId } }),
    ]);
    if (!doc || doc.workspaceId !== workspaceId || !targetFolder || targetFolder.workspaceId !== workspaceId) {
      return { ok: false, error: 'Document or destination folder not found.' };
    }
    if (doc.clientId !== targetFolder.clientId) {
      return { ok: false, error: 'Documents can only be moved between folders of the same client.' };
    }
    if (targetFolder.isArchived) {
      return { ok: false, error: 'Cannot move documents into an archived folder.' };
    }

    await assertDriveFolderAccess(user, doc.folderId, 'EDIT', workspaceId);
    await assertDriveFolderAccess(user, targetFolder.id, 'UPLOAD', workspaceId);

    const updated = await prisma.driveDocument.update({
      where: { id: doc.id },
      data: { folderId: targetFolder.id, localModifiedAt: new Date() },
      include: {
        client: { select: { name: true } },
        folder: { select: { path: true } },
        owner: { select: { name: true } },
        uploader: { select: { name: true } },
      },
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: user.id,
      action: 'DOCUMENT_MOVED',
      clientId: doc.clientId,
      folderId: targetFolder.id,
      documentId: doc.id,
      targetLabel: `${doc.name} -> ${targetFolder.path}`,
    });

    return { ok: true, data: { document: mapDocumentRow(updated) } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to move document.'),
    };
  }
}

export async function copyDriveDocumentAction(
  rawInput: unknown
): Promise<ActionResult<{ document: DriveDocumentDTO }>> {
  let writtenStorageKey = '';
  try {
    const user = await requireAuth();
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const parsed = copyDocumentSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid document copy request.' };
    }

    const [doc, targetFolder] = await Promise.all([
      prisma.driveDocument.findUnique({ where: { id: parsed.data.documentId } }),
      prisma.driveFolder.findUnique({ where: { id: parsed.data.targetFolderId } }),
    ]);

    if (!doc || doc.workspaceId !== workspaceId || !targetFolder || targetFolder.workspaceId !== workspaceId) {
      return { ok: false, error: 'Source document or destination folder not found.' };
    }
    if (targetFolder.isArchived) {
      return { ok: false, error: 'Cannot copy into an archived folder.' };
    }

    await assertDriveFolderAccess(user, doc.folderId, 'DOWNLOAD', workspaceId);
    await assertDriveFolderAccess(user, targetFolder.id, 'UPLOAD', workspaceId);

    if (doc.storageProvider !== 'LOCAL_PRIVATE' || !doc.storageKey) {
      return {
        ok: false,
        error: 'Document copy is supported only for private-vault stored objects.',
      };
    }

    const sourceBytes = await readPrivateDriveObject(doc.storageKey);
    const cloned = await writePrivateDriveObject({
      workspaceId: workspaceId,
      clientId: targetFolder.clientId,
      buffer: new Uint8Array(sourceBytes),
    });
    writtenStorageKey = cloned.storageKey;

    const copyName = parsed.data.newName ?? `Copy of ${doc.name}`;
    const created = await prisma.$transaction(async (tx) => {
      const nextDoc = await tx.driveDocument.create({
        data: {
          workspaceId: workspaceId,
          clientId: targetFolder.clientId,
          folderId: targetFolder.id,
          name: copyName,
          mimeType: doc.mimeType,
          sizeBytes: doc.sizeBytes,
          storageKey: cloned.storageKey,
          storageProvider: 'LOCAL_PRIVATE',
          checksumSha256: cloned.checksumSha256,
          ownerId: user.id,
          uploaderId: user.id,
          description: doc.description,
          currentVersion: 1,
          localModifiedAt: new Date(),
        },
        include: {
          client: { select: { name: true } },
          folder: { select: { path: true } },
          owner: { select: { name: true } },
          uploader: { select: { name: true } },
        },
      });

      await tx.driveDocumentVersion.create({
        data: {
          workspaceId: workspaceId,
          documentId: nextDoc.id,
          versionNumber: 1,
          storageKey: cloned.storageKey,
          sizeBytes: doc.sizeBytes,
          mimeType: doc.mimeType,
          checksumSha256: cloned.checksumSha256,
          modifiedById: user.id,
          modifiedByName: user.name,
        },
      });

      return nextDoc;
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: user.id,
      action: 'DOCUMENT_UPLOADED',
      clientId: targetFolder.clientId,
      folderId: targetFolder.id,
      documentId: created.id,
      targetLabel: `Copied ${doc.name} -> ${targetFolder.path}/${copyName}`,
    });

    return { ok: true, data: { document: mapDocumentRow(created) } };
  } catch (err) {
    if (writtenStorageKey) {
      await deletePrivateDriveObject(writtenStorageKey);
    }
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function archiveDriveDocumentAction(
  rawInput: unknown
): Promise<ActionResult<{ documentId: string; isArchived: boolean }>> {
  try {
    const user = await requireAuth();
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const parsed = archiveDocumentSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid archive request.' };
    }

    const doc = await prisma.driveDocument.findUnique({
      where: { id: parsed.data.documentId },
    });
    if (!doc || doc.workspaceId !== workspaceId) {
      return { ok: false, error: 'Document not found.' };
    }

    await assertDriveFolderAccess(user, doc.folderId, 'EDIT', workspaceId);

    await prisma.driveDocument.update({
      where: { id: doc.id },
      data: { isArchived: parsed.data.archived, localModifiedAt: new Date() },
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: user.id,
      action: 'DOCUMENT_ARCHIVED',
      clientId: doc.clientId,
      folderId: doc.folderId,
      documentId: doc.id,
      targetLabel: `${doc.name} (${parsed.data.archived ? 'Archived' : 'Restored'})`,
    });

    return { ok: true, data: { documentId: doc.id, isArchived: parsed.data.archived } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to update document archive state.'),
    };
  }
}

export async function restoreDriveDocumentAction(documentId: string) {
  return archiveDriveDocumentAction({ documentId, archived: false });
}

export async function deleteDriveDocumentAction(
  rawInput: unknown
): Promise<ActionResult<{ deletedDocumentId: string }>> {
  try {
    const user = await requireAuth();
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const parsed = deleteDocumentSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid document deletion request.' };
    }

    const doc = await prisma.driveDocument.findUnique({
      where: { id: parsed.data.documentId },
      include: { versions: { select: { storageKey: true } } },
    });
    if (!doc || doc.workspaceId !== workspaceId) {
      return { ok: false, error: 'Document not found.' };
    }

    await assertDriveFolderAccess(user, doc.folderId, 'DELETE', workspaceId);

    if (doc.storageProvider === 'GOOGLE_DRIVE' && doc.googleFileId) {
      const { accessToken } = await getValidWorkspaceGoogleToken(workspaceId);
      await deleteGoogleDriveFile({ token: accessToken, fileId: doc.googleFileId });
    }

    await prisma.driveDocument.delete({ where: { id: doc.id } });
    if (doc.storageProvider === 'LOCAL_PRIVATE') {
      const keyList = Array.from(
        new Set<string>([doc.storageKey, ...doc.versions.map((v) => v.storageKey)])
      ).filter(Boolean);
      for (let i = 0; i < keyList.length; i += 5) {
        await Promise.all(
          keyList.slice(i, i + 5).map((k) => deletePrivateDriveObject(k))
        );
      }
    }

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: user.id,
      action: 'DOCUMENT_DELETED',
      clientId: doc.clientId,
      folderId: doc.folderId,
      targetLabel: doc.name,
    });

    return { ok: true, data: { deletedDocumentId: doc.id } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to delete document.'),
    };
  }
}

/**
 * Bulk document operations enforcing authorization strictly PER individual document.
 * One unauthorized document is denied cleanly without allowing privilege bypass.
 */
export async function bulkDocumentOperationAction(
  rawInput: unknown
): Promise<ActionResult<BulkDocumentOperationResultDTO>> {
  try {
    const user = await requireAuth();
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const parsed = bulkDocumentActionSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid bulk document payload.',
      };
    }

    const { operation, documentIds, targetFolderId, description } = parsed.data;
    const uniqueDocIds = Array.from(new Set(documentIds));

    if (operation === 'MOVE') {
      if (!targetFolderId) {
        return { ok: false, error: 'Target destination folder is required for bulk move.' };
      }
      await assertDriveFolderAccess(user, targetFolderId, 'UPLOAD', workspaceId);
    }

    const targetFolder = targetFolderId
      ? await prisma.driveFolder.findUnique({ where: { id: targetFolderId } })
      : null;

    if (operation === 'MOVE' && (!targetFolder || targetFolder.workspaceId !== workspaceId || targetFolder.isArchived)) {
      return { ok: false, error: 'Target folder is unavailable or archived.' };
    }

    const docs = await prisma.driveDocument.findMany({
      where: { id: { in: uniqueDocIds }, workspaceId },
      include: { versions: { select: { storageKey: true } } },
    });

    const requiredCap = operation === 'DELETE' ? 'DELETE' : 'EDIT';
    const accessMap = await checkDriveFoldersAccessBatch(
      user,
      docs.map((doc) => ({ folderId: doc.folderId, capability: requiredCap })),
      workspaceId
    );

    const results: BulkDocumentOperationResultDTO['results'] = [];
    const resultsByDocId = new Map<
      string,
      BulkDocumentOperationResultDTO['results'][number]
    >();
    const pendingLogs: Parameters<typeof recordDriveActivityLogsBatch>[0] = [];
    let succeededCount = 0;
    let deniedCount = 0;
    let failedCount = 0;

    const authorizedDocs: typeof docs = [];
    for (const doc of docs) {
      try {
        await assertDriveFolderAccess(user, doc.folderId, requiredCap, workspaceId, accessMap);
        authorizedDocs.push(doc);
      } catch {
        deniedCount += 1;
        resultsByDocId.set(doc.id, {
          documentId: doc.id,
          name: doc.name,
          status: 'DENIED',
          message: `Missing ${requiredCap} capability on source folder.`,
        });
      }
    }

    const now = new Date();
    if (operation === 'MOVE' && targetFolder && authorizedDocs.length > 0) {
      const eligibleMoveDocs: typeof docs = [];
      for (const doc of authorizedDocs) {
        if (doc.clientId !== targetFolder.clientId) {
          failedCount += 1;
          resultsByDocId.set(doc.id, {
            documentId: doc.id,
            name: doc.name,
            status: 'FAILED',
            message: 'Cannot move across different clients.',
          });
        } else {
          eligibleMoveDocs.push(doc);
        }
      }
      if (eligibleMoveDocs.length > 0) {
        await prisma.driveDocument.updateMany({
          where: {
            id: { in: eligibleMoveDocs.map((d) => d.id) },
            workspaceId,
          },
          data: { folderId: targetFolder.id, localModifiedAt: now },
        });
        for (const doc of eligibleMoveDocs) {
          pendingLogs.push({
            workspaceId,
            actorId: user.id,
            action: 'DOCUMENT_MOVED',
            clientId: doc.clientId,
            folderId: targetFolder.id,
            documentId: doc.id,
            targetLabel: `Bulk move: ${doc.name} -> ${targetFolder.path}`,
          });
          succeededCount += 1;
          resultsByDocId.set(doc.id, {
            documentId: doc.id,
            name: doc.name,
            status: 'OK',
            message: `${operation} completed`,
          });
        }
      }
    } else if (
      (operation === 'ARCHIVE' || operation === 'RESTORE') &&
      authorizedDocs.length > 0
    ) {
      const isArchived = operation === 'ARCHIVE';
      await prisma.driveDocument.updateMany({
        where: { id: { in: authorizedDocs.map((d) => d.id) }, workspaceId },
        data: { isArchived, localModifiedAt: now },
      });
      for (const doc of authorizedDocs) {
        pendingLogs.push({
          workspaceId,
          actorId: user.id,
          action: 'DOCUMENT_ARCHIVED',
          clientId: doc.clientId,
          folderId: doc.folderId,
          documentId: doc.id,
          targetLabel: `Bulk ${operation.toLowerCase()}: ${doc.name}`,
        });
        succeededCount += 1;
        resultsByDocId.set(doc.id, {
          documentId: doc.id,
          name: doc.name,
          status: 'OK',
          message: `${operation} completed`,
        });
      }
    } else if (
      operation === 'UPDATE_METADATA' &&
      authorizedDocs.length > 0
    ) {
      await prisma.driveDocument.updateMany({
        where: { id: { in: authorizedDocs.map((d) => d.id) }, workspaceId },
        data: {
          ...(description !== undefined ? { description } : {}),
          localModifiedAt: now,
        },
      });
      for (const doc of authorizedDocs) {
        pendingLogs.push({
          workspaceId,
          actorId: user.id,
          action: 'DOCUMENT_RENAMED',
          clientId: doc.clientId,
          folderId: doc.folderId,
          documentId: doc.id,
          targetLabel: `Bulk metadata update: ${doc.name}`,
        });
        succeededCount += 1;
        resultsByDocId.set(doc.id, {
          documentId: doc.id,
          name: doc.name,
          status: 'OK',
          message: `${operation} completed`,
        });
      }
    } else if (operation === 'DELETE' && authorizedDocs.length > 0) {
      const googleDocs = authorizedDocs.filter(
        (d) => d.storageProvider === 'GOOGLE_DRIVE' && Boolean(d.googleFileId)
      );
      const googleFailedByDocId = new Map<string, string>();
      if (googleDocs.length > 0) {
        try {
          const { accessToken } = await getValidWorkspaceGoogleToken(workspaceId);
          for (let i = 0; i < googleDocs.length; i += 4) {
            const chunk = googleDocs.slice(i, i + 4);
            const settled = await Promise.allSettled(
              chunk.map((doc) =>
                deleteGoogleDriveFile({
                  token: accessToken,
                  fileId: doc.googleFileId!,
                })
              )
            );
            settled.forEach((res, idx) => {
              if (res.status === 'rejected') {
                const doc = chunk[idx];
                googleFailedByDocId.set(
                  doc.id,
                  res.reason instanceof Error
                    ? res.reason.message
                    : 'Operation failed'
                );
              }
            });
          }
        } catch (err) {
          const errMsg =
            err instanceof Error ? err.message : 'Operation failed';
          for (const doc of googleDocs) {
            googleFailedByDocId.set(doc.id, errMsg);
          }
        }
      }

      const docsToDelete: typeof docs = [];
      for (const doc of authorizedDocs) {
        const failMsg = googleFailedByDocId.get(doc.id);
        if (failMsg) {
          failedCount += 1;
          resultsByDocId.set(doc.id, {
            documentId: doc.id,
            name: doc.name,
            status: 'FAILED',
            message: failMsg,
          });
        } else {
          docsToDelete.push(doc);
        }
      }

      if (docsToDelete.length > 0) {
        await prisma.driveDocument.deleteMany({
          where: {
            id: { in: docsToDelete.map((d) => d.id) },
            workspaceId,
          },
        });

        const storageKeys = Array.from(
          new Set(
            docsToDelete
              .filter((d) => d.storageProvider === 'LOCAL_PRIVATE')
              .flatMap((d) => [d.storageKey, ...d.versions.map((v) => v.storageKey)])
              .filter(Boolean)
          )
        );
        for (let i = 0; i < storageKeys.length; i += 5) {
          await Promise.allSettled(
            storageKeys.slice(i, i + 5).map((k) => deletePrivateDriveObject(k))
          );
        }

        for (const doc of docsToDelete) {
          pendingLogs.push({
            workspaceId,
            actorId: user.id,
            action: 'DOCUMENT_DELETED',
            clientId: doc.clientId,
            folderId: doc.folderId,
            targetLabel: `Bulk delete: ${doc.name}`,
          });
          succeededCount += 1;
          resultsByDocId.set(doc.id, {
            documentId: doc.id,
            name: doc.name,
            status: 'OK',
            message: `${operation} completed`,
          });
        }
      }
    }

    for (const doc of docs) {
      const r = resultsByDocId.get(doc.id);
      if (r) results.push(r);
    }

    await recordDriveActivityLogsBatch(pendingLogs);

    return {
      ok: true,
      data: {
        operation,
        succeededCount,
        deniedCount,
        failedCount,
        results,
      },
    };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}
