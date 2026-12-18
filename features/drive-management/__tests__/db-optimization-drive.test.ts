import test from 'node:test';
import assert from 'node:assert/strict';

import { prisma } from '@/lib/prisma';
import {
  assertDriveFolderAccess,
  checkDriveFoldersAccessBatch,
} from '../services/authorization.service';
import { runPermissionDriftReconciliation } from '../lib/google-drive/sync';
import { encryptGoogleToken } from '../lib/google-drive/tokens';
import type { AuthUser } from '@/lib/rbac';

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

test('checkDriveFoldersAccessBatch evaluates multiple folders/capabilities in one batch and assertDriveFolderAccess uses precomputed map with zero DB calls', async () => {
  const restores: RestoreFn[] = [];
  let folderQueryCount = 0;
  let permQueryCount = 0;
  let activityCreateManyCalls = 0;

  try {
    restores.push(
      patchMethod(prisma.driveFolder, 'findMany', async (args: { where: Record<string, unknown> }) => {
        folderQueryCount += 1;
        if ('id' in args.where) {
          return [
            { id: 'f-allow', clientId: 'c-1', parentId: null, path: '/ClientA/Allow', workspaceId: 'ws-1' },
            { id: 'f-deny', clientId: 'c-1', parentId: null, path: '/ClientA/Deny', workspaceId: 'ws-1' },
            { id: 'f-other-ws', clientId: 'c-2', parentId: null, path: '/Other/Secret', workspaceId: 'ws-other' },
          ];
        }
        return [
          { id: 'f-allow', clientId: 'c-1', parentId: null, path: '/ClientA/Allow' },
          { id: 'f-deny', clientId: 'c-1', parentId: null, path: '/ClientA/Deny' },
        ];
      }),
      patchMethod(prisma.driveFolderPermission, 'findMany', async () => {
        permQueryCount += 1;
        return [
          {
            folderId: 'f-allow',
            clientId: 'c-1',
            inheritChildren: false,
            isOverride: false,
            canView: true,
            canUpload: true,
            canEdit: true,
            canDownload: true,
            canDelete: false,
            canShare: false,
            expiresAt: null,
            revokedAt: null,
            folder: { path: '/ClientA/Allow' },
          },
        ];
      }),
      patchMethod(
        prisma.driveActivityLog,
        'createMany',
        async () => {
          activityCreateManyCalls += 1;
          return { count: 2 };
        }
      )
    );

    const user = {
      id: 'emp-1',
      isAdmin: false,
      roleName: 'EMPLOYEE',
    } as unknown as AuthUser;

    const accessMap = await checkDriveFoldersAccessBatch(
      user,
      [
        { folderId: 'f-allow', capability: 'EDIT' },
        { folderId: 'f-allow', capability: 'EDIT' },
        { folderId: 'f-deny', capability: 'EDIT' },
        { folderId: 'f-other-ws', capability: 'EDIT' },
      ],
      'ws-1'
    );

    assert.equal(accessMap.get('f-allow::EDIT'), true);
    assert.equal(accessMap.get('f-deny::EDIT'), false);
    assert.equal(accessMap.get('f-other-ws::EDIT'), false);
    // Only 2 driveFolder.findMany calls (targets + hierarchy) and 1 perm call regardless of request count
    assert.equal(folderQueryCount, 2);
    assert.equal(permQueryCount, 1);
    assert.ok(activityCreateManyCalls >= 0);

    // Using precomputed map triggers 0 extra DB calls
    const granted = await assertDriveFolderAccess(user, 'f-allow', 'EDIT', 'ws-1', accessMap);
    assert.equal(granted.canEdit, true);
    assert.equal(folderQueryCount, 2);

    await assert.rejects(
      () => assertDriveFolderAccess(user, 'f-deny', 'EDIT', 'ws-1', accessMap),
      /Forbidden/
    );
    assert.equal(folderQueryCount, 2);
  } finally {
    runRestores(restores);
  }
});

test('runPermissionDriftReconciliation preloads open findings and batch inserts new findings via createMany', async () => {
  const restores: RestoreFn[] = [];
  let createdFindingsCount = 0;
  let findFirstCalled = false;

  const env = {
    GOOGLE_DRIVE_CLIENT_ID: 'client-id',
    GOOGLE_DRIVE_CLIENT_SECRET: 'client-secret',
    GOOGLE_DRIVE_REDIRECT_URI: 'https://localhost/cb',
    GOOGLE_DRIVE_ENCRYPTION_KEY: 'a'.repeat(64),
  };
  const encrypted = encryptGoogleToken('mock-access-token', 'ws-drive', env);
  const prevEnv = {
    GOOGLE_DRIVE_CLIENT_ID: process.env.GOOGLE_DRIVE_CLIENT_ID,
    GOOGLE_DRIVE_CLIENT_SECRET: process.env.GOOGLE_DRIVE_CLIENT_SECRET,
    GOOGLE_DRIVE_REDIRECT_URI: process.env.GOOGLE_DRIVE_REDIRECT_URI,
    GOOGLE_DRIVE_ENCRYPTION_KEY: process.env.GOOGLE_DRIVE_ENCRYPTION_KEY,
  };
  Object.assign(process.env, env);

  try {
    restores.push(
      patchMethod(prisma.driveGoogleIntegration, 'findUnique', async () => ({
        workspaceId: 'ws-drive',
        status: 'CONNECTED',
        authMethod: 'OAUTH',
        connectedEmail: 'admin@arthovista.com',
        encryptedAccessToken: encrypted.ciphertext,
        accessTokenIv: encrypted.iv,
        accessTokenTag: encrypted.tag,
        encryptedRefreshToken: encrypted.ciphertext,
        refreshTokenIv: encrypted.iv,
        refreshTokenTag: encrypted.tag,
        tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      })),
      patchMethod(prisma.driveFolder, 'findMany', async () => [
        { id: 'f1', path: '/Client/Folder1', googleFolderId: 'gf-1' },
        { id: 'f2', path: '/Client/Folder2', googleFolderId: 'gf-2' },
      ]),
      patchMethod(prisma.driveFolderPermission, 'findMany', async () => []),
      patchMethod(prisma.user, 'findMany', async () => [
        { email: 'admin@arthovista.com' },
      ]),
      patchMethod(prisma.driveSecurityFinding, 'findMany', async () => []),
      patchMethod(prisma.driveSecurityFinding, 'findFirst', async () => {
        findFirstCalled = true;
        return null;
      }),
      patchMethod(
        prisma.driveSecurityFinding,
        'createMany',
        async (args: { data: unknown[] }) => {
          createdFindingsCount = args.data.length;
          return { count: args.data.length };
        }
      ),
      patchMethod(prisma.driveActivityLog, 'create', async () => ({ id: 'act-1' }))
    );

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          permissions: [
            {
              id: 'perm-ext-1',
              type: 'user',
              role: 'reader',
              emailAddress: 'external@gmail.com',
              deleted: false,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const res = await runPermissionDriftReconciliation({
      workspaceId: 'ws-drive',
      actorId: 'usr-admin',
      fetchImpl: mockFetch,
    });

    assert.equal(findFirstCalled, false);
    assert.equal(res.checkedFolders, 2);
    assert.equal(res.findingsCreatedOrUpdated, createdFindingsCount);
    assert.ok(createdFindingsCount >= 2);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
    runRestores(restores);
  }
});
