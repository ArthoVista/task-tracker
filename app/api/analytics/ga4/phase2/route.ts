import { NextRequest, NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/rbac';
import { inspectGa4Config } from '@/features/business-analytics/lib/ga4/client';
import {
  fetchGa4Phase2Report,
  resolveGa4Phase2DateRange,
  type Ga4Phase2DatePreset,
} from '@/features/business-analytics/lib/ga4/phase2-client';

async function exchangeGa4RefreshToken(cfg: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}): Promise<string> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: cfg.refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(`Google OAuth token refresh failed (HTTP ${res.status}).`);
  }

  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) {
    throw new Error('Google OAuth token response did not include access_token.');
  }
  return json.access_token;
}

/**
 * Admin-protected GA4 Phase 2 Advanced Website Analytics endpoint.
 * Never returns OAuth tokens, client secrets, or refresh tokens.
 */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (err) {
    const status = err instanceof AuthError ? err.status : 401;
    return NextResponse.json(
      { ok: false, error: status === 403 ? 'Forbidden' : 'Unauthorized' },
      { status, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const sp = request.nextUrl.searchParams;
  const preset = (sp.get('range') || '30d') as Ga4Phase2DatePreset;
  const startDate = sp.get('startDate') || undefined;
  const endDate = sp.get('endDate') || undefined;
  const refresh = sp.get('refresh') === '1';

  let dateRange;
  try {
    dateRange = resolveGa4Phase2DateRange({ preset, startDate, endDate });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Invalid date range.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const cfg = inspectGa4Config();
  if (!cfg.configured) {
    return NextResponse.json(
      {
        ok: true,
        status: 'CONFIGURATION_REQUIRED',
        websiteUrl: 'https://arthovista.com',
        dateRange,
        missingVars: cfg.missingVars,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const refreshToken = process.env.GA4_REFRESH_TOKEN?.trim() || '';
    const accessToken = await exchangeGa4RefreshToken({
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      refreshToken,
    });

    const report = await fetchGa4Phase2Report({
      propertyId: cfg.propertyId,
      accessToken,
      dateRange,
      bypassCache: refresh,
    });

    return NextResponse.json(
      { ok: true, status: 'CONNECTED', report },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        status: 'API_ERROR',
        error:
          err instanceof Error
            ? err.message
            : 'Unable to fetch GA4 Phase 2 analytics.',
      },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
