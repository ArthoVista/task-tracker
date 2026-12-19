'use server';

import { prisma } from '@/lib/prisma';
import { getActionErrorMessage, requireAuth } from '@/lib/rbac';
import type { ActionResult } from '@/types';
import { requireDrivePortalPermission } from '../lib/authorization';
import { recordDriveActivityLog } from '../lib/audit';
import { syncSinglePermissionWithGoogle } from '../lib/google-drive/sync';
import {
  getWorkspaceSecurityPolicy,
  validatePermissionAgainstSecurityPolicy,
} from '../services/security-center.service';
import {
  notifyEmployeeOfRequestDecision,
  notifyWorkspaceAdminsOfAccessRequest,
} from '../lib/notifications';
import {
  adminRequestsFilterSchema,
  approveAccessRequestSchema,
  cancelAccessRequestSchema,
  driveEntityIdSchema,
  rejectAccessRequestSchema,
  submitAccessRequestSchema,
} from '../schemas';
import { resolveDriveWorkspaceId } from '../repositories/drive.repository';
import {
  loadAdminRequestsData,
  loadEmployeeRequestsData,
  serializeRequestedCapabilities,
} from '../services/requests.service';
import type {
  AdminAccessRequestsDataDTO,
  EmployeeRequestsPageDataDTO,
} from '../types';


export async function listEmployeeAccessRequestsAction(): Promise<
  ActionResult<EmployeeRequestsPageDataDTO>
> {
  try {
    const user = await requireAuth();
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const data = await loadEmployeeRequestsData(user.id, workspaceId);
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function submitAccessRequestAction(
  rawInput: unknown
): Promise<ActionResult<{ requestId: string }>> {
  try {
    const user = await requireAuth();
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const parsed = submitAccessRequestSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid access request details.',
      };
    }

    const { clientId, folderId, capabilities, requestedDurationDays, reason } =
      parsed.data;

    const [client, folder, existingPending] = await Promise.all([
      prisma.driveClient.findUnique({
        where: { id: clientId },
        select: { id: true, workspaceId: true, name: true, status: true },
      }),
      prisma.driveFolder.findUnique({
        where: { id: folderId },
        select: { id: true, workspaceId: true, clientId: true, path: true, isArchived: true },
      }),
      prisma.driveAccessRequest.findFirst({
        where: {
          workspaceId: workspaceId,
          requesterId: user.id,
          folderId,
          status: 'PENDING',
        },
        select: { id: true },
      }),
    ]);

    if (!client || client.workspaceId !== workspaceId || client.status !== 'ACTIVE') {
      return { ok: false, error: 'Selected client is unavailable in this workspace.' };
    }
    if (
      !folder ||
      folder.workspaceId !== workspaceId ||
      folder.clientId !== client.id ||
      folder.isArchived
    ) {
      return { ok: false, error: 'Selected folder does not belong to the chosen client.' };
    }
    if (existingPending) {
      return {
        ok: false,
        error: 'You already have an open pending access request for this folder.',
      };
    }

    const normalizedCapabilities = { ...capabilities, canView: true };
    const serialized = serializeRequestedCapabilities(normalizedCapabilities);
    const requestExpiry = requestedDurationDays
      ? new Date(Date.now() + requestedDurationDays * 24 * 60 * 60 * 1000)
      : null;

    const created = await prisma.driveAccessRequest.create({
      data: {
        workspaceId: workspaceId,
        requesterId: user.id,
        clientId: client.id,
        folderId: folder.id,
        requestedPermissions: serialized,
        requestedDurationDays,
        reason,
        status: 'PENDING',
        expiresAt: requestExpiry,
      },
    });

    await Promise.all([
      recordDriveActivityLog({
        workspaceId: workspaceId,
        actorId: user.id,
        action: 'ACCESS_REQUEST_SUBMITTED',
        clientId: client.id,
        folderId: folder.id,
        targetLabel: `${user.name} requested [${serialized}] on ${folder.path}`,
        metadata: {
          requestId: created.id,
          requestedPermissions: serialized,
          requestedDurationDays,
        },
      }),
      notifyWorkspaceAdminsOfAccessRequest({
        workspaceId: resolveDriveWorkspaceId(user.workspaceId),
        actorId: user.id,
        requestId: created.id,
        requesterName: user.name,
        clientName: client.name,
        folderPath: folder.path,
      }),
    ]);

    return { ok: true, data: { requestId: created.id } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function cancelAccessRequestAction(
  rawInput: unknown
): Promise<ActionResult<{ requestId: string }>> {
  try {
    const user = await requireAuth();
    const workspaceId = resolveDriveWorkspaceId(user.workspaceId);
    const parsed = cancelAccessRequestSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid request cancellation payload.' };
    }

    const req = await prisma.driveAccessRequest.findUnique({
      where: { id: parsed.data.requestId },
      include: { folder: { select: { path: true } } },
    });

    if (!req || req.workspaceId !== workspaceId) {
      return { ok: false, error: 'Access request not found.' };
    }
    if (req.requesterId !== user.id) {
      return {
        ok: false,
        error: 'Only the requesting employee can cancel a pending request.',
      };
    }
    if (req.status !== 'PENDING') {
      return {
        ok: false,
        error: `Cannot cancel a request whose status is already ${req.status}.`,
      };
    }

    await prisma.driveAccessRequest.update({
      where: { id: req.id },
      data: { status: 'CANCELLED', reviewedAt: new Date() },
    });

    await Promise.all([
      recordDriveActivityLog({
        workspaceId: workspaceId,
        actorId: user.id,
        action: 'ACCESS_REQUEST_CANCELLED',
        clientId: req.clientId,
        folderId: req.folderId,
        targetLabel: `${user.name} cancelled request for ${req.folder.path}`,
        metadata: { requestId: req.id },
      }),
      notifyEmployeeOfRequestDecision({
        workspaceId: resolveDriveWorkspaceId(user.workspaceId),
        actorId: user.id,
        requesterId: user.id,
        requestId: req.id,
        decision: 'CANCELLED',
        folderPath: req.folder.path,
      }),
    ]);

    return { ok: true, data: { requestId: req.id } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function listAdminAccessRequestsAction(
  rawFilters?: unknown
): Promise<ActionResult<AdminAccessRequestsDataDTO>> {
  try {
    const admin = await requireDrivePortalPermission('drive.requests.review');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = adminRequestsFilterSchema.safeParse(rawFilters ?? {});
    if (!parsed.success) {
      return { ok: false, error: 'Invalid request filter parameters.' };
    }
    const data = await loadAdminRequestsData(parsed.data);
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function approveAccessRequestAction(rawInput: unknown): Promise<
  ActionResult<{
    requestId: string;
    permissionId: string;
    googleSyncStatus: 'NOT_APPLICABLE' | 'SYNCED' | 'FAILED';
    googleSyncError: string;
  }>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.requests.review');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = approveAccessRequestSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid approval payload.',
      };
    }

    const {
      requestId,
      approvedCapabilities,
      inheritChildren,
      isOverride,
      expiresAt,
      internalNote,
    } = parsed.data;

    const expiryDate = expiresAt ? new Date(expiresAt) : null;
    if (expiryDate && expiryDate <= new Date()) {
      return { ok: false, error: 'Approved expiration timestamp must be in the future.' };
    }

    const [req, securityPolicy] = await Promise.all([
      prisma.driveAccessRequest.findUnique({
        where: { id: requestId },
        include: {
          requester: { select: { id: true, name: true, status: true } },
          client: { select: { id: true, workspaceId: true, name: true } },
          folder: {
            select: {
              id: true,
              workspaceId: true,
              clientId: true,
              path: true,
              isSensitive: true,
              isArchived: true,
              googleFolderId: true,
            },
          },
        },
      }),
      getWorkspaceSecurityPolicy(workspaceId),
    ]);

    if (!req || req.workspaceId !== workspaceId) {
      return { ok: false, error: 'Access request not found in this workspace.' };
    }
    if (req.status !== 'PENDING') {
      return { ok: false, error: `Request is already ${req.status}.` };
    }
    if (req.requester.status !== 'ACTIVE') {
      return { ok: false, error: 'Requesting employee account is inactive.' };
    }
    if (
      req.client.workspaceId !== workspaceId ||
      req.folder.workspaceId !== workspaceId ||
      req.folder.clientId !== req.clientId ||
      req.folder.isArchived
    ) {
      return { ok: false, error: 'Target folder or client is no longer active.' };
    }

    const normalizedCaps = { ...approvedCapabilities, canView: true };
    const policyCheck = validatePermissionAgainstSecurityPolicy({
      policy: securityPolicy,
      folderIsSensitive: req.folder.isSensitive,
      capabilities: normalizedCaps,
      expiresAt: expiryDate,
    });
    if (!policyCheck.allowed) {
      return {
        ok: false,
        error: `Blocked by Security Policy: ${policyCheck.violations[0]}`,
      };
    }
    const serializedApproved = serializeRequestedCapabilities(normalizedCaps);
    const now = new Date();

    const { permissionId } = await prisma.$transaction(async (tx) => {
      const updatedReq = await tx.driveAccessRequest.updateMany({
        where: { id: req.id, status: 'PENDING' },
        data: {
          status: 'APPROVED',
          approvedPermissions: serializedApproved,
          reviewedById: admin.id,
          reviewedAt: now,
          internalNote,
          expiresAt: expiryDate,
        },
      });
      if (updatedReq.count !== 1) {
        throw new Error('Request was already reviewed concurrently.');
      }

      const perm = await tx.driveFolderPermission.upsert({
        where: {
          folderId_userId: { folderId: req.folderId, userId: req.requesterId },
        },
        create: {
          workspaceId: workspaceId,
          clientId: req.clientId,
          folderId: req.folderId,
          userId: req.requesterId,
          assignedById: admin.id,
          canView: normalizedCaps.canView,
          canUpload: normalizedCaps.canUpload,
          canEdit: normalizedCaps.canEdit,
          canDownload: normalizedCaps.canDownload,
          canDelete: normalizedCaps.canDelete,
          canShare: normalizedCaps.canShare,
          inheritChildren,
          isOverride,
          expiresAt: expiryDate,
          revokedAt: null,
        },
        update: {
          assignedById: admin.id,
          canView: normalizedCaps.canView,
          canUpload: normalizedCaps.canUpload,
          canEdit: normalizedCaps.canEdit,
          canDownload: normalizedCaps.canDownload,
          canDelete: normalizedCaps.canDelete,
          canShare: normalizedCaps.canShare,
          inheritChildren,
          isOverride,
          expiresAt: expiryDate,
          revokedAt: null,
        },
      });

      return { permissionId: perm.id };
    });

    // Trigger remote Google Drive permission sync when mapped & connected
    const syncRes = await syncSinglePermissionWithGoogle({
      permissionId,
      actorId: admin.id,
      workspaceId: workspaceId,
    });

    const googleSyncStatus: 'NOT_APPLICABLE' | 'SYNCED' | 'FAILED' = syncRes.skipped
      ? 'NOT_APPLICABLE'
      : syncRes.synced
        ? 'SYNCED'
        : 'FAILED';
    const googleSyncError = syncRes.error ?? '';

    await prisma.driveAccessRequest.update({
      where: { id: req.id },
      data: {
        googleSyncStatus,
        googleSyncError: googleSyncError.slice(0, 400),
      },
    });

    await Promise.all([
      recordDriveActivityLog({
        workspaceId: workspaceId,
        actorId: admin.id,
        action: 'ACCESS_REQUEST_APPROVED',
        clientId: req.clientId,
        folderId: req.folderId,
        targetLabel: `${req.requester.name} -> ${req.folder.path} [${serializedApproved}]`,
        metadata: {
          requestId: req.id,
          affectedUserId: req.requesterId,
          affectedUserName: req.requester.name,
          approvedPermissions: serializedApproved,
          googleSyncStatus,
          expiresAt: expiryDate?.toISOString() ?? null,
        },
      }),
      notifyEmployeeOfRequestDecision({
        workspaceId: resolveDriveWorkspaceId(admin.workspaceId),
        actorId: admin.id,
        requesterId: req.requesterId,
        requestId: req.id,
        decision: 'APPROVED',
        folderPath: req.folder.path,
        internalNote,
      }),
    ]);

    return {
      ok: true,
      data: {
        requestId: req.id,
        permissionId,
        googleSyncStatus,
        googleSyncError,
      },
    };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function rejectAccessRequestAction(
  rawInput: unknown
): Promise<ActionResult<{ requestId: string }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.requests.review');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = rejectAccessRequestSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid rejection payload.',
      };
    }

    const req = await prisma.driveAccessRequest.findUnique({
      where: { id: parsed.data.requestId },
      include: {
        requester: { select: { id: true, name: true } },
        folder: { select: { path: true } },
      },
    });

    if (!req || req.workspaceId !== workspaceId) {
      return { ok: false, error: 'Access request not found.' };
    }
    if (req.status !== 'PENDING') {
      return { ok: false, error: `Request is already ${req.status}.` };
    }

    await prisma.driveAccessRequest.update({
      where: { id: req.id },
      data: {
        status: 'REJECTED',
        reviewedById: admin.id,
        reviewedAt: new Date(),
        internalNote: parsed.data.internalNote,
      },
    });

    await Promise.all([
      recordDriveActivityLog({
        workspaceId: workspaceId,
        actorId: admin.id,
        action: 'ACCESS_REQUEST_REJECTED',
        clientId: req.clientId,
        folderId: req.folderId,
        targetLabel: `${req.requester.name} -> ${req.folder.path}`,
        metadata: {
          requestId: req.id,
          affectedUserId: req.requesterId,
          affectedUserName: req.requester.name,
        },
      }),
      notifyEmployeeOfRequestDecision({
        workspaceId: resolveDriveWorkspaceId(admin.workspaceId),
        actorId: admin.id,
        requesterId: req.requesterId,
        requestId: req.id,
        decision: 'REJECTED',
        folderPath: req.folder.path,
        internalNote: parsed.data.internalNote,
      }),
    ]);

    return { ok: true, data: { requestId: req.id } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function retryRequestGoogleSyncAction(requestId: string): Promise<
  ActionResult<{ googleSyncStatus: 'NOT_APPLICABLE' | 'SYNCED' | 'FAILED'; error: string }>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.requests.review');
    const parsedId = driveEntityIdSchema.safeParse(requestId);
    if (!parsedId.success) {
      return { ok: false, error: 'Invalid access request identifier.' };
    }
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const req = await prisma.driveAccessRequest.findUnique({
      where: { id: parsedId.data },
    });
    if (!req || req.workspaceId !== workspaceId || req.status !== 'APPROVED') {
      return { ok: false, error: 'Approved request not found.' };
    }

    const perm = await prisma.driveFolderPermission.findUnique({
      where: { folderId_userId: { folderId: req.folderId, userId: req.requesterId } },
    });
    if (!perm) {
      return { ok: false, error: 'Corresponding application permission record missing.' };
    }

    const res = await syncSinglePermissionWithGoogle({
      permissionId: perm.id,
      actorId: admin.id,
      workspaceId,
    });

    const status: 'NOT_APPLICABLE' | 'SYNCED' | 'FAILED' = res.skipped
      ? 'NOT_APPLICABLE'
      : res.synced
        ? 'SYNCED'
        : 'FAILED';
    const error = res.error ?? '';

    await prisma.driveAccessRequest.update({
      where: { id: req.id },
      data: { googleSyncStatus: status, googleSyncError: error.slice(0, 400) },
    });

    return { ok: true, data: { googleSyncStatus: status, error } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}
