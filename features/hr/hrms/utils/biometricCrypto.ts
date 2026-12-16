import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import { AuthError } from '@/lib/rbac';
import { parseStoredDescriptors } from './faceMatcher';

interface EncryptedBiometricEnvelope {
  v: 1;
  alg: 'aes-256-gcm';
  iv: string;
  authTag: string;
  ciphertext: string;
}

const BIOMETRIC_KEY_MIN_LENGTH = 16;

function resolveBiometricMasterSecret(
  env: Record<string, string | undefined> = process.env
): string {
  const dedicated = env.HRMS_BIOMETRIC_ENCRYPTION_KEY?.trim();
  if (dedicated) {
    if (dedicated.length < BIOMETRIC_KEY_MIN_LENGTH) {
      throw new AuthError(
        'HRMS_BIOMETRIC_ENCRYPTION_KEY must be at least 16 characters.',
        500
      );
    }
    return dedicated;
  }

  const fallback =
    env.VAULT_ENCRYPTION_KEY?.trim() ||
    env.AUTH_SECRET?.trim() ||
    env.TOTP_ENCRYPTION_KEY?.trim() ||
    '';
  if (fallback.length >= BIOMETRIC_KEY_MIN_LENGTH) {
    return fallback;
  }

  if (env.NODE_ENV === 'production') {
    throw new AuthError(
      'Biometric encryption key is not configured. Set HRMS_BIOMETRIC_ENCRYPTION_KEY in the server environment.',
      500
    );
  }

  return 'dev-only-non-prod-biometric-key-32bytes';
}

function deriveBiometricAesKey(
  env: Record<string, string | undefined> = process.env
): Buffer {
  const master = resolveBiometricMasterSecret(env);
  return Buffer.from(
    hkdfSync(
      'sha256',
      master,
      'arthovista-hrms-biometric-salt-v1',
      'employee-biometric-aes-256-gcm',
      32
    )
  );
}

/**
 * Encrypts normalized 128-D face descriptors using AES-256-GCM before DB persistence.
 */
export function encryptBiometricDescriptors(
  descriptors: number[][],
  env: Record<string, string | undefined> = process.env
): string {
  const key = deriveBiometricAesKey(env);
  const iv = randomBytes(12);
  const plaintext = JSON.stringify(descriptors);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const envelope: EncryptedBiometricEnvelope = {
    v: 1,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
  return JSON.stringify(envelope);
}

/**
 * Decrypts stored AES-256-GCM biometric descriptors server-side only.
 * Supports reading legacy plaintext `descriptorsJson` during rolling migrations when `descriptorsEncrypted` is empty.
 */
export function decryptBiometricDescriptors(params: {
  descriptorsEncrypted?: string | null;
  legacyPlaintextJson?: string | null;
  env?: Record<string, string | undefined>;
}): number[][] {
  const encRaw = params.descriptorsEncrypted?.trim();
  if (!encRaw) {
    return parseStoredDescriptors(params.legacyPlaintextJson ?? '[]');
  }

  let envelope: EncryptedBiometricEnvelope;
  try {
    envelope = JSON.parse(encRaw) as EncryptedBiometricEnvelope;
  } catch {
    throw new AuthError('Stored biometric envelope is malformed.', 500);
  }

  if (
    !envelope ||
    envelope.v !== 1 ||
    envelope.alg !== 'aes-256-gcm' ||
    !envelope.iv ||
    !envelope.authTag ||
    !envelope.ciphertext
  ) {
    throw new AuthError('Unsupported biometric encryption format.', 500);
  }

  try {
    const key = deriveBiometricAesKey(params.env);
    const iv = Buffer.from(envelope.iv, 'base64');
    const authTag = Buffer.from(envelope.authTag, 'base64');
    const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');
    return parseStoredDescriptors(decrypted);
  } catch {
    throw new AuthError(
      'Unable to decrypt biometric profile with the current encryption key.',
      500
    );
  }
}
