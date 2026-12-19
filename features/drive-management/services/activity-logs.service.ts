import { resolveDriveWorkspaceId } from '../repositories/drive.repository';
import { prisma } from '@/lib/prisma';
import { sanitizeDriveMetadata } from '../lib/audit';
import { buildCsvDocument } from '../utils/csv-export';
import type {
  DriveActivityCategory,
  DriveActivityLogRowDTO,
  DriveActivityLogsPageDataDTO,
  DriveActivityLogStatsDTO,
} from '../types';

export interface ActivityLogsFilterInput {
  workspaceId?: string;
  search?: string;
  employeeId?: string;
  action?: string;
  category?: DriveActivityCategory;
  clientId?: string;
  folderId?: string;
  outcome?: 'ALL' | 'SUCCESS' | 'FAILED';
  dateFrom?: string;
  dateTo?: string;
  sortOrder?: 'newest' | 'oldest';
  page?: number;
  pageSize?: number;
}

export function classifyAuditActionCategory(
  action: string
): Exclude<DriveActivityCategory, 'ALL'> {
  if (
    action.includes('PERMISSION') ||
    action === 'EXTERNAL_SHARING_CHANGED'
  ) {
    return 'PERMISSIONS';
  }
  if (action.startsWith('ACCESS_REQUEST_')) {
    return 'ACCESS_REQUESTS';
  }
  if (
    action === 'SHARED_DRIVE_UPDATED' ||
    action.startsWith('GOOGLE_SYNC_')
  ) {
    return 'GOOGLE_SYNC';
  }
  if (
    action === 'ACCESS_DENIED' ||
    action === 'UNAUTHORIZED_ACCESS_ATTEMPT' ||
    action.startsWith('SECURITY_')
  ) {
    return 'SECURITY';
  }
  return 'FILE_OPERATIONS';
}

function parseSanitizedMetadata(rawJson: string): Record<string, unknown> {
  if (!rawJson) return {};
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    return sanitizeDriveMetadata(parsed);
  } catch {
    return {};
  }
}

export function filterAndPaginateActivityLogs(
  rows: DriveActivityLogRowDTO[],
  filters: ActivityLogsFilterInput
): {
  stats: DriveActivityLogStatsDTO;
  matched: DriveActivityLogRowDTO[];
  paged: DriveActivityLogRowDTO[];
  total: number;
  page: number;
  pageSize: number;
} {
  const stats: DriveActivityLogStatsDTO = {
    totalEvents: rows.length,
    successfulActions: rows.filter((r) => r.success).length,
    failedActions: rows.filter((r) => !r.success).length,
    accessDeniedEvents: rows.filter(
      (r) =>
        r.action === 'ACCESS_DENIED' ||
        r.action === 'UNAUTHORIZED_ACCESS_ATTEMPT'
    ).length,
    permissionChanges: rows.filter((r) => r.category === 'PERMISSIONS').length,
  };

  const search = (filters.search ?? '').trim().toLowerCase();
  const employeeId = filters.employeeId ?? 'ALL';
  const action = filters.action ?? 'ALL';
  const category = filters.category ?? 'ALL';
  const clientId = filters.clientId ?? 'ALL';
  const folderId = filters.folderId ?? 'ALL';
  const outcome = filters.outcome ?? 'ALL';
  const sortOrder = filters.sortOrder ?? 'newest';
  const fromDate = filters.dateFrom ? new Date(`${filters.dateFrom}T00:00:00.000Z`) : null;
  const toDate = filters.dateTo ? new Date(`${filters.dateTo}T23:59:59.999Z`) : null;

  const matched = rows.filter((row) => {
    if (employeeId !== 'ALL' && row.actorId !== employeeId) return false;
    if (action !== 'ALL' && row.action !== action) return false;
    if (category !== 'ALL' && row.category !== category) return false;
    if (clientId !== 'ALL' && row.clientId !== clientId) return false;
    if (folderId !== 'ALL' && row.folderId !== folderId) return false;
    if (outcome === 'SUCCESS' && !row.success) return false;
    if (outcome === 'FAILED' && row.success) return false;

    const ts = new Date(row.createdAt);
    if (fromDate && !Number.isNaN(fromDate.getTime()) && ts < fromDate) return false;
    if (toDate && !Number.isNaN(toDate.getTime()) && ts > toDate) return false;

    if (search) {
      const hay = [
        row.actorName,
        row.actorEmail,
        row.affectedUserName ?? '',
        row.action,
        row.clientName ?? '',
        row.folderPath ?? '',
        row.documentName ?? '',
        row.targetLabel,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(search)) return false;
    }

    return true;
  });

  matched.sort((a, b) =>
    sortOrder === 'oldest'
      ? a.createdAt.localeCompare(b.createdAt)
      : b.createdAt.localeCompare(a.createdAt)
  );

  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.max(5, Math.min(200, filters.pageSize ?? 25));
  const start = (page - 1) * pageSize;

  return {
    stats,
    matched,
    paged: matched.slice(start, start + pageSize),
    total: matched.length,
    page,
    pageSize,
  };
}

export function buildActivityLogsCsv(logs: DriveActivityLogRowDTO[]): string {
  const headers = [
    'Event ID',
    'Timestamp',
    'Actor',
    'Actor Email',
    'Affected Employee',
    'Action',
    'Category',
    'Outcome',
    'Client',
    'Folder Path',
    'Document',
    'Target Summary',
    'IP Address',
    'User Agent',
  ];

  const rows = logs.map((log) => [
    log.id,
    log.createdAt,
    log.actorName,
    log.actorEmail,
    log.affectedUserName ?? '',
    log.action,
    log.category,
    log.success ? 'Success' : 'Failed',
    log.clientName ?? '',
    log.folderPath ?? '',
    log.documentName ?? '',
    log.targetLabel,
    log.ipAddress,
    log.userAgent,
  ]);

  return buildCsvDocument(headers, rows);
}

export async function loadAdminActivityLogsData(
  filters: ActivityLogsFilterInput
): Promise<{
  pageData: DriveActivityLogsPageDataDTO;
  allMatched: DriveActivityLogRowDTO[];
}> {
  const workspaceId = resolveDriveWorkspaceId(filters.workspaceId);

  const [rawLogs, users, clients, folders] = await Promise.all([
    prisma.driveActivityLog.findMany({
      where: { workspaceId },
      include: {
        actor: { select: { id: true, name: true, email: true } },
        client: { select: { id: true, name: true } },
        folder: { select: { id: true, path: true } },
        document: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 1000,
    }),
    prisma.user.findMany({
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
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
  ]);

  const dtoRows: DriveActivityLogRowDTO[] = rawLogs.map((log) => {
    const metadata = parseSanitizedMetadata(log.metadata);
    const affectedUserName =
      typeof metadata.affectedUserName === 'string'
        ? metadata.affectedUserName
        : typeof metadata.targetUserName === 'string'
          ? metadata.targetUserName
          : null;

    return {
      id: log.id,
      actorId: log.actorId,
      actorName: log.actor?.name ?? 'System',
      actorEmail: log.actor?.email ?? '',
      affectedUserName,
      action: log.action,
      category: classifyAuditActionCategory(log.action),
      clientId: log.clientId,
      clientName: log.client?.name ?? null,
      folderId: log.folderId,
      folderPath: log.folder?.path ?? null,
      documentId: log.documentId,
      documentName: log.document?.name ?? null,
      targetLabel: log.targetLabel,
      ipAddress: log.ipAddress,
      userAgent: log.userAgent,
      success: log.success,
      metadata,
      createdAt: log.createdAt.toISOString(),
    };
  });

  const evaluated = filterAndPaginateActivityLogs(dtoRows, filters);
  const actions = Array.from(new Set(dtoRows.map((r) => r.action))).sort((a, b) =>
    a.localeCompare(b)
  );

  return {
    pageData: {
      stats: evaluated.stats,
      logs: evaluated.paged,
      total: evaluated.total,
      page: evaluated.page,
      pageSize: evaluated.pageSize,
      filters: {
        employees: users,
        clients,
        folders,
        actions,
      },
    },
    allMatched: evaluated.matched,
  };
}
