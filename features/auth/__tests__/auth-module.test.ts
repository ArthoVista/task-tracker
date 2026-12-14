import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { hashPassword, verifyPassword } from '@/lib/password';
import {
  createSessionToken,
  SESSION_COOKIE_OPTIONS,
  verifySessionToken,
} from '@/lib/session';
import { AuthError, isSessionStateValid, normalizeLoginRole } from '@/lib/rbac';
import { isRouteAllowedForUser } from '@/lib/auth-client';
import {
  registerDepartmentUserService,
  registerFirstAdminService,
} from '../services/registration.service';
import {
  resetEmployeePasswordSchema,
} from '@/features/team/schemas/team.schemas';
import {
  verifyPasswordConstantTime,
} from '../lib/password.service';
import {
  checkLoginThrottle,
  checkRegistrationThrottle,
  clearLoginThrottle,
  recordLoginFailure,
  recordRegistrationAttempt,
  resetInMemoryLoginThrottleForTests,
} from '../lib/rate-limit';
import {
  getSafeAuthErrorMessage,
  isPrismaErrorCode,
  sanitizeDbStatusError,
} from '../lib/auth-errors';
import {
  AUTH_MIN_PASSWORD_LENGTH,
  changeTemporaryPasswordSchema,
  loginInputSchema,
  registerAdminInputSchema,
  registerDepartmentUserSchema,
} from '../schemas';
import { sanitizePostLoginRedirect } from '../utils/auth.utils';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('Password hashing uses unique random salts and constant-time comparison rejects malformed or missing hashes', () => {
  const hashA = hashPassword('StrongPass!2026');
  const hashB = hashPassword('StrongPass!2026');

  assert.notEqual(hashA, hashB, 'Identical passwords must receive unique random salts');
  const [salt, digest] = hashA.split(':');
  assert.equal(salt.length, 32);
  assert.equal(digest.length, 128);

  assert.equal(verifyPassword('StrongPass!2026', hashA), true);
  assert.equal(verifyPassword('WrongPass!2026', hashA), false);
  assert.equal(verifyPassword('', hashA), false);
  assert.equal(verifyPassword('StrongPass!2026', 'not-a-valid-hash'), false);
  assert.equal(verifyPassword('StrongPass!2026', `${salt}:zzzz`), false);

  // Constant-time helper executes verification work safely even when storedHash is null
  assert.equal(verifyPasswordConstantTime('any-password', null), false);
  assert.equal(verifyPasswordConstantTime('any-password', undefined), false);
  assert.equal(verifyPasswordConstantTime('StrongPass!2026', hashA), true);
  assert.equal(verifyPasswordConstantTime('WrongPass!2026', hashA), false);
});

test('Session tokens bind typ/iss/iat/tokenVersion claims and reject forged, wrong-type, oversized, and expired tokens', async () => {
  const token = await createSessionToken('user-auth-1', 4);
  const payload = await verifySessionToken(token);
  assert.ok(payload);
  assert.equal(payload.userId, 'user-auth-1');
  assert.equal(payload.tokenVersion, 4);
  assert.equal(payload.typ, 'session');
  assert.equal(payload.iss, 'arthovista');
  assert.equal(typeof payload.iat, 'number');
  assert.ok(payload.exp > (payload.iat ?? 0));

  // Reject signature tampering
  const [body, sig] = token.split('.');
  const flippedSig = `${sig.slice(0, -2)}AA`;
  assert.equal(await verifySessionToken(`${body}.${flippedSig}`), null);

  // Reject wrong segment count or oversized tokens
  assert.equal(await verifySessionToken('single-segment'), null);
  assert.equal(await verifySessionToken(`${body}.${sig}.extra`), null);
  assert.equal(await verifySessionToken('a'.repeat(2500)), null);

  // Enforce active account and tokenVersion match
  assert.equal(
    isSessionStateValid(payload, { status: 'ACTIVE', deletedAt: null, tokenVersion: 4 }),
    true
  );
  assert.equal(
    isSessionStateValid(payload, { status: 'INACTIVE', deletedAt: null, tokenVersion: 4 }),
    false
  );
  assert.equal(
    isSessionStateValid(payload, { status: 'ACTIVE', deletedAt: new Date(), tokenVersion: 4 }),
    false
  );
  assert.equal(
    isSessionStateValid(payload, { status: 'ACTIVE', deletedAt: null, tokenVersion: 5 }),
    false
  );

  // Cookie security configuration check
  assert.equal(SESSION_COOKIE_OPTIONS.httpOnly, true);
  assert.equal(SESSION_COOKIE_OPTIONS.sameSite, 'lax');
  assert.equal(SESSION_COOKIE_OPTIONS.path, '/');
});

test('Rate limiter throttles both repeated login failures and registration floods in sliding memory windows', async () => {
  resetInMemoryLoginThrottleForTests();

  const fp = 'fp-auth-test-1';
  assert.equal((await checkLoginThrottle('a@arthovista.com', fp)).allowed, true);
  for (let i = 0; i < 8; i++) {
    await recordLoginFailure('a@arthovista.com', fp);
  }
  assert.equal((await checkLoginThrottle('a@arthovista.com', fp)).allowed, false);
  await clearLoginThrottle('a@arthovista.com', fp);
  assert.equal((await checkLoginThrottle('a@arthovista.com', fp)).allowed, true);

  // Registration throttle caps requests per fingerprint without blocking distinct fingerprints
  const regFp = 'fp-reg-1';
  assert.equal((await checkRegistrationThrottle(regFp)).allowed, true);
  for (let i = 0; i < 15; i++) {
    await recordRegistrationAttempt(regFp);
  }
  const blockedReg = await checkRegistrationThrottle(regFp);
  assert.equal(blockedReg.allowed, false);
  assert.equal(blockedReg.backend, 'memory');
  assert.ok(blockedReg.retryAfterSeconds > 0);
  assert.equal((await checkRegistrationThrottle('fp-reg-other')).allowed, true);

  resetInMemoryLoginThrottleForTests();
});

test('Auth validation schemas, safe error sanitization, and post-login redirect validator behave securely', () => {
  assert.equal(AUTH_MIN_PASSWORD_LENGTH, 6);

  const validLogin = loginInputSchema.safeParse({
    email: '  USER@ArthoVista.IN ',
    password: 'password123',
    role: 'Backend',
  });
  assert.equal(validLogin.success, true);
  if (validLogin.success) {
    assert.equal(validLogin.data.email, 'user@arthovista.in');
  }

  assert.equal(
    registerAdminInputSchema.safeParse({
      name: 'Founder',
      email: 'founder@arthovista.in',
      password: '12345',
    }).success,
    false
  );

  assert.equal(
    registerDepartmentUserSchema.safeParse({
      name: 'A',
      email: 'user@arthovista.in',
      password: 'password123',
      loginRole: 'IT',
    }).success,
    false
  );

  assert.equal(
    registerDepartmentUserSchema.safeParse({
      name: 'Priya Nair',
      email: 'priya@arthovista.in',
      password: 'password123',
      loginRole: 'Admin',
    }).success,
    false
  );

  // Redirect allowlist blocks open redirects and protocol-relative/backslash tricks
  assert.equal(sanitizePostLoginRedirect('/dashboard/tasks?view=list'), '/dashboard/tasks?view=list');
  assert.equal(sanitizePostLoginRedirect('/finance'), '/finance');
  assert.equal(sanitizePostLoginRedirect('/hr/employees'), '/hr/employees');
  assert.equal(sanitizePostLoginRedirect('/marketing/campaigns'), '/marketing/campaigns');
  assert.equal(sanitizePostLoginRedirect('/analytics/revenue'), '/analytics/revenue');
  assert.equal(sanitizePostLoginRedirect('/admin/drive-management'), '/admin/drive-management');

  assert.equal(
    loginInputSchema.safeParse({
      email: 'hr@arthovista.in',
      password: 'password123',
      role: 'HR',
    }).success,
    true
  );
  assert.equal(
    loginInputSchema.safeParse({
      email: 'other@arthovista.in',
      password: 'password123',
      role: 'Other',
    }).success,
    true
  );
  assert.equal(
    registerDepartmentUserSchema.safeParse({
      name: 'Neha Sharma',
      email: 'neha.hr@arthovista.in',
      password: 'password123',
      loginRole: 'HR',
    }).success,
    true
  );
  assert.equal(
    registerDepartmentUserSchema.safeParse({
      name: 'Rohan Verma',
      email: 'rohan@arthovista.in',
      password: 'password123',
      loginRole: 'Other',
    }).success,
    true
  );
  assert.equal(sanitizePostLoginRedirect('https://evil.com/phish'), '/dashboard');
  assert.equal(sanitizePostLoginRedirect('//evil.com'), '/dashboard');
  assert.equal(sanitizePostLoginRedirect('/\\evil.com'), '/dashboard');
  assert.equal(sanitizePostLoginRedirect('/dashboard\nevil'), '/dashboard');
  assert.equal(sanitizePostLoginRedirect('/dashboardevil'), '/dashboard');

  // Unauthenticated error sanitization never exposes raw Prisma internals
  assert.equal(
    getSafeAuthErrorMessage(new AuthError('Explicit auth failure.', 401), 'Fallback'),
    'Explicit auth failure.'
  );
  assert.equal(
    getSafeAuthErrorMessage(new Error('Invalid prisma.user.findUnique() on host db.internal'), 'Authentication failed.'),
    'Authentication failed.'
  );
  assert.equal(isPrismaErrorCode({ code: 'P2002' }, 'P2002'), true);
  assert.equal(
    sanitizeDbStatusError(new Error('Can not reach postgres://user:secret@db.internal:5432/app')).includes('secret'),
    false
  );
});

test('Auth modular architecture keeps services server-only without "use server", preserves compatibility facade, and hardens registration', () => {
  for (const rel of [
    'features/auth/services/auth-session.service.ts',
    'features/auth/services/login.service.ts',
    'features/auth/services/registration.service.ts',
    'features/auth/lib/password.service.ts',
    'features/auth/lib/cookie.service.ts',
    'features/auth/lib/auth-errors.ts',
  ]) {
    const src = read(rel);
    assert.equal(src.includes("'use server'"), false, `${rel} must not declare 'use server'`);
    assert.equal(src.includes('"use server"'), false, `${rel} must not declare "use server"`);
  }

  // Login service enforces constant-time password verification
  const loginService = read('features/auth/services/login.service.ts');
  assert.ok(loginService.includes('verifyPasswordConstantTime'));

  // Services call auth repository cleanly without importing Prisma directly
  for (const rel of [
    'features/auth/services/auth-session.service.ts',
    'features/auth/services/login.service.ts',
    'features/auth/services/password-change.service.ts',
  ]) {
    const src = read(rel);
    assert.equal(src.includes('@/lib/prisma'), false, `${rel} must use auth repository instead of @/lib/prisma`);
    assert.ok(src.includes('../repositories'), `${rel} must import auth repository`);
  }

  // Auth repository stays server-only without 'use server' and exposes tx-aware methods + strict selects
  const authRepo = read('features/auth/repositories/auth.repository.ts');
  assert.equal(authRepo.includes("'use server'"), false);
  assert.equal(authRepo.includes('"use server"'), false);
  assert.ok(authRepo.includes('AUTH_LOGIN_USER_SELECT'));
  assert.ok(authRepo.includes('AUTH_USER_SELECT'));
  assert.ok(authRepo.includes('runSerializableAuthTransaction'));
  assert.ok(authRepo.includes("isolationLevel: 'Serializable'"));
  assert.ok(authRepo.includes('findUserAuthPasswordRecordById'));
  assert.ok(authRepo.includes('updateUserPasswordWithTokenBump'));

  const authRepoBarrel = read('features/auth/repositories/index.ts');
  for (const sym of [
    'hasAnyWorkspaceUsers',
    'findUserForLoginByEmail',
    'findUserIdByEmail',
    'findRoleIdByName',
    'findDepartmentByName',
    'createWorkspaceUser',
    'runSerializableAuthTransaction',
    'findUserAuthPasswordRecordById',
    'updateUserPasswordWithTokenBump',
  ]) {
    assert.ok(authRepoBarrel.includes(sym), `Missing repository barrel export ${sym}`);
  }

  // Registration service permanently rejects public self-registration
  const regService = read('features/auth/services/registration.service.ts');
  assert.ok(regService.includes('PUBLIC_REGISTRATION_DISABLED_MESSAGE'));
  assert.equal(regService.includes('createWorkspaceUser'), false);

  // Compatibility facade preserves all action signatures + changeTemporaryPasswordAction
  const facade = read('features/auth/actions/auth.actions.ts');
  for (const fn of [
    'getAuthStatusAction',
    'loginAction',
    'registerFirstAdminAction',
    'registerDepartmentUserAction',
    'changeTemporaryPasswordAction',
    'logoutAction',
    'AuthSessionStatus',
  ]) {
    assert.ok(facade.includes(fn), `Missing compatibility export ${fn} in auth.actions.ts`);
  }

  // LoginClient guards double-submit, preserves RoleSelector & PasswordField, and removes public Sign Up UI
  const loginClient = read('features/auth/components/LoginClient.tsx');
  assert.ok(loginClient.includes('if (submitting || dbError) return;'));
  assert.ok(loginClient.includes('<PasswordField'));
  assert.ok(loginClient.includes('<RoleSelector'));
  assert.ok(loginClient.includes('sanitizePostLoginRedirect'));
  assert.equal(loginClient.includes('Sign up with your credentials'), false);
  assert.equal(loginClient.includes('Create Admin Account'), false);
  assert.equal(loginClient.includes('registerDepartmentUserAction'), false);
  assert.equal(loginClient.includes('registerFirstAdminAction'), false);
});

test('Public signup services reject direct calls and admin employee actions enforce requireAdmin + audit logging', async () => {
  const deptSignup = await registerDepartmentUserService({
    name: 'Unauthorized Self Signup',
    email: 'selfsignup@arthovista.com',
    password: 'Password123!',
    loginRole: 'IT',
  });
  assert.equal(deptSignup.ok, false);

  const adminSignup = await registerFirstAdminService({
    name: 'Unauthorized Admin Signup',
    email: 'eviladmin@arthovista.com',
    password: 'Password123!',
  });
  assert.equal(adminSignup.ok, false);

  // Non-Admin accounts cannot use the Admin role selector to resolve or escalate privileges
  assert.equal(normalizeLoginRole('Admin', 'IT', false), 'IT');
  assert.equal(normalizeLoginRole('Admin', 'Finance', false), 'Finance');
  assert.equal(normalizeLoginRole('Admin', 'Admin', true), 'Admin');

  // Non-Admin users cannot access /dashboard/users route even with delegated users.* flags
  assert.equal(
    isRouteAllowedForUser('/dashboard/users', {
      systemRole: 'MANAGER',
      isAdminRole: false,
      permissions: ['users.create', 'users.edit', 'users.manage_roles'],
    }),
    false
  );
  assert.equal(
    isRouteAllowedForUser('/dashboard/users', {
      systemRole: 'ADMIN',
      isAdminRole: true,
      permissions: [],
    }),
    true
  );

  // Temp password update schema & admin password reset schema validation
  assert.equal(
    changeTemporaryPasswordSchema.safeParse({
      currentPassword: 'OldTempPass123!',
      newPassword: 'NewStrongPass123!',
      confirmPassword: 'MismatchPass123!',
    }).success,
    false
  );
  assert.equal(
    changeTemporaryPasswordSchema.safeParse({
      currentPassword: 'OldTempPass123!',
      newPassword: 'NewStrongPass123!',
      confirmPassword: 'NewStrongPass123!',
    }).success,
    true
  );
  assert.equal(resetEmployeePasswordSchema.safeParse({ autoGenerate: true }).success, true);
  assert.equal(resetEmployeePasswordSchema.safeParse({ autoGenerate: false, password: '123' }).success, false);

  // Team actions enforce requireAdmin on employee provisioning, editing, password reset, listing, and deletion
  const teamActions = read('features/team/actions/team.actions.ts');
  for (const fn of [
    'createEmployeeAccountAction',
    'createTeamMemberAction',
    'updateTeamMemberAction',
    'resetEmployeePasswordAction',
    'deleteTeamMemberAction',
    'listUsersDirectoryAction',
  ]) {
    assert.ok(teamActions.includes(fn), `Missing team action ${fn}`);
  }
  const adminCheckCount = (teamActions.match(/await requireAdmin\(\)/g) ?? []).length;
  assert.ok(adminCheckCount >= 6, 'All admin employee management actions must call requireAdmin()');

  // Team service records account lifecycle audit logs without logging plaintext passwords
  const teamService = read('features/team/services/team.service.ts');
  for (const event of [
    'USER_CREATED',
    'USER_ROLE_CHANGED',
    'USER_ACTIVATED',
    'USER_DEACTIVATED',
    'USER_PASSWORD_RESET',
    'AUTH_TEMP_PASSWORD_ISSUED',
  ]) {
    assert.ok(teamService.includes(event), `Expected audit log event ${event} in team.service.ts`);
  }

  // RBAC & portal layouts enforce mustChangePassword before workspace access
  const rbacSrc = read('lib/rbac.ts');
  assert.ok(rbacSrc.includes('mustChangePassword'));
  assert.ok(rbacSrc.includes("AUTH_TEMP_PASSWORD_ISSUED"));
  for (const layoutPath of [
    'components/layout/DashboardLayout.tsx',
    'app/dashboard/layout.tsx',
    'app/hr/layout.tsx',
    'app/finance/layout.tsx',
    'app/analytics/layout.tsx',
    'app/marketing/layout.tsx',
    'app/admin/drive-management/layout.tsx',
  ]) {
    assert.ok(
      read(layoutPath).includes('ForcePasswordChangeGate'),
      `${layoutPath} must enforce ForcePasswordChangeGate`
    );
  }
});
