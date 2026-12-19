import { prisma } from '@/lib/prisma';

export function resolveDriveWorkspaceId(workspaceId?: string | null): string {
  const normalized = typeof workspaceId === 'string' ? workspaceId.trim() : '';
  if (!normalized) {
    throw new Error('Workspace context is required for Drive Management operations.');
  }
  return normalized;
}

export async function findActiveDriveWorkspaceUsers(workspaceId: string) {
  return prisma.user.findMany({
    where: {
      workspaceId,
      status: 'ACTIVE',
      deletedAt: null,
    },
    include: {
      department: { select: { id: true, name: true } },
      role: { select: { name: true } },
    },
    orderBy: { name: 'asc' },
  });
}

export async function findActiveDriveWorkspaceUsersByIds(
  workspaceId: string,
  userIds: string[]
) {
  if (userIds.length === 0) return [];
  return prisma.user.findMany({
    where: {
      id: { in: userIds },
      workspaceId,
      status: 'ACTIVE',
      deletedAt: null,
    },
    select: { id: true, name: true },
  });
}

export async function findDriveBulkUsersByIds(
  workspaceId: string,
  userIds: string[]
) {
  if (userIds.length === 0) return [];
  return prisma.user.findMany({
    where: {
      id: { in: userIds },
      workspaceId,
      deletedAt: null,
    },
    select: { id: true, name: true, status: true, role: { select: { isAdmin: true } } },
  });
}

export async function findDriveWorkspaceDepartments(workspaceId: string) {
  return prisma.department.findMany({
    where: { workspaceId },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
}

export async function findDriveClientsWorkspaceSummaryCounts(workspaceId: string) {
  const [totalClients, activeClients, archivedClients, totalFolders, totalDocuments] =
    await Promise.all([
      prisma.driveClient.count({ where: { workspaceId } }),
      prisma.driveClient.count({ where: { workspaceId, status: 'ACTIVE' } }),
      prisma.driveClient.count({ where: { workspaceId, status: 'ARCHIVED' } }),
      prisma.driveFolder.count({ where: { workspaceId, isArchived: false } }),
      prisma.driveDocument.count({ where: { workspaceId, isArchived: false } }),
    ]);

  return {
    totalClients,
    activeClients,
    archivedClients,
    totalFolders,
    totalDocuments,
  };
}
