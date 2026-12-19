'use server';

import { getActionErrorMessage } from '@/lib/rbac';
import type { ActionResult } from '@/types';
import { requireDrivePortalPermission } from '../lib/authorization';
import {
  employeeIdQuerySchema,
  teamAccessFilterSchema,
} from '../schemas';
import {
  loadEmployeeAccessDetails,
  loadTeamAccessData,
} from '../services/team-access.service';
import type {
  EmployeeAccessDetailsDTO,
  TeamAccessAnalyticsDTO,
  TeamAccessResultDTO,
} from '../types';

export async function getTeamAccessAction(
  rawFilters?: unknown
): Promise<ActionResult<TeamAccessResultDTO>> {
  try {
    const admin = await requireDrivePortalPermission('drive.access.manage');
    const parsed = teamAccessFilterSchema.safeParse(rawFilters ?? {});
    if (!parsed.success) {
      return { ok: false, error: 'Invalid Team Access filter parameters.' };
    }
    const data = await loadTeamAccessData({
      ...parsed.data,
      workspaceId: admin.workspaceId,
    });
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function getEmployeeAccessDetailsAction(
  rawInput: unknown
): Promise<ActionResult<EmployeeAccessDetailsDTO>> {
  try {
    const admin = await requireDrivePortalPermission('drive.access.manage');
    const parsed =
      typeof rawInput === 'string'
        ? employeeIdQuerySchema.safeParse({ userId: rawInput })
        : employeeIdQuerySchema.safeParse(rawInput);

    if (!parsed.success) {
      return { ok: false, error: 'Invalid employee ID.' };
    }

    const details = await loadEmployeeAccessDetails(parsed.data.userId, admin.workspaceId);
    if (!details) {
      return { ok: false, error: 'Employee record not found.' };
    }
    return { ok: true, data: details };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function getTeamAccessAnalyticsAction(): Promise<
  ActionResult<TeamAccessAnalyticsDTO>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.access.manage');
    const data = await loadTeamAccessData({ workspaceId: admin.workspaceId });
    return { ok: true, data: data.analytics };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}
