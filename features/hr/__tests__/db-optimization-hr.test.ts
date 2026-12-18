import test from 'node:test';
import assert from 'node:assert/strict';

import { prisma } from '@/lib/prisma';
import {
  getOnboardingDashboardData,
  listOnboardingTemplates,
} from '../services/onboarding.service';
import {
  getOffboardingDashboardData,
  getOffboardingHandoverInventory,
} from '../services/offboarding.service';
import { getWorkspaceAttendanceSummaryStats } from '../hrms/services/attendance/attendance.service';

type RestoreFn = () => void;

function patchMethod<T extends object, K extends keyof T>(
  obj: T,
  key: K,
  replacement: unknown
): RestoreFn {
  const original = obj[key];
  Object.defineProperty(obj, key, {
    value: replacement,
    configurable: true,
    writable: true,
  });
  return () => {
    Object.defineProperty(obj, key, {
      value: original,
      configurable: true,
      writable: true,
    });
  };
}

function runRestores(restores: RestoreFn[]): void {
  while (restores.length > 0) {
    const fn = restores.pop();
    fn?.();
  }
}

const MOCK_TEMPLATE_ROW = {
  id: 'tpl-default',
  workspaceId: 'ws-1',
  name: 'General Onboarding',
  description: null,
  departmentId: null,
  department: null,
  employmentType: null,
  requiredDocCategories: 'IDENTITY',
  isDefault: true,
  isActive: true,
  isArchived: false,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  items: [],
  _count: { onboardings: 0 },
};

test('listOnboardingTemplates pushes isArchived and isActive filters into Prisma where clause', async () => {
  const restores: RestoreFn[] = [];
  const capturedCalls: Array<Record<string, unknown>> = [];

  try {
    restores.push(
      patchMethod(prisma.onboardingTemplate, 'count', async () => 5),
      patchMethod(
        prisma.onboardingTemplate,
        'findMany',
        async (args: Record<string, unknown>) => {
          capturedCalls.push(args);
          return [MOCK_TEMPLATE_ROW];
        }
      )
    );

    await listOnboardingTemplates('ws-1', {
      includeArchived: false,
      activeOnly: true,
    });
    assert.ok(
      capturedCalls.some(
        (c) =>
          (c.where as Record<string, unknown>)?.workspaceId === 'ws-1' &&
          (c.where as Record<string, unknown>)?.isActive === true &&
          (c.where as Record<string, unknown>)?.isArchived === false
      )
    );

    const beforeSecond = capturedCalls.length;
    await listOnboardingTemplates('ws-1', {
      includeArchived: true,
      activeOnly: false,
    });
    assert.deepEqual(capturedCalls.at(-1)?.where, {
      workspaceId: 'ws-1',
    });
    assert.ok(capturedCalls.length > beforeSecond);
  } finally {
    runRestores(restores);
  }
});

test('getOnboardingDashboardData uses SQL groupBy/aggregate/count, pushes filters & skip/take, and returns uncapped awaitingOnboarding count', async () => {
  const restores: RestoreFn[] = [];
  let capturedFindManyArgs: Record<string, unknown> | undefined;
  let capturedCountArgs: Record<string, unknown> | undefined;

  try {
    restores.push(
      patchMethod(prisma.onboardingTemplate, 'count', async () => 5),
      patchMethod(prisma.onboardingTemplate, 'findMany', async () => [
        MOCK_TEMPLATE_ROW,
      ]),
      patchMethod(prisma.employeeOnboarding, 'groupBy', async () => [
        { status: 'NOT_STARTED', _count: { _all: 3 } },
        { status: 'IN_PROGRESS', _count: { _all: 7 } },
        { status: 'COMPLETED', _count: { _all: 12 } },
      ]),
      patchMethod(prisma.employeeOnboarding, 'aggregate', async () => ({
        _avg: { progressPct: 68.6 },
      })),
      patchMethod(prisma.employeeOnboardingItem, 'count', async () => 4),
      patchMethod(
        prisma.employeeOnboarding,
        'count',
        async (args?: Record<string, unknown>) => {
          if (args && 'where' in args && (args.where as { joiningDate?: unknown }).joiningDate) {
            return 2; // upcomingJoinings
          }
          capturedCountArgs = args;
          return 25;
        }
      ),
      patchMethod(prisma.user, 'count', async () => 47), // > 30 preview cap
      patchMethod(
        prisma.employeeOnboarding,
        'findMany',
        async (args: Record<string, unknown>) => {
          capturedFindManyArgs = args;
          return [];
        }
      ),
      patchMethod(prisma.user, 'findMany', async () => [])
    );

    const res = await getOnboardingDashboardData('ws-1', {
      status: 'IN_PROGRESS',
      departmentId: 'dept-eng',
      search: 'alice',
      page: 2,
      pageSize: 10,
    });

    assert.equal(res.metrics.awaitingOnboarding, 47);
    assert.equal(res.metrics.inProgress, 10);
    assert.equal(res.metrics.completedOnboarding, 12);
    assert.equal(res.metrics.overdueTasks, 4);
    assert.equal(res.metrics.upcomingJoinings, 2);
    assert.equal(res.metrics.averageCompletionPct, 69);
    assert.equal(res.total, 25);
    assert.equal(res.page, 2);
    assert.equal(res.pageSize, 10);

    assert.equal(capturedFindManyArgs?.skip, 10);
    assert.equal(capturedFindManyArgs?.take, 10);
    assert.deepEqual(capturedFindManyArgs?.where, capturedCountArgs?.where);

    const where = capturedFindManyArgs?.where as Record<string, unknown>;
    assert.equal(where.workspaceId, 'ws-1');
    assert.equal(where.status, 'IN_PROGRESS');
    assert.ok(where.employee);
  } finally {
    runRestores(restores);
  }
});

test('getOffboardingDashboardData computes metrics via SQL counts without loading all cases and handles empty datasets', async () => {
  const restores: RestoreFn[] = [];
  const countWheres: Array<Record<string, unknown>> = [];
  let capturedFindManyArgs: Record<string, unknown> | undefined;

  try {
    const counts = [6, 2, 3, 1, 4, 0];
    let idx = 0;
    restores.push(
      patchMethod(
        prisma.offboardingCase,
        'count',
        async (args?: Record<string, unknown>) => {
          countWheres.push((args?.where as Record<string, unknown>) ?? {});
          return counts[idx++] ?? 0;
        }
      ),
      patchMethod(
        prisma.offboardingCase,
        'findMany',
        async (args: Record<string, unknown>) => {
          capturedFindManyArgs = args;
          return [];
        }
      ),
      patchMethod(prisma.offboardingChecklistTemplate, 'findMany', async () => []),
      patchMethod(prisma.offboardingChecklistTemplate, 'findFirst', async () => ({
        id: 'tpl-default',
        items: [{ id: 'item-1' }],
      }))
    );

    const res = await getOffboardingDashboardData('ws-off', {
      status: 'ALL',
      exitType: 'ALL',
      page: 2,
      pageSize: 15,
    });

    assert.equal(countWheres.length, 6);
    assert.equal(res.metrics.activeCases, 6);
    assert.equal(res.metrics.pendingApprovals, 2);
    assert.equal(res.metrics.upcomingLastWorkingDays, 3);
    assert.equal(res.metrics.inProgressHandovers, 1);
    assert.equal(res.metrics.completedExits, 4);
    assert.equal(res.cases.total, 0);
    assert.deepEqual(res.cases.items, []);
    assert.equal(capturedFindManyArgs?.skip, 15);
    assert.equal(capturedFindManyArgs?.take, 15);
  } finally {
    runRestores(restores);
  }
});

test('getOffboardingHandoverInventory enforces workspaceId isolation across every relation query', async () => {
  const restores: RestoreFn[] = [];
  const capturedWheres: Record<string, unknown> = {};

  try {
    restores.push(
      patchMethod(prisma.user, 'findFirst', async (args: Record<string, unknown>) => {
        capturedWheres.userFindFirst = args.where;
        return null;
      }),
      patchMethod(prisma.project, 'findMany', async (args: Record<string, unknown>) => {
        capturedWheres.projectFindMany = args.where;
        return [];
      }),
      patchMethod(prisma.projectMember, 'findMany', async (args: Record<string, unknown>) => {
        capturedWheres.projectMemberFindMany = args.where;
        return [];
      }),
      patchMethod(prisma.task, 'findMany', async (args: Record<string, unknown>) => {
        capturedWheres.taskFindMany = args.where;
        return [];
      }),
      patchMethod(prisma.task, 'count', async (args: Record<string, unknown>) => {
        if (!capturedWheres.taskCountFirst) {
          capturedWheres.taskCountFirst = args.where;
        } else {
          capturedWheres.taskCountSecond = args.where;
        }
        return 0;
      }),
      patchMethod(prisma.team, 'findMany', async (args: Record<string, unknown>) => {
        capturedWheres.teamFindMany = args.where;
        return [];
      }),
      patchMethod(prisma.department, 'findMany', async (args: Record<string, unknown>) => {
        capturedWheres.departmentFindMany = args.where;
        return [];
      }),
      patchMethod(prisma.user, 'findMany', async (args: Record<string, unknown>) => {
        if (!capturedWheres.userFindManyFirst) {
          capturedWheres.userFindManyFirst = args.where;
        } else {
          capturedWheres.userFindManySecond = args.where;
        }
        return [];
      }),
      patchMethod(prisma.financeModuleAccess, 'findUnique', async () => null),
      patchMethod(prisma.driveFolderPermission, 'count', async () => 0),
      patchMethod(prisma.vaultMember, 'findMany', async () => []),
      patchMethod(prisma.vaultDevice, 'count', async () => 0)
    );

    const inv = await getOffboardingHandoverInventory('ws-isolated', 'emp-other-ws');
    assert.equal(inv.accessSnapshot.userStatus, 'INACTIVE');
    assert.deepEqual(capturedWheres.userFindFirst, {
      id: 'emp-other-ws',
      workspaceId: 'ws-isolated',
    });
    assert.deepEqual(capturedWheres.departmentFindMany, {
      workspaceId: 'ws-isolated',
      headId: 'emp-other-ws',
    });
    assert.deepEqual(capturedWheres.teamFindMany, {
      workspaceId: 'ws-isolated',
      leadId: 'emp-other-ws',
    });
    assert.ok(
      JSON.stringify(capturedWheres.projectFindMany).includes('ws-isolated')
    );
    assert.ok(
      JSON.stringify(capturedWheres.projectMemberFindMany).includes('ws-isolated')
    );
    assert.ok(
      JSON.stringify(capturedWheres.taskFindMany).includes('ws-isolated')
    );
  } finally {
    runRestores(restores);
  }
});

test('getWorkspaceAttendanceSummaryStats aggregates statuses via SQL groupBy', async () => {
  const restores: RestoreFn[] = [];
  let groupByArgs: Record<string, unknown> | undefined;
  let findManyCalled = false;

  try {
    restores.push(
      patchMethod(prisma.hrmsPolicySettings, 'upsert', async () => ({
        workspaceId: 'ws-hr',
        officeName: 'ArthoVista HQ',
        officeLatitude: 28.6139,
        officeLongitude: 77.209,
        geofenceRadiusMeters: 100,
        enforceGeofence: true,
        shiftStartTime: '10:00',
        shiftEndTime: '18:15',
        graceMinutes: 10,
        standardMinutes: 495,
        halfDayMinMinutes: 240,
        overtimeThresholdMins: 540,
        workingDaysJson: '["MON","TUE","WED","THU","FRI","SAT"]',
        timezone: 'Asia/Kolkata',
        updatedAt: new Date('2026-12-17T00:00:00Z'),
      })),
      patchMethod(prisma.user, 'count', async () => 20),
      patchMethod(prisma.attendanceRecord, 'findMany', async () => {
        findManyCalled = true;
        return [];
      }),
      patchMethod(
        prisma.attendanceRecord,
        'groupBy',
        async (args: Record<string, unknown>) => {
          groupByArgs = args;
          return [
            { status: 'PRESENT', _count: { _all: 11 } },
            { status: 'LATE', _count: { _all: 2 } },
            { status: 'HALF_DAY', _count: { _all: 1 } },
            { status: 'ON_LEAVE', _count: { _all: 3 } },
          ];
        }
      ),
      patchMethod(prisma.attendanceCorrectionRequest, 'count', async () => 2),
      patchMethod(prisma.leaveRequest, 'count', async () => 4),
      patchMethod(prisma.employeeBiometric, 'count', async () => 18)
    );

    const summary = await getWorkspaceAttendanceSummaryStats('ws-hr');

    assert.equal(findManyCalled, false);
    assert.deepEqual(groupByArgs?.by, ['status']);
    assert.equal(summary.totalEmployees, 20);
    assert.equal(summary.presentToday, 13); // PRESENT (11) + LATE (2)
    assert.equal(summary.lateToday, 2);
    assert.equal(summary.halfDayToday, 1);
    assert.equal(summary.onLeaveToday, 3);
    assert.equal(summary.absentToday, 3); // 20 - (11 + 2 + 1 + 3)
    assert.equal(summary.pendingCorrections, 2);
    assert.equal(summary.pendingLeaves, 4);
    assert.equal(summary.enrolledBiometricsCount, 18);
  } finally {
    runRestores(restores);
  }
});
