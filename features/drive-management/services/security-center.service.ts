import { resolveDriveWorkspaceId } from '../repositories/drive.repository';
import { prisma } from '@/lib/prisma';
import { recordDriveActivityLog } from '../lib/audit';
import { runPermissionDriftReconciliation } from '../lib/google-drive/sync';
import { resolveWorkspaceGoogleConnectionDetails } from '../lib/integration';
import type {
  DrivePermissionCapabilities,
  DriveSecurityPolicyDTO,
  SecurityCenterDataDTO,
  SecurityFindingExtendedDTO,
} from '../types';

export interface PolicyEvaluationResult {
  allowed: boolean;
  violations: string[];
}

export const DEFAULT_SECURITY_POLICY: DriveSecurityPolicyDTO = {
  allowExternalSharing: false,
  maxPermissionDurationDays: null,
  requireExpiryForSensitive: true,
  restrictDeleteCapability: false,
  restrictShareCapability: true,
  alertUnusualAccess: true,
  repeatedDeniedThreshold: 5,
  updatedAt: null,
};

/**
 * Enforces workspace Drive security rules server-side before saving permission grants
 * or approving employee access requests.
 */
export function validatePermissionAgainstSecurityPolicy(input: {
  policy: DriveSecurityPolicyDTO;
  folderIsSensitive: boolean;
  capabilities: DrivePermissionCapabilities;
  expiresAt: Date | null;
  now?: Date;
}): PolicyEvaluationResult {
  const now = input.now ?? new Date();
  const violations: string[] = [];

  if (input.policy.restrictDeleteCapability && input.capabilities.canDelete) {
    violations.push('Security policy restricts assigning the DELETE capability.');
  }

  if (input.policy.restrictShareCapability && input.capabilities.canShare) {
    violations.push('Security policy restricts assigning the SHARE capability.');
  }

  if (input.policy.requireExpiryForSensitive && input.folderIsSensitive && !input.expiresAt) {
    violations.push('Security policy requires an expiration date for sensitive folders.');
  }

  if (input.policy.maxPermissionDurationDays !== null) {
    const maxAllowedDate = new Date(
      now.getTime() + input.policy.maxPermissionDurationDays * 24 * 60 * 60 * 1000
    );
    if (!input.expiresAt) {
      violations.push(
        `Security policy requires an expiration date within ${input.policy.maxPermissionDurationDays} days.`
      );
    } else if (input.expiresAt.getTime() > maxAllowedDate.getTime() + 60_000) {
      violations.push(
        `Security policy caps maximum grant duration at ${input.policy.maxPermissionDurationDays} days.`
      );
    }
  }

  return {
    allowed: violations.length === 0,
    violations,
  };
}

export async function getWorkspaceSecurityPolicy(
  workspaceId: string
): Promise<DriveSecurityPolicyDTO> {
  const row = await prisma.driveSecurityPolicy.findUnique({
    where: { workspaceId },
  });
  if (!row) return { ...DEFAULT_SECURITY_POLICY };
  return {
    allowExternalSharing: row.allowExternalSharing,
    maxPermissionDurationDays: row.maxPermissionDurationDays,
    requireExpiryForSensitive: row.requireExpiryForSensitive,
    restrictDeleteCapability: row.restrictDeleteCapability,
    restrictShareCapability: row.restrictShareCapability,
    alertUnusualAccess: row.alertUnusualAccess,
    repeatedDeniedThreshold: row.repeatedDeniedThreshold,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface LocalSecurityCandidate {
  findingType: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  resourceType: string;
  resourceId: string;
  resourceLabel: string;
  clientId?: string | null;
  folderId?: string | null;
  affectedUserId?: string | null;
  googleResourceId?: string | null;
  description: string;
  recommendedAction: string;
}

/**
 * Pure automated local governance analyzer complementing Phase 5 Google permission drift checks.
 */
export function evaluateLocalSecurityCandidates(input: {
  googleConnected: boolean;
  folders: Array<{
    id: string;
    clientId: string;
    path: string;
    googleFolderId: string | null;
    isSensitive: boolean;
  }>;
  documents: Array<{
    id: string;
    clientId: string;
    folderId: string;
    name: string;
    googleFileId: string | null;
    syncStatus: string;
  }>;
  activeGrants: Array<{
    userId: string;
    userName: string;
    folderId: string;
    canDelete: boolean;
    canShare: boolean;
    folderIsSensitive: boolean;
  }>;
  recentDeniedEvents: Array<{
    actorId: string | null;
    actorName: string;
    folderId: string | null;
  }>;
  policy: DriveSecurityPolicyDTO;
}): LocalSecurityCandidate[] {
  const candidates: LocalSecurityCandidate[] = [];

  // 1. Unmapped Google Drive folders when integration is active or Workspace uses hybrid mapping
  const anyMappedFolder = input.folders.some((f) => Boolean(f.googleFolderId));
  if (input.googleConnected || anyMappedFolder) {
    for (const folder of input.folders) {
      if (!folder.googleFolderId) {
        candidates.push({
          findingType: 'UNMAPPED_GOOGLE_FOLDER',
          severity: folder.isSensitive ? 'MEDIUM' : 'LOW',
          resourceType: 'FOLDER',
          resourceId: folder.id,
          resourceLabel: folder.path,
          clientId: folder.clientId,
          folderId: folder.id,
          description: `Folder '${folder.path}' has no mapped Google Drive folder ID while workspace mapping is active.`,
          recommendedAction: 'Link to a Google Shared Drive folder or create a mapped remote folder.',
        });
      }
    }
  }

  // 2. Orphaned document mappings
  for (const doc of input.documents) {
    if (doc.syncStatus === 'REMOTE_DELETED' || doc.syncStatus === 'FAILED') {
      candidates.push({
        findingType: 'ORPHANED_DOCUMENT_MAPPING',
        severity: 'MEDIUM',
        resourceType: 'DOCUMENT',
        resourceId: doc.id,
        resourceLabel: doc.name,
        clientId: doc.clientId,
        folderId: doc.folderId,
        googleResourceId: doc.googleFileId,
        description: `Document '${doc.name}' has sync state '${doc.syncStatus}' indicating missing or unlinked remote resource.`,
        recommendedAction: 'Open Conflict Resolution in Shared Drives to re-link or mark local-only.',
      });
    }
  }

  // 3. Employees with excessive access (>= 8 active folders or elevated Delete+Share across >= 3 sensitive folders)
  const grantSummaryByUser = new Map<
    string,
    { name: string; count: number; sensitiveElevated: number }
  >();
  for (const grant of input.activeGrants) {
    const cur = grantSummaryByUser.get(grant.userId) ?? {
      name: grant.userName,
      count: 0,
      sensitiveElevated: 0,
    };
    cur.count += 1;
    if (grant.folderIsSensitive && (grant.canDelete || grant.canShare)) {
      cur.sensitiveElevated += 1;
    }
    grantSummaryByUser.set(grant.userId, cur);
  }

  for (const [userId, summary] of grantSummaryByUser.entries()) {
    if (summary.count >= 8 || summary.sensitiveElevated >= 3) {
      candidates.push({
        findingType: 'EXCESSIVE_ACCESS',
        severity: summary.sensitiveElevated >= 3 ? 'HIGH' : 'MEDIUM',
        resourceType: 'EMPLOYEE',
        resourceId: userId,
        resourceLabel: `${summary.name} (${summary.count} grants)`,
        affectedUserId: userId,
        description: `${summary.name} holds ${summary.count} active folder grants (${summary.sensitiveElevated} sensitive with Delete/Share).`,
        recommendedAction: 'Review employee scope in Team Access and remove unused grants.',
      });
    }
  }

  // 4. Suspicious repeated denied-access attempts
  if (input.policy.alertUnusualAccess) {
    const deniedCounts = new Map<string, { name: string; count: number; folderId: string | null }>();
    for (const evt of input.recentDeniedEvents) {
      if (!evt.actorId) continue;
      const cur = deniedCounts.get(evt.actorId) ?? {
        name: evt.actorName,
        count: 0,
        folderId: evt.folderId,
      };
      cur.count += 1;
      deniedCounts.set(evt.actorId, cur);
    }

    for (const [actorId, stats] of deniedCounts.entries()) {
      if (stats.count >= input.policy.repeatedDeniedThreshold) {
        candidates.push({
          findingType: 'REPEATED_DENIED_ACCESS',
          severity: 'HIGH',
          resourceType: 'EMPLOYEE',
          resourceId: actorId,
          resourceLabel: `${stats.name} (${stats.count} denied events)`,
          affectedUserId: actorId,
          folderId: stats.folderId,
          description: `${stats.name} triggered ${stats.count} access-denied / unauthorized events within 24 hours (threshold: ${input.policy.repeatedDeniedThreshold}).`,
          recommendedAction: 'Inspect Activity Logs and verify whether employee needs formal access or session review.',
        });
      }
    }
  }

  return candidates;
}

export async function runComprehensiveSecurityScan(input: {
  workspaceId?: string;
  actorId: string;
}): Promise<{
  checkedLocalFolders: number;
  checkedGoogleFolders: number;
  newFindingsCount: number;
  googleSkipped: boolean;
}> {
  const workspaceId = resolveDriveWorkspaceId(input.workspaceId);
  const now = new Date();
  const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const [conn, policy, folders, documents, grants, deniedLogs] = await Promise.all([
    resolveWorkspaceGoogleConnectionDetails(workspaceId),
    getWorkspaceSecurityPolicy(workspaceId),
    prisma.driveFolder.findMany({
      where: { workspaceId, isArchived: false },
      select: { id: true, clientId: true, path: true, googleFolderId: true, isSensitive: true },
    }),
    prisma.driveDocument.findMany({
      where: { workspaceId, isArchived: false },
      select: { id: true, clientId: true, folderId: true, name: true, googleFileId: true, syncStatus: true },
    }),
    prisma.driveFolderPermission.findMany({
      where: {
        workspaceId,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      include: {
        user: { select: { name: true } },
        folder: { select: { isSensitive: true } },
      },
    }),
    prisma.driveActivityLog.findMany({
      where: {
        workspaceId,
        action: { in: ['ACCESS_DENIED', 'UNAUTHORIZED_ACCESS_ATTEMPT'] },
        createdAt: { gte: since24h },
      },
      include: { actor: { select: { name: true } } },
    }),
  ]);

  const localCandidates = evaluateLocalSecurityCandidates({
    googleConnected: conn.connected,
    folders,
    documents,
    activeGrants: grants.map((g) => ({
      userId: g.userId,
      userName: g.user.name,
      folderId: g.folderId,
      canDelete: g.canDelete,
      canShare: g.canShare,
      folderIsSensitive: g.folder.isSensitive,
    })),
    recentDeniedEvents: deniedLogs.map((l) => ({
      actorId: l.actorId,
      actorName: l.actor?.name ?? 'Unknown',
      folderId: l.folderId,
    })),
    policy,
  });

  const existingOpen = await prisma.driveSecurityFinding.findMany({
    where: { workspaceId, status: 'OPEN' },
    select: { findingType: true, resourceId: true },
  });
  const openKeys = new Set(
    existingOpen.map((f) => `${f.findingType}::${f.resourceId}`)
  );
  const toCreate = localCandidates.filter(
    (cand) => !openKeys.has(`${cand.findingType}::${cand.resourceId}`)
  );

  let newFindingsCount = 0;
  if (toCreate.length > 0) {
    const inserted = await prisma.driveSecurityFinding.createMany({
      data: toCreate.map((cand) => ({
        workspaceId,
        findingType: cand.findingType,
        severity: cand.severity,
        resourceType: cand.resourceType,
        resourceId: cand.resourceId,
        resourceLabel: cand.resourceLabel,
        clientId: cand.clientId ?? null,
        folderId: cand.folderId ?? null,
        affectedUserId: cand.affectedUserId ?? null,
        googleResourceId: cand.googleResourceId ?? null,
        description: cand.description,
        recommendedAction: cand.recommendedAction,
        status: 'OPEN',
      })),
    });
    newFindingsCount = inserted.count;
  }

  let checkedGoogleFolders = 0;
  let googleSkipped = !conn.connected;
  if (conn.connected) {
    try {
      const drift = await runPermissionDriftReconciliation({
        workspaceId,
        actorId: input.actorId,
      });
      checkedGoogleFolders = drift.checkedFolders;
      newFindingsCount += drift.findingsCreatedOrUpdated;
    } catch {
      googleSkipped = true;
    }
  }

  await recordDriveActivityLog({
    workspaceId,
    actorId: input.actorId,
    action: 'SECURITY_SCAN_RUN',
    targetLabel: `Security Center scan (${folders.length} folders checked, ${newFindingsCount} new findings)`,
    metadata: { checkedLocalFolders: folders.length, checkedGoogleFolders, newFindingsCount },
  });

  return {
    checkedLocalFolders: folders.length,
    checkedGoogleFolders,
    newFindingsCount,
    googleSkipped,
  };
}

export async function loadSecurityCenterData(
  workspaceId: string
): Promise<SecurityCenterDataDTO> {
  const [connection, policy, findingRows, securityEvents, users, clients, folders] =
    await Promise.all([
      resolveWorkspaceGoogleConnectionDetails(workspaceId),
      getWorkspaceSecurityPolicy(workspaceId),
      prisma.driveSecurityFinding.findMany({
        where: { workspaceId },
        include: { resolvedBy: { select: { name: true } } },
        orderBy: [{ status: 'asc' }, { detectedAt: 'desc' }],
        take: 250,
      }),
      prisma.driveActivityLog.findMany({
        where: {
          workspaceId,
          OR: [
            { success: false },
            {
              action: {
                in: [
                  'ACCESS_DENIED',
                  'UNAUTHORIZED_ACCESS_ATTEMPT',
                  'SECURITY_SCAN_RUN',
                  'SECURITY_REMEDIATED',
                  'EXTERNAL_SHARING_CHANGED',
                ],
              },
            },
          ],
        },
        include: { actor: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      prisma.user.findMany({
        include: { role: { select: { isAdmin: true } } },
        orderBy: { name: 'asc' },
      }),
      prisma.driveClient.findMany({
        where: { workspaceId },
        select: { id: true, name: true },
      }),
      prisma.driveFolder.findMany({
        where: { workspaceId },
        select: { id: true, path: true },
      }),
    ]);

  const userNameMap = new Map(users.map((u) => [u.id, u.name]));
  const clientNameMap = new Map(clients.map((c) => [c.id, c.name]));
  const folderPathMap = new Map(folders.map((f) => [f.id, f.path]));

  const findings: SecurityFindingExtendedDTO[] = findingRows.map((f) => ({
    id: f.id,
    findingType: f.findingType,
    severity: f.severity as SecurityFindingExtendedDTO['severity'],
    resourceType: f.resourceType,
    resourceId: f.resourceId,
    resourceLabel: f.resourceLabel,
    clientId: f.clientId,
    clientName: f.clientId ? clientNameMap.get(f.clientId) ?? null : null,
    folderId: f.folderId,
    folderPath: f.folderId ? folderPathMap.get(f.folderId) ?? null : null,
    affectedUserId: f.affectedUserId,
    affectedUserName: f.affectedUserId ? userNameMap.get(f.affectedUserId) ?? null : null,
    googleResourceId: f.googleResourceId,
    assignedToId: f.assignedToId,
    assignedToName: f.assignedToId ? userNameMap.get(f.assignedToId) ?? null : null,
    description: f.description,
    recommendedAction: f.recommendedAction,
    investigationNotes: f.investigationNotes,
    dismissReason: f.dismissReason,
    status: f.status as SecurityFindingExtendedDTO['status'],
    detectedAt: f.detectedAt.toISOString(),
    resolvedAt: f.resolvedAt ? f.resolvedAt.toISOString() : null,
    resolvedByName: f.resolvedBy?.name ?? null,
  }));

  const openItems = findings.filter((f) => f.status === 'OPEN');
  const criticalOpen = openItems.filter((f) => f.severity === 'CRITICAL').length;
  const highOpen = openItems.filter((f) => f.severity === 'HIGH').length;
  const mediumOpen = openItems.filter((f) => f.severity === 'MEDIUM').length;
  const lowOpen = openItems.filter((f) => f.severity === 'LOW').length;

  // Build 7-day trend buckets from actual detectedAt / resolvedAt records
  const trendMap = new Map<string, { openedCount: number; resolvedCount: number }>();
  const today = new Date();
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(today.getTime() - i * 86400_000).toISOString().slice(0, 10);
    trendMap.set(d, { openedCount: 0, resolvedCount: 0 });
  }
  for (const f of findings) {
    const detKey = f.detectedAt.slice(0, 10);
    const detBucket = trendMap.get(detKey);
    if (detBucket) detBucket.openedCount += 1;
    if (f.resolvedAt) {
      const resKey = f.resolvedAt.slice(0, 10);
      const resBucket = trendMap.get(resKey);
      if (resBucket) resBucket.resolvedCount += 1;
    }
  }

  return {
    connection,
    summary: {
      totalFindings: findings.length,
      criticalOpen,
      highOpen,
      mediumOpen,
      lowOpen,
      openCount: openItems.length,
      resolvedCount: findings.filter((f) => f.status === 'RESOLVED').length,
      dismissedCount: findings.filter((f) => f.status === 'DISMISSED').length,
    },
    riskDistribution: [
      { label: 'Critical', count: criticalOpen, severity: 'CRITICAL' },
      { label: 'High', count: highOpen, severity: 'HIGH' },
      { label: 'Medium', count: mediumOpen, severity: 'MEDIUM' },
      { label: 'Low', count: lowOpen, severity: 'LOW' },
    ],
    trendBuckets: Array.from(trendMap.entries()).map(([dateLabel, counts]) => ({
      dateLabel,
      ...counts,
    })),
    findings,
    recentSecurityEvents: securityEvents.map((evt) => ({
      id: evt.id,
      action: evt.action,
      actorName: evt.actor?.name ?? 'System',
      targetLabel: evt.targetLabel,
      success: evt.success,
      createdAt: evt.createdAt.toISOString(),
    })),
    policy,
    admins: users
      .filter((u) => u.role.isAdmin)
      .map((u) => ({ id: u.id, name: u.name })),
  };
}
