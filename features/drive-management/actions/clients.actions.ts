'use server';

import { prisma } from '@/lib/prisma';
import { getActionErrorMessage } from '@/lib/rbac';
import type { ActionResult } from '@/types';
import { requireDrivePortalPermission } from '../lib/authorization';
import {
  DEFAULT_CLIENT_SERVICES,
  DEFAULT_DOCUMENT_SUBFOLDERS,
} from '../constants';
import { recordDriveActivityLog } from '../lib/audit';
import {
  archiveClientSchema,
  createClientSchema,
  listClientsSchema,
  updateClientSchema,
} from '../schemas';
import {
  findActiveDriveWorkspaceUsers,
  findDriveClientsWorkspaceSummaryCounts,
  resolveDriveWorkspaceId,
} from '../repositories/drive.repository';
import type {
  DriveClientDTO,
  DriveClientListResultDTO,
  DriveEmployeeOptionDTO,
} from '../types';
import { computeUpdatedFolderPath } from '../utils';


function mapClientRow(row: {
  id: string;
  workspaceId: string;
  name: string;
  code: string;
  contactPerson: string;
  contactEmail: string;
  phone: string;
  industry: string;
  notes: string;
  status: string;
  rootFolderId: string | null;
  ownerId: string | null;
  owner: { id: string; name: string; email: string } | null;
  _count: { folders: number; documents: number };
  createdAt: Date;
  updatedAt: Date;
}): DriveClientDTO {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    code: row.code,
    contactPerson: row.contactPerson,
    contactEmail: row.contactEmail,
    phone: row.phone,
    businessType: row.industry,
    notes: row.notes,
    status: row.status === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
    rootFolderId: row.rootFolderId,
    assignedEmployeeId: row.ownerId,
    assignedEmployeeName: row.owner?.name ?? null,
    assignedEmployeeEmail: row.owner?.email ?? null,
    folderCount: row._count.folders,
    documentCount: row._count.documents,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listDriveClientsAction(
  rawInput?: unknown
): Promise<ActionResult<DriveClientListResultDTO>> {
  try {
    const admin = await requireDrivePortalPermission('drive.clients.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = listClientsSchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      return { ok: false, error: 'Invalid client filter parameters.' };
    }

    const { search, status, assignedEmployeeId, sortBy, sortDir, page, pageSize } = parsed.data;
    const where: Record<string, unknown> = { workspaceId };

    if (status !== 'ALL') {
      where.status = status;
    }
    if (assignedEmployeeId && assignedEmployeeId !== 'ALL') {
      where.ownerId = assignedEmployeeId === 'UNASSIGNED' ? null : assignedEmployeeId;
    }
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { code: { contains: search, mode: 'insensitive' } },
        { contactPerson: { contains: search, mode: 'insensitive' } },
        { contactEmail: { contains: search, mode: 'insensitive' } },
        { industry: { contains: search, mode: 'insensitive' } },
      ];
    }

    const orderBy =
      sortBy === 'name'
        ? { name: sortDir }
        : sortBy === 'code'
        ? { code: sortDir }
        : sortBy === 'createdAt'
        ? { createdAt: sortDir }
        : { updatedAt: sortDir };

    const [rows, total, counts, userRows] = await Promise.all([
      prisma.driveClient.findMany({
        where,
        include: {
          owner: { select: { id: true, name: true, email: true } },
          _count: {
            select: {
              folders: { where: { isArchived: false } },
              documents: { where: { isArchived: false } },
            },
          },
        },
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.driveClient.count({ where }),
      findDriveClientsWorkspaceSummaryCounts(workspaceId),
      findActiveDriveWorkspaceUsers(workspaceId),
    ]);
    const {
      totalClients: totalClientsCount,
      activeClients: activeClientsCount,
      archivedClients: archivedClientsCount,
      totalFolders,
      totalDocuments,
    } = counts;

    const employees: DriveEmployeeOptionDTO[] = userRows.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      roleTitle: u.roleTitle,
      departmentName: u.department.name,
      status: u.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
    }));

    return {
      ok: true,
      data: {
        clients: rows.map(mapClientRow),
        total,
        page,
        pageSize,
        summary: {
          totalClients: totalClientsCount,
          activeClients: activeClientsCount,
          archivedClients: archivedClientsCount,
          totalFolders,
          totalDocuments,
        },
        employees,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to load Drive clients.'),
    };
  }
}

export async function createDriveClientAction(
  rawInput: unknown
): Promise<ActionResult<{ client: DriveClientDTO }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.clients.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = createClientSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid client details.',
      };
    }

    const input = parsed.data;
    const existingCode = await prisma.driveClient.findUnique({
      where: { code: input.code },
      select: { id: true },
    });
    if (existingCode) {
      return { ok: false, error: `Client code "${input.code}" is already in use.` };
    }

    if (input.assignedEmployeeId) {
      const assignee = await prisma.user.findUnique({
        where: { id: input.assignedEmployeeId },
        select: { id: true, status: true },
      });
      if (!assignee || assignee.status !== 'ACTIVE') {
        return { ok: false, error: 'Selected relationship manager is not an active workspace member.' };
      }
    }

    const folderOwnerId = input.assignedEmployeeId ?? admin.id;

    const createdClient = await prisma.$transaction(async (tx) => {
      const client = await tx.driveClient.create({
        data: {
          workspaceId: workspaceId,
          name: input.name,
          code: input.code,
          contactPerson: input.contactPerson,
          contactEmail: input.contactEmail,
          phone: input.phone,
          industry: input.businessType,
          notes: input.notes,
          status: 'ACTIVE',
          ownerId: input.assignedEmployeeId,
        },
      });

      const rootFolder = await tx.driveFolder.create({
        data: {
          workspaceId: workspaceId,
          clientId: client.id,
          parentId: null,
          name: input.name,
          serviceName: '',
          path: `/${input.name}`,
          isSensitive: false,
          ownerId: folderOwnerId,
        },
      });

      if (input.templateMode === 'STANDARD_SERVICES') {
        const services =
          input.services.length > 0 ? input.services : [DEFAULT_CLIENT_SERVICES[0]];
        const docSubfolders =
          input.documentSubfolders.length > 0
            ? input.documentSubfolders
            : [...DEFAULT_DOCUMENT_SUBFOLDERS];

        const uniqueServices = Array.from(new Set(services));
        const uniqueDocSubfolders = Array.from(new Set(docSubfolders));

        if (uniqueServices.length > 0) {
          // Level 1: batch service folders
          const createdServiceFolders = await tx.driveFolder.createManyAndReturn({
            data: uniqueServices.map((service) => ({
              workspaceId: workspaceId,
              clientId: client.id,
              parentId: rootFolder.id,
              name: service,
              serviceName: service,
              path: computeUpdatedFolderPath(rootFolder.path, service),
              isSensitive: false,
              ownerId: folderOwnerId,
            })),
            select: { id: true, name: true, path: true },
          });

          // Level 2: batch Documents folders
          const createdDocsFolders = await tx.driveFolder.createManyAndReturn({
            data: createdServiceFolders.map((svc) => ({
              workspaceId: workspaceId,
              clientId: client.id,
              parentId: svc.id,
              name: 'Documents',
              serviceName: svc.name,
              path: computeUpdatedFolderPath(svc.path, 'Documents'),
              isSensitive: false,
              ownerId: folderOwnerId,
            })),
            select: { id: true, serviceName: true, path: true },
          });

          // Level 3: batch document subfolders
          if (uniqueDocSubfolders.length > 0) {
            const level3Payloads: Array<{
              workspaceId: string;
              clientId: string;
              parentId: string;
              name: string;
              serviceName: string;
              path: string;
              isSensitive: boolean;
              ownerId: string | null;
            }> = [];
            for (const docsFolder of createdDocsFolders) {
              for (const sub of uniqueDocSubfolders) {
                level3Payloads.push({
                  workspaceId: workspaceId,
                  clientId: client.id,
                  parentId: docsFolder.id,
                  name: sub,
                  serviceName: docsFolder.serviceName,
                  path: computeUpdatedFolderPath(docsFolder.path, sub),
                  isSensitive: /^(PAN|KYC|Financial Documents)$/i.test(sub),
                  ownerId: folderOwnerId,
                });
              }
            }
            if (level3Payloads.length > 0) {
              await tx.driveFolder.createMany({ data: level3Payloads });
            }
          }
        }
      } else if (input.templateMode === 'CUSTOM_FOLDERS' && input.customPaths.length > 0) {
        const createdByPath = new Map<string, { id: string; path: string; serviceName: string }>();
        createdByPath.set(rootFolder.path, {
          id: rootFolder.id,
          path: rootFolder.path,
          serviceName: '',
        });

        const levels: Array<
          Map<
            string,
            {
              parentPath: string;
              name: string;
              serviceName: string;
              path: string;
              isSensitive: boolean;
            }
          >
        > = [];

        for (const rawPath of input.customPaths) {
          const segments = rawPath
            .split('/')
            .map((s) => s.trim())
            .filter(Boolean);
          let parentPath = rootFolder.path;
          let parentService = '';

          for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            if (seg === '.' || seg === '..' || /[<>:"|?*]/.test(seg)) continue;
            const nextPath = computeUpdatedFolderPath(parentPath, seg);
            const serviceName = i === 0 ? seg : parentService;
            if (!levels[i]) levels[i] = new Map();
            if (!levels[i].has(nextPath) && !createdByPath.has(nextPath)) {
              levels[i].set(nextPath, {
                parentPath,
                name: seg,
                serviceName,
                path: nextPath,
                isSensitive: /^(PAN|KYC|Financial Documents)$/i.test(seg),
              });
            }
            parentPath = nextPath;
            parentService = serviceName;
          }
        }

        for (const depthMap of levels) {
          if (!depthMap || depthMap.size === 0) continue;
          const batchData = Array.from(depthMap.values())
            .map((item) => {
              const parent = createdByPath.get(item.parentPath);
              if (!parent) return null;
              return {
                workspaceId: workspaceId,
                clientId: client.id,
                parentId: parent.id,
                name: item.name,
                serviceName: item.serviceName,
                path: item.path,
                isSensitive: item.isSensitive,
                ownerId: folderOwnerId,
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null);
          if (batchData.length === 0) continue;
          const inserted = await tx.driveFolder.createManyAndReturn({
            data: batchData,
            select: { id: true, path: true, serviceName: true },
          });
          for (const node of inserted) {
            createdByPath.set(node.path, {
              id: node.id,
              path: node.path,
              serviceName: node.serviceName,
            });
          }
        }
      }

      return tx.driveClient.update({
        where: { id: client.id },
        data: { rootFolderId: rootFolder.id },
        include: {
          owner: { select: { id: true, name: true, email: true } },
          _count: {
            select: {
              folders: { where: { isArchived: false } },
              documents: { where: { isArchived: false } },
            },
          },
        },
      });
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'CLIENT_CREATED',
      clientId: createdClient.id,
      targetLabel: `${createdClient.name} (${createdClient.code})`,
      metadata: {
        templateMode: input.templateMode,
        folderCount: createdClient._count.folders,
      },
    });

    return { ok: true, data: { client: mapClientRow(createdClient) } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to create Drive client.'),
    };
  }
}

export async function updateDriveClientAction(
  rawInput: unknown
): Promise<ActionResult<{ client: DriveClientDTO }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.clients.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = updateClientSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid client update.',
      };
    }

    const input = parsed.data;
    const existing = await prisma.driveClient.findUnique({
      where: { id: input.clientId },
    });
    if (!existing || existing.workspaceId !== workspaceId) {
      return { ok: false, error: 'Client not found.' };
    }

    if (input.assignedEmployeeId) {
      const assignee = await prisma.user.findUnique({
        where: { id: input.assignedEmployeeId },
        select: { id: true, status: true },
      });
      if (!assignee || assignee.status !== 'ACTIVE') {
        return { ok: false, error: 'Assigned employee must be an active workspace member.' };
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (existing.name !== input.name && existing.rootFolderId) {
        const root = await tx.driveFolder.findUnique({
          where: { id: existing.rootFolderId },
          select: { id: true, path: true },
        });
        if (root) {
          const oldPrefix = root.path;
          const newPrefix = `/${input.name}`;
          const oldLikePrefix = `${oldPrefix}/`;
          await tx.driveFolder.update({
            where: { id: root.id },
            data: { name: input.name, path: newPrefix },
          });
          await tx.$executeRaw`
            UPDATE "DriveFolder"
            SET "path" = ${newPrefix} || SUBSTRING("path" FROM ${oldPrefix.length + 1})
            WHERE "clientId" = ${existing.id}
              AND "id" <> ${root.id}
              AND LEFT("path", ${oldLikePrefix.length}) = ${oldLikePrefix}
          `;
        }
      }

      return tx.driveClient.update({
        where: { id: existing.id },
        data: {
          name: input.name,
          contactPerson: input.contactPerson,
          contactEmail: input.contactEmail,
          phone: input.phone,
          industry: input.businessType,
          ownerId: input.assignedEmployeeId,
          notes: input.notes,
        },
        include: {
          owner: { select: { id: true, name: true, email: true } },
          _count: {
            select: {
              folders: { where: { isArchived: false } },
              documents: { where: { isArchived: false } },
            },
          },
        },
      });
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'CLIENT_UPDATED',
      clientId: updated.id,
      targetLabel: `${updated.name} (${updated.code})`,
    });

    return { ok: true, data: { client: mapClientRow(updated) } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to update client.'),
    };
  }
}

export async function archiveDriveClientAction(
  rawInput: unknown
): Promise<ActionResult<{ client: DriveClientDTO }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.clients.manage');
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsed = archiveClientSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid archive request.' };
    }

    const existing = await prisma.driveClient.findUnique({
      where: { id: parsed.data.clientId },
    });
    if (!existing || existing.workspaceId !== workspaceId) {
      return { ok: false, error: 'Client not found.' };
    }

    const updated = await prisma.driveClient.update({
      where: { id: existing.id },
      data: { status: parsed.data.archived ? 'ARCHIVED' : 'ACTIVE' },
      include: {
        owner: { select: { id: true, name: true, email: true } },
        _count: {
          select: {
            folders: { where: { isArchived: false } },
            documents: { where: { isArchived: false } },
          },
        },
      },
    });

    await recordDriveActivityLog({
      workspaceId: workspaceId,
      actorId: admin.id,
      action: 'CLIENT_ARCHIVED',
      clientId: updated.id,
      targetLabel: `${updated.name} (${updated.code})`,
      metadata: { status: updated.status },
    });

    return { ok: true, data: { client: mapClientRow(updated) } };
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to update client status.'),
    };
  }
}
