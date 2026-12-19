'use server';

import { getActionErrorMessage } from '@/lib/rbac';
import type { ActionResult } from '@/types';
import { requireDrivePortalPermission } from '../lib/authorization';
import { recordDriveActivityLog } from '../lib/audit';
import { reportFilterSchema } from '../schemas';
import {
  buildDriveReportCsv,
  generateDriveReportData,
  loadDriveAnalyticsOverview,
} from '../services/reports.service';
import type {
  DriveAnalyticsOverviewDTO,
  DriveReportTableResultDTO,
} from '../types';

export async function getDriveAnalyticsOverviewAction(): Promise<
  ActionResult<DriveAnalyticsOverviewDTO>
> {
  try {
    const admin = await requireDrivePortalPermission('drive.security.view');
    const data = await loadDriveAnalyticsOverview(admin.workspaceId);
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function generateDriveReportAction(
  rawInput: unknown
): Promise<ActionResult<DriveReportTableResultDTO>> {
  try {
    const admin = await requireDrivePortalPermission('drive.security.view');
    const parsed = reportFilterSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid report filter parameters.' };
    }
    const report = await generateDriveReportData(parsed.data, admin.workspaceId);
    return { ok: true, data: report };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}

export async function exportDriveReportCsvAction(
  rawInput: unknown
): Promise<ActionResult<{ filename: string; csvContent: string; rowCount: number }>> {
  try {
    const admin = await requireDrivePortalPermission('drive.security.view');
    const parsed = reportFilterSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: 'Invalid report export parameters.' };
    }

    const report = await generateDriveReportData(parsed.data, admin.workspaceId);
    const csvContent = buildDriveReportCsv(report);
    const slug = parsed.data.reportKind.toLowerCase().replaceAll('_', '-');
    const dateSlug = new Date().toISOString().slice(0, 10);

    await recordDriveActivityLog({
      workspaceId: admin.workspaceId,
      actorId: admin.id,
      action: 'ACTIVITY_LOGS_EXPORTED',
      targetLabel: `Exported Report CSV: ${report.title} (${report.totalCount} rows)`,
      metadata: {
        reportKind: parsed.data.reportKind,
        rowCount: report.totalCount,
      },
    });

    return {
      ok: true,
      data: {
        filename: `arthovista-drive-report-${slug}-${dateSlug}.csv`,
        csvContent,
        rowCount: report.totalCount,
      },
    };
  } catch (err) {
    return { ok: false, error: getActionErrorMessage(err) };
  }
}
