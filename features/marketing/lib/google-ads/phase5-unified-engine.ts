import { csvEscape } from './analytics-math';

export interface UnifiedCampaignInputDTO {
  id: string;
  code: string;
  name: string;
  externalCampaignId: string | null;
  utmCampaign: string;
  status: string;
  impressions: number;
  clicks: number;
  spendPaise: number;
  googleAdsConversions: number;
}

export interface UnifiedLeadRecordDTO {
  id: string;
  workspaceId: string;
  campaignId: string | null;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmTerm: string;
  utmContent: string;
  landingPage: string;
  referrer: string;
  attributionModel: string;
  leadStage: string; // NEW | QUALIFIED | CONVERTED | LOST | UNKNOWN
  externalLeadId: string | null;
  crmDealId: string | null;
  attributedRevenuePaise: number;
  leadCreatedDate: string;
  // Optional future fields (read only if present; never fabricated)
  gclid?: string | null;
  gbraid?: string | null;
  wbraid?: string | null;
  leadSource?: string | null;
}

export type CampaignMatchStatus = 'MATCHED' | 'AMBIGUOUS' | 'UNMATCHED';

export interface CampaignMatchResultDTO {
  leadId: string;
  status: CampaignMatchStatus;
  matchedCampaignId: string | null;
  matchMethod:
    | 'DIRECT_CAMPAIGN_ID'
    | 'EXTERNAL_CAMPAIGN_ID'
    | 'EXACT_UTM_CAMPAIGN'
    | 'EXACT_CAMPAIGN_CODE'
    | 'NONE';
  reason: string;
}

export interface UnifiedCampaignRowDTO {
  campaignId: string;
  campaignName: string;
  code: string;
  externalCampaignId: string | null;
  status: string;
  impressions: number;
  clicks: number;
  spendPaise: number;
  googleAdsConversions: number;
  crmLeads: number;
  qualifiedLeads: number;
  unqualifiedLeads: number;
  convertedLeads: number;
  dealsCreated: number;
  attributedRevenuePaise: number;
  costPerLeadPaise: number | null;
  costPerQualifiedLeadPaise: number | null;
  leadToDealRatePct: number | null;
  roas: number | null;
}

export interface UnifiedFunnelStageDTO {
  key: 'impressions' | 'clicks' | 'website_leads' | 'qualified_leads' | 'deals' | 'revenue';
  label: string;
  value: number;
  formattedValue: string;
  conversionFromPrevPct: number | null;
  available: boolean;
}

export interface UnifiedLeadSourceRowDTO {
  sourceMedium: string;
  totalLeads: number;
  qualifiedLeads: number;
  dealsCreated: number;
  revenuePaise: number;
}

export interface UnifiedIntegrationHealthDTO {
  googleAdsStatus: 'CONNECTED' | 'DISCONNECTED' | 'PENDING' | 'ERROR';
  googleAdsVerifiedAt: string | null;
  attributionEndpointConfigured: boolean;
  attributionWorkspaceConfigured: boolean;
  crmRecordsInRange: number;
  lastSyncStatus: string | null;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  missingIdentifierCount: number;
  unmatchedCount: number;
  ambiguousCount: number;
}

export interface UnifiedMarketingSummaryDTO {
  dateFrom: string;
  dateTo: string;
  totals: {
    spendPaise: number;
    impressions: number;
    clicks: number;
    googleAdsConversions: number;
    totalLeads: number;
    qualifiedLeads: number;
    unqualifiedLeads: number;
    convertedLeads: number;
    dealsCreated: number;
    attributedRevenuePaise: number;
    costPerLeadPaise: number | null;
    costPerQualifiedLeadPaise: number | null;
    leadToDealRatePct: number | null;
    roas: number | null;
    matchedLeads: number;
    ambiguousLeads: number;
    unmatchedLeads: number;
    duplicateLeadsRemoved: number;
  };
  campaigns: UnifiedCampaignRowDTO[];
  bestPerformingCampaigns: UnifiedCampaignRowDTO[];
  highSpendZeroLeadCampaigns: UnifiedCampaignRowDTO[];
  leadSources: UnifiedLeadSourceRowDTO[];
  funnel: UnifiedFunnelStageDTO[];
  matches: CampaignMatchResultDTO[];
  health: UnifiedIntegrationHealthDTO;
}

/**
 * Deduplicates incoming attribution records strictly by (workspaceId, externalLeadId, attributionModel)
 * or fallback record id when externalLeadId is absent.
 */
export function deduplicateLeads(records: UnifiedLeadRecordDTO[]): {
  unique: UnifiedLeadRecordDTO[];
  duplicatesRemoved: number;
} {
  const seen = new Set<string>();
  const unique: UnifiedLeadRecordDTO[] = [];
  let duplicatesRemoved = 0;

  for (const r of records) {
    const key = r.externalLeadId
      ? `${r.workspaceId}::ext::${r.externalLeadId}::${r.attributionModel}`
      : `${r.workspaceId}::id::${r.id}`;
    if (seen.has(key)) {
      duplicatesRemoved += 1;
      continue;
    }
    seen.add(key);
    unique.push(r);
  }

  return { unique, duplicatesRemoved };
}

/**
 * Deterministic campaign matching engine.
 * Never fuzzy-matches similar names; flags ambiguous exact matches separately.
 */
export function matchLeadToCampaign(
  lead: UnifiedLeadRecordDTO,
  campaigns: UnifiedCampaignInputDTO[]
): CampaignMatchResultDTO {
  // 1. Direct database campaignId reference
  if (lead.campaignId) {
    const direct = campaigns.find((c) => c.id === lead.campaignId);
    if (direct) {
      return {
        leadId: lead.id,
        status: 'MATCHED',
        matchedCampaignId: direct.id,
        matchMethod: 'DIRECT_CAMPAIGN_ID',
        reason: 'Matched via verified campaignId foreign key.',
      };
    }
  }

  const rawUtm = lead.utmCampaign.trim();
  if (!rawUtm) {
    return {
      leadId: lead.id,
      status: 'UNMATCHED',
      matchedCampaignId: null,
      matchMethod: 'NONE',
      reason: 'Missing utm_campaign and direct campaignId.',
    };
  }

  const utmLower = rawUtm.toLowerCase();

  // 2. Exact Google Ads externalCampaignId match
  const byExtId = campaigns.filter(
    (c) => c.externalCampaignId && c.externalCampaignId.trim() === rawUtm
  );
  if (byExtId.length === 1) {
    return {
      leadId: lead.id,
      status: 'MATCHED',
      matchedCampaignId: byExtId[0].id,
      matchMethod: 'EXTERNAL_CAMPAIGN_ID',
      reason: 'Matched exact Google Ads campaign ID.',
    };
  }
  if (byExtId.length > 1) {
    return {
      leadId: lead.id,
      status: 'AMBIGUOUS',
      matchedCampaignId: null,
      matchMethod: 'NONE',
      reason: 'Multiple campaigns share the same externalCampaignId.',
    };
  }

  // 3. Exact utmCampaign match (case-insensitive exact string equality only)
  const byUtm = campaigns.filter(
    (c) => c.utmCampaign.trim().toLowerCase() === utmLower
  );
  if (byUtm.length === 1) {
    return {
      leadId: lead.id,
      status: 'MATCHED',
      matchedCampaignId: byUtm[0].id,
      matchMethod: 'EXACT_UTM_CAMPAIGN',
      reason: 'Matched exact utm_campaign value.',
    };
  }
  if (byUtm.length > 1) {
    return {
      leadId: lead.id,
      status: 'AMBIGUOUS',
      matchedCampaignId: null,
      matchMethod: 'NONE',
      reason: 'Multiple campaigns share the same utm_campaign value.',
    };
  }

  // 4. Exact campaign code match
  const byCode = campaigns.filter(
    (c) => c.code.trim().toLowerCase() === utmLower
  );
  if (byCode.length === 1) {
    return {
      leadId: lead.id,
      status: 'MATCHED',
      matchedCampaignId: byCode[0].id,
      matchMethod: 'EXACT_CAMPAIGN_CODE',
      reason: 'Matched exact internal campaign code.',
    };
  }
  if (byCode.length > 1) {
    return {
      leadId: lead.id,
      status: 'AMBIGUOUS',
      matchedCampaignId: null,
      matchMethod: 'NONE',
      reason: 'Multiple campaigns share the same internal code.',
    };
  }

  return {
    leadId: lead.id,
    status: 'UNMATCHED',
    matchedCampaignId: null,
    matchMethod: 'NONE',
    reason: `No exact campaign match for utm_campaign "${rawUtm}".`,
  };
}

function safeDiv(num: number, den: number): number | null {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return null;
  return num / den;
}

function formatInr(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function buildUnifiedMarketingSummary(params: {
  dateFrom: string;
  dateTo: string;
  campaigns: UnifiedCampaignInputDTO[];
  leads: UnifiedLeadRecordDTO[];
  healthInput: {
    googleAdsStatus: UnifiedIntegrationHealthDTO['googleAdsStatus'];
    googleAdsVerifiedAt: string | null;
    attributionEndpointConfigured: boolean;
    attributionWorkspaceConfigured: boolean;
    lastSyncStatus: string | null;
    lastSyncAt: string | null;
    lastSyncError: string | null;
  };
}): UnifiedMarketingSummaryDTO {
  const { unique: dedupedLeads, duplicatesRemoved } = deduplicateLeads(
    params.leads
  );

  const matches = dedupedLeads.map((l) =>
    matchLeadToCampaign(l, params.campaigns)
  );
  const matchByLeadId = new Map(matches.map((m) => [m.leadId, m]));

  const rowMap = new Map<string, UnifiedCampaignRowDTO>();
  for (const c of params.campaigns) {
    rowMap.set(c.id, {
      campaignId: c.id,
      campaignName: c.name,
      code: c.code,
      externalCampaignId: c.externalCampaignId,
      status: c.status,
      impressions: c.impressions,
      clicks: c.clicks,
      spendPaise: c.spendPaise,
      googleAdsConversions: c.googleAdsConversions,
      crmLeads: 0,
      qualifiedLeads: 0,
      unqualifiedLeads: 0,
      convertedLeads: 0,
      dealsCreated: 0,
      attributedRevenuePaise: 0,
      costPerLeadPaise: null,
      costPerQualifiedLeadPaise: null,
      leadToDealRatePct: null,
      roas: null,
    });
  }

  let matchedLeads = 0;
  let ambiguousLeads = 0;
  let unmatchedLeads = 0;
  let missingIdentifierCount = 0;

  let totalQualified = 0;
  let totalUnqualified = 0;
  let totalConverted = 0;
  let totalDeals = 0;
  let totalRevenuePaise = 0;

  const sourceMap = new Map<string, UnifiedLeadSourceRowDTO>();

  for (const lead of dedupedLeads) {
    const stage = lead.leadStage.toUpperCase();
    const isQualified = stage === 'QUALIFIED' || stage === 'CONVERTED';
    const isUnqualified = stage === 'LOST';
    const isConverted = stage === 'CONVERTED';
    const hasDeal = Boolean(lead.crmDealId);

    if (isQualified) totalQualified += 1;
    if (isUnqualified) totalUnqualified += 1;
    if (isConverted) totalConverted += 1;
    if (hasDeal) totalDeals += 1;
    if (lead.attributedRevenuePaise > 0) {
      totalRevenuePaise += lead.attributedRevenuePaise;
    }

    if (!lead.utmCampaign.trim() && !lead.gclid && !lead.gbraid && !lead.wbraid) {
      missingIdentifierCount += 1;
    }

    const match = matchByLeadId.get(lead.id);
    if (match?.status === 'MATCHED' && match.matchedCampaignId) {
      matchedLeads += 1;
      const row = rowMap.get(match.matchedCampaignId);
      if (row) {
        row.crmLeads += 1;
        if (isQualified) row.qualifiedLeads += 1;
        if (isUnqualified) row.unqualifiedLeads += 1;
        if (isConverted) row.convertedLeads += 1;
        if (hasDeal) row.dealsCreated += 1;
        if (lead.attributedRevenuePaise > 0) {
          row.attributedRevenuePaise += lead.attributedRevenuePaise;
        }
      }
    } else if (match?.status === 'AMBIGUOUS') {
      ambiguousLeads += 1;
    } else {
      unmatchedLeads += 1;
    }

    const sk = `${lead.utmSource.trim() || 'unknown'} / ${lead.utmMedium.trim() || 'none'}`;
    const prevSrc = sourceMap.get(sk) ?? {
      sourceMedium: sk,
      totalLeads: 0,
      qualifiedLeads: 0,
      dealsCreated: 0,
      revenuePaise: 0,
    };
    prevSrc.totalLeads += 1;
    if (isQualified) prevSrc.qualifiedLeads += 1;
    if (hasDeal) prevSrc.dealsCreated += 1;
    if (lead.attributedRevenuePaise > 0) {
      prevSrc.revenuePaise += lead.attributedRevenuePaise;
    }
    sourceMap.set(sk, prevSrc);
  }

  const campaignRows = Array.from(rowMap.values()).map((row) => ({
    ...row,
    costPerLeadPaise:
      row.crmLeads > 0 ? Math.round(row.spendPaise / row.crmLeads) : null,
    costPerQualifiedLeadPaise:
      row.qualifiedLeads > 0
        ? Math.round(row.spendPaise / row.qualifiedLeads)
        : null,
    leadToDealRatePct:
      row.crmLeads > 0 ? (row.dealsCreated / row.crmLeads) * 100 : null,
    roas:
      row.attributedRevenuePaise > 0 && row.spendPaise > 0
        ? row.attributedRevenuePaise / row.spendPaise
        : null,
  }));

  const totalSpendPaise = campaignRows.reduce((s, r) => s + r.spendPaise, 0);
  const totalImpressions = campaignRows.reduce((s, r) => s + r.impressions, 0);
  const totalClicks = campaignRows.reduce((s, r) => s + r.clicks, 0);
  const totalGoogleAdsConv = campaignRows.reduce(
    (s, r) => s + r.googleAdsConversions,
    0
  );
  const totalLeads = dedupedLeads.length;

  const bestPerformingCampaigns = [...campaignRows]
    .filter((c) => c.dealsCreated > 0 || c.qualifiedLeads > 0 || c.crmLeads > 0)
    .sort(
      (a, b) =>
        b.attributedRevenuePaise - a.attributedRevenuePaise ||
        b.dealsCreated - a.dealsCreated ||
        b.qualifiedLeads - a.qualifiedLeads ||
        b.crmLeads - a.crmLeads
    )
    .slice(0, 5);

  const highSpendZeroLeadCampaigns = [...campaignRows]
    .filter((c) => c.spendPaise > 0 && c.crmLeads === 0)
    .sort((a, b) => b.spendPaise - a.spendPaise)
    .slice(0, 5);

  const funnel: UnifiedFunnelStageDTO[] = [
    {
      key: 'impressions',
      label: 'Impressions',
      value: totalImpressions,
      formattedValue: totalImpressions.toLocaleString('en-IN'),
      conversionFromPrevPct: null,
      available: totalImpressions > 0,
    },
    {
      key: 'clicks',
      label: 'Clicks',
      value: totalClicks,
      formattedValue: totalClicks.toLocaleString('en-IN'),
      conversionFromPrevPct:
        safeDiv(totalClicks * 100, totalImpressions),
      available: totalClicks > 0 || totalImpressions > 0,
    },
    {
      key: 'website_leads',
      label: 'Website Leads',
      value: totalLeads,
      formattedValue: totalLeads.toLocaleString('en-IN'),
      conversionFromPrevPct: safeDiv(totalLeads * 100, totalClicks),
      available: totalLeads > 0,
    },
    {
      key: 'qualified_leads',
      label: 'Qualified Leads',
      value: totalQualified,
      formattedValue: totalQualified.toLocaleString('en-IN'),
      conversionFromPrevPct: safeDiv(totalQualified * 100, totalLeads),
      available: totalLeads > 0,
    },
    {
      key: 'deals',
      label: 'Deals Created',
      value: totalDeals,
      formattedValue: totalDeals.toLocaleString('en-IN'),
      conversionFromPrevPct: safeDiv(totalDeals * 100, totalQualified),
      available: totalDeals > 0,
    },
    {
      key: 'revenue',
      label: 'Verified Revenue',
      value: totalRevenuePaise,
      formattedValue:
        totalRevenuePaise > 0 ? formatInr(totalRevenuePaise) : 'Not available',
      conversionFromPrevPct: null,
      available: totalRevenuePaise > 0,
    },
  ];

  return {
    dateFrom: params.dateFrom,
    dateTo: params.dateTo,
    totals: {
      spendPaise: totalSpendPaise,
      impressions: totalImpressions,
      clicks: totalClicks,
      googleAdsConversions: totalGoogleAdsConv,
      totalLeads,
      qualifiedLeads: totalQualified,
      unqualifiedLeads: totalUnqualified,
      convertedLeads: totalConverted,
      dealsCreated: totalDeals,
      attributedRevenuePaise: totalRevenuePaise,
      costPerLeadPaise:
        totalLeads > 0 ? Math.round(totalSpendPaise / totalLeads) : null,
      costPerQualifiedLeadPaise:
        totalQualified > 0
          ? Math.round(totalSpendPaise / totalQualified)
          : null,
      leadToDealRatePct: safeDiv(totalDeals * 100, totalLeads),
      roas:
        totalRevenuePaise > 0 && totalSpendPaise > 0
          ? totalRevenuePaise / totalSpendPaise
          : null,
      matchedLeads,
      ambiguousLeads,
      unmatchedLeads,
      duplicateLeadsRemoved: duplicatesRemoved,
    },
    campaigns: campaignRows.sort((a, b) => b.spendPaise - a.spendPaise),
    bestPerformingCampaigns,
    highSpendZeroLeadCampaigns,
    leadSources: Array.from(sourceMap.values()).sort(
      (a, b) => b.totalLeads - a.totalLeads
    ),
    funnel,
    matches,
    health: {
      ...params.healthInput,
      crmRecordsInRange: totalLeads,
      missingIdentifierCount,
      unmatchedCount: unmatchedLeads,
      ambiguousCount: ambiguousLeads,
    },
  };
}

export function buildUnifiedMarketingCsv(
  summary: UnifiedMarketingSummaryDTO
): string {
  const header = [
    'Campaign',
    'Code',
    'External ID',
    'Status',
    'Impressions',
    'Clicks',
    'Spend (INR)',
    'Google Ads Conversions',
    'CRM Leads',
    'Qualified Leads',
    'Deals Created',
    'Attributed Revenue (INR)',
    'CPL (INR)',
    'CPQL (INR)',
    'Lead-to-Deal (%)',
    'ROAS',
  ];
  const rows = summary.campaigns.map((c) =>
    [
      c.campaignName,
      c.code,
      c.externalCampaignId ?? 'N/A',
      c.status,
      c.impressions,
      c.clicks,
      (c.spendPaise / 100).toFixed(2),
      c.googleAdsConversions,
      c.crmLeads,
      c.qualifiedLeads,
      c.dealsCreated,
      (c.attributedRevenuePaise / 100).toFixed(2),
      c.costPerLeadPaise !== null
        ? (c.costPerLeadPaise / 100).toFixed(2)
        : 'Not available',
      c.costPerQualifiedLeadPaise !== null
        ? (c.costPerQualifiedLeadPaise / 100).toFixed(2)
        : 'Not available',
      c.leadToDealRatePct !== null
        ? c.leadToDealRatePct.toFixed(2)
        : 'Not available',
      c.roas !== null ? `${c.roas.toFixed(2)}x` : 'Not available',
    ]
      .map(csvEscape)
      .join(',')
  );
  return [header.map(csvEscape).join(','), ...rows].join('\r\n');
}
