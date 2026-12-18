import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildAuditLogWorkspaceWhere } from '../../audit/repositories/audit.repository';
import { createEmptyPhase3FinanceDataset } from '../../business-analytics/repositories/analytics.repository';
import {
  goalIdQuerySchema,
  scheduledExecutionRetrySchema,
} from '../../business-analytics/schemas';

const REPO_ROOT = process.cwd();

test('audit repository isolates non-default workspace audit logs strictly by actor workspace', () => {
  const defaultWhere = buildAuditLogWorkspaceWhere('default');
  assert.ok('OR' in defaultWhere);

  const isolatedWhere = buildAuditLogWorkspaceWhere('ws-tenant-2');
  assert.deepEqual(isolatedWhere, { actor: { workspaceId: 'ws-tenant-2' } });
});

test('workspace.actions delegates audit & analytics to feature services and workspace-loader scopes audit logs', () => {
  const workspaceActionsSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'features/providers/actions/workspace.actions.ts'),
    'utf8'
  );
  const loaderSrc =
    fs.readFileSync(path.join(REPO_ROOT, 'lib/workspace-loader.ts'), 'utf8') +
    '\n' +
    fs.readFileSync(
      path.join(REPO_ROOT, 'lib/workspace-loader/sql-feeds.ts'),
      'utf8'
    );

  assert.ok(workspaceActionsSrc.includes('getAuditLogsService'));
  assert.ok(workspaceActionsSrc.includes('getAnalyticsSummaryService'));
  assert.equal(workspaceActionsSrc.includes('prisma.auditLog.findMany'), false);
  assert.ok(
    loaderSrc.includes('buildAuditLogWorkspaceWhere') ||
      (loaderSrc.includes('FROM "AuditLog"') &&
        loaderSrc.includes('au."workspaceId" = ${workspaceId}'))
  );
});

test('analytics, reports, and business-analytics enforce Zod validation, O(T) aggregation, timeouts, and dynamic imports', () => {
  const reportsClientSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'features/reports/components/ReportsClient.tsx'),
    'utf8'
  );
  const overviewClientSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'features/dashboard/components/OverviewClient.tsx'),
    'utf8'
  );
  const analyticsClientSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'features/analytics/components/AnalyticsClient.tsx'),
    'utf8'
  );
  const deliverySvcSrc = fs.readFileSync(
    path.join(
      REPO_ROOT,
      'features/business-analytics/services/scheduled-report-delivery.service.ts'
    ),
    'utf8'
  );
  const salesSvcSrc = fs.readFileSync(
    path.join(
      REPO_ROOT,
      'features/business-analytics/services/sales-analytics.service.ts'
    ),
    'utf8'
  );

  assert.ok(reportsClientSrc.includes('buildProjectTaskStatsMap'));
  assert.ok(reportsClientSrc.includes('exportTasksReportAction'));
  assert.ok(analyticsClientSrc.includes('ProgressBar'));
  assert.equal(overviewClientSrc.includes("tasks.filter((t) => t.status === 'Completed')"), false);
  assert.ok(deliverySvcSrc.includes('AbortSignal.timeout(15000)'));
  assert.ok(salesSvcSrc.includes('createEmptyPhase3FinanceDataset'));

  const emptyDataset = createEmptyPhase3FinanceDataset();
  assert.deepEqual(emptyDataset, {
    schedules: [],
    installments: [],
    manualPayments: [],
    gatewayTransactions: [],
    refunds: [],
  });

  assert.equal(goalIdQuerySchema.safeParse({ goalId: '' }).success, false);
  assert.equal(goalIdQuerySchema.safeParse({ goalId: 'goal-1' }).success, true);
  assert.equal(scheduledExecutionRetrySchema.safeParse({ executionId: '' }).success, false);
  assert.equal(
    scheduledExecutionRetrySchema.safeParse({ executionId: 'exec-1' }).success,
    true
  );
});
