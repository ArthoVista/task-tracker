import { recordAuditLog } from '@/lib/audit';
import { computeInitials } from '@/lib/domain-helpers';
import { hashPassword, verifyPassword } from '@/lib/password';
import { measurePerf } from '@/lib/perf';
import { runAfterResponseSafely } from '@/lib/server-after';
import type { AuthUser } from '@/lib/rbac';
import { invalidateAuthCache } from '@/lib/rbac';
import { serializeUser } from '@/lib/serializers';
import { createSessionToken } from '@/lib/session';
import { setAuthSessionCookie } from '@/features/auth/lib/cookie.service';
import type { TeamMember, WorkspaceSettings } from '@/types';
import {
  markAllNotificationsReadService as markAllFeedNotificationsReadService,
  markNotificationReadService as markFeedNotificationReadService,
} from '@/features/notifications/services';
import type { NotificationMutationResult } from '@/features/notifications/types';
import {
  findUserPasswordHashById,
  updateUserProfileRecord,
  upsertWorkspaceSettingsRecord,
  type WorkspaceSettingsUpdateInput,
} from '../repositories/workspace.repository';

export async function updateWorkspaceSettingsService(
  user: AuthUser,
  safeUpdates: WorkspaceSettingsUpdateInput
): Promise<WorkspaceSettings> {
  return measurePerf(
    'workspace:updateSettings',
    async () => {
      const row = await upsertWorkspaceSettingsRecord(user.workspaceId, safeUpdates);

      await runAfterResponseSafely('workspace:updateSettings:postWrite', () =>
        recordAuditLog({
          actor: user,
          action: 'SETTINGS_UPDATED',
          targetType: 'SETTINGS',
          targetId: row.id,
          targetLabel: row.workspaceName,
          metadata: { ...safeUpdates },
        })
      );

      return {
        workspaceName: row.workspaceName,
        workspaceSlug: row.workspaceSlug,
        workspacePlan: row.workspacePlan,
        timezone: row.timezone,
        dateFormat: row.dateFormat,
        workingDays: row.workingDays,
        defaultTaskView: row.defaultTaskView === 'kanban' ? 'kanban' : 'list',
        density: row.density === 'compact' ? 'compact' : 'comfortable',
        emailNotifications: row.emailNotifications,
        deadlineReminders: row.deadlineReminders,
        commentMentions: row.commentMentions,
      };
    },
    'action'
  );
}

export async function markNotificationReadService(
  user: AuthUser,
  notificationId: string
): Promise<NotificationMutationResult> {
  return markFeedNotificationReadService(user, notificationId);
}

export async function markAllNotificationsReadService(
  user: AuthUser
): Promise<NotificationMutationResult> {
  return markAllFeedNotificationsReadService(user);
}

export interface UpdateMyProfileServiceInput {
  name?: string;
  roleTitle?: string;
  availability?: 'Available' | 'In Focus' | 'Focus Mode' | 'In Meeting' | 'On Leave';
  location?: string;
  bio?: string;
  currentPassword?: string;
  newPassword?: string;
}

export type UpdateProfileServiceResult =
  | { ok: true; data: TeamMember }
  | { ok: false; error: string };

export async function updateMyProfileService(
  user: AuthUser,
  safeInput: UpdateMyProfileServiceInput
): Promise<UpdateProfileServiceResult> {
  let nextPasswordHash: string | undefined;
  if (safeInput.newPassword) {
    if (!safeInput.currentPassword) {
      return {
        ok: false,
        error: 'Current password is required to set a new password.',
      };
    }
    const existing = await findUserPasswordHashById(user.id);
    if (!existing || !verifyPassword(safeInput.currentPassword, existing.passwordHash)) {
      return { ok: false, error: 'Current password is incorrect.' };
    }
    if (
      user.mustChangePassword &&
      verifyPassword(safeInput.newPassword, existing.passwordHash)
    ) {
      return {
        ok: false,
        error: 'New password must be different from your temporary password.',
      };
    }
    nextPasswordHash = hashPassword(safeInput.newPassword);
  }

  const nextName = safeInput.name;
  const updated = await updateUserProfileRecord(user.id, {
    ...(nextName && {
      name: nextName,
      initials: computeInitials(nextName),
    }),
    ...(safeInput.roleTitle !== undefined && { roleTitle: safeInput.roleTitle }),
    ...(safeInput.availability !== undefined && { availability: safeInput.availability }),
    ...(safeInput.location !== undefined && { location: safeInput.location }),
    ...(safeInput.bio !== undefined && { bio: safeInput.bio }),
    ...(nextPasswordHash && {
      passwordHash: nextPasswordHash,
      tokenVersion: { increment: 1 },
    }),
  });

  invalidateAuthCache(user.id);
  if (nextPasswordHash) {
    const nextToken = await createSessionToken(updated.id, updated.tokenVersion);
    await setAuthSessionCookie(nextToken);
  }

  await runAfterResponseSafely('profile:update:postWrite', async () => {
    await recordAuditLog({
      actor: user,
      action: 'PROFILE_UPDATED',
      targetType: 'USER',
      targetId: updated.id,
      targetLabel: updated.name,
    });
    if (nextPasswordHash && user.mustChangePassword) {
      await recordAuditLog({
        actor: user,
        action: 'AUTH_TEMP_PASSWORD_CHANGED',
        targetType: 'USER',
        targetId: updated.id,
        targetLabel: `${updated.name} (${updated.email})`,
        metadata: { completedFirstLoginReset: true },
      });
    }
  });

  return { ok: true, data: serializeUser(updated) };
}
