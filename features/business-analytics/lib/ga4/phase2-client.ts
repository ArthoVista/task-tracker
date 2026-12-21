import { normalizeGa4PropertyId, runGa4Report } from './client';

export type Ga4Phase2DatePreset =
  | 'today'
  | 'yesterday'
  | '7d'
  | '14d'
  | '30d'
  | '90d'
  | 'this_month'
  | 'last_month'
  | 'custom';

export interface Ga4ResolvedRange {
  preset: Ga4Phase2DatePreset;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  prevStartDate: string; // YYYY-MM-DD
  prevEndDate: string; // YYYY-MM-DD
  days: number;
}

export interface Ga4Phase2Kpis {
  totalUsers: number;
  activeUsers: number;
  newUsers: number;
  returningUsers: number;
  sessions: number;
  engagedSessions: number;
  engagementRate: number;
  avgEngagementTimeSeconds: number;
  views: number;
  events: number;
  keyEvents: number;
  sessionsPerUser: number;
}

export interface Ga4DailyPoint {
  date: string; // YYYY-MM-DD
  activeUsers: number;
  newUsers: number;
  sessions: number;
  engagedSessions: number;
  engagementRate: number;
  avgEngagementTimeSeconds: number;
  views: number;
  keyEvents: number;
}

export interface Ga4AcquisitionRow {
  channel: string;
  source: string;
  medium: string;
  campaign: string;
  activeUsers: number;
  sessions: number;
  engagedSessions: number;
  engagementRate: number;
  views: number;
  keyEvents: number;
  sessionKeyEventRate: number;
}

export interface Ga4PagePerfRow {
  path: string;
  title: string;
  views: number;
  activeUsers: number;
  sessions: number;
  engagementRate: number;
  avgEngagementTimeSeconds: number;
  keyEvents: number;
  keyEventRate: number;
}

export interface Ga4TechRow {
  dimension: string;
  activeUsers: number;
  sessions: number;
  engagedSessions: number;
  engagementRate: number;
  keyEvents: number;
}

export interface Ga4GeoRow {
  country: string;
  city: string;
  activeUsers: number;
  sessions: number;
  views: number;
  engagementRate: number;
  keyEvents: number;
}

export interface Ga4EventRow {
  eventName: string;
  eventCount: number;
  totalUsers: number;
  eventCountPerUser: number;
  keyEvents: number;
}

export interface Ga4Phase2ReportDTO {
  propertyId: string;
  websiteUrl: 'https://arthovista.com';
  dateRange: Ga4ResolvedRange;
  fetchedAt: string;
  cached: boolean;
  overviewAvailable: boolean;
  previousOverviewAvailable: boolean;
  overview: Ga4Phase2Kpis;
  previousOverview: Ga4Phase2Kpis;
  daily: Ga4DailyPoint[];
  acquisition: Ga4AcquisitionRow[];
  pages: Ga4PagePerfRow[];
  landingPages: Ga4PagePerfRow[];
  devices: Ga4TechRow[];
  browsers: Ga4TechRow[];
  operatingSystems: Ga4TechRow[];
  languages: Ga4TechRow[];
  screenResolutions: Ga4TechRow[];
  geography: Ga4GeoRow[];
  events: Ga4EventRow[];
  sectionErrors: Partial<
    Record<
      | 'overview'
      | 'daily'
      | 'acquisition'
      | 'pages'
      | 'landingPages'
      | 'devices'
      | 'browsers'
      | 'operatingSystems'
      | 'languages'
      | 'screenResolutions'
      | 'geography'
      | 'events',
      string
    >
  >;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(d: Date, days: number): Date {
  const n = new Date(d.getTime());
  n.setUTCDate(n.getUTCDate() + days);
  return n;
}

/**
 * Resolves exact YYYY-MM-DD current and equivalent previous date ranges.
 */
export function resolveGa4Phase2DateRange(input: {
  preset?: Ga4Phase2DatePreset;
  startDate?: string;
  endDate?: string;
  now?: Date;
}): Ga4ResolvedRange {
  const preset = input.preset ?? '30d';
  const now = input.now ?? new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  let start: Date;
  let end: Date;

  if (preset === 'custom') {
    const s = input.startDate?.trim() ?? '';
    const e = input.endDate?.trim() ?? '';
    if (!ISO_DATE.test(s) || !ISO_DATE.test(e) || s > e) {
      throw new Error('Custom date range requires valid YYYY-MM-DD startDate <= endDate.');
    }
    start = new Date(`${s}T00:00:00Z`);
    end = new Date(`${e}T00:00:00Z`);
  } else if (preset === 'today') {
    start = todayUtc;
    end = todayUtc;
  } else if (preset === 'yesterday') {
    start = addDays(todayUtc, -1);
    end = addDays(todayUtc, -1);
  } else if (preset === '7d') {
    start = addDays(todayUtc, -6);
    end = todayUtc;
  } else if (preset === '14d') {
    start = addDays(todayUtc, -13);
    end = todayUtc;
  } else if (preset === '90d') {
    start = addDays(todayUtc, -89);
    end = todayUtc;
  } else if (preset === 'this_month') {
    start = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), 1));
    end = todayUtc;
  } else if (preset === 'last_month') {
    start = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth() - 1, 1));
    end = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), 0));
  } else {
    start = addDays(todayUtc, -29);
    end = todayUtc;
  }

  const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);
  const prevEnd = addDays(start, -1);
  const prevStart = addDays(start, -days);

  return {
    preset,
    startDate: ymd(start),
    endDate: ymd(end),
    prevStartDate: ymd(prevStart),
    prevEndDate: ymd(prevEnd),
    days,
  };
}

const CACHE_TTL_MS = 60_000;
const phase2Cache = new Map<string, { expiresAt: number; payload: Ga4Phase2ReportDTO }>();

export function clearGa4Phase2Cache(): void {
  phase2Cache.clear();
}

function num(v?: string): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function formatGa4Date(raw?: string): string {
  const s = (raw ?? '').trim();
  if (/^\d{8}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return s;
}

function parseOverviewBatches(
  batchA: Array<{ value?: string }> = [],
  batchB: Array<{ value?: string }> = [],
  returningFromDim?: number | null
): Ga4Phase2Kpis {
  const totalUsers = Math.round(num(batchA[0]?.value));
  const activeUsers = Math.round(num(batchA[1]?.value));
  const newUsers = Math.round(num(batchA[2]?.value));
  const sessions = Math.round(num(batchA[3]?.value));
  const engagedSessions = Math.round(num(batchA[4]?.value));
  const engagementRate = Number(num(batchA[5]?.value).toFixed(4));
  const totalEngagementDur = num(batchA[6]?.value);
  const views = Math.round(num(batchA[7]?.value));
  const events = Math.round(num(batchB[0]?.value));
  const keyEvents = Math.round(num(batchB[1]?.value));
  const sessionsPerUser = Number(num(batchB[2]?.value).toFixed(2));
  const avgEngagementTimeSeconds =
    activeUsers > 0 ? Number((totalEngagementDur / activeUsers).toFixed(1)) : 0;
  const returningUsers =
    typeof returningFromDim === 'number' && Number.isFinite(returningFromDim)
      ? Math.max(0, Math.round(returningFromDim))
      : Math.max(0, totalUsers - newUsers);

  return {
    totalUsers,
    activeUsers,
    newUsers,
    returningUsers,
    sessions,
    engagedSessions,
    engagementRate,
    avgEngagementTimeSeconds,
    views,
    events,
    keyEvents,
    sessionsPerUser,
  };
}

function extractReturningUsers(
  rows: Array<{ dimensionValues?: Array<{ value?: string }>; metricValues?: Array<{ value?: string }> }>
): number | null {
  let found = false;
  let count = 0;
  for (const r of rows) {
    const label = (r.dimensionValues?.[0]?.value ?? '').toLowerCase();
    if (label === 'returning') {
      found = true;
      count += Math.round(num(r.metricValues?.[0]?.value));
    }
  }
  return found ? count : null;
}

async function safeRun(
  fn: () => Promise<{ rows?: Array<{ dimensionValues?: Array<{ value?: string }>; metricValues?: Array<{ value?: string }> }> }>
): Promise<
  | { ok: true; rows: Array<{ dimensionValues?: Array<{ value?: string }>; metricValues?: Array<{ value?: string }> }> }
  | { ok: false; error: string }
> {
  try {
    const res = await fn();
    return { ok: true, rows: res.rows ?? [] };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message.slice(0, 180) : 'GA4 query failed.',
    };
  }
}

export async function fetchGa4Phase2Report(params: {
  propertyId: string;
  accessToken: string;
  dateRange: Ga4ResolvedRange;
  bypassCache?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<Ga4Phase2ReportDTO> {
  const cleanId = normalizeGa4PropertyId(params.propertyId);
  if (!cleanId) {
    throw new Error('Valid numeric GA4_PROPERTY_ID is required.');
  }

  const cacheKey = `${cleanId}:${params.dateRange.startDate}:${params.dateRange.endDate}:${params.dateRange.prevStartDate}:${params.dateRange.prevEndDate}`;
  const nowMs = Date.now();
  if (!params.bypassCache) {
    const cached = phase2Cache.get(cacheKey);
    if (cached && cached.expiresAt > nowMs) {
      return { ...cached.payload, cached: true };
    }
  }

  const currentRange = [
    { startDate: params.dateRange.startDate, endDate: params.dateRange.endDate },
  ];
  const prevRange = [
    { startDate: params.dateRange.prevStartDate, endDate: params.dateRange.prevEndDate },
  ];

  const run = (body: Record<string, unknown>) =>
    safeRun(() =>
      runGa4Report({
        propertyId: cleanId,
        accessToken: params.accessToken,
        fetchImpl: params.fetchImpl,
        body,
      })
    );

  // GA4 Data API v1beta enforces a hard limit of MAX 10 metrics per runReport request.
  // Split aggregate overview KPIs into two valid batches (8 + 3 = 11 metrics).
  const overviewMetricsA = [
    { name: 'totalUsers' },
    { name: 'activeUsers' },
    { name: 'newUsers' },
    { name: 'sessions' },
    { name: 'engagedSessions' },
    { name: 'engagementRate' },
    { name: 'userEngagementDuration' },
    { name: 'screenPageViews' },
  ];
  const overviewMetricsB = [
    { name: 'eventCount' },
    { name: 'keyEvents' },
    { name: 'sessionsPerUser' },
  ];

  const techQuery = (dim: string, limit = 10) =>
    run({
      dateRanges: currentRange,
      dimensions: [{ name: dim }],
      metrics: [
        { name: 'activeUsers' },
        { name: 'sessions' },
        { name: 'engagedSessions' },
        { name: 'engagementRate' },
        { name: 'keyEvents' },
      ],
      limit,
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
    });

  const [
    ovCurARes,
    ovCurBRes,
    ovCurRetRes,
    ovPrevARes,
    ovPrevBRes,
    ovPrevRetRes,
    dailyRes,
    acqRes,
    pagesRes,
    lpRes,
    devRes,
    browserRes,
    osRes,
    langRes,
    screenRes,
    geoRes,
    evRes,
  ] = await Promise.all([
    run({ dateRanges: currentRange, metrics: overviewMetricsA }),
    run({ dateRanges: currentRange, metrics: overviewMetricsB }),
    run({
      dateRanges: currentRange,
      dimensions: [{ name: 'newVsReturning' }],
      metrics: [{ name: 'activeUsers' }],
    }),
    run({ dateRanges: prevRange, metrics: overviewMetricsA }),
    run({ dateRanges: prevRange, metrics: overviewMetricsB }),
    run({
      dateRanges: prevRange,
      dimensions: [{ name: 'newVsReturning' }],
      metrics: [{ name: 'activeUsers' }],
    }),
    run({
      dateRanges: currentRange,
      dimensions: [{ name: 'date' }],
      metrics: [
        { name: 'activeUsers' },
        { name: 'newUsers' },
        { name: 'sessions' },
        { name: 'engagedSessions' },
        { name: 'engagementRate' },
        { name: 'userEngagementDuration' },
        { name: 'screenPageViews' },
        { name: 'keyEvents' },
      ],
      orderBys: [{ dimension: { dimensionName: 'date' } }],
    }),
    run({
      dateRanges: currentRange,
      dimensions: [
        { name: 'sessionDefaultChannelGroup' },
        { name: 'sessionSource' },
        { name: 'sessionMedium' },
        { name: 'sessionCampaignName' },
      ],
      metrics: [
        { name: 'activeUsers' },
        { name: 'sessions' },
        { name: 'engagedSessions' },
        { name: 'engagementRate' },
        { name: 'screenPageViews' },
        { name: 'keyEvents' },
        { name: 'sessionKeyEventRate' },
      ],
      limit: 50,
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
    }),
    run({
      dateRanges: currentRange,
      dimensions: [{ name: 'pagePath' }, { name: 'pageTitle' }],
      metrics: [
        { name: 'screenPageViews' },
        { name: 'activeUsers' },
        { name: 'sessions' },
        { name: 'engagementRate' },
        { name: 'userEngagementDuration' },
        { name: 'keyEvents' },
      ],
      limit: 50,
      orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
    }),
    run({
      dateRanges: currentRange,
      dimensions: [{ name: 'landingPage' }],
      metrics: [
        { name: 'screenPageViews' },
        { name: 'activeUsers' },
        { name: 'sessions' },
        { name: 'engagementRate' },
        { name: 'userEngagementDuration' },
        { name: 'keyEvents' },
      ],
      limit: 30,
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
    }),
    techQuery('deviceCategory', 5),
    techQuery('browser', 10),
    techQuery('operatingSystem', 10),
    techQuery('language', 10),
    techQuery('screenResolution', 10),
    run({
      dateRanges: currentRange,
      dimensions: [{ name: 'country' }, { name: 'city' }],
      metrics: [
        { name: 'activeUsers' },
        { name: 'sessions' },
        { name: 'screenPageViews' },
        { name: 'engagementRate' },
        { name: 'keyEvents' },
      ],
      limit: 40,
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
    }),
    run({
      dateRanges: currentRange,
      dimensions: [{ name: 'eventName' }],
      metrics: [
        { name: 'eventCount' },
        { name: 'totalUsers' },
        { name: 'eventCountPerUser' },
        { name: 'keyEvents' },
      ],
      limit: 40,
      orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
    }),
  ]);

  const sectionErrors: Ga4Phase2ReportDTO['sectionErrors'] = {};
  const overviewAvailable = ovCurARes.ok && ovCurBRes.ok;
  const previousOverviewAvailable = ovPrevARes.ok && ovPrevBRes.ok;

  if (!overviewAvailable) {
    sectionErrors.overview =
      (!ovCurARes.ok ? ovCurARes.error : '') ||
      (!ovCurBRes.ok ? ovCurBRes.error : '') ||
      'Overview KPI query failed.';
  }
  if (!dailyRes.ok) sectionErrors.daily = dailyRes.error;
  if (!acqRes.ok) sectionErrors.acquisition = acqRes.error;
  if (!pagesRes.ok) sectionErrors.pages = pagesRes.error;
  if (!lpRes.ok) sectionErrors.landingPages = lpRes.error;
  if (!devRes.ok) sectionErrors.devices = devRes.error;
  if (!browserRes.ok) sectionErrors.browsers = browserRes.error;
  if (!osRes.ok) sectionErrors.operatingSystems = osRes.error;
  if (!langRes.ok) sectionErrors.languages = langRes.error;
  if (!screenRes.ok) sectionErrors.screenResolutions = screenRes.error;
  if (!geoRes.ok) sectionErrors.geography = geoRes.error;
  if (!evRes.ok) sectionErrors.events = evRes.error;

  const mapTech = (
    res: typeof devRes
  ): Ga4TechRow[] =>
    res.ok
      ? res.rows.map((r) => ({
          dimension: r.dimensionValues?.[0]?.value || 'Unknown',
          activeUsers: Math.round(num(r.metricValues?.[0]?.value)),
          sessions: Math.round(num(r.metricValues?.[1]?.value)),
          engagedSessions: Math.round(num(r.metricValues?.[2]?.value)),
          engagementRate: Number(num(r.metricValues?.[3]?.value).toFixed(4)),
          keyEvents: Math.round(num(r.metricValues?.[4]?.value)),
        }))
      : [];

  const mapPages = (
    res: typeof pagesRes,
    withTitle: boolean
  ): Ga4PagePerfRow[] =>
    res.ok
      ? res.rows.map((r) => {
          const views = Math.round(num(r.metricValues?.[0]?.value));
          const activeUsers = Math.round(num(r.metricValues?.[1]?.value));
          const sessions = Math.round(num(r.metricValues?.[2]?.value));
          const engagementRate = Number(num(r.metricValues?.[3]?.value).toFixed(4));
          const dur = num(r.metricValues?.[4]?.value);
          const keyEvents = Math.round(num(r.metricValues?.[5]?.value));
          return {
            path: r.dimensionValues?.[0]?.value || '/',
            title: withTitle ? r.dimensionValues?.[1]?.value || '' : '',
            views,
            activeUsers,
            sessions,
            engagementRate,
            avgEngagementTimeSeconds:
              activeUsers > 0 ? Number((dur / activeUsers).toFixed(1)) : 0,
            keyEvents,
            keyEventRate: sessions > 0 ? Number(((keyEvents / sessions) * 100).toFixed(2)) : 0,
          };
        })
      : [];

  const payload: Ga4Phase2ReportDTO = {
    propertyId: cleanId,
    websiteUrl: 'https://arthovista.com',
    dateRange: params.dateRange,
    fetchedAt: new Date().toISOString(),
    cached: false,
    overviewAvailable,
    previousOverviewAvailable,
    overview: overviewAvailable
      ? parseOverviewBatches(
          ovCurARes.rows[0]?.metricValues,
          ovCurBRes.rows[0]?.metricValues,
          ovCurRetRes.ok ? extractReturningUsers(ovCurRetRes.rows) : null
        )
      : parseOverviewBatches(),
    previousOverview: previousOverviewAvailable
      ? parseOverviewBatches(
          ovPrevARes.rows[0]?.metricValues,
          ovPrevBRes.rows[0]?.metricValues,
          ovPrevRetRes.ok ? extractReturningUsers(ovPrevRetRes.rows) : null
        )
      : parseOverviewBatches(),
    daily: dailyRes.ok
      ? dailyRes.rows.map((r) => {
          const activeUsers = Math.round(num(r.metricValues?.[0]?.value));
          const dur = num(r.metricValues?.[5]?.value);
          return {
            date: formatGa4Date(r.dimensionValues?.[0]?.value),
            activeUsers,
            newUsers: Math.round(num(r.metricValues?.[1]?.value)),
            sessions: Math.round(num(r.metricValues?.[2]?.value)),
            engagedSessions: Math.round(num(r.metricValues?.[3]?.value)),
            engagementRate: Number(num(r.metricValues?.[4]?.value).toFixed(4)),
            avgEngagementTimeSeconds:
              activeUsers > 0 ? Number((dur / activeUsers).toFixed(1)) : 0,
            views: Math.round(num(r.metricValues?.[6]?.value)),
            keyEvents: Math.round(num(r.metricValues?.[7]?.value)),
          };
        })
      : [],
    acquisition: acqRes.ok
      ? acqRes.rows.map((r) => ({
          channel: r.dimensionValues?.[0]?.value || 'Unassigned',
          source: r.dimensionValues?.[1]?.value || '(direct)',
          medium: r.dimensionValues?.[2]?.value || '(none)',
          campaign: r.dimensionValues?.[3]?.value || '(not set)',
          activeUsers: Math.round(num(r.metricValues?.[0]?.value)),
          sessions: Math.round(num(r.metricValues?.[1]?.value)),
          engagedSessions: Math.round(num(r.metricValues?.[2]?.value)),
          engagementRate: Number(num(r.metricValues?.[3]?.value).toFixed(4)),
          views: Math.round(num(r.metricValues?.[4]?.value)),
          keyEvents: Math.round(num(r.metricValues?.[5]?.value)),
          sessionKeyEventRate: Number((num(r.metricValues?.[6]?.value) * 100).toFixed(2)),
        }))
      : [],
    pages: mapPages(pagesRes, true),
    landingPages: mapPages(lpRes, false),
    devices: mapTech(devRes),
    browsers: mapTech(browserRes),
    operatingSystems: mapTech(osRes),
    languages: mapTech(langRes),
    screenResolutions: mapTech(screenRes),
    geography: geoRes.ok
      ? geoRes.rows.map((r) => ({
          country: r.dimensionValues?.[0]?.value || 'Unknown',
          city: r.dimensionValues?.[1]?.value || '(not set)',
          activeUsers: Math.round(num(r.metricValues?.[0]?.value)),
          sessions: Math.round(num(r.metricValues?.[1]?.value)),
          views: Math.round(num(r.metricValues?.[2]?.value)),
          engagementRate: Number(num(r.metricValues?.[3]?.value).toFixed(4)),
          keyEvents: Math.round(num(r.metricValues?.[4]?.value)),
        }))
      : [],
    events: evRes.ok
      ? evRes.rows.map((r) => ({
          eventName: r.dimensionValues?.[0]?.value || 'unknown',
          eventCount: Math.round(num(r.metricValues?.[0]?.value)),
          totalUsers: Math.round(num(r.metricValues?.[1]?.value)),
          eventCountPerUser: Number(num(r.metricValues?.[2]?.value).toFixed(2)),
          keyEvents: Math.round(num(r.metricValues?.[3]?.value)),
        }))
      : [],
    sectionErrors,
  };

  if (Object.keys(sectionErrors).length === 0) {
    phase2Cache.set(cacheKey, {
      expiresAt: nowMs + CACHE_TTL_MS,
      payload,
    });
  }

  return payload;
}
