import type { MarketingCampaignDTO } from '../../types';

export interface GoogleAdsKpiSummary {
  spendPaise: number;
  impressions: number;
  clicks: number;
  conversions: number;
  ctrPct: number;
  avgCpcPaise: number;
  conversionRatePct: number;
  costPerConversionPaise: number;
}

export function computeKpiSummary(rows: {
  spendPaise: number;
  impressions: number;
  clicks: number;
  conversions: number;
}): GoogleAdsKpiSummary {
  const { spendPaise, impressions, clicks, conversions } = rows;
  return {
    spendPaise,
    impressions,
    clicks,
    conversions,
    ctrPct: impressions > 0 ? (clicks / impressions) * 100 : 0,
    avgCpcPaise: clicks > 0 ? Math.round(spendPaise / clicks) : 0,
    conversionRatePct: clicks > 0 ? (conversions / clicks) * 100 : 0,
    costPerConversionPaise: conversions > 0 ? Math.round(spendPaise / conversions) : 0,
  };
}

/**
 * Computes the exact previous equivalent date range for period-over-period comparisons.
 */
export function computePreviousPeriod(
  dateFrom: string,
  dateTo: string
): { from: string; to: string; days: number } | null {
  const startMs = Date.parse(`${dateFrom}T00:00:00Z`);
  const endMs = Date.parse(`${dateTo}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return null;
  }
  const days = Math.round((endMs - startMs) / 86_400_000) + 1;
  const prevEnd = new Date(startMs - 86_400_000);
  const prevStart = new Date(startMs - days * 86_400_000);
  return {
    from: prevStart.toISOString().slice(0, 10),
    to: prevEnd.toISOString().slice(0, 10),
    days,
  };
}

/**
 * Returns percentage change vs previous value, or null when no meaningful baseline exists.
 */
export function computeDeltaPct(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous <= 0) return null;
  return ((current - previous) / previous) * 100;
}

/**
 * Projects month-end spend strictly from recorded daily average (clearly labeled projection).
 */
export function computeMonthEndSpendProjection(params: {
  actualSpendPaise: number;
  recordedDays: number;
  referenceDate?: Date;
}): { dailyAvgPaise: number; projectedMonthEndPaise: number; daysInMonth: number } {
  const ref = params.referenceDate ?? new Date();
  const daysInMonth = new Date(
    Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const dailyAvgPaise =
    params.recordedDays > 0
      ? Math.round(params.actualSpendPaise / params.recordedDays)
      : 0;
  return {
    dailyAvgPaise,
    projectedMonthEndPaise: dailyAvgPaise * daysInMonth,
    daysInMonth,
  };
}

/**
 * Neutralizes Excel / Google Sheets formula injection before RFC 4180 CSV quoting.
 */
export function csvEscape(value: string | number): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export function buildCampaignPerformanceCsv(
  campaigns: MarketingCampaignDTO[]
): string {
  const header = [
    'Campaign Name',
    'Campaign ID',
    'Status',
    'Impressions',
    'Clicks',
    'CTR (%)',
    'Avg CPC (INR)',
    'Spend (INR)',
    'Conversions',
    'Conv Rate (%)',
    'Cost/Conv (INR)',
  ];
  const rows = campaigns.map((c) => {
    const kpi = computeKpiSummary({
      spendPaise: c.actualSpendPaise,
      impressions: c.impressions,
      clicks: c.clicks,
      conversions: c.conversionsCount,
    });
    return [
      c.name,
      c.externalCampaignId || c.code,
      c.status,
      kpi.impressions,
      kpi.clicks,
      kpi.ctrPct.toFixed(2),
      (kpi.avgCpcPaise / 100).toFixed(2),
      (kpi.spendPaise / 100).toFixed(2),
      kpi.conversions,
      kpi.conversionRatePct.toFixed(2),
      (kpi.costPerConversionPaise / 100).toFixed(2),
    ]
      .map(csvEscape)
      .join(',');
  });
  return [header.map(csvEscape).join(','), ...rows].join('\r\n');
}

export function buildDateWiseMetricsCsv(
  points: Array<{
    date: string;
    impressions: number;
    clicks: number;
    spendPaise: number;
    conversions: number;
  }>
): string {
  const header = [
    'Date',
    'Impressions',
    'Clicks',
    'CTR (%)',
    'Avg CPC (INR)',
    'Spend (INR)',
    'Conversions',
    'Conv Rate (%)',
    'Cost/Conv (INR)',
  ];
  const rows = points.map((p) => {
    const kpi = computeKpiSummary(p);
    return [
      p.date,
      kpi.impressions,
      kpi.clicks,
      kpi.ctrPct.toFixed(2),
      (kpi.avgCpcPaise / 100).toFixed(2),
      (kpi.spendPaise / 100).toFixed(2),
      kpi.conversions,
      kpi.conversionRatePct.toFixed(2),
      (kpi.costPerConversionPaise / 100).toFixed(2),
    ]
      .map(csvEscape)
      .join(',');
  });
  return [header.map(csvEscape).join(','), ...rows].join('\r\n');
}
