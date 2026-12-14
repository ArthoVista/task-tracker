import { recordAuditLog } from '@/lib/audit';
import { invalidateAuthCache, type AuthUser } from '@/lib/rbac';
import { createSessionToken } from '@/lib/session';
import type { ActionResult } from '@/types';
import { getSafeAuthErrorMessage } from '../lib/auth-errors';
import { setAuthSessionCookie } from '../lib/cookie.service';
import { hashPassword, verifyPasswordConstantTime } from '../lib/password.service';
import {
  findUserAuthPasswordRecordById,
  updateUserPasswordWithTokenBump,
} from '../repositories';
import { changeTemporaryPasswordSchema } from '../schemas/login.schema';

export async function changeTemporaryPasswordService(
  actor: AuthUser,
  input: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }
): Promise<ActionResult<{ updated: true }>> {
  try {
    const parsed = changeTemporaryPasswordSchema.safeParse(input);
    if (!parsed.success) {
      return {
        ok: false,
        error:
          parsed.error.issues[0]?.message ??
          'Please provide a valid temporary and new password.',
      };
    }

    const existing = await findUserAuthPasswordRecordById(actor.id);
    if (
      !existing ||
      existing.status !== 'ACTIVE' ||
      existing.deletedAt !== null
    ) {
      return { ok: false, error: 'Active workspace account not found.' };
    }

    const matchesCurrent = verifyPasswordConstantTime(
      parsed.data.currentPassword,
      existing.passwordHash
    );
    if (!matchesCurrent) {
      return {
        ok: false,
        error: 'Current temporary password is incorrect.',
      };
    }

    const reusesCurrent = verifyPasswordConstantTime(
      parsed.data.newPassword,
      existing.passwordHash
    );
    if (reusesCurrent) {
      return {
        ok: false,
        error: 'New password must be different from your temporary password.',
      };
    }

    const nextHash = hashPassword(parsed.data.newPassword);
    const updated = await updateUserPasswordWithTokenBump(actor.id, nextHash);

    invalidateAuthCache(actor.id);
    const nextToken = await createSessionToken(updated.id, updated.tokenVersion);
    await setAuthSessionCookie(nextToken);

    await recordAuditLog({
      actor,
      action: 'AUTH_TEMP_PASSWORD_CHANGED',
      targetType: 'USER',
      targetId: actor.id,
      targetLabel: `${actor.name} (${actor.email})`,
      metadata: { completedFirstLoginReset: true },
    });

    return { ok: true, data: { updated: true } };
  } catch (err) {
    return {
      ok: false,
      error: getSafeAuthErrorMessage(err, 'Failed to update password.'),
    };
  }
}
