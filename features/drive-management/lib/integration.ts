import { prisma } from '@/lib/prisma';
import type {
  DriveIntegrationStatusDTO,
  GoogleConnectionDetailsDTO,
  GoogleConnectionStatus,
} from '../types';
import { inspectGoogleDriveEnvConfig } from './google-drive/auth';

/**
 * Synchronous env-level inspector (preserved for fast deterministic checks & Phase 1 compatibility).
 * Never returns or exposes credentials/tokens to the browser, and never fakes Connected status.
 */
export function getGoogleDriveIntegrationStatus(
  env: Record<string, string | undefined> = process.env
): DriveIntegrationStatusDTO {
  const hasServiceAccount = Boolean(
    (env.GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL?.trim() || env.GOOGLE_DRIVE_CLIENT_EMAIL?.trim()) &&
      env.GOOGLE_DRIVE_PRIVATE_KEY?.trim()
  );
  if (hasServiceAccount) {
    return {
      connected: true,
      mode: 'SERVICE_ACCOUNT',
      providerLabel: 'Google Drive API (Service Account)',
      notice:
        'Application-level folder permissions and Google Workspace Shared Drive policies are tracked separately. Workspace administrators may retain access under Google Workspace policies.',
    };
  }

  const hasOAuth = Boolean(
    env.GOOGLE_DRIVE_CLIENT_ID?.trim() &&
      env.GOOGLE_DRIVE_CLIENT_SECRET?.trim() &&
      env.GOOGLE_DRIVE_REFRESH_TOKEN?.trim()
  );
  if (hasOAuth) {
    return {
      connected: true,
      mode: 'OAUTH',
      providerLabel: 'Google Drive API (OAuth 2.0)',
      notice:
        'Application-level folder permissions and Google Drive permissions are maintained as distinct layers. Workspace administrators may retain access under Google Workspace policies.',
    };
  }

  return {
    connected: false,
    mode: 'NOT_CONNECTED',
    providerLabel: 'Not Connected',
    notice:
      'Google Drive API credentials are not configured on the server. Application-level access governance runs locally without modifying external Google Drive permissions.',
  };
}

export type AuthoritativeProviderStatus =
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'TOKEN_EXPIRED'
  | 'REAUTH_REQUIRED'
  | 'ERROR'
  | 'SYNCING';

/**
 * Single authoritative provider status normalizer so database token rows alone
 * never imply a healthy connection.
 */
export function resolveAuthoritativeProviderStatus(input: {
  oauthConfigured: boolean;
  serviceAccountConfigured: boolean;
  dbStatus?: string | null;
  hasRefreshToken?: boolean;
  tokenExpiresAt?: Date | null;
  lastError?: string | null;
  now?: Date;
}): AuthoritativeProviderStatus {
  if (!input.oauthConfigured && !input.serviceAccountConfigured && !input.hasRefreshToken) {
    return 'DISCONNECTED';
  }

  const status = (input.dbStatus ?? '').toUpperCase();
  if (status === 'SYNCING') return 'SYNCING';
  if (status === 'CONNECTING') return 'CONNECTING';
  if (status === 'SYNC_FAILED' || status === 'ERROR') return 'ERROR';
  if (status === 'REAUTH_REQUIRED') return 'REAUTH_REQUIRED';
  if (status === 'TOKEN_EXPIRED') return 'TOKEN_EXPIRED';

  if (status === 'CONNECTED') {
    if (!input.hasRefreshToken && !input.serviceAccountConfigured) {
      return 'REAUTH_REQUIRED';
    }
    if (
      input.hasRefreshToken &&
      input.tokenExpiresAt &&
      input.tokenExpiresAt.getTime() <= (input.now ?? new Date()).getTime()
    ) {
      return 'TOKEN_EXPIRED';
    }
    if (input.lastError && /invalid_grant|revoked/i.test(input.lastError)) {
      return 'REAUTH_REQUIRED';
    }
    return 'CONNECTED';
  }

  return 'DISCONNECTED';
}

/**
 * Full database + server-env resolver for Shared Drives dashboard and connection health monitoring.
 * Strictly returns public connection metadata — NEVER exposes tokens, secrets, or private keys.
 */
export async function resolveWorkspaceGoogleConnectionDetails(
  workspaceId: string,
  env: Record<string, string | undefined> = process.env
): Promise<GoogleConnectionDetailsDTO> {
  const resolvedWorkspaceId = workspaceId?.trim();
  if (!resolvedWorkspaceId) {
    throw new Error('Workspace context is required to inspect Google Drive connection status.');
  }
  const envCfg = inspectGoogleDriveEnvConfig(env);
  const [integration, sharedDrivesCount] = await Promise.all([
    prisma.driveGoogleIntegration.findUnique({
      where: { workspaceId: resolvedWorkspaceId },
      select: {
        authMethod: true,
        status: true,
        connectedEmail: true,
        connectedDisplayName: true,
        connectedAt: true,
        lastSyncedAt: true,
        lastHealthCheckAt: true,
        lastError: true,
        encryptedRefreshToken: true,
      },
    }),
    prisma.driveSharedDrive.count({
      where: { workspaceId: resolvedWorkspaceId, syncStatus: 'CONNECTED' },
    }),
  ]);

  const setupInstructions: string[] = [];
  if (!envCfg.oauthConfigured) {
    setupInstructions.push(
      `OAuth 2.0 requires server env vars: ${envCfg.missingOAuthVars.join(', ')}. Configure Redirect URI to /api/drive/google/callback in Google Cloud Console.`
    );
  }
  if (!envCfg.serviceAccountConfigured) {
    setupInstructions.push(
      `Optional Service Account requires: ${envCfg.missingServiceAccountVars.join(', ')} (plus GOOGLE_DRIVE_ADMIN_EMAIL for domain-wide delegation).`
    );
  }

  const missingEnvVars = envCfg.anyConfigured
    ? []
    : Array.from(
        new Set([...envCfg.missingOAuthVars, ...envCfg.missingServiceAccountVars])
      );

  let status: GoogleConnectionStatus = 'NOT_CONNECTED';
  let authMethod: GoogleConnectionDetailsDTO['authMethod'] = 'NONE';
  let connected = false;

  if (!envCfg.anyConfigured && !integration?.encryptedRefreshToken) {
    status = 'CONFIGURATION_REQUIRED';
  } else if (integration) {
    const dbStatus = integration.status as GoogleConnectionStatus;
    if (
      dbStatus === 'CONNECTED' ||
      dbStatus === 'SYNCING' ||
      dbStatus === 'SYNC_FAILED' ||
      dbStatus === 'TOKEN_EXPIRED' ||
      dbStatus === 'CONFIGURATION_REQUIRED' ||
      dbStatus === 'NOT_CONNECTED'
    ) {
      status = dbStatus;
    }
    if (integration.authMethod === 'OAUTH' || integration.authMethod === 'SERVICE_ACCOUNT') {
      authMethod = integration.authMethod;
    }
    connected = status === 'CONNECTED' || status === 'SYNCING';
  } else if (envCfg.serviceAccountConfigured) {
    authMethod = 'SERVICE_ACCOUNT';
    status = 'NOT_CONNECTED';
  }

  return {
    status,
    authMethod,
    connected,
    configured: envCfg.anyConfigured,
    oauthConfigured: envCfg.oauthConfigured,
    serviceAccountConfigured: envCfg.serviceAccountConfigured,
    missingEnvVars,
    setupInstructions,
    connectedEmail: integration?.connectedEmail || envCfg.delegatedAdminEmail || envCfg.serviceAccountEmail || '',
    connectedDisplayName: integration?.connectedDisplayName || '',
    connectedAt: integration?.connectedAt ? integration.connectedAt.toISOString() : null,
    lastSyncedAt: integration?.lastSyncedAt ? integration.lastSyncedAt.toISOString() : null,
    lastHealthCheckAt: integration?.lastHealthCheckAt
      ? integration.lastHealthCheckAt.toISOString()
      : null,
    connectedSharedDrivesCount: sharedDrivesCount,
    lastError: integration?.lastError || '',
  };
}
