import { prisma } from '@/lib/prisma';
import { buildCsvDocument } from '../utils/csv-export';
import { formatFileSize } from '../utils';
import { classifyAuditActionCategory } from './activity-logs.service';
import { loadPermissionMatrixData } from './matrix.service';
import { parseRequestedCapabilities } from './requests.service';
import type {
  DriveAnalyticsOverviewDTO,
  DriveReportKind,
  DriveReportTableResultDTO,
} from '../types';

export interface DriveReportFilterInput {
  reportKind: DriveReportKind;
  dateFrom?: string;
  dateTo?: string;
  clientId?: string;
  employeeId?: string;
  departmentId?: string;
  folderId?: string;
  fileType?: 'ALL' | 'pdf' | 'word' | 'excel' | 'image';
  activityCategory?:
    | 'ALL'
    | 'FILE_OPERATIONS'
    | 'PERMISSIONS'
    | 'ACCESS_REQUESTS'
    | 'GOOGLE_SYNC'
    | 'SECURITY';
  permissionType?: 'ALL' | 'VIEW' | 'UPLOAD' | 'EDIT' | 'DOWNLOAD' | 'DELETE' | 'SHARE';
  syncStatus?:
    | 'ALL'
    | 'SYNCED'
    | 'PENDING'
    | 'CONFLICT'
    | 'FAILED'
    | 'REMOTE_DELETED'
    | 'LOCAL_ONLY';
}

export async function loadDriveAnalyticsOverview(
  workspaceId: string
): Promise<DriveAnalyticsOverviewDTO> {
  const now = new Date();

  const [
    totalClients,
    totalFolders,
    documents,
    activePermRows,
    pendingAccessRequests,
    totalDownloads,
    totalUploads,
    syncJobs,
    openSecurityFindings,
    activityLogs,
    clients,
  ] = await Promise.all([
    prisma.driveClient.count({ where: { workspaceId, status: 'ACTIVE' } }),
    prisma.driveFolder.count({ where: { workspaceId, isArchived: false } }),
    prisma.driveDocument.findMany({
      where: { workspaceId, isArchived: false },
      select: { clientId: true, sizeBytes: true },
    }),
    prisma.driveFolderPermission.findMany({
      where: {
        workspaceId,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: { userId: true },
    }),
    prisma.driveAccessRequest.count({ where: { workspaceId, status: 'PENDING' } }),
    prisma.driveActivityLog.count({
      where: { workspaceId, action: 'DOCUMENT_DOWNLOADED', success: true },
    }),
    prisma.driveActivityLog.count({
      where: { workspaceId, action: 'DOCUMENT_UPLOADED', success: true },
    }),
    prisma.driveSyncJobLog.findMany({
      where: { workspaceId },
      select: { status: true },
    }),
    prisma.driveSecurityFinding.count({ where: { workspaceId, status: 'OPEN' } }),
    prisma.driveActivityLog.findMany({
      where: { workspaceId },
      include: { actor: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 400,
    }),
    prisma.driveClient.findMany({
      where: { workspaceId },
      select: { id: true, name: true },
    }),
  ]);

  const totalDocuments = documents.length;
  const totalStorageBytes = documents.reduce((sum, d) => sum + d.sizeBytes, 0);
  const storageByClient = new Map<string, number>();
  for (const d of documents) {
    storageByClient.set(d.clientId, (storageByClient.get(d.clientId) ?? 0) + d.sizeBytes);
  }

  const googleSyncTotal = syncJobs.length;
  const googleSyncSuccessCount = syncJobs.filter((j) => j.status === 'SYNCED').length;
  const googleSyncFailedCount = syncJobs.filter((j) => j.status === 'FAILED').length;
  const googleSyncSuccessRate =
    googleSyncTotal > 0 ? Math.round((googleSyncSuccessCount / googleSyncTotal) * 100) : 100;

  const empCounts = new Map<string, { name: string; count: number }>();
  const clientEventCounts = new Map<string, number>();

  for (const log of activityLogs) {
    if (log.actorId && log.actor) {
      const cur = empCounts.get(log.actorId) ?? { name: log.actor.name, count: 0 };
      cur.count += 1;
      empCounts.set(log.actorId, cur);
    }
    if (log.clientId) {
      clientEventCounts.set(log.clientId, (clientEventCounts.get(log.clientId) ?? 0) + 1);
    }
  }

  const clientNameMap = new Map(clients.map((c) => [c.id, c.name]));

  const mostActiveEmployees = Array.from(empCounts.entries())
    .map(([userId, info]) => ({ userId, name: info.name, eventCount: info.count }))
    .sort((a, b) => b.eventCount - a.eventCount)
    .slice(0, 6);

  const mostAccessedClients = clients
    .map((c) => ({
      clientId: c.id,
      clientName: clientNameMap.get(c.id) ?? c.name,
      eventCount: clientEventCounts.get(c.id) ?? 0,
      storageBytes: storageByClient.get(c.id) ?? 0,
    }))
    .sort((a, b) => b.eventCount - a.eventCount || b.storageBytes - a.storageBytes)
    .slice(0, 6);

  return {
    totalClients,
    totalFolders,
    totalDocuments,
    totalActivePermissions: activePermRows.length,
    employeesWithAccess: new Set(activePermRows.map((p) => p.userId)).size,
    pendingAccessRequests,
    totalDownloads,
    totalUploads,
    googleSyncTotal,
    googleSyncSuccessCount,
    googleSyncFailedCount,
    googleSyncSuccessRate,
    totalStorageBytes,
    openSecurityFindings,
    mostActiveEmployees,
    mostAccessedClients,
  };
}

function buildDateWindow(dateFrom?: string, dateTo?: string) {
  const from = dateFrom ? new Date(`${dateFrom}T00:00:00.000Z`) : null;
  const to = dateTo ? new Date(`${dateTo}T23:59:59.999Z`) : null;
  return {
    from: from && !Number.isNaN(from.getTime()) ? from : null,
    to: to && !Number.isNaN(to.getTime()) ? to : null,
  };
}

export async function generateDriveReportData(
  input: DriveReportFilterInput,
  workspaceId: string
): Promise<DriveReportTableResultDTO> {
  const generatedAt = new Date().toISOString();
  const { from, to } = buildDateWindow(input.dateFrom, input.dateTo);
  const clientId = input.clientId && input.clientId !== 'ALL' ? input.clientId : undefined;
  const folderId = input.folderId && input.folderId !== 'ALL' ? input.folderId : undefined;
  const employeeId = input.employeeId && input.employeeId !== 'ALL' ? input.employeeId : undefined;
  const departmentId =
    input.departmentId && input.departmentId !== 'ALL' ? input.departmentId : undefined;

  if (
    input.reportKind === 'EMPLOYEE_ACCESS' ||
    input.reportKind === 'CLIENT_FOLDER_ACCESS'
  ) {
    const matrix = await loadPermissionMatrixData({
      workspaceId,
      viewMode: input.reportKind === 'CLIENT_FOLDER_ACCESS' ? 'client' : 'employee',
      clientId: clientId ?? 'ALL',
      folderId: folderId ?? 'ALL',
      departmentId: departmentId ?? 'ALL',
      permissionType: input.permissionType ?? 'ALL',
      page: 1,
      pageSize: 200,
    });

    const filteredEntries = matrix.entries.filter((e) =>
      employeeId ? e.userId === employeeId : true
    );

    const headers = [
      'Employee',
      'Email',
      'Department',
      'Client',
      'Folder Path',
      'View',
      'Upload',
      'Edit',
      'Download',
      'Delete',
      'Share',
      'Source',
      'Status',
      'Expires At',
    ];
    const rows = filteredEntries.map((e) => [
      e.userName,
      e.userEmail,
      e.departmentName,
      `${e.clientName} (${e.clientCode})`,
      e.folderPath,
      e.effectiveCapabilities.canView ? 'Yes' : 'No',
      e.effectiveCapabilities.canUpload ? 'Yes' : 'No',
      e.effectiveCapabilities.canEdit ? 'Yes' : 'No',
      e.effectiveCapabilities.canDownload ? 'Yes' : 'No',
      e.effectiveCapabilities.canDelete ? 'Yes' : 'No',
      e.effectiveCapabilities.canShare ? 'Yes' : 'No',
      e.source,
      e.status,
      e.expiresAt ? e.expiresAt.slice(0, 10) : 'Permanent',
    ]);

    return {
      reportKind: input.reportKind,
      title:
        input.reportKind === 'EMPLOYEE_ACCESS'
          ? 'Employee Access Report'
          : 'Client Folder Access Report',
      description:
        'Effective folder capabilities evaluated through the centralized ArthoVista authorization engine.',
      generatedAt,
      headers,
      rows,
      totalCount: rows.length,
    };
  }

  if (
    input.reportKind === 'DOCUMENT_ACTIVITY' ||
    input.reportKind === 'PERMISSION_CHANGES'
  ) {
    const logs = await prisma.driveActivityLog.findMany({
      where: {
        workspaceId,
        ...(clientId ? { clientId } : {}),
        ...(folderId ? { folderId } : {}),
        ...(employeeId ? { actorId: employeeId } : {}),
        ...(from || to
          ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
          : {}),
      },
      include: {
        actor: { select: { name: true, email: true, departmentId: true } },
        client: { select: { name: true } },
        folder: { select: { path: true } },
        document: { select: { name: true, mimeType: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 300,
    });

    const filtered = logs.filter((log) => {
      if (departmentId && log.actor?.departmentId !== departmentId) return false;
      const cat = classifyAuditActionCategory(log.action);
      if (input.reportKind === 'PERMISSION_CHANGES' && cat !== 'PERMISSIONS') return false;
      if (input.reportKind === 'DOCUMENT_ACTIVITY' && cat !== 'FILE_OPERATIONS') return false;
      if (input.activityCategory && input.activityCategory !== 'ALL' && cat !== input.activityCategory) {
        return false;
      }
      return true;
    });

    return {
      reportKind: input.reportKind,
      title:
        input.reportKind === 'PERMISSION_CHANGES'
          ? 'Permission Change Report'
          : 'Document Activity Report',
      description: 'Append-only server audit log records filtered by scope and date range.',
      generatedAt,
      headers: ['Timestamp', 'Actor', 'Action', 'Client', 'Folder / Document', 'Summary', 'Outcome'],
      rows: filtered.map((l) => [
        l.createdAt.toISOString(),
        l.actor?.name ?? 'System',
        l.action,
        l.client?.name ?? 'Workspace',
        l.folder?.path ?? l.document?.name ?? '—',
        l.targetLabel,
        l.success ? 'Success' : 'Failed',
      ]),
      totalCount: filtered.length,
    };
  }

  if (input.reportKind === 'ACCESS_REQUESTS') {
    const requests = await prisma.driveAccessRequest.findMany({
      where: {
        workspaceId,
        ...(clientId ? { clientId } : {}),
        ...(folderId ? { folderId } : {}),
        ...(employeeId ? { requesterId: employeeId } : {}),
        ...(from || to
          ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
          : {}),
      },
      include: {
        requester: { select: { name: true, email: true, department: { select: { name: true } }, departmentId: true } },
        client: { select: { name: true } },
        folder: { select: { path: true } },
        reviewedBy: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 300,
    });

    const filtered = requests.filter((r) =>
      departmentId ? r.requester.departmentId === departmentId : true
    );

    return {
      reportKind: input.reportKind,
      title: 'Access Request Report',
      description: 'Submitted access requests, approvals, rejections, and Google Drive sync states.',
      generatedAt,
      headers: [
        'Submitted At',
        'Employee',
        'Department',
        'Client',
        'Folder Path',
        'Capabilities',
        'Status',
        'Reviewer',
        'Google Sync',
      ],
      rows: filtered.map((r) => {
        const caps = parseRequestedCapabilities(r.approvedPermissions || r.requestedPermissions);
        const capLabels = [
          caps.canView && 'VIEW',
          caps.canUpload && 'UPLOAD',
          caps.canEdit && 'EDIT',
          caps.canDownload && 'DOWNLOAD',
          caps.canDelete && 'DELETE',
          caps.canShare && 'SHARE',
        ]
          .filter(Boolean)
          .join(', ');
        return [
          r.createdAt.toISOString(),
          r.requester.name,
          r.requester.department.name,
          r.client.name,
          r.folder.path,
          capLabels,
          r.status,
          r.reviewedBy?.name ?? 'Pending',
          r.googleSyncStatus,
        ];
      }),
      totalCount: filtered.length,
    };
  }

  if (input.reportKind === 'GOOGLE_SYNC') {
    const syncJobs = await prisma.driveSyncJobLog.findMany({
      where: {
        workspaceId,
        ...(clientId ? { clientId } : {}),
        ...(folderId ? { folderId } : {}),
        ...(input.syncStatus && input.syncStatus !== 'ALL' ? { status: input.syncStatus } : {}),
        ...(from || to
          ? { startedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
          : {}),
      },
      orderBy: { startedAt: 'desc' },
      take: 300,
    });

    return {
      reportKind: input.reportKind,
      title: 'Google Drive Sync Report',
      description: 'Synchronization runs across Shared Drives, client folders, documents, and permissions.',
      generatedAt,
      headers: ['Started At', 'Resource Type', 'Resource', 'Operation', 'Direction', 'Status', 'Error Details'],
      rows: syncJobs.map((j) => [
        j.startedAt.toISOString(),
        j.resourceType,
        j.resourceLabel,
        j.operation,
        j.direction,
        j.status,
        j.errorDetails || '—',
      ]),
      totalCount: syncJobs.length,
    };
  }

  if (input.reportKind === 'SECURITY_FINDINGS') {
    const findings = await prisma.driveSecurityFinding.findMany({
      where: {
        workspaceId,
        ...(clientId ? { clientId } : {}),
        ...(folderId ? { folderId } : {}),
        ...(from || to
          ? { detectedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
          : {}),
      },
      include: { resolvedBy: { select: { name: true } } },
      orderBy: { detectedAt: 'desc' },
      take: 300,
    });

    return {
      reportKind: input.reportKind,
      title: 'Security Findings Report',
      description: 'Automated security scans, Google Drive permission drift findings, and remediation trail.',
      generatedAt,
      headers: ['Detected At', 'Finding Type', 'Severity', 'Resource', 'Status', 'Resolved By', 'Description'],
      rows: findings.map((f) => [
        f.detectedAt.toISOString(),
        f.findingType,
        f.severity,
        f.resourceLabel,
        f.status,
        f.resolvedBy?.name ?? 'Open',
        f.description,
      ]),
      totalCount: findings.length,
    };
  }

  // STORAGE_USAGE report
  const docs = await prisma.driveDocument.findMany({
    where: {
      workspaceId,
      isArchived: false,
      ...(clientId ? { clientId } : {}),
      ...(folderId ? { folderId } : {}),
      ...(employeeId ? { uploaderId: employeeId } : {}),
    },
    include: {
      client: { select: { name: true, code: true } },
    },
  });

  const grouped = new Map<
    string,
    { clientName: string; code: string; docCount: number; totalBytes: number; googleCount: number; localCount: number }
  >();

  for (const d of docs) {
    const cur = grouped.get(d.clientId) ?? {
      clientName: d.client.name,
      code: d.client.code,
      docCount: 0,
      totalBytes: 0,
      googleCount: 0,
      localCount: 0,
    };
    cur.docCount += 1;
    cur.totalBytes += d.sizeBytes;
    if (d.storageProvider === 'GOOGLE_DRIVE') cur.googleCount += 1;
    else cur.localCount += 1;
    grouped.set(d.clientId, cur);
  }

  const storageRows = Array.from(grouped.values()).sort(
    (a, b) => b.totalBytes - a.totalBytes
  );

  return {
    reportKind: 'STORAGE_USAGE',
    title: 'Storage Usage Report',
    description: 'Measured private vault and mapped Google Drive storage footprint per client.',
    generatedAt,
    headers: ['Client', 'Code', 'Total Documents', 'Total Size', 'Size (Bytes)', 'Local Vault Docs', 'Google Drive Docs'],
    rows: storageRows.map((s) => [
      s.clientName,
      s.code,
      s.docCount,
      formatFileSize(s.totalBytes),
      s.totalBytes,
      s.localCount,
      s.googleCount,
    ]),
    totalCount: storageRows.length,
  };
}

export function buildDriveReportCsv(report: DriveReportTableResultDTO): string {
  return buildCsvDocument(report.headers, report.rows);
}
