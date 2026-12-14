import type { ActionResult } from '@/types';
import type {
  RegisterActionData,
  RegisterAdminActionInput,
  RegisterDepartmentActionInput,
} from '../types/auth.types';
import { getLoginRequestFingerprint, recordRegistrationAttempt } from '../lib/rate-limit';

const PUBLIC_REGISTRATION_DISABLED_MESSAGE =
  'Public self-registration is disabled. Contact a Workspace Administrator to create your account.';

/**
 * Disabled public administrator self-registration entrypoint.
 * Initial workspace setup must be provisioned via database seed or existing Admin governance.
 */
export async function registerFirstAdminService(
  _input: RegisterAdminActionInput
): Promise<ActionResult<RegisterActionData>> {
  void _input;
  const fingerprint = await getLoginRequestFingerprint();
  await recordRegistrationAttempt(fingerprint);
  return {
    ok: false,
    error: PUBLIC_REGISTRATION_DISABLED_MESSAGE,
  };
}

/**
 * Disabled public employee self-signup entrypoint.
 * All employee accounts must be created by an authenticated Workspace Administrator.
 */
export async function registerDepartmentUserService(
  _input: RegisterDepartmentActionInput
): Promise<ActionResult<RegisterActionData>> {
  void _input;
  const fingerprint = await getLoginRequestFingerprint();
  await recordRegistrationAttempt(fingerprint);
  return {
    ok: false,
    error: PUBLIC_REGISTRATION_DISABLED_MESSAGE,
  };
}
