import { createSign } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { googleDriveFetchJson, type FetchLike } from './client';
import { GoogleDriveApiError, parseGoogleApiErrorBody } from './errors';
import {
  decryptGoogleToken,
  encryptGoogleToken,
  resolveGoogleTokenEncryptionKey,
} from './tokens';

const GOOGLE_OAUTH_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_OAUTH_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';

export interface GoogleEnvInspection {
  oauthConfigured: boolean;
  serviceAccountConfigured: boolean;
  anyConfigured: boolean;
  missingOAuthVars: string[];
  missingServiceAccountVars: string[];
  clientId: string | null;
  clientSecret: string | null;
  redirectUri: string | null;
  serviceAccountEmail: string | null;
  serviceAccountPrivateKey: string | null;
  delegatedAdminEmail: string | null;
}

export function inspectGoogleDriveEnvConfig(
  env: Record<string, string | undefined> = process.env
): GoogleEnvInspection {
  const clientId = env.GOOGLE_DRIVE_CLIENT_ID?.trim() || null;
  const clientSecret = env.GOOGLE_DRIVE_CLIENT_SECRET?.trim() || null;
  const redirectUri = env.GOOGLE_DRIVE_REDIRECT_URI?.trim() || null;
  const hasEncKey = Boolean(resolveGoogleTokenEncryptionKey(env));

  const missingOAuthVars: string[] = [];
  if (!clientId) missingOAuthVars.push('GOOGLE_DRIVE_CLIENT_ID');
  if (!clientSecret) missingOAuthVars.push('GOOGLE_DRIVE_CLIENT_SECRET');
  if (!redirectUri) missingOAuthVars.push('GOOGLE_DRIVE_REDIRECT_URI');
  if (!hasEncKey) missingOAuthVars.push('GOOGLE_DRIVE_ENCRYPTION_KEY');

  const serviceAccountEmail =
    env.GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL?.trim() ||
    env.GOOGLE_DRIVE_CLIENT_EMAIL?.trim() ||
    null;
  const serviceAccountPrivateKey = env.GOOGLE_DRIVE_PRIVATE_KEY?.trim() || null;
  const delegatedAdminEmail = env.GOOGLE_DRIVE_ADMIN_EMAIL?.trim() || null;

  const missingServiceAccountVars: string[] = [];
  if (!serviceAccountEmail) missingServiceAccountVars.push('GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL');
  if (!serviceAccountPrivateKey) missingServiceAccountVars.push('GOOGLE_DRIVE_PRIVATE_KEY');

  const oauthConfigured = missingOAuthVars.length === 0;
  const serviceAccountConfigured = missingServiceAccountVars.length === 0;

  return {
    oauthConfigured,
    serviceAccountConfigured,
    anyConfigured: oauthConfigured || serviceAccountConfigured,
    missingOAuthVars,
    missingServiceAccountVars,
    clientId,
    clientSecret,
    redirectUri,
    serviceAccountEmail,
    serviceAccountPrivateKey,
    delegatedAdminEmail,
  };
}

export interface ParsedOAuthCallbackParams {
  ok: true;
  code: string;
  state: string;
}

export interface ParsedOAuthCallbackError {
  ok: false;
  errorType: 'OAUTH_ERROR' | 'MISSING_BOTH' | 'MISSING_CODE' | 'MISSING_STATE';
  message: string;
}

/**
 * Safely parses OAuth 2.0 callback query parameters without ever returning or logging
 * raw credentials. Checks `nextUrl.searchParams` first and falls back to `requestUrl`
 * to handle proxy/rewrite edge cases.
 */
export function parseGoogleOAuthCallbackParams(
  primaryParams: URLSearchParams,
  requestUrl?: string
): ParsedOAuthCallbackParams | ParsedOAuthCallbackError {
  let fallbackParams: URLSearchParams | null = null;
  if (requestUrl) {
    try {
      fallbackParams = new URL(requestUrl).searchParams;
    } catch {
      fallbackParams = null;
    }
  }

  const getParam = (key: string): string => {
    const primary = primaryParams.get(key)?.trim();
    if (primary) return primary;
    return fallbackParams?.get(key)?.trim() ?? '';
  };

  const oauthError = getParam('error');
  if (oauthError) {
    return {
      ok: false,
      errorType: 'OAUTH_ERROR',
      message: `Google authorization was declined (${oauthError}).`,
    };
  }

  const code = getParam('code');
  const state = getParam('state');

  if (!code && !state) {
    return {
      ok: false,
      errorType: 'MISSING_BOTH',
      message:
        'Missing OAuth authorization code and state parameter. Start the flow using the Connect Google Drive button instead of opening the callback URL directly.',
    };
  }
  if (!code) {
    return {
      ok: false,
      errorType: 'MISSING_CODE',
      message: 'Missing OAuth authorization code parameter from Google redirect.',
    };
  }
  if (!state) {
    return {
      ok: false,
      errorType: 'MISSING_STATE',
      message: 'Missing OAuth state parameter from Google redirect.',
    };
  }

  return { ok: true, code, state };
}

export function buildGoogleOAuthAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  loginHint?: string;
}): string {
  const url = new URL(GOOGLE_OAUTH_AUTH_URL);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GOOGLE_DRIVE_SCOPE);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('state', input.state);
  if (input.loginHint) {
    url.searchParams.set('login_hint', input.loginHint);
  }
  return url.toString();
}

export interface GoogleOAuthTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  token_type: string;
}

export async function exchangeOAuthCodeForTokens(input: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetchImpl?: FetchLike;
}): Promise<GoogleOAuthTokenResponse> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const params = new URLSearchParams({
    code: input.code,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    redirect_uri: input.redirectUri,
    grant_type: 'authorization_code',
  });

  const response = await fetchImpl(GOOGLE_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
    cache: 'no-store',
  });

  if (!response.ok) {
    const raw = await response.text().catch(() => '');
    throw parseGoogleApiErrorBody(response.status, raw);
  }

  return (await response.json()) as GoogleOAuthTokenResponse;
}

export async function refreshOAuthAccessToken(input: {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: FetchLike;
}): Promise<GoogleOAuthTokenResponse> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const params = new URLSearchParams({
    refresh_token: input.refreshToken,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    grant_type: 'refresh_token',
  });

  const response = await fetchImpl(GOOGLE_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
    cache: 'no-store',
  });

  if (!response.ok) {
    const raw = await response.text().catch(() => '');
    throw parseGoogleApiErrorBody(response.status, raw);
  }

  return (await response.json()) as GoogleOAuthTokenResponse;
}

export async function revokeGoogleOAuthToken(
  token: string,
  fetchImpl: FetchLike = fetch
): Promise<boolean> {
  const params = new URLSearchParams({ token });
  const response = await fetchImpl(GOOGLE_OAUTH_REVOKE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
    cache: 'no-store',
  });
  return response.ok;
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64url');
}

export async function fetchServiceAccountAccessToken(input: {
  serviceAccountEmail: string;
  privateKeyPem: string;
  subjectEmail?: string | null;
  fetchImpl?: FetchLike;
}): Promise<GoogleOAuthTokenResponse> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: input.serviceAccountEmail,
      scope: GOOGLE_DRIVE_SCOPE,
      aud: GOOGLE_OAUTH_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
      ...(input.subjectEmail ? { sub: input.subjectEmail } : {}),
    })
  );

  const normalizedKey = input.privateKeyPem.replace(/\\n/g, '\n');
  const signingInput = `${header}.${payload}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(normalizedKey));

  const assertion = `${signingInput}.${signature}`;
  const params = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const response = await fetchImpl(GOOGLE_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
    cache: 'no-store',
  });

  if (!response.ok) {
    const raw = await response.text().catch(() => '');
    throw parseGoogleApiErrorBody(response.status, raw);
  }

  return (await response.json()) as GoogleOAuthTokenResponse;
}

export async function fetchGoogleAboutUser(
  token: string,
  fetchImpl?: FetchLike
): Promise<{ emailAddress: string; displayName: string }> {
  const res = await googleDriveFetchJson<{
    user?: { emailAddress?: string; displayName?: string };
  }>({
    token,
    url: 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)',
    fetchImpl,
  });

  return {
    emailAddress: res.user?.emailAddress ?? '',
    displayName: res.user?.displayName ?? '',
  };
}

const inFlightTokenRefresh = new Map<
  string,
  Promise<{ accessToken: string; authMethod: 'OAUTH' | 'SERVICE_ACCOUNT' }>
>();

/**
 * Resolves a fresh valid Bearer access token for a workspace's configured Google Drive connection.
 * Uses per-workspace single-flight locking to prevent concurrent refresh races.
 * Refreshes OAuth tokens automatically when near expiry; marks status TOKEN_EXPIRED on revoked refresh tokens.
 */
export async function getValidWorkspaceGoogleToken(
  workspaceId: string,
  options?: {
    env?: Record<string, string | undefined>;
    fetchImpl?: FetchLike;
  }
): Promise<{ accessToken: string; authMethod: 'OAUTH' | 'SERVICE_ACCOUNT' }> {
  const resolvedWorkspaceId = workspaceId?.trim();
  if (!resolvedWorkspaceId) {
    throw new GoogleDriveApiError(
      'Workspace context is required for Google Drive token resolution.',
      { status: 400, reason: 'WORKSPACE_REQUIRED', retryable: false }
    );
  }

  const existing = inFlightTokenRefresh.get(resolvedWorkspaceId);
  if (existing) {
    return existing;
  }

  const env = options?.env ?? process.env;
  const fetchImpl = options?.fetchImpl;
  const envConfig = inspectGoogleDriveEnvConfig(env);

  const integration = await prisma.driveGoogleIntegration.findUnique({
    where: { workspaceId: resolvedWorkspaceId },
  });

  // 1. OAuth connection stored in PostgreSQL
  if (integration && integration.authMethod === 'OAUTH' && integration.encryptedRefreshToken) {
    if (!envConfig.oauthConfigured || !envConfig.clientId || !envConfig.clientSecret) {
      throw new GoogleDriveApiError(
        'OAuth server environment variables are incomplete.',
        { status: 500, reason: 'CONFIGURATION_REQUIRED', retryable: false }
      );
    }

    const nowPlusBuffer = new Date(Date.now() + 60_000);
    if (
      integration.encryptedAccessToken &&
      integration.tokenExpiresAt &&
      integration.tokenExpiresAt > nowPlusBuffer
    ) {
      const accessToken = decryptGoogleToken(
        {
          ciphertext: integration.encryptedAccessToken,
          iv: integration.accessTokenIv,
          tag: integration.accessTokenTag,
        },
        resolvedWorkspaceId,
        env
      );
      return { accessToken, authMethod: 'OAUTH' };
    }

    const refreshTask = (async (): Promise<{
      accessToken: string;
      authMethod: 'OAUTH' | 'SERVICE_ACCOUNT';
    }> => {
      const refreshToken = decryptGoogleToken(
        {
          ciphertext: integration.encryptedRefreshToken,
          iv: integration.refreshTokenIv,
          tag: integration.refreshTokenTag,
        },
        resolvedWorkspaceId,
        env
      );

      try {
        const refreshed = await refreshOAuthAccessToken({
          refreshToken,
          clientId: envConfig.clientId!,
          clientSecret: envConfig.clientSecret!,
          fetchImpl,
        });

        const encryptedAccess = encryptGoogleToken(
          refreshed.access_token,
          resolvedWorkspaceId,
          env
        );
        const tokenExpiresAt = new Date(
          Date.now() + (refreshed.expires_in || 3600) * 1000
        );

        await prisma.driveGoogleIntegration.update({
          where: { workspaceId: resolvedWorkspaceId },
          data: {
            status: 'CONNECTED',
            encryptedAccessToken: encryptedAccess.ciphertext,
            accessTokenIv: encryptedAccess.iv,
            accessTokenTag: encryptedAccess.tag,
            tokenExpiresAt,
            lastError: '',
          },
        });

        return { accessToken: refreshed.access_token, authMethod: 'OAUTH' };
      } catch (err) {
        await prisma.driveGoogleIntegration.update({
          where: { workspaceId: resolvedWorkspaceId },
          data: {
            status: 'TOKEN_EXPIRED',
            lastError:
              err instanceof Error
                ? err.message
                : 'Google OAuth refresh token expired or revoked.',
          },
        });
        throw err;
      }
    })();

    inFlightTokenRefresh.set(resolvedWorkspaceId, refreshTask);
    try {
      return await refreshTask;
    } finally {
      inFlightTokenRefresh.delete(resolvedWorkspaceId);
    }
  }

  // 2. Service account authentication when explicitly configured on the server
  if (
    envConfig.serviceAccountConfigured &&
    envConfig.serviceAccountEmail &&
    envConfig.serviceAccountPrivateKey &&
    (!integration || integration.status !== 'NOT_CONNECTED')
  ) {
    const tokenRes = await fetchServiceAccountAccessToken({
      serviceAccountEmail: envConfig.serviceAccountEmail,
      privateKeyPem: envConfig.serviceAccountPrivateKey,
      subjectEmail: envConfig.delegatedAdminEmail,
      fetchImpl,
    });
    return { accessToken: tokenRes.access_token, authMethod: 'SERVICE_ACCOUNT' };
  }

  throw new GoogleDriveApiError(
    envConfig.anyConfigured
      ? 'Google Drive is not connected for this workspace.'
      : 'CONFIGURATION_REQUIRED: Configure Google OAuth or Service Account credentials first.',
    {
      status: 401,
      reason: envConfig.anyConfigured ? 'NOT_CONNECTED' : 'CONFIGURATION_REQUIRED',
      retryable: false,
    }
  );
}
