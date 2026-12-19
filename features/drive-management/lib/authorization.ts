import { cache } from 'react';
import { prisma } from '@/lib/prisma';
import { AuthError, requireAuth, type AuthUser } from '@/lib/rbac';
import type {
  DrivePermissionKey,
  DrivePortalAccessContextDTO,
} from '../types';

export const DRIVE_PORTAL_PERMISSION_KEYS: DrivePermissionKey[] = [
  'drive.portal.view',
  'drive.clients.manage',
  'drive.access.manage',
  'drive.requests.review',
  'drive.shared_drives.manage',
  'drive.security.view',
];

const DRIVE_PERMISSION_SET = new Set<DrivePermissionKey>(
  DRIVE_PORTAL_PERMISSION_KEYS
);

export type DrivePortalAuthorizationDecision =
  | {
      authorized: true;
      grantedPermissions: DrivePermissionKey[];
    }
  | {
      authorized: false;
      reason: 'ACCOUNT_INACTIVE' | 'WORKSPACE_MISMATCH' | 'NO_DRIVE_ACCESS';
      message: string;
    };

/**
 * Resolves Drive Management Portal authorization:
 * - Workspace ADMIN (`isAdmin` / `ADMIN`) retains full Admin Oversight inside
 *   their active workspace.
 * - Non-Admin accounts require explicit `drive.portal.view` + granular `drive.*`
 *   permissions assigned via Roles & Permissions.
 */
export function resolveDrivePortalAuthorizationForUser(
  user: Pick<
    AuthUser,
    'id' | 'workspaceId' | 'status' | 'deletedAt' | 'isAdmin' | 'roleName' | 'permissions'
  >,
  workspaceId?: string
): DrivePortalAuthorizationDecision {
  if (user.status !== 'ACTIVE' || user.deletedAt !== null) {
    return {
      authorized: false,
      reason: 'ACCOUNT_INACTIVE',
      message: 'Forbidden: Inactive or deleted accounts cannot access Drive Management.',
    };
  }

  const userWorkspaceId = user.workspaceId?.trim();
  const targetWorkspaceId = workspaceId?.trim() || userWorkspaceId;
  if (!userWorkspaceId || !targetWorkspaceId || userWorkspaceId !== targetWorkspaceId) {
    return {
      authorized: false,
      reason: 'WORKSPACE_MISMATCH',
      message: 'Forbidden: Account does not belong to this workspace.',
    };
  }

  if (user.isAdmin || user.roleName === 'ADMIN') {
    return {
      authorized: true,
      grantedPermissions: [...DRIVE_PORTAL_PERMISSION_KEYS],
    };
  }

  const granted = user.permissions.filter((p): p is DrivePermissionKey =>
    DRIVE_PERMISSION_SET.has(p as DrivePermissionKey)
  );

  if (!granted.includes('drive.portal.view')) {
    return {
      authorized: false,
      reason: 'NO_DRIVE_ACCESS',
      message:
        'Forbidden: Your role does not include Drive Management Portal access (drive.portal.view). Request explicit access from a Workspace Admin.',
    };
  }

  return {
    authorized: true,
    grantedPermissions: Array.from(new Set(granted)),
  };
}

export function buildDrivePortalAccessContext(
  user: AuthUser,
  grantedPermissions: DrivePermissionKey[],
  workspaceId: string,
  workspaceName: string
): DrivePortalAccessContextDTO {
  const permSet = new Set(grantedPermissions);
  return {
    userId: user.id,
    userName: user.name,
    userEmail: user.email,
    userInitials: user.initials,
    avatarColor: user.avatarColor,
    systemRole: user.roleName,
    isMainAdmin: Boolean(user.isAdmin || user.roleName === 'ADMIN'),
    workspaceId,
    workspaceName,
    grantedPermissions,
    canViewPortal: permSet.has('drive.portal.view'),
    canManageClients: permSet.has('drive.clients.manage'),
    canManageAccess: permSet.has('drive.access.manage'),
    canReviewRequests: permSet.has('drive.requests.review'),
    canManageSharedDrives: permSet.has('drive.shared_drives.manage'),
    canViewSecurity: permSet.has('drive.security.view'),
  };
}

export async function requireDrivePortalPermission(
  requiredPermission?: DrivePermissionKey | DrivePermissionKey[],
  workspaceId?: string
): Promise<AuthUser> {
  const user = await requireAuth();
  const resolvedWorkspaceId = workspaceId?.trim() || user.workspaceId?.trim() || '';
  if (!resolvedWorkspaceId) {
    throw new AuthError('Forbidden: Authenticated workspace context is missing.', 403);
  }
  const decision = resolveDrivePortalAuthorizationForUser(user, resolvedWorkspaceId);
  if (!decision.authorized) {
    throw new AuthError(decision.message, 403);
  }

  if (requiredPermission) {
    const allowedList = Array.isArray(requiredPermission)
      ? requiredPermission
      : [requiredPermission];
    const hasMatch = allowedList.some((p) =>
      decision.grantedPermissions.includes(p)
    );
    if (!hasMatch) {
      throw new AuthError(
        `Forbidden: missing Drive Management permission (${allowedList.join(' or ')}).`,
        403
      );
    }
  }

  return user;
}

export const resolveOptionalDrivePortalContextForCurrentUser = cache(
  async (
    workspaceId?: string
  ): Promise<{
    user: AuthUser | null;
    context: DrivePortalAccessContextDTO | null;
    deniedReason: string | null;
    isMainAdmin: boolean;
  }> => {
    let user: AuthUser;
    try {
      user = await requireAuth();
    } catch {
      return {
        user: null,
        context: null,
        deniedReason: null,
        isMainAdmin: false,
      };
    }

    const resolvedWorkspaceId = workspaceId?.trim() || user.workspaceId?.trim() || '';
    const isMainAdmin = Boolean(user.isAdmin || user.roleName === 'ADMIN');
    if (!resolvedWorkspaceId) {
      return {
        user,
        context: null,
        deniedReason: 'Forbidden: Authenticated workspace context is missing.',
        isMainAdmin,
      };
    }
    const decision = resolveDrivePortalAuthorizationForUser(user, resolvedWorkspaceId);
    if (!decision.authorized) {
      return {
        user,
        context: null,
        deniedReason: decision.message,
        isMainAdmin,
      };
    }

    const ws = await prisma.workspaceSettings.findUnique({
      where: { id: resolvedWorkspaceId },
      select: { workspaceName: true },
    });

    return {
      user,
      context: buildDrivePortalAccessContext(
        user,
        decision.grantedPermissions,
        resolvedWorkspaceId,
        ws?.workspaceName || 'ArthoVista Workspace'
      ),
      deniedReason: null,
      isMainAdmin,
    };
  }
);
