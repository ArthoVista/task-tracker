import type { MarketingCampaignDTO } from '../../types';
import { computeKpiSummary, csvEscape } from './analytics-math';
import type {
  Phase3LandingPageDTO,
  Phase3SearchTermDTO,
} from './phase3-intelligence';

export interface NegativeKeywordSuggestionDTO {
  searchTerm: string;
  campaignName: string;
  adGroupName: string;
  clicks: number;
  spendPaise: number;
  reason: string;
}

export interface Phase3AdvancedInsightDTO {
  id: string;
  category:
    | 'SPEND_WITHOUT_CONVERSIONS'
    | 'DECLINING_CTR'
    | 'RISING_CPC'
    | 'ZERO_CONVERSION_CAMPAIGN'
    | 'WASTED_SEARCH_TERM'
    | 'POOR_LANDING_PAGE';
  title: string;
  supportingMetrics: string;
  dateRange: string;
  suggestedAction: string;
}

export interface Phase3ExecutiveSummaryDTO {
  overallPerformance: string;
  bestPerformingCampaign: string;
  highestSpendingCampaign: string;
  mostEfficientCampaign: string;
  biggestConcern: string;
  recommendedNextAction: string;
}

function fmtInr(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Suggests informational negative keyword candidates from high-cost, zero-conversion search terms.
 * Strictly read-only — never adds or removes keywords automatically.
 */
export function buildNegativeKeywordSuggestions(
  terms: Phase3SearchTermDTO[]
): NegativeKeywordSuggestionDTO[] {
  return terms
    .filter((t) => t.conversions === 0 && (t.clicks >= 5 || t.spendPaise >= 20000))
    .sort((a, b) => b.spendPaise - a.spendPaise)
    .slice(0, 10)
    .map((t) => ({
      searchTerm: t.searchTerm,
      campaignName: t.campaignName,
      adGroupName: t.adGroupName,
      clicks: t.clicks,
      spendPaise: t.spendPaise,
      reason:
        t.clicks >= 5
          ? `${t.clicks} clicks with 0 conversions (${fmtInr(t.spendPaise)} spent)`
          : `High spend (${fmtInr(t.spendPaise)}) with 0 conversions`,
    }));
}

/**
 * Generates read-only Advanced Performance Insights with supporting metrics and exact date ranges.
 */
export function generatePhase3AdvancedInsights(params: {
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
  searchTerms: Phase3SearchTermDTO[];
  landingPages: Phase3LandingPageDTO[];
}): Phase3AdvancedInsightDTO[] {
  const insights: Phase3AdvancedInsightDTO[] = [];
  const dateRange = `${params.dateFrom} to ${params.dateTo}`;
  const cur = computeKpiSummary(params.currentPeriod);
  const prev = params.previousPeriod
    ? computeKpiSummary(params.previousPeriod)
    : null;

  if (prev) {
    if (
      prev.spendPaise > 0 &&
      cur.spendPaise > prev.spendPaise * 1.15 &&
      cur.conversions <= prev.conversions
    ) {
      insights.push({
        id: `p3-spend-no-conv-${dateRange}`,
        category: 'SPEND_WITHOUT_CONVERSIONS',
        title: 'Spend rising without conversion growth',
        supportingMetrics: `Spend ${fmtInr(prev.spendPaise)} → ${fmtInr(cur.spendPaise)} · Conversions ${prev.conversions} → ${cur.conversions}`,
        dateRange,
        suggestedAction:
          'Audit top-spending search terms and campaigns to isolate non-converting spend.',
      });
    }

    if (prev.ctrPct > 0 && cur.ctrPct < prev.ctrPct * 0.8) {
      insights.push({
        id: `p3-declining-ctr-${dateRange}`,
        category: 'DECLINING_CTR',
        title: 'Account CTR declining vs prior period',
        supportingMetrics: `CTR ${prev.ctrPct.toFixed(2)}% → ${cur.ctrPct.toFixed(2)}%`,
        dateRange,
        suggestedAction:
          'Review ad headline relevance and check for emerging irrelevant queries.',
      });
    }

    if (prev.avgCpcPaise > 0 && cur.avgCpcPaise > prev.avgCpcPaise * 1.15) {
      insights.push({
        id: `p3-rising-cpc-${dateRange}`,
        category: 'RISING_CPC',
        title: 'Average CPC rising vs prior period',
        supportingMetrics: `Avg. CPC ${fmtInr(prev.avgCpcPaise)} → ${fmtInr(cur.avgCpcPaise)}`,
        dateRange,
        suggestedAction:
          'Check keyword Quality Scores and auction impression share pressure.',
      });
    }
  }

  for (const camp of params.campaigns) {
    if (camp.clicks >= 10 && camp.conversionsCount === 0) {
      insights.push({
        id: `p3-zero-conv-camp-${camp.id}`,
        category: 'ZERO_CONVERSION_CAMPAIGN',
        title: `Zero conversions on "${camp.name}"`,
        supportingMetrics: `${camp.clicks} clicks · ${fmtInr(camp.actualSpendPaise)} spend · 0 conversions`,
        dateRange,
        suggestedAction:
          'Verify conversion tracking tags and review landing page alignment.',
      });
    }
  }

  const wastedTerms = params.searchTerms
    .filter((t) => t.conversions === 0 && t.spendPaise >= 20000)
    .sort((a, b) => b.spendPaise - a.spendPaise)
    .slice(0, 3);

  for (const t of wastedTerms) {
    insights.push({
      id: `p3-wasted-st-${t.searchTerm}-${t.campaignName}`,
      category: 'WASTED_SEARCH_TERM',
      title: `Search term "${t.searchTerm}" consuming spend without conversions`,
      supportingMetrics: `${t.clicks} clicks · ${fmtInr(t.spendPaise)} spend · 0 conversions`,
      dateRange,
      suggestedAction:
        'Evaluate adding as a negative keyword manually inside Google Ads if irrelevant.',
    });
  }

  const poorPages = params.landingPages
    .filter((lp) => {
      const rate = lp.clicks > 0 ? (lp.conversions / lp.clicks) * 100 : 0;
      return lp.clicks >= 15 && rate < 2;
    })
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 3);

  for (const lp of poorPages) {
    const rate = lp.clicks > 0 ? (lp.conversions / lp.clicks) * 100 : 0;
    insights.push({
      id: `p3-poor-lp-${lp.url}`,
      category: 'POOR_LANDING_PAGE',
      title: 'Landing page with high clicks and low conversion rate',
      supportingMetrics: `${lp.url} · ${lp.clicks} clicks · ${lp.conversions} conv (${rate.toFixed(2)}%)`,
      dateRange,
      suggestedAction:
        'Inspect mobile load speed, form friction, and message match with ad copy.',
    });
  }

  return insights;
}

/**
 * Generates a concise management Executive Summary strictly from real synchronized data.
 */
export function buildExecutiveSummary(params: {
  currentPeriod: {
    spendPaise: number;
    impressions: number;
    clicks: number;
    conversions: number;
  };
  campaigns: MarketingCampaignDTO[];
  insights: Phase3AdvancedInsightDTO[];
}): Phase3ExecutiveSummaryDTO {
  const k = computeKpiSummary(params.currentPeriod);
  const overallPerformance =
    k.impressions === 0 && k.spendPaise === 0
      ? 'No synchronized activity recorded in this period.'
      : `${fmtInr(k.spendPaise)} spent across ${k.impressions.toLocaleString('en-IN')} impressions and ${k.clicks.toLocaleString('en-IN')} clicks (${k.ctrPct.toFixed(2)}% CTR), generating ${k.conversions} conversions.`;

  const byConv = [...params.campaigns].sort(
    (a, b) => b.conversionsCount - a.conversionsCount || b.clicks - a.clicks
  );
  const bestPerformingCampaign = byConv[0]
    ? `${byConv[0].name} (${byConv[0].conversionsCount} conv · ${byConv[0].clicks} clicks)`
    : 'Not available';

  const bySpend = [...params.campaigns].sort(
    (a, b) => b.actualSpendPaise - a.actualSpendPaise
  );
  const highestSpendingCampaign = bySpend[0]
    ? `${bySpend[0].name} (${fmtInr(bySpend[0].actualSpendPaise)})`
    : 'Not available';

  const withConv = params.campaigns.filter((c) => c.conversionsCount > 0);
  const mostEfficient = withConv.sort(
    (a, b) =>
      a.actualSpendPaise / a.conversionsCount -
      b.actualSpendPaise / b.conversionsCount
  )[0];
  const mostEfficientCampaign = mostEfficient
    ? `${mostEfficient.name} (${fmtInr(
        Math.round(mostEfficient.actualSpendPaise / mostEfficient.conversionsCount)
      )} / conv)`
    : 'Not available (no converting campaigns in range)';

  const topInsight = params.insights[0];
  const biggestConcern = topInsight
    ? `${topInsight.title} (${topInsight.supportingMetrics})`
    : 'No major efficiency concerns detected in this window.';

  const recommendedNextAction = topInsight
    ? topInsight.suggestedAction
    : 'Continue monitoring pacing, search terms, and conversion tracking health.';

  return {
    overallPerformance,
    bestPerformingCampaign,
    highestSpendingCampaign,
    mostEfficientCampaign,
    biggestConcern,
    recommendedNextAction,
  };
}

export function buildSearchTermsCsv(rows: Phase3SearchTermDTO[]): string {
  const header = [
    'Search Term',
    'Campaign',
    'Ad Group',
    'Impressions',
    'Clicks',
    'CTR (%)',
    'Avg CPC (INR)',
    'Spend (INR)',
    'Conversions',
  ];
  const body = rows.map((t) =>
    [
      t.searchTerm,
      t.campaignName,
      t.adGroupName,
      t.impressions,
      t.clicks,
      (t.ctr * 100).toFixed(2),
      (t.avgCpcPaise / 100).toFixed(2),
      (t.spendPaise / 100).toFixed(2),
      t.conversions,
    ]
      .map(csvEscape)
      .join(',')
  );
  return [header.map(csvEscape).join(','), ...body].join('\r\n');
}

export function buildLandingPagesCsv(rows: Phase3LandingPageDTO[]): string {
  const header = [
    'Landing Page URL',
    'Campaign',
    'Impressions',
    'Clicks',
    'Spend (INR)',
    'Conversions',
    'Conv Rate (%)',
    'Cost/Conv (INR)',
  ];
  const body = rows.map((lp) => {
    const k = computeKpiSummary(lp);
    return [
      lp.url,
      lp.campaignName,
      k.impressions,
      k.clicks,
      (k.spendPaise / 100).toFixed(2),
      k.conversions,
      k.conversionRatePct.toFixed(2),
      k.conversions > 0 ? (k.costPerConversionPaise / 100).toFixed(2) : 'N/A',
    ]
      .map(csvEscape)
      .join(',');
  });
  return [header.map(csvEscape).join(','), ...body].join('\r\n');
}
