import {
  getGoogleAdsApiBaseUrl,
  inspectGoogleAdsConfig,
  normalizeGoogleAdsCustomerId,
} from './client';

export interface GoogleAdsAccountHealthDTO {
  customerId: string;
  descriptiveName: string;
  status: string;
  optimizationScore: number | null;
}

export interface GoogleAdsConversionActionDTO {
  id: string;
  name: string;
  status: string;
  type: string;
  category: string;
  primaryForGoal: boolean;
}

export interface GoogleAdsRecommendationDTO {
  resourceName: string;
  type: string;
  campaignResourceName: string | null;
  dismissed: boolean;
}

export interface GoogleAdsBillingSetupDTO {
  id: string;
  status: string;
}

export interface GoogleAdsAdSummaryDTO {
  id: string;
  name: string;
  type: string;
  status: string;
  approvalStatus: string;
  campaignName: string;
  adGroupName: string;
  impressions: number;
  clicks: number;
  ctr: number;
}

export interface GoogleAdsCampaignBudgetDTO {
  campaignId: string;
  campaignName: string;
  dailyBudgetPaise: number;
}

export interface GoogleAdsKeywordRowDTO {
  text: string;
  matchType: string;
  campaignName: string;
  impressions: number;
  clicks: number;
  spendPaise: number;
  conversions: number;
}

export interface GoogleAdsSearchTermRowDTO {
  searchTerm: string;
  campaignName: string;
  impressions: number;
  clicks: number;
  spendPaise: number;
  conversions: number;
}

export interface GoogleAdsOverviewSnapshotDTO {
  customerId: string;
  fetchedAt: string;
  health: GoogleAdsAccountHealthDTO | null;
  conversionActions: GoogleAdsConversionActionDTO[];
  recommendations: GoogleAdsRecommendationDTO[];
  billingSetups: GoogleAdsBillingSetupDTO[];
  ads: GoogleAdsAdSummaryDTO[];
  budgets: GoogleAdsCampaignBudgetDTO[];
  keywords: GoogleAdsKeywordRowDTO[];
  searchTerms: GoogleAdsSearchTermRowDTO[];
  sectionErrors: Partial<
    Record<
      | 'health'
      | 'conversions'
      | 'recommendations'
      | 'billing'
      | 'ads'
      | 'budgets'
      | 'keywords'
      | 'searchTerms',
      string
    >
  >;
}

async function runGaqlSearch(params: {
  baseUrl: string;
  customerId: string;
  accessToken: string;
  query: string;
  headersExtra: Record<string, string>;
  fetchImpl: typeof fetch;
}): Promise<{ ok: true; results: Array<Record<string, unknown>> } | { ok: false; error: string }> {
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
 * Fetches read-only Google Ads API v26 account overview signals.
 * Never mutates campaigns, budgets, recommendations, or billing.
 * Never exposes OAuth tokens, secrets, or sensitive payment credentials.
 */
export async function fetchGoogleAdsOverviewSnapshot(params: {
  accessToken: string;
  customerId: string;
  managerCustomerId?: string | null;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}): Promise<GoogleAdsOverviewSnapshotDTO> {
  const env = params.env ?? process.env;
  const cfg = inspectGoogleAdsConfig(env);
  const cleanId = normalizeGoogleAdsCustomerId(params.customerId);
  if (!cleanId) {
    throw new Error('Valid 10-digit Google Ads Customer ID is required.');
  }

  const baseUrl = getGoogleAdsApiBaseUrl(env);
  const fetchImpl = params.fetchImpl ?? fetch;

  const headersExtra: Record<string, string> = {};
  if (cfg.developerToken) {
    headersExtra['developer-token'] = cfg.developerToken;
  }
  const cleanMcc = normalizeGoogleAdsCustomerId(params.managerCustomerId || cfg.loginCustomerId);
  if (cleanMcc && cleanMcc !== cleanId) {
    headersExtra['login-customer-id'] = cleanMcc;
  }

  const [healthRes, convRes, recRes, billRes, adsRes, budgetRes, kwRes, stRes] =
    await Promise.all([
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query:
        'SELECT customer.id, customer.descriptive_name, customer.status, customer.optimization_score FROM customer LIMIT 1',
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query:
        'SELECT conversion_action.id, conversion_action.name, conversion_action.status, conversion_action.type, conversion_action.category, conversion_action.primary_for_goal FROM conversion_action LIMIT 25',
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query:
        'SELECT recommendation.resource_name, recommendation.type, recommendation.campaign, recommendation.dismissed FROM recommendation WHERE recommendation.dismissed = FALSE LIMIT 20',
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query: 'SELECT billing_setup.id, billing_setup.status FROM billing_setup LIMIT 5',
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query:
        "SELECT ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.ad.type, ad_group_ad.status, ad_group_ad.policy_summary.approval_status, campaign.name, ad_group.name, metrics.impressions, metrics.clicks, metrics.ctr FROM ad_group_ad WHERE ad_group_ad.status != 'REMOVED' AND segments.date DURING LAST_30_DAYS LIMIT 20",
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query:
        "SELECT campaign.id, campaign.name, campaign_budget.amount_micros FROM campaign WHERE campaign.status != 'REMOVED' LIMIT 25",
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query:
        "SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM keyword_view WHERE segments.date DURING LAST_30_DAYS ORDER BY metrics.clicks DESC LIMIT 15",
    }),
    runGaqlSearch({
      baseUrl,
      customerId: cleanId,
      accessToken: params.accessToken,
      headersExtra,
      fetchImpl,
      query:
        "SELECT search_term_view.search_term, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM search_term_view WHERE segments.date DURING LAST_30_DAYS ORDER BY metrics.clicks DESC LIMIT 15",
    }),
  ]);

  const sectionErrors: GoogleAdsOverviewSnapshotDTO['sectionErrors'] = {};

  let health: GoogleAdsAccountHealthDTO | null = null;
  if (healthRes.ok && healthRes.results[0]) {
    const c = (healthRes.results[0].customer ?? {}) as Record<string, unknown>;
    const score = typeof c.optimizationScore === 'number' ? c.optimizationScore : null;
    health = {
      customerId: String(c.id ?? cleanId),
      descriptiveName: String(c.descriptiveName ?? `Google Ads (${cleanId})`),
      status: String(c.status ?? 'UNKNOWN'),
      optimizationScore: score,
    };
  } else if (!healthRes.ok) {
    sectionErrors.health = healthRes.error;
  }

  const conversionActions: GoogleAdsConversionActionDTO[] = convRes.ok
    ? convRes.results.map((r) => {
        const ca = (r.conversionAction ?? {}) as Record<string, unknown>;
        return {
          id: String(ca.id ?? ''),
          name: String(ca.name ?? 'Conversion Action'),
          status: String(ca.status ?? 'UNKNOWN'),
          type: String(ca.type ?? 'UNKNOWN'),
          category: String(ca.category ?? 'DEFAULT'),
          primaryForGoal: Boolean(ca.primaryForGoal),
        };
      })
    : [];
  if (!convRes.ok) sectionErrors.conversions = convRes.error;

  const recommendations: GoogleAdsRecommendationDTO[] = recRes.ok
    ? recRes.results.map((r) => {
        const rec = (r.recommendation ?? {}) as Record<string, unknown>;
        return {
          resourceName: String(rec.resourceName ?? ''),
          type: String(rec.type ?? 'RECOMMENDATION'),
          campaignResourceName: rec.campaign ? String(rec.campaign) : null,
          dismissed: Boolean(rec.dismissed),
        };
      })
    : [];
  if (!recRes.ok) sectionErrors.recommendations = recRes.error;

  const billingSetups: GoogleAdsBillingSetupDTO[] = billRes.ok
    ? billRes.results.map((r) => {
        const bs = (r.billingSetup ?? {}) as Record<string, unknown>;
        return {
          id: String(bs.id ?? ''),
          status: String(bs.status ?? 'UNKNOWN'),
        };
      })
    : [];
  if (!billRes.ok) sectionErrors.billing = billRes.error;

  const ads: GoogleAdsAdSummaryDTO[] = adsRes.ok
    ? adsRes.results.map((r) => {
        const aga = (r.adGroupAd ?? {}) as Record<string, unknown>;
        const ad = (aga.ad ?? {}) as Record<string, unknown>;
        const policy = (aga.policySummary ?? {}) as Record<string, unknown>;
        const camp = (r.campaign ?? {}) as Record<string, unknown>;
        const ag = (r.adGroup ?? {}) as Record<string, unknown>;
        const met = (r.metrics ?? {}) as Record<string, unknown>;
        return {
          id: String(ad.id ?? ''),
          name: String(ad.name || ad.type || 'Ad'),
          type: String(ad.type ?? 'UNKNOWN'),
          status: String(aga.status ?? 'UNKNOWN'),
          approvalStatus: String(policy.approvalStatus ?? 'UNKNOWN'),
          campaignName: String(camp.name ?? 'Campaign'),
          adGroupName: String(ag.name ?? 'Ad Group'),
          impressions: Number(met.impressions ?? 0),
          clicks: Number(met.clicks ?? 0),
          ctr: Number(met.ctr ?? 0),
        };
      })
    : [];
  if (!adsRes.ok) sectionErrors.ads = adsRes.error;

  const budgets: GoogleAdsCampaignBudgetDTO[] = budgetRes.ok
    ? budgetRes.results.map((r) => {
        const camp = (r.campaign ?? {}) as Record<string, unknown>;
        const cb = (r.campaignBudget ?? {}) as Record<string, unknown>;
        return {
          campaignId: String(camp.id ?? ''),
          campaignName: String(camp.name ?? 'Campaign'),
          dailyBudgetPaise: Math.max(0, Math.round(Number(cb.amountMicros ?? 0) / 10_000)),
        };
      })
    : [];
  if (!budgetRes.ok) sectionErrors.budgets = budgetRes.error;

  const keywords: GoogleAdsKeywordRowDTO[] = kwRes.ok
    ? kwRes.results.map((r) => {
        const agc = (r.adGroupCriterion ?? {}) as Record<string, unknown>;
        const kw = (agc.keyword ?? {}) as Record<string, unknown>;
        const camp = (r.campaign ?? {}) as Record<string, unknown>;
        const met = (r.metrics ?? {}) as Record<string, unknown>;
        return {
          text: String(kw.text ?? ''),
          matchType: String(kw.matchType ?? 'UNKNOWN'),
          campaignName: String(camp.name ?? 'Campaign'),
          impressions: Number(met.impressions ?? 0),
          clicks: Number(met.clicks ?? 0),
          spendPaise: Math.max(0, Math.round(Number(met.costMicros ?? 0) / 10_000)),
          conversions: Number(met.conversions ?? 0),
        };
      })
    : [];
  if (!kwRes.ok) sectionErrors.keywords = kwRes.error;

  const searchTerms: GoogleAdsSearchTermRowDTO[] = stRes.ok
    ? stRes.results.map((r) => {
        const stv = (r.searchTermView ?? {}) as Record<string, unknown>;
        const camp = (r.campaign ?? {}) as Record<string, unknown>;
        const met = (r.metrics ?? {}) as Record<string, unknown>;
        return {
          searchTerm: String(stv.searchTerm ?? ''),
          campaignName: String(camp.name ?? 'Campaign'),
          impressions: Number(met.impressions ?? 0),
          clicks: Number(met.clicks ?? 0),
          spendPaise: Math.max(0, Math.round(Number(met.costMicros ?? 0) / 10_000)),
          conversions: Number(met.conversions ?? 0),
        };
      })
    : [];
  if (!stRes.ok) sectionErrors.searchTerms = stRes.error;

  return {
    customerId: cleanId,
    fetchedAt: new Date().toISOString(),
    health,
    conversionActions,
    recommendations,
    billingSetups,
    ads,
    budgets,
    keywords,
    searchTerms,
    sectionErrors,
  };
}
