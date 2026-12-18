import test from 'node:test';
import assert from 'node:assert/strict';

import { prisma } from '@/lib/prisma';
import { resetBootstrapCache } from '@/lib/bootstrap';
import { syncCrmEmployeesBatch } from '../services/integration/crm-sync.service';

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
    restores.pop()?.();
  }
}

test('syncCrmEmployeesBatch rejects deleted users with 403 before mutating and batches creates/audits for valid batches', async () => {
  const restores: RestoreFn[] = [];
  const g = globalThis as unknown as { __arthovistaCatalogVerified?: boolean };
  const prevVerified = g.__arthovistaCatalogVerified;
  g.__arthovistaCatalogVerified = true;

  let userCreateCalls = 0;
  let userCreateManyReturnCalls = 0;
  let auditCreateManyCount = 0;
  let updatedExistingPhone: string | undefined;

  try {
    // 1. Deleted user inside batch triggers 403 with zero mutations
    restores.push(
      patchMethod(prisma.user, 'findMany', async (args: { where: Record<string, unknown> }) => {
        if ('email' in args.where) {
          return [
            {
              id: 'u-del',
              email: 'removed@arthovista.com',
              name: 'Removed User',
              employeeCode: 'AV-EMP-0001',
              phone: '',
              status: 'INACTIVE',
              deletedAt: new Date('2026-12-01T00:00:00Z'),
              role: { name: 'EMPLOYEE' },
              department: { name: 'Sales' },
            },
          ];
        }
        return [{ employeeCode: 'AV-EMP-0001' }];
      }),
      patchMethod(prisma.role, 'findUnique', async () => ({
        id: 'role-emp',
        name: 'EMPLOYEE',
      })),
      patchMethod(prisma.department, 'findMany', async () => [
        { id: 'dept-sales', name: 'Sales' },
      ]),
      patchMethod(prisma.user, 'create', async () => {
        userCreateCalls += 1;
        return {};
      })
    );

    await assert.rejects(
      () =>
        syncCrmEmployeesBatch(
          [
            { email: 'removed@arthovista.com', name: 'Removed User' },
            { email: 'newbie@arthovista.com', name: 'Newbie' },
          ],
          'ws-crm'
        ),
      (err: unknown) =>
        err instanceof Error &&
        err.name === 'AuthError' &&
        (err as { status?: number }).status === 403
    );
    assert.equal(userCreateCalls, 0);

    // 2. Valid batch: 1 existing user missing phone, 2 new users (with duplicate email inside batch)
    runRestores(restores);
    restores.push(
      patchMethod(prisma.user, 'findMany', async (args: { where: Record<string, unknown> }) => {
        if ('email' in args.where) {
          return [
            {
              id: 'u-existing',
              email: 'existing@arthovista.com',
              name: 'Existing Rep',
              employeeCode: 'AV-EMP-0005',
              phone: '',
              status: 'ACTIVE',
              deletedAt: null,
              role: { name: 'MANAGER' }, // never overwritten
              department: { name: 'Marketing' }, // never overwritten
            },
          ];
        }
        return [{ employeeCode: 'AV-EMP-0005' }];
      }),
      patchMethod(prisma.role, 'findUnique', async () => ({
        id: 'role-emp',
        name: 'EMPLOYEE',
      })),
      patchMethod(prisma.department, 'findMany', async () => [
        { id: 'dept-sales', name: 'Sales' },
        { id: 'dept-rev', name: 'Revenue Ops' },
      ]),
      patchMethod(prisma.department, 'createMany', async () => ({ count: 1 })),
      patchMethod(prisma.user, 'update', async (args: { data: { phone?: string } }) => {
        updatedExistingPhone = args.data.phone;
        return { employeeCode: 'AV-EMP-0005' };
      }),
      patchMethod(
        prisma.user,
        'createManyAndReturn',
        async (args: { data: Array<{ email: string; name: string; employeeCode: string; status: string }> }) => {
          userCreateManyReturnCalls += 1;
          return args.data.map((row, idx) => ({
            id: `u-created-${idx + 1}`,
            email: row.email,
            name: row.name,
            employeeCode: row.employeeCode,
            status: row.status,
          }));
        }
      ),
      patchMethod(prisma.auditLog, 'createMany', async (args: { data: unknown[] }) => {
        auditCreateManyCount = args.data.length;
        return { count: args.data.length };
      })
    );

    const res = await syncCrmEmployeesBatch(
      [
        {
          email: 'existing@arthovista.com',
          name: 'Existing Rep',
          phone: '9876543210',
          departmentName: 'Sales',
          crmRole: 'Admin',
        },
        {
          email: 'alice@arthovista.com',
          name: 'Alice CRM',
          departmentName: 'Revenue Ops',
        },
        {
          email: 'ALICE@arthovista.com', // duplicate inside same batch -> deduplicated!
          name: 'Alice CRM Duplicate',
        },
        {
          email: 'bob@arthovista.com',
          name: 'Bob CRM',
        },
      ],
      'ws-crm'
    );

    assert.equal(userCreateCalls, 0);
    assert.equal(userCreateManyReturnCalls, 1);
    assert.equal(res.createdCount, 2);
    assert.equal(res.existingCount, 2); // existing + duplicate entry
    assert.equal(res.synced.length, 4);
    assert.equal(res.synced[0]?.roleName, 'MANAGER'); // existing role preserved
    assert.equal(res.synced[0]?.departmentName, 'Marketing'); // existing dept preserved
    assert.equal(updatedExistingPhone, '9876543210');
    assert.equal(res.synced[1]?.employeeCode, 'AV-EMP-0006');
    assert.equal(res.synced[3]?.employeeCode, 'AV-EMP-0007');
    assert.equal(auditCreateManyCount, 2);
  } finally {
    if (prevVerified === undefined) {
      resetBootstrapCache();
    } else {
      g.__arthovistaCatalogVerified = prevVerified;
    }
    runRestores(restores);
  }
});
