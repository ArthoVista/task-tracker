import {
  getGoogleAdsApiBaseUrl,
  inspectGoogleAdsConfig,
  normalizeGoogleAdsCustomerId,
} from './client';
import {
  normalizeCampaignIdFilter,
  validateDateRangeInput,
} from './intelligence';

export interface Phase4ConversionActionMetaDTO {
  id: string;
  name: string;
  category: string;
  status: string;
  countingType: string;
  attributionModel: string | null;
  clickThroughLookbackDays: number | null;
  primaryForGoal: boolean;
}

export interface Phase4ConversionActionPerfDTO {
  conversionActionId: string;
  conversionActionName: string;
  category: string;
  campaignId: string;
  campaignName: string;
  device: string;
  conversions: number;
  conversionValue: number;
}

export interface Phase4CampaignConversionDTO {
  campaignId: string;
  campaignName: string;
  clicks: number;
  impressions: number;
  spendPaise: number;
  conversions: number;
  conversionValue: number;
}

export interface Phase4DailyConversionPointDTO {
  date: string;
  spendPaise: number;
  clicks: number;
  conversions: number;
  conversionValue: number;
}

export interface Phase4AttributionLeadRowDTO {
  id: string;
  campaignId: string | null;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  landingPage: string;
  leadStage: string;
  attributedRevenuePaise: number;
  leadCreatedDate: string;
  hasCrmDeal: boolean;
}

export interface Phase4AttributionReadinessDTO {
  webhookSecretConfigured: boolean;
  attributionWorkspaceConfigured: boolean;
  supportedFields: string[];
  missingSchemaFields: string[];
  proposedSchemaNotes: string;
  totalLeadsInRange: number;
  matchedLeadsInRange: number;
  unmatchedLeadsInRange: number;
}

export interface GoogleAdsPhase4DTO {
  customerId: string;
  dateFrom: string;
  dateTo: string;
  fetchedAt: string;
  cached: boolean;
  conversionActions: Phase4ConversionActionMetaDTO[];
  actionPerformance: Phase4ConversionActionPerfDTO[];
  campaignConversions: Phase4CampaignConversionDTO[];
  dailyTrend: Phase4DailyConversionPointDTO[];
  attributionLeads: Phase4AttributionLeadRowDTO[];
  readiness: Phase4AttributionReadinessDTO;
  attributionBasisNote: string;
  sectionErrors: Partial<
    Record<
      | 'conversionActions'
      | 'actionPerformance'
      | 'campaignConversions'
      | 'dailyTrend'
      | 'crmAttribution',
      string
    >
  >;
}

const CACHE_TTL_MS = 60_000;
const phase4Cache = new Map<
  string,
  { expiresAt: number; payload: GoogleAdsPhase4DTO }
>();

export function clearPhase4Cache(): void {
  phase4Cache.clear();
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
 * Fetches read-only Phase 4 Conversion Intelligence & Attribution datasets
 * from Google Ads API v26 plus optional verified workspace-scoped CRM attribution rows.
 * Never mutates campaigns, bids, budgets, keywords, or conversion settings.
 */
export async function fetchGoogleAdsPhase4Data(params: {
  workspaceId: string;
  accountId: string;
  accessToken: string;
  customerId: string;
  managerCustomerId?: string | null;
  dateFrom: string;
  dateTo: string;
  campaignId?: string | null;
  bypassCache?: boolean;
  attributionLeads?: Phase4AttributionLeadRowDTO[];
  crmAttributionError?: string | null;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}): Promise<GoogleAdsPhase4DTO> {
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

  const cleanCampId = normalizeCampaignIdFilter(params.campaignId);
  const cacheKey = `${params.workspaceId}:${params.accountId}:${dateCheck.from}:${dateCheck.to}:${cleanCampId ?? 'ALL'}`;
  const nowMs = Date.now();
  if (!params.bypassCache) {
    const cached = phase4Cache.get(cacheKey);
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
  const campFilter = cleanCampId ? ` AND campaign.id = ${cleanCampId}` : '';

  const [caRes, apRes, ccRes, dtRes] = await Promise.all([
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query:
        'SELECT conversion_action.id, conversion_action.name, conversion_action.category, conversion_action.status, conversion_action.counting_type, conversion_action.attribution_model_settings.attribution_model, conversion_action.click_through_lookback_window_days, conversion_action.primary_for_goal FROM conversion_action LIMIT 100',
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query: `SELECT campaign.id, campaign.name, segments.conversion_action, segments.conversion_action_name, segments.conversion_action_category, segments.device, metrics.conversions, metrics.conversions_value FROM campaign WHERE campaign.status != 'REMOVED' AND ${dateClause}${campFilter} LIMIT 200`,
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query: `SELECT campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM campaign WHERE campaign.status != 'REMOVED' AND ${dateClause}${campFilter} ORDER BY metrics.conversions DESC LIMIT 100`,
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query: `SELECT segments.date, metrics.cost_micros, metrics.clicks, metrics.conversions, metrics.conversions_value FROM customer WHERE ${dateClause} ORDER BY segments.date ASC`,
    }),
  ]);

  const sectionErrors: GoogleAdsPhase4DTO['sectionErrors'] = {};

  const conversionActions: Phase4ConversionActionMetaDTO[] = caRes.ok
    ? caRes.results.map((r) => {
        const ca = (r.conversionAction ?? {}) as Record<string, unknown>;
        const ams = (ca.attributionModelSettings ?? {}) as Record<
          string,
          unknown
        >;
        return {
          id: String(ca.id ?? ''),
          name: String(ca.name ?? 'Conversion Action'),
          category: String(ca.category ?? 'DEFAULT'),
          status: String(ca.status ?? 'UNKNOWN'),
          countingType: String(ca.countingType ?? 'UNKNOWN'),
          attributionModel: ams.attributionModel
            ? String(ams.attributionModel)
            : null,
          clickThroughLookbackDays:
            typeof ca.clickThroughLookbackWindowDays === 'number'
              ? ca.clickThroughLookbackWindowDays
              : null,
          primaryForGoal: Boolean(ca.primaryForGoal),
        };
      })
    : [];
  if (!caRes.ok) sectionErrors.conversionActions = caRes.error;

  const actionPerformance: Phase4ConversionActionPerfDTO[] = apRes.ok
    ? apRes.results.map((r) => {
        const camp = (r.campaign ?? {}) as Record<string, unknown>;
        const seg = (r.segments ?? {}) as Record<string, unknown>;
        const met = (r.metrics ?? {}) as Record<string, unknown>;
        const rawAction = String(seg.conversionAction ?? '');
        const actionId = rawAction.split('/').pop() || rawAction;
        return {
          conversionActionId: actionId,
          conversionActionName: String(
            seg.conversionActionName ?? `Action ${actionId}`
          ),
          category: String(seg.conversionActionCategory ?? 'DEFAULT'),
          campaignId: String(camp.id ?? ''),
          campaignName: String(camp.name ?? 'Campaign'),
          device: String(seg.device ?? 'OTHER'),
          conversions: Number(met.conversions ?? 0),
          conversionValue: Number(met.conversionsValue ?? 0),
        };
      })
    : [];
  if (!apRes.ok) sectionErrors.actionPerformance = apRes.error;

  const campaignConversions: Phase4CampaignConversionDTO[] = ccRes.ok
    ? ccRes.results.map((r) => {
        const camp = (r.campaign ?? {}) as Record<string, unknown>;
        const met = (r.metrics ?? {}) as Record<string, unknown>;
        return {
          campaignId: String(camp.id ?? ''),
          campaignName: String(camp.name ?? 'Campaign'),
          impressions: Number(met.impressions ?? 0),
          clicks: Number(met.clicks ?? 0),
          spendPaise: Math.max(
            0,
            Math.round(Number(met.costMicros ?? 0) / 10_000)
          ),
          conversions: Number(met.conversions ?? 0),
          conversionValue: Number(met.conversionsValue ?? 0),
        };
      })
    : [];
  if (!ccRes.ok) sectionErrors.campaignConversions = ccRes.error;

  const dailyTrend: Phase4DailyConversionPointDTO[] = dtRes.ok
    ? dtRes.results.map((r) => {
        const seg = (r.segments ?? {}) as Record<string, unknown>;
        const met = (r.metrics ?? {}) as Record<string, unknown>;
        return {
          date: String(seg.date ?? ''),
          spendPaise: Math.max(
            0,
            Math.round(Number(met.costMicros ?? 0) / 10_000)
          ),
          clicks: Number(met.clicks ?? 0),
          conversions: Number(met.conversions ?? 0),
          conversionValue: Number(met.conversionsValue ?? 0),
        };
      })
    : [];
  if (!dtRes.ok) sectionErrors.dailyTrend = dtRes.error;

  if (params.crmAttributionError) {
    sectionErrors.crmAttribution = params.crmAttributionError;
  }

  const leads = params.attributionLeads ?? [];
  const matchedLeads = leads.filter((l) => Boolean(l.campaignId)).length;

  const readiness: Phase4AttributionReadinessDTO = {
    webhookSecretConfigured: Boolean(
      env.MARKETING_ATTRIBUTION_WEBHOOK_SECRET?.trim()
    ),
    attributionWorkspaceConfigured: Boolean(
      env.MARKETING_ATTRIBUTION_WORKSPACE_ID?.trim()
    ),
    supportedFields: [
      'utmSource',
      'utmMedium',
      'utmCampaign',
      'utmContent',
      'utmTerm',
      'landingPage',
      'referrer',
      'leadCreatedDate',
      'leadStage',
      'externalLeadId',
      'crmDealId',
      'workspaceId',
    ],
    missingSchemaFields: [
      'gclid (Google Click ID)',
      'gbraid / wbraid (privacy-safe iOS click IDs)',
      'gaClientId (GA4 Client ID)',
      'leadSource (distinct from utmSource)',
    ],
    proposedSchemaNotes:
      'Add nullable String columns (gclid, gbraid, wbraid, gaClientId, leadSource) and an index @@index([workspaceId, gclid]) on MarketingAttribution before enabling click-ID-verified Google Ads lead matching. No migration has been executed.',
    totalLeadsInRange: leads.length,
    matchedLeadsInRange: matchedLeads,
    unmatchedLeadsInRange: leads.length - matchedLeads,
  };

  const payload: GoogleAdsPhase4DTO = {
    customerId: cleanId,
    dateFrom: dateCheck.from,
    dateTo: dateCheck.to,
    fetchedAt: new Date().toISOString(),
    cached: false,
    conversionActions,
    actionPerformance,
    campaignConversions,
    dailyTrend,
    attributionLeads: leads,
    readiness,
    attributionBasisNote:
      'Google Ads conversions use each conversion action’s configured Google Ads attribution model (last-click or data-driven where enabled). Multi-touch cross-channel paths are not provided by standard GAQL queries and are never fabricated.',
    sectionErrors,
  };

  if (Object.keys(sectionErrors).length === 0) {
    phase4Cache.set(cacheKey, {
      expiresAt: nowMs + CACHE_TTL_MS,
      payload,
    });
  }

  return payload;
}
