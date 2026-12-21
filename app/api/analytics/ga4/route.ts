import { NextRequest, NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/rbac';
import {
  fetchGa4WebsiteReport,
  inspectGa4Config,
  resolveGa4DateRange,
  type Ga4DatePreset,
} from '@/features/business-analytics/lib/ga4/client';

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
 * Admin-protected GA4 website traffic endpoint for https://arthovista.com.
 * Never returns OAuth tokens, client secrets, or raw credentials.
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

  const presetParam = (request.nextUrl.searchParams.get('range') || '30d') as Ga4DatePreset;
  const startDate = request.nextUrl.searchParams.get('startDate') || undefined;
  const endDate = request.nextUrl.searchParams.get('endDate') || undefined;

  let dateRange;
  try {
    dateRange = resolveGa4DateRange({ preset: presetParam, startDate, endDate });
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
        hasPropertyId: Boolean(cfg.propertyId),
        hasMeasurementId: Boolean(cfg.measurementId),
        missingVars: cfg.missingVars,
        message:
          'GA4 Data API client is ready. Add missing server env vars to load live website traffic for arthovista.com.',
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

    const report = await fetchGa4WebsiteReport({
      propertyId: cfg.propertyId,
      accessToken,
      dateRange,
    });

    return NextResponse.json(
      {
        ok: true,
        status: 'CONNECTED',
        websiteUrl: 'https://arthovista.com',
        dateRange,
        hasPropertyId: true,
        hasMeasurementId: Boolean(cfg.measurementId),
        missingVars: [],
        report,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        status: 'API_ERROR',
        websiteUrl: 'https://arthovista.com',
        dateRange,
        error:
          err instanceof Error
            ? err.message
            : 'Unable to fetch GA4 website analytics report.',
      },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
