'use server';

import type { ActionResult, LoginRole } from '@/types';
import type {
  AuthSessionStatus as AuthSessionStatusDTO,
  LoginActionData,
  RegisterActionData,
} from '../types/auth.types';
import {
  getAuthStatusService,
  logoutUserService,
} from '../services/auth-session.service';
import { loginWithCredentialsService } from '../services/login.service';
import { changeTemporaryPasswordService } from '../services/password-change.service';
import {
  registerDepartmentUserService,
  registerFirstAdminService,
} from '../services/registration.service';
import { getActionErrorMessage, requireAuth } from '@/lib/rbac';

export type AuthSessionStatus = AuthSessionStatusDTO;

export async function getAuthStatusAction(): Promise<AuthSessionStatus> {
  return getAuthStatusService();
}

export async function loginAction(input: {
  email: string;
  password: string;
  role?: LoginRole;
}): Promise<ActionResult<LoginActionData>> {
  return loginWithCredentialsService(input);
}

export async function registerFirstAdminAction(input: {
  name: string;
  email: string;
  password: string;
  roleTitle?: string;
  location?: string;
}): Promise<ActionResult<RegisterActionData>> {
  return registerFirstAdminService(input);
}

export async function registerDepartmentUserAction(input: {
  name: string;
  email: string;
  password: string;
  loginRole: LoginRole;
  roleTitle?: string;
}): Promise<ActionResult<RegisterActionData>> {
  return registerDepartmentUserService(input);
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

export async function logoutAction(): Promise<ActionResult> {
  return logoutUserService();
}
