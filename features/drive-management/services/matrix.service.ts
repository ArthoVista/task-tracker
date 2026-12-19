import { resolveDriveWorkspaceId } from '../repositories/drive.repository';
import { prisma } from '@/lib/prisma';
import { evaluateEffectiveFolderPermission } from './authorization.service';
import type {
  DrivePermissionCapabilities,
  DrivePermissionSource,
  DrivePermissionStatus,
  MatrixPermissionCapabilityKey,
  MatrixViewMode,
  PermissionDetailsDTO,
  PermissionMatrixEntryDTO,
  PermissionMatrixFilterOptionsDTO,
  PermissionMatrixResultDTO,
  PermissionMatrixStatsDTO,
} from '../types';

export interface MatrixEmployeeInput {
  id: string;
  name: string;
  email: string;
  roleTitle: string;
  systemRole: string;
  isAdmin: boolean;
  departmentId: string;
  departmentName: string;
  status: string;
}

export interface MatrixClientInput {
  id: string;
  name: string;
  code: string;
  status: string;
}

export interface MatrixFolderInput {
  id: string;
  workspaceId: string;
  clientId: string;
  parentId: string | null;
  name: string;
  path: string;
  isSensitive: boolean;
  isArchived: boolean;
}

export interface MatrixGrantInput {
  id: string;
  workspaceId: string;
  clientId: string;
  folderId: string;
  userId: string;
  canView: boolean;
  canUpload: boolean;
  canEdit: boolean;
  canDownload: boolean;
  canDelete: boolean;
  canShare: boolean;
  inheritChildren: boolean;
  isOverride: boolean;
  assignedByName: string | null;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastAccessedAt: Date | null;
}

export interface MatrixFilterInput {
  workspaceId?: string;
  viewMode?: MatrixViewMode;
  searchEmployee?: string;
  searchClient?: string;
  departmentId?: string;
  roleName?: string;
  clientId?: string;
  folderId?: string;
  status?: DrivePermissionStatus | 'NONE' | 'ALL';
  permissionType?: MatrixPermissionCapabilityKey | 'ALL';
  sourceType?: 'DIRECT' | 'INHERITED' | 'EXPLICIT_OVERRIDE' | 'ALL';
  page?: number;
  pageSize?: number;
}

const CAPABILITY_FLAG_KEY: Record<
  MatrixPermissionCapabilityKey,
  keyof DrivePermissionCapabilities
> = {
  VIEW: 'canView',
  UPLOAD: 'canUpload',
  EDIT: 'canEdit',
  DOWNLOAD: 'canDownload',
  DELETE: 'canDelete',
  SHARE: 'canShare',
};

function toCapabilities(grant: {
  canView: boolean;
  canUpload: boolean;
  canEdit: boolean;
  canDownload: boolean;
  canDelete: boolean;
  canShare: boolean;
}): DrivePermissionCapabilities {
  return {
    canView: grant.canView,
    canUpload: grant.canUpload,
    canEdit: grant.canEdit,
    canDownload: grant.canDownload,
    canDelete: grant.canDelete,
    canShare: grant.canShare,
  };
}

function buildParentMap(
  folders: MatrixFolderInput[]
): Map<string, { parentId: string | null; path: string }> {
  const map = new Map<string, { parentId: string | null; path: string }>();
  for (const folder of folders) {
    map.set(folder.id, { parentId: folder.parentId, path: folder.path });
  }
  return map;
}

function resolveNearestAncestorGrant(
  folderId: string,
  grantsByFolder: Map<string, MatrixGrantInput>,
  parentMap: Map<string, { parentId: string | null; path: string }>,
  now: Date
): MatrixGrantInput | null {
  let cursor = parentMap.get(folderId)?.parentId ?? null;
  const visited = new Set<string>([folderId]);
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    const grant = grantsByFolder.get(cursor);
    if (
      grant &&
      grant.inheritChildren &&
      !grant.revokedAt &&
      (!grant.expiresAt || grant.expiresAt > now)
    ) {
      return grant;
    }
    cursor = parentMap.get(cursor)?.parentId ?? null;
  }
  return null;
}

function matchesSearch(haystack: string, query: string): boolean {
  if (!query) return true;
  return haystack.toLowerCase().includes(query.toLowerCase());
}

/**
 * Pure deterministic evaluator that derives Permission Matrix rows strictly through
 * `evaluateEffectiveFolderPermission` (single source of truth shared with My Drive & enforcement).
 */
export function buildEvaluatedMatrixEntries(input: {
  employees: MatrixEmployeeInput[];
  clients: MatrixClientInput[];
  folders: MatrixFolderInput[];
  grants: MatrixGrantInput[];
  filters: MatrixFilterInput;
  now?: Date;
}): {
  stats: PermissionMatrixStatsDTO;
  allMatchedEntries: PermissionMatrixEntryDTO[];
  pagedEntries: PermissionMatrixEntryDTO[];
  total: number;
  page: number;
  pageSize: number;
} {
  const now = input.now ?? new Date();
  const soonCutoff = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const workspaceId = resolveDriveWorkspaceId(input.filters.workspaceId);
  const viewMode: MatrixViewMode = input.filters.viewMode ?? 'employee';
  const page = Math.max(1, input.filters.page ?? 1);
  const pageSize = Math.max(5, Math.min(200, input.filters.pageSize ?? 25));

  const clientMap = new Map(input.clients.map((c) => [c.id, c]));
  const activeFolders = input.folders.filter((f) => !f.isArchived);
  const folderMap = new Map(activeFolders.map((f) => [f.id, f]));
  const parentMap = buildParentMap(activeFolders);

  const nonAdminEmployees = input.employees.filter((e) => !e.isAdmin && e.systemRole !== 'ADMIN');
  const grantsByUser = new Map<string, MatrixGrantInput[]>();
  for (const grant of input.grants) {
    const existing = grantsByUser.get(grant.userId) ?? [];
    existing.push(grant);
    grantsByUser.set(grant.userId, existing);
  }

  let activePermissionsCount = 0;
  let expiringPermissionsCount = 0;
  const employeesWithAccessSet = new Set<string>();

  for (const grant of input.grants) {
    if (!folderMap.has(grant.folderId)) continue;
    const isActive = !grant.revokedAt && (!grant.expiresAt || grant.expiresAt > now);
    if (isActive) {
      activePermissionsCount += 1;
      employeesWithAccessSet.add(grant.userId);
      if (grant.expiresAt && grant.expiresAt <= soonCutoff) {
        expiringPermissionsCount += 1;
      }
    }
  }

  const stats: PermissionMatrixStatsDTO = {
    totalEmployees: nonAdminEmployees.length,
    totalClientFolders: activeFolders.length,
    activePermissions: activePermissionsCount,
    employeesWithAccess: employeesWithAccessSet.size,
    expiringPermissions: expiringPermissionsCount,
    restrictedFolders: activeFolders.filter((f) => f.isSensitive).length,
  };

  const searchEmployee = (input.filters.searchEmployee ?? '').trim();
  const searchClient = (input.filters.searchClient ?? '').trim();
  const departmentId = input.filters.departmentId ?? 'ALL';
  const roleName = input.filters.roleName ?? 'ALL';
  const clientIdFilter = input.filters.clientId ?? 'ALL';
  const folderIdFilter = input.filters.folderId ?? 'ALL';
  const statusFilter = input.filters.status ?? 'ALL';
  const permissionTypeFilter = input.filters.permissionType ?? 'ALL';
  const sourceTypeFilter = input.filters.sourceType ?? 'ALL';

  const includeNoneEntries = statusFilter === 'NONE';
  const entries: PermissionMatrixEntryDTO[] = [];

  for (const employee of nonAdminEmployees) {
    if (departmentId !== 'ALL' && employee.departmentId !== departmentId) continue;
    if (roleName !== 'ALL' && employee.systemRole !== roleName) continue;
    if (
      searchEmployee &&
      !matchesSearch(`${employee.name} ${employee.email} ${employee.roleTitle}`, searchEmployee)
    ) {
      continue;
    }

    const userGrants = grantsByUser.get(employee.id) ?? [];
    const grantsByFolder = new Map(userGrants.map((g) => [g.folderId, g]));

    for (const folder of activeFolders) {
      if (clientIdFilter !== 'ALL' && folder.clientId !== clientIdFilter) continue;
      if (folderIdFilter !== 'ALL' && folder.id !== folderIdFilter) continue;

      const client = clientMap.get(folder.clientId);
      if (!client) continue;

      if (
        searchClient &&
        !matchesSearch(`${client.name} ${client.code} ${folder.name} ${folder.path}`, searchClient)
      ) {
        continue;
      }

      const directGrant = grantsByFolder.get(folder.id) ?? null;
      const ancestorGrant = resolveNearestAncestorGrant(folder.id, grantsByFolder, parentMap, now);
      const effective = evaluateEffectiveFolderPermission({
        user: {
          id: employee.id,
          isAdmin: employee.isAdmin,
          roleName: employee.systemRole,
        },
        targetFolderId: folder.id,
        targetWorkspaceId: folder.workspaceId,
        userWorkspaceId: workspaceId,
        parentMap,
        grants: userGrants.map((g) => ({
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
        })),
        now,
      });

      let rowStatus: DrivePermissionStatus | 'NONE' = effective.status;
      let rowSource: DrivePermissionSource = effective.source;

      if (effective.status === 'NONE' && directGrant) {
        if (directGrant.revokedAt) {
          rowStatus = 'REVOKED';
        } else if (directGrant.expiresAt && directGrant.expiresAt <= now) {
          rowStatus = 'EXPIRED';
        }
        rowSource = directGrant.isOverride ? 'EXPLICIT_OVERRIDE' : 'DIRECT';
      }

      if (rowStatus === 'NONE' && !includeNoneEntries) {
        continue;
      }
      if (!directGrant && effective.source === 'NONE' && !includeNoneEntries) {
        continue;
      }

      if (statusFilter !== 'ALL' && rowStatus !== statusFilter) continue;
      if (sourceTypeFilter !== 'ALL' && rowSource !== sourceTypeFilter) continue;

      const effectiveCapabilities: DrivePermissionCapabilities = {
        canView: effective.canView,
        canUpload: effective.canUpload,
        canEdit: effective.canEdit,
        canDownload: effective.canDownload,
        canDelete: effective.canDelete,
        canShare: effective.canShare,
      };

      if (permissionTypeFilter !== 'ALL') {
        const capProp = CAPABILITY_FLAG_KEY[permissionTypeFilter];
        if (!effectiveCapabilities[capProp]) continue;
      }

      const relevantMetaGrant = directGrant ?? ancestorGrant;

      entries.push({
        rowKey: `${employee.id}::${folder.id}`,
        assignmentId: directGrant?.id ?? ancestorGrant?.id ?? null,
        userId: employee.id,
        userName: employee.name,
        userEmail: employee.email,
        userRoleTitle: employee.roleTitle,
        userSystemRole: employee.systemRole,
        departmentId: employee.departmentId,
        departmentName: employee.departmentName,
        clientId: client.id,
        clientName: client.name,
        clientCode: client.code,
        folderId: folder.id,
        folderName: folder.name,
        folderPath: folder.path,
        isSensitiveFolder: folder.isSensitive,
        directCapabilities: directGrant ? toCapabilities(directGrant) : null,
        inheritedCapabilities: ancestorGrant ? toCapabilities(ancestorGrant) : null,
        effectiveCapabilities,
        source: rowSource,
        status: rowStatus,
        inheritedFromFolderId: effective.inheritedFromFolderId,
        inheritedFromPath: effective.inheritedFromPath,
        assignedByName: relevantMetaGrant?.assignedByName ?? null,
        assignedAt: relevantMetaGrant ? relevantMetaGrant.createdAt.toISOString() : null,
        expiresAt: effective.expiresAt ?? (directGrant?.expiresAt ? directGrant.expiresAt.toISOString() : null),
        revokedAt: directGrant?.revokedAt ? directGrant.revokedAt.toISOString() : null,
        lastAccessedAt: directGrant?.lastAccessedAt
          ? directGrant.lastAccessedAt.toISOString()
          : ancestorGrant?.lastAccessedAt
            ? ancestorGrant.lastAccessedAt.toISOString()
            : null,
      });
    }
  }

  entries.sort((a, b) => {
    if (viewMode === 'client') {
      return (
        a.clientName.localeCompare(b.clientName) ||
        a.folderPath.localeCompare(b.folderPath) ||
        a.userName.localeCompare(b.userName)
      );
    }
    if (viewMode === 'folder') {
      return (
        a.folderPath.localeCompare(b.folderPath) ||
        a.clientName.localeCompare(b.clientName) ||
        a.userName.localeCompare(b.userName)
      );
    }
    return (
      a.userName.localeCompare(b.userName) ||
      a.clientName.localeCompare(b.clientName) ||
      a.folderPath.localeCompare(b.folderPath)
    );
  });

  const total = entries.length;
  const start = (page - 1) * pageSize;
  const pagedEntries = entries.slice(start, start + pageSize);

  return {
    stats,
    allMatchedEntries: entries,
    pagedEntries,
    total,
    page,
    pageSize,
  };
}

async function fetchMatrixDataset(workspaceId: string) {
  const [users, clients, folders, grants, departments] = await Promise.all([
    prisma.user.findMany({
      include: {
        role: true,
        department: true,
      },
      orderBy: { name: 'asc' },
    }),
    prisma.driveClient.findMany({
      where: { workspaceId },
      orderBy: { name: 'asc' },
    }),
    prisma.driveFolder.findMany({
      where: { workspaceId, isArchived: false },
      orderBy: [{ path: 'asc' }],
    }),
    prisma.driveFolderPermission.findMany({
      where: { workspaceId },
      include: {
        assignedBy: { select: { name: true } },
      },
    }),
    prisma.department.findMany({
      orderBy: { name: 'asc' },
    }),
  ]);

  const employees: MatrixEmployeeInput[] = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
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

  const uniqueRoles = Array.from(
    new Set(employees.filter((e) => !e.isAdmin && e.systemRole !== 'ADMIN').map((e) => e.systemRole))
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
    employees: employees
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

  return { employees, clients: clientInputs, folders: folderInputs, grants: grantInputs, filterOptions };
}

export async function loadPermissionMatrixData(
  filters: MatrixFilterInput
): Promise<PermissionMatrixResultDTO> {
  const workspaceId = resolveDriveWorkspaceId(filters.workspaceId);
  const dataset = await fetchMatrixDataset(workspaceId);
  const evaluated = buildEvaluatedMatrixEntries({
    employees: dataset.employees,
    clients: dataset.clients,
    folders: dataset.folders,
    grants: dataset.grants,
    filters,
  });

  return {
    stats: evaluated.stats,
    entries: evaluated.pagedEntries,
    total: evaluated.total,
    page: evaluated.page,
    pageSize: evaluated.pageSize,
    filters: dataset.filterOptions,
  };
}

export async function loadAllMatchedMatrixEntries(
  filters: MatrixFilterInput
): Promise<PermissionMatrixEntryDTO[]> {
  const workspaceId = resolveDriveWorkspaceId(filters.workspaceId);
  const dataset = await fetchMatrixDataset(workspaceId);
  const evaluated = buildEvaluatedMatrixEntries({
    employees: dataset.employees,
    clients: dataset.clients,
    folders: dataset.folders,
    grants: dataset.grants,
    filters: { ...filters, page: 1, pageSize: 200 },
  });
  return evaluated.allMatchedEntries;
}

export async function loadPermissionDetails(input: {
  userId: string;
  folderId: string;
  capability?: MatrixPermissionCapabilityKey | null;
  workspaceId?: string;
}): Promise<PermissionDetailsDTO | null> {
  const workspaceId = resolveDriveWorkspaceId(input.workspaceId);
  const dataset = await fetchMatrixDataset(workspaceId);
  const targetUser = dataset.employees.find((e) => e.id === input.userId);
  const targetFolder = dataset.folders.find((f) => f.id === input.folderId);
  if (!targetUser || !targetFolder) return null;

  const evaluated = buildEvaluatedMatrixEntries({
    employees: [targetUser],
    clients: dataset.clients,
    folders: dataset.folders,
    grants: dataset.grants,
    filters: {
      workspaceId,
      folderId: targetFolder.id,
      status: 'ALL',
      page: 1,
      pageSize: 10,
    },
  });

  const matched =
    evaluated.allMatchedEntries.find(
      (entry) => entry.userId === input.userId && entry.folderId === input.folderId
    ) ??
    buildEvaluatedMatrixEntries({
      employees: [targetUser],
      clients: dataset.clients,
      folders: dataset.folders,
      grants: dataset.grants,
      filters: {
        workspaceId,
        folderId: targetFolder.id,
        status: 'NONE',
        page: 1,
        pageSize: 10,
      },
    }).allMatchedEntries[0];

  if (!matched) return null;

  const capKey = input.capability ?? null;
  const capabilityAllowed = capKey
    ? matched.effectiveCapabilities[CAPABILITY_FLAG_KEY[capKey]]
    : matched.effectiveCapabilities.canView;

  return {
    entry: matched,
    clickedCapability: capKey,
    capabilityAllowed,
  };
}
