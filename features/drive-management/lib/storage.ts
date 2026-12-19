import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ALLOWED_DOCUMENT_EXTENSIONS,
  ALLOWED_DOCUMENT_MIME_TYPES,
  EXTENSION_TO_CANONICAL_MIME,
  MAX_DOCUMENT_SIZE_BYTES,
} from '../constants';
import type { DriveStorageStatusDTO } from '../types';
import { extractFileExtension } from '../utils';
import { getGoogleDriveIntegrationStatus } from './integration';

/**
 * Inspects whether a private server-side file storage backend is configured.
 * Never treats `public/` or the PostgreSQL database as document binary storage,
 * and never pretends uploads work when storage is unconfigured.
 */
export function getDriveStorageStatus(
  env: Record<string, string | undefined> = process.env
): DriveStorageStatusDTO {
  const privateDir = env.DRIVE_PRIVATE_STORAGE_DIR?.trim();
  if (privateDir) {
    const resolved = path.resolve(privateDir);
    const publicDir = path.resolve(process.cwd(), 'public');
    if (resolved === publicDir || resolved.startsWith(`${publicDir}${path.sep}`)) {
      return {
        configured: false,
        provider: 'NOT_CONNECTED',
        label: 'Invalid Public Storage Path',
        notice:
          'DRIVE_PRIVATE_STORAGE_DIR cannot point inside the public web directory. Configure an external private directory.',
      };
    }

    return {
      configured: true,
      provider: 'LOCAL_PRIVATE',
      label: 'Private Server Vault Storage',
      notice:
        'Documents are saved outside the public web root using opaque storage keys and streamed strictly through RBAC-enforced endpoints.',
    };
  }

  const googleStatus = getGoogleDriveIntegrationStatus(env);
  if (googleStatus.connected) {
    return {
      configured: true,
      provider: 'GOOGLE_DRIVE',
      label: googleStatus.providerLabel,
      notice: googleStatus.notice,
    };
  }

  return {
    configured: false,
    provider: 'NOT_CONNECTED',
    label: 'Storage Configuration Required',
    notice:
      'No private file storage provider is configured. Set DRIVE_PRIVATE_STORAGE_DIR on the server (or connect Google Drive credentials) before uploading documents.',
  };
}

function getPrivateStorageRoot(
  env: Record<string, string | undefined> = process.env
): string {
  const raw = env.DRIVE_PRIVATE_STORAGE_DIR?.trim();
  if (!raw) {
    throw new Error(
      'Private document storage is not configured. Set DRIVE_PRIVATE_STORAGE_DIR on the server.'
    );
  }
  const resolved = path.resolve(raw);
  const publicDir = path.resolve(process.cwd(), 'public');
  if (resolved === publicDir || resolved.startsWith(`${publicDir}${path.sep}`)) {
    throw new Error('Unsafe storage path: cannot store private documents inside public/.');
  }
  return resolved;
}

function resolveContainedStoragePath(storageRoot: string, storageKey: string): string {
  if (!storageKey || storageKey.includes('..') || path.isAbsolute(storageKey)) {
    throw new Error('Invalid opaque storage key.');
  }
  const target = path.resolve(storageRoot, storageKey);
  const rel = path.relative(storageRoot, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Path traversal rejected.');
  }
  return target;
}

export function validateUploadFileMetadata(input: {
  fileName: string;
  declaredMimeType: string;
  sizeBytes: number;
}): { ok: true; canonicalMime: string; cleanFileName: string } | { ok: false; error: string } {
  const cleanFileName = path.basename(input.fileName.trim());
  if (!cleanFileName || cleanFileName.length > 180) {
    return { ok: false, error: 'Invalid file name.' };
  }
  if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
    return { ok: false, error: 'Uploaded file cannot be empty.' };
  }
  if (input.sizeBytes > MAX_DOCUMENT_SIZE_BYTES) {
    return { ok: false, error: 'File exceeds the 25 MB maximum upload limit.' };
  }

  const ext = extractFileExtension(cleanFileName);
  if (
    !ext ||
    !(ALLOWED_DOCUMENT_EXTENSIONS as readonly string[]).includes(ext)
  ) {
    return {
      ok: false,
      error: 'Unsupported file extension. Allowed: PDF, DOC, DOCX, XLS, XLSX, JPG, JPEG, PNG, WebP.',
    };
  }

  const expectedMime = EXTENSION_TO_CANONICAL_MIME[ext];
  const declared = input.declaredMimeType.trim().toLowerCase();
  if (declared && declared !== 'application/octet-stream' && !ALLOWED_DOCUMENT_MIME_TYPES.has(declared)) {
    return {
      ok: false,
      error: 'Unsupported file MIME type.',
    };
  }

  return { ok: true, canonicalMime: expectedMime, cleanFileName };
}

export async function writePrivateDriveObject(input: {
  workspaceId: string;
  clientId: string;
  buffer: Uint8Array;
  env?: Record<string, string | undefined>;
}): Promise<{ storageKey: string; checksumSha256: string; provider: 'LOCAL_PRIVATE' }> {
  const root = getPrivateStorageRoot(input.env);
  const safeWs = input.workspaceId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeClient = input.clientId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const objectKey = path.posix.join(safeWs, safeClient, `${randomUUID()}.bin`);
  const absPath = resolveContainedStoragePath(root, objectKey);

  await fs.mkdir(path.dirname(absPath), { recursive: true, mode: 0o700 });
  await fs.writeFile(absPath, input.buffer, { mode: 0o600 });

  const checksumSha256 = createHash('sha256').update(input.buffer).digest('hex');
  return {
    storageKey: objectKey,
    checksumSha256,
    provider: 'LOCAL_PRIVATE',
  };
}

export async function readPrivateDriveObject(
  storageKey: string,
  env?: Record<string, string | undefined>
): Promise<Buffer> {
  const root = getPrivateStorageRoot(env);
  const absPath = resolveContainedStoragePath(root, storageKey);
  return fs.readFile(absPath);
}

export interface PrivateStorageHealthResult {
  healthy: boolean;
  configured: boolean;
  writable: boolean;
  provider: 'LOCAL_PRIVATE' | 'NOT_CONNECTED';
  reason?: string;
}

/**
 * Verifies private storage configuration and writability without exposing
 * any physical filesystem paths to API clients.
 */
export async function checkPrivateStorageHealth(
  env: Record<string, string | undefined> = process.env
): Promise<PrivateStorageHealthResult> {
  const raw = env.DRIVE_PRIVATE_STORAGE_DIR?.trim();
  if (!raw) {
    return {
      healthy: false,
      configured: false,
      writable: false,
      provider: 'NOT_CONNECTED',
      reason: 'DRIVE_PRIVATE_STORAGE_DIR is not configured.',
    };
  }

  let root: string;
  try {
    root = getPrivateStorageRoot(env);
  } catch (err) {
    return {
      healthy: false,
      configured: false,
      writable: false,
      provider: 'NOT_CONNECTED',
      reason:
        err instanceof Error && err.message.includes('public/')
          ? 'DRIVE_PRIVATE_STORAGE_DIR cannot point inside the public web directory.'
          : 'Invalid private storage configuration.',
    };
  }

  const probeName = `.health-probe-${randomUUID()}.tmp`;
  const probePath = resolveContainedStoragePath(root, probeName);
  try {
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    await fs.writeFile(probePath, 'ok', { mode: 0o600 });
    await fs.unlink(probePath);
    return {
      healthy: true,
      configured: true,
      writable: true,
      provider: 'LOCAL_PRIVATE',
    };
  } catch {
    return {
      healthy: false,
      configured: true,
      writable: false,
      provider: 'LOCAL_PRIVATE',
      reason: 'Private storage directory is not writable by the server process.',
    };
  }
}

export async function deletePrivateDriveObject(
  storageKey: string,
  env?: Record<string, string | undefined>
): Promise<void> {
  if (!storageKey) return;
  try {
    const root = getPrivateStorageRoot(env);
    const absPath = resolveContainedStoragePath(root, storageKey);
    await fs.unlink(absPath);
  } catch {
    // Ignore missing object on cleanup
  }
}
