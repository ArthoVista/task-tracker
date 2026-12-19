import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  assertServerEnvironmentOnce,
  buildSafeEnvHealthPayload,
  inspectServerEnvironment,
  resetServerEnvironmentCacheForTests,
} from '../env';

describe('Production Environment Validation & Health Payload', () => {
  it('fails validation and throws on startup when mandatory production vars are missing', () => {
    resetServerEnvironmentCacheForTests();
    const report = inspectServerEnvironment({ NODE_ENV: 'production' });
    assert.equal(report.valid, false);
    assert.deepEqual(report.missingMandatory.sort(), ['AUTH_SECRET', 'DATABASE_URL']);

    assert.throws(
      () => assertServerEnvironmentOnce({ NODE_ENV: 'production' }),
      /Invalid production server environment configuration/
    );
    resetServerEnvironmentCacheForTests();
  });

  it('allows missing optional integrations in both development and production', () => {
    const validCore = {
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/appdb',
      AUTH_SECRET: 'a'.repeat(40),
    };

    const dev = inspectServerEnvironment({ ...validCore, NODE_ENV: 'development' });
    assert.equal(dev.valid, true);
    assert.equal(dev.errors.length, 0);
    assert.equal(dev.integrations.driveGoogleOAuth, false);
    assert.equal(dev.integrations.razorpay, false);

    const prod = inspectServerEnvironment({ ...validCore, NODE_ENV: 'production' });
    assert.equal(prod.valid, true);
    assert.ok(prod.warnings.some((w) => w.includes('CRON_SECRET')));
  });

  it('does not throw in development mode when mandatory vars are missing', () => {
    resetServerEnvironmentCacheForTests();
    const report = assertServerEnvironmentOnce({ NODE_ENV: 'development' });
    assert.equal(report.valid, true);
    assert.ok(report.warnings.length >= 2);
    resetServerEnvironmentCacheForTests();
  });

  it('rejects invalid URL formats and invalid encryption key formats', () => {
    const report = inspectServerEnvironment({
      NODE_ENV: 'production',
      DATABASE_URL: 'mysql://wrong-driver/db',
      AUTH_SECRET: 'short',
      APP_URL: 'not-a-url',
      GOOGLE_DRIVE_REDIRECT_URI: 'ftp://bad.example.com/cb',
      GOOGLE_DRIVE_ENCRYPTION_KEY: 'too-short',
      TOTP_ENCRYPTION_KEY: 'tiny',
      MARKETING_ENCRYPTION_KEY: 'invalid',
    });

    assert.equal(report.valid, false);
    assert.ok(report.errors.some((e) => e.includes('DATABASE_URL')));
    assert.ok(report.errors.some((e) => e.includes('AUTH_SECRET')));
    assert.ok(report.errors.some((e) => e.includes('APP_URL')));
    assert.ok(report.errors.some((e) => e.includes('GOOGLE_DRIVE_REDIRECT_URI')));
    assert.ok(report.errors.some((e) => e.includes('GOOGLE_DRIVE_ENCRYPTION_KEY')));
    assert.ok(report.errors.some((e) => e.includes('TOTP_ENCRYPTION_KEY')));
    assert.ok(report.errors.some((e) => e.includes('MARKETING_ENCRYPTION_KEY')));
  });

  it('never leaks secret values, lengths, DB URLs, or filesystem paths in health payload', () => {
    const secretDb = 'postgresql://supersecretuser:supersecretpass@db.internal:5432/prod';
    const secretAuth = 'ultra-secret-auth-signing-key-value-123456';
    const secretDriveKey = 'a'.repeat(64);
    const privatePath = '/var/private/arthovista-vault-secret-dir';

    const payload = buildSafeEnvHealthPayload({
      NODE_ENV: 'production',
      DATABASE_URL: secretDb,
      AUTH_SECRET: secretAuth,
      GOOGLE_DRIVE_ENCRYPTION_KEY: secretDriveKey,
      DRIVE_PRIVATE_STORAGE_DIR: privatePath,
      CRON_SECRET: 'super-secret-cron-token-value',
    });

    const serialized = JSON.stringify(payload);
    assert.equal(serialized.includes(secretDb), false);
    assert.equal(serialized.includes(secretAuth), false);
    assert.equal(serialized.includes(secretDriveKey), false);
    assert.equal(serialized.includes(privatePath), false);
    assert.equal(serialized.includes('super-secret-cron-token-value'), false);
    assert.equal(payload.cronReady, true);
    assert.equal(payload.status, 'DEGRADED'); // partial Google Drive config warning
  });

  it('caches startup report across repeated assertServerEnvironmentOnce calls', () => {
    resetServerEnvironmentCacheForTests();
    const first = assertServerEnvironmentOnce({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/a',
      AUTH_SECRET: 'x'.repeat(32),
    });
    const second = assertServerEnvironmentOnce({
      NODE_ENV: 'production',
    });
    assert.equal(first, second);
    resetServerEnvironmentCacheForTests();
  });

  it('guards /api/admin/env-health with requireAdmin and no-store cache headers', () => {
    const routePath = path.resolve(process.cwd(), 'app/api/admin/env-health/route.ts');
    const source = fs.readFileSync(routePath, 'utf8');
    assert.match(source, /requireAdmin\(\)/);
    assert.match(source, /Cache-Control.*no-store/);
    assert.match(source, /buildSafeEnvHealthPayload\(\)/);
    assert.doesNotMatch(source, /process\.env\./);
  });
});
