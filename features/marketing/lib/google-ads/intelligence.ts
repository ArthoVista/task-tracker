import {
  getGoogleAdsApiBaseUrl,
  inspectGoogleAdsConfig,
  normalizeGoogleAdsCustomerId,
} from './client';

export interface GoogleAdsDeviceRowDTO {
  device: 'MOBILE' | 'DESKTOP' | 'TABLET' | 'CONNECTED_TV' | 'OTHER';
  impressions: number;
  clicks: number;
  spendPaise: number;
  conversions: number;
}

export interface GoogleAdsGeoRowDTO {
  countryCriterionId: string;
  countryName: string;
  locationType: string;
  campaignName: string;
  impressions: number;
  clicks: number;
  spendPaise: number;
  conversions: number;
}

export interface GoogleAdsDetailedAdDTO {
  id: string;
  name: string;
  type: string;
  status: string;
  approvalStatus: string;
  campaignId: string;
  campaignName: string;
  adGroupName: string;
  headlines: string[];
  descriptions: string[];
  finalUrls: string[];
  impressions: number;
  clicks: number;
  ctr: number;
  spendPaise: number;
  conversions: number;
}

export interface GoogleAdsQualityKeywordDTO {
  criterionId: string;
  text: string;
  matchType: string;
  status: string;
  campaignId: string;
  campaignName: string;
  adGroupName: string;
  qualityScore: number | null;
  expectedCtr: string | null;
  adRelevance: string | null;
  landingPageExperience: string | null;
  searchImpressionShare: number | null;
  impressions: number;
  clicks: number;
  spendPaise: number;
  conversions: number;
}

export interface GoogleAdsAdGroupDTO {
  id: string;
  name: string;
  status: string;
  type: string;
  campaignId: string;
  campaignName: string;
  impressions: number;
  clicks: number;
  spendPaise: number;
  conversions: number;
}

export interface GoogleAdsCampaignMetaDTO {
  id: string;
  name: string;
  status: string;
  channelType: string;
  dailyBudgetPaise: number;
}

export interface GoogleAdsSearchTermDetailDTO {
  searchTerm: string;
  campaignId: string;
  campaignName: string;
  impressions: number;
  clicks: number;
  spendPaise: number;
  conversions: number;
}

export interface GoogleAdsIntelligenceDTO {
  customerId: string;
  dateFrom: string;
  dateTo: string;
  campaignId: string | null;
  fetchedAt: string;
  cached: boolean;
  devices: GoogleAdsDeviceRowDTO[];
  locations: GoogleAdsGeoRowDTO[];
  ads: GoogleAdsDetailedAdDTO[];
  keywords: GoogleAdsQualityKeywordDTO[];
  adGroups: GoogleAdsAdGroupDTO[];
  searchTerms: GoogleAdsSearchTermDetailDTO[];
  campaignMeta: GoogleAdsCampaignMetaDTO | null;
  sectionErrors: Partial<
    Record<
      | 'devices'
      | 'locations'
      | 'ads'
      | 'keywords'
      | 'adGroups'
      | 'searchTerms'
      | 'campaignMeta',
      string
    >
  >;
}

const YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DIGITS_REGEX = /^\d{1,20}$/;

const COMMON_COUNTRY_CRITERION_NAMES: Record<string, string> = {
  '2356': 'India',
  '2840': 'United States',
  '2826': 'United Kingdom',
  '2124': 'Canada',
  '2036': 'Australia',
  '2784': 'United Arab Emirates',
  '2702': 'Singapore',
  '2276': 'Germany',
  '2250': 'France',
  '2528': 'Netherlands',
  '2682': 'Saudi Arabia',
  '2586': 'Pakistan',
  '2050': 'Bangladesh',
  '2524': 'Nepal',
  '2144': 'Sri Lanka',
  '2458': 'Malaysia',
  '2360': 'Indonesia',
  '2608': 'Philippines',
  '2392': 'Japan',
  '2410': 'South Korea',
  '2710': 'South Africa',
  '2076': 'Brazil',
  '2484': 'Mexico',
};

export function resolveCountryName(criterionId: string): string {
  const clean = String(criterionId ?? '').replace(/\D/g, '');
  if (!clean) return 'Unknown Location';
  return COMMON_COUNTRY_CRITERION_NAMES[clean] ?? `Geo ID ${clean}`;
}

export function validateDateRangeInput(dateFrom: string, dateTo: string): {
  valid: boolean;
  from: string;
  to: string;
} {
  const from = String(dateFrom ?? '').trim();
  const to = String(dateTo ?? '').trim();
  if (!YMD_REGEX.test(from) || !YMD_REGEX.test(to)) {
    return { valid: false, from: '', to: '' };
  }
  const fromMs = Date.parse(`${from}T00:00:00Z`);
  const toMs = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs < fromMs) {
    return { valid: false, from: '', to: '' };
  }
  return { valid: true, from, to };
}

export function normalizeCampaignIdFilter(campaignId?: string | null): string | null {
  if (!campaignId) return null;
  const clean = String(campaignId).trim();
  if (!DIGITS_REGEX.test(clean)) return null;
  return clean;
}

const CACHE_TTL_MS = 60_000;
const intelligenceCache = new Map<
  string,
  { expiresAt: number; payload: GoogleAdsIntelligenceDTO }
>();

export function clearIntelligenceCache(): void {
  intelligenceCache.clear();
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

function normalizeDevice(raw: unknown): GoogleAdsDeviceRowDTO['device'] {
  const s = String(raw ?? '').toUpperCase();
  if (s === 'MOBILE' || s === 'DESKTOP' || s === 'TABLET' || s === 'CONNECTED_TV') {
    return s;
  }
  return 'OTHER';
}

function normalizeQualityEnum(raw: unknown): string | null {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s || s === 'UNSPECIFIED' || s === 'UNKNOWN') return null;
  return s;
}

/**
 * Fetches read-only Phase 2 Google Ads API v26 intelligence datasets:
 * - Device segmentation
 * - Geographic view
 * - Ad performance + creative previews (when returned)
 * - Keyword Quality Score + Search Impression Share
 * - Ad groups & search terms (scoped to campaignId when provided)
 * Never mutates campaigns, bids, budgets, or billing.
 */
export async function fetchGoogleAdsIntelligence(params: {
  workspaceId: string;
  accountId: string;
  accessToken: string;
  customerId: string;
  managerCustomerId?: string | null;
  dateFrom: string;
  dateTo: string;
  campaignId?: string | null;
  bypassCache?: boolean;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}): Promise<GoogleAdsIntelligenceDTO> {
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

  const cleanCampaignId = normalizeCampaignIdFilter(params.campaignId);
  const cacheKey = `${params.workspaceId}:${params.accountId}:${dateCheck.from}:${dateCheck.to}:${cleanCampaignId ?? 'ALL'}`;
  const now = Date.now();
  if (!params.bypassCache) {
    const cached = intelligenceCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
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
  const campFilter = cleanCampaignId ? ` AND campaign.id = ${cleanCampaignId}` : '';

  const [devRes, geoRes, adRes, kwRes, agRes, stRes, metaRes] = await Promise.all([
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query: `SELECT segments.device, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign WHERE campaign.status != 'REMOVED' AND ${dateClause}${campFilter}`,
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query: `SELECT geographic_view.country_criterion_id, geographic_view.location_type, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM geographic_view WHERE ${dateClause}${campFilter} ORDER BY metrics.cost_micros DESC LIMIT 50`,
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query: `SELECT ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.ad.type, ad_group_ad.ad.final_urls, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions, ad_group_ad.status, ad_group_ad.policy_summary.approval_status, campaign.id, campaign.name, ad_group.name, metrics.impressions, metrics.clicks, metrics.ctr, metrics.cost_micros, metrics.conversions FROM ad_group_ad WHERE ad_group_ad.status != 'REMOVED' AND ${dateClause}${campFilter} ORDER BY metrics.impressions DESC LIMIT 50`,
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query: `SELECT ad_group_criterion.criterion_id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.status, ad_group_criterion.quality_info.quality_score, ad_group_criterion.quality_info.search_predicted_ctr, ad_group_criterion.quality_info.creative_quality_score, ad_group_criterion.quality_info.post_click_quality_score, campaign.id, campaign.name, ad_group.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.search_impression_share FROM keyword_view WHERE ${dateClause}${campFilter} ORDER BY metrics.clicks DESC LIMIT 100`,
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query: `SELECT ad_group.id, ad_group.name, ad_group.status, ad_group.type, campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM ad_group WHERE ad_group.status != 'REMOVED' AND ${dateClause}${campFilter} ORDER BY metrics.impressions DESC LIMIT 50`,
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query: `SELECT search_term_view.search_term, campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM search_term_view WHERE ${dateClause}${campFilter} ORDER BY metrics.clicks DESC LIMIT 50`,
    }),
    cleanCampaignId
      ? runGaqlSearch({
          baseUrl,
          customerId: cleanId,
          accessToken: params.accessToken,
          headersExtra,
          fetchImpl,
          query: `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign_budget.amount_micros FROM campaign WHERE campaign.id = ${cleanCampaignId} LIMIT 1`,
        })
      : Promise.resolve({ ok: true as const, results: [] }),
  ]);

  const sectionErrors: GoogleAdsIntelligenceDTO['sectionErrors'] = {};

  // Aggregate device rows (Google Ads returns per-campaign rows segmented by device)
  const deviceMap = new Map<GoogleAdsDeviceRowDTO['device'], GoogleAdsDeviceRowDTO>();
  if (devRes.ok) {
    for (const r of devRes.results) {
      const seg = (r.segments ?? {}) as Record<string, unknown>;
      const met = (r.metrics ?? {}) as Record<string, unknown>;
      const device = normalizeDevice(seg.device);
      const prev = deviceMap.get(device) ?? {
        device,
        impressions: 0,
        clicks: 0,
        spendPaise: 0,
        conversions: 0,
      };
      prev.impressions += Number(met.impressions ?? 0);
      prev.clicks += Number(met.clicks ?? 0);
      prev.spendPaise += Math.max(
        0,
        Math.round(Number(met.costMicros ?? 0) / 10_000)
      );
      prev.conversions += Number(met.conversions ?? 0);
      deviceMap.set(device, prev);
    }
  } else {
    sectionErrors.devices = devRes.error;
  }

  const locations: GoogleAdsGeoRowDTO[] = geoRes.ok
    ? geoRes.results.map((r) => {
        const gv = (r.geographicView ?? {}) as Record<string, unknown>;
        const camp = (r.campaign ?? {}) as Record<string, unknown>;
        const met = (r.metrics ?? {}) as Record<string, unknown>;
        const critId = String(gv.countryCriterionId ?? '');
        return {
          countryCriterionId: critId,
          countryName: resolveCountryName(critId),
          locationType: String(gv.locationType ?? 'LOCATION_OF_PRESENCE'),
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
  if (!geoRes.ok) sectionErrors.locations = geoRes.error;

  const ads: GoogleAdsDetailedAdDTO[] = adRes.ok
    ? adRes.results.map((r) => {
        const aga = (r.adGroupAd ?? {}) as Record<string, unknown>;
        const ad = (aga.ad ?? {}) as Record<string, unknown>;
        const rsa = (ad.responsiveSearchAd ?? {}) as Record<string, unknown>;
        const policy = (aga.policySummary ?? {}) as Record<string, unknown>;
        const camp = (r.campaign ?? {}) as Record<string, unknown>;
        const ag = (r.adGroup ?? {}) as Record<string, unknown>;
        const met = (r.metrics ?? {}) as Record<string, unknown>;

        const headlinesRaw = Array.isArray(rsa.headlines) ? rsa.headlines : [];
        const descriptionsRaw = Array.isArray(rsa.descriptions)
          ? rsa.descriptions
          : [];
        const headlines = headlinesRaw
          .map((h) => String((h as Record<string, unknown>)?.text ?? '').trim())
          .filter(Boolean)
          .slice(0, 6);
        const descriptions = descriptionsRaw
          .map((d) => String((d as Record<string, unknown>)?.text ?? '').trim())
          .filter(Boolean)
          .slice(0, 3);
        const finalUrls = Array.isArray(ad.finalUrls)
          ? ad.finalUrls.map((u) => String(u)).filter(Boolean).slice(0, 3)
          : [];

        return {
          id: String(ad.id ?? ''),
          name: String(ad.name || headlines[0] || ad.type || 'Ad'),
          type: String(ad.type ?? 'UNKNOWN'),
          status: String(aga.status ?? 'UNKNOWN'),
          approvalStatus: String(policy.approvalStatus ?? 'UNKNOWN'),
          campaignId: String(camp.id ?? ''),
          campaignName: String(camp.name ?? 'Campaign'),
          adGroupName: String(ag.name ?? 'Ad Group'),
          headlines,
          descriptions,
          finalUrls,
          impressions: Number(met.impressions ?? 0),
          clicks: Number(met.clicks ?? 0),
          ctr: Number(met.ctr ?? 0),
          spendPaise: Math.max(
            0,
            Math.round(Number(met.costMicros ?? 0) / 10_000)
          ),
          conversions: Number(met.conversions ?? 0),
        };
      })
    : [];
  if (!adRes.ok) sectionErrors.ads = adRes.error;

  const keywords: GoogleAdsQualityKeywordDTO[] = kwRes.ok
    ? kwRes.results.map((r) => {
        const agc = (r.adGroupCriterion ?? {}) as Record<string, unknown>;
        const kw = (agc.keyword ?? {}) as Record<string, unknown>;
        const qi = (agc.qualityInfo ?? {}) as Record<string, unknown>;
        const camp = (r.campaign ?? {}) as Record<string, unknown>;
        const ag = (r.adGroup ?? {}) as Record<string, unknown>;
        const met = (r.metrics ?? {}) as Record<string, unknown>;
        const rawQs = qi.qualityScore;
        const qualityScore =
          typeof rawQs === 'number' && Number.isFinite(rawQs) && rawQs > 0
            ? rawQs
            : null;
        const rawSis = met.searchImpressionShare;
        const searchImpressionShare =
          typeof rawSis === 'number' && Number.isFinite(rawSis)
            ? rawSis
            : null;

        return {
          criterionId: String(agc.criterionId ?? ''),
          text: String(kw.text ?? ''),
          matchType: String(kw.matchType ?? 'UNKNOWN'),
          status: String(agc.status ?? 'UNKNOWN'),
          campaignId: String(camp.id ?? ''),
          campaignName: String(camp.name ?? 'Campaign'),
          adGroupName: String(ag.name ?? 'Ad Group'),
          qualityScore,
          expectedCtr: normalizeQualityEnum(qi.searchPredictedCtr),
          adRelevance: normalizeQualityEnum(qi.creativeQualityScore),
          landingPageExperience: normalizeQualityEnum(qi.postClickQualityScore),
          searchImpressionShare,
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
  if (!kwRes.ok) sectionErrors.keywords = kwRes.error;

  const adGroups: GoogleAdsAdGroupDTO[] = agRes.ok
    ? agRes.results.map((r) => {
        const ag = (r.adGroup ?? {}) as Record<string, unknown>;
        const camp = (r.campaign ?? {}) as Record<string, unknown>;
        const met = (r.metrics ?? {}) as Record<string, unknown>;
        return {
          id: String(ag.id ?? ''),
          name: String(ag.name ?? 'Ad Group'),
          status: String(ag.status ?? 'UNKNOWN'),
          type: String(ag.type ?? 'UNKNOWN'),
          campaignId: String(camp.id ?? ''),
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
  if (!agRes.ok) sectionErrors.adGroups = agRes.error;

  const searchTerms: GoogleAdsSearchTermDetailDTO[] = stRes.ok
    ? stRes.results.map((r) => {
        const stv = (r.searchTermView ?? {}) as Record<string, unknown>;
        const camp = (r.campaign ?? {}) as Record<string, unknown>;
        const met = (r.metrics ?? {}) as Record<string, unknown>;
        return {
          searchTerm: String(stv.searchTerm ?? ''),
          campaignId: String(camp.id ?? ''),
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
  if (!stRes.ok) sectionErrors.searchTerms = stRes.error;

  let campaignMeta: GoogleAdsCampaignMetaDTO | null = null;
  if (cleanCampaignId) {
    if (metaRes.ok && metaRes.results[0]) {
      const camp = (metaRes.results[0].campaign ?? {}) as Record<string, unknown>;
      const cb = (metaRes.results[0].campaignBudget ?? {}) as Record<
        string,
        unknown
      >;
      campaignMeta = {
        id: String(camp.id ?? cleanCampaignId),
        name: String(camp.name ?? `Campaign ${cleanCampaignId}`),
        status: String(camp.status ?? 'UNKNOWN'),
        channelType: String(camp.advertisingChannelType ?? 'UNKNOWN'),
        dailyBudgetPaise: Math.max(
          0,
          Math.round(Number(cb.amountMicros ?? 0) / 10_000)
        ),
      };
    } else if (!metaRes.ok) {
      sectionErrors.campaignMeta = metaRes.error;
    }
  }

  const payload: GoogleAdsIntelligenceDTO = {
    customerId: cleanId,
    dateFrom: dateCheck.from,
    dateTo: dateCheck.to,
    campaignId: cleanCampaignId,
    fetchedAt: new Date().toISOString(),
    cached: false,
    devices: Array.from(deviceMap.values()).sort(
      (a, b) => b.spendPaise - a.spendPaise
    ),
    locations,
    ads,
    keywords,
    adGroups,
    searchTerms,
    campaignMeta,
    sectionErrors,
  };

  if (Object.keys(sectionErrors).length === 0) {
    intelligenceCache.set(cacheKey, {
      expiresAt: now + CACHE_TTL_MS,
      payload,
    });
  }

  return payload;
}
