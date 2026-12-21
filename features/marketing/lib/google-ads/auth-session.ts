import { prisma } from '@/lib/prisma';
import { refreshGoogleAdsAccessToken } from './client';
import { decryptMarketingOAuthToken } from '../token-crypto';
import { findMarketingAccountTokenBundle } from '../../repositories/marketing.repository';

export type AuthorizedGoogleAdsSessionResult =
  | {
      ok: true;
      accessToken: string;
      accountId: string;
      customerId: string;
      managerCustomerId: string | null;
      workspaceId: string;
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

/**
 * Resolves, decrypts, and refreshes (when near expiry) a workspace-scoped
 * Google Ads OAuth access token. Never returns or logs raw secrets.
 */
export async function resolveAuthorizedGoogleAdsSession(params: {
  workspaceId: string;
  accountId: string;
}): Promise<AuthorizedGoogleAdsSessionResult> {
  const tokenBundle = await findMarketingAccountTokenBundle(
    params.workspaceId,
    params.accountId
  );
  if (!tokenBundle || tokenBundle.platform !== 'GOOGLE_ADS') {
    return {
      ok: false,
      status: 404,
      error: 'Authorized Google Ads account not found in this workspace.',
    };
  }

  if (tokenBundle.status !== 'CONNECTED' || !tokenBundle.encryptedAccessToken) {
    return {
      ok: false,
      status: 409,
      error: 'Google Ads OAuth connection is not active.',
    };
  }

  let accessToken = decryptMarketingOAuthToken(
    {
      ciphertext: tokenBundle.encryptedAccessToken,
      iv: tokenBundle.accessTokenIv,
      tag: tokenBundle.accessTokenTag,
    },
    params.workspaceId,
    'GOOGLE_ADS'
  );

  if (
    tokenBundle.tokenExpiresAt &&
    tokenBundle.tokenExpiresAt.getTime() < Date.now() + 60_000 &&
    tokenBundle.encryptedRefreshToken
  ) {
    const refreshed = await refreshGoogleAdsAccessToken({
      encryptedRefreshToken: tokenBundle.encryptedRefreshToken,
      refreshTokenIv: tokenBundle.refreshTokenIv,
      refreshTokenTag: tokenBundle.refreshTokenTag,
      workspaceId: params.workspaceId,
    });
    if (!refreshed.ok) {
      return {
        ok: false,
        status: 502,
        error: refreshed.error,
      };
    }
    accessToken = refreshed.accessToken;
    await prisma.marketingPlatformAccount.update({
      where: { id: tokenBundle.id },
      data: {
        encryptedAccessToken: refreshed.encryptedBundle.ciphertext,
        accessTokenIv: refreshed.encryptedBundle.iv,
        accessTokenTag: refreshed.encryptedBundle.tag,
        tokenExpiresAt: refreshed.expiresAt,
      },
    });
  }

  return {
    ok: true,
    accessToken,
    accountId: tokenBundle.id,
    customerId: tokenBundle.externalAccountId,
    managerCustomerId: tokenBundle.managerAccountId,
    workspaceId: params.workspaceId,
  };
}
