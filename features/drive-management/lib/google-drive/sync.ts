import { prisma } from '@/lib/prisma';
import { recordDriveActivityLog } from '../audit';
import { getValidWorkspaceGoogleToken } from './auth';
import { redactGoogleCredentials } from './errors';
import {
  fetchGoogleDriveStartPageToken,
  listGoogleDriveChanges,
} from './files';
import {
  createGoogleDriveFolder,
  getGoogleDriveFileMetadata,
  GOOGLE_FOLDER_MIME,
  listGoogleDriveItems,
} from './folders';
import {
  classifyGoogleMemberDomain,
  createGoogleDrivePermission,
  deleteGoogleDrivePermission,
  deriveGooglePermissionMapping,
  listGoogleDrivePermissions,
  updateGoogleDrivePermission,
  type GoogleDrivePermissionRaw,
} from './permissions';
import { listGoogleSharedDrives } from './shared-drives';
import type {
  DocumentSyncStatus,
  DrivePermissionCapabilities,
} from '../../types';
import type { FetchLike } from './client';

export interface DriftComparisonGrantInput {
  id: string;
  folderId: string;
  folderPath: string;
  googleFolderId: string;
  userId: string;
  userName: string;
  userEmail: string;
  googlePermissionId: string | null;
  status: 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  capabilities: DrivePermissionCapabilities;
}

export interface DriftFindingCandidate {
  findingType:
    | 'GOOGLE_PERMISSION_MISSING'
    | 'REVOKED_REMOTE_STILL_ACTIVE'
    | 'EXTERNAL_USER_ACCESS'
    | 'UNEXPECTED_INHERITED_ACCESS'
    | 'EXPIRED_REMOTE_STILL_ACTIVE'
    | 'ROLE_MISMATCH'
    | 'UNMAPPED_GOOGLE_USER';
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  resourceType: 'FOLDER_PERMISSION' | 'GOOGLE_PERMISSION';
  resourceId: string;
  resourceLabel: string;
  description: string;
  recommendedAction: string;
}

/**
 * Pure deterministic detector preventing silent overwrites between local & Google Drive edits.
 */
export function classifyDocumentSyncState(input: {
  googleFileId: string | null;
  remoteTrashed?: boolean;
  remoteMissing?: boolean;
  remoteModifiedAt?: Date | null;
  localModifiedAt?: Date | null;
  lastSyncedAt?: Date | null;
  remoteMd5Checksum?: string | null;
  localChecksumSha256?: string | null;
}): DocumentSyncStatus {
  if (!input.googleFileId) {
    return 'LOCAL_ONLY';
  }
  if (input.remoteMissing || input.remoteTrashed) {
    return 'REMOTE_DELETED';
  }

  const lastSyncMs = input.lastSyncedAt?.getTime() ?? 0;
  const localChangedSinceSync =
    Boolean(input.localModifiedAt) && input.localModifiedAt!.getTime() > lastSyncMs + 1000;
  const remoteChangedSinceSync =
    Boolean(input.remoteModifiedAt) && input.remoteModifiedAt!.getTime() > lastSyncMs + 1000;

  if (localChangedSinceSync && remoteChangedSinceSync) {
    return 'CONFLICT';
  }
  if (localChangedSinceSync || remoteChangedSinceSync) {
    return 'PENDING';
  }

  return 'SYNCED';
}

/**
 * Pure permission drift analyzer comparing ArthoVista folder grants against live Google permissions.
 * Produces structured audit findings and never mutates/deletes remote permissions automatically.
 */
export function detectPermissionDriftFindings(input: {
  folderId: string;
  folderPath: string;
  googleFolderId: string;
  appGrants: DriftComparisonGrantInput[];
  remotePermissions: GoogleDrivePermissionRaw[];
  internalDomains: string[];
  knownEmployeeEmails: Set<string>;
}): DriftFindingCandidate[] {
  const findings: DriftFindingCandidate[] = [];
  const activeGrants = input.appGrants.filter((g) => g.status === 'ACTIVE');
  const grantByEmail = new Map(
    input.appGrants.map((g) => [g.userEmail.toLowerCase(), g])
  );
  const remoteByEmail = new Map(
    input.remotePermissions
      .filter((p) => p.emailAddress && !p.deleted)
      .map((p) => [p.emailAddress!.toLowerCase(), p])
  );

  // 1. Check ArthoVista grants against Google Drive state
  for (const grant of activeGrants) {
    const remote = remoteByEmail.get(grant.userEmail.toLowerCase());
    if (!remote) {
      findings.push({
        findingType: 'GOOGLE_PERMISSION_MISSING',
        severity: 'MEDIUM',
        resourceType: 'FOLDER_PERMISSION',
        resourceId: grant.id,
        resourceLabel: `${grant.userName} -> ${grant.folderPath}`,
        description: `${grant.userEmail} has active ArthoVista permission on ${grant.folderPath}, but no matching Google Drive permission exists on folder ${grant.googleFolderId}.`,
        recommendedAction: 'Retry Google Drive permission sync from Access Management or Shared Drives.',
      });
      continue;
    }

    const expectedMapping = deriveGooglePermissionMapping(grant.capabilities);
    if (expectedMapping.role && remote.role !== expectedMapping.role && remote.role !== 'organizer') {
      findings.push({
        findingType: 'ROLE_MISMATCH',
        severity: remote.role === 'writer' || remote.role === 'fileOrganizer' ? 'HIGH' : 'MEDIUM',
        resourceType: 'FOLDER_PERMISSION',
        resourceId: grant.id,
        resourceLabel: `${grant.userName} (${remote.role} vs ${expectedMapping.role})`,
        description: `Google Drive role is '${remote.role}' for ${grant.userEmail} on ${grant.folderPath}, whereas ArthoVista expects '${expectedMapping.role}'.`,
        recommendedAction: 'Re-sync folder permission or review Shared Drive inherited roles.',
      });
    }
  }

  // 2. Check remote permissions against ArthoVista state
  for (const remote of input.remotePermissions) {
    if (remote.deleted) continue;

    if (remote.type === 'anyone') {
      findings.push({
        findingType: 'EXTERNAL_USER_ACCESS',
        severity: 'CRITICAL',
        resourceType: 'GOOGLE_PERMISSION',
        resourceId: `${input.googleFolderId}:${remote.id}`,
        resourceLabel: `${input.folderPath} (Public Link / Anyone)`,
        description: `Google folder ${input.folderPath} has an 'anyone' public permission (${remote.role}).`,
        recommendedAction: 'Review link sharing in Google Shared Drive Members and revoke if unauthorized.',
      });
      continue;
    }

    const email = remote.emailAddress?.toLowerCase() ?? '';
    if (!email) continue;

    const isExternal = classifyGoogleMemberDomain(email, input.internalDomains);
    if (isExternal) {
      findings.push({
        findingType: 'EXTERNAL_USER_ACCESS',
        severity: 'HIGH',
        resourceType: 'GOOGLE_PERMISSION',
        resourceId: `${input.googleFolderId}:${remote.id}`,
        resourceLabel: `${email} -> ${input.folderPath}`,
        description: `External user ${email} (${remote.role}) has direct or inherited access on Google folder ${input.folderPath}.`,
        recommendedAction: 'Verify external client/auditor authorization before removing access.',
      });
      continue;
    }

    const localGrant = grantByEmail.get(email);
    const isInheritedRemote = Boolean(remote.permissionDetails?.some((d) => d.inherited));

    if (!localGrant) {
      if (isInheritedRemote) {
        findings.push({
          findingType: 'UNEXPECTED_INHERITED_ACCESS',
          severity: 'MEDIUM',
          resourceType: 'GOOGLE_PERMISSION',
          resourceId: `${input.googleFolderId}:${remote.id}`,
          resourceLabel: `${email} (${remote.role}) -> ${input.folderPath}`,
          description: `${email} inherits '${remote.role}' access from a Shared Drive or parent folder without a corresponding ArthoVista folder grant.`,
          recommendedAction: 'Inspect Shared Drive membership inheritance or create an ArthoVista grant.',
        });
      } else if (!input.knownEmployeeEmails.has(email)) {
        findings.push({
          findingType: 'UNMAPPED_GOOGLE_USER',
          severity: 'MEDIUM',
          resourceType: 'GOOGLE_PERMISSION',
          resourceId: `${input.googleFolderId}:${remote.id}`,
          resourceLabel: `${email} -> ${input.folderPath}`,
          description: `Google Drive account ${email} (${remote.role}) on ${input.folderPath} is not mapped to any ArthoVista employee profile.`,
          recommendedAction: 'Match user in Team Directory or remove unrecognized Google Drive access.',
        });
      }
      continue;
    }

    if (localGrant.status === 'REVOKED') {
      findings.push({
        findingType: 'REVOKED_REMOTE_STILL_ACTIVE',
        severity: 'HIGH',
        resourceType: 'FOLDER_PERMISSION',
        resourceId: localGrant.id,
        resourceLabel: `${localGrant.userName} -> ${input.folderPath}`,
        description: `ArthoVista revoked ${email} on ${input.folderPath}, but Google Drive permission ${remote.id} (${remote.role}) remains active.`,
        recommendedAction: 'Retry remote permission revocation in Access Management or Shared Drives.',
      });
    } else if (localGrant.status === 'EXPIRED') {
      findings.push({
        findingType: 'EXPIRED_REMOTE_STILL_ACTIVE',
        severity: 'HIGH',
        resourceType: 'FOLDER_PERMISSION',
        resourceId: localGrant.id,
        resourceLabel: `${localGrant.userName} -> ${input.folderPath}`,
        description: `ArthoVista assignment for ${email} on ${input.folderPath} has expired, yet Google Drive permission ${remote.id} (${remote.role}) is still active.`,
        recommendedAction: 'Revoke expired permission on Google Drive or extend assignment expiry.',
      });
    }
  }

  return findings;
}

/**
 * Syncs a single ArthoVista `DriveFolderPermission` assignment or revocation with Google Drive
 * whenever the folder is mapped (`googleFolderId`) and Google Drive is connected.
 * Keeps ArthoVista local permission independent if Google fails, recording exact sync failure.
 */
export async function syncSinglePermissionWithGoogle(input: {
  permissionId: string;
  actorId: string;
  workspaceId?: string;
  fetchImpl?: FetchLike;
}): Promise<{
  synced: boolean;
  skipped: boolean;
  error?: string;
}> {
  const workspaceId = input.workspaceId?.trim();
  if (!workspaceId) {
    throw new Error('Workspace context is required for Google Drive sync operations.');
  }
  const perm = await prisma.driveFolderPermission.findUnique({
    where: { id: input.permissionId },
    include: {
      user: { select: { id: true, name: true, email: true } },
      folder: { select: { id: true, path: true, googleFolderId: true, clientId: true } },
    },
  });

  if (!perm || !perm.folder.googleFolderId) {
    return { synced: false, skipped: true };
  }

  const integration = await prisma.driveGoogleIntegration.findUnique({
    where: { workspaceId },
  });
  const hasServiceAccount = Boolean(
    (process.env.GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL?.trim() ||
      process.env.GOOGLE_DRIVE_CLIENT_EMAIL?.trim()) &&
      process.env.GOOGLE_DRIVE_PRIVATE_KEY?.trim()
  );
  if (
    (!integration || integration.status !== 'CONNECTED') &&
    !hasServiceAccount
  ) {
    return { synced: false, skipped: true };
  }

  const googleFolderId = perm.folder.googleFolderId;
  const isActive =
    !perm.revokedAt && (!perm.expiresAt || perm.expiresAt > new Date()) && perm.canView;

  try {
    const { accessToken } = await getValidWorkspaceGoogleToken(workspaceId, {
      fetchImpl: input.fetchImpl,
    });

    const remotePerms = await listGoogleDrivePermissions({
      token: accessToken,
      fileId: googleFolderId,
      fetchImpl: input.fetchImpl,
    });

    const matchingRemote =
      remotePerms.find((p) => p.id === perm.googlePermissionId) ??
      remotePerms.find(
        (p) => p.emailAddress?.toLowerCase() === perm.user.email.toLowerCase()
      );

    if (!isActive) {
      if (matchingRemote) {
        await deleteGoogleDrivePermission({
          token: accessToken,
          fileId: googleFolderId,
          permissionId: matchingRemote.id,
          fetchImpl: input.fetchImpl,
        });
      }

      await prisma.driveFolderPermission.update({
        where: { id: perm.id },
        data: {
          googlePermissionId: null,
          googleRole: '',
          googleSyncStatus: 'SYNCED',
          googleSyncError: '',
          lastGoogleSyncedAt: new Date(),
        },
      });

      await prisma.driveSyncJobLog.create({
        data: {
          workspaceId,
          clientId: perm.clientId,
          folderId: perm.folderId,
          resourceType: 'PERMISSION',
          resourceLabel: `${perm.user.email} -> ${perm.folder.path}`,
          operation: 'PERMISSION_SYNC',
          direction: 'PUSH',
          status: 'SYNCED',
          actorId: input.actorId,
          finishedAt: new Date(),
        },
      });

      return { synced: true, skipped: false };
    }

    const mapping = deriveGooglePermissionMapping({
      canView: perm.canView,
      canUpload: perm.canUpload,
      canEdit: perm.canEdit,
      canDownload: perm.canDownload,
      canDelete: perm.canDelete,
      canShare: perm.canShare,
    });

    if (!mapping.role) {
      return { synced: false, skipped: true };
    }

    let finalRemoteId = matchingRemote?.id ?? null;
    if (matchingRemote) {
      if (matchingRemote.role !== mapping.role && matchingRemote.role !== 'organizer') {
        const updated = await updateGoogleDrivePermission({
          token: accessToken,
          fileId: googleFolderId,
          permissionId: matchingRemote.id,
          role: mapping.role,
          fetchImpl: input.fetchImpl,
        });
        finalRemoteId = updated.id;
      }
    } else {
      const created = await createGoogleDrivePermission({
        token: accessToken,
        fileId: googleFolderId,
        emailAddress: perm.user.email,
        role: mapping.role,
        sendNotificationEmail: false,
        fetchImpl: input.fetchImpl,
      });
      finalRemoteId = created.id;
    }

    await prisma.driveFolderPermission.update({
      where: { id: perm.id },
      data: {
        googlePermissionId: finalRemoteId,
        googleRole: mapping.role,
        googleSyncStatus: 'SYNCED',
        googleSyncError: '',
        lastGoogleSyncedAt: new Date(),
      },
    });

    await prisma.driveSyncJobLog.create({
      data: {
        workspaceId,
        clientId: perm.clientId,
        folderId: perm.folderId,
        resourceType: 'PERMISSION',
        resourceLabel: `${perm.user.email} (${mapping.role}) -> ${perm.folder.path}`,
        operation: 'PERMISSION_SYNC',
        direction: 'PUSH',
        status: 'SYNCED',
        actorId: input.actorId,
        finishedAt: new Date(),
      },
    });

    return { synced: true, skipped: false };
  } catch (err) {
    const cleanErr = redactGoogleCredentials(
      err instanceof Error ? err.message : 'Google Drive permission synchronization failed.'
    );
    await prisma.driveFolderPermission.update({
      where: { id: perm.id },
      data: {
        googleSyncStatus: 'FAILED',
        googleSyncError: cleanErr.slice(0, 400),
      },
    });
    await prisma.driveSyncJobLog.create({
      data: {
        workspaceId,
        clientId: perm.clientId,
        folderId: perm.folderId,
        resourceType: 'PERMISSION',
        resourceLabel: `${perm.user.email} -> ${perm.folder.path}`,
        operation: 'PERMISSION_SYNC',
        direction: 'PUSH',
        status: 'FAILED',
        errorDetails: cleanErr.slice(0, 500),
        actorId: input.actorId,
        finishedAt: new Date(),
      },
    });
    await recordDriveActivityLog({
      workspaceId,
      actorId: input.actorId,
      action: 'PERMISSION_UPDATED',
      clientId: perm.clientId,
      folderId: perm.folderId,
      targetLabel: `Google permission sync failed: ${perm.user.email} -> ${perm.folder.path}`,
      success: false,
      metadata: { error: cleanErr.slice(0, 300) },
    });

    return { synced: false, skipped: false, error: cleanErr };
  }
}

export async function syncWorkspaceSharedDrives(input: {
  workspaceId?: string;
  actorId: string;
  fetchImpl?: FetchLike;
}): Promise<{ syncedDrivesCount: number }> {
  const workspaceId = input.workspaceId?.trim();
  if (!workspaceId) {
    throw new Error('Workspace context is required for Google Drive sync operations.');
  }
  const { accessToken } = await getValidWorkspaceGoogleToken(workspaceId, {
    fetchImpl: input.fetchImpl,
  });

  const remoteDrives = await listGoogleSharedDrives({
    token: accessToken,
    fetchImpl: input.fetchImpl,
  });

  const integration = await prisma.driveGoogleIntegration.findUnique({
    where: { workspaceId },
  });
  const orgDomain = integration?.connectedEmail?.split('@')[1]?.toLowerCase() ?? '';
  const internalDomains = orgDomain ? [orgDomain] : [];

  const existingSharedDrives = await prisma.driveSharedDrive.findMany({
    where: { workspaceId },
    select: { googleDriveId: true },
  });
  const existingSharedDriveIds = new Set(
    existingSharedDrives.map((d) => d.googleDriveId)
  );

  const now = new Date();
  const SYNC_CONCURRENCY = 4;
  const inspectedDrives: Array<{
    drive: (typeof remoteDrives)[number];
    memberCount: number;
    externalMemberCount: number;
    folderCount: number;
    fileCount: number;
  }> = [];

  for (let i = 0; i < remoteDrives.length; i += SYNC_CONCURRENCY) {
    const chunk = remoteDrives.slice(i, i + SYNC_CONCURRENCY);
    const chunkResults = await Promise.all(
      chunk.map(async (drive) => {
        let memberCount = 0;
        let externalMemberCount = 0;
        let folderCount = 0;
        let fileCount = 0;

        try {
          const [perms, items] = await Promise.all([
            listGoogleDrivePermissions({
              token: accessToken,
              fileId: drive.id,
              fetchImpl: input.fetchImpl,
            }),
            listGoogleDriveItems({
              token: accessToken,
              driveId: drive.id,
              pageSize: 100,
              maxPages: 3,
              fetchImpl: input.fetchImpl,
            }),
          ]);

          const activePerms = perms.filter((p) => !p.deleted);
          memberCount = activePerms.length;
          externalMemberCount = activePerms.filter(
            (p) =>
              p.type === 'anyone' ||
              classifyGoogleMemberDomain(p.emailAddress, internalDomains)
          ).length;

          folderCount = items.filter(
            (item) => item.mimeType === GOOGLE_FOLDER_MIME
          ).length;
          fileCount = items.filter(
            (item) => item.mimeType !== GOOGLE_FOLDER_MIME
          ).length;
        } catch {
          // Preserve drive record even if item/permission inspection hits folder-level restriction
        }

        return {
          drive,
          memberCount,
          externalMemberCount,
          folderCount,
          fileCount,
        };
      })
    );
    inspectedDrives.push(...chunkResults);
  }

  const newDrives = inspectedDrives.filter(
    (item) => !existingSharedDriveIds.has(item.drive.id)
  );
  const existingDrivesToUpdate = inspectedDrives.filter((item) =>
    existingSharedDriveIds.has(item.drive.id)
  );

  await prisma.$transaction(async (tx) => {
    if (newDrives.length > 0) {
      await tx.driveSharedDrive.createMany({
        data: newDrives.map((item) => ({
          workspaceId,
          name: item.drive.name,
          googleDriveId: item.drive.id,
          ownerId: input.actorId,
          memberCount: item.memberCount,
          externalMemberCount: item.externalMemberCount,
          folderCount: item.folderCount,
          fileCount: item.fileCount,
          syncStatus: 'CONNECTED',
          syncError: '',
          remoteCreatedAt: item.drive.createdTime
            ? new Date(item.drive.createdTime)
            : null,
          lastSyncedAt: now,
        })),
        skipDuplicates: true,
      });
    }
    for (const item of existingDrivesToUpdate) {
      await tx.driveSharedDrive.update({
        where: { googleDriveId: item.drive.id },
        data: {
          name: item.drive.name,
          memberCount: item.memberCount,
          externalMemberCount: item.externalMemberCount,
          folderCount: item.folderCount,
          fileCount: item.fileCount,
          syncStatus: 'CONNECTED',
          syncError: '',
          remoteCreatedAt: item.drive.createdTime
            ? new Date(item.drive.createdTime)
            : null,
          lastSyncedAt: now,
        },
      });
    }
  });

  await prisma.driveGoogleIntegration.updateMany({
    where: { workspaceId },
    data: { status: 'CONNECTED', lastSyncedAt: now, lastError: '' },
  });

  await prisma.driveSyncJobLog.create({
    data: {
      workspaceId,
      resourceType: 'SHARED_DRIVE',
      resourceLabel: `Synced ${remoteDrives.length} Google Shared Drive(s)`,
      operation: 'FULL_SYNC',
      direction: 'PULL',
      status: 'SYNCED',
      actorId: input.actorId,
      startedAt: now,
      finishedAt: new Date(),
    },
  });

  return { syncedDrivesCount: remoteDrives.length };
}

export async function runControlledGoogleDriveSync(input: {
  workspaceId?: string;
  actorId: string;
  sharedDriveId?: string;
  clientId?: string;
  folderId?: string;
  mode?: 'FULL' | 'INCREMENTAL';
  fetchImpl?: FetchLike;
}): Promise<{
  processedFolders: number;
  processedDocuments: number;
  conflictsDetected: number;
  remoteDeletedDetected: number;
}> {
  const workspaceId = input.workspaceId?.trim();
  if (!workspaceId) {
    throw new Error('Workspace context is required for Google Drive sync operations.');
  }
  const mode = input.mode ?? 'INCREMENTAL';
  const { accessToken } = await getValidWorkspaceGoogleToken(workspaceId, {
    fetchImpl: input.fetchImpl,
  });

  await prisma.driveGoogleIntegration.updateMany({
    where: { workspaceId },
    data: { status: 'SYNCING' },
  });

  let processedFolders = 0;
  let processedDocuments = 0;
  let conflictsDetected = 0;
  let remoteDeletedDetected = 0;
  const now = new Date();

  try {
    if (mode === 'FULL' && !input.clientId && !input.folderId) {
      await syncWorkspaceSharedDrives({ workspaceId, actorId: input.actorId, fetchImpl: input.fetchImpl });
    }

    // Pull Google Changes API delta when in incremental workspace mode with stored token
    const integration = await prisma.driveGoogleIntegration.findUnique({
      where: { workspaceId },
    });

    if (mode === 'INCREMENTAL' && !input.folderId && !input.clientId) {
      if (integration?.changesPageToken) {
        const delta = await listGoogleDriveChanges({
          token: accessToken,
          pageToken: integration.changesPageToken,
          fetchImpl: input.fetchImpl,
        });

        const changedFileIds = Array.from(
          new Set(
            delta.changes
              .map((c) => c.fileId)
              .filter((id): id is string => Boolean(id))
          )
        );
        const matchingDocs =
          changedFileIds.length > 0
            ? await prisma.driveDocument.findMany({
                where: { googleFileId: { in: changedFileIds }, workspaceId },
              })
            : [];
        const docByGoogleId = new Map(
          matchingDocs
            .filter((d) => Boolean(d.googleFileId))
            .map((d) => [d.googleFileId!, d])
        );

        const deltaDocUpdates: Array<{
          id: string;
          syncStatus: string;
          remoteModifiedAt: Date | null;
          remoteMd5Checksum: string;
          lastSyncedAt: Date | null;
        }> = [];

        for (const change of delta.changes) {
          if (!change.fileId) continue;
          const matchingDoc = docByGoogleId.get(change.fileId);
          if (matchingDoc) {
            processedDocuments += 1;
            const status = classifyDocumentSyncState({
              googleFileId: matchingDoc.googleFileId,
              remoteMissing: Boolean(change.removed),
              remoteTrashed: Boolean(change.file?.trashed),
              remoteModifiedAt: change.file?.modifiedTime
                ? new Date(change.file.modifiedTime)
                : null,
              localModifiedAt: matchingDoc.localModifiedAt ?? matchingDoc.updatedAt,
              lastSyncedAt: matchingDoc.lastSyncedAt,
              remoteMd5Checksum: change.file?.md5Checksum ?? null,
              localChecksumSha256: matchingDoc.checksumSha256,
            });
            if (status === 'CONFLICT') conflictsDetected += 1;
            if (status === 'REMOTE_DELETED') remoteDeletedDetected += 1;

            deltaDocUpdates.push({
              id: matchingDoc.id,
              syncStatus: status,
              remoteModifiedAt: change.file?.modifiedTime
                ? new Date(change.file.modifiedTime)
                : matchingDoc.remoteModifiedAt,
              remoteMd5Checksum:
                change.file?.md5Checksum ?? matchingDoc.remoteMd5Checksum,
              lastSyncedAt: status === 'SYNCED' ? now : matchingDoc.lastSyncedAt,
            });
          }
        }

        if (deltaDocUpdates.length > 0) {
          await prisma.$transaction(
            deltaDocUpdates.map((u) =>
              prisma.driveDocument.update({
                where: { id: u.id },
                data: {
                  syncStatus: u.syncStatus,
                  remoteModifiedAt: u.remoteModifiedAt,
                  remoteMd5Checksum: u.remoteMd5Checksum,
                  lastSyncedAt: u.lastSyncedAt,
                },
              })
            )
          );
        }

        await prisma.driveGoogleIntegration.update({
          where: { workspaceId },
          data: { changesPageToken: delta.newStartPageToken },
        });
      } else if (integration) {
        const startToken = await fetchGoogleDriveStartPageToken({
          token: accessToken,
          fetchImpl: input.fetchImpl,
        });
        await prisma.driveGoogleIntegration.update({
          where: { workspaceId },
          data: { changesPageToken: startToken },
        });
      }
    }

    // Reconcile explicitly targeted mapped folders & documents (idempotent metadata & conflict check)
    const foldersToCheck = await prisma.driveFolder.findMany({
      where: {
        workspaceId,
        isArchived: false,
        googleFolderId: { not: null },
        ...(input.clientId ? { clientId: input.clientId } : {}),
        ...(input.folderId ? { id: input.folderId } : {}),
        ...(input.sharedDriveId ? { googleDriveId: input.sharedDriveId } : {}),
      },
      include: { documents: { where: { isArchived: false } } },
    });

    const FOLDER_SYNC_CONCURRENCY = 4;
    const mappedFolders = foldersToCheck.filter((f) => Boolean(f.googleFolderId));
    const folderUpdateOps: Array<{
      id: string;
      mappingStatus?: string;
      syncStatus: string;
      syncError?: string;
      remoteModifiedAt?: Date | null;
      lastSyncedAt?: Date;
    }> = [];
    const localOnlyDocIds: string[] = [];
    const syncedDocUpdateOps: Array<{
      id: string;
      syncStatus: string;
      remoteModifiedAt: Date | null;
      remoteMd5Checksum: string;
      lastSyncedAt: Date | null;
    }> = [];

    for (let i = 0; i < mappedFolders.length; i += FOLDER_SYNC_CONCURRENCY) {
      const chunk = mappedFolders.slice(i, i + FOLDER_SYNC_CONCURRENCY);
      await Promise.all(
        chunk.map(async (folder) => {
          processedFolders += 1;
          try {
            const remoteFolder = await getGoogleDriveFileMetadata({
              token: accessToken,
              fileId: folder.googleFolderId!,
              fetchImpl: input.fetchImpl,
            });

            if (remoteFolder.trashed) {
              remoteDeletedDetected += 1;
              folderUpdateOps.push({
                id: folder.id,
                mappingStatus: 'REMOTE_DELETED',
                syncStatus: 'REMOTE_DELETED',
              });
              return;
            }

            folderUpdateOps.push({
              id: folder.id,
              mappingStatus: 'MAPPED',
              syncStatus: 'SYNCED',
              syncError: '',
              remoteModifiedAt: remoteFolder.modifiedTime
                ? new Date(remoteFolder.modifiedTime)
                : folder.remoteModifiedAt,
              lastSyncedAt: now,
            });

            const remoteChildren = await listGoogleDriveItems({
              token: accessToken,
              driveId: remoteFolder.driveId ?? folder.googleDriveId ?? undefined,
              parentId: folder.googleFolderId!,
              pageSize: 100,
              maxPages: 2,
              fetchImpl: input.fetchImpl,
            });
            const remoteById = new Map(
              remoteChildren.map((item) => [item.id, item])
            );

            for (const doc of folder.documents) {
              processedDocuments += 1;
              if (!doc.googleFileId) {
                localOnlyDocIds.push(doc.id);
                continue;
              }

              const remoteDoc = remoteById.get(doc.googleFileId);
              const nextState = classifyDocumentSyncState({
                googleFileId: doc.googleFileId,
                remoteMissing: !remoteDoc,
                remoteTrashed: Boolean(remoteDoc?.trashed),
                remoteModifiedAt: remoteDoc?.modifiedTime
                  ? new Date(remoteDoc.modifiedTime)
                  : null,
                localModifiedAt: doc.localModifiedAt ?? doc.updatedAt,
                lastSyncedAt: doc.lastSyncedAt,
                remoteMd5Checksum: remoteDoc?.md5Checksum ?? null,
                localChecksumSha256: doc.checksumSha256,
              });
              if (nextState === 'CONFLICT') conflictsDetected += 1;
              if (nextState === 'REMOTE_DELETED') remoteDeletedDetected += 1;

              syncedDocUpdateOps.push({
                id: doc.id,
                syncStatus: nextState,
                remoteModifiedAt: remoteDoc?.modifiedTime
                  ? new Date(remoteDoc.modifiedTime)
                  : doc.remoteModifiedAt,
                remoteMd5Checksum:
                  remoteDoc?.md5Checksum ?? doc.remoteMd5Checksum,
                lastSyncedAt: nextState === 'SYNCED' ? now : doc.lastSyncedAt,
              });
            }
          } catch (err) {
            const msg = redactGoogleCredentials(
              err instanceof Error ? err.message : 'Folder sync failed'
            );
            const isNotFound =
              msg.includes('404') || msg.toLowerCase().includes('not found');
            if (isNotFound) remoteDeletedDetected += 1;
            folderUpdateOps.push({
              id: folder.id,
              mappingStatus: isNotFound
                ? 'REMOTE_DELETED'
                : folder.mappingStatus,
              syncStatus: isNotFound ? 'REMOTE_DELETED' : 'FAILED',
              syncError: msg.slice(0, 400),
            });
          }
        })
      );
    }

    if (
      folderUpdateOps.length > 0 ||
      localOnlyDocIds.length > 0 ||
      syncedDocUpdateOps.length > 0
    ) {
      await prisma.$transaction(async (tx) => {
        if (localOnlyDocIds.length > 0) {
          await tx.driveDocument.updateMany({
            where: { id: { in: localOnlyDocIds } },
            data: { syncStatus: 'LOCAL_ONLY' },
          });
        }
        for (const fOp of folderUpdateOps) {
          await tx.driveFolder.update({
            where: { id: fOp.id },
            data: {
              ...(fOp.mappingStatus !== undefined
                ? { mappingStatus: fOp.mappingStatus }
                : {}),
              syncStatus: fOp.syncStatus,
              ...(fOp.syncError !== undefined ? { syncError: fOp.syncError } : {}),
              ...(fOp.remoteModifiedAt !== undefined
                ? { remoteModifiedAt: fOp.remoteModifiedAt }
                : {}),
              ...(fOp.lastSyncedAt !== undefined
                ? { lastSyncedAt: fOp.lastSyncedAt }
                : {}),
            },
          });
        }
        for (const dOp of syncedDocUpdateOps) {
          await tx.driveDocument.update({
            where: { id: dOp.id },
            data: {
              syncStatus: dOp.syncStatus,
              remoteModifiedAt: dOp.remoteModifiedAt,
              remoteMd5Checksum: dOp.remoteMd5Checksum,
              lastSyncedAt: dOp.lastSyncedAt,
            },
          });
        }
      });
    }

    await prisma.driveGoogleIntegration.updateMany({
      where: { workspaceId },
      data: {
        status: 'CONNECTED',
        lastSyncedAt: now,
        lastError: '',
      },
    });

    await prisma.driveSyncJobLog.create({
      data: {
        workspaceId,
        sharedDriveId: input.sharedDriveId ?? null,
        clientId: input.clientId ?? null,
        folderId: input.folderId ?? null,
        resourceType: input.folderId ? 'FOLDER' : input.clientId ? 'CLIENT' : 'SHARED_DRIVE',
        resourceLabel: `Sync (${mode}): ${processedFolders} folders, ${processedDocuments} docs`,
        operation: mode === 'FULL' ? 'FULL_SYNC' : 'INCREMENTAL_SYNC',
        direction: 'BIDIRECTIONAL',
        status: conflictsDetected > 0 ? 'CONFLICT' : 'SYNCED',
        actorId: input.actorId,
        startedAt: now,
        finishedAt: new Date(),
      },
    });

    return {
      processedFolders,
      processedDocuments,
      conflictsDetected,
      remoteDeletedDetected,
    };
  } catch (err) {
    const cleanErr = redactGoogleCredentials(
      err instanceof Error ? err.message : 'Synchronization failed.'
    );
    await prisma.driveGoogleIntegration.updateMany({
      where: { workspaceId },
      data: { status: 'SYNC_FAILED', lastError: cleanErr.slice(0, 400) },
    });
    await prisma.driveSyncJobLog.create({
      data: {
        workspaceId,
        sharedDriveId: input.sharedDriveId ?? null,
        clientId: input.clientId ?? null,
        folderId: input.folderId ?? null,
        resourceType: 'SHARED_DRIVE',
        resourceLabel: `Sync (${mode}) failed`,
        operation: mode === 'FULL' ? 'FULL_SYNC' : 'INCREMENTAL_SYNC',
        direction: 'BIDIRECTIONAL',
        status: 'FAILED',
        errorDetails: cleanErr.slice(0, 500),
        actorId: input.actorId,
        startedAt: now,
        finishedAt: new Date(),
      },
    });
    throw err;
  }
}

export async function runPermissionDriftReconciliation(input: {
  workspaceId?: string;
  actorId: string;
  fetchImpl?: FetchLike;
}): Promise<{ checkedFolders: number; findingsCreatedOrUpdated: number }> {
  const workspaceId = input.workspaceId?.trim();
  if (!workspaceId) {
    throw new Error('Workspace context is required for Google Drive sync operations.');
  }
  const { accessToken } = await getValidWorkspaceGoogleToken(workspaceId, {
    fetchImpl: input.fetchImpl,
  });

  const [integration, users, mappedFolders, allPermissions] = await Promise.all([
    prisma.driveGoogleIntegration.findUnique({ where: { workspaceId } }),
    prisma.user.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, name: true, email: true },
    }),
    prisma.driveFolder.findMany({
      where: { workspaceId, isArchived: false, googleFolderId: { not: null } },
      select: { id: true, path: true, googleFolderId: true },
    }),
    prisma.driveFolderPermission.findMany({
      where: { workspaceId },
      include: { user: { select: { id: true, name: true, email: true } } },
    }),
  ]);

  const orgDomain = integration?.connectedEmail?.split('@')[1]?.toLowerCase() ?? '';
  const internalDomains = orgDomain ? [orgDomain] : [];
  const knownEmployeeEmails = new Set(users.map((u) => u.email.toLowerCase()));
  const now = new Date();

  const existingOpenFindings = await prisma.driveSecurityFinding.findMany({
    where: { workspaceId, status: 'OPEN' },
    select: { findingType: true, resourceId: true },
  });
  const existingFindingKeys = new Set(
    existingOpenFindings.map((f) => `${f.findingType}::${f.resourceId}`)
  );

  const grantsByFolderId = new Map<string, typeof allPermissions>();
  for (const p of allPermissions) {
    const list = grantsByFolderId.get(p.folderId) ?? [];
    list.push(p);
    grantsByFolderId.set(p.folderId, list);
  }

  let checkedFolders = 0;
  let findingsCreatedOrUpdated = 0;
  const newFindingsToCreate: Array<{
    workspaceId: string;
    findingType: string;
    severity: string;
    resourceType: string;
    resourceId: string;
    resourceLabel: string;
    description: string;
    recommendedAction: string;
    status: string;
  }> = [];

  const driftFolders = mappedFolders.filter((f) => Boolean(f.googleFolderId));
  const DRIFT_CONCURRENCY = 4;

  for (let i = 0; i < driftFolders.length; i += DRIFT_CONCURRENCY) {
    const chunk = driftFolders.slice(i, i + DRIFT_CONCURRENCY);
    const remotePermLists = await Promise.all(
      chunk.map((folder) =>
        listGoogleDrivePermissions({
          token: accessToken,
          fileId: folder.googleFolderId!,
          fetchImpl: input.fetchImpl,
        })
      )
    );

    chunk.forEach((folder, idx) => {
      checkedFolders += 1;
      const remotePerms = remotePermLists[idx] ?? [];
      const folderGrants: DriftComparisonGrantInput[] = (
        grantsByFolderId.get(folder.id) ?? []
      ).map((p) => ({
        id: p.id,
        folderId: p.folderId,
        folderPath: folder.path,
        googleFolderId: folder.googleFolderId!,
        userId: p.userId,
        userName: p.user.name,
        userEmail: p.user.email,
        googlePermissionId: p.googlePermissionId,
        status: p.revokedAt
          ? 'REVOKED'
          : p.expiresAt && p.expiresAt <= now
            ? 'EXPIRED'
            : 'ACTIVE',
        capabilities: {
          canView: p.canView,
          canUpload: p.canUpload,
          canEdit: p.canEdit,
          canDownload: p.canDownload,
          canDelete: p.canDelete,
          canShare: p.canShare,
        },
      }));

      const candidates = detectPermissionDriftFindings({
        folderId: folder.id,
        folderPath: folder.path,
        googleFolderId: folder.googleFolderId!,
        appGrants: folderGrants,
        remotePermissions: remotePerms,
        internalDomains,
        knownEmployeeEmails,
      });

      for (const cand of candidates) {
        const key = `${cand.findingType}::${cand.resourceId}`;
        if (existingFindingKeys.has(key)) continue;
        existingFindingKeys.add(key);
        newFindingsToCreate.push({
          workspaceId,
          findingType: cand.findingType,
          severity: cand.severity,
          resourceType: cand.resourceType,
          resourceId: cand.resourceId,
          resourceLabel: cand.resourceLabel,
          description: cand.description,
          recommendedAction: cand.recommendedAction,
          status: 'OPEN',
        });
      }
    });
  }

  if (newFindingsToCreate.length > 0) {
    const created = await prisma.driveSecurityFinding.createMany({
      data: newFindingsToCreate,
    });
    findingsCreatedOrUpdated = created.count;
  }

  await recordDriveActivityLog({
    workspaceId,
    actorId: input.actorId,
    action: 'SECURITY_SCAN_RUN',
    targetLabel: `Permission drift scan (${checkedFolders} folders, ${findingsCreatedOrUpdated} new findings)`,
    metadata: { checkedFolders, findingsCreatedOrUpdated },
  });

  return { checkedFolders, findingsCreatedOrUpdated };
}

export async function createOrLinkRemoteFolder(input: {
  workspaceId?: string;
  folderId: string;
  googleDriveId?: string | null;
  googleFolderId?: string;
  createRemoteIfMissing?: boolean;
  remoteParentId?: string;
  actorId: string;
  fetchImpl?: FetchLike;
}): Promise<{ googleFolderId: string; googleDriveId: string | null }> {
  const workspaceId = input.workspaceId?.trim();
  if (!workspaceId) {
    throw new Error('Workspace context is required for Google Drive sync operations.');
  }
  const { accessToken } = await getValidWorkspaceGoogleToken(workspaceId, {
    fetchImpl: input.fetchImpl,
  });

  const folder = await prisma.driveFolder.findUnique({
    where: { id: input.folderId },
    select: { id: true, workspaceId: true, clientId: true, name: true, path: true },
  });
  if (!folder || folder.workspaceId !== workspaceId) {
    throw new Error('Application folder not found in workspace.');
  }

  let targetGoogleFolderId = input.googleFolderId;
  let targetDriveId = input.googleDriveId ?? null;

  if (input.createRemoteIfMissing && !targetGoogleFolderId) {
    const created = await createGoogleDriveFolder({
      token: accessToken,
      name: folder.name,
      parentId: input.remoteParentId ?? targetDriveId ?? undefined,
      fetchImpl: input.fetchImpl,
    });
    targetGoogleFolderId = created.id;
    targetDriveId = created.driveId ?? targetDriveId;
  }

  if (!targetGoogleFolderId) {
    throw new Error('Provide a Google Drive folder ID or create a new remote folder.');
  }

  const duplicate = await prisma.driveFolder.findFirst({
    where: {
      googleFolderId: targetGoogleFolderId,
      id: { not: folder.id },
    },
    select: { id: true, path: true },
  });
  if (duplicate) {
    throw new Error(
      `Duplicate mapping blocked: Google folder ${targetGoogleFolderId} is already mapped to ${duplicate.path}.`
    );
  }

  const verifiedMeta = await getGoogleDriveFileMetadata({
    token: accessToken,
    fileId: targetGoogleFolderId,
    fetchImpl: input.fetchImpl,
  });

  await prisma.driveFolder.update({
    where: { id: folder.id },
    data: {
      googleFolderId: verifiedMeta.id,
      googleDriveId: verifiedMeta.driveId ?? targetDriveId,
      mappingStatus: 'MAPPED',
      syncStatus: 'SYNCED',
      syncError: '',
      remoteModifiedAt: verifiedMeta.modifiedTime ? new Date(verifiedMeta.modifiedTime) : null,
      lastSyncedAt: new Date(),
    },
  });

  await prisma.driveSyncJobLog.create({
    data: {
      workspaceId,
      clientId: folder.clientId,
      folderId: folder.id,
      resourceType: 'FOLDER',
      resourceLabel: `${folder.path} <-> ${verifiedMeta.name}`,
      operation: 'FOLDER_MAP',
      direction: 'BIDIRECTIONAL',
      status: 'SYNCED',
      actorId: input.actorId,
      finishedAt: new Date(),
    },
  });

  return {
    googleFolderId: verifiedMeta.id,
    googleDriveId: verifiedMeta.driveId ?? targetDriveId,
  };
}
