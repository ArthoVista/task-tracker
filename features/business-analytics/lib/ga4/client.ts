/**
 * Server-side Google Analytics 4 (GA4) Data API v1beta Client.
 * Tracks the PUBLIC website (`https://arthovista.com`), NOT Task Tracker app traffic.
 *
 * Security guarantees:
 * - Independent OAuth configuration (does NOT touch Google Drive or Google Ads OAuth).
 * - Never exposes access tokens, refresh tokens, or client secrets to client bundles.
 * - Uses official read-only scope: https://www.googleapis.com/auth/analytics.readonly
 */

export const GA4_READONLY_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
export const GA4_DATA_API_BASE = 'https://analyticsdata.googleapis.com/v1beta';

export type Ga4DatePreset = 'today' | '7d' | '30d' | '90d' | 'custom';

export interface Ga4EnvConfig {
  propertyId: string;
  measurementId: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  hasRefreshToken: boolean;
  configured: boolean;
  missingVars: string[];
}

export interface Ga4DateRange {
  startDate: string;
  endDate: string;
  preset: Ga4DatePreset;
}

export interface Ga4OverviewMetrics {
  totalUsers: number;
  activeUsers: number;
  newUsers: number;
  sessions: number;
  pageViews: number;
  engagementRate: number;
  averageEngagementTimeSeconds: number;
  keyEvents: number;
}

export interface Ga4ChannelBreakdown {
  organicSearch: number;
  paidTraffic: number;
  direct: number;
  referral: number;
  other: number;
}

export interface Ga4PageRow {
  path: string;
  views: number;
  sessions: number;
  activeUsers: number;
}

export interface Ga4DimensionRow {
  dimension: string;
  sessions: number;
  activeUsers: number;
}

export interface Ga4WebsiteReportDTO {
  propertyId: string;
  websiteUrl: 'https://arthovista.com';
  dateRange: Ga4DateRange;
  overview: Ga4OverviewMetrics;
  channels: Ga4ChannelBreakdown;
  topLandingPages: Ga4PageRow[];
  topPagesByViews: Ga4PageRow[];
  countries: Ga4DimensionRow[];
  devices: Ga4DimensionRow[];
}

export function normalizeGa4PropertyId(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^properties\//, '').replace(/[^0-9]/g, '');
  if (!cleaned) return null;
  return cleaned;
}

export function inspectGa4Config(
  env: Record<string, string | undefined> = process.env
): Ga4EnvConfig {
  const propertyId = normalizeGa4PropertyId(env.GA4_PROPERTY_ID) ?? '';
  const measurementId = env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim() || '';
  const clientId = env.GA4_CLIENT_ID?.trim() || '';
  const clientSecret = env.GA4_CLIENT_SECRET?.trim() || '';
  const redirectUri = env.GA4_REDIRECT_URI?.trim() || '';
  const hasRefreshToken = Boolean(env.GA4_REFRESH_TOKEN?.trim());

  const missingVars: string[] = [];
  if (!propertyId) missingVars.push('GA4_PROPERTY_ID');
  if (!clientId) missingVars.push('GA4_CLIENT_ID');
  if (!clientSecret) missingVars.push('GA4_CLIENT_SECRET');
  if (!redirectUri) missingVars.push('GA4_REDIRECT_URI');
  if (!hasRefreshToken) missingVars.push('GA4_REFRESH_TOKEN');

  return {
    propertyId,
    measurementId,
    clientId,
    clientSecret,
    redirectUri,
    hasRefreshToken,
    configured: missingVars.length === 0,
    missingVars,
  };
}

export function resolveGa4DateRange(input: {
  preset?: Ga4DatePreset;
  startDate?: string;
  endDate?: string;
}): Ga4DateRange {
  const preset = input.preset ?? '30d';
  const isoDate = /^\d{4}-\d{2}-\d{2}$/;

  if (preset === 'custom') {
    const start = input.startDate?.trim() ?? '';
    const end = input.endDate?.trim() ?? '';
    if (!isoDate.test(start) || !isoDate.test(end) || start > end) {
      throw new Error('Custom date range requires valid YYYY-MM-DD startDate <= endDate.');
    }
    return { preset: 'custom', startDate: start, endDate: end };
  }

  const map: Record<Exclude<Ga4DatePreset, 'custom'>, string> = {
    today: 'today',
    '7d': '7daysAgo',
    '30d': '30daysAgo',
    '90d': '90daysAgo',
  };

  return {
    preset,
    startDate: map[preset],
    endDate: 'today',
  };
}

export function buildGa4OAuthAuthorizeUrl(params: {
  state: string;
  env?: Record<string, string | undefined>;
}): { ok: true; url: string } | { ok: false; error: string } {
  const cfg = inspectGa4Config(params.env);
  if (!cfg.clientId || !cfg.redirectUri) {
    return {
      ok: false,
      error: 'GA4_CLIENT_ID and GA4_REDIRECT_URI are required to build GA4 OAuth URL.',
    };
  }
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', cfg.clientId);
  url.searchParams.set('redirect_uri', cfg.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GA4_READONLY_SCOPE);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', params.state);
  return { ok: true, url: url.toString() };
}

interface Ga4RunReportResponse {
  rows?: Array<{
    dimensionValues?: Array<{ value?: string }>;
    metricValues?: Array<{ value?: string }>;
  }>;
}

function num(value?: string): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export async function runGa4Report(params: {
  propertyId: string;
  accessToken: string;
  body: Record<string, unknown>;
  fetchImpl?: typeof fetch;
}): Promise<Ga4RunReportResponse> {
  const cleanPropertyId = normalizeGa4PropertyId(params.propertyId);
  if (!cleanPropertyId) {
    throw new Error('Valid numeric GA4_PROPERTY_ID is required.');
  }
  const fetchFn = params.fetchImpl ?? fetch;
  const endpoint = `${GA4_DATA_API_BASE}/properties/${cleanPropertyId}:runReport`;
  const res = await fetchFn(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params.body),
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(`GA4 Data API request failed with HTTP ${res.status}.`);
  }

  return (await res.json()) as Ga4RunReportResponse;
}

export function classifyGa4Channels(rows: Ga4RunReportResponse['rows']): Ga4ChannelBreakdown {
  const result: Ga4ChannelBreakdown = {
    organicSearch: 0,
    paidTraffic: 0,
    direct: 0,
    referral: 0,
    other: 0,
  };

  for (const row of rows ?? []) {
    const channel = (row.dimensionValues?.[0]?.value ?? '').toLowerCase();
    const sessions = Math.round(num(row.metricValues?.[0]?.value));
    if (channel.includes('organic search')) {
      result.organicSearch += sessions;
    } else if (channel.includes('paid')) {
      result.paidTraffic += sessions;
    } else if (channel === 'direct') {
      result.direct += sessions;
    } else if (channel.includes('referral')) {
      result.referral += sessions;
    } else {
      result.other += sessions;
    }
  }
  return result;
}

export async function fetchGa4WebsiteReport(params: {
  propertyId: string;
  accessToken: string;
  dateRange: Ga4DateRange;
  fetchImpl?: typeof fetch;
}): Promise<Ga4WebsiteReportDTO> {
  const cleanPropertyId = normalizeGa4PropertyId(params.propertyId);
  if (!cleanPropertyId) {
    throw new Error('Valid numeric GA4_PROPERTY_ID is required.');
  }

  const dateRanges = [
    { startDate: params.dateRange.startDate, endDate: params.dateRange.endDate },
  ];

  const [overviewRes, channelRes, landingRes, pagesRes, countryRes, deviceRes] =
    await Promise.all([
      runGa4Report({
        propertyId: cleanPropertyId,
        accessToken: params.accessToken,
        fetchImpl: params.fetchImpl,
        body: {
          dateRanges,
          metrics: [
            { name: 'totalUsers' },
            { name: 'activeUsers' },
            { name: 'newUsers' },
            { name: 'sessions' },
            { name: 'screenPageViews' },
            { name: 'engagementRate' },
            { name: 'averageSessionDuration' },
            { name: 'keyEvents' },
          ],
        },
      }),
      runGa4Report({
        propertyId: cleanPropertyId,
        accessToken: params.accessToken,
        fetchImpl: params.fetchImpl,
        body: {
          dateRanges,
          dimensions: [{ name: 'sessionDefaultChannelGroup' }],
          metrics: [{ name: 'sessions' }],
        },
      }),
      runGa4Report({
        propertyId: cleanPropertyId,
        accessToken: params.accessToken,
        fetchImpl: params.fetchImpl,
        body: {
          dateRanges,
          dimensions: [{ name: 'landingPagePlusQueryString' }],
          metrics: [
            { name: 'screenPageViews' },
            { name: 'sessions' },
            { name: 'activeUsers' },
          ],
          limit: 10,
          orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        },
      }),
      runGa4Report({
        propertyId: cleanPropertyId,
        accessToken: params.accessToken,
        fetchImpl: params.fetchImpl,
        body: {
          dateRanges,
          dimensions: [{ name: 'pagePath' }],
          metrics: [
            { name: 'screenPageViews' },
            { name: 'sessions' },
            { name: 'activeUsers' },
          ],
          limit: 10,
          orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
        },
      }),
      runGa4Report({
        propertyId: cleanPropertyId,
        accessToken: params.accessToken,
        fetchImpl: params.fetchImpl,
        body: {
          dateRanges,
          dimensions: [{ name: 'country' }],
          metrics: [{ name: 'sessions' }, { name: 'activeUsers' }],
          limit: 10,
          orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        },
      }),
      runGa4Report({
        propertyId: cleanPropertyId,
        accessToken: params.accessToken,
        fetchImpl: params.fetchImpl,
        body: {
          dateRanges,
          dimensions: [{ name: 'deviceCategory' }],
          metrics: [{ name: 'sessions' }, { name: 'activeUsers' }],
          limit: 5,
          orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        },
      }),
    ]);

  const m = overviewRes.rows?.[0]?.metricValues ?? [];
  const mapPageRows = (res: Ga4RunReportResponse): Ga4PageRow[] =>
    (res.rows ?? []).map((r) => ({
      path: r.dimensionValues?.[0]?.value ?? '/',
      views: Math.round(num(r.metricValues?.[0]?.value)),
      sessions: Math.round(num(r.metricValues?.[1]?.value)),
      activeUsers: Math.round(num(r.metricValues?.[2]?.value)),
    }));
  const mapDimRows = (res: Ga4RunReportResponse): Ga4DimensionRow[] =>
    (res.rows ?? []).map((r) => ({
      dimension: r.dimensionValues?.[0]?.value ?? 'Unknown',
      sessions: Math.round(num(r.metricValues?.[0]?.value)),
      activeUsers: Math.round(num(r.metricValues?.[1]?.value)),
    }));

  return {
    propertyId: cleanPropertyId,
    websiteUrl: 'https://arthovista.com',
    dateRange: params.dateRange,
    overview: {
      totalUsers: Math.round(num(m[0]?.value)),
      activeUsers: Math.round(num(m[1]?.value)),
      newUsers: Math.round(num(m[2]?.value)),
      sessions: Math.round(num(m[3]?.value)),
      pageViews: Math.round(num(m[4]?.value)),
      engagementRate: Number(num(m[5]?.value).toFixed(4)),
      averageEngagementTimeSeconds: Number(num(m[6]?.value).toFixed(1)),
      keyEvents: Math.round(num(m[7]?.value)),
    },
    channels: classifyGa4Channels(channelRes.rows),
    topLandingPages: mapPageRows(landingRes),
    topPagesByViews: mapPageRows(pagesRes),
    countries: mapDimRows(countryRes),
    devices: mapDimRows(deviceRes),
  };
}
