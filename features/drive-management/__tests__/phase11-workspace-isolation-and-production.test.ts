import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { resolveDriveWorkspaceId } from '../repositories/drive.repository';
import { resolveDrivePortalAuthorizationForUser } from '../lib/authorization';
import { resolveAuthoritativeProviderStatus } from '../lib/integration';
import { checkPrivateStorageHealth } from '../lib/storage';
import { evaluateEffectiveFolderPermission } from '../services/authorization.service';
import {
  computeExponentialBackoffMs,
  DriveWorkspaceSyncScheduler,
  inspectFileSecurityMetadata,
} from '../lib/google-drive/scheduler';

describe('Phase 11: Workspace Isolation & Production Readiness', () => {
  it('rejects missing or blank workspaceId in resolveDriveWorkspaceId', () => {
    assert.throws(() => resolveDriveWorkspaceId(undefined), /Workspace context is required/);
    assert.throws(() => resolveDriveWorkspaceId(null), /Workspace context is required/);
    assert.throws(() => resolveDriveWorkspaceId(''), /Workspace context is required/);
    assert.throws(() => resolveDriveWorkspaceId('   '), /Workspace context is required/);
    assert.equal(resolveDriveWorkspaceId(' ws-alpha '), 'ws-alpha');
  });

  it('denies cross-workspace and missing-workspace portal access', () => {
    const user = {
      id: 'u-1',
      workspaceId: 'ws-a',
      status: 'ACTIVE' as const,
      deletedAt: null,
      isAdmin: true,
      roleName: 'ADMIN',
      permissions: ['drive.portal.view' as const],
    };

    const crossWs = resolveDrivePortalAuthorizationForUser(user, 'ws-b');
    assert.equal(crossWs.authorized, false);
    if (!crossWs.authorized) {
      assert.equal(crossWs.reason, 'WORKSPACE_MISMATCH');
    }

    const noWsUser = { ...user, workspaceId: '' };
    const missingWs = resolveDrivePortalAuthorizationForUser(noWsUser, '');
    assert.equal(missingWs.authorized, false);
    if (!missingWs.authorized) {
      assert.equal(missingWs.reason, 'WORKSPACE_MISMATCH');
    }

    const sameWs = resolveDrivePortalAuthorizationForUser(user, 'ws-a');
    assert.equal(sameWs.authorized, true);
  });

  it('fails closed in evaluateEffectiveFolderPermission when userWorkspaceId is missing or mismatched', () => {
    const missing = evaluateEffectiveFolderPermission({
      user: { id: 'u-1', isAdmin: true, roleName: 'ADMIN' },
      targetFolderId: 'f-1',
      targetWorkspaceId: 'ws-a',
      parentMap: new Map([['f-1', { parentId: null, path: '/ClientA' }]]),
      grants: [],
    });
    assert.equal(missing.canView, false);
    assert.equal(missing.source, 'NONE');

    const mismatch = evaluateEffectiveFolderPermission({
      user: { id: 'u-1', isAdmin: true, roleName: 'ADMIN' },
      targetFolderId: 'f-1',
      targetWorkspaceId: 'ws-b',
      userWorkspaceId: 'ws-a',
      parentMap: new Map([['f-1', { parentId: null, path: '/ClientB' }]]),
      grants: [],
    });
    assert.equal(mismatch.canView, false);
  });

  it('validates private storage health without leaking filesystem paths', async () => {
    const unconfigured = await checkPrivateStorageHealth({});
    assert.equal(unconfigured.healthy, false);
    assert.equal(unconfigured.configured, false);

    const insidePublic = await checkPrivateStorageHealth({
      DRIVE_PRIVATE_STORAGE_DIR: path.resolve(process.cwd(), 'public', 'drive'),
    });
    assert.equal(insidePublic.healthy, false);
    assert.equal(insidePublic.configured, false);
    assert.match(insidePublic.reason ?? '', /public/i);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'drive-health-test-'));
    try {
      const ok = await checkPrivateStorageHealth({ DRIVE_PRIVATE_STORAGE_DIR: tmpDir });
      assert.equal(ok.healthy, true);
      assert.equal(ok.configured, true);
      assert.equal(ok.writable, true);
      assert.equal(ok.provider, 'LOCAL_PRIVATE');
      assert.equal(JSON.stringify(ok).includes(tmpDir), false);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('computes authoritative Google Drive provider connection status consistently', () => {
    assert.equal(
      resolveAuthoritativeProviderStatus({
        oauthConfigured: false,
        serviceAccountConfigured: false,
        dbStatus: 'CONNECTED',
        hasRefreshToken: false,
      }),
      'DISCONNECTED'
    );

    assert.equal(
      resolveAuthoritativeProviderStatus({
        oauthConfigured: true,
        serviceAccountConfigured: false,
        dbStatus: 'CONNECTED',
        hasRefreshToken: true,
        tokenExpiresAt: new Date(Date.now() - 10_000),
      }),
      'TOKEN_EXPIRED'
    );

    assert.equal(
      resolveAuthoritativeProviderStatus({
        oauthConfigured: true,
        serviceAccountConfigured: false,
        dbStatus: 'CONNECTED',
        hasRefreshToken: true,
        lastError: 'invalid_grant: token revoked',
      }),
      'REAUTH_REQUIRED'
    );

    assert.equal(
      resolveAuthoritativeProviderStatus({
        oauthConfigured: true,
        serviceAccountConfigured: false,
        dbStatus: 'SYNCING',
        hasRefreshToken: true,
      }),
      'SYNCING'
    );

    assert.equal(
      resolveAuthoritativeProviderStatus({
        oauthConfigured: true,
        serviceAccountConfigured: false,
        dbStatus: 'CONNECTED',
        hasRefreshToken: true,
        tokenExpiresAt: new Date(Date.now() + 60_000),
      }),
      'CONNECTED'
    );
  });

  it('enforces workspace-isolated sync locks, retries, dead-letter, and shutdown', async () => {
    const scheduler = new DriveWorkspaceSyncScheduler();
    assert.equal(computeExponentialBackoffMs(1, 1000, 10000), 1000);
    assert.equal(computeExponentialBackoffMs(2, 1000, 10000), 2000);
    assert.equal(computeExponentialBackoffMs(5, 1000, 10000), 10000);

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((res) => {
      releaseFirst = res;
    });

    const firstRun = scheduler.runWorkspaceSync({
      workspaceId: 'ws-alpha',
      mode: 'INCREMENTAL',
      executor: async () => {
        await firstGate;
      },
    });

    // Duplicate run for same workspace is blocked
    const dupRun = await scheduler.runWorkspaceSync({
      workspaceId: 'ws-alpha',
      mode: 'INCREMENTAL',
      executor: async () => {},
    });
    assert.equal(dupRun.started, false);
    assert.equal(dupRun.skippedReason, 'ALREADY_RUNNING');

    // Different workspace runs independently
    const betaRun = await scheduler.runWorkspaceSync({
      workspaceId: 'ws-beta',
      mode: 'FULL',
      executor: async () => {},
    });
    assert.equal(betaRun.started, true);
    assert.equal(betaRun.state.status, 'SUCCEEDED');

    releaseFirst();
    const alphaDone = await firstRun;
    assert.equal(alphaDone.state.status, 'SUCCEEDED');

    // Retry and dead-letter
    const retry1 = await scheduler.runWorkspaceSync({
      workspaceId: 'ws-gamma',
      mode: 'INCREMENTAL',
      maxRetries: 2,
      baseDelayMs: 1000,
      executor: async () => {
        throw new Error('rate limit');
      },
    });
    assert.equal(retry1.state.status, 'RETRYING');
    assert.ok(retry1.state.nextScheduledAt);

    const retry2 = await scheduler.runWorkspaceSync({
      workspaceId: 'ws-gamma',
      mode: 'INCREMENTAL',
      maxRetries: 2,
      baseDelayMs: 1000,
      executor: async () => {
        throw new Error('still failing');
      },
    });
    assert.equal(retry2.state.status, 'DEAD_LETTER');
    assert.equal(retry2.state.nextScheduledAt, null);

    // Shutdown blocks new jobs
    scheduler.requestShutdown();
    const afterShutdown = await scheduler.runWorkspaceSync({
      workspaceId: 'ws-delta',
      mode: 'FULL',
      executor: async () => {},
    });
    assert.equal(afterShutdown.started, false);
    assert.equal(afterShutdown.skippedReason, 'SHUTTING_DOWN');
  });

  it('inspects file security metadata honestly without claiming malware scanning', () => {
    const clean = inspectFileSecurityMetadata({
      fileName: 'agreement.pdf',
      sizeBytes: 12,
      buffer: Buffer.from('hello world!'),
    });
    assert.equal(clean.passed, true);
    assert.equal(clean.malwareScanStatus, 'NOT_CONFIGURED');
    assert.equal(clean.checksumSha256.length, 64);

    const suspicious = inspectFileSecurityMetadata({
      fileName: 'invoice.exe.pdf',
      sizeBytes: 10,
      buffer: Buffer.from('0123456789'),
    });
    assert.equal(suspicious.passed, false);
    assert.equal(suspicious.suspiciousDoubleExtension, true);
  });
});
