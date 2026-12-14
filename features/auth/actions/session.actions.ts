'use server';

import { getActionErrorMessage, requireAuth } from '@/lib/rbac';
import type { ActionResult } from '@/types';
import type { AuthSessionStatus as AuthSessionStatusDTO } from '../types/auth.types';
import { getAuthStatusService } from '../services/auth-session.service';
import { changeTemporaryPasswordService } from '../services/password-change.service';

export type AuthSessionStatus = AuthSessionStatusDTO;

export async function getAuthStatusAction(): Promise<AuthSessionStatus> {
  return getAuthStatusService();
}

export async function changeTemporaryPasswordAction(input: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<ActionResult<{ updated: true }>> {
  try {
    const user = await requireAuth();
    return await changeTemporaryPasswordService(user, input);
  } catch (err) {
    return {
      ok: false,
      error: getActionErrorMessage(err, 'Failed to change temporary password.'),
    };
  }
}
