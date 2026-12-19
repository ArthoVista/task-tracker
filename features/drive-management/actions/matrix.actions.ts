'use server';

import { getActionErrorMessage } from '@/lib/rbac';
import type { ActionResult } from '@/types';
import { requireDrivePortalPermission } from '../lib/authorization';
import {
  matrixDetailQuerySchema,
  matrixFilterSchema,
} from '../schemas';
import {
  loadPermissionDetails,
  loadPermissionMatrixData,
} from '../services/matrix.service';
import type {
  PermissionDetailsDTO,
  PermissionMatrixResultDTO,
  PermissionMatrixStatsDTO,
} from '../types';

export async function getPermissionMatrixAction(
  rawFilters?: unknown
): Promise<ActionResult<PermissionMatrixResultDTO>> {
  try {
    const admin = await requireDrivePortalPermission('drive.access.manage');
    const parsed = matrixFilterSchema.safeParse(rawFilters ?? {});
    if (!parsed.success) {
      return { ok: false, error: 'Invalid Permission Matrix filter parameters.' };
    }
    const data = await loadPermissionMatrixData({
      ...parsed.data,
      workspaceId: admin.workspaceId,
    });
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function getPermissionMatrixStatsAction(): Promise<
  ActionResult<PermissionMatrixStatsDTO>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.access.manage');
    const data = await loadPermissionMatrixData({
      workspaceId: admin.workspaceId,
      page: 1,
      pageSize: 5,
    });
    return { ok: true, data: data.stats };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function getPermissionDetailsAction(
  rawQuery: unknown
): Promise<ActionResult<PermissionDetailsDTO>> {
  try {
    const admin = await requireDrivePortalPermission('drive.access.manage');
    const parsed = matrixDetailQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid permission detail query.' };
    }
    const details = await loadPermissionDetails({
      userId: parsed.data.userId,
      folderId: parsed.data.folderId,
      capability: parsed.data.capability ?? null,
      workspaceId: admin.workspaceId,
    });
    if (!details) {
      return { ok: false, error: 'Employee or folder assignment record not found.' };
    }
    return { ok: true, data: details };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}
