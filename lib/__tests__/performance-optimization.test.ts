import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { getRecentPerfSamples, measurePerf } from '@/lib/perf';
import {
  isTransientDbError,
  runWithDbRetry,
} from '@/lib/server-after';
import {
  hydrateAuthUserFromDbRow,
  invalidateAuthCache,
  loadAuthUserById,
  setAuthCache,
} from '@/lib/rbac';
import {
  checkLoginThrottle,
  clearLoginThrottle,
  recordLoginFailure,
  resetInMemoryLoginThrottleForTests,
} from '@/features/auth/lib/rate-limit';

test('Architecture enforces zero Redis, Upstash, or Prisma Accelerate integrations', () => {
  const forbiddenPattern = /UPSTASH_REDIS|RATE_LIMIT_REDIS|redis-rest|@upstash\/redis|ioredis|@prisma\/extension-accelerate/;
  const scanRoots = ['lib', 'features/auth', 'features/providers', 'features/business-analytics', 'app'];
  const hits: string[] = [];

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '__tests__') walk(full);
      } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
        const txt = fs.readFileSync(full, 'utf8');
        if (forbiddenPattern.test(txt)) {
          hits.push(path.relative(process.cwd(), full));
        }
      }
    }
  };

  for (const rel of scanRoots) walk(path.join(process.cwd(), rel));
  assert.deepEqual(hits, [], `Unexpected Redis/external cache references: ${hits.join(', ')}`);
  assert.equal(fs.existsSync(path.join(process.cwd(), 'lib/cache.ts')), false);
});

test('Pure Next.js + PostgreSQL login throttle operates without Redis', async () => {
  resetInMemoryLoginThrottleForTests();
  const status = await checkLoginThrottle('perf@arthovista.in', 'fp-1');
  assert.equal(status.allowed, true);
  assert.equal(status.backend, 'memory');

  for (let i = 0; i < 8; i++) {
    await recordLoginFailure('perf@arthovista.in', 'fp-1');
  }
  const blocked = await checkLoginThrottle('perf@arthovista.in', 'fp-1');
  assert.equal(blocked.allowed, false);

  await clearLoginThrottle('perf@arthovista.in', 'fp-1');
  const cleared = await checkLoginThrottle('perf@arthovista.in', 'fp-1');
  assert.equal(cleared.allowed, true);
});

test('Request-scoped React.cache deduplication is wired across workspace loaders and analytics defaults', () => {
  const loaderSrc = fs.readFileSync(
    path.join(process.cwd(), 'lib/workspace-loader/queries.ts'),
    'utf8'
  );
  assert.ok(loaderSrc.includes("from 'react'"));
  assert.ok(/\bcache\s*\(/.test(loaderSrc));
  assert.equal(loaderSrc.includes('lib/cache'), false);

  const analyticsDefaultsSrc = fs.readFileSync(
    path.join(
      process.cwd(),
      'features/business-analytics/services/analytics-workspace.service.ts'
    ),
    'utf8'
  );
  assert.ok(analyticsDefaultsSrc.includes("from 'react'"));
  assert.ok(/\bcache\s*\(/.test(analyticsDefaultsSrc));
  assert.equal(analyticsDefaultsSrc.includes('lib/cache'), false);
});

test('Perf monitor records timing samples safely without swallowing errors', async () => {
  const val = await measurePerf('test:fast_op', async () => 42, 'action');
  assert.equal(val, 42);

  await assert.rejects(() =>
    measurePerf(
      'test:failing_op',
      async () => {
        throw new Error('boom');
      },
      'query'
    )
  );

  const samples = getRecentPerfSamples();
  assert.ok(samples.some((s) => s.operation === 'test:fast_op' && s.ok === true));
  assert.ok(samples.some((s) => s.operation === 'test:failing_op' && s.ok === false));
});

test('Auth hydration and warm cache prevent duplicate user lookups on login', async () => {
  const authUser = hydrateAuthUserFromDbRow(
    {
      id: 'u-perf-test',
      workspaceId: 'ws-1',
      name: 'Perf User',
      email: 'perf@arthovista.in',
      loginRole: 'Admin',
      roleTitle: 'Administrator',
      roleId: 'role-admin',
      departmentId: 'dept-admin',
      teamId: null,
      managerId: null,
      teamLeadId: null,
      employeeCode: 'AV-999',
      employmentType: 'FULL_TIME',
      phone: '',
      onboardingStatus: 'COMPLETED',
      offboardedAt: null,
      deletedAt: null,
      tokenVersion: 2,
      status: 'ACTIVE',
      availability: 'Available',
      avatarColor: '#635BDB',
      initials: 'PU',
      location: 'India',
      joinedDate: '2026-01-01',
      bio: '',
      role: {
        name: 'ADMIN',
        isAdmin: true,
        isSystem: true,
        rolePermissions: [{ permission: { key: 'users.view' } }],
      },
      department: { name: 'Admin' },
    },
    {
      memberProjectIds: new Set(),
      ownedProjectIds: new Set(),
      assignedTaskProjectIds: new Set(),
      directLeadReportIds: new Set(),
      directManagerReportIds: new Set(),
    }
  );

  invalidateAuthCache(authUser.id);
  setAuthCache(authUser);
  const warmHit = await loadAuthUserById(authUser.id);
  assert.equal(warmHit?.id, authUser.id);
  assert.equal(warmHit?.workspaceId, 'ws-1');
  assert.equal(warmHit?.isAdmin, true);
  invalidateAuthCache(authUser.id);
});

test('Root layout isolates WorkspaceProvider away from non-dashboard portals', () => {
  const read = (rel: string) =>
    fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

  const rootLayout = read('app/layout.tsx');
  assert.equal(rootLayout.includes('WorkspaceProvider'), false);
  assert.ok(rootLayout.includes('ToastProvider'));

  const dashboardLayout = read('app/dashboard/layout.tsx');
  assert.ok(dashboardLayout.includes('loadWorkspaceBundleForUser'));
  assert.ok(dashboardLayout.includes('WorkspaceProvider'));

  const hrLayout = read('app/hr/layout.tsx');
  assert.ok(hrLayout.includes('loadHrWorkspaceReferenceBundle'));
  assert.ok(hrLayout.includes('WorkspaceProvider'));

  const financeLayout = read('features/finance/components/layout/FinanceLayout.tsx');
  assert.equal(financeLayout.includes('useWorkspace('), false);
  assert.equal(financeLayout.includes('@/features/providers'), false);
  assert.ok(financeLayout.includes('logoutAction'));
  assert.ok(financeLayout.includes('useGlobalToasts'));

  const analyticsLayout = read(
    'features/business-analytics/components/AnalyticsPortalLayout.tsx'
  );
  assert.equal(analyticsLayout.includes('useWorkspace('), false);
  assert.equal(analyticsLayout.includes('@/features/providers'), false);
  assert.ok(analyticsLayout.includes('logoutAction'));
  assert.ok(analyticsLayout.includes('useGlobalToasts'));

  for (const driveFile of [
    'features/drive-management/components/DriveAccessManagementClient.tsx',
    'features/drive-management/components/DriveOverviewClient.tsx',
    'features/drive-management/components/DriveClientsClient.tsx',
    'features/drive-management/components/MyDriveClient.tsx',
    'features/drive-management/components/DriveFoldersDocumentsClient.tsx',
  ]) {
    const src = read(driveFile);
    assert.equal(src.includes('useWorkspace('), false);
    assert.equal(src.includes('@/features/providers'), false);
    assert.ok(src.includes('useGlobalToasts'));
  }
});

test('Perf telemetry captures structured breakdown without secrets and preserves fast warm cache paths', async () => {
  const { recordPerfMetric, getRecentPerfSamples } = await import('@/lib/perf');
  recordPerfMetric('test:breakdown_op', 42.34, {
    category: 'auth',
    ok: true,
    breakdown: {
      queryCount: 1,
      queryDurationMs: 39.2,
      authVerificationDurationMs: 1.1,
      rbacDurationMs: 2.0,
      cacheHit: false,
    },
  });

  const match = getRecentPerfSamples()
    .reverse()
    .find((s) => s.operation === 'test:breakdown_op');
  assert.ok(match);
  assert.equal(match.queryCount, 1);
  assert.equal(match.queryDurationMs, 39.2);
  assert.equal(match.authVerificationDurationMs, 1.1);
  assert.equal(match.rbacDurationMs, 2);
  assert.equal(match.cacheHit, false);

  const { loadAuthScopeRelations } = await import('@/lib/rbac');
  const adminScopes = await loadAuthScopeRelations('any-admin', true);
  assert.equal(adminScopes.memberProjectIds.size, 0);
  assert.equal(adminScopes.ownedProjectIds.size, 0);
  assert.equal(adminScopes.assignedTaskProjectIds.size, 0);
  assert.equal(adminScopes.directLeadReportIds.size, 0);
  assert.equal(adminScopes.directManagerReportIds.size, 0);
});

test('Workspace SSR bundle uses slim task list, lazy detail hydration, and Sidebar disables prefetch storms', () => {
  const read = (rel: string) =>
    fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

  const sidebar = read('components/layout/Sidebar.tsx');
  assert.ok(sidebar.includes('prefetch={false}'));

  const loginClient = read('features/auth/components/LoginClient.tsx');
  assert.equal(loginClient.includes('router.prefetch('), false);

  const loader =
    read('lib/workspace-loader.ts') +
    '\n' +
    read('lib/workspace-loader/bundle-transform.ts') +
    '\n' +
    read('lib/workspace-loader/queries.ts');
  assert.ok(loader.includes('serializeSlimTask'));
  assert.ok(loader.includes('loadWorkspaceCatalogAndMeta'));

  const provider =
    read('features/providers/components/WorkspaceProvider.tsx') +
    '\n' +
    read('features/providers/hooks/useWorkspaceTasks.ts');
  assert.ok(provider.includes('ensureTaskDetailsLoaded'));
  assert.ok(provider.includes('getTaskByIdAction'));
});

test('Global performance optimizations: selective cache invalidation, cold/warm telemetry, targeted UI updates, and prefetch guards hold', async () => {
  const { withPerf, getRecentPerfSamples } = await import('@/lib/perf');
  const { invalidateAuthCacheForUsers, setAuthCache, loadAuthUserById, invalidateAuthCache } =
    await import('@/lib/rbac');

  const uniqueOp = `test:cold_warm_${Date.now()}`;
  await withPerf(uniqueOp, async () => 1, 'action', { serviceDurationMs: 0.5 });
  await withPerf(uniqueOp, async () => 2, 'action', { serviceDurationMs: 0.5 });
  const runs = getRecentPerfSamples().filter((s) => s.operation === uniqueOp);
  assert.equal(runs.length, 2);
  assert.equal(runs[0].coldWarm, 'cold');
  assert.equal(runs[1].coldWarm, 'warm');

  const baseStub = hydrateAuthUserFromDbRow(
    {
      id: 'u-cache-keep',
      workspaceId: 'ws-1',
      name: 'Keep User',
      email: 'keep@arthovista.in',
      loginRole: 'IT',
      roleTitle: 'Engineer',
      roleId: 'role-emp',
      departmentId: 'dept-it',
      teamId: null,
      managerId: null,
      teamLeadId: null,
      employeeCode: null,
      employmentType: 'FULL_TIME',
      phone: '',
      onboardingStatus: 'COMPLETED',
      offboardedAt: null,
      deletedAt: null,
      tokenVersion: 1,
      status: 'ACTIVE',
      availability: 'Available',
      avatarColor: '#635BDB',
      initials: 'KU',
      location: 'India',
      joinedDate: '2026-01-01',
      bio: '',
      role: {
        name: 'EMPLOYEE',
        isAdmin: false,
        isSystem: true,
        rolePermissions: [],
      },
      department: { name: 'IT' },
    },
    {
      memberProjectIds: new Set(),
      ownedProjectIds: new Set(),
      assignedTaskProjectIds: new Set(),
      directLeadReportIds: new Set(),
      directManagerReportIds: new Set(),
    }
  );
  const evictedStub = { ...baseStub, id: 'u-cache-evict', email: 'evict@arthovista.in' };
  setAuthCache(baseStub);
  setAuthCache(evictedStub);
  invalidateAuthCacheForUsers([evictedStub.id]);

  // Kept user still resolves from warm cache cleanly without hitting DB
  const kept = await loadAuthUserById(baseStub.id);
  assert.equal(kept?.id, baseStub.id);
  invalidateAuthCache();

  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
  assert.ok(read('lib/workspace-loader.ts').includes('loadWorkspaceUserFeeds'));
  assert.equal(read('app/dashboard/my-tasks/page.tsx').includes("'use client'"), false);
  assert.ok(read('features/tasks/components/TaskDetailsDrawer.tsx').includes('upsertTasksInState'));
  assert.equal(read('features/tasks/components/TaskDetailsDrawer.tsx').includes('refreshWorkspace()'), false);
  assert.ok(read('features/tasks/components/MyDayPlannerClient.tsx').includes('upsertTasksInState'));
  assert.ok(read('features/business-analytics/components/AnalyticsPortalLayout.tsx').includes('prefetch={false}'));
  assert.ok(read('features/dashboard/components/OverviewClient.tsx').includes('prefetch={false}'));
});

test('Audit logs and notifications execute inline with leaf socket retry without P2024 amplification or outer batch retries', async () => {
  const { runPostWriteDurably } = await import('@/lib/server-after');
  const serverAfterSrc = fs.readFileSync(
    path.join(process.cwd(), 'lib/server-after.ts'),
    'utf8'
  );
  const auditSrc = fs.readFileSync(
    path.join(process.cwd(), 'lib/audit.ts'),
    'utf8'
  );
  const vaultAuditSrc = fs.readFileSync(
    path.join(process.cwd(), 'features/passwords/lib/audit.ts'),
    'utf8'
  );

  // Ensure no fire-and-forget Next.js after() deferral remains on notifications/audit logs
  assert.equal(/from\s+['"]next\/server['"]/.test(serverAfterSrc), false);
  assert.ok(serverAfterSrc.includes('runWithDbRetry'));
  assert.ok(auditSrc.includes('runWithDbRetry'));
  assert.ok(vaultAuditSrc.includes('runWithDbRetry'));

  // Fast-fail dropped socket errors retry once; pool-timeout (P2024) and constraints do NOT amplify latency
  assert.equal(isTransientDbError({ code: 'P1001', message: "Can't reach database server" }), true);
  assert.equal(isTransientDbError({ code: 'P1017', message: 'Server has closed the connection' }), true);
  assert.equal(isTransientDbError({ code: 'P2024', message: 'Timed out fetching a new connection' }), false);
  assert.equal(isTransientDbError({ code: 'P2002', message: 'Unique constraint failed' }), false);

  let socketAttempts = 0;
  const recovered = await runWithDbRetry(
    'test:socket-recovery',
    async () => {
      socketAttempts++;
      if (socketAttempts === 1) {
        const err = new Error('Server has closed the connection') as Error & { code: string };
        err.code = 'P1017';
        throw err;
      }
      return 'persisted';
    },
    { maxAttempts: 2, baseDelayMs: 10 }
  );
  assert.equal(recovered, 'persisted');
  assert.equal(socketAttempts, 2);

  let poolTimeoutAttempts = 0;
  await assert.rejects(() =>
    runWithDbRetry(
      'test:no-p2024-amplification',
      async () => {
        poolTimeoutAttempts++;
        const err = new Error('Timed out fetching a new connection from the connection pool') as Error & { code: string };
        err.code = 'P2024';
        throw err;
      },
      { maxAttempts: 2, baseDelayMs: 10 }
    )
  );
  assert.equal(poolTimeoutAttempts, 1);

  // Outer runPostWriteDurably never re-runs an entire multi-operation Promise.all batch on sibling failure
  let siblingWrites = 0;
  await runPostWriteDurably('test:no-outer-batch-retry', async () => {
    await Promise.all([
      Promise.resolve().then(() => {
        siblingWrites++;
      }),
      Promise.reject(Object.assign(new Error('Dropped socket'), { code: 'P1017' })),
    ]);
  });
  assert.equal(siblingWrites, 1);
});

test('Perf trace propagates traceId/requestId across async ops and route optimizations hold', async () => {
  const { runWithPerfTrace, getPerfTraceContext } = await import('@/lib/perf');

  await runWithPerfTrace({ traceId: 'tr-12345', route: '/dashboard' }, async () => {
    const ctx = getPerfTraceContext();
    assert.equal(ctx?.traceId, 'tr-12345');
    assert.equal(ctx?.route, '/dashboard');
    assert.ok(ctx?.requestId);

    await measurePerf('test:traced-op', async () => 'ok', 'auth');
    const latest = getRecentPerfSamples().at(-1);
    assert.equal(latest?.operation, 'test:traced-op');
    assert.equal(latest?.traceId, 'tr-12345');
    assert.equal(latest?.route, '/dashboard');
  });

  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
  assert.ok(read('app/api/auth/login/route.ts').includes('loginWithCredentialsService'));
  assert.ok(read('features/providers/hooks/useWorkspaceAuth.ts').includes("'/api/auth/login'"));
  assert.ok(read('features/auth/services/login.service.ts').includes('findUserWithScopesForLoginByEmail'));
  assert.ok(read('features/auth/services/auth-session.service.ts').includes('ensureSystemCatalogWithUserProbe'));
  assert.ok(read('lib/workspace-loader/queries.ts').includes('loadWorkspaceUserFeeds'));
  assert.ok(read('lib/workspace-loader/queries.ts').includes('loadWorkspaceBundleSingleQuery'));
  assert.ok(read('features/passwords/actions/vault.actions.ts').includes('ConsolidatedVaultBootstrapRow'));
  assert.ok(read('proxy.ts').includes('x-trace-id'));

  const perfSrc = read('lib/perf.ts');
  assert.equal(perfSrc.includes('crypto.randomUUID'), false);
  assert.equal(perfSrc.includes('Math.random'), false);

  const recoveryActionsSrc = read('features/passwords/actions/recovery.actions.ts');
  assert.ok(recoveryActionsSrc.includes('prisma.$transaction(['));
});

test('Dispatcher preflight CTE, slim task updates, no-op delta reference stability, and HR/Finance query scoping hold', async () => {
  const { fetchDispatcherPreflightBundle } = await import(
    '@/features/notifications/repositories/notification.repository'
  );
  const { applyDeltaToNotificationList } = await import(
    '@/features/notifications/utils/notification-sync.utils'
  );

  // 1. Dispatcher single-query preflight bundle executes $queryRaw once when supported
  let rawCallCount = 0;
  const mockRawDb = {
    $queryRaw: async () => {
      rawCallCount += 1;
      return [
        {
          contacts: [
            { id: 'u1', name: 'Alice', email: 'alice@example.com', phone: '9999999999' },
          ],
          workspacePolicy: {
            emailNotifications: true,
            deadlineReminders: false,
            commentMentions: true,
          },
          userPreferences: [],
        },
      ];
    },
  } as unknown as Parameters<typeof fetchDispatcherPreflightBundle>[0];

  const bundle = await fetchDispatcherPreflightBundle(mockRawDb, {
    workspaceId: 'default',
    userIds: ['u1'],
    skipUserLookup: false,
  });
  assert.equal(rawCallCount, 1);
  assert.equal(bundle.contacts.length, 1);
  assert.equal(bundle.contacts[0].email, 'alice@example.com');
  assert.equal(bundle.workspacePolicy.deadlineReminders, false);

  // 2. applyDeltaToNotificationList preserves identical array reference on no-op polls
  const existingItem = {
    id: 'n1',
    workspaceId: 'default',
    userId: 'u1',
    actorId: null,
    category: 'TASKS' as const,
    eventType: 'TASK_UPDATED',
    severity: 'INFO' as const,
    title: 'Task updated',
    message: 'Details',
    timestamp: '2026-12-08T10:00:00.000Z',
    read: false,
    readAt: null,
    archivedAt: null,
    link: '/dashboard/tasks',
    targetId: 't1',
    targetType: 'task',
    metadataJson: '{}',
    createdAt: '2026-12-08T10:00:00.000Z',
  };
  const currentItems = [existingItem];
  const noOp = applyDeltaToNotificationList({
    currentItems,
    newItems: [],
    stateUpdates: [{ id: 'n1', read: false, readAt: null, archivedAt: null }],
    filters: { status: 'ALL', sort: 'newest' },
    prependNewItems: true,
    maxItems: 40,
  });
  assert.equal(noOp.changed, false);
  assert.equal(noOp.items, currentItems);

  // 3. Structural guarantees on slim task updates, WorkspaceProvider, HR, and Finance
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
  assert.ok(read('features/tasks/services/task-status.service.ts').includes('updateTaskSlimReturn'));
  assert.ok(read('features/tasks/services/task.service.ts').includes('updateTaskSlimReturn'));
  assert.ok(read('features/providers/hooks/useWorkspaceTasks.ts').includes('mergeUpdatedTaskPayload'));
  assert.ok(read('features/providers/hooks/useWorkspaceNotifications.ts').includes('trackSnapshot: false'));
  assert.ok(read('features/hr/services/hr-dashboard.service.ts').includes('take: 6'));
  assert.ok(read('features/finance/services/reconciliation.service.ts').includes('groupBy'));
  assert.ok(read('features/finance/services/milestone.service.ts').includes('groupBy'));
  assert.ok(read('features/finance/services/milestone.service.ts').includes('department: { workspaceId: context.workspaceId }'));
  assert.ok(read('features/finance/services/finance-report.service.ts').includes('groupBy'));
  assert.ok(read('features/finance/services/finance-report.service.ts').includes('department: { workspaceId: context.workspaceId }'));
  assert.ok(read('features/finance/services/contract.service.ts').includes('department: { workspaceId: context.workspaceId }'));
  assert.ok(read('features/finance/services/payment-schedule.service.ts').includes('department: { workspaceId: context.workspaceId }'));
});

test('Workspace loader enforces strict multi-workspace isolation on WorkspaceNote SQL and JS assembly', async () => {
  const { buildFeedsSelectSql } = await import('@/lib/workspace-loader/sql-feeds');
  const { filterVisibleNotes } = await import('@/lib/workspace-loader/bundle-transform');

  const sql = buildFeedsSelectSql('ws-tenant-a', 'user-a', true);
  const sqlText = sql.strings.join(' ');
  assert.ok(sqlText.includes('FROM "WorkspaceNote" wn'));
  assert.ok(sqlText.includes('WHERE u."workspaceId" ='));
  assert.ok(sql.values.includes('ws-tenant-a'));

  const notes = [
    {
      id: 'n-own-ws',
      title: 'Workspace A note',
      content: 'Internal',
      projectId: null,
      taskId: null,
      mentionedUserId: null,
      authorId: 'other-user-a',
      authorLoginRole: 'Admin',
      authorWorkspaceId: 'ws-tenant-a',
      pinned: false,
      updatedAt: '2026-12-17T00:00:00.000Z',
    },
    {
      id: 'n-cross-ws',
      title: 'Workspace B secret note',
      content: 'Confidential',
      projectId: null,
      taskId: 'task-1',
      mentionedUserId: 'admin-a',
      authorId: 'user-b',
      authorLoginRole: 'Admin',
      authorWorkspaceId: 'ws-tenant-b',
      pinned: true,
      updatedAt: '2026-12-17T00:00:00.000Z',
    },
  ];

  // Even for an Admin or mentioned user, cross-workspace notes are strictly filtered out
  const adminVisible = filterVisibleNotes(
    notes,
    { id: 'admin-a', workspaceId: 'ws-tenant-a', isAdmin: true },
    new Set(['task-1'])
  );
  assert.deepEqual(
    adminVisible.map((n) => n.id),
    ['n-own-ws']
  );

  const memberVisible = filterVisibleNotes(
    notes,
    { id: 'user-a', workspaceId: 'ws-tenant-a', isAdmin: false },
    new Set(['task-1'])
  );
  assert.deepEqual(memberVisible, []);
});
