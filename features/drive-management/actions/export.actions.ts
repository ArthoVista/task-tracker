'use server';

import { getActionErrorMessage } from '@/lib/rbac';
import type { ActionResult } from '@/types';
import { requireDrivePortalPermission } from '../lib/authorization';
import { recordDriveActivityLog } from '../lib/audit';
import { matrixFilterSchema, teamAccessFilterSchema } from '../schemas';
import {
  buildPermissionMatrixCsv,
  buildTeamAccessCsv,
} from '../services/export.service';
import { loadAllMatchedMatrixEntries } from '../services/matrix.service';
import { loadTeamAccessData } from '../services/team-access.service';

export async function exportPermissionMatrixAction(
  rawFilters?: unknown
): Promise<ActionResult<{ filename: string; csvContent: string; rowCount: number }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.security.view');
    const parsed = matrixFilterSchema.safeParse(rawFilters ?? {});
    if (!parsed.success) {
      return { ok: false, error: 'Invalid matrix export filter parameters.' };
    }

    const entries = await loadAllMatchedMatrixEntries({
      ...parsed.data,
      workspaceId: admin.workspaceId,
    });
    const csvContent = buildPermissionMatrixCsv(entries);
    const dateSlug = new Date().toISOString().slice(0, 10);

    await recordDriveActivityLog({
      workspaceId: admin.workspaceId,
      actorId: admin.id,
      action: 'PERMISSION_EXPORTED',
      targetLabel: `Permission Matrix CSV (${entries.length} rows)`,
      metadata: {
        exportType: 'PERMISSION_MATRIX',
        viewMode: parsed.data.viewMode,
        rowCount: entries.length,
      },
    });

    return {
      ok: true,
      data: {
        filename: `arthovista-permission-matrix-${dateSlug}.csv`,
        csvContent,
        rowCount: entries.length,
      },
    };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function exportTeamAccessAction(
  rawFilters?: unknown
): Promise<ActionResult<{ filename: string; csvContent: string; rowCount: number }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.security.view');
    const parsed = teamAccessFilterSchema.safeParse(rawFilters ?? {});
    if (!parsed.success) {
      return { ok: false, error: 'Invalid team export filter parameters.' };
    }

    const data = await loadTeamAccessData({
      ...parsed.data,
      workspaceId: admin.workspaceId,
    });
    const csvContent = buildTeamAccessCsv(data.members);
    const dateSlug = new Date().toISOString().slice(0, 10);

    await recordDriveActivityLog({
      workspaceId: admin.workspaceId,
      actorId: admin.id,
      action: 'PERMISSION_EXPORTED',
      targetLabel: `Team Access CSV (${data.members.length} rows)`,
      metadata: {
        exportType: 'TEAM_ACCESS',
        rowCount: data.members.length,
      },
    });

    return {
      ok: true,
      data: {
        filename: `arthovista-team-access-${dateSlug}.csv`,
        csvContent,
        rowCount: data.members.length,
      },
    };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}
