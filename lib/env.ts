import { z } from 'zod';

if (typeof window !== 'undefined') {
  throw new Error('lib/env.ts is server-only and must never be imported into client bundles.');
}

const optionalUrl = z
  .string()
  .trim()
  .optional()
  .refine(
    (val) => {
      if (!val) return true;
      try {
        const u = new URL(val);
        return u.protocol === 'http:' || u.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'Must be a valid http:// or https:// URL when provided.' }
  );

const optionalPostgresUrl = z
  .string()
  .trim()
  .optional()
  .refine(
    (val) => {
      if (!val) return true;
      return val.startsWith('postgres://') || val.startsWith('postgresql://');
    },
    { message: 'DATABASE_URL must start with postgres:// or postgresql://.' }
  );

const optionalHex32Key = z
  .string()
  .trim()
  .optional()
  .refine(
    (val) => {
      if (!val) return true;
      if (/^[0-9a-fA-F]{64}$/.test(val)) return true;
      try {
        const buf = Buffer.from(val, 'base64');
        if (buf.length === 32) return true;
      } catch {
        // ignore base64 parse failure
      }
      return Buffer.byteLength(val, 'utf8') >= 32;
    },
    { message: 'Encryption key must be 64 hex chars, 32-byte base64, or >= 32 UTF-8 bytes.' }
  );

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).optional(),
  DATABASE_URL: optionalPostgresUrl,
  AUTH_SECRET: z.string().trim().optional(),
  TOTP_ENCRYPTION_KEY: optionalHex32Key,
  VAULT_ENCRYPTION_KEY: z.string().trim().optional(),
  HRMS_BIOMETRIC_ENCRYPTION_KEY: z.string().trim().optional(),
  HRMS_INTEGRATION_SECRET: z.string().trim().optional(),
  DRIVE_PRIVATE_STORAGE_DIR: z.string().trim().optional(),
  GOOGLE_DRIVE_CLIENT_ID: z.string().trim().optional(),
  GOOGLE_DRIVE_CLIENT_SECRET: z.string().trim().optional(),
  GOOGLE_DRIVE_REDIRECT_URI: optionalUrl,
  GOOGLE_DRIVE_ENCRYPTION_KEY: optionalHex32Key,
  RAZORPAY_KEY_ID: z.string().trim().optional(),
  RAZORPAY_KEY_SECRET: z.string().trim().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().trim().optional(),
  WHATSAPP_CLOUD_API_TOKEN: z.string().trim().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().trim().optional(),
  WHATSAPP_BUSINESS_ACCOUNT_ID: z.string().trim().optional(),
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: z.string().trim().optional(),
  WHATSAPP_APP_SECRET: z.string().trim().optional(),
  FINANCE_EMAIL_PROVIDER: z.string().trim().optional(),
  EMAIL_API_KEY: z.string().trim().optional(),
  EMAIL_FROM_ADDRESS: z.string().trim().optional(),
  EMAIL_FROM_NAME: z.string().trim().optional(),
  EMAIL_RELAY_WEBHOOK_URL: optionalUrl,
  CRON_SECRET: z.string().trim().optional(),
  APP_URL: optionalUrl,
  NEXT_PUBLIC_APP_URL: optionalUrl,
  MARKETING_ENCRYPTION_KEY: optionalHex32Key,
  MARKETING_ATTRIBUTION_WEBHOOK_SECRET: z.string().trim().optional(),
  GOOGLE_ADS_REDIRECT_URI: optionalUrl,
  META_ADS_REDIRECT_URI: optionalUrl,
  SALES_CRM_API_URL: optionalUrl,
});

export interface ServerEnvironmentReport {
  valid: boolean;
  missingMandatory: string[];
  errors: string[];
  warnings: string[];
  integrations: {
    database: boolean;
    auth: boolean;
    totpMfa: boolean;
    hrmsIntegration: boolean;
    driveLocalStorage: boolean;
    driveGoogleOAuth: boolean;
    razorpay: boolean;
    whatsapp: boolean;
    email: boolean;
    cronSecret: boolean;
  };
}

export interface SafeEnvHealthPayload {
  status: 'READY' | 'DEGRADED' | 'INVALID';
  environment: 'development' | 'production' | 'test';
  valid: boolean;
  missingMandatory: string[];
  errors: string[];
  warnings: string[];
  cronReady: boolean;
  integrations: ServerEnvironmentReport['integrations'];
}

function hasValue(val?: string): boolean {
  return Boolean(val && val.trim().length > 0);
}

/**
 * Validates server-side environment configuration without exposing any secret values
 * and without forcing optional integrations to be configured in local development.
 */
export function inspectServerEnvironment(
  env: Record<string, string | undefined> = process.env
): ServerEnvironmentReport {
  const parsed = serverEnvSchema.safeParse(env);
  const errors: string[] = [];
  const warnings: string[] = [];
  const missingMandatory: string[] = [];

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push(`${issue.path.join('.')}: ${issue.message}`);
    }
  }

  const isProd = env.NODE_ENV === 'production';

  if (!hasValue(env.DATABASE_URL)) {
    missingMandatory.push('DATABASE_URL');
    (isProd ? errors : warnings).push('DATABASE_URL is not configured.');
  }

  if (!hasValue(env.AUTH_SECRET)) {
    missingMandatory.push('AUTH_SECRET');
    (isProd ? errors : warnings).push('AUTH_SECRET is not configured.');
  } else if ((env.AUTH_SECRET?.trim().length ?? 0) < 32) {
    (isProd ? errors : warnings).push('AUTH_SECRET should be at least 32 characters.');
  }

  if (isProd && !hasValue(env.CRON_SECRET)) {
    warnings.push('CRON_SECRET is unset; /api/cron/* endpoints will reject requests.');
  }

  // Partial integration checks (warn cleanly if an integration is half-configured)
  const driveOAuthVars = [
    env.GOOGLE_DRIVE_CLIENT_ID,
    env.GOOGLE_DRIVE_CLIENT_SECRET,
    env.GOOGLE_DRIVE_REDIRECT_URI,
    env.GOOGLE_DRIVE_ENCRYPTION_KEY,
  ];
  const driveOAuthSet = driveOAuthVars.filter(hasValue).length;
  if (driveOAuthSet > 0 && driveOAuthSet < driveOAuthVars.length) {
    warnings.push('Google Drive OAuth is partially configured; all 4 GOOGLE_DRIVE_* vars are required.');
  }

  const razorpayVars = [
    env.RAZORPAY_KEY_ID,
    env.RAZORPAY_KEY_SECRET,
    env.RAZORPAY_WEBHOOK_SECRET,
  ];
  const razorpaySet = razorpayVars.filter(hasValue).length;
  if (razorpaySet > 0 && razorpaySet < razorpayVars.length) {
    warnings.push('Razorpay is partially configured; Key ID, Key Secret, and Webhook Secret are all required.');
  }

  return {
    valid: errors.length === 0,
    missingMandatory,
    errors,
    warnings,
    integrations: {
      database: hasValue(env.DATABASE_URL),
      auth: hasValue(env.AUTH_SECRET),
      totpMfa: hasValue(env.TOTP_ENCRYPTION_KEY),
      hrmsIntegration: hasValue(env.HRMS_INTEGRATION_SECRET),
      driveLocalStorage: hasValue(env.DRIVE_PRIVATE_STORAGE_DIR),
      driveGoogleOAuth: driveOAuthSet === driveOAuthVars.length,
      razorpay: razorpaySet === razorpayVars.length,
      whatsapp:
        hasValue(env.WHATSAPP_CLOUD_API_TOKEN) &&
        hasValue(env.WHATSAPP_PHONE_NUMBER_ID) &&
        hasValue(env.WHATSAPP_APP_SECRET),
      email: hasValue(env.EMAIL_API_KEY) && hasValue(env.EMAIL_FROM_ADDRESS),
      cronSecret: hasValue(env.CRON_SECRET),
    },
  };
}

/**
 * Produces a strictly non-sensitive health payload safe for authenticated Admin diagnostics.
 * Never includes secret values, lengths, tokens, keys, DB URLs, or filesystem paths.
 */
export function buildSafeEnvHealthPayload(
  env: Record<string, string | undefined> = process.env
): SafeEnvHealthPayload {
  const report = inspectServerEnvironment(env);
  const environment =
    env.NODE_ENV === 'production' || env.NODE_ENV === 'test'
      ? env.NODE_ENV
      : 'development';

  const status: SafeEnvHealthPayload['status'] = !report.valid
    ? 'INVALID'
    : report.warnings.length > 0
      ? 'DEGRADED'
      : 'READY';

  return {
    status,
    environment,
    valid: report.valid,
    missingMandatory: report.missingMandatory,
    errors: report.errors,
    warnings: report.warnings,
    cronReady: report.integrations.cronSecret,
    integrations: report.integrations,
  };
}

let cachedStartupReport: ServerEnvironmentReport | null = null;

/**
 * Runs environment validation at most once per server process.
 * Fails fast in production when mandatory configuration is invalid or missing.
 * Logs warnings without blocking local development.
 */
export function assertServerEnvironmentOnce(
  env: Record<string, string | undefined> = process.env
): ServerEnvironmentReport {
  if (cachedStartupReport) {
    return cachedStartupReport;
  }

  const report = inspectServerEnvironment(env);
  cachedStartupReport = report;

  if (!report.valid && env.NODE_ENV === 'production') {
    throw new Error(
      `Invalid production server environment configuration: ${report.errors.join(' | ')}`
    );
  }

  if (report.warnings.length > 0) {
    console.warn(`[env] Configuration warnings: ${report.warnings.join(' | ')}`);
  }

  return report;
}

export function resetServerEnvironmentCacheForTests(): void {
  cachedStartupReport = null;
}
