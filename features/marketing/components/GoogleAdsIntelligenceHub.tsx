'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  GitCompare,
  Globe2,
  Lightbulb,
  Megaphone,
  Monitor,
  Printer,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Tablet,
  Tv,
} from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { formatMarketingCurrency } from '../lib/formulas';
import type { MarketingCampaignDTO, MarketingSyncLogDTO } from '../types';
import { computeKpiSummary } from '../lib/google-ads/analytics-math';
import type { GoogleAdsIntelligenceDTO } from '../lib/google-ads/intelligence';
import {
  buildAdPerformanceCsv,
  buildAccountOverviewCsv,
  buildDevicePerformanceCsv,
  buildGeographicPerformanceCsv,
  buildKeywordQualityCsv,
  generateGoogleAdsAlerts,
  generateOptimizationInsights,
  type GoogleAdsAlertDTO,
} from '../lib/google-ads/insights-engine';

type HubTab =
  | 'devices'
  | 'geography'
  | 'ads'
  | 'quality'
  | 'comparison'
  | 'alerts'
  | 'insights';

type QsFilter = 'ALL' | 'HIGH' | 'LOW' | 'MISSING';
type AlertFilter = 'ALL' | 'CRITICAL' | 'WARNING' | 'INFO';

interface Props {
  accountId: string;
  customerId: string;
  isConnected: boolean;
  dateFrom: string;
  dateTo: string;
  currency: string;
  campaigns: MarketingCampaignDTO[];
  currentPeriod: {
    spendPaise: number;
    impressions: number;
    clicks: number;
    conversions: number;
  };
  previousPeriod: {
    spendPaise: number;
    impressions: number;
    clicks: number;
    conversions: number;
  } | null;
  recordedDays: number;
  syncLogs: MarketingSyncLogDTO[];
}

function downloadCsv(content: string, filename: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function deviceIcon(device: string) {
  if (device === 'MOBILE') return <Smartphone className="h-4 w-4 text-[#635BDB]" />;
  if (device === 'DESKTOP') return <Monitor className="h-4 w-4 text-sky-600" />;
  if (device === 'TABLET') return <Tablet className="h-4 w-4 text-emerald-600" />;
  if (device === 'CONNECTED_TV') return <Tv className="h-4 w-4 text-amber-600" />;
  return <BarChart3 className="h-4 w-4 text-slate-500" />;
}

function qualityBadge(val: string | null) {
  if (!val) {
    return <span className="text-[11px] text-slate-400">Not available</span>;
  }
  const upper = val.toUpperCase();
  const cls =
    upper === 'ABOVE_AVERAGE'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200/70'
      : upper === 'AVERAGE'
        ? 'bg-amber-50 text-amber-700 border-amber-200/70'
        : 'bg-rose-50 text-rose-700 border-rose-200/70';
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium ${cls}`}
    >
      {upper.replace(/_/g, ' ')}
    </span>
  );
}

const ALERT_STORAGE_PREFIX = 'av_gads_alert_state_v1_';

export function GoogleAdsIntelligenceHub({
  accountId,
  customerId,
  isConnected,
  dateFrom,
  dateTo,
  currency,
  campaigns,
  currentPeriod,
  previousPeriod,
  recordedDays,
  syncLogs,
}: Props) {
  const [tab, setTab] = useState<HubTab>('devices');
  const [data, setData] = useState<GoogleAdsIntelligenceDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qsFilter, setQsFilter] = useState<QsFilter>('ALL');
  const [geoPage, setGeoPage] = useState(1);
  const [adPage, setAdPage] = useState(1);
  const [kwPage, setKwPage] = useState(1);
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>(() =>
    campaigns.slice(0, 3).map((c) => c.id)
  );
  const [alertFilter, setAlertFilter] = useState<AlertFilter>('ALL');
  const [alertState, setAlertState] = useState<
    Record<string, 'read' | 'resolved'>
  >({});

  const storageKey = `${ALERT_STORAGE_PREFIX}${accountId}`;

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, 'read' | 'resolved'>;
        if (parsed && typeof parsed === 'object') setAlertState(parsed);
      }
    } catch {
      // Ignore storage errors
    }
  }, [storageKey]);

  const updateAlertStatus = (id: string, status: 'read' | 'resolved') => {
    setAlertState((prev) => {
      const next = { ...prev, [id]: status };
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    if (selectedCompareIds.length === 0 && campaigns.length > 0) {
      setSelectedCompareIds(campaigns.slice(0, 3).map((c) => c.id));
    }
  }, [campaigns, selectedCompareIds.length]);

  const loadIntelligence = async (forceRefresh = false) => {
    if (!isConnected || !accountId) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        accountId,
        dateFrom,
        dateTo,
        ...(forceRefresh ? { refresh: '1' } : {}),
      });
      const res = await fetch(`/api/marketing/google-ads/intelligence?${qs}`, {
        cache: 'no-store',
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: GoogleAdsIntelligenceDTO;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.data) {
        setError(json.error || 'Unable to load Google Ads intelligence.');
      } else {
        setData(json.data);
        setGeoPage(1);
        setAdPage(1);
        setKwPage(1);
      }
    } catch {
      setError('Network error while loading Google Ads intelligence.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadIntelligence(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, isConnected, dateFrom, dateTo]);

  const insights = useMemo(
    () =>
      generateOptimizationInsights({
        customerId,
        isConnected,
        dateFrom,
        dateTo,
        currentPeriod,
        previousPeriod,
        campaigns,
        keywords: data?.keywords ?? [],
        recordedDays,
        syncLogs,
      }),
    [
      customerId,
      isConnected,
      dateFrom,
      dateTo,
      currentPeriod,
      previousPeriod,
      campaigns,
      data?.keywords,
      recordedDays,
      syncLogs,
    ]
  );

  const alerts = useMemo(
    () =>
      generateGoogleAdsAlerts({
        customerId,
        isConnected,
        dateFrom,
        dateTo,
        currentPeriod,
        previousPeriod,
        campaigns,
        keywords: data?.keywords ?? [],
        recordedDays,
        syncLogs,
      }),
    [
      customerId,
      isConnected,
      dateFrom,
      dateTo,
      currentPeriod,
      previousPeriod,
      campaigns,
      data?.keywords,
      recordedDays,
      syncLogs,
    ]
  );

  const unreadAlertsCount = useMemo(
    () => alerts.filter((a) => !alertState[a.id]).length,
    [alerts, alertState]
  );

  const filteredAlerts = useMemo(
    () =>
      alertFilter === 'ALL'
        ? alerts
        : alerts.filter((a) => a.severity === alertFilter),
    [alerts, alertFilter]
  );

  const filteredKeywords = useMemo(() => {
    const list = data?.keywords ?? [];
    if (qsFilter === 'HIGH') {
      return list.filter((k) => k.qualityScore !== null && k.qualityScore >= 7);
    }
    if (qsFilter === 'LOW') {
      return list.filter((k) => k.qualityScore !== null && k.qualityScore <= 4);
    }
    if (qsFilter === 'MISSING') {
      return list.filter((k) => k.qualityScore === null);
    }
    return list;
  }, [data?.keywords, qsFilter]);

  const comparedCampaigns = useMemo(
    () => campaigns.filter((c) => selectedCompareIds.includes(c.id)),
    [campaigns, selectedCompareIds]
  );

  const topAd = useMemo(() => {
    const list = data?.ads ?? [];
    if (list.length === 0) return null;
    return [...list].sort(
      (a, b) => b.conversions - a.conversions || b.ctr - a.ctr
    )[0];
  }, [data?.ads]);

  const PAGE_SIZE = 10;
  const geoRows = data?.locations ?? [];
  const geoTotalPages = Math.max(1, Math.ceil(geoRows.length / PAGE_SIZE));
  const pagedGeo = geoRows.slice((geoPage - 1) * PAGE_SIZE, geoPage * PAGE_SIZE);

  const adRows = data?.ads ?? [];
  const adTotalPages = Math.max(1, Math.ceil(adRows.length / PAGE_SIZE));
  const pagedAds = adRows.slice((adPage - 1) * PAGE_SIZE, adPage * PAGE_SIZE);

  const kwTotalPages = Math.max(1, Math.ceil(filteredKeywords.length / PAGE_SIZE));
  const pagedKeywords = filteredKeywords.slice(
    (kwPage - 1) * PAGE_SIZE,
    kwPage * PAGE_SIZE
  );

  const totalDeviceSpend = (data?.devices ?? []).reduce(
    (s, d) => s + d.spendPaise,
    0
  );
  const totalDeviceConv = (data?.devices ?? []).reduce(
    (s, d) => s + d.conversions,
    0
  );

  const TABS: Array<{
    key: HubTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    { key: 'devices', label: 'Devices', icon: <Smartphone className="h-3.5 w-3.5" /> },
    { key: 'geography', label: 'Geography', icon: <Globe2 className="h-3.5 w-3.5" /> },
    { key: 'ads', label: 'Ad Performance', icon: <Megaphone className="h-3.5 w-3.5" /> },
    { key: 'quality', label: 'Quality Score', icon: <Sparkles className="h-3.5 w-3.5" /> },
    { key: 'comparison', label: 'Compare', icon: <GitCompare className="h-3.5 w-3.5" /> },
    {
      key: 'alerts',
      label: 'Alerts',
      icon: <Bell className="h-3.5 w-3.5" />,
      badge: unreadAlertsCount || undefined,
    },
    {
      key: 'insights',
      label: 'Insights',
      icon: <Lightbulb className="h-3.5 w-3.5" />,
      badge: insights.length || undefined,
    },
  ];

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Advanced Intelligence Center
          </h2>
          <p className="text-xs text-slate-500">
            Read-only Google Ads API v26 insights · {dateFrom} to {dateTo}
            {data?.cached ? ' · cached' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const kpi = computeKpiSummary(currentPeriod);
              downloadCsv(
                buildAccountOverviewCsv({
                  customerId,
                  dateFrom,
                  dateTo,
                  kpi,
                  campaignCount: campaigns.length,
                  activeAlertsCount: unreadAlertsCount,
                  insightsCount: insights.length,
                }),
                `google-ads-overview-${dateFrom}-to-${dateTo}.csv`
              );
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Overview CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Printer className="h-3.5 w-3.5" />
            Print / PDF
          </button>
          <button
            type="button"
            onClick={() => void loadIntelligence(true)}
            disabled={loading || !isConnected}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="mt-4 flex flex-wrap gap-1.5 border-b border-slate-200/80 pb-3">
        {TABS.map((t) => {
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                active
                  ? 'bg-[#635BDB] text-white shadow-sm'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              {t.badge ? (
                <span
                  className={`ml-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                    active
                      ? 'bg-white/20 text-white'
                      : t.key === 'alerts'
                        ? 'bg-rose-100 text-rose-700'
                        : 'bg-indigo-100 text-[#635BDB]'
                  }`}
                >
                  {t.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading && !data && tab !== 'comparison' && tab !== 'alerts' && tab !== 'insights' ? (
        <div className="mt-5 space-y-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-12 w-full animate-pulse rounded-xl bg-slate-100"
            />
          ))}
        </div>
      ) : (
        <div className="mt-5">
          {/* DEVICES TAB */}
          {tab === 'devices' && (
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-500">
                  Mobile, Desktop, and Tablet segmentation from Google Ads API v26.
                </p>
                <button
                  type="button"
                  disabled={(data?.devices ?? []).length === 0}
                  onClick={() =>
                    downloadCsv(
                      buildDevicePerformanceCsv(data?.devices ?? []),
                      `google-ads-devices-${dateFrom}-to-${dateTo}.csv`
                    )
                  }
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Download className="h-3 w-3" />
                  Devices CSV
                </button>
              </div>
              {data?.sectionErrors.devices && (
                <p className="text-xs text-amber-700">{data.sectionErrors.devices}</p>
              )}
              {(data?.devices ?? []).length === 0 ? (
                <EmptyState
                  title="No device metrics in this range"
                  description="Device-segmented metrics will appear here once Google Ads records impressions for the selected dates."
                />
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="rounded-xl border border-slate-200/70 bg-slate-50/40 p-4 space-y-3">
                      <h3 className="text-xs font-semibold text-slate-800">
                        Spend Distribution by Device
                      </h3>
                      {(data?.devices ?? []).map((d) => {
                        const pct =
                          totalDeviceSpend > 0
                            ? (d.spendPaise / totalDeviceSpend) * 100
                            : 0;
                        return (
                          <div key={d.device} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="flex items-center gap-1.5 font-medium text-slate-700">
                                {deviceIcon(d.device)}
                                {d.device.replace(/_/g, ' ')}
                              </span>
                              <span className="tabular-nums text-slate-600">
                                {formatMarketingCurrency(d.spendPaise, currency)} ({pct.toFixed(1)}%)
                              </span>
                            </div>
                            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200/70">
                              <div
                                className="h-full rounded-full bg-[#635BDB] transition-all"
                                style={{ width: `${Math.max(2, pct)}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="rounded-xl border border-slate-200/70 bg-slate-50/40 p-4 space-y-3">
                      <h3 className="text-xs font-semibold text-slate-800">
                        Conversion Distribution by Device
                      </h3>
                      {(data?.devices ?? []).map((d) => {
                        const pct =
                          totalDeviceConv > 0
                            ? (d.conversions / totalDeviceConv) * 100
                            : 0;
                        return (
                          <div key={d.device} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="flex items-center gap-1.5 font-medium text-slate-700">
                                {deviceIcon(d.device)}
                                {d.device.replace(/_/g, ' ')}
                              </span>
                              <span className="tabular-nums text-slate-600">
                                {d.conversions} conv ({pct.toFixed(1)}%)
                              </span>
                            </div>
                            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200/70">
                              <div
                                className="h-full rounded-full bg-emerald-500 transition-all"
                                style={{ width: `${totalDeviceConv > 0 ? Math.max(2, pct) : 0}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                        <tr>
                          <th className="px-3 py-2 text-left">Rank / Device</th>
                          <th className="px-3 py-2 text-right">Impressions</th>
                          <th className="px-3 py-2 text-right">Clicks</th>
                          <th className="px-3 py-2 text-right">CTR</th>
                          <th className="px-3 py-2 text-right">Avg. CPC</th>
                          <th className="px-3 py-2 text-right">Spend</th>
                          <th className="px-3 py-2 text-right">Conversions</th>
                          <th className="px-3 py-2 text-right">Conv. Rate</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {(data?.devices ?? []).map((d, i) => {
                          const k = computeKpiSummary(d);
                          return (
                            <tr key={d.device}>
                              <td className="px-3 py-2.5 font-medium text-slate-800">
                                <span className="mr-2 text-slate-400">#{i + 1}</span>
                                {d.device.replace(/_/g, ' ')}
                              </td>
                              <td className="px-3 py-2.5 text-right">{k.impressions.toLocaleString('en-IN')}</td>
                              <td className="px-3 py-2.5 text-right">{k.clicks.toLocaleString('en-IN')}</td>
                              <td className="px-3 py-2.5 text-right">{k.ctrPct.toFixed(2)}%</td>
                              <td className="px-3 py-2.5 text-right">{formatMarketingCurrency(k.avgCpcPaise, currency)}</td>
                              <td className="px-3 py-2.5 text-right font-semibold">{formatMarketingCurrency(k.spendPaise, currency)}</td>
                              <td className="px-3 py-2.5 text-right">{k.conversions}</td>
                              <td className="px-3 py-2.5 text-right">{k.conversionRatePct.toFixed(2)}%</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* GEOGRAPHY TAB */}
          {tab === 'geography' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-500">
                  Country-level location data from Google Ads `geographic_view`. State/city drilldown is shown only when exposed by the API.
                </p>
                <button
                  type="button"
                  disabled={geoRows.length === 0}
                  onClick={() =>
                    downloadCsv(
                      buildGeographicPerformanceCsv(geoRows),
                      `google-ads-geo-${dateFrom}-to-${dateTo}.csv`
                    )
                  }
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Download className="h-3 w-3" />
                  Geo CSV
                </button>
              </div>
              {data?.sectionErrors.locations && (
                <p className="text-xs text-amber-700">{data.sectionErrors.locations}</p>
              )}
              {geoRows.length === 0 ? (
                <EmptyState
                  title="No geographic data available"
                  description="No location-segmented impressions were returned for the selected date range."
                />
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/40 p-3.5 text-xs">
                      <div className="font-semibold text-emerald-900">Top-Performing Location</div>
                      {(() => {
                        const best = [...geoRows].sort(
                          (a, b) => b.conversions - a.conversions || b.clicks - a.clicks
                        )[0];
                        return (
                          <div className="mt-1 text-emerald-800">
                            <span className="font-medium">{best.countryName}</span> · {best.conversions} conv · {best.clicks} clicks · {formatMarketingCurrency(best.spendPaise, currency)}
                          </div>
                        );
                      })()}
                    </div>
                    <div className="rounded-xl border border-amber-200/70 bg-amber-50/40 p-3.5 text-xs">
                      <div className="font-semibold text-amber-900">Highest Spend / Low Return</div>
                      {(() => {
                        const low = [...geoRows].sort(
                          (a, b) => a.conversions - b.conversions || b.spendPaise - a.spendPaise
                        )[0];
                        return (
                          <div className="mt-1 text-amber-800">
                            <span className="font-medium">{low.countryName}</span> · {low.conversions} conv · {formatMarketingCurrency(low.spendPaise, currency)}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                        <tr>
                          <th className="px-3 py-2 text-left">Location</th>
                          <th className="px-3 py-2 text-left">Campaign</th>
                          <th className="px-3 py-2 text-right">Impressions</th>
                          <th className="px-3 py-2 text-right">Clicks</th>
                          <th className="px-3 py-2 text-right">CTR</th>
                          <th className="px-3 py-2 text-right">Avg. CPC</th>
                          <th className="px-3 py-2 text-right">Spend</th>
                          <th className="px-3 py-2 text-right">Conversions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {pagedGeo.map((g, idx) => {
                          const k = computeKpiSummary(g);
                          return (
                            <tr key={`${g.countryCriterionId}-${g.campaignName}-${idx}`}>
                              <td className="px-3 py-2.5 font-medium text-slate-800">
                                {g.countryName}
                                <span className="ml-1.5 text-[10px] text-slate-400">
                                  ({g.locationType.replace(/_/g, ' ').toLowerCase()})
                                </span>
                              </td>
                              <td className="px-3 py-2.5 text-slate-600">{g.campaignName}</td>
                              <td className="px-3 py-2.5 text-right">{k.impressions.toLocaleString('en-IN')}</td>
                              <td className="px-3 py-2.5 text-right">{k.clicks.toLocaleString('en-IN')}</td>
                              <td className="px-3 py-2.5 text-right">{k.ctrPct.toFixed(2)}%</td>
                              <td className="px-3 py-2.5 text-right">{formatMarketingCurrency(k.avgCpcPaise, currency)}</td>
                              <td className="px-3 py-2.5 text-right font-semibold">{formatMarketingCurrency(k.spendPaise, currency)}</td>
                              <td className="px-3 py-2.5 text-right">{k.conversions}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <PaginationBar page={geoPage} totalPages={geoTotalPages} onChange={setGeoPage} />
                </>
              )}
            </div>
          )}

          {/* AD PERFORMANCE TAB */}
          {tab === 'ads' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-500">
                  Individual ad performance with creative headline/description previews where provided by the API.
                </p>
                <button
                  type="button"
                  disabled={adRows.length === 0}
                  onClick={() =>
                    downloadCsv(
                      buildAdPerformanceCsv(adRows),
                      `google-ads-ads-${dateFrom}-to-${dateTo}.csv`
                    )
                  }
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Download className="h-3 w-3" />
                  Ads CSV
                </button>
              </div>
              {data?.sectionErrors.ads && (
                <p className="text-xs text-amber-700">{data.sectionErrors.ads}</p>
              )}
              {adRows.length === 0 ? (
                <EmptyState
                  title="No ads returned for this period"
                  description="Active or paused ads with activity in the selected window will appear here."
                />
              ) : (
                <>
                  {topAd && (
                    <div className="rounded-xl border border-indigo-200/70 bg-indigo-50/40 p-4 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-indigo-900">
                          Top Performing Ad: {topAd.name}
                        </span>
                        <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-indigo-700 border border-indigo-200/70">
                          {topAd.conversions} conv · {(topAd.ctr * 100).toFixed(2)}% CTR
                        </span>
                      </div>
                      {topAd.headlines.length > 0 && (
                        <p className="mt-1.5 text-slate-700">
                          {topAd.headlines.slice(0, 3).join(' | ')}
                        </p>
                      )}
                      {topAd.descriptions[0] && (
                        <p className="mt-0.5 text-slate-500">{topAd.descriptions[0]}</p>
                      )}
                    </div>
                  )}
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                        <tr>
                          <th className="px-3 py-2 text-left">Ad / Preview</th>
                          <th className="px-3 py-2 text-left">Campaign / Group</th>
                          <th className="px-3 py-2 text-left">Status</th>
                          <th className="px-3 py-2 text-right">Impressions</th>
                          <th className="px-3 py-2 text-right">Clicks</th>
                          <th className="px-3 py-2 text-right">CTR</th>
                          <th className="px-3 py-2 text-right">Avg. CPC</th>
                          <th className="px-3 py-2 text-right">Spend</th>
                          <th className="px-3 py-2 text-right">Conv.</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {pagedAds.map((a) => {
                          const k = computeKpiSummary(a);
                          return (
                            <tr key={`${a.id}-${a.adGroupName}`}>
                              <td className="px-3 py-2.5 max-w-[260px]">
                                <div className="font-medium text-slate-800 truncate">{a.name}</div>
                                <div className="font-mono text-[10px] text-slate-400">
                                  ID: {a.id} · {a.type.replace(/_/g, ' ')}
                                </div>
                                {a.headlines.length > 0 && (
                                  <div className="mt-1 text-[10px] text-indigo-700 truncate">
                                    {a.headlines.slice(0, 2).join(' · ')}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-slate-600">
                                <div>{a.campaignName}</div>
                                <div className="text-[10px] text-slate-400">{a.adGroupName}</div>
                              </td>
                              <td className="px-3 py-2.5">
                                <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-700">
                                  {a.status}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 text-right">{k.impressions.toLocaleString('en-IN')}</td>
                              <td className="px-3 py-2.5 text-right">{k.clicks.toLocaleString('en-IN')}</td>
                              <td className="px-3 py-2.5 text-right">{(a.ctr * 100).toFixed(2)}%</td>
                              <td className="px-3 py-2.5 text-right">{formatMarketingCurrency(k.avgCpcPaise, currency)}</td>
                              <td className="px-3 py-2.5 text-right font-semibold">{formatMarketingCurrency(k.spendPaise, currency)}</td>
                              <td className="px-3 py-2.5 text-right">{k.conversions}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <PaginationBar page={adPage} totalPages={adTotalPages} onChange={setAdPage} />
                </>
              )}
            </div>
          )}

          {/* QUALITY SCORE TAB */}
          {tab === 'quality' && (
            <div className="space-y-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { key: 'ALL', label: 'All Keywords' },
                      { key: 'HIGH', label: 'High QS (7–10)' },
                      { key: 'LOW', label: 'Low QS (1–4)' },
                      { key: 'MISSING', label: 'Missing QS' },
                    ] as Array<{ key: QsFilter; label: string }>
                  ).map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => {
                        setQsFilter(f.key);
                        setKwPage(1);
                      }}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                        qsFilter === f.key
                          ? 'border-[#635BDB] bg-indigo-50 text-[#635BDB]'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={filteredKeywords.length === 0}
                  onClick={() =>
                    downloadCsv(
                      buildKeywordQualityCsv(filteredKeywords),
                      `google-ads-keywords-qs-${dateFrom}-to-${dateTo}.csv`
                    )
                  }
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Download className="h-3 w-3" />
                  Keywords CSV
                </button>
              </div>
              {data?.sectionErrors.keywords && (
                <p className="text-xs text-amber-700">{data.sectionErrors.keywords}</p>
              )}
              {filteredKeywords.length === 0 ? (
                <EmptyState
                  title="No keywords match this Quality Score filter"
                  description="Google Ads only populates Quality Score once keywords accumulate sufficient search auction history."
                />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                        <tr>
                          <th className="px-3 py-2 text-left">Keyword</th>
                          <th className="px-3 py-2 text-center">QS</th>
                          <th className="px-3 py-2 text-left">Expected CTR</th>
                          <th className="px-3 py-2 text-left">Ad Relevance</th>
                          <th className="px-3 py-2 text-left">Landing Page</th>
                          <th className="px-3 py-2 text-right">Search Impr. Share</th>
                          <th className="px-3 py-2 text-right">Clicks / Conv.</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {pagedKeywords.map((kw, idx) => (
                          <tr key={`${kw.criterionId}-${kw.text}-${idx}`}>
                            <td className="px-3 py-2.5">
                              <div className="font-medium text-slate-800">{kw.text}</div>
                              <div className="text-[10px] text-slate-400">
                                {kw.matchType} · {kw.status} · {kw.campaignName}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              {kw.qualityScore !== null ? (
                                <span
                                  className={`inline-flex h-6 w-8 items-center justify-center rounded-md text-xs font-semibold ${
                                    kw.qualityScore >= 7
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : kw.qualityScore <= 4
                                        ? 'bg-rose-50 text-rose-700'
                                        : 'bg-amber-50 text-amber-700'
                                  }`}
                                >
                                  {kw.qualityScore}
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-400">N/A</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5">{qualityBadge(kw.expectedCtr)}</td>
                            <td className="px-3 py-2.5">{qualityBadge(kw.adRelevance)}</td>
                            <td className="px-3 py-2.5">{qualityBadge(kw.landingPageExperience)}</td>
                            <td className="px-3 py-2.5 text-right text-slate-600">
                              {kw.searchImpressionShare !== null
                                ? `${(kw.searchImpressionShare * 100).toFixed(1)}%`
                                : 'Not available'}
                            </td>
                            <td className="px-3 py-2.5 text-right text-slate-700">
                              {kw.clicks} / {kw.conversions}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <PaginationBar page={kwPage} totalPages={kwTotalPages} onChange={setKwPage} />
                </>
              )}
            </div>
          )}

          {/* CAMPAIGN COMPARISON TAB */}
          {tab === 'comparison' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-500">
                Select two or more campaigns to compare side-by-side metrics across the selected date window.
              </p>
              <div className="flex flex-wrap gap-2">
                {campaigns.map((c) => {
                  const checked = selectedCompareIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        setSelectedCompareIds((prev) =>
                          prev.includes(c.id)
                            ? prev.filter((id) => id !== c.id)
                            : [...prev, c.id]
                        )
                      }
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        checked
                          ? 'border-[#635BDB] bg-indigo-50 text-[#635BDB]'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {c.name}
                    </button>
                  );
                })}
              </div>
              {comparedCampaigns.length < 2 ? (
                <EmptyState
                  title="Select at least 2 campaigns"
                  description="Choose campaigns above to render a side-by-side performance comparison."
                />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                        <tr>
                          <th className="px-3 py-2 text-left">Campaign</th>
                          <th className="px-3 py-2 text-right">Spend</th>
                          <th className="px-3 py-2 text-right">Impressions</th>
                          <th className="px-3 py-2 text-right">Clicks</th>
                          <th className="px-3 py-2 text-right">CTR</th>
                          <th className="px-3 py-2 text-right">Avg. CPC</th>
                          <th className="px-3 py-2 text-right">Conversions</th>
                          <th className="px-3 py-2 text-right">Conv. Rate</th>
                          <th className="px-3 py-2 text-right">Cost / Conv.</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {comparedCampaigns.map((c) => {
                          const k = computeKpiSummary({
                            spendPaise: c.actualSpendPaise,
                            impressions: c.impressions,
                            clicks: c.clicks,
                            conversions: c.conversionsCount,
                          });
                          return (
                            <tr key={c.id}>
                              <td className="px-3 py-2.5 font-medium text-slate-800">{c.name}</td>
                              <td className="px-3 py-2.5 text-right font-semibold">{formatMarketingCurrency(k.spendPaise, c.currency)}</td>
                              <td className="px-3 py-2.5 text-right">{k.impressions.toLocaleString('en-IN')}</td>
                              <td className="px-3 py-2.5 text-right">{k.clicks.toLocaleString('en-IN')}</td>
                              <td className="px-3 py-2.5 text-right">{k.ctrPct.toFixed(2)}%</td>
                              <td className="px-3 py-2.5 text-right">{formatMarketingCurrency(k.avgCpcPaise, c.currency)}</td>
                              <td className="px-3 py-2.5 text-right">{k.conversions}</td>
                              <td className="px-3 py-2.5 text-right">{k.conversionRatePct.toFixed(2)}%</td>
                              <td className="px-3 py-2.5 text-right">
                                {k.conversions > 0
                                  ? formatMarketingCurrency(k.costPerConversionPaise, c.currency)
                                  : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="rounded-xl border border-slate-200/70 bg-slate-50/40 p-4 space-y-3">
                    <h3 className="text-xs font-semibold text-slate-800">
                      Visual Spend & Conversion Comparison
                    </h3>
                    {(() => {
                      const maxSpend = Math.max(
                        1,
                        ...comparedCampaigns.map((c) => c.actualSpendPaise)
                      );
                      return comparedCampaigns.map((c) => (
                        <div key={c.id} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-700 truncate pr-4">
                              {c.name}
                            </span>
                            <span className="tabular-nums text-slate-600 shrink-0">
                              {formatMarketingCurrency(c.actualSpendPaise, c.currency)} · {c.conversionsCount} conv
                            </span>
                          </div>
                          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200/70">
                            <div
                              className="h-full rounded-full bg-[#635BDB]"
                              style={{
                                width: `${Math.max(2, (c.actualSpendPaise / maxSpend) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                      ));
                    })()}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ALERTS CENTER TAB */}
          {tab === 'alerts' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['ALL', 'CRITICAL', 'WARNING', 'INFO'] as AlertFilter[]).map(
                    (f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setAlertFilter(f)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                          alertFilter === f
                            ? 'border-[#635BDB] bg-indigo-50 text-[#635BDB]'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {f}
                      </button>
                    )
                  )}
                </div>
                <span className="text-[11px] text-slate-500">
                  {unreadAlertsCount} unread · deduplicated by event key
                </span>
              </div>

              {filteredAlerts.length === 0 ? (
                <EmptyState
                  title="All clear — no active alerts"
                  description="No threshold anomalies, OAuth issues, or sync failures were detected for the selected period."
                />
              ) : (
                <div className="space-y-2.5">
                  {filteredAlerts.map((alert: GoogleAdsAlertDTO) => {
                    const status = alertState[alert.id];
                    const badgeCls =
                      alert.severity === 'CRITICAL'
                        ? 'bg-rose-50 text-rose-700 border-rose-200/70'
                        : alert.severity === 'WARNING'
                          ? 'bg-amber-50 text-amber-700 border-amber-200/70'
                          : 'bg-sky-50 text-sky-700 border-sky-200/70';
                    return (
                      <div
                        key={alert.id}
                        className={`rounded-xl border p-4 transition ${
                          status === 'resolved'
                            ? 'border-slate-200/60 bg-slate-50/50 opacity-65'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <ShieldAlert className="h-4 w-4 text-slate-500" />
                              <span className="text-xs font-semibold text-slate-900">
                                {alert.title}
                              </span>
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${badgeCls}`}
                              >
                                {alert.severity}
                              </span>
                              <span className="text-[10px] text-slate-400">
                                {alert.reference}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600">{alert.description}</p>
                            <p className="text-[11px] text-slate-500">
                              <span className="font-medium text-slate-700">Action:</span>{' '}
                              {alert.recommendedAction}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {status !== 'read' && status !== 'resolved' && (
                              <button
                                type="button"
                                onClick={() => updateAlertStatus(alert.id, 'read')}
                                className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                              >
                                Mark Read
                              </button>
                            )}
                            {status !== 'resolved' ? (
                              <button
                                type="button"
                                onClick={() => updateAlertStatus(alert.id, 'resolved')}
                                className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100"
                              >
                                <CheckCheck className="h-3 w-3" />
                                Resolve
                              </button>
                            ) : (
                              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                                Resolved
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* OPTIMIZATION INSIGHTS TAB */}
          {tab === 'insights' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-500">
                Advisory, read-only recommendations computed strictly from real synchronized metrics. No campaigns, bids, or budgets are modified automatically.
              </p>
              {insights.length === 0 ? (
                <EmptyState
                  title="No optimization issues flagged"
                  description="Synchronized campaign and keyword metrics are currently within healthy thresholds for the selected window."
                />
              ) : (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {insights.map((ins) => (
                    <div
                      key={ins.id}
                      className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-4 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Lightbulb className="h-4 w-4 shrink-0 text-[#635BDB]" />
                          <h3 className="text-xs font-semibold text-slate-900">
                            {ins.title}
                          </h3>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium shrink-0 ${
                            ins.confidence === 'HIGH'
                              ? 'bg-emerald-50 text-emerald-700'
                              : ins.confidence === 'MEDIUM'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {ins.confidence} confidence
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">{ins.issue}</p>
                      <p className="rounded-lg border border-slate-200/70 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-700">
                        {ins.supportingMetrics}
                      </p>
                      <p className="text-[11px] text-slate-600">
                        <span className="font-semibold text-slate-800">Suggested:</span>{' '}
                        {ins.suggestedAction}
                      </p>
                      {ins.estimatedImpact && (
                        <p className="text-[11px] font-medium text-[#635BDB]">
                          Est. impact: {ins.estimatedImpact}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function PaginationBar({
  page,
  totalPages,
  onChange,
}: {
  page: number;
  totalPages: number;
  onChange: (next: number) => void;
}) {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-end gap-2 pt-2 text-xs text-slate-600">
      <button
        type="button"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
        className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 px-2 disabled:opacity-40"
      >
        <ChevronLeft className="h-3.5 w-3.5" />
        Prev
      </button>
      <span className="tabular-nums">
        Page {page} of {totalPages}
      </span>
      <button
        type="button"
        disabled={page >= totalPages}
        onClick={() => onChange(page + 1)}
        className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 px-2 disabled:opacity-40"
      >
        Next
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
