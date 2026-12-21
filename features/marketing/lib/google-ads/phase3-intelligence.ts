import {
  getGoogleAdsApiBaseUrl,
  inspectGoogleAdsConfig,
  normalizeGoogleAdsCustomerId,
} from './client';
import { validateDateRangeInput } from './intelligence';

export interface Phase3SearchTermDTO {
  searchTerm: string;
  campaignName: string;
  adGroupName: string;
  impressions: number;
  clicks: number;
  ctr: number;
  avgCpcPaise: number;
  spendPaise: number;
  conversions: number;
}

export interface Phase3LandingPageDTO {
  url: string;
  campaignName: string;
  impressions: number;
  clicks: number;
  spendPaise: number;
  conversions: number;
}

export interface Phase3AuctionMetricDTO {
  campaignId: string;
  campaignName: string;
  searchImpressionShare: number | null;
  searchTopImpressionShare: number | null;
  searchAbsoluteTopImpressionShare: number | null;
}

export interface Phase3ChangeEventDTO {
  changeDateTime: string;
  resourceType: string;
  operation: string;
  campaignName: string | null;
  adGroupName: string | null;
  changedFields: string[];
  userEmail: string | null;
  oldSummary: string | null;
  newSummary: string | null;
}

export interface GoogleAdsPhase3DTO {
  customerId: string;
  dateFrom: string;
  dateTo: string;
  fetchedAt: string;
  cached: boolean;
  searchTerms: Phase3SearchTermDTO[];
  landingPages: Phase3LandingPageDTO[];
  auctionMetrics: Phase3AuctionMetricDTO[];
  auctionCompetitorLimitation: string;
  changeEvents: Phase3ChangeEventDTO[];
  sectionErrors: Partial<
    Record<'searchTerms' | 'landingPages' | 'auction' | 'changeEvents', string>
  >;
}

const CACHE_TTL_MS = 60_000;
const phase3Cache = new Map<
  string,
  { expiresAt: number; payload: GoogleAdsPhase3DTO }
>();

export function clearPhase3Cache(): void {
  phase3Cache.clear();
}

/**
 * Clamps change_event date window to the last 29 days because Google Ads API
 * rejects change_event queries older than 30 days.
 */
export function clampChangeEventWindow(
  dateFrom: string,
  dateTo: string,
  now: Date = new Date()
): { from: string; to: string } {
  const minAllowed = new Date(now.getTime() - 29 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const maxAllowed = now.toISOString().slice(0, 10);
  const from = dateFrom < minAllowed ? minAllowed : dateFrom;
  const to = dateTo > maxAllowed ? maxAllowed : dateTo;
  if (from > to) {
    return { from: minAllowed, to: maxAllowed };
  }
  return { from, to };
}

function summarizeResource(obj: unknown): string | null {
  if (!obj || typeof obj !== 'object') return null;
  const keys = Object.keys(obj as Record<string, unknown>);
  if (keys.length === 0) return null;
  try {
    const str = JSON.stringify(obj);
    return str.length > 140 ? `${str.slice(0, 137)}...` : str;
  } catch {
    return null;
  }
}

async function runGaqlSearch(params: {
  baseUrl: string;
  customerId: string;
  accessToken: string;
  query: string;
  headersExtra: Record<string, string>;
  fetchImpl: typeof fetch;
}): Promise<
  | { ok: true; results: Array<Record<string, unknown>> }
  | { ok: false; error: string }
> {
  const res = await params.fetchImpl(
    `${params.baseUrl}/customers/${params.customerId}/googleAds:search`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
        ...params.headersExtra,
      },
      body: JSON.stringify({ query: params.query }),
      cache: 'no-store',
    }
  );
  if (!res.ok) {
    return { ok: false, error: `Google Ads API HTTP ${res.status}` };
  }
  const json = (await res.json()) as { results?: Array<Record<string, unknown>> };
  return { ok: true, results: json.results ?? [] };
}

/**
 * Fetches read-only Phase 3 Google Ads API v26 intelligence datasets:
 * - Search Terms Intelligence (campaign + ad group level)
 * - Landing Page Analytics (`landing_page_view`)
 * - Auction Impression Share metrics (with honest competitor-domain limitation note)
 * - Change History (`change_event`, clamped to <= 29 days)
 */
export async function fetchGoogleAdsPhase3Data(params: {
  workspaceId: string;
  accountId: string;
  accessToken: string;
  customerId: string;
  managerCustomerId?: string | null;
  dateFrom: string;
  dateTo: string;
  bypassCache?: boolean;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}): Promise<GoogleAdsPhase3DTO> {
  const env = params.env ?? process.env;
  const cfg = inspectGoogleAdsConfig(env);
  const cleanId = normalizeGoogleAdsCustomerId(params.customerId);
  if (!cleanId) {
    throw new Error('Valid 10-digit Google Ads Customer ID is required.');
  }

  const dateCheck = validateDateRangeInput(params.dateFrom, params.dateTo);
  if (!dateCheck.valid) {
    throw new Error('Invalid date range. Expected YYYY-MM-DD with from <= to.');
  }

  const cacheKey = `${params.workspaceId}:${params.accountId}:${dateCheck.from}:${dateCheck.to}`;
  const nowMs = Date.now();
  if (!params.bypassCache) {
    const cached = phase3Cache.get(cacheKey);
    if (cached && cached.expiresAt > nowMs) {
      return { ...cached.payload, cached: true };
    }
  }

  const baseUrl = getGoogleAdsApiBaseUrl(env);
  const fetchImpl = params.fetchImpl ?? fetch;

  const headersExtra: Record<string, string> = {};
  if (cfg.developerToken) {
    headersExtra['developer-token'] = cfg.developerToken;
  }
  const cleanMcc = normalizeGoogleAdsCustomerId(
    params.managerCustomerId || cfg.loginCustomerId
  );
  if (cleanMcc && cleanMcc !== cleanId) {
    headersExtra['login-customer-id'] = cleanMcc;
  }

  const dateClause = `segments.date BETWEEN '${dateCheck.from}' AND '${dateCheck.to}'`;
  const changeWindow = clampChangeEventWindow(dateCheck.from, dateCheck.to);

  const [stRes, lpRes, aucRes, ceRes] = await Promise.all([
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query: `SELECT search_term_view.search_term, campaign.name, ad_group.name, metrics.impressions, metrics.clicks, metrics.ctr, metrics.average_cpc, metrics.cost_micros, metrics.conversions FROM search_term_view WHERE ${dateClause} ORDER BY metrics.cost_micros DESC LIMIT 100`,
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query: `SELECT landing_page_view.unexpanded_final_url, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM landing_page_view WHERE ${dateClause} ORDER BY metrics.clicks DESC LIMIT 50`,
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query: `SELECT campaign.id, campaign.name, metrics.search_impression_share, metrics.search_top_impression_share, metrics.search_absolute_top_impression_share FROM campaign WHERE campaign.status != 'REMOVED' AND ${dateClause} LIMIT 50`,
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query: `SELECT change_event.change_date_time, change_event.change_resource_type, change_event.resource_change_operation, change_event.changed_fields, change_event.user_email, change_event.old_resource, change_event.new_resource, campaign.name, ad_group.name FROM change_event WHERE change_event.change_date_time >= '${changeWindow.from} 00:00:00' AND change_event.change_date_time <= '${changeWindow.to} 23:59:59' ORDER BY change_event.change_date_time DESC LIMIT 50`,
    }),
  ]);

  const sectionErrors: GoogleAdsPhase3DTO['sectionErrors'] = {};

  const searchTerms: Phase3SearchTermDTO[] = stRes.ok
    ? stRes.results.map((r) => {
        const stv = (r.searchTermView ?? {}) as Record<string, unknown>;
        const camp = (r.campaign ?? {}) as Record<string, unknown>;
        const ag = (r.adGroup ?? {}) as Record<string, unknown>;
        const met = (r.metrics ?? {}) as Record<string, unknown>;
        const spendPaise = Math.max(
          0,
          Math.round(Number(met.costMicros ?? 0) / 10_000)
        );
        const clicks = Number(met.clicks ?? 0);
        const avgCpcPaise =
          typeof met.averageCpc === 'number'
            ? Math.max(0, Math.round(met.averageCpc / 10_000))
            : clicks > 0
              ? Math.round(spendPaise / clicks)
              : 0;
        return {
          searchTerm: String(stv.searchTerm ?? ''),
          campaignName: String(camp.name ?? 'Campaign'),
          adGroupName: String(ag.name ?? 'Ad Group'),
          impressions: Number(met.impressions ?? 0),
          clicks,
          ctr: Number(met.ctr ?? 0),
          avgCpcPaise,
          spendPaise,
          conversions: Number(met.conversions ?? 0),
        };
      })
    : [];
  if (!stRes.ok) sectionErrors.searchTerms = stRes.error;

  const landingPages: Phase3LandingPageDTO[] = lpRes.ok
    ? lpRes.results.map((r) => {
        const lpv = (r.landingPageView ?? {}) as Record<string, unknown>;
        const camp = (r.campaign ?? {}) as Record<string, unknown>;
        const met = (r.metrics ?? {}) as Record<string, unknown>;
        return {
          url: String(lpv.unexpandedFinalUrl ?? ''),
          campaignName: String(camp.name ?? 'Campaign'),
          impressions: Number(met.impressions ?? 0),
          clicks: Number(met.clicks ?? 0),
          spendPaise: Math.max(
            0,
            Math.round(Number(met.costMicros ?? 0) / 10_000)
          ),
          conversions: Number(met.conversions ?? 0),
        };
      })
    : [];
  if (!lpRes.ok) sectionErrors.landingPages = lpRes.error;

  const auctionMetrics: Phase3AuctionMetricDTO[] = aucRes.ok
    ? aucRes.results.map((r) => {
        const camp = (r.campaign ?? {}) as Record<string, unknown>;
        const met = (r.metrics ?? {}) as Record<string, unknown>;
        const numOrNull = (v: unknown) =>
          typeof v === 'number' && Number.isFinite(v) ? v : null;
        return {
          campaignId: String(camp.id ?? ''),
          campaignName: String(camp.name ?? 'Campaign'),
          searchImpressionShare: numOrNull(met.searchImpressionShare),
          searchTopImpressionShare: numOrNull(met.searchTopImpressionShare),
          searchAbsoluteTopImpressionShare: numOrNull(
            met.searchAbsoluteTopImpressionShare
          ),
        };
      })
    : [];
  if (!aucRes.ok) sectionErrors.auction = aucRes.error;

  const changeEvents: Phase3ChangeEventDTO[] = ceRes.ok
    ? ceRes.results.map((r) => {
        const ce = (r.changeEvent ?? {}) as Record<string, unknown>;
        const camp = (r.campaign ?? {}) as Record<string, unknown>;
        const ag = (r.adGroup ?? {}) as Record<string, unknown>;
        const changedFields = Array.isArray(ce.changedFields)
          ? ce.changedFields.map((f) => String(f))
          : typeof ce.changedFields === 'string'
            ? ce.changedFields
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : [];
        return {
          changeDateTime: String(ce.changeDateTime ?? ''),
          resourceType: String(ce.changeResourceType ?? 'UNKNOWN'),
          operation: String(ce.resourceChangeOperation ?? 'UNKNOWN'),
          campaignName: camp.name ? String(camp.name) : null,
          adGroupName: ag.name ? String(ag.name) : null,
          changedFields,
          userEmail: ce.userEmail ? String(ce.userEmail) : null,
          oldSummary: summarizeResource(ce.oldResource),
          newSummary: summarizeResource(ce.newResource),
        };
      })
    : [];
  if (!ceRes.ok) sectionErrors.changeEvents = ceRes.error;

  const payload: GoogleAdsPhase3DTO = {
    customerId: cleanId,
    dateFrom: dateCheck.from,
    dateTo: dateCheck.to,
    fetchedAt: new Date().toISOString(),
    cached: false,
    searchTerms,
    landingPages,
    auctionMetrics,
    auctionCompetitorLimitation:
      'Google Ads API v26 does not expose competitor domains, overlap rate, position above rate, or outranking share in standard GAQL queries. Account/campaign impression share metrics are shown below; open Auction Insights directly inside Google Ads for competitor-level breakdowns.',
    changeEvents,
    sectionErrors,
  };

  if (Object.keys(sectionErrors).length === 0) {
    phase3Cache.set(cacheKey, {
      expiresAt: nowMs + CACHE_TTL_MS,
      payload,
    });
  }

  return payload;
}
