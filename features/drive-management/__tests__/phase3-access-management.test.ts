import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isRouteAllowedForUser } from '@/lib/auth-client';
import {
  assignFolderPermissionSchema,
  bulkAssignPermissionsSchema,
  listAccessAssignmentsSchema,
  myDriveQuerySchema,
  revokeFolderPermissionSchema,
} from '../schemas';
import { evaluateEffectiveFolderPermission } from '../services/authorization.service';

describe('Drive Management Phase 3: Access Management, Inheritance, Expiry & Capabilities', () => {
  const parentMap = new Map<string, { parentId: string | null; path: string }>([
    ['root', { parentId: null, path: '/ABC Pvt Ltd' }],
    ['gst', { parentId: 'root', path: '/ABC Pvt Ltd/GST' }],
    ['gst_reg', { parentId: 'gst', path: '/ABC Pvt Ltd/GST/GST Registration' }],
    ['gst_ret', { parentId: 'gst', path: '/ABC Pvt Ltd/GST/GST Returns' }],
    ['pan', { parentId: 'root', path: '/ABC Pvt Ltd/PAN' }],
    ['kyc', { parentId: 'root', path: '/ABC Pvt Ltd/KYC' }],
  ]);

  const employee = { id: 'emp_rahul', isAdmin: false, roleName: 'EMPLOYEE' as const };
  const manager = { id: 'mgr_1', isAdmin: false, roleName: 'MANAGER' as const };

  it('enforces independent capabilities (VIEW does not grant DOWNLOAD, UPLOAD, EDIT, DELETE, or SHARE)', () => {
    const viewOnlyGrant = {
      folderId: 'gst',
      folderPath: '/ABC Pvt Ltd/GST',
      inheritChildren: true,
      isOverride: false,
      canView: true,
      canUpload: false,
      canEdit: false,
      canDownload: false,
      canDelete: false,
      canShare: false,
    };

    const res = evaluateEffectiveFolderPermission({
      user: employee,
      targetFolderId: 'gst',
      targetWorkspaceId: 'default',
      userWorkspaceId: 'default',
      parentMap,
      grants: [viewOnlyGrant],
    });

    assert.equal(res.source, 'DIRECT');
    assert.equal(res.status, 'ACTIVE');
    assert.equal(res.canView, true);
    assert.equal(res.canDownload, false);
    assert.equal(res.canUpload, false);
    assert.equal(res.canEdit, false);
    assert.equal(res.canDelete, false);
    assert.equal(res.canShare, false);
  });

  it('inherits parent permissions cleanly and applies deterministic child-folder overrides without leaking across siblings', () => {
    const now = new Date('2026-12-03T12:00:00Z');
    const grants = [
      {
        folderId: 'gst',
        folderPath: '/ABC Pvt Ltd/GST',
        inheritChildren: true,
        isOverride: false,
        canView: true,
        canUpload: false,
        canEdit: false,
        canDownload: true,
        canDelete: false,
        canShare: false,
      },
      {
        folderId: 'gst_ret',
        folderPath: '/ABC Pvt Ltd/GST/GST Returns',
        inheritChildren: false,
        isOverride: true,
        canView: true,
        canUpload: false,
        canEdit: false,
        canDownload: false, // explicit child restriction overrides parent DOWNLOAD
        canDelete: false,
        canShare: false,
      },
    ];

    // Sibling child inherits VIEW + DOWNLOAD from parent GST
    const gstReg = evaluateEffectiveFolderPermission({
      user: employee,
      targetFolderId: 'gst_reg',
      targetWorkspaceId: 'default',
      userWorkspaceId: 'default',
      parentMap,
      grants,
      now,
    });
    assert.equal(gstReg.source, 'INHERITED');
    assert.equal(gstReg.inheritedFromFolderId, 'gst');
    assert.equal(gstReg.inheritedFromPath, '/ABC Pvt Ltd/GST');
    assert.equal(gstReg.canView, true);
    assert.equal(gstReg.canDownload, true);

    // Overridden child restricts to VIEW ONLY
    const gstRet = evaluateEffectiveFolderPermission({
      user: employee,
      targetFolderId: 'gst_ret',
      targetWorkspaceId: 'default',
      userWorkspaceId: 'default',
      parentMap,
      grants,
      now,
    });
    assert.equal(gstRet.source, 'EXPLICIT_OVERRIDE');
    assert.equal(gstRet.canView, true);
    assert.equal(gstRet.canDownload, false);

    // Unassigned folder (KYC) remains default-denied
    const kyc = evaluateEffectiveFolderPermission({
      user: employee,
      targetFolderId: 'kyc',
      targetWorkspaceId: 'default',
      userWorkspaceId: 'default',
      parentMap,
      grants,
      now,
    });
    assert.equal(kyc.source, 'NONE');
    assert.equal(kyc.canView, false);

    // Manager without explicit grant also has zero access (no automatic manager escalation)
    const mgrKyc = evaluateEffectiveFolderPermission({
      user: manager,
      targetFolderId: 'gst',
      targetWorkspaceId: 'default',
      userWorkspaceId: 'default',
      parentMap,
      grants: [],
      now,
    });
    assert.equal(mgrKyc.source, 'NONE');
    assert.equal(mgrKyc.canView, false);
  });

  it('revokes inherited descendant access immediately when parent grant is revoked or expired', () => {
    const now = new Date('2026-12-03T12:00:00Z');
    const past = new Date('2026-12-02T12:00:00Z');

    // Revoked parent must leave no inherited access on child
    const afterRevoke = evaluateEffectiveFolderPermission({
      user: employee,
      targetFolderId: 'gst_reg',
      targetWorkspaceId: 'default',
      userWorkspaceId: 'default',
      parentMap,
      grants: [
        {
          folderId: 'gst',
          inheritChildren: true,
          isOverride: false,
          canView: true,
          canUpload: true,
          canEdit: true,
          canDownload: true,
          canDelete: true,
          canShare: true,
          revokedAt: now,
        },
      ],
      now,
    });
    assert.equal(afterRevoke.canView, false);
    assert.equal(afterRevoke.source, 'NONE');

    // Direct revoked folder reports REVOKED status accurately
    const directRevoked = evaluateEffectiveFolderPermission({
      user: employee,
      targetFolderId: 'gst',
      targetWorkspaceId: 'default',
      userWorkspaceId: 'default',
      parentMap,
      grants: [
        {
          folderId: 'gst',
          inheritChildren: true,
          isOverride: false,
          canView: true,
          canUpload: false,
          canEdit: false,
          canDownload: false,
          canDelete: false,
          canShare: false,
          revokedAt: past,
        },
      ],
      now,
    });
    assert.equal(directRevoked.status, 'REVOKED');
    assert.equal(directRevoked.canView, false);

    // Expired parent denies immediately without relying on background cron
    const expiredParentChild = evaluateEffectiveFolderPermission({
      user: employee,
      targetFolderId: 'gst_reg',
      targetWorkspaceId: 'default',
      userWorkspaceId: 'default',
      parentMap,
      grants: [
        {
          folderId: 'gst',
          inheritChildren: true,
          isOverride: false,
          canView: true,
          canUpload: false,
          canEdit: false,
          canDownload: true,
          canDelete: false,
          canShare: false,
          expiresAt: past,
        },
      ],
      now,
    });
    assert.equal(expiredParentChild.canView, false);

    const directExpired = evaluateEffectiveFolderPermission({
      user: employee,
      targetFolderId: 'gst',
      targetWorkspaceId: 'default',
      userWorkspaceId: 'default',
      parentMap,
      grants: [
        {
          folderId: 'gst',
          inheritChildren: true,
          isOverride: false,
          canView: true,
          canUpload: false,
          canEdit: false,
          canDownload: false,
          canDelete: false,
          canShare: false,
          expiresAt: past,
        },
      ],
      now,
    });
    assert.equal(directExpired.status, 'EXPIRED');
    assert.equal(directExpired.canView, false);
  });

  it('enforces cross-organization isolation and route guards for /dashboard/my-drive vs /admin/drive-management', () => {
    const crossOrg = evaluateEffectiveFolderPermission({
      user: { id: 'admin_1', isAdmin: true, roleName: 'ADMIN' },
      targetFolderId: 'gst',
      targetWorkspaceId: 'foreign-org',
      userWorkspaceId: 'default',
      parentMap,
      grants: [],
    });
    assert.equal(crossOrg.source, 'NONE');
    assert.equal(crossOrg.canView, false);

    assert.equal(
      isRouteAllowedForUser('/dashboard/my-drive', {
        systemRole: 'EMPLOYEE',
        isAdminRole: false,
        permissions: [],
      }),
      true
    );
    assert.equal(
      isRouteAllowedForUser('/admin/drive-management/access', {
        systemRole: 'EMPLOYEE',
        isAdminRole: false,
        permissions: [],
      }),
      false
    );
    assert.equal(
      isRouteAllowedForUser('/admin/drive-management/access', {
        systemRole: 'ADMIN',
        isAdminRole: true,
        permissions: [],
      }),
      true
    );
  });

  it('validates assignment, bulk assignment, revocation, and filter Zod schemas', () => {
    assert.equal(
      assignFolderPermissionSchema.safeParse({
        userId: 'u_1',
        clientId: 'c_1',
        folderIds: ['f_1', 'f_2'],
        capabilities: {
          canView: true,
          canUpload: true,
          canEdit: false,
          canDownload: false,
          canDelete: false,
          canShare: false,
        },
        inheritChildren: true,
        isOverride: false,
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      }).success,
      true
    );

    assert.equal(
      bulkAssignPermissionsSchema.safeParse({
        userIds: ['u_1', 'u_2'],
        folderIds: ['f_1'],
        capabilities: {
          canView: true,
          canUpload: false,
          canEdit: false,
          canDownload: true,
          canDelete: false,
          canShare: false,
        },
      }).success,
      true
    );
    assert.equal(
      bulkAssignPermissionsSchema.safeParse({
        userIds: [],
        folderIds: ['f_1'],
        capabilities: {
          canView: true,
          canUpload: false,
          canEdit: false,
          canDownload: false,
          canDelete: false,
          canShare: false,
        },
      }).success,
      false
    );

    assert.equal(revokeFolderPermissionSchema.safeParse({ permissionId: 'p_1' }).success, true);
    assert.equal(
      listAccessAssignmentsSchema.safeParse({ status: 'EXPIRED', sortBy: 'expiresAt' }).success,
      true
    );
    assert.equal(myDriveQuerySchema.safeParse({ folderId: 'f_1', search: 'gst' }).success, true);
  });
});
