import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { AuthError, requireAdmin } from '@/lib/rbac';
import { recordDriveActivityLog } from '@/features/drive-management/lib/audit';
import {
  exchangeOAuthCodeForTokens,
  fetchGoogleAboutUser,
  inspectGoogleDriveEnvConfig,
  parseGoogleOAuthCallbackParams,
} from '@/features/drive-management/lib/google-drive/auth';
import { redactGoogleCredentials } from '@/features/drive-management/lib/google-drive/errors';
import {
  encryptGoogleToken,
  verifyOAuthStateToken,
} from '@/features/drive-management/lib/google-drive/tokens';
import { resolveDriveWorkspaceId } from '@/features/drive-management/repositories/drive.repository';

function redirectWithStatus(request: NextRequest, params: Record<string, string>) {
  const url = new URL('/admin/drive-management/shared-drives', request.url);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return NextResponse.redirect(url);
}

export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin();
    const workspaceId = resolveDriveWorkspaceId(admin.workspaceId);
    const parsedParams = parseGoogleOAuthCallbackParams(
      request.nextUrl.searchParams,
      request.url
    );

    if (!parsedParams.ok) {
      return redirectWithStatus(request, {
        googleAuthError: parsedParams.message,
      });
    }

    const { code, state } = parsedParams;

    const envCfg = inspectGoogleDriveEnvConfig();
    if (
      !envCfg.oauthConfigured ||
      !envCfg.clientId ||
      !envCfg.clientSecret ||
      !envCfg.redirectUri
    ) {
      return redirectWithStatus(request, {
        googleAuthError: 'Google OAuth environment variables are not configured on the server.',
      });
    }

    const existing = await prisma.driveGoogleIntegration.findUnique({
      where: { workspaceId },
    });

    if (
      !existing ||
      !existing.oauthStateHash ||
      !existing.oauthStateExpiresAt ||
      existing.oauthStateExpiresAt <= new Date() ||
      !verifyOAuthStateToken(state, existing.oauthStateHash)
    ) {
      return redirectWithStatus(request, {
        googleAuthError: 'Invalid or expired OAuth state parameter. Restart authorization.',
      });
    }

    const tokenRes = await exchangeOAuthCodeForTokens({
      code,
      clientId: envCfg.clientId,
      clientSecret: envCfg.clientSecret,
      redirectUri: envCfg.redirectUri,
    });

    const aboutUser = await fetchGoogleAboutUser(tokenRes.access_token);
    const encAccess = encryptGoogleToken(tokenRes.access_token, workspaceId);
    const encRefresh = tokenRes.refresh_token
      ? encryptGoogleToken(tokenRes.refresh_token, workspaceId)
      : existing.encryptedRefreshToken
        ? {
            ciphertext: existing.encryptedRefreshToken,
            iv: existing.refreshTokenIv,
            tag: existing.refreshTokenTag,
          }
        : null;

    if (!encRefresh) {
      return redirectWithStatus(request, {
        googleAuthError:
          'Google did not return a refresh token. Reconnect with offline consent enabled.',
      });
    }

    const expiresAt = new Date(Date.now() + (tokenRes.expires_in || 3600) * 1000);
    const now = new Date();

    await prisma.driveGoogleIntegration.update({
      where: { workspaceId },
      data: {
        authMethod: 'OAUTH',
        status: 'CONNECTED',
        connectedEmail: aboutUser.emailAddress,
        connectedDisplayName: aboutUser.displayName,
        connectedById: admin.id,
        connectedAt: now,
        lastHealthCheckAt: now,
        lastError: '',
        encryptedAccessToken: encAccess.ciphertext,
        accessTokenIv: encAccess.iv,
        accessTokenTag: encAccess.tag,
        encryptedRefreshToken: encRefresh.ciphertext,
        refreshTokenIv: encRefresh.iv,
        refreshTokenTag: encRefresh.tag,
        tokenExpiresAt: expiresAt,
        oauthStateHash: '',
        oauthStateExpiresAt: null,
      },
    });

    await recordDriveActivityLog({
      workspaceId,
      actorId: admin.id,
      action: 'SHARED_DRIVE_UPDATED',
      targetLabel: `Connected Google Workspace OAuth (${aboutUser.emailAddress || 'verified account'})`,
      metadata: {
        authMethod: 'OAUTH',
        connectedEmail: aboutUser.emailAddress,
      },
    });

    return redirectWithStatus(request, { googleAuth: 'connected' });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const clean = redactGoogleCredentials(
      err instanceof Error ? err.message : 'Google OAuth callback failed.'
    );
    return redirectWithStatus(request, { googleAuthError: clean.slice(0, 220) });
  }
}
