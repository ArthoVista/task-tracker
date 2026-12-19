import { resolveDriveWorkspaceId } from '../repositories/drive.repository';
import { prisma } from '@/lib/prisma';
import { resolveWorkspaceGoogleConnectionDetails } from '../lib/integration';
import type {
  AccessRequestItemDTO,
  AccessRequestStatsDTO,
  AdminAccessRequestsDataDTO,
  DrivePermissionCapabilities,
  DriveRequestStatus,
  EmployeeRequestsPageDataDTO,
} from '../types';

const CAPABILITY_TAG_MAP: Array<{
  tag: 'VIEW' | 'UPLOAD' | 'EDIT' | 'DOWNLOAD' | 'DELETE' | 'SHARE';
  key: keyof DrivePermissionCapabilities;
}> = [
  { tag: 'VIEW', key: 'canView' },
  { tag: 'UPLOAD', key: 'canUpload' },
  { tag: 'EDIT', key: 'canEdit' },
  { tag: 'DOWNLOAD', key: 'canDownload' },
  { tag: 'DELETE', key: 'canDelete' },
  { tag: 'SHARE', key: 'canShare' },
];

export function serializeRequestedCapabilities(
  caps: DrivePermissionCapabilities
): string {
  const tags = CAPABILITY_TAG_MAP.filter((item) => caps[item.key]).map(
    (item) => item.tag
  );
  if (tags.length === 0) return 'VIEW';
  return tags.join(',');
}

export function parseRequestedCapabilities(
  serialized: string | null | undefined
): DrivePermissionCapabilities {
  const tokens = new Set(
    (serialized ?? '')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean)
  );
  return {
    canView: tokens.has('VIEW') || tokens.size > 0,
    canUpload: tokens.has('UPLOAD'),
    canEdit: tokens.has('EDIT'),
    canDownload: tokens.has('DOWNLOAD'),
    canDelete: tokens.has('DELETE'),
    canShare: tokens.has('SHARE'),
  };
}

export function hasDuplicatePendingRequest(
  existingRequests: Array<{ requesterId: string; folderId: string; status: string }>,
  requesterId: string,
  folderId: string
): boolean {
  return existingRequests.some(
    (r) =>
      r.requesterId === requesterId &&
      r.folderId === folderId &&
      r.status === 'PENDING'
  );
}

export function computeEffectiveRequestStatus(
  status: string,
  expiresAt: Date | null,
  now = new Date()
): DriveRequestStatus {
  if (status === 'PENDING' && expiresAt && expiresAt <= now) {
    return 'EXPIRED';
  }
  if (
    status === 'PENDING' ||
    status === 'APPROVED' ||
    status === 'REJECTED' ||
    status === 'CANCELLED' ||
    status === 'EXPIRED'
  ) {
    return status;
  }
  return 'PENDING';
}

export async function expireStalePendingRequests(workspaceId: string): Promise<void> {
  const now = new Date();
  await prisma.driveAccessRequest.updateMany({
    where: {
      workspaceId,
      status: 'PENDING',
      expiresAt: { lte: now },
    },
    data: { status: 'EXPIRED' },
  });
}

function mapRawRequestToDTO(
  row: {
    id: string;
    requesterId: string;
    clientId: string;
    folderId: string;
    requestedPermissions: string;
    approvedPermissions: string;
    requestedDurationDays: number | null;
    reason: string;
    status: string;
    internalNote: string;
    googleSyncStatus: string;
    googleSyncError: string;
    expiresAt: Date | null;
    reviewedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    requester: {
      id: string;
      name: string;
      email: string;
      departmentId: string;
      department: { name: string };
    };
    client: { id: string; name: string; code: string };
    folder: { id: string; path: string; googleFolderId: string | null };
    reviewedBy: { name: string } | null;
  },
  existingPerm: DrivePermissionCapabilities | null
): AccessRequestItemDTO {
  return {
    id: row.id,
    requesterId: row.requesterId,
    requesterName: row.requester.name,
    requesterEmail: row.requester.email,
    departmentId: row.requester.departmentId,
    departmentName: row.requester.department.name,
    clientId: row.client.id,
    clientName: row.client.name,
    clientCode: row.client.code,
    folderId: row.folder.id,
    folderPath: row.folder.path,
    folderMappedToGoogle: Boolean(row.folder.googleFolderId),
    requestedPermissions: parseRequestedCapabilities(row.requestedPermissions),
    approvedPermissions: row.approvedPermissions
      ? parseRequestedCapabilities(row.approvedPermissions)
      : null,
    requestedDurationDays: row.requestedDurationDays,
    reason: row.reason,
    status: row.status as DriveRequestStatus,
    reviewedByName: row.reviewedBy?.name ?? null,
    internalNote: row.internalNote,
    googleSyncStatus:
      row.googleSyncStatus === 'SYNCED' || row.googleSyncStatus === 'FAILED'
        ? row.googleSyncStatus
        : 'NOT_APPLICABLE',
    googleSyncError: row.googleSyncError,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    existingPermissionSummary: existingPerm,
  };
}

export async function loadEmployeeRequestsData(
  requesterId: string,
  workspaceId: string
): Promise<EmployeeRequestsPageDataDTO> {
  await expireStalePendingRequests(workspaceId);

  const [requests, clients, folders, existingPerms] = await Promise.all([
    prisma.driveAccessRequest.findMany({
      where: { workspaceId, requesterId },
      include: {
        requester: {
          select: {
            id: true,
            name: true,
            email: true,
            departmentId: true,
            department: { select: { name: true } },
          },
        },
        client: { select: { id: true, name: true, code: true } },
        folder: { select: { id: true, path: true, googleFolderId: true } },
        reviewedBy: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.driveClient.findMany({
      where: { workspaceId, status: 'ACTIVE' },
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' },
    }),
    prisma.driveFolder.findMany({
      where: { workspaceId, isArchived: false },
      select: { id: true, clientId: true, name: true, path: true, isSensitive: true },
      orderBy: { path: 'asc' },
    }),
    prisma.driveFolderPermission.findMany({
      where: {
        workspaceId,
        userId: requesterId,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
    }),
  ]);

  const permByFolder = new Map(existingPerms.map((p) => [p.folderId, p]));

  return {
    requests: requests.map((row) => {
      const p = permByFolder.get(row.folderId);
      return mapRawRequestToDTO(
        row,
        p
          ? {
              canView: p.canView,
              canUpload: p.canUpload,
              canEdit: p.canEdit,
              canDownload: p.canDownload,
              canDelete: p.canDelete,
              canShare: p.canShare,
            }
          : null
      );
    }),
    clients,
    folders,
  };
}

export async function loadAdminRequestsData(input: {
  workspaceId?: string;
  employeeId?: string;
  clientId?: string;
  folderId?: string;
  departmentId?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
}): Promise<AdminAccessRequestsDataDTO> {
  const workspaceId = resolveDriveWorkspaceId(input.workspaceId);
  await expireStalePendingRequests(workspaceId);

  const [allRequests, users, departments, clients, folders, existingPerms, googleConn] =
    await Promise.all([
      prisma.driveAccessRequest.findMany({
        where: { workspaceId },
        include: {
          requester: {
            select: {
              id: true,
              name: true,
              email: true,
              departmentId: true,
              department: { select: { name: true } },
            },
          },
          client: { select: { id: true, name: true, code: true } },
          folder: { select: { id: true, path: true, googleFolderId: true } },
          reviewedBy: { select: { name: true } },
        },
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      }),
      prisma.user.findMany({
        select: { id: true, name: true, departmentId: true, role: { select: { isAdmin: true } } },
        orderBy: { name: 'asc' },
      }),
      prisma.department.findMany({ orderBy: { name: 'asc' } }),
      prisma.driveClient.findMany({
        where: { workspaceId },
        select: { id: true, name: true, code: true },
        orderBy: { name: 'asc' },
      }),
      prisma.driveFolder.findMany({
        where: { workspaceId, isArchived: false },
        select: { id: true, clientId: true, path: true },
        orderBy: { path: 'asc' },
      }),
      prisma.driveFolderPermission.findMany({
        where: {
          workspaceId,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
      }),
      resolveWorkspaceGoogleConnectionDetails(workspaceId),
    ]);

  const stats: AccessRequestStatsDTO = {
    totalRequests: allRequests.length,
    pendingRequests: allRequests.filter((r) => r.status === 'PENDING').length,
    approvedRequests: allRequests.filter((r) => r.status === 'APPROVED').length,
    rejectedRequests: allRequests.filter((r) => r.status === 'REJECTED').length,
    cancelledRequests: allRequests.filter((r) => r.status === 'CANCELLED').length,
  };

  const permByUserFolder = new Map(
    existingPerms.map((p) => [`${p.userId}::${p.folderId}`, p])
  );

  const fromDate = input.dateFrom ? new Date(`${input.dateFrom}T00:00:00.000Z`) : null;
  const toDate = input.dateTo ? new Date(`${input.dateTo}T23:59:59.999Z`) : null;

  const filtered = allRequests
    .filter((r) => {
      if (input.employeeId && input.employeeId !== 'ALL' && r.requesterId !== input.employeeId) {
        return false;
      }
      if (input.clientId && input.clientId !== 'ALL' && r.clientId !== input.clientId) {
        return false;
      }
      if (input.folderId && input.folderId !== 'ALL' && r.folderId !== input.folderId) {
        return false;
      }
      if (
        input.departmentId &&
        input.departmentId !== 'ALL' &&
        r.requester.departmentId !== input.departmentId
      ) {
        return false;
      }
      if (input.status && input.status !== 'ALL' && r.status !== input.status) {
        return false;
      }
      if (fromDate && !Number.isNaN(fromDate.getTime()) && r.createdAt < fromDate) {
        return false;
      }
      if (toDate && !Number.isNaN(toDate.getTime()) && r.createdAt > toDate) {
        return false;
      }
      return true;
    })
    .map((row) => {
      const p = permByUserFolder.get(`${row.requesterId}::${row.folderId}`);
      return mapRawRequestToDTO(
        row,
        p
          ? {
              canView: p.canView,
              canUpload: p.canUpload,
              canEdit: p.canEdit,
              canDownload: p.canDownload,
              canDelete: p.canDelete,
              canShare: p.canShare,
            }
          : null
      );
    });

  return {
    stats,
    requests: filtered,
    filters: {
      employees: users
        .filter((u) => !u.role.isAdmin)
        .map((u) => ({ id: u.id, name: u.name, departmentId: u.departmentId })),
      departments: departments.map((d) => ({ id: d.id, name: d.name })),
      clients,
      folders,
    },
    googleConnected: googleConn.connected,
  };
}
