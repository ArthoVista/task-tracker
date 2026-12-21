import type {
  Ga4AcquisitionRow,
  Ga4EventRow,
  Ga4GeoRow,
  Ga4PagePerfRow,
  Ga4Phase2ReportDTO,
} from './phase2-client';

export interface Ga4InsightDTO {
  id: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  title: string;
  description: string;
  supportingMetrics: string;
  dateRange: string;
  suggestedAction: string;
}

export interface Ga4ExecutiveSummaryDTO {
  totalUsers: number;
  totalSessions: number;
  totalViews: number;
  organicPct: number;
  paidPct: number;
  engagementRatePct: number;
  totalKeyEvents: number;
  bestChannel: string;
  bestLandingPage: string;
  bestCountry: string;
  bestDevice: string;
  biggestConcern: string;
  recommendedNextAction: string;
}

export function computeGa4PctDelta(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous <= 0) return null;
  return ((current - previous) / previous) * 100;
}

export function ga4CsvEscape(value: string | number): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export function generateGa4Insights(data: Ga4Phase2ReportDTO): Ga4InsightDTO[] {
  const insights: Ga4InsightDTO[] = [];
  const dateRange = `${data.dateRange.startDate} to ${data.dateRange.endDate}`;

  const userDelta = computeGa4PctDelta(
    data.overview.activeUsers,
    data.previousOverview.activeUsers
  );
  if (userDelta !== null && Math.abs(userDelta) >= 15) {
    insights.push({
      id: `ga4-users-shift-${dateRange}`,
      severity: userDelta < 0 ? 'HIGH' : 'LOW',
      title:
        userDelta > 0
          ? `Active users grew +${userDelta.toFixed(1)}%`
          : `Active users dropped ${userDelta.toFixed(1)}%`,
      description: 'Active website traffic shifted materially versus the equivalent prior period.',
      supportingMetrics: `${data.previousOverview.activeUsers} → ${data.overview.activeUsers} active users`,
      dateRange,
      suggestedAction:
        userDelta < 0
          ? 'Review Traffic Acquisition and top landing pages to pinpoint which channel declined.'
          : 'Check which channels and pages drove growth and reinforce high-converting journeys.',
    });
  }

  const lowEngPages = data.pages
    .filter((p) => p.views >= 30 && p.engagementRate < 0.35)
    .sort((a, b) => b.views - a.views)
    .slice(0, 2);

  for (const p of lowEngPages) {
    insights.push({
      id: `ga4-low-eng-${p.path}`,
      severity: 'MEDIUM',
      title: `High-traffic, low-engagement page: ${p.path}`,
      description: 'Visitors reach this page frequently but leave without strong engagement.',
      supportingMetrics: `${p.views} views · ${(p.engagementRate * 100).toFixed(1)}% engagement rate`,
      dateRange,
      suggestedAction: 'Audit page load speed, above-the-fold clarity, and call-to-action alignment.',
    });
  }

  const desktop = data.devices.find((d) => d.dimension.toLowerCase() === 'desktop');
  const mobile = data.devices.find((d) => d.dimension.toLowerCase() === 'mobile');
  if (desktop && mobile && desktop.sessions >= 15 && mobile.sessions >= 15) {
    const diff = (desktop.engagementRate - mobile.engagementRate) * 100;
    if (Math.abs(diff) >= 15) {
      const weaker = diff > 0 ? 'Mobile' : 'Desktop';
      insights.push({
        id: `ga4-device-gap-${dateRange}`,
        severity: 'MEDIUM',
        title: `${weaker} engagement trails by ${Math.abs(diff).toFixed(1)} pts`,
        description: 'Engagement rate differs significantly between desktop and mobile visitors.',
        supportingMetrics: `Desktop ${(desktop.engagementRate * 100).toFixed(1)}% vs Mobile ${(mobile.engagementRate * 100).toFixed(1)}%`,
        dateRange,
        suggestedAction: `Inspect ${weaker.toLowerCase()} layout, forms, and Core Web Vitals on arthovista.com.`,
      });
    }
  }

  const hasLeadEvent = data.events.some(
    (e) =>
      e.eventName === 'generate_lead' ||
      e.eventName === 'form_submit' ||
      e.eventName === 'contact_submit'
  );
  if (data.overview.sessions >= 20 && !hasLeadEvent) {
    insights.push({
      id: `ga4-lead-events-missing-${dateRange}`,
      severity: 'HIGH',
      title: 'Lead conversion events not detected in GA4',
      description:
        'No form_submit, generate_lead, or contact_submit events were returned in this window.',
      supportingMetrics: `${data.overview.sessions} sessions · ${data.overview.keyEvents} key events`,
      dateRange,
      suggestedAction:
        'Verify whether lead forms on arthovista.com emit GA4 conversion events (read-only check; no settings changed).',
    });
  }

  const bestAcq = [...data.acquisition]
    .filter((a) => a.sessions >= 10)
    .sort((a, b) => b.engagementRate - a.engagementRate)[0];
  if (bestAcq) {
    insights.push({
      id: `ga4-best-source-${bestAcq.source}-${bestAcq.medium}`,
      severity: 'LOW',
      title: `Highest-engagement source: ${bestAcq.source} / ${bestAcq.medium}`,
      description: 'This acquisition source delivers the strongest visitor engagement rate.',
      supportingMetrics: `${bestAcq.sessions} sessions · ${(bestAcq.engagementRate * 100).toFixed(1)}% engagement`,
      dateRange,
      suggestedAction: 'Prioritize content or campaigns aligned with this engaged audience segment.',
    });
  }

  return insights;
}

export function buildGa4ExecutiveSummary(
  data: Ga4Phase2ReportDTO,
  insights: Ga4InsightDTO[]
): Ga4ExecutiveSummaryDTO {
  const totalAcqSessions = data.acquisition.reduce((s, r) => s + r.sessions, 0);
  const organicSessions = data.acquisition
    .filter((r) => r.channel.toLowerCase().includes('organic search'))
    .reduce((s, r) => s + r.sessions, 0);
  const paidSessions = data.acquisition
    .filter((r) => r.channel.toLowerCase().includes('paid'))
    .reduce((s, r) => s + r.sessions, 0);

  const channelMap = new Map<string, number>();
  for (const r of data.acquisition) {
    channelMap.set(r.channel, (channelMap.get(r.channel) ?? 0) + r.sessions);
  }
  const bestChannelEntry = Array.from(channelMap.entries()).sort((a, b) => b[1] - a[1])[0];

  const bestLp = [...data.landingPages].sort(
    (a, b) => b.keyEvents - a.keyEvents || b.sessions - a.sessions
  )[0];

  const countryMap = new Map<string, number>();
  for (const g of data.geography) {
    countryMap.set(g.country, (countryMap.get(g.country) ?? 0) + g.sessions);
  }
  const bestCountryEntry = Array.from(countryMap.entries()).sort((a, b) => b[1] - a[1])[0];

  const bestDevice = [...data.devices].sort((a, b) => b.sessions - a.sessions)[0];
  const topConcern = insights.find((i) => i.severity === 'HIGH') ?? insights[0];

  return {
    totalUsers: data.overview.totalUsers,
    totalSessions: data.overview.sessions,
    totalViews: data.overview.views,
    organicPct:
      totalAcqSessions > 0 ? Number(((organicSessions / totalAcqSessions) * 100).toFixed(1)) : 0,
    paidPct:
      totalAcqSessions > 0 ? Number(((paidSessions / totalAcqSessions) * 100).toFixed(1)) : 0,
    engagementRatePct: Number((data.overview.engagementRate * 100).toFixed(1)),
    totalKeyEvents: data.overview.keyEvents,
    bestChannel: bestChannelEntry
      ? `${bestChannelEntry[0]} (${bestChannelEntry[1]} sessions)`
      : 'Not available',
    bestLandingPage: bestLp
      ? `${bestLp.path} (${bestLp.sessions} sessions)`
      : 'Not available',
    bestCountry: bestCountryEntry
      ? `${bestCountryEntry[0]} (${bestCountryEntry[1]} sessions)`
      : 'Not available',
    bestDevice: bestDevice
      ? `${bestDevice.dimension} (${bestDevice.sessions} sessions)`
      : 'Not available',
    biggestConcern: topConcern ? topConcern.title : 'No major issues flagged.',
    recommendedNextAction: topConcern
      ? topConcern.suggestedAction
      : 'Continue monitoring acquisition trends and key event tracking.',
  };
}

export function buildGa4PagesCsv(rows: Ga4PagePerfRow[]): string {
  const header = [
    'Path',
    'Title',
    'Views',
    'Active Users',
    'Sessions',
    'Engagement Rate (%)',
    'Avg Engagement Time (s)',
    'Key Events',
    'Key Event Rate (%)',
  ];
  const body = rows.map((r) =>
    [
      r.path,
      r.title,
      r.views,
      r.activeUsers,
      r.sessions,
      (r.engagementRate * 100).toFixed(1),
      r.avgEngagementTimeSeconds.toFixed(1),
      r.keyEvents,
      r.keyEventRate.toFixed(2),
    ]
      .map(ga4CsvEscape)
      .join(',')
  );
  return [header.map(ga4CsvEscape).join(','), ...body].join('\r\n');
}

export function buildGa4AcquisitionCsv(rows: Ga4AcquisitionRow[]): string {
  const header = [
    'Channel',
    'Source',
    'Medium',
    'Campaign',
    'Active Users',
    'Sessions',
    'Engaged Sessions',
    'Engagement Rate (%)',
    'Views',
    'Key Events',
    'Session Key Event Rate (%)',
  ];
  const body = rows.map((r) =>
    [
      r.channel,
      r.source,
      r.medium,
      r.campaign,
      r.activeUsers,
      r.sessions,
      r.engagedSessions,
      (r.engagementRate * 100).toFixed(1),
      r.views,
      r.keyEvents,
      r.sessionKeyEventRate.toFixed(2),
    ]
      .map(ga4CsvEscape)
      .join(',')
  );
  return [header.map(ga4CsvEscape).join(','), ...body].join('\r\n');
}

export function buildGa4EventsCsv(rows: Ga4EventRow[]): string {
  const header = [
    'Event Name',
    'Event Count',
    'Total Users',
    'Events Per User',
    'Key Events',
  ];
  const body = rows.map((r) =>
    [r.eventName, r.eventCount, r.totalUsers, r.eventCountPerUser, r.keyEvents]
      .map(ga4CsvEscape)
      .join(',')
  );
  return [header.map(ga4CsvEscape).join(','), ...body].join('\r\n');
}

export function buildGa4GeoCsv(rows: Ga4GeoRow[]): string {
  const header = [
    'Country',
    'City',
    'Active Users',
    'Sessions',
    'Views',
    'Engagement Rate (%)',
    'Key Events',
  ];
  const body = rows.map((r) =>
    [
      r.country,
      r.city,
      r.activeUsers,
      r.sessions,
      r.views,
      (r.engagementRate * 100).toFixed(1),
      r.keyEvents,
    ]
      .map(ga4CsvEscape)
      .join(',')
  );
  return [header.map(ga4CsvEscape).join(','), ...body].join('\r\n');
}

export function buildGa4ExecutiveCsv(
  summary: Ga4ExecutiveSummaryDTO,
  dateRange: { startDate: string; endDate: string }
): string {
  const header = ['Metric', 'Value'];
  const rows: Array<[string, string | number]> = [
    ['Date From', dateRange.startDate],
    ['Date To', dateRange.endDate],
    ['Total Users', summary.totalUsers],
    ['Total Sessions', summary.totalSessions],
    ['Page Views', summary.totalViews],
    ['Organic Traffic (%)', summary.organicPct],
    ['Paid Traffic (%)', summary.paidPct],
    ['Engagement Rate (%)', summary.engagementRatePct],
    ['Total Key Events', summary.totalKeyEvents],
    ['Best Traffic Channel', summary.bestChannel],
    ['Best Landing Page', summary.bestLandingPage],
    ['Best Country', summary.bestCountry],
    ['Best Device', summary.bestDevice],
    ['Biggest Concern', summary.biggestConcern],
    ['Recommended Action', summary.recommendedNextAction],
  ];
  return [
    header.map(ga4CsvEscape).join(','),
    ...rows.map((r) => r.map(ga4CsvEscape).join(',')),
  ].join('\r\n');
}
