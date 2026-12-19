import { measurePerf } from '@/lib/perf';
import { prisma } from '@/lib/prisma';
import {
  getGoogleDriveIntegrationStatus,
  resolveWorkspaceGoogleConnectionDetails,
} from '../lib/integration';
import type {
  DriveFolderAccessSummaryDTO,
  DriveOverviewDataDTO,
  DriveRecentActivityDTO,
  DriveSecurityWarningDTO,
} from '../types';

const FILE_ACTIVITY_ACTIONS = [
  'CLIENT_CREATED',
  'CLIENT_UPDATED',
  'CLIENT_ARCHIVED',
  'FOLDER_CREATED',
  'FOLDER_RENAMED',
  'FOLDER_MOVED',
  'DOCUMENT_UPLOADED',
  'DOCUMENT_DOWNLOADED',
  'DOCUMENT_DELETED',
  'SHARED_DRIVE_UPDATED',
];

const PERMISSION_CHANGE_ACTIONS = [
  'PERMISSION_GRANTED',
  'PERMISSION_REVOKED',
  'ACCESS_REQUEST_SUBMITTED',
  'ACCESS_REQUEST_APPROVED',
  'ACCESS_REQUEST_REJECTED',
  'ACCESS_REQUEST_CANCELLED',
  'EXTERNAL_SHARING_CHANGED',
];

function mapActivityRow(row: {
  id: string;
  action: string;
  targetLabel: string;
  success: boolean;
  createdAt: Date;
  actor: { name: string; email: string } | null;
  client: { name: string } | null;
}): DriveRecentActivityDTO {
  return {
    id: row.id,
    action: row.action,
    actorName: row.actor?.name ?? 'System',
    actorEmail: row.actor?.email ?? '',
    clientName: row.client?.name ?? null,
    targetLabel: row.targetLabel,
    success: row.success,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Loads live Drive Management metrics, recent activity, security warnings, and
 * folder access summaries directly from PostgreSQL for the specified workspace.
 */
export async function loadDriveOverviewData(
  workspaceId: string
): Promise<DriveOverviewDataDTO> {
  return measurePerf(
    'drive:overview',
    async () => {
      const now = new Date();
  const soonCutoff = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const envFallback = getGoogleDriveIntegrationStatus();
  const [
    conn,
    totalClients,
    totalFolders,
    totalDocuments,
    connectedSharedDrives,
    activeEmployeeRows,
    pendingAccessRequests,
    recentFileRows,
    recentPermRows,
    openFindings,
    folderRows,
  ] = await Promise.all([
    resolveWorkspaceGoogleConnectionDetails(workspaceId),
    prisma.driveClient.count({
      where: { workspaceId, status: 'ACTIVE' },
    }),
    prisma.driveFolder.count({
      where: { workspaceId },
    }),
    prisma.driveDocument.count({
      where: { workspaceId, isArchived: false },
    }),
    prisma.driveSharedDrive.count({
      where: { workspaceId, syncStatus: 'CONNECTED' },
    }),
    prisma.driveFolderPermission.findMany({
      where: {
        workspaceId,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      distinct: ['userId'],
      select: { userId: true },
    }),
    prisma.driveAccessRequest.count({
      where: { workspaceId, status: 'PENDING' },
    }),
    prisma.driveActivityLog.findMany({
      where: { workspaceId, action: { in: FILE_ACTIVITY_ACTIONS } },
      include: {
        actor: { select: { name: true, email: true } },
        client: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 8,
    }),
    prisma.driveActivityLog.findMany({
      where: { workspaceId, action: { in: PERMISSION_CHANGE_ACTIONS } },
      include: {
        actor: { select: { name: true, email: true } },
        client: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 8,
    }),
    prisma.driveSecurityFinding.findMany({
      where: { workspaceId, status: 'OPEN' },
      orderBy: { detectedAt: 'desc' },
      take: 10,
    }),
    prisma.driveFolder.findMany({
      where: { workspaceId },
      include: {
        client: { select: { name: true } },
        documents: { where: { isArchived: false }, select: { id: true } },
        permissions: {
          where: {
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
          select: { userId: true, expiresAt: true },
        },
      },
      orderBy: [{ isSensitive: 'desc' }, { updatedAt: 'desc' }],
      take: 12,
    }),
  ]);

  const integration =
    conn.connected
      ? {
          connected: true,
          mode: (conn.authMethod === 'OAUTH' ? 'OAUTH' : 'SERVICE_ACCOUNT') as
            | 'OAUTH'
            | 'SERVICE_ACCOUNT',
          providerLabel:
            conn.authMethod === 'OAUTH'
              ? 'Google Drive API (OAuth 2.0)'
              : 'Google Drive API (Service Account)',
          notice: envFallback.notice,
        }
      : envFallback;

  const securityWarnings: DriveSecurityWarningDTO[] = openFindings.map((f) => ({
    id: f.id,
    findingType: f.findingType,
    severity: (['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(f.severity)
      ? f.severity
      : 'MEDIUM') as DriveSecurityWarningDTO['severity'],
    resourceLabel: f.resourceLabel,
    description: f.description,
    recommendedAction: f.recommendedAction,
    detectedAt: f.detectedAt.toISOString(),
    source: 'AUDIT_FINDING',
  }));

  const folderAccessSummary: DriveFolderAccessSummaryDTO[] = folderRows.map((folder) => {
    const distinctUsers = new Set(folder.permissions.map((p) => p.userId));
    const expiringSoonCount = folder.permissions.filter(
      (p) => p.expiresAt && p.expiresAt <= soonCutoff
    ).length;

    return {
      folderId: folder.id,
      folderName: folder.name,
      path: folder.path,
      clientName: folder.client.name,
      isSensitive: folder.isSensitive,
      assignedEmployeesCount: distinctUsers.size,
      expiringSoonCount,
      documentCount: folder.documents.length,
    };
  });

  return {
    workspaceId,
    generatedAt: now.toISOString(),
    integration,
    metrics: {
      totalClients,
      totalFolders,
      totalDocuments,
      connectedSharedDrives,
      employeesWithAccess: activeEmployeeRows.length,
      pendingAccessRequests,
    },
    recentFileActivity: recentFileRows.map(mapActivityRow),
    recentPermissionChanges: recentPermRows.map(mapActivityRow),
    securityWarnings,
    folderAccessSummary,
  };
    },
    'dashboard',
    { route: '/admin/drive-management' }
  );
}
