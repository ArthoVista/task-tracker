import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MAX_DOCUMENT_SIZE_BYTES } from '../constants';
import {
  deletePrivateDriveObject,
  getDriveStorageStatus,
  readPrivateDriveObject,
  validateUploadFileMetadata,
  writePrivateDriveObject,
} from '../lib/storage';
import {
  createClientSchema,
  createFolderSchema,
  moveDocumentSchema,
  moveFolderSchema,
  renameFolderSchema,
  updateClientSchema,
} from '../schemas';
import { evaluateFolderPermission } from '../services/authorization.service';
import {
  buildFolderBreadcrumbs,
  computeUpdatedFolderPath,
  formatFileSize,
  getDocumentCategoryLabel,
} from '../utils';

describe('Drive Management Phase 2: Clients, Folder Hierarchy, Upload Validation & Isolation', () => {
  it('validates client and folder CRUD schemas and rejects path traversal names', () => {
    const validClient = createClientSchema.safeParse({
      name: 'Acme Holdings',
      code: 'acme_01',
      contactEmail: 'ops@acme.example',
      templateMode: 'STANDARD_SERVICES',
      services: ['Taxation', 'Compliance'],
      documentSubfolders: ['PAN', 'GST'],
    });
    assert.equal(validClient.success, true);
    if (validClient.success) {
      assert.equal(validClient.data.code, 'ACME_01');
    }

    assert.equal(
      createClientSchema.safeParse({ name: '../etc', code: 'BAD01' }).success,
      false
    );
    assert.equal(
      createClientSchema.safeParse({ name: 'Acme', code: 'A', contactEmail: 'bad-email' }).success,
      false
    );
    assert.equal(
      updateClientSchema.safeParse({ clientId: 'c1', name: 'Renamed Corp' }).success,
      true
    );

    assert.equal(
      createFolderSchema.safeParse({ clientId: 'c1', parentId: 'f1', name: 'FY 2026-27' }).success,
      true
    );
    assert.equal(
      createFolderSchema.safeParse({ clientId: 'c1', name: 'a/b' }).success,
      false
    );
    assert.equal(
      renameFolderSchema.safeParse({ folderId: 'f1', name: '..' }).success,
      false
    );
    assert.equal(
      moveFolderSchema.safeParse({ folderId: 'f1', targetParentId: 'f2' }).success,
      true
    );
    assert.equal(
      moveDocumentSchema.safeParse({ documentId: 'd1', targetFolderId: 'f2' }).success,
      true
    );
  });

  it('honestly reports private storage configuration and rejects unsafe public directory', async () => {
    const unconfigured = getDriveStorageStatus({});
    assert.equal(unconfigured.configured, false);
    assert.equal(unconfigured.provider, 'NOT_CONNECTED');

    const unsafePublic = getDriveStorageStatus({
      DRIVE_PRIVATE_STORAGE_DIR: path.join(process.cwd(), 'public', 'uploads'),
    });
    assert.equal(unsafePublic.configured, false);
    assert.equal(unsafePublic.provider, 'NOT_CONNECTED');

    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'arthovista-drive-test-'));
    try {
      const configured = getDriveStorageStatus({ DRIVE_PRIVATE_STORAGE_DIR: tmpRoot });
      assert.equal(configured.configured, true);
      assert.equal(configured.provider, 'LOCAL_PRIVATE');

      const payload = new TextEncoder().encode('%PDF-1.4 sample test document');
      const written = await writePrivateDriveObject({
        workspaceId: 'default',
        clientId: 'client_1',
        buffer: payload,
        env: { DRIVE_PRIVATE_STORAGE_DIR: tmpRoot },
      });
      assert.equal(written.provider, 'LOCAL_PRIVATE');
      assert.ok(written.checksumSha256.length === 64);

      const readBack = await readPrivateDriveObject(written.storageKey, {
        DRIVE_PRIVATE_STORAGE_DIR: tmpRoot,
      });
      assert.deepEqual(new Uint8Array(readBack), payload);

      await assert.rejects(() =>
        readPrivateDriveObject('../../etc/passwd', { DRIVE_PRIVATE_STORAGE_DIR: tmpRoot })
      );

      await deletePrivateDriveObject(written.storageKey, {
        DRIVE_PRIVATE_STORAGE_DIR: tmpRoot,
      });
      await assert.rejects(() =>
        readPrivateDriveObject(written.storageKey, { DRIVE_PRIVATE_STORAGE_DIR: tmpRoot })
      );
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('enforces allowed file types and size limits on uploaded documents', () => {
    for (const [fileName, expectedMime] of [
      ['pan-card.pdf', 'application/pdf'],
      ['engagement.doc', 'application/msword'],
      ['agreement.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      ['ledger.xls', 'application/vnd.ms-excel'],
      ['balance-sheet.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
      ['id-front.jpg', 'image/jpeg'],
      ['scan.png', 'image/png'],
      ['receipt.webp', 'image/webp'],
    ]) {
      const res = validateUploadFileMetadata({
        fileName,
        declaredMimeType: expectedMime,
        sizeBytes: 2048,
      });
      assert.equal(res.ok, true, `Expected ${fileName} to be allowed`);
      if (res.ok) assert.equal(res.canonicalMime, expectedMime);
    }

    assert.equal(
      validateUploadFileMetadata({
        fileName: 'payload.exe',
        declaredMimeType: 'application/x-msdownload',
        sizeBytes: 1024,
      }).ok,
      false
    );
    assert.equal(
      validateUploadFileMetadata({
        fileName: 'xss.html',
        declaredMimeType: 'text/html',
        sizeBytes: 512,
      }).ok,
      false
    );
    assert.equal(
      validateUploadFileMetadata({
        fileName: 'empty.pdf',
        declaredMimeType: 'application/pdf',
        sizeBytes: 0,
      }).ok,
      false
    );
    assert.equal(
      validateUploadFileMetadata({
        fileName: 'huge.pdf',
        declaredMimeType: 'application/pdf',
        sizeBytes: MAX_DOCUMENT_SIZE_BYTES + 1,
      }).ok,
      false
    );
  });

  it('enforces workspace isolation, default-deny, parent inheritance, and explicit child overrides', () => {
    const parentMap = new Map<string, string | null>([
      ['root', null],
      ['svc', 'root'],
      ['docs', 'svc'],
      ['pan', 'docs'],
    ]);

    const employee = { id: 'emp_1', isAdmin: false, roleName: 'EMPLOYEE' as const };
    const admin = { id: 'adm_1', isAdmin: true, roleName: 'ADMIN' as const };

    // Default-deny with zero grants
    assert.equal(
      evaluateFolderPermission({
        user: employee,
        targetFolderId: 'pan',
        targetWorkspaceId: 'default',
        userWorkspaceId: 'default',
        capability: 'VIEW',
        parentMap,
        grants: [],
      }),
      false
    );

    // Cross-workspace isolation denies even Admin if workspaceId mismatches
    assert.equal(
      evaluateFolderPermission({
        user: admin,
        targetFolderId: 'pan',
        targetWorkspaceId: 'other-org',
        userWorkspaceId: 'default',
        capability: 'VIEW',
        parentMap,
        grants: [],
      }),
      false
    );

    // Parent inheritance grants child access, while explicit child override revokes DELETE/VIEW
    const grants = [
      {
        folderId: 'svc',
        inheritChildren: true,
        isOverride: false,
        canView: true,
        canUpload: true,
        canEdit: false,
        canDownload: true,
        canDelete: false,
        canShare: false,
      },
      {
        folderId: 'pan',
        inheritChildren: false,
        isOverride: true,
        canView: false,
        canUpload: false,
        canEdit: false,
        canDownload: false,
        canDelete: false,
        canShare: false,
      },
    ];

    assert.equal(
      evaluateFolderPermission({
        user: employee,
        targetFolderId: 'docs',
        targetWorkspaceId: 'default',
        userWorkspaceId: 'default',
        capability: 'UPLOAD',
        parentMap,
        grants,
      }),
      true
    );

    assert.equal(
      evaluateFolderPermission({
        user: employee,
        targetFolderId: 'pan',
        targetWorkspaceId: 'default',
        userWorkspaceId: 'default',
        capability: 'VIEW',
        parentMap,
        grants,
      }),
      false
    );

    // Expired grant is denied
    assert.equal(
      evaluateFolderPermission({
        user: employee,
        targetFolderId: 'docs',
        targetWorkspaceId: 'default',
        userWorkspaceId: 'default',
        capability: 'VIEW',
        parentMap,
        grants: [
          {
            folderId: 'svc',
            inheritChildren: true,
            isOverride: false,
            canView: true,
            canUpload: false,
            canEdit: false,
            canDownload: false,
            canDelete: false,
            canShare: false,
            expiresAt: new Date(Date.now() - 60_000),
          },
        ],
      }),
      false
    );
  });

  it('builds folder breadcrumbs, paths, and file size labels accurately', () => {
    const folders = [
      {
        id: 'f1',
        workspaceId: 'default',
        clientId: 'c1',
        parentId: null,
        name: 'Acme',
        serviceName: '',
        path: '/Acme',
        isSensitive: false,
        isArchived: false,
        ownerId: null,
        ownerName: null,
        documentCount: 0,
        childCount: 1,
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 'f2',
        workspaceId: 'default',
        clientId: 'c1',
        parentId: 'f1',
        name: 'Taxation',
        serviceName: 'Taxation',
        path: '/Acme/Taxation',
        isSensitive: false,
        isArchived: false,
        ownerId: null,
        ownerName: null,
        documentCount: 1,
        childCount: 0,
        createdAt: '',
        updatedAt: '',
      },
    ];

    assert.deepEqual(
      buildFolderBreadcrumbs(folders, 'f2').map((f) => f.name),
      ['Acme', 'Taxation']
    );
    assert.equal(computeUpdatedFolderPath('/Acme/Taxation/', 'PAN'), '/Acme/Taxation/PAN');
    assert.equal(formatFileSize(1536), '1.5 KB');
    assert.equal(getDocumentCategoryLabel('application/pdf'), 'PDF');
  });
});
