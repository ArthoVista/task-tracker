'use server';

import { prisma } from '@/lib/prisma';
import { getActionErrorMessage } from '@/lib/rbac';
import { NotificationDispatcherService } from '@/features/notifications/services';
import type { ActionResult } from '@/types';
import { requireDrivePortalPermission } from '../lib/authorization';
import { recordDriveActivityLog } from '../lib/audit';
import {
  buildGoogleOAuthAuthorizeUrl,
  fetchGoogleAboutUser,
  getValidWorkspaceGoogleToken,
  inspectGoogleDriveEnvConfig,
  revokeGoogleOAuthToken,
} from '../lib/google-drive/auth';
import { redactGoogleCredentials } from '../lib/google-drive/errors';
import {
  getGoogleDriveFileMetadata,
  GOOGLE_FOLDER_MIME,
  listGoogleDriveItems,
} from '../lib/google-drive/folders';
import {
  classifyGoogleMemberDomain,
  createGoogleDrivePermission,
  deleteGoogleDrivePermission,
  listGoogleDrivePermissions,
  updateGoogleDrivePermission,
} from '../lib/google-drive/permissions';
import {
  createOrLinkRemoteFolder,
  runControlledGoogleDriveSync,
  runPermissionDriftReconciliation,
  syncSinglePermissionWithGoogle,
  syncWorkspaceSharedDrives,
} from '../lib/google-drive/sync';
import {
  createOAuthStateToken,
  decryptGoogleToken,
} from '../lib/google-drive/tokens';
import { resolveWorkspaceGoogleConnectionDetails } from '../lib/integration';
import { getWorkspaceSecurityPolicy } from '../services/security-center.service';
import {
  driveEntityIdSchema,
  googleDriveIdSchema,
  mapApplicationClientSchema,
  mapApplicationDocumentSchema,
  mapApplicationFolderSchema,
  resolveSyncConflictSchema,
  sharedDriveMemberAddSchema,
  sharedDriveMemberRemoveSchema,
  sharedDriveMemberUpdateSchema,
  sharedDriveQuerySchema,
  syncScopeSchema,
} from '../schemas';
import { resolveDriveWorkspaceId } from '../repositories/drive.repository';
import type {
  DocumentSyncRowDTO,
  DocumentSyncStatus,
  FolderMappingRowDTO,
  FolderMappingStatus,
  GoogleConnectionDetailsDTO,
  GoogleDriveBrowserNodeDTO,
  GoogleDrivePermissionMemberDTO,
  GoogleSharedDriveItemDTO,
  SharedDrivesDashboardDTO,
  SyncJobHistoryItemDTO,
} from '../types';


export async function getGoogleDriveConnectionStatusAction(): Promise<
  ActionResult<GoogleConnectionDetailsDTO>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const details = await resolveWorkspaceGoogleConnectionDetails(workspaceId);
    return { ok: true, data: details };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function getSharedDrivesDashboardAction(): Promise<
  ActionResult<SharedDrivesDashboardDTO>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);

    const [
      connection,
      sharedDrives,
      clients,
      folders,
      documents,
      syncJobs,
      openDriftCount,
    ] = await Promise.all([
      resolveWorkspaceGoogleConnectionDetails(workspaceId),
      prisma.driveSharedDrive.findMany({
        where: { workspaceId: workspaceId },
        include: { owner: { select: { name: true } } },
        orderBy: { name: 'asc' },
      }),
      prisma.driveClient.findMany({
        where: { workspaceId: workspaceId, status: 'ACTIVE' },
        select: {
          id: true,
          name: true,
          code: true,
          googleSharedDriveId: true,
          googleRootFolderId: true,
          syncStatus: true,
        },
        orderBy: { name: 'asc' },
      }),
      prisma.driveFolder.findMany({
        where: { workspaceId: workspaceId, isArchived: false },
        include: { client: { select: { name: true } } },
        orderBy: [{ path: 'asc' }],
      }),
      prisma.driveDocument.findMany({
        where: { workspaceId: workspaceId, isArchived: false },
        include: {
          client: { select: { name: true } },
          folder: { select: { path: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 150,
      }),
      prisma.driveSyncJobLog.findMany({
        where: { workspaceId: workspaceId },
        orderBy: { startedAt: 'desc' },
        take: 50,
      }),
      prisma.driveSecurityFinding.count({
        where: {
          workspaceId: workspaceId,
          status: 'OPEN',
          findingType: {
            in: [
              'GOOGLE_PERMISSION_MISSING',
              'REVOKED_REMOTE_STILL_ACTIVE',
              'EXTERNAL_USER_ACCESS',
              'UNEXPECTED_INHERITED_ACCESS',
              'EXPIRED_REMOTE_STILL_ACTIVE',
              'ROLE_MISMATCH',
              'UNMAPPED_GOOGLE_USER',
            ],
          },
        },
      }),
    ]);

    const clientNameById = new Map(clients.map((c) => [c.id, c.name]));

    const driveDTOs: GoogleSharedDriveItemDTO[] = sharedDrives.map((d) => ({
      id: d.id,
      name: d.name,
      googleDriveId: d.googleDriveId,
      ownerName: d.owner?.name ?? null,
      memberCount: d.memberCount,
      externalMemberCount: d.externalMemberCount,
      folderCount: d.folderCount,
      fileCount: d.fileCount,
      syncStatus: d.syncStatus,
      syncError: d.syncError,
      remoteCreatedAt: d.remoteCreatedAt ? d.remoteCreatedAt.toISOString() : null,
      lastSyncedAt: d.lastSyncedAt ? d.lastSyncedAt.toISOString() : null,
    }));

    const folderMappings: FolderMappingRowDTO[] = folders.map((f) => ({
      folderId: f.id,
      clientId: f.clientId,
      clientName: f.client.name,
      folderName: f.name,
      folderPath: f.path,
      googleFolderId: f.googleFolderId,
      googleDriveId: f.googleDriveId,
      mappingStatus: f.mappingStatus as FolderMappingStatus,
      syncStatus: f.syncStatus as DocumentSyncStatus,
      lastSyncedAt: f.lastSyncedAt ? f.lastSyncedAt.toISOString() : null,
      syncError: f.syncError,
    }));

    const documentSyncRows: DocumentSyncRowDTO[] = documents.map((doc) => ({
      documentId: doc.id,
      clientId: doc.clientId,
      clientName: doc.client.name,
      folderId: doc.folderId,
      folderPath: doc.folder.path,
      name: doc.name,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
      googleFileId: doc.googleFileId,
      syncStatus: doc.syncStatus as DocumentSyncStatus,
      syncError: doc.syncError,
      localModifiedAt: (doc.localModifiedAt ?? doc.updatedAt).toISOString(),
      remoteModifiedAt: doc.remoteModifiedAt ? doc.remoteModifiedAt.toISOString() : null,
      lastSyncedAt: doc.lastSyncedAt ? doc.lastSyncedAt.toISOString() : null,
    }));

    const syncHistory: SyncJobHistoryItemDTO[] = syncJobs.map((job) => ({
      id: job.id,
      resourceType: job.resourceType,
      resourceLabel: job.resourceLabel,
      clientId: job.clientId,
      clientName: job.clientId ? clientNameById.get(job.clientId) ?? null : null,
      operation: job.operation,
      direction: job.direction,
      status: job.status,
      errorDetails: job.errorDetails,
      startedAt: job.startedAt.toISOString(),
      finishedAt: job.finishedAt ? job.finishedAt.toISOString() : null,
    }));

    const mappedFoldersCount = folders.filter((f) => Boolean(f.googleFolderId)).length;
    const mappedDocumentsCount = documents.filter((d) => Boolean(d.googleFileId)).length;
    const syncedCount = documents.filter((d) => d.syncStatus === 'SYNCED').length;
    const pendingCount = documents.filter((d) => d.syncStatus === 'PENDING').length;
    const failedCount = documents.filter((d) => d.syncStatus === 'FAILED').length;
    const conflictCount = documents.filter((d) => d.syncStatus === 'CONFLICT').length;
    const remoteDeletedCount = documents.filter(
      (d) => d.syncStatus === 'REMOTE_DELETED'
    ).length;

    return {
      ok: true,
      data: {
        connection,
        sharedDrives: driveDTOs,
        syncSummary: {
          mappedFoldersCount,
          mappedDocumentsCount,
          syncedCount,
          pendingCount,
          failedCount,
          conflictCount,
          remoteDeletedCount,
          lastSyncAt: connection.lastSyncedAt,
        },
        syncHistory,
        folderMappings,
        documentSyncRows,
        clients,
        openDriftCount,
      },
    };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function startGoogleDriveOAuthAction(): Promise<
  ActionResult<{ authorizeUrl: string }>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const envCfg = inspectGoogleDriveEnvConfig();
    if (
      !envCfg.oauthConfigured ||
      !envCfg.clientId ||
      !envCfg.clientSecret ||
      !envCfg.redirectUri
    ) {
      return {
        ok: false,
        error: `CONFIGURATION_REQUIRED: Configure ${envCfg.missingOAuthVars.join(', ')} on the server before connecting Google Drive via OAuth 2.0.`,
      };
    }

    const { rawState, stateHash } = createOAuthStateToken();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await prisma.driveGoogleIntegration.upsert({
      where: { workspaceId: workspaceId },
      create: {
        workspaceId: workspaceId,
        status: 'NOT_CONNECTED',
        oauthStateHash: stateHash,
        oauthStateExpiresAt: expiresAt,
      },
      update: {
        oauthStateHash: stateHash,
        oauthStateExpiresAt: expiresAt,
      },
    });

    const authorizeUrl = buildGoogleOAuthAuthorizeUrl({
      clientId: envCfg.clientId,
      redirectUri: envCfg.redirectUri,
      state: rawState,
      loginHint: admin.email,
    });

    return { ok: true, data: { authorizeUrl } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function verifyGoogleDriveHealthAction(): Promise<
  ActionResult<GoogleConnectionDetailsDTO>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const now = new Date();
    const envCfg = inspectGoogleDriveEnvConfig();

    if (!envCfg.anyConfigured) {
      await prisma.driveGoogleIntegration.upsert({
        where: { workspaceId: workspaceId },
        create: {
          workspaceId: workspaceId,
          status: 'CONFIGURATION_REQUIRED',
          lastHealthCheckAt: now,
          lastError: 'Server Google Drive credentials are missing.',
        },
        update: {
          status: 'CONFIGURATION_REQUIRED',
          lastHealthCheckAt: now,
          lastError: 'Server Google Drive credentials are missing.',
        },
      });
      const details = await resolveWorkspaceGoogleConnectionDetails(workspaceId);
      return { ok: true, data: details };
    }

    try {
      const { accessToken, authMethod } = await getValidWorkspaceGoogleToken(workspaceId);
      const about = await fetchGoogleAboutUser(accessToken);

      await prisma.driveGoogleIntegration.upsert({
        where: { workspaceId: workspaceId },
        create: {
          workspaceId: workspaceId,
          authMethod,
          status: 'CONNECTED',
          connectedEmail: about.emailAddress,
          connectedDisplayName: about.displayName,
          connectedById: admin.id,
          connectedAt: now,
          lastHealthCheckAt: now,
          lastError: '',
        },
        update: {
          authMethod,
          status: 'CONNECTED',
          connectedEmail: about.emailAddress || undefined,
          connectedDisplayName: about.displayName || undefined,
          lastHealthCheckAt: now,
          lastError: '',
        },
      });
    } catch (err) {
      const msg = redactGoogleCredentials(
        err instanceof Error ? err.message : 'Google Drive connection health check failed.'
      );
      await prisma.driveGoogleIntegration.upsert({
        where: { workspaceId: workspaceId },
        create: {
          workspaceId: workspaceId,
          status: msg.includes('CONFIGURATION_REQUIRED') ? 'CONFIGURATION_REQUIRED' : 'SYNC_FAILED',
          lastHealthCheckAt: now,
          lastError: msg.slice(0, 400),
        },
        update: {
          lastHealthCheckAt: now,
          lastError: msg.slice(0, 400),
        },
      });
      return { ok: false, error: msg };
    }

    const details = await resolveWorkspaceGoogleConnectionDetails(workspaceId);
    return { ok: true, data: details };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function disconnectGoogleDriveAction(): Promise<ActionResult<{ disconnected: boolean }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const existing = await prisma.driveGoogleIntegration.findUnique({
      where: { workspaceId: workspaceId },
    });

    if (existing?.encryptedRefreshToken) {
      try {
        const refreshToken = decryptGoogleToken(
          {
            ciphertext: existing.encryptedRefreshToken,
            iv: existing.refreshTokenIv,
            tag: existing.refreshTokenTag,
          },
          workspaceId
        );
        await revokeGoogleOAuthToken(refreshToken);
      } catch {
        // Proceed with local secret cleanup even if remote revoke fails
      }
    }

    await prisma.driveGoogleIntegration.upsert({
      where: { workspaceId: workspaceId },
      create: {
        workspaceId: workspaceId,
        authMethod: 'NONE',
        status: 'NOT_CONNECTED',
      },
      update: {
        authMethod: 'NONE',
        status: 'NOT_CONNECTED',
        connectedEmail: '',
        connectedDisplayName: '',
        encryptedAccessToken: '',
        accessTokenIv: '',
        accessTokenTag: '',
        encryptedRefreshToken: '',
        refreshTokenIv: '',
        refreshTokenTag: '',
        tokenExpiresAt: null,
        oauthStateHash: '',
        oauthStateExpiresAt: null,
        changesPageToken: '',
        lastError: '',
      },
    });

    await prisma.driveSharedDrive.updateMany({
      where: { workspaceId: workspaceId },
      data: { syncStatus: 'NOT_CONNECTED' },
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'SHARED_DRIVE_UPDATED',
      targetLabel: 'Disconnected Google Drive integration',
    });

    return { ok: true, data: { disconnected: true } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function listGoogleSharedDrivesAction(): Promise<
  ActionResult<GoogleSharedDriveItemDTO[]>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    await syncWorkspaceSharedDrives({ workspaceId: workspaceId, actorId: admin.id });
    const rows = await prisma.driveSharedDrive.findMany({
      where: { workspaceId: workspaceId },
      include: { owner: { select: { name: true } } },
      orderBy: { name: 'asc' },
    });
    return {
      ok: true,
      data: rows.map((d) => ({
        id: d.id,
        name: d.name,
        googleDriveId: d.googleDriveId,
        ownerName: d.owner?.name ?? null,
        memberCount: d.memberCount,
        externalMemberCount: d.externalMemberCount,
        folderCount: d.folderCount,
        fileCount: d.fileCount,
        syncStatus: d.syncStatus,
        syncError: d.syncError,
        remoteCreatedAt: d.remoteCreatedAt ? d.remoteCreatedAt.toISOString() : null,
        lastSyncedAt: d.lastSyncedAt ? d.lastSyncedAt.toISOString() : null,
      })),
    };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function getGoogleSharedDriveDetailsAction(
  rawInput: unknown
): Promise<ActionResult<{ items: GoogleDriveBrowserNodeDTO[] }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = sharedDriveQuerySchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid Shared Drive browser query parameters.' };
    }

    const { accessToken } = await getValidWorkspaceGoogleToken(workspaceId);
    const parentId = parsed.data.parentId ?? parsed.data.driveId;

    const [remoteItems, localFolders, localDocs] = await Promise.all([
      listGoogleDriveItems({
        token: accessToken,
        driveId: parsed.data.driveId,
        parentId,
        search: parsed.data.search,
        mimeCategory: parsed.data.mimeCategory,
      }),
      prisma.driveFolder.findMany({
        where: { workspaceId: workspaceId, googleFolderId: { not: null } },
        select: { id: true, path: true, googleFolderId: true, syncStatus: true },
      }),
      prisma.driveDocument.findMany({
        where: { workspaceId: workspaceId, googleFileId: { not: null } },
        select: { id: true, googleFileId: true, syncStatus: true },
      }),
    ]);

    const folderByGoogleId = new Map(localFolders.map((f) => [f.googleFolderId!, f]));
    const docByGoogleId = new Map(localDocs.map((d) => [d.googleFileId!, d]));

    const nodes: GoogleDriveBrowserNodeDTO[] = remoteItems.map((item) => {
      const localFolder = folderByGoogleId.get(item.id);
      const localDoc = docByGoogleId.get(item.id);
      return {
        id: item.id,
        name: item.name,
        mimeType: item.mimeType,
        isFolder: item.mimeType === GOOGLE_FOLDER_MIME,
        sizeBytes: Number(item.size ?? 0),
        modifiedTime: item.modifiedTime ?? null,
        createdTime: item.createdTime ?? null,
        parents: item.parents ?? [],
        md5Checksum: item.md5Checksum ?? null,
        driveId: item.driveId ?? parsed.data.driveId,
        mappedLocalFolderId: localFolder?.id ?? null,
        mappedLocalFolderPath: localFolder?.path ?? null,
        mappedLocalDocumentId: localDoc?.id ?? null,
        syncStatus: (localFolder?.syncStatus ?? localDoc?.syncStatus ?? null) as
          | DocumentSyncStatus
          | null,
      };
    });

    return { ok: true, data: { items: nodes } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function syncGoogleSharedDriveAction(rawInput?: unknown): Promise<
  ActionResult<{
    processedFolders: number;
    processedDocuments: number;
    conflictsDetected: number;
    remoteDeletedDetected: number;
  }>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = syncScopeSchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      return { ok: false, error: 'Invalid sync request parameters.' };
    }

    const result = await runControlledGoogleDriveSync({
      workspaceId: workspaceId,
      actorId: admin.id,
      sharedDriveId: parsed.data.sharedDriveId,
      clientId: parsed.data.clientId,
      folderId: parsed.data.folderId,
      mode: parsed.data.mode,
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'SHARED_DRIVE_UPDATED',
      clientId: parsed.data.clientId ?? null,
      folderId: parsed.data.folderId ?? null,
      targetLabel: `Google Drive ${parsed.data.mode} sync (${result.processedFolders} folders, ${result.processedDocuments} docs)`,
      metadata: result,
    });

    return { ok: true, data: result };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function syncGoogleClientFolderAction(rawInput: unknown) {
  return syncGoogleSharedDriveAction(rawInput);
}

export async function mapApplicationClientAction(
  rawInput: unknown
): Promise<ActionResult<{ clientId: string; googleRootFolderId: string }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = mapApplicationClientSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid client mapping payload.' };
    }

    const client = await prisma.driveClient.findUnique({
      where: { id: parsed.data.clientId },
      select: { id: true, workspaceId: true, name: true, rootFolderId: true },
    });
    if (!client || client.workspaceId !== workspaceId) {
      return { ok: false, error: 'Client not found in workspace.' };
    }

    if (!client.rootFolderId) {
      return { ok: false, error: 'Client has no root folder to map.' };
    }

    const linked = await createOrLinkRemoteFolder({
      workspaceId: workspaceId,
      folderId: client.rootFolderId,
      googleDriveId: parsed.data.googleSharedDriveId,
      googleFolderId: parsed.data.googleRootFolderId,
      createRemoteIfMissing: parsed.data.createRemoteFolder,
      remoteParentId: parsed.data.googleSharedDriveId ?? undefined,
      actorId: admin.id,
    });

    await prisma.driveClient.update({
      where: { id: client.id },
      data: {
        googleSharedDriveId: linked.googleDriveId,
        googleRootFolderId: linked.googleFolderId,
        syncStatus: 'SYNCED',
        lastSyncedAt: new Date(),
      },
    });

    return {
      ok: true,
      data: { clientId: client.id, googleRootFolderId: linked.googleFolderId },
    };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function mapApplicationFolderAction(
  rawInput: unknown
): Promise<ActionResult<{ googleFolderId: string; googleDriveId: string | null }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = mapApplicationFolderSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid folder mapping payload.',
      };
    }

    const linked = await createOrLinkRemoteFolder({
      workspaceId: workspaceId,
      folderId: parsed.data.folderId,
      googleDriveId: parsed.data.googleDriveId,
      googleFolderId: parsed.data.googleFolderId,
      createRemoteIfMissing: parsed.data.createRemoteIfMissing,
      remoteParentId: parsed.data.remoteParentId,
      actorId: admin.id,
    });

    return { ok: true, data: linked };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function mapApplicationDocumentAction(
  rawInput: unknown
): Promise<ActionResult<{ documentId: string; googleFileId: string }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = mapApplicationDocumentSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid document mapping payload.',
      };
    }

    const doc = await prisma.driveDocument.findUnique({
      where: { id: parsed.data.documentId },
      select: { id: true, workspaceId: true, clientId: true, folderId: true, name: true },
    });
    if (!doc || doc.workspaceId !== workspaceId) {
      return { ok: false, error: 'Document not found in workspace.' };
    }

    const duplicate = await prisma.driveDocument.findFirst({
      where: { googleFileId: parsed.data.googleFileId, id: { not: doc.id } },
      select: { id: true, name: true },
    });
    if (duplicate) {
      return {
        ok: false,
        error: `Google file ID ${parsed.data.googleFileId} is already mapped to ${duplicate.name}.`,
      };
    }

    const { accessToken } = await getValidWorkspaceGoogleToken(workspaceId);
    const meta = await getGoogleDriveFileMetadata({
      token: accessToken,
      fileId: parsed.data.googleFileId,
    });

    const now = new Date();
    await prisma.driveDocument.update({
      where: { id: doc.id },
      data: {
        googleFileId: meta.id,
        googleDriveId: meta.driveId ?? parsed.data.googleDriveId,
        googleParentFolderId: meta.parents?.[0] ?? null,
        remoteMd5Checksum: meta.md5Checksum ?? '',
        remoteModifiedAt: meta.modifiedTime ? new Date(meta.modifiedTime) : null,
        syncStatus: 'SYNCED',
        syncError: '',
        lastSyncedAt: now,
      },
    });

    await prisma.driveSyncJobLog.create({
      data: {
        workspaceId: workspaceId,
        clientId: doc.clientId,
        folderId: doc.folderId,
        documentId: doc.id,
        resourceType: 'DOCUMENT',
        resourceLabel: `${doc.name} <-> ${meta.name}`,
        operation: 'DOCUMENT_SYNC',
        direction: 'BIDIRECTIONAL',
        status: 'SYNCED',
        actorId: admin.id,
        finishedAt: now,
      },
    });

    return { ok: true, data: { documentId: doc.id, googleFileId: meta.id } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function resolveSyncConflictAction(
  rawInput: unknown
): Promise<ActionResult<{ resolved: boolean }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = resolveSyncConflictSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid conflict resolution.' };
    }

    const { resourceType, resourceId, resolution, newGoogleId } = parsed.data;
    const now = new Date();

    if (resourceType === 'FOLDER') {
      const folder = await prisma.driveFolder.findUnique({ where: { id: resourceId } });
      if (!folder || folder.workspaceId !== workspaceId) {
        return { ok: false, error: 'Folder not found.' };
      }

      if (resolution === 'MARK_LOCAL_ONLY') {
        await prisma.driveFolder.update({
          where: { id: folder.id },
          data: {
            googleFolderId: null,
            googleDriveId: null,
            mappingStatus: 'UNMAPPED',
            syncStatus: 'LOCAL_ONLY',
            syncError: '',
          },
        });
      } else if (resolution === 'RE_LINK_REMOTE' && newGoogleId) {
        await createOrLinkRemoteFolder({
          workspaceId: workspaceId,
          folderId: folder.id,
          googleFolderId: newGoogleId,
          actorId: admin.id,
        });
      } else {
        await prisma.driveFolder.update({
          where: { id: folder.id },
          data: { syncStatus: 'SYNCED', mappingStatus: 'MAPPED', syncError: '', lastSyncedAt: now },
        });
      }
    } else {
      const doc = await prisma.driveDocument.findUnique({ where: { id: resourceId } });
      if (!doc || doc.workspaceId !== workspaceId) {
        return { ok: false, error: 'Document not found.' };
      }

      if (resolution === 'MARK_LOCAL_ONLY') {
        await prisma.driveDocument.update({
          where: { id: doc.id },
          data: {
            googleFileId: null,
            googleDriveId: null,
            googleParentFolderId: null,
            syncStatus: 'LOCAL_ONLY',
            syncError: '',
          },
        });
      } else if (resolution === 'RE_LINK_REMOTE' && newGoogleId) {
        await mapApplicationDocumentAction({
          documentId: doc.id,
          googleFileId: newGoogleId,
        });
      } else {
        await prisma.driveDocument.update({
          where: { id: doc.id },
          data: { syncStatus: 'SYNCED', syncError: '', lastSyncedAt: now },
        });
      }
    }

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'SHARED_DRIVE_UPDATED',
      targetLabel: `Resolved ${resourceType.toLowerCase()} sync state (${resolution})`,
      metadata: { resourceType, resourceId, resolution },
    });

    return { ok: true, data: { resolved: true } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function getGoogleDriveSyncHistoryAction(): Promise<
  ActionResult<SyncJobHistoryItemDTO[]>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const [jobs, clients] = await Promise.all([
      prisma.driveSyncJobLog.findMany({
        where: { workspaceId: workspaceId },
        orderBy: { startedAt: 'desc' },
        take: 100,
      }),
      prisma.driveClient.findMany({
        where: { workspaceId: workspaceId },
        select: { id: true, name: true },
      }),
    ]);
    const clientNameMap = new Map(clients.map((c) => [c.id, c.name]));

    return {
      ok: true,
      data: jobs.map((j) => ({
        id: j.id,
        resourceType: j.resourceType,
        resourceLabel: j.resourceLabel,
        clientId: j.clientId,
        clientName: j.clientId ? clientNameMap.get(j.clientId) ?? null : null,
        operation: j.operation,
        direction: j.direction,
        status: j.status,
        errorDetails: j.errorDetails,
        startedAt: j.startedAt.toISOString(),
        finishedAt: j.finishedAt ? j.finishedAt.toISOString() : null,
      })),
    };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function retryGoogleDriveSyncAction(): Promise<
  ActionResult<{ retriedPermissions: number; retriedFolders: number }>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const failedPermissions = await prisma.driveFolderPermission.findMany({
      where: { workspaceId: workspaceId, googleSyncStatus: { in: ['FAILED', 'PENDING'] } },
      select: { id: true },
      take: 50,
    });

    let retriedPermissions = 0;
    for (const perm of failedPermissions) {
      const res = await syncSinglePermissionWithGoogle({
        permissionId: perm.id,
        actorId: admin.id,
        workspaceId: workspaceId,
      });
      if (res.synced) retriedPermissions += 1;
    }

    const syncRes = await runControlledGoogleDriveSync({
      workspaceId: workspaceId,
      actorId: admin.id,
      mode: 'INCREMENTAL',
    });

    return {
      ok: true,
      data: {
        retriedPermissions,
        retriedFolders: syncRes.processedFolders,
      },
    };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function getGoogleDrivePermissionsAction(
  rawFileId: unknown
): Promise<ActionResult<GoogleDrivePermissionMemberDTO[]>> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsedId = googleDriveIdSchema.safeParse(rawFileId);
    if (!parsedId.success) {
      return { ok: false, error: 'Invalid Google Drive resource ID.' };
    }

    const [{ accessToken }, integration, users] = await Promise.all([
      getValidWorkspaceGoogleToken(workspaceId),
      prisma.driveGoogleIntegration.findUnique({ where: { workspaceId: workspaceId } }),
      prisma.user.findMany({
        select: { id: true, name: true, email: true },
      }),
    ]);

    const rawPerms = await listGoogleDrivePermissions({
      token: accessToken,
      fileId: parsedId.data,
    });

    const orgDomain = integration?.connectedEmail?.split('@')[1]?.toLowerCase() ?? '';
    const internalDomains = orgDomain ? [orgDomain] : [];
    const userByEmail = new Map(users.map((u) => [u.email.toLowerCase(), u]));

    const members: GoogleDrivePermissionMemberDTO[] = rawPerms.map((p) => {
      const email = p.emailAddress ?? null;
      const mapped = email ? userByEmail.get(email.toLowerCase()) : undefined;
      const inheritedDetail = p.permissionDetails?.find((d) => d.inherited);
      const isExternal =
        p.type === 'anyone' ||
        classifyGoogleMemberDomain(email, internalDomains);

      return {
        permissionId: p.id,
        emailAddress: email,
        displayName: p.displayName ?? mapped?.name ?? null,
        role: p.role,
        type: p.type,
        domain: p.domain ?? null,
        isExternal,
        inherited: Boolean(inheritedDetail?.inherited),
        inheritedFrom: inheritedDetail?.inheritedFrom ?? null,
        deleted: Boolean(p.deleted),
        mappedUserId: mapped?.id ?? null,
        mappedUserName: mapped?.name ?? null,
      };
    });

    return { ok: true, data: members };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function getSharedDriveMembersAction(driveId: string) {
  return getGoogleDrivePermissionsAction(driveId);
}

export async function addSharedDriveMemberAction(
  rawInput: unknown
): Promise<ActionResult<{ permissionId: string }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = sharedDriveMemberAddSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid member request.' };
    }

    const [{ accessToken }, integration, securityPolicy] = await Promise.all([
      getValidWorkspaceGoogleToken(workspaceId),
      prisma.driveGoogleIntegration.findUnique({ where: { workspaceId: workspaceId } }),
      getWorkspaceSecurityPolicy(workspaceId),
    ]);

    const orgDomain = integration?.connectedEmail?.split('@')[1]?.toLowerCase() ?? '';
    const isExternal = classifyGoogleMemberDomain(
      parsed.data.emailAddress,
      orgDomain ? [orgDomain] : []
    );

    if (isExternal && !securityPolicy.allowExternalSharing) {
      return {
        ok: false,
        error:
          'Blocked by Workspace Drive Security Policy: External Google Drive sharing is disabled.',
      };
    }

    if (isExternal && !parsed.data.allowExternal) {
      return {
        ok: false,
        error:
          'External domain user blocked by default policy. Confirm external authorization explicitly before adding.',
      };
    }

    const created = await createGoogleDrivePermission({
      token: accessToken,
      fileId: parsed.data.targetId,
      emailAddress: parsed.data.emailAddress,
      role: parsed.data.role,
      sendNotificationEmail: false,
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: isExternal ? 'EXTERNAL_SHARING_CHANGED' : 'PERMISSION_GRANTED',
      targetLabel: `Shared Drive member added: ${parsed.data.emailAddress} (${parsed.data.role})`,
      metadata: { targetId: parsed.data.targetId, role: parsed.data.role, isExternal },
    });

    if (!isExternal) {
      const internalMember = await prisma.user.findFirst({
        where: {
          workspaceId: workspaceId,
          email: { equals: parsed.data.emailAddress.trim(), mode: 'insensitive' },
          status: 'ACTIVE',
          deletedAt: null,
        },
        select: { id: true },
      });
      if (internalMember) {
        await NotificationDispatcherService.dispatch({
          workspaceId: workspaceId,
          recipientIds: [internalMember.id],
          actorId: admin.id,
          category: 'DRIVE',
          eventType: 'DRIVE_SHARED_DRIVE_UPDATED',
          severity: 'INFO',
          title: 'Shared Drive membership updated',
          message: `${admin.name} granted you ${parsed.data.role} access on a Google Shared Drive.`,
          link: '/dashboard/my-drive',
          targetId: parsed.data.targetId,
          targetType: 'drive_shared_drive',
        });
      }
    }

    return { ok: true, data: { permissionId: created.id } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function updateSharedDriveMemberRoleAction(
  rawInput: unknown
): Promise<ActionResult<{ permissionId: string }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = sharedDriveMemberUpdateSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid role update payload.' };
    }

    const { accessToken } = await getValidWorkspaceGoogleToken(workspaceId);
    const updated = await updateGoogleDrivePermission({
      token: accessToken,
      fileId: parsed.data.targetId,
      permissionId: parsed.data.permissionId,
      role: parsed.data.role,
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'PERMISSION_UPDATED',
      targetLabel: `Google Drive role updated -> ${parsed.data.role} (${parsed.data.permissionId})`,
      metadata: { targetId: parsed.data.targetId, role: parsed.data.role },
    });

    return { ok: true, data: { permissionId: updated.id } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function removeSharedDriveMemberAction(
  rawInput: unknown
): Promise<ActionResult<{ removed: boolean }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = sharedDriveMemberRemoveSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid member removal payload.' };
    }

    const { accessToken } = await getValidWorkspaceGoogleToken(workspaceId);
    const perms = await listGoogleDrivePermissions({
      token: accessToken,
      fileId: parsed.data.targetId,
    });
    const target = perms.find((p) => p.id === parsed.data.permissionId);
    if (!target) {
      return { ok: false, error: 'Google Drive permission record not found.' };
    }
    if (target.role === 'organizer') {
      return {
        ok: false,
        error:
          'Shared Drive Manager (`organizer`) role cannot be removed automatically through Drive Management.',
      };
    }
    const isInherited = Boolean(target.permissionDetails?.some((d) => d.inherited));
    if (isInherited && !parsed.data.confirmInheritedRemoval) {
      return {
        ok: false,
        error:
          'This permission is inherited from a parent/Shared Drive. Confirm inherited removal explicitly or modify the parent Shared Drive.',
      };
    }

    await deleteGoogleDrivePermission({
      token: accessToken,
      fileId: parsed.data.targetId,
      permissionId: parsed.data.permissionId,
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'PERMISSION_REVOKED',
      targetLabel: `Removed Google Drive permission (${target.emailAddress ?? parsed.data.permissionId})`,
      metadata: { targetId: parsed.data.targetId, permissionId: parsed.data.permissionId },
    });

    return { ok: true, data: { removed: true } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function reconcileGoogleDrivePermissionsAction(): Promise<
  ActionResult<{ checkedFolders: number; findingsCreatedOrUpdated: number }>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const res = await runPermissionDriftReconciliation({
      workspaceId: workspaceId,
      actorId: admin.id,
    });
    return { ok: true, data: res };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function disconnectSharedDriveMappingAction(
  driveRecordId: string
): Promise<ActionResult<{ disconnected: boolean }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.shared_drives.manage');
    const parsedId = driveEntityIdSchema.safeParse(driveRecordId);
    if (!parsedId.success) {
      return { ok: false, error: 'Invalid Shared Drive record identifier.' };
    }
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const row = await prisma.driveSharedDrive.findUnique({ where: { id: parsedId.data } });
    if (!row || row.workspaceId !== workspaceId) {
      return { ok: false, error: 'Shared Drive record not found.' };
    }

    await prisma.driveSharedDrive.delete({ where: { id: row.id } });
    if (row.googleDriveId) {
      await prisma.driveFolder.updateMany({
        where: { workspaceId, googleDriveId: row.googleDriveId },
        data: {
          googleDriveId: null,
          googleFolderId: null,
          mappingStatus: 'UNMAPPED',
          syncStatus: 'LOCAL_ONLY',
        },
      });
    }

    await recordDriveActivityLog({
      workspaceId,
      actorId: admin.id,
      action: 'SHARED_DRIVE_UPDATED',
      targetLabel: `Disconnected Shared Drive mapping: ${row.name}`,
    });

    return { ok: true, data: { disconnected: true } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}
