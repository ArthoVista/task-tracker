'use server';

import { resolveDriveWorkspaceId } from '../repositories/drive.repository';

import { prisma } from '@/lib/prisma';
import { getActionErrorMessage } from '@/lib/rbac';
import type { ActionResult } from '@/types';
import { requireDrivePortalPermission } from '../lib/authorization';
import { recordDriveActivityLog } from '../lib/audit';
import {
  securityFindingUpdateSchema,
  securityPolicySchema,
} from '../schemas';
import {
  loadSecurityCenterData,
  runComprehensiveSecurityScan,
} from '../services/security-center.service';
import type { SecurityCenterDataDTO } from '../types';


export async function getDriveSecurityAuditDataAction(): Promise<
  ActionResult<SecurityCenterDataDTO>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.security.view');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const data = await loadSecurityCenterData(workspaceId);
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function runSecurityScanAction(): Promise<
  ActionResult<{
    checkedLocalFolders: number;
    checkedGoogleFolders: number;
    newFindingsCount: number;
    googleSkipped: boolean;
  }>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.security.view');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const res = await runComprehensiveSecurityScan({
      workspaceId: workspaceId,
      actorId: admin.id,
    });
    return { ok: true, data: res };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function resolveDriveSecurityFindingAction(
  rawInput: unknown
): Promise<ActionResult<{ findingId: string; status: string }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.security.view');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = securityFindingUpdateSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid finding remediation request.',
      };
    }

    const finding = await prisma.driveSecurityFinding.findUnique({
      where: { id: parsed.data.findingId },
    });
    if (!finding || finding.workspaceId !== workspaceId) {
      return { ok: false, error: 'Security finding not found.' };
    }

    const nextStatus =
      parsed.data.action === 'RESOLVE'
        ? 'RESOLVED'
        : parsed.data.action === 'DISMISS'
          ? 'DISMISSED'
          : parsed.data.action === 'REOPEN'
            ? 'OPEN'
            : finding.status;

    await prisma.driveSecurityFinding.update({
      where: { id: finding.id },
      data: {
        status: nextStatus,
        ...(parsed.data.assignedToId !== undefined
          ? { assignedToId: parsed.data.assignedToId }
          : {}),
        ...(parsed.data.investigationNotes !== undefined
          ? { investigationNotes: parsed.data.investigationNotes }
          : {}),
        ...(parsed.data.dismissReason !== undefined
          ? { dismissReason: parsed.data.dismissReason }
          : {}),
        resolvedAt:
          parsed.data.action === 'RESOLVE' || parsed.data.action === 'DISMISS'
            ? new Date()
            : parsed.data.action === 'REOPEN'
              ? null
              : finding.resolvedAt,
        resolvedById:
          parsed.data.action === 'RESOLVE' || parsed.data.action === 'DISMISS'
            ? admin.id
            : parsed.data.action === 'REOPEN'
              ? null
              : finding.resolvedById,
      },
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'SECURITY_REMEDIATED',
      clientId: finding.clientId,
      folderId: finding.folderId,
      targetLabel: `${finding.findingType} -> ${nextStatus}: ${finding.resourceLabel}`,
      metadata: {
        findingId: finding.id,
        action: parsed.data.action,
        dismissReason: parsed.data.dismissReason,
      },
    });

    return { ok: true, data: { findingId: finding.id, status: nextStatus } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function updateSecurityPolicyAction(
  rawInput: unknown
): Promise<ActionResult<{ updated: boolean }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.security.view');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = securityPolicySchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid security policy configuration.' };
    }

    await prisma.driveSecurityPolicy.upsert({
      where: { workspaceId: workspaceId },
      create: {
        workspaceId: workspaceId,
        ...parsed.data,
        updatedById: admin.id,
      },
      update: {
        ...parsed.data,
        updatedById: admin.id,
      },
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'SECURITY_REMEDIATED',
      targetLabel: 'Updated Workspace Drive Security Policies',
      metadata: parsed.data,
    });

    return { ok: true, data: { updated: true } };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}
