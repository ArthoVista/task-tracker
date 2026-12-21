import type { MarketingCampaignDTO, MarketingSyncLogDTO } from '../../types';
import { computeKpiSummary, csvEscape } from './analytics-math';
import type {
  GoogleAdsDetailedAdDTO,
  GoogleAdsDeviceRowDTO,
  GoogleAdsGeoRowDTO,
  GoogleAdsQualityKeywordDTO,
} from './intelligence';

export type InsightConfidence = 'HIGH' | 'MEDIUM' | 'LOW';

export interface OptimizationInsightDTO {
  id: string;
  title: string;
  issue: string;
  supportingMetrics: string;
  suggestedAction: string;
  estimatedImpact: string | null;
  confidence: InsightConfidence;
  reference: string;
}

export type GoogleAdsAlertCategory =
  | 'HIGH_CPC'
  | 'INCREASING_SPEND'
  | 'FALLING_CONVERSIONS'
  | 'LOW_CTR'
  | 'BUDGET_UTILIZATION'
  | 'PERFORMANCE_DETERIORATION'
  | 'SYNC_FAILURE'
  | 'OAUTH_ISSUE';

export type GoogleAdsAlertSeverity = 'CRITICAL' | 'WARNING' | 'INFO';

export interface GoogleAdsAlertDTO {
  id: string;
  category: GoogleAdsAlertCategory;
  severity: GoogleAdsAlertSeverity;
  title: string;
  reference: string;
  description: string;
  detectedAt: string;
  recommendedAction: string;
}

export interface InsightsEngineInput {
  customerId: string;
  isConnected: boolean;
  dateFrom: string;
  dateTo: string;
  currentPeriod: {
    spendPaise: number;
    impressions: number;
    clicks: number;
    conversions: number;
  };
  previousPeriod?: {
    spendPaise: number;
    impressions: number;
    clicks: number;
    conversions: number;
  } | null;
  campaigns: MarketingCampaignDTO[];
  keywords: GoogleAdsQualityKeywordDTO[];
  dailyBudgets?: Array<{
    campaignId: string;
    campaignName: string;
    dailyBudgetPaise: number;
  }>;
  recordedDays: number;
  syncLogs: MarketingSyncLogDTO[];
  detectedAt?: string;
}

function formatInrShort(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Generates strictly advisory, read-only Optimization Insights from real synchronized metrics.
 * Never fabricates impact estimates when baseline data is insufficient.
 */
export function generateOptimizationInsights(
  input: InsightsEngineInput
): OptimizationInsightDTO[] {
  const insights: OptimizationInsightDTO[] = [];
  const cur = computeKpiSummary(input.currentPeriod);
  const prev = input.previousPeriod
    ? computeKpiSummary(input.previousPeriod)
    : null;

  if (prev && prev.spendPaise > 0) {
    const spendChangePct =
      ((cur.spendPaise - prev.spendPaise) / prev.spendPaise) * 100;
    const convChangePct =
      prev.conversions > 0
        ? ((cur.conversions - prev.conversions) / prev.conversions) * 100
        : null;

    if (spendChangePct >= 15 && convChangePct !== null && convChangePct <= -10) {
      insights.push({
        id: `insight-spend-up-conv-down-${input.dateFrom}-${input.dateTo}`,
        title: 'Spend increased while conversions fell',
        issue:
          'Account spend grew significantly compared with the previous equivalent period while conversion volume declined.',
        supportingMetrics: `Spend: ${formatInrShort(prev.spendPaise)} → ${formatInrShort(cur.spendPaise)} (+${spendChangePct.toFixed(1)}%) · Conversions: ${prev.conversions} → ${cur.conversions} (${convChangePct.toFixed(1)}%)`,
        suggestedAction:
          'Review search terms and high-spend campaigns for wasted clicks, then consider tightening targeting or negative keywords in Google Ads.',
        estimatedImpact: `Potential efficiency recovery of up to ${formatInrShort(Math.max(0, cur.spendPaise - prev.spendPaise))} in excess period spend`,
        confidence: prev.conversions >= 10 ? 'HIGH' : 'MEDIUM',
        reference: `Account ${input.customerId}`,
      });
    }

    if (prev.avgCpcPaise > 0 && cur.avgCpcPaise > prev.avgCpcPaise * 1.2) {
      const cpcPct =
        ((cur.avgCpcPaise - prev.avgCpcPaise) / prev.avgCpcPaise) * 100;
      insights.push({
        id: `insight-high-cpc-${input.dateFrom}-${input.dateTo}`,
        title: 'Average CPC rising vs previous period',
        issue: `Average cost per click increased by ${cpcPct.toFixed(1)}% compared with the prior equivalent window.`,
        supportingMetrics: `Avg. CPC: ${formatInrShort(prev.avgCpcPaise)} → ${formatInrShort(cur.avgCpcPaise)} across ${cur.clicks.toLocaleString('en-IN')} clicks`,
        suggestedAction:
          'Inspect auction pressure, Quality Score components, and device bids in Google Ads to protect click efficiency.',
        estimatedImpact: null,
        confidence: cur.clicks >= 30 && prev.clicks >= 30 ? 'HIGH' : 'MEDIUM',
        reference: `Account ${input.customerId}`,
      });
    }
  }

  for (const camp of input.campaigns) {
    const ck = computeKpiSummary({
      spendPaise: camp.actualSpendPaise,
      impressions: camp.impressions,
      clicks: camp.clicks,
      conversions: camp.conversionsCount,
    });
    if (ck.impressions >= 500 && ck.ctrPct < 1.5) {
      insights.push({
        id: `insight-low-ctr-${camp.id}-${input.dateFrom}`,
        title: `Low CTR on "${camp.name}"`,
        issue:
          'Campaign is receiving substantial impressions but generating relatively few clicks.',
        supportingMetrics: `${ck.impressions.toLocaleString('en-IN')} impressions · ${ck.clicks.toLocaleString('en-IN')} clicks · CTR ${ck.ctrPct.toFixed(2)}%`,
        suggestedAction:
          'Refresh ad headlines for stronger intent match, add relevant extensions, and review search term relevance in Google Ads.',
        estimatedImpact: null,
        confidence: ck.impressions >= 2000 ? 'HIGH' : 'MEDIUM',
        reference: camp.name,
      });
    }
  }

  const zeroConvKeywords = input.keywords
    .filter((kw) => kw.clicks >= 10 && kw.conversions === 0)
    .sort((a, b) => b.spendPaise - a.spendPaise)
    .slice(0, 3);

  for (const kw of zeroConvKeywords) {
    insights.push({
      id: `insight-kw-no-conv-${kw.criterionId || kw.text}-${input.dateFrom}`,
      title: `Keyword "${kw.text}" spending without conversions`,
      issue:
        'This keyword has accumulated clicks and spend in the selected window without recording any conversions.',
      supportingMetrics: `${kw.clicks} clicks · ${formatInrShort(kw.spendPaise)} spend · 0 conversions`,
      suggestedAction:
        'Verify conversion tracking, landing page alignment, and search query intent before deciding whether to refine match type in Google Ads.',
      estimatedImpact: `Up to ${formatInrShort(kw.spendPaise)} in period spend currently yielding 0 conversions`,
      confidence: kw.clicks >= 25 ? 'HIGH' : 'MEDIUM',
      reference: kw.campaignName,
    });
  }

  const lowQsKeywords = input.keywords
    .filter((kw) => kw.qualityScore !== null && kw.qualityScore <= 4)
    .slice(0, 2);

  for (const kw of lowQsKeywords) {
    insights.push({
      id: `insight-low-qs-${kw.criterionId || kw.text}`,
      title: `Low Quality Score (${kw.qualityScore}/10) on "${kw.text}"`,
      issue:
        'Low Quality Score can elevate CPCs and reduce ad rank eligibility in search auctions.',
      supportingMetrics: `Expected CTR: ${kw.expectedCtr ?? 'Not available'} · Ad Relevance: ${kw.adRelevance ?? 'Not available'} · Landing Page: ${kw.landingPageExperience ?? 'Not available'}`,
      suggestedAction:
        'Align ad copy headlines closer to the keyword theme and improve landing page speed and content relevance.',
      estimatedImpact: null,
      confidence: 'MEDIUM',
      reference: kw.campaignName,
    });
  }

  if (input.dailyBudgets && input.dailyBudgets.length > 0 && input.recordedDays > 0) {
    for (const b of input.dailyBudgets) {
      if (b.dailyBudgetPaise <= 0) continue;
      const matched = input.campaigns.find(
        (c) => c.externalCampaignId === b.campaignId || c.name === b.campaignName
      );
      if (!matched) continue;
      const avgDailySpend = matched.actualSpendPaise / input.recordedDays;
      const utilPct = (avgDailySpend / b.dailyBudgetPaise) * 100;
      if (utilPct >= 85) {
        insights.push({
          id: `insight-budget-near-${b.campaignId}-${input.dateFrom}`,
          title: `"${b.campaignName}" approaching daily budget`,
          issue:
            'Average daily spend is close to or exceeding the configured daily budget cap.',
          supportingMetrics: `Avg daily spend: ${formatInrShort(Math.round(avgDailySpend))} vs budget ${formatInrShort(b.dailyBudgetPaise)} (${utilPct.toFixed(0)}%)`,
          suggestedAction:
            'Review impression share lost to budget in Google Ads; if profitable, evaluate reallocating budget from lower-performing campaigns.',
          estimatedImpact: null,
          confidence: input.recordedDays >= 7 ? 'HIGH' : 'LOW',
          reference: b.campaignName,
        });
      }
    }
  }

  return insights;
}

/**
 * Generates deduplicated, data-driven Google Ads alerts across all 8 categories.
 * Deterministic `id` keys guarantee no duplicate alerts for the same underlying event.
 */
export function generateGoogleAdsAlerts(
  input: InsightsEngineInput
): GoogleAdsAlertDTO[] {
  const detectedAt = input.detectedAt ?? new Date().toISOString();
  const alertMap = new Map<string, GoogleAdsAlertDTO>();

  const pushUnique = (alert: GoogleAdsAlertDTO) => {
    if (!alertMap.has(alert.id)) {
      alertMap.set(alert.id, alert);
    }
  };

  if (!input.isConnected) {
    pushUnique({
      id: `oauth-disconnected-${input.customerId || 'none'}`,
      category: 'OAUTH_ISSUE',
      severity: 'CRITICAL',
      title: 'Google Ads OAuth connection inactive',
      reference: `Account ${input.customerId || 'Unlinked'}`,
      description:
        'Live Google Ads API reporting and synchronization require an active OAuth 2.0 connection.',
      detectedAt,
      recommendedAction:
        'Click "Connect / Reconnect" in the header to re-authorize Google Ads access.',
    });
  }

  const latestSync = input.syncLogs[0];
  if (latestSync && latestSync.status === 'FAILED') {
    pushUnique({
      id: `sync-failed-${latestSync.id}`,
      category: 'SYNC_FAILURE',
      severity: 'CRITICAL',
      title: 'Latest Google Ads synchronization failed',
      reference: `Sync ${latestSync.syncType}`,
      description:
        latestSync.errorSummary || 'The most recent sync run returned an error.',
      detectedAt: latestSync.completedAt || latestSync.startedAt || detectedAt,
      recommendedAction:
        'Expand the failed entry in Synchronization History and retry Manual Sync after verifying access.',
    });
  }

  const cur = computeKpiSummary(input.currentPeriod);
  const prev = input.previousPeriod
    ? computeKpiSummary(input.previousPeriod)
    : null;

  if (prev && prev.avgCpcPaise > 0 && cur.avgCpcPaise > prev.avgCpcPaise * 1.25) {
    const pct =
      ((cur.avgCpcPaise - prev.avgCpcPaise) / prev.avgCpcPaise) * 100;
    pushUnique({
      id: `high-cpc-${input.customerId}-${input.dateFrom}-${input.dateTo}`,
      category: 'HIGH_CPC',
      severity: pct >= 50 ? 'CRITICAL' : 'WARNING',
      title: `High CPC detected (+${pct.toFixed(1)}%)`,
      reference: `Account ${input.customerId}`,
      description: `Average CPC rose from ${formatInrShort(prev.avgCpcPaise)} to ${formatInrShort(cur.avgCpcPaise)} vs previous period.`,
      detectedAt,
      recommendedAction:
        'Inspect keyword Quality Scores and auction competition in Google Ads.',
    });
  }

  if (prev && prev.spendPaise > 0 && cur.spendPaise > prev.spendPaise * 1.3) {
    const pct = ((cur.spendPaise - prev.spendPaise) / prev.spendPaise) * 100;
    pushUnique({
      id: `spend-increase-${input.customerId}-${input.dateFrom}-${input.dateTo}`,
      category: 'INCREASING_SPEND',
      severity: 'WARNING',
      title: `Campaign spend jumped +${pct.toFixed(1)}%`,
      reference: `Account ${input.customerId}`,
      description: `Total spend increased from ${formatInrShort(prev.spendPaise)} to ${formatInrShort(cur.spendPaise)} in the selected date window.`,
      detectedAt,
      recommendedAction:
        'Confirm spend increase aligns with target budgets and conversion volume.',
    });
  }

  if (
    prev &&
    prev.conversions >= 3 &&
    cur.conversions < prev.conversions * 0.75
  ) {
    const pct =
      ((cur.conversions - prev.conversions) / prev.conversions) * 100;
    pushUnique({
      id: `falling-conv-${input.customerId}-${input.dateFrom}-${input.dateTo}`,
      category: 'FALLING_CONVERSIONS',
      severity: 'CRITICAL',
      title: `Conversions dropped ${pct.toFixed(1)}%`,
      reference: `Account ${input.customerId}`,
      description: `Conversions declined from ${prev.conversions} to ${cur.conversions} compared with the prior period.`,
      detectedAt,
      recommendedAction:
        'Check conversion tracking status, landing page availability, and search term quality.',
    });
  }

  if (
    prev &&
    prev.spendPaise > 0 &&
    cur.spendPaise > prev.spendPaise * 1.15 &&
    prev.conversions > 0 &&
    cur.conversions < prev.conversions
  ) {
    pushUnique({
      id: `perf-deterioration-${input.customerId}-${input.dateFrom}-${input.dateTo}`,
      category: 'PERFORMANCE_DETERIORATION',
      severity: 'CRITICAL',
      title: 'Campaign efficiency deteriorating',
      reference: `Account ${input.customerId}`,
      description:
        'Higher spend paired with lower conversions indicates rising cost per conversion.',
      detectedAt,
      recommendedAction:
        'Review Optimization Insights and prioritize auditing top-spending non-converting campaigns.',
    });
  }

  for (const camp of input.campaigns) {
    const ck = computeKpiSummary({
      spendPaise: camp.actualSpendPaise,
      impressions: camp.impressions,
      clicks: camp.clicks,
      conversions: camp.conversionsCount,
    });
    if (ck.impressions >= 500 && ck.ctrPct < 1.2) {
      pushUnique({
        id: `low-ctr-${camp.id}-${input.dateFrom}-${input.dateTo}`,
        category: 'LOW_CTR',
        severity: 'WARNING',
        title: `Low CTR (${ck.ctrPct.toFixed(2)}%)`,
        reference: camp.name,
        description: `${ck.impressions.toLocaleString('en-IN')} impressions produced only ${ck.clicks.toLocaleString('en-IN')} clicks.`,
        detectedAt,
        recommendedAction:
          'Review ad headline relevance and consider pausing broad underperforming terms.',
      });
    }
  }

  if (input.dailyBudgets && input.recordedDays > 0) {
    for (const b of input.dailyBudgets) {
      if (b.dailyBudgetPaise <= 0) continue;
      const matched = input.campaigns.find(
        (c) => c.externalCampaignId === b.campaignId || c.name === b.campaignName
      );
      if (!matched) continue;
      const avgDaily = matched.actualSpendPaise / input.recordedDays;
      const utilPct = (avgDaily / b.dailyBudgetPaise) * 100;
      if (utilPct >= 90) {
        pushUnique({
          id: `budget-util-${b.campaignId}-${input.dateFrom}-${input.dateTo}`,
          category: 'BUDGET_UTILIZATION',
          severity: utilPct >= 100 ? 'WARNING' : 'INFO',
          title: `Daily budget utilization at ${utilPct.toFixed(0)}%`,
          reference: b.campaignName,
          description: `Average daily spend (${formatInrShort(Math.round(avgDaily))}) is near the daily budget (${formatInrShort(b.dailyBudgetPaise)}).`,
          detectedAt,
          recommendedAction:
            'Monitor pacing closely in Google Ads to avoid unintended throttling of high-converting traffic.',
        });
      }
    }
  }

  const severityOrder: Record<GoogleAdsAlertSeverity, number> = {
    CRITICAL: 0,
    WARNING: 1,
    INFO: 2,
  };
  return Array.from(alertMap.values()).sort(
    (a, b) => severityOrder[a.severity] - severityOrder[b.severity]
  );
}

// ---------------------------------------------------------------------------
// Formula-safe CSV exporters for Phase 2 reports
// ---------------------------------------------------------------------------

export function buildDevicePerformanceCsv(rows: GoogleAdsDeviceRowDTO[]): string {
  const header = [
    'Device',
    'Impressions',
    'Clicks',
    'CTR (%)',
    'Avg CPC (INR)',
    'Spend (INR)',
    'Conversions',
    'Conv Rate (%)',
  ];
  const body = rows.map((d) => {
    const k = computeKpiSummary(d);
    return [
      d.device,
      k.impressions,
      k.clicks,
      k.ctrPct.toFixed(2),
      (k.avgCpcPaise / 100).toFixed(2),
      (k.spendPaise / 100).toFixed(2),
      k.conversions,
      k.conversionRatePct.toFixed(2),
    ]
      .map(csvEscape)
      .join(',');
  });
  return [header.map(csvEscape).join(','), ...body].join('\r\n');
}

export function buildGeographicPerformanceCsv(
  rows: GoogleAdsGeoRowDTO[]
): string {
  const header = [
    'Location',
    'Criterion ID',
    'Location Type',
    'Campaign',
    'Impressions',
    'Clicks',
    'CTR (%)',
    'Avg CPC (INR)',
    'Spend (INR)',
    'Conversions',
  ];
  const body = rows.map((g) => {
    const k = computeKpiSummary(g);
    return [
      g.countryName,
      g.countryCriterionId,
      g.locationType,
      g.campaignName,
      k.impressions,
      k.clicks,
      k.ctrPct.toFixed(2),
      (k.avgCpcPaise / 100).toFixed(2),
      (k.spendPaise / 100).toFixed(2),
      k.conversions,
    ]
      .map(csvEscape)
      .join(',');
  });
  return [header.map(csvEscape).join(','), ...body].join('\r\n');
}

export function buildAdPerformanceCsv(rows: GoogleAdsDetailedAdDTO[]): string {
  const header = [
    'Ad ID',
    'Ad Name / Headline',
    'Type',
    'Status',
    'Approval Status',
    'Campaign',
    'Ad Group',
    'Impressions',
    'Clicks',
    'CTR (%)',
    'Avg CPC (INR)',
    'Spend (INR)',
    'Conversions',
  ];
  const body = rows.map((a) => {
    const k = computeKpiSummary(a);
    return [
      a.id,
      a.name,
      a.type,
      a.status,
      a.approvalStatus,
      a.campaignName,
      a.adGroupName,
      k.impressions,
      k.clicks,
      k.ctrPct.toFixed(2),
      (k.avgCpcPaise / 100).toFixed(2),
      (k.spendPaise / 100).toFixed(2),
      k.conversions,
    ]
      .map(csvEscape)
      .join(',');
  });
  return [header.map(csvEscape).join(','), ...body].join('\r\n');
}

export function buildKeywordQualityCsv(
  rows: GoogleAdsQualityKeywordDTO[]
): string {
  const header = [
    'Keyword',
    'Match Type',
    'Status',
    'Campaign',
    'Ad Group',
    'Quality Score',
    'Expected CTR',
    'Ad Relevance',
    'Landing Page Experience',
    'Search Impression Share (%)',
    'Impressions',
    'Clicks',
    'Spend (INR)',
    'Conversions',
  ];
  const body = rows.map((kw) =>
    [
      kw.text,
      kw.matchType,
      kw.status,
      kw.campaignName,
      kw.adGroupName,
      kw.qualityScore ?? 'Not available',
      kw.expectedCtr ?? 'Not available',
      kw.adRelevance ?? 'Not available',
      kw.landingPageExperience ?? 'Not available',
      kw.searchImpressionShare !== null
        ? (kw.searchImpressionShare * 100).toFixed(1)
        : 'Not available',
      kw.impressions,
      kw.clicks,
      (kw.spendPaise / 100).toFixed(2),
      kw.conversions,
    ]
      .map(csvEscape)
      .join(',')
  );
  return [header.map(csvEscape).join(','), ...body].join('\r\n');
}

export function buildAccountOverviewCsv(params: {
  customerId: string;
  dateFrom: string;
  dateTo: string;
  kpi: {
    spendPaise: number;
    impressions: number;
    clicks: number;
    conversions: number;
    ctrPct: number;
    avgCpcPaise: number;
    conversionRatePct: number;
    costPerConversionPaise: number;
  };
  campaignCount: number;
  activeAlertsCount: number;
  insightsCount: number;
}): string {
  const header = ['Metric', 'Value'];
  const rows: Array<[string, string | number]> = [
    ['Customer ID', params.customerId],
    ['Date From', params.dateFrom],
    ['Date To', params.dateTo],
    ['Total Spend (INR)', (params.kpi.spendPaise / 100).toFixed(2)],
    ['Impressions', params.kpi.impressions],
    ['Clicks', params.kpi.clicks],
    ['CTR (%)', params.kpi.ctrPct.toFixed(2)],
    ['Avg CPC (INR)', (params.kpi.avgCpcPaise / 100).toFixed(2)],
    ['Conversions', params.kpi.conversions],
    ['Conversion Rate (%)', params.kpi.conversionRatePct.toFixed(2)],
    ['Cost Per Conversion (INR)', (params.kpi.costPerConversionPaise / 100).toFixed(2)],
    ['Campaign Count', params.campaignCount],
    ['Active Alerts', params.activeAlertsCount],
    ['Optimization Insights', params.insightsCount],
  ];
  return [
    header.map(csvEscape).join(','),
    ...rows.map((r) => r.map(csvEscape).join(',')),
  ].join('\r\n');
}
