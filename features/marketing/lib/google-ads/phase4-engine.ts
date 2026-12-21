import { computeKpiSummary, csvEscape } from './analytics-math';
import type {
  Phase4AttributionLeadRowDTO,
  Phase4CampaignConversionDTO,
  Phase4ConversionActionMetaDTO,
  Phase4ConversionActionPerfDTO,
} from './phase4-conversion-intelligence';

export type TrackingHealthSeverity = 'CRITICAL' | 'WARNING' | 'INFO';

export interface TrackingHealthAlertDTO {
  id: string;
  severity: TrackingHealthSeverity;
  title: string;
  supportingMetrics: string;
  dateRange: string;
  explanation: string;
  verificationStep: string;
  kind: 'TRACKING_GAP' | 'NO_CONVERSIONS' | 'CONFIG_ISSUE' | 'PERFORMANCE_DROP';
}

export interface Phase4InsightDTO {
  id: string;
  severity: TrackingHealthSeverity;
  title: string;
  supportingMetrics: string;
  dateRange: string;
  explanation: string;
  suggestedNextStep: string;
}

export interface Phase4ExecutiveReportDTO {
  totalSpendPaise: number;
  totalClicks: number;
  totalConversions: number;
  totalConversionValue: number | null;
  overallConversionRatePct: number;
  avgCostPerConversionPaise: number | null;
  roas: number | null;
  bestConversionCampaign: string;
  worstPerformingCampaign: string;
  trackingHealthSummary: string;
  crmAttributionCoverage: string;
  mainBusinessConcern: string;
  recommendedNextAction: string;
}

export interface LeadAttributionBreakdownDTO {
  byCampaign: Array<{ key: string; total: number; qualified: number }>;
  bySourceMedium: Array<{ key: string; total: number; qualified: number }>;
  byLandingPage: Array<{ key: string; total: number; qualified: number }>;
  byStage: Array<{ stage: string; count: number }>;
  totalLeads: number;
  qualifiedLeads: number;
  matchedLeads: number;
  unmatchedLeads: number;
}

function fmtInr(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function computeRoas(
  conversionValueRupees: number,
  spendPaise: number
): number | null {
  if (!Number.isFinite(conversionValueRupees) || conversionValueRupees <= 0) {
    return null;
  }
  const spendRupees = spendPaise / 100;
  if (spendRupees <= 0) return null;
  return conversionValueRupees / spendRupees;
}

/**
 * Evaluates Conversion Tracking Health while explicitly distinguishing between
 * genuine tracking/config warnings and campaigns that simply had no conversions.
 */
export function evaluateTrackingHealth(params: {
  dateFrom: string;
  dateTo: string;
  conversionActions: Phase4ConversionActionMetaDTO[];
  actionPerformance: Phase4ConversionActionPerfDTO[];
  campaignConversions: Phase4CampaignConversionDTO[];
  previousConversions?: number | null;
}): TrackingHealthAlertDTO[] {
  const warnings: TrackingHealthAlertDTO[] = [];
  const dateRange = `${params.dateFrom} to ${params.dateTo}`;

  const inactive = params.conversionActions.filter(
    (ca) => ca.status !== 'ENABLED'
  );
  if (inactive.length > 0) {
    warnings.push({
      id: `th-inactive-actions-${dateRange}`,
      severity: 'WARNING',
      kind: 'CONFIG_ISSUE',
      title: `${inactive.length} conversion action(s) inactive or hidden`,
      supportingMetrics: inactive
        .slice(0, 4)
        .map((ca) => `${ca.name} (${ca.status})`)
        .join(', '),
      dateRange,
      explanation:
        'Inactive or removed conversion actions will not record new conversions for bidding or reporting.',
      verificationStep:
        'Verify inside Google Ads > Goals > Conversions which primary actions should remain enabled.',
    });
  }

  const totalConv = params.campaignConversions.reduce(
    (s, c) => s + c.conversions,
    0
  );
  const totalClicks = params.campaignConversions.reduce(
    (s, c) => s + c.clicks,
    0
  );
  const totalValue = params.campaignConversions.reduce(
    (s, c) => s + c.conversionValue,
    0
  );

  if (totalClicks >= 30 && totalConv === 0) {
    warnings.push({
      id: `th-zero-conv-account-${dateRange}`,
      severity: 'CRITICAL',
      kind: 'TRACKING_GAP',
      title: 'Zero conversions recorded despite significant click volume',
      supportingMetrics: `${totalClicks.toLocaleString('en-IN')} clicks · 0 conversions across active campaigns`,
      dateRange,
      explanation:
        'This may indicate a broken conversion tag, missing consent firing, or genuine low conversion demand.',
      verificationStep:
        'Use Google Tag Assistant on https://arthovista.com/ to confirm conversion events fire on lead submission.',
    });
  } else {
    for (const c of params.campaignConversions) {
      if (c.clicks >= 15 && c.conversions === 0) {
        warnings.push({
          id: `th-camp-no-conv-${c.campaignId}-${dateRange}`,
          severity: 'INFO',
          kind: 'NO_CONVERSIONS',
          title: `"${c.campaignName}" has clicks with 0 conversions`,
          supportingMetrics: `${c.clicks} clicks · ${fmtInr(c.spendPaise)} spend · 0 conversions`,
          dateRange,
          explanation:
            'Because other traffic or setup may be active, this campaign simply has not recorded conversions yet — not necessarily a tracking error.',
          verificationStep:
            'Review search terms and landing page UX before assuming a tracking outage.',
        });
      }
    }
  }

  if (totalConv > 0 && totalValue === 0) {
    warnings.push({
      id: `th-missing-value-${dateRange}`,
      severity: 'INFO',
      kind: 'CONFIG_ISSUE',
      title: 'Conversion values missing or zero',
      supportingMetrics: `${totalConv} conversions recorded · ₹0.00 reported conversion value`,
      dateRange,
      explanation:
        'ROAS and Value/Spend ratios cannot be calculated reliably when conversion actions do not pass monetary value.',
      verificationStep:
        'Assign static or dynamic lead values inside Google Ads conversion settings if revenue modeling is needed.',
    });
  }

  if (
    typeof params.previousConversions === 'number' &&
    params.previousConversions >= 5 &&
    totalConv < params.previousConversions * 0.7
  ) {
    const pct =
      ((totalConv - params.previousConversions) / params.previousConversions) *
      100;
    warnings.push({
      id: `th-conv-drop-${dateRange}`,
      severity: 'WARNING',
      kind: 'PERFORMANCE_DROP',
      title: `Recent conversion drop (${pct.toFixed(1)}%)`,
      supportingMetrics: `${params.previousConversions} → ${totalConv} conversions vs prior equivalent period`,
      dateRange,
      explanation:
        'Significant period-over-period decline could reflect landing page issues, tag changes, or auction shifts.',
      verificationStep:
        'Compare Change History timestamps and test lead submission tracking end-to-end.',
    });
  }

  return warnings;
}

export function generatePhase4Insights(params: {
  dateFrom: string;
  dateTo: string;
  campaignConversions: Phase4CampaignConversionDTO[];
  trackingWarnings: TrackingHealthAlertDTO[];
  leads: Phase4AttributionLeadRowDTO[];
}): Phase4InsightDTO[] {
  const insights: Phase4InsightDTO[] = [];
  const dateRange = `${params.dateFrom} to ${params.dateTo}`;

  const highSpendZero = params.campaignConversions
    .filter((c) => c.conversions === 0 && c.spendPaise >= 30000)
    .sort((a, b) => b.spendPaise - a.spendPaise)
    .slice(0, 3);

  for (const c of highSpendZero) {
    insights.push({
      id: `p4-ins-high-spend-${c.campaignId}`,
      severity: 'WARNING',
      title: `High spend without conversions on "${c.campaignName}"`,
      supportingMetrics: `${fmtInr(c.spendPaise)} spent · ${c.clicks} clicks · 0 conversions`,
      dateRange,
      explanation:
        'Campaign spend is accumulating without attributed conversion output in this window.',
      suggestedNextStep:
        'Review search queries, negative keyword candidates, and landing page conversion flow.',
    });
  }

  for (const w of params.trackingWarnings.filter(
    (x) => x.kind === 'CONFIG_ISSUE' || x.kind === 'TRACKING_GAP'
  )) {
    insights.push({
      id: `p4-ins-track-${w.id}`,
      severity: w.severity,
      title: w.title,
      supportingMetrics: w.supportingMetrics,
      dateRange: w.dateRange,
      explanation: w.explanation,
      suggestedNextStep: w.verificationStep,
    });
  }

  const leadsWithoutDeal = params.leads.filter(
    (l) => l.campaignId && !l.hasCrmDeal
  ).length;
  if (leadsWithoutDeal > 0) {
    insights.push({
      id: `p4-ins-crm-outcome-${dateRange}`,
      severity: 'INFO',
      title: `${leadsWithoutDeal} attributed lead(s) lack CRM deal outcome`,
      supportingMetrics: `${leadsWithoutDeal} of ${params.leads.length} leads linked to campaigns without crmDealId`,
      dateRange,
      explanation:
        'Connecting CRM deal stages back to attributed leads is needed for true revenue ROAS measurement.',
      suggestedNextStep:
        'Ensure sales CRM updates `crmDealId` and stage via the attribution webhook.',
    });
  }

  return insights;
}

export function aggregateLeadAttribution(
  leads: Phase4AttributionLeadRowDTO[]
): LeadAttributionBreakdownDTO {
  const byCampMap = new Map<string, { total: number; qualified: number }>();
  const bySrcMap = new Map<string, { total: number; qualified: number }>();
  const byLpMap = new Map<string, { total: number; qualified: number }>();
  const byStageMap = new Map<string, number>();

  const qualifiedStages = new Set(['QUALIFIED', 'CONVERTED', 'WON']);
  let qualifiedLeads = 0;
  let matchedLeads = 0;

  for (const l of leads) {
    const isQual = qualifiedStages.has(l.leadStage.toUpperCase());
    if (isQual) qualifiedLeads += 1;
    if (l.campaignId) matchedLeads += 1;

    const ck = l.utmCampaign || (l.campaignId ? `Campaign ${l.campaignId}` : 'Unmatched');
    const cp = byCampMap.get(ck) ?? { total: 0, qualified: 0 };
    cp.total += 1;
    if (isQual) cp.qualified += 1;
    byCampMap.set(ck, cp);

    const sk = `${l.utmSource || 'unknown'} / ${l.utmMedium || 'none'}`;
    const sp = bySrcMap.get(sk) ?? { total: 0, qualified: 0 };
    sp.total += 1;
    if (isQual) sp.qualified += 1;
    bySrcMap.set(sk, sp);

    const lk = l.landingPage || 'Not recorded';
    const lp = byLpMap.get(lk) ?? { total: 0, qualified: 0 };
    lp.total += 1;
    if (isQual) lp.qualified += 1;
    byLpMap.set(lk, lp);

    byStageMap.set(l.leadStage, (byStageMap.get(l.leadStage) ?? 0) + 1);
  }

  const toSorted = (m: Map<string, { total: number; qualified: number }>) =>
    Array.from(m.entries())
      .map(([key, v]) => ({ key, ...v }))
      .sort((a, b) => b.total - a.total);

  return {
    byCampaign: toSorted(byCampMap),
    bySourceMedium: toSorted(bySrcMap),
    byLandingPage: toSorted(byLpMap),
    byStage: Array.from(byStageMap.entries())
      .map(([stage, count]) => ({ stage, count }))
      .sort((a, b) => b.count - a.count),
    totalLeads: leads.length,
    qualifiedLeads,
    matchedLeads,
    unmatchedLeads: leads.length - matchedLeads,
  };
}

export function buildExecutiveConversionReport(params: {
  campaignConversions: Phase4CampaignConversionDTO[];
  trackingWarnings: TrackingHealthAlertDTO[];
  leads: Phase4AttributionLeadRowDTO[];
}): Phase4ExecutiveReportDTO {
  const totalSpendPaise = params.campaignConversions.reduce(
    (s, c) => s + c.spendPaise,
    0
  );
  const totalClicks = params.campaignConversions.reduce(
    (s, c) => s + c.clicks,
    0
  );
  const totalConversions = params.campaignConversions.reduce(
    (s, c) => s + c.conversions,
    0
  );
  const rawValue = params.campaignConversions.reduce(
    (s, c) => s + c.conversionValue,
    0
  );
  const totalConversionValue = rawValue > 0 ? rawValue : null;
  const kpi = computeKpiSummary({
    spendPaise: totalSpendPaise,
    impressions: params.campaignConversions.reduce(
      (s, c) => s + c.impressions,
      0
    ),
    clicks: totalClicks,
    conversions: totalConversions,
  });

  const best = [...params.campaignConversions].sort(
    (a, b) => b.conversions - a.conversions || b.conversionValue - a.conversionValue
  )[0];

  const worst = [...params.campaignConversions].sort(
    (a, b) => a.conversions - b.conversions || b.spendPaise - a.spendPaise
  )[0];

  const criticalCount = params.trackingWarnings.filter(
    (w) => w.severity === 'CRITICAL'
  ).length;
  const trackingHealthSummary =
    criticalCount > 0
      ? `${criticalCount} critical tracking warning(s) require immediate verification.`
      : params.trackingWarnings.length > 0
        ? `${params.trackingWarnings.length} informational/config check(s) flagged.`
        : 'No tracking gaps detected for this date window.';

  const matched = params.leads.filter((l) => Boolean(l.campaignId)).length;
  const crmAttributionCoverage =
    params.leads.length === 0
      ? 'No CRM attribution records synced in range (readiness report available).'
      : `${matched} / ${params.leads.length} leads matched to campaigns (${(
          (matched / params.leads.length) *
          100
        ).toFixed(1)}%).`;

  const topWarn = params.trackingWarnings[0];
  return {
    totalSpendPaise,
    totalClicks,
    totalConversions,
    totalConversionValue,
    overallConversionRatePct: kpi.conversionRatePct,
    avgCostPerConversionPaise:
      totalConversions > 0 ? kpi.costPerConversionPaise : null,
    roas:
      totalConversionValue !== null
        ? computeRoas(totalConversionValue, totalSpendPaise)
        : null,
    bestConversionCampaign: best
      ? `${best.campaignName} (${best.conversions} conv)`
      : 'Not available',
    worstPerformingCampaign: worst
      ? `${worst.campaignName} (${worst.conversions} conv · ${fmtInr(worst.spendPaise)})`
      : 'Not available',
    trackingHealthSummary,
    crmAttributionCoverage,
    mainBusinessConcern: topWarn
      ? topWarn.title
      : 'No urgent conversion blockers identified.',
    recommendedNextAction: topWarn
      ? topWarn.verificationStep
      : 'Continue monitoring conversion value tracking and CRM lead-to-deal attribution.',
  };
}

export function buildConversionReportCsv(params: {
  dateFrom: string;
  dateTo: string;
  report: Phase4ExecutiveReportDTO;
  campaigns: Phase4CampaignConversionDTO[];
}): string {
  const header = [
    'Campaign',
    'Campaign ID',
    'Spend (INR)',
    'Clicks',
    'Conversions',
    'Conversion Value (INR)',
    'Conv Rate (%)',
    'Cost/Conv (INR)',
    'ROAS',
  ];
  const body = params.campaigns.map((c) => {
    const k = computeKpiSummary(c);
    const roas = computeRoas(c.conversionValue, c.spendPaise);
    return [
      c.campaignName,
      c.campaignId,
      (c.spendPaise / 100).toFixed(2),
      c.clicks,
      c.conversions,
      c.conversionValue > 0 ? c.conversionValue.toFixed(2) : 'Not available',
      k.conversionRatePct.toFixed(2),
      c.conversions > 0 ? (k.costPerConversionPaise / 100).toFixed(2) : 'N/A',
      roas !== null ? `${roas.toFixed(2)}x` : 'Not available',
    ]
      .map(csvEscape)
      .join(',');
  });
  return [header.map(csvEscape).join(','), ...body].join('\r\n');
}

export function buildConversionActionsCsv(
  actions: Phase4ConversionActionMetaDTO[],
  perf: Phase4ConversionActionPerfDTO[]
): string {
  const header = [
    'Action ID',
    'Name',
    'Category',
    'Status',
    'Counting Type',
    'Attribution Model',
    'Lookback Days',
    'Conversions',
    'Conversion Value (INR)',
  ];
  const body = actions.map((a) => {
    const matching = perf.filter((p) => p.conversionActionId === a.id);
    const conv = matching.reduce((s, m) => s + m.conversions, 0);
    const val = matching.reduce((s, m) => s + m.conversionValue, 0);
    return [
      a.id,
      a.name,
      a.category,
      a.status,
      a.countingType,
      a.attributionModel ?? 'Not available',
      a.clickThroughLookbackDays ?? 'Not available',
      conv,
      val > 0 ? val.toFixed(2) : 'Not available',
    ]
      .map(csvEscape)
      .join(',');
  });
  return [header.map(csvEscape).join(','), ...body].join('\r\n');
}
