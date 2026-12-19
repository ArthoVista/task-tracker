import { resolveDriveWorkspaceId } from '../repositories/drive.repository';
import { prisma } from '@/lib/prisma';
import { evaluateEffectiveFolderPermission } from './authorization.service';
import type {
  MatrixClientInput,
  MatrixEmployeeInput,
  MatrixFolderInput,
  MatrixGrantInput,
} from './matrix.service';
import type {
  EmployeeAccessDetailsDTO,
  MatrixPermissionCapabilityKey,
  PermissionMatrixFilterOptionsDTO,
  TeamAccessAnalyticsDTO,
  TeamAccessMemberRowDTO,
  TeamAccessResultDTO,
  TeamAccessStatsDTO,
  TeamMemberAccessStatus,
} from '../types';

export interface TeamAccessFilterInput {
  workspaceId?: string;
  search?: string;
  departmentId?: string;
  roleName?: string;
  accessStatus?: TeamMemberAccessStatus | 'ALL';
  clientId?: string;
  permissionType?: MatrixPermissionCapabilityKey | 'ALL';
}

export interface TeamEmployeeRecord extends MatrixEmployeeInput {
  initials: string;
  avatarColor: string;
}

const CAPABILITY_FLAG: Record<
  MatrixPermissionCapabilityKey,
  'canView' | 'canUpload' | 'canEdit' | 'canDownload' | 'canDelete' | 'canShare'
> = {
  VIEW: 'canView',
  UPLOAD: 'canUpload',
  EDIT: 'canEdit',
  DOWNLOAD: 'canDownload',
  DELETE: 'canDelete',
  SHARE: 'canShare',
};

/**
 * Pure deterministic builder for Team Access Directory, Summary Cards, and Neutral Access Analytics.
 */
export function buildTeamAccessSummary(input: {
  employees: TeamEmployeeRecord[];
  clients: MatrixClientInput[];
  folders: MatrixFolderInput[];
  grants: MatrixGrantInput[];
  latestActivityByUser?: Map<string, Date>;
  filters: TeamAccessFilterInput;
  now?: Date;
}): {
  stats: TeamAccessStatsDTO;
  members: TeamAccessMemberRowDTO[];
  analytics: TeamAccessAnalyticsDTO;
} {
  const now = input.now ?? new Date();
  const soonCutoff = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const recentRevokeCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const nonAdminEmployees = input.employees.filter((e) => !e.isAdmin && e.systemRole !== 'ADMIN');
  const clientMap = new Map(input.clients.map((c) => [c.id, c]));
  const activeFolders = input.folders.filter((f) => !f.isArchived);
  const folderMap = new Map(activeFolders.map((f) => [f.id, f]));
  const parentMap = new Map(
    activeFolders.map((f) => [f.id, { parentId: f.parentId, path: f.path }])
  );

  const grantsByUser = new Map<string, MatrixGrantInput[]>();
  for (const grant of input.grants) {
    if (!folderMap.has(grant.folderId)) continue;
    const arr = grantsByUser.get(grant.userId) ?? [];
    arr.push(grant);
    grantsByUser.set(grant.userId, arr);
  }

  let totalActiveAssignments = 0;
  let totalExpiringSoon = 0;
  let totalRecentlyRevoked = 0;

  for (const grant of input.grants) {
    if (!folderMap.has(grant.folderId)) continue;
    if (grant.revokedAt) {
      if (grant.revokedAt >= recentRevokeCutoff) {
        totalRecentlyRevoked += 1;
      }
      continue;
    }
    if (!grant.expiresAt || grant.expiresAt > now) {
      totalActiveAssignments += 1;
      if (grant.expiresAt && grant.expiresAt <= soonCutoff) {
        totalExpiringSoon += 1;
      }
    }
  }

  const allMemberRows: TeamAccessMemberRowDTO[] = [];
  const folderCoverageCounts = new Map<string, number>();

  const topAssignedCandidates: TeamAccessAnalyticsDTO['topAssignedEmployees'] = [];
  const sensitiveCandidates: TeamAccessAnalyticsDTO['sensitiveFolderAccess'] = [];
  const expiringCandidates: TeamAccessAnalyticsDTO['expiringAccessEmployees'] = [];
  const unassignedCandidates: TeamAccessAnalyticsDTO['unassignedEmployees'] = [];
  const broadCapabilityCandidates: TeamAccessAnalyticsDTO['broadCapabilityEmployees'] = [];

  for (const emp of nonAdminEmployees) {
    const userGrants = grantsByUser.get(emp.id) ?? [];
    const activeDirectGrants = userGrants.filter(
      (g) => !g.revokedAt && (!g.expiresAt || g.expiresAt > now)
    );
    const hasRevokedOrExpired = userGrants.some(
      (g) => Boolean(g.revokedAt) || Boolean(g.expiresAt && g.expiresAt <= now)
    );

    const assignedClientIds = new Set<string>();
    const assignedFolderIds = new Set<string>();
    let sensitiveFoldersCount = 0;
    let canDeleteCount = 0;
    let canShareCount = 0;
    let expiringSoonCount = 0;
    let earliestExpiry: Date | null = null;
    let lastGrantAccess: Date | null = input.latestActivityByUser?.get(emp.id) ?? null;

    for (const grant of activeDirectGrants) {
      if (grant.expiresAt && grant.expiresAt <= soonCutoff) {
        expiringSoonCount += 1;
        if (!earliestExpiry || grant.expiresAt < earliestExpiry) {
          earliestExpiry = grant.expiresAt;
        }
      }
      if (grant.lastAccessedAt && (!lastGrantAccess || grant.lastAccessedAt > lastGrantAccess)) {
        lastGrantAccess = grant.lastAccessedAt;
      }
    }

    const evaluatable = userGrants.map((g) => ({
      folderId: g.folderId,
      folderPath: folderMap.get(g.folderId)?.path,
      inheritChildren: g.inheritChildren,
      isOverride: g.isOverride,
      canView: g.canView,
      canUpload: g.canUpload,
      canEdit: g.canEdit,
      canDownload: g.canDownload,
      canDelete: g.canDelete,
      canShare: g.canShare,
      expiresAt: g.expiresAt,
      revokedAt: g.revokedAt,
    }));

    // Track per-capability satisfaction for filter matching
    const activeCapabilitiesSet = new Set<MatrixPermissionCapabilityKey>();

    for (const folder of activeFolders) {
      const effective = evaluateEffectiveFolderPermission({
        user: { id: emp.id, isAdmin: emp.isAdmin, roleName: emp.systemRole },
        targetFolderId: folder.id,
        targetWorkspaceId: folder.workspaceId,
        userWorkspaceId: resolveDriveWorkspaceId(input.filters.workspaceId),
        parentMap,
        grants: evaluatable,
        now,
      });

      if (effective.status === 'ACTIVE') {
        assignedFolderIds.add(folder.id);
        assignedClientIds.add(folder.clientId);
        folderCoverageCounts.set(folder.id, (folderCoverageCounts.get(folder.id) ?? 0) + 1);
        if (folder.isSensitive) sensitiveFoldersCount += 1;
        if (effective.canDelete) canDeleteCount += 1;
        if (effective.canShare) canShareCount += 1;
        if (effective.canView) activeCapabilitiesSet.add('VIEW');
        if (effective.canUpload) activeCapabilitiesSet.add('UPLOAD');
        if (effective.canEdit) activeCapabilitiesSet.add('EDIT');
        if (effective.canDownload) activeCapabilitiesSet.add('DOWNLOAD');
        if (effective.canDelete) activeCapabilitiesSet.add('DELETE');
        if (effective.canShare) activeCapabilitiesSet.add('SHARE');
      }
    }

    let accessStatus: TeamMemberAccessStatus = 'NO_ACCESS';
    if (assignedFolderIds.size > 0) {
      accessStatus = expiringSoonCount > 0 ? 'EXPIRING_SOON' : 'ACTIVE';
    } else if (hasRevokedOrExpired) {
      accessStatus = 'REVOKED_ONLY';
    }

    const clientNames = Array.from(assignedClientIds)
      .map((cid) => clientMap.get(cid)?.name)
      .filter((name): name is string => Boolean(name))
      .sort((a, b) => a.localeCompare(b));

    const hasBroadCapabilities = canDeleteCount > 0 || canShareCount > 0;

    const row: TeamAccessMemberRowDTO & {
      _clientIds: Set<string>;
      _capabilities: Set<MatrixPermissionCapabilityKey>;
    } = {
      userId: emp.id,
      name: emp.name,
      email: emp.email,
      initials: emp.initials,
      avatarColor: emp.avatarColor,
      roleTitle: emp.roleTitle,
      systemRole: emp.systemRole,
      departmentId: emp.departmentId,
      departmentName: emp.departmentName,
      employeeStatus: emp.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
      assignedClientsCount: assignedClientIds.size,
      assignedClientNames: clientNames,
      assignedFoldersCount: assignedFolderIds.size,
      activePermissionsCount: activeDirectGrants.length,
      expiringSoonCount,
      hasSensitiveAccess: sensitiveFoldersCount > 0,
      hasBroadCapabilities,
      accessStatus,
      lastActivityAt: lastGrantAccess ? lastGrantAccess.toISOString() : null,
      _clientIds: assignedClientIds,
      _capabilities: activeCapabilitiesSet,
    };

    allMemberRows.push(row);

    if (assignedFolderIds.size > 0) {
      topAssignedCandidates.push({
        userId: emp.id,
        name: emp.name,
        departmentName: emp.departmentName,
        assignedFoldersCount: assignedFolderIds.size,
        label: assignedFolderIds.size >= 5 ? 'Broad Access' : 'Assigned',
      });
    } else {
      unassignedCandidates.push({
        userId: emp.id,
        name: emp.name,
        departmentName: emp.departmentName,
        systemRole: emp.systemRole,
      });
    }

    if (sensitiveFoldersCount > 0) {
      sensitiveCandidates.push({
        userId: emp.id,
        name: emp.name,
        departmentName: emp.departmentName,
        sensitiveFoldersCount,
      });
    }

    if (expiringSoonCount > 0 && earliestExpiry) {
      expiringCandidates.push({
        userId: emp.id,
        name: emp.name,
        expiringCount: expiringSoonCount,
        earliestExpiry: earliestExpiry.toISOString(),
      });
    }

    if (hasBroadCapabilities) {
      broadCapabilityCandidates.push({
        userId: emp.id,
        name: emp.name,
        departmentName: emp.departmentName,
        canDeleteCount,
        canShareCount,
        label: canDeleteCount > 0 && canShareCount > 0 ? 'Elevated Capabilities' : 'Review Recommended',
      });
    }
  }

  const membersWithAccessCount = allMemberRows.filter((m) => m.assignedFoldersCount > 0).length;
  const stats: TeamAccessStatsDTO = {
    totalTeamMembers: nonAdminEmployees.length,
    membersWithAccess: membersWithAccessCount,
    membersWithoutAccess: nonAdminEmployees.length - membersWithAccessCount,
    activeAssignments: totalActiveAssignments,
    expiringSoon: totalExpiringSoon,
    recentlyRevoked: totalRecentlyRevoked,
  };

  // Apply user filters
  const search = (input.filters.search ?? '').trim().toLowerCase();
  const departmentId = input.filters.departmentId ?? 'ALL';
  const roleName = input.filters.roleName ?? 'ALL';
  const accessStatusFilter = input.filters.accessStatus ?? 'ALL';
  const clientIdFilter = input.filters.clientId ?? 'ALL';
  const permissionTypeFilter = input.filters.permissionType ?? 'ALL';

  const filteredMembers = allMemberRows
    .filter((row) => {
      const ext = row as TeamAccessMemberRowDTO & {
        _clientIds: Set<string>;
        _capabilities: Set<MatrixPermissionCapabilityKey>;
      };
      if (search && !`${row.name} ${row.email} ${row.roleTitle} ${row.departmentName}`.toLowerCase().includes(search)) {
        return false;
      }
      if (departmentId !== 'ALL' && row.departmentId !== departmentId) return false;
      if (roleName !== 'ALL' && row.systemRole !== roleName) return false;
      if (accessStatusFilter !== 'ALL' && row.accessStatus !== accessStatusFilter) return false;
      if (clientIdFilter !== 'ALL' && !ext._clientIds.has(clientIdFilter)) return false;
      if (permissionTypeFilter !== 'ALL' && !ext._capabilities.has(permissionTypeFilter)) return false;
      return true;
    })
    .map((row) => {
      const {
        userId,
        name,
        email,
        initials,
        avatarColor,
        roleTitle,
        systemRole,
        departmentId: depId,
        departmentName,
        employeeStatus,
        assignedClientsCount,
        assignedClientNames,
        assignedFoldersCount,
        activePermissionsCount,
        expiringSoonCount,
        hasSensitiveAccess,
        hasBroadCapabilities,
        accessStatus,
        lastActivityAt,
      } = row;
      return {
        userId,
        name,
        email,
        initials,
        avatarColor,
        roleTitle,
        systemRole,
        departmentId: depId,
        departmentName,
        employeeStatus,
        assignedClientsCount,
        assignedClientNames,
        assignedFoldersCount,
        activePermissionsCount,
        expiringSoonCount,
        hasSensitiveAccess,
        hasBroadCapabilities,
        accessStatus,
        lastActivityAt,
      };
    });

  const broadFolders: TeamAccessAnalyticsDTO['broadFolders'] = [];
  for (const [folderId, count] of folderCoverageCounts.entries()) {
    const folder = folderMap.get(folderId);
    if (!folder) continue;
    const client = clientMap.get(folder.clientId);
    if (!client) continue;
    if (count >= 3 || (folder.isSensitive && count >= 2)) {
      broadFolders.push({
        folderId: folder.id,
        clientId: client.id,
        clientName: client.name,
        folderPath: folder.path,
        isSensitive: folder.isSensitive,
        employeeCount: count,
        label: folder.isSensitive ? 'Review Recommended' : 'Broad Access',
      });
    }
  }

  topAssignedCandidates.sort((a, b) => b.assignedFoldersCount - a.assignedFoldersCount);
  sensitiveCandidates.sort((a, b) => b.sensitiveFoldersCount - a.sensitiveFoldersCount);
  expiringCandidates.sort((a, b) => a.earliestExpiry.localeCompare(b.earliestExpiry));
  broadFolders.sort((a, b) => b.employeeCount - a.employeeCount);
  broadCapabilityCandidates.sort(
    (a, b) => b.canDeleteCount + b.canShareCount - (a.canDeleteCount + a.canShareCount)
  );

  const analytics: TeamAccessAnalyticsDTO = {
    topAssignedEmployees: topAssignedCandidates.slice(0, 5),
    sensitiveFolderAccess: sensitiveCandidates.slice(0, 6),
    expiringAccessEmployees: expiringCandidates.slice(0, 6),
    unassignedEmployees: unassignedCandidates.slice(0, 8),
    broadFolders: broadFolders.slice(0, 6),
    broadCapabilityEmployees: broadCapabilityCandidates.slice(0, 6),
  };

  return {
    stats,
    members: filteredMembers,
    analytics,
  };
}

export async function loadTeamAccessData(
  filters: TeamAccessFilterInput
): Promise<TeamAccessResultDTO> {
  const workspaceId = resolveDriveWorkspaceId(filters.workspaceId);

  const [users, clients, folders, grants, departments, activityLogs] = await Promise.all([
    prisma.user.findMany({
      include: { role: true, department: true },
      orderBy: { name: 'asc' },
    }),
    prisma.driveClient.findMany({
      where: { workspaceId },
      orderBy: { name: 'asc' },
    }),
    prisma.driveFolder.findMany({
      where: { workspaceId, isArchived: false },
      orderBy: { path: 'asc' },
    }),
    prisma.driveFolderPermission.findMany({
      where: { workspaceId },
      include: { assignedBy: { select: { name: true } } },
    }),
    prisma.department.findMany({
      orderBy: { name: 'asc' },
    }),
    prisma.driveActivityLog.findMany({
      where: { workspaceId, actorId: { not: null } },
      select: { actorId: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 300,
    }),
  ]);

  const latestActivityByUser = new Map<string, Date>();
  for (const log of activityLogs) {
    if (!log.actorId) continue;
    if (!latestActivityByUser.has(log.actorId)) {
      latestActivityByUser.set(log.actorId, log.createdAt);
    }
  }

  const employeeRecords: TeamEmployeeRecord[] = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    initials: u.initials,
    avatarColor: u.avatarColor,
    roleTitle: u.roleTitle,
    systemRole: u.role.name,
    isAdmin: u.role.isAdmin,
    departmentId: u.departmentId,
    departmentName: u.department.name,
    status: u.status,
  }));

  const clientInputs: MatrixClientInput[] = clients.map((c) => ({
    id: c.id,
    name: c.name,
    code: c.code,
    status: c.status,
  }));

  const folderInputs: MatrixFolderInput[] = folders.map((f) => ({
    id: f.id,
    workspaceId: f.workspaceId,
    clientId: f.clientId,
    parentId: f.parentId,
    name: f.name,
    path: f.path,
    isSensitive: f.isSensitive,
    isArchived: f.isArchived,
  }));

  const grantInputs: MatrixGrantInput[] = grants.map((g) => ({
    id: g.id,
    workspaceId: g.workspaceId,
    clientId: g.clientId,
    folderId: g.folderId,
    userId: g.userId,
    canView: g.canView,
    canUpload: g.canUpload,
    canEdit: g.canEdit,
    canDownload: g.canDownload,
    canDelete: g.canDelete,
    canShare: g.canShare,
    inheritChildren: g.inheritChildren,
    isOverride: g.isOverride,
    assignedByName: g.assignedBy?.name ?? null,
    createdAt: g.createdAt,
    expiresAt: g.expiresAt,
    revokedAt: g.revokedAt,
    lastAccessedAt: g.lastAccessedAt,
  }));

  const summary = buildTeamAccessSummary({
    employees: employeeRecords,
    clients: clientInputs,
    folders: folderInputs,
    grants: grantInputs,
    latestActivityByUser,
    filters,
  });

  const uniqueRoles = Array.from(
    new Set(
      employeeRecords
        .filter((e) => !e.isAdmin && e.systemRole !== 'ADMIN')
        .map((e) => e.systemRole)
    )
  ).sort((a, b) => a.localeCompare(b));

  const filterOptions: PermissionMatrixFilterOptionsDTO = {
    departments: departments.map((d) => ({ id: d.id, name: d.name })),
    roles: uniqueRoles,
    clients: clientInputs.map((c) => ({ id: c.id, name: c.name, code: c.code })),
    folders: folderInputs.map((f) => ({
      id: f.id,
      clientId: f.clientId,
      name: f.name,
      path: f.path,
      isSensitive: f.isSensitive,
    })),
    employees: employeeRecords
      .filter((e) => !e.isAdmin && e.systemRole !== 'ADMIN')
      .map((e) => ({
        id: e.id,
        name: e.name,
        email: e.email,
        departmentId: e.departmentId,
        departmentName: e.departmentName,
        systemRole: e.systemRole,
      })),
  };

  return {
    stats: summary.stats,
    members: summary.members,
    analytics: summary.analytics,
    filterOptions,
  };
}

export async function loadEmployeeAccessDetails(
  userId: string,
  workspaceId: string
): Promise<EmployeeAccessDetailsDTO | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { role: true, department: true },
  });
  if (!user) return null;

  const [clients, folders, grants, activities] = await Promise.all([
    prisma.driveClient.findMany({
      where: { workspaceId },
      orderBy: { name: 'asc' },
    }),
    prisma.driveFolder.findMany({
      where: { workspaceId, isArchived: false },
      orderBy: { path: 'asc' },
    }),
    prisma.driveFolderPermission.findMany({
      where: { workspaceId, userId },
      include: { assignedBy: { select: { name: true } } },
    }),
    prisma.driveActivityLog.findMany({
      where: { workspaceId, actorId: userId },
      include: { client: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 25,
    }),
  ]);

  const now = new Date();
  const clientMap = new Map(clients.map((c) => [c.id, c]));
  const folderMap = new Map(folders.map((f) => [f.id, f]));
  const parentMap = new Map(
    folders.map((f) => [f.id, { parentId: f.parentId, path: f.path }])
  );
  const grantsByFolder = new Map(grants.map((g) => [g.folderId, g]));

  const evaluatable = grants.map((g) => ({
    folderId: g.folderId,
    folderPath: folderMap.get(g.folderId)?.path,
    inheritChildren: g.inheritChildren,
    isOverride: g.isOverride,
    canView: g.canView,
    canUpload: g.canUpload,
    canEdit: g.canEdit,
    canDownload: g.canDownload,
    canDelete: g.canDelete,
    canShare: g.canShare,
    expiresAt: g.expiresAt,
    revokedAt: g.revokedAt,
  }));

  const folderAccess: EmployeeAccessDetailsDTO['folderAccess'] = [];
  const clientStats = new Map<string, { foldersCount: number; permissionsCount: number }>();

  for (const folder of folders) {
    const directGrant = grantsByFolder.get(folder.id) ?? null;
    const effective = evaluateEffectiveFolderPermission({
      user: { id: user.id, isAdmin: user.role.isAdmin, roleName: user.role.name },
      targetFolderId: folder.id,
      targetWorkspaceId: folder.workspaceId,
      userWorkspaceId: workspaceId,
      parentMap,
      grants: evaluatable,
      now,
    });

    // Walk up nearest active inheriting ancestor to display inherited capabilities explicitly
    let inheritedGrant = null;
    let cursor = folder.parentId;
    const visited = new Set<string>([folder.id]);
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      const cand = grantsByFolder.get(cursor);
      if (cand && cand.inheritChildren && !cand.revokedAt && (!cand.expiresAt || cand.expiresAt > now)) {
        inheritedGrant = cand;
        break;
      }
      cursor = parentMap.get(cursor)?.parentId ?? null;
    }

    if (!directGrant && effective.status !== 'ACTIVE') {
      continue;
    }

    const client = clientMap.get(folder.clientId);
    if (!client) continue;

    if (effective.status === 'ACTIVE') {
      const curr = clientStats.get(client.id) ?? { foldersCount: 0, permissionsCount: 0 };
      curr.foldersCount += 1;
      if (directGrant && !directGrant.revokedAt && (!directGrant.expiresAt || directGrant.expiresAt > now)) {
        curr.permissionsCount += 1;
      }
      clientStats.set(client.id, curr);
    }

    folderAccess.push({
      assignmentId: directGrant?.id ?? null,
      clientId: client.id,
      clientName: client.name,
      folderId: folder.id,
      folderPath: folder.path,
      isSensitive: folder.isSensitive,
      directCapabilities: directGrant
        ? {
            canView: directGrant.canView,
            canUpload: directGrant.canUpload,
            canEdit: directGrant.canEdit,
            canDownload: directGrant.canDownload,
            canDelete: directGrant.canDelete,
            canShare: directGrant.canShare,
          }
        : null,
      inheritedCapabilities: inheritedGrant
        ? {
            canView: inheritedGrant.canView,
            canUpload: inheritedGrant.canUpload,
            canEdit: inheritedGrant.canEdit,
            canDownload: inheritedGrant.canDownload,
            canDelete: inheritedGrant.canDelete,
            canShare: inheritedGrant.canShare,
          }
        : null,
      effective,
      assignedByName: directGrant?.assignedBy?.name ?? null,
      expiresAt: effective.expiresAt ?? (directGrant?.expiresAt ? directGrant.expiresAt.toISOString() : null),
      revokedAt: directGrant?.revokedAt ? directGrant.revokedAt.toISOString() : null,
      lastAccessedAt: directGrant?.lastAccessedAt ? directGrant.lastAccessedAt.toISOString() : null,
    });
  }

  const assignedClients: EmployeeAccessDetailsDTO['assignedClients'] = Array.from(
    clientStats.entries()
  )
    .map(([clientId, countData]) => {
      const client = clientMap.get(clientId)!;
      return {
        clientId,
        clientName: client.name,
        clientCode: client.code,
        foldersCount: countData.foldersCount,
        permissionsCount: countData.permissionsCount,
      };
    })
    .sort((a, b) => a.clientName.localeCompare(b.clientName));

  return {
    profile: {
      id: user.id,
      name: user.name,
      email: user.email,
      initials: user.initials,
      avatarColor: user.avatarColor,
      departmentName: user.department.name,
      roleTitle: user.roleTitle,
      systemRole: user.role.name,
      status: user.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
    },
    assignedClients,
    folderAccess,
    recentActivity: activities.map((act) => ({
      id: act.id,
      action: act.action,
      targetLabel: act.targetLabel,
      clientName: act.client?.name ?? null,
      success: act.success,
      createdAt: act.createdAt.toISOString(),
    })),
  };
}

export { CAPABILITY_FLAG };
