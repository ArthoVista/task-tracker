import { headers } from 'next/headers';
import { prisma } from '@/lib/prisma';
import {
  sanitizeAuditString,
  sanitizeSharedAuditMetadata,
} from '@/lib/audit-sanitize';

export type DriveAuditAction =
  | 'DRIVE_OVERVIEW_VIEWED'
  | 'CLIENT_CREATED'
  | 'CLIENT_UPDATED'
  | 'CLIENT_ARCHIVED'
  | 'FOLDER_CREATED'
  | 'FOLDER_RENAMED'
  | 'FOLDER_MOVED'
  | 'FOLDER_VIEWED'
  | 'FOLDER_ACCESSED'
  | 'DOCUMENT_UPLOADED'
  | 'DOCUMENT_PREVIEWED'
  | 'DOCUMENT_DOWNLOADED'
  | 'DOCUMENT_RENAMED'
  | 'DOCUMENT_MOVED'
  | 'DOCUMENT_ARCHIVED'
  | 'DOCUMENT_DELETED'
  | 'PERMISSION_GRANTED'
  | 'PERMISSION_UPDATED'
  | 'PERMISSION_REVOKED'
  | 'PERMISSION_EXPIRED'
  | 'BULK_PERMISSION_ASSIGNED'
  | 'BULK_PERMISSION_UPDATED'
  | 'BULK_PERMISSION_REVOKED'
  | 'PERMISSION_EXPORTED'
  | 'ACCESS_DENIED'
  | 'UNAUTHORIZED_ACCESS_ATTEMPT'
  | 'ACCESS_REQUEST_SUBMITTED'
  | 'ACCESS_REQUEST_APPROVED'
  | 'ACCESS_REQUEST_REJECTED'
  | 'ACCESS_REQUEST_CANCELLED'
  | 'ACCESS_REQUEST_EXPIRED'
  | 'EXTERNAL_SHARING_CHANGED'
  | 'SHARED_DRIVE_UPDATED'
  | 'GOOGLE_SYNC_STARTED'
  | 'GOOGLE_SYNC_COMPLETED'
  | 'GOOGLE_SYNC_FAILED'
  | 'ACTIVITY_LOGS_EXPORTED'
  | 'SECURITY_SCAN_RUN'
  | 'SECURITY_REMEDIATED';

export function sanitizeDriveMetadata(
  input?: Record<string, unknown>
): Record<string, unknown> {
  return sanitizeSharedAuditMetadata(input, {
    maxDepth: 5,
    truncatedMarker: '[TRUNCATED]',
  });
}

/**
 * Append-only server audit event writer for Drive Management.
 * Automatically captures HTTP IP/User-Agent when available and strips secrets recursively.
 */
export async function recordDriveActivityLog(input: {
  workspaceId?: string;
  actorId?: string | null;
  action: DriveAuditAction;
  clientId?: string | null;
  folderId?: string | null;
  documentId?: string | null;
  targetLabel: string;
  success?: boolean;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    const hdrs = await headers().catch(() => null);
    const forwardedFor = hdrs?.get('x-forwarded-for') ?? '';
    const ipAddress = forwardedFor.split(',')[0]?.trim() || hdrs?.get('x-real-ip') || '';
    const userAgent = hdrs?.get('user-agent') ?? '';

    const workspaceId = input.workspaceId?.trim();
    if (!workspaceId) {
      throw new Error('Drive audit log requires an explicit workspaceId.');
    }

    await prisma.driveActivityLog.create({
      data: {
        workspaceId,
        actorId: input.actorId ?? null,
        action: input.action,
        clientId: input.clientId ?? null,
        folderId: input.folderId ?? null,
        documentId: input.documentId ?? null,
        targetLabel: sanitizeAuditString(input.targetLabel),
        ipAddress: ipAddress.slice(0, 128),
        userAgent: userAgent.slice(0, 256),
        success: input.success ?? true,
        metadata: JSON.stringify(sanitizeDriveMetadata(input.metadata)),
      },
    });
  } catch (err) {
    console.error('[DriveAudit] Failed to record activity log:', err);
  }
}

export async function recordDriveActivityLogsBatch(
  entries: Array<{
    workspaceId?: string;
    actorId?: string | null;
    action: DriveAuditAction;
    clientId?: string | null;
    folderId?: string | null;
    documentId?: string | null;
    targetLabel: string;
    success?: boolean;
    metadata?: Record<string, unknown>;
  }>
): Promise<void> {
  if (entries.length === 0) return;
  try {
    const hdrs = await headers().catch(() => null);
    const forwardedFor = hdrs?.get('x-forwarded-for') ?? '';
    const ipAddress = (
      forwardedFor.split(',')[0]?.trim() ||
      hdrs?.get('x-real-ip') ||
      ''
    ).slice(0, 128);
    const userAgent = (hdrs?.get('user-agent') ?? '').slice(0, 256);

    await prisma.driveActivityLog.createMany({
      data: entries.map((input) => {
        const workspaceId = input.workspaceId?.trim();
        if (!workspaceId) {
          throw new Error('Drive audit log batch entry requires an explicit workspaceId.');
        }
        return {
          workspaceId,
          actorId: input.actorId ?? null,
          action: input.action,
          clientId: input.clientId ?? null,
          folderId: input.folderId ?? null,
          documentId: input.documentId ?? null,
          targetLabel: sanitizeAuditString(input.targetLabel),
          ipAddress,
          userAgent,
          success: input.success ?? true,
          metadata: JSON.stringify(sanitizeDriveMetadata(input.metadata)),
        };
      }),
    });
  } catch (err) {
    console.error('[DriveAudit] Failed to record batched activity logs:', err);
  }
}
