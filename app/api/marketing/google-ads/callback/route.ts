import { NextRequest, NextResponse } from 'next/server';
import { requireMarketingPermission } from '@/features/marketing/lib/authorization';
import {
  getGoogleAdsApiBaseUrl,
  inspectGoogleAdsConfig,
} from '@/features/marketing/lib/google-ads/client';
import { verifySignedMarketingOAuthState } from '@/features/marketing/lib/token-crypto';
import { saveEncryptedOAuthAccountConnection } from '@/features/marketing/services/integrations.service';

export async function GET(request: NextRequest) {
  try {
    const { user, context } = await requireMarketingPermission(
      'marketing.integrations.manage'
    );

    const code = request.nextUrl.searchParams.get('code')?.trim() || '';
    const state = request.nextUrl.searchParams.get('state')?.trim() || '';
    const oauthErr = request.nextUrl.searchParams.get('error')?.trim() || '';

    const redirectBase = new URL('/marketing/google-ads', request.url);
    if (oauthErr) {
      redirectBase.searchParams.set('oauthError', oauthErr);
      return NextResponse.redirect(redirectBase);
    }

    const verifiedState = verifySignedMarketingOAuthState(state, 'GOOGLE_ADS');
    if (
      !verifiedState ||
      verifiedState.userId !== user.id ||
      verifiedState.workspaceId !== context.workspaceId ||
      !code
    ) {
      redirectBase.searchParams.set('oauthError', 'Invalid or expired OAuth state.');
      return NextResponse.redirect(redirectBase);
    }

    const cfg = inspectGoogleAdsConfig();
    if (!cfg.oauthConfigured) {
      redirectBase.searchParams.set(
        'oauthError',
        'Google Ads OAuth environment variables are missing.'
      );
      return NextResponse.redirect(redirectBase);
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: cfg.redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
    });

    if (!tokenRes.ok) {
      redirectBase.searchParams.set(
        'oauthError',
        `Google token exchange failed (HTTP ${tokenRes.status}).`
      );
      return NextResponse.redirect(redirectBase);
    }

    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };

    if (!tokenJson.access_token) {
      redirectBase.searchParams.set('oauthError', 'Missing access token from Google.');
      return NextResponse.redirect(redirectBase);
    }

    let discoveredCustomerId = cfg.customerId || 'pending-selection';
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${tokenJson.access_token}`,
      };
      if (cfg.developerToken) {
        headers['developer-token'] = cfg.developerToken;
      }
      const listRes = await fetch(
        `${getGoogleAdsApiBaseUrl()}/customers:listAccessibleCustomers`,
        { headers }
      );
      if (listRes.ok) {
        const listData = (await listRes.json()) as { resourceNames?: string[] };
        const first = listData.resourceNames?.[0];
        if (first) {
          discoveredCustomerId = first.replace('customers/', '');
        }
      }
    } catch {
      // Leave pending-selection / configured customerId if discovery cannot complete
    }

    await saveEncryptedOAuthAccountConnection({
      workspaceId: context.workspaceId,
      userId: user.id,
      platform: 'GOOGLE_ADS',
      accountName:
        discoveredCustomerId === 'pending-selection'
          ? 'Google Ads OAuth Account'
          : `Google Ads (${discoveredCustomerId})`,
      externalAccountId: discoveredCustomerId,
      accessToken: tokenJson.access_token,
      refreshToken: tokenJson.refresh_token,
      expiresAt: new Date(
        Date.now() + Math.max(60, Number(tokenJson.expires_in ?? 3500)) * 1000
      ),
      oauthScope: tokenJson.scope || 'https://www.googleapis.com/auth/adwords',
    });

    redirectBase.searchParams.set('connected', '1');
    return NextResponse.redirect(redirectBase);
  } catch (err) {
    const redirectUrl = new URL('/marketing/google-ads', request.url);
    redirectUrl.searchParams.set(
      'oauthError',
      err instanceof Error ? err.message : 'OAuth connection failed.'
    );
    return NextResponse.redirect(redirectUrl);
  }
}
