'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  GitBranch,
  Info,
  Lightbulb,
  RefreshCw,
  ShieldAlert,
  Target,
  TrendingUp,
} from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { formatMarketingCurrency } from '../lib/formulas';
import { computeKpiSummary } from '../lib/google-ads/analytics-math';
import type { GoogleAdsPhase4DTO } from '../lib/google-ads/phase4-conversion-intelligence';
import {
  aggregateLeadAttribution,
  buildConversionActionsCsv,
  buildConversionReportCsv,
  buildExecutiveConversionReport,
  computeRoas,
  evaluateTrackingHealth,
  generatePhase4Insights,
} from '../lib/google-ads/phase4-engine';

type Phase4Tab =
  | 'overview'
  | 'actions'
  | 'attribution'
  | 'health'
  | 'crm'
  | 'insights';

interface Props {
  accountId: string;
  customerId: string;
  isConnected: boolean;
  dateFrom: string;
  dateTo: string;
  currency: string;
  previousConversions: number | null;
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

export function GoogleAdsPhase4Panel({
  accountId,
  isConnected,
  dateFrom,
  dateTo,
  currency,
  previousConversions,
}: Props) {
  const [tab, setTab] = useState<Phase4Tab>('overview');
  const [data, setData] = useState<GoogleAdsPhase4DTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [campaignFilter, setCampaignFilter] = useState('ALL');
  const [deviceFilter, setDeviceFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [selectedActionId, setSelectedActionId] = useState<string | null>(null);

  const loadPhase4 = async (forceRefresh = false) => {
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
      const res = await fetch(`/api/marketing/google-ads/phase4?${qs}`, {
        cache: 'no-store',
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: GoogleAdsPhase4DTO;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.data) {
        setError(json.error || 'Unable to load conversion intelligence.');
      } else {
        setData(json.data);
      }
    } catch {
      setError('Network error while loading Phase 4 conversion intelligence.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPhase4(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, isConnected, dateFrom, dateTo]);

  const campaignList = useMemo(
    () => data?.campaignConversions ?? [],
    [data?.campaignConversions]
  );

  const filteredCampaigns = useMemo(
    () =>
      campaignFilter === 'ALL'
        ? campaignList
        : campaignList.filter((c) => c.campaignId === campaignFilter),
    [campaignList, campaignFilter]
  );

  const filteredActionPerf = useMemo(
    () =>
      (data?.actionPerformance ?? []).filter(
        (p) =>
          (campaignFilter === 'ALL' || p.campaignId === campaignFilter) &&
          (deviceFilter === 'ALL' || p.device === deviceFilter) &&
          (categoryFilter === 'ALL' || p.category === categoryFilter)
      ),
    [data?.actionPerformance, campaignFilter, deviceFilter, categoryFilter]
  );

  const trackingWarnings = useMemo(
    () =>
      evaluateTrackingHealth({
        dateFrom,
        dateTo,
        conversionActions: data?.conversionActions ?? [],
        actionPerformance: filteredActionPerf,
        campaignConversions: filteredCampaigns,
        previousConversions,
      }),
    [
      dateFrom,
      dateTo,
      data?.conversionActions,
      filteredActionPerf,
      filteredCampaigns,
      previousConversions,
    ]
  );

  const leadBreakdown = useMemo(
    () => aggregateLeadAttribution(data?.attributionLeads ?? []),
    [data?.attributionLeads]
  );

  const report = useMemo(
    () =>
      buildExecutiveConversionReport({
        campaignConversions: filteredCampaigns,
        trackingWarnings,
        leads: data?.attributionLeads ?? [],
      }),
    [filteredCampaigns, trackingWarnings, data?.attributionLeads]
  );

  const insights = useMemo(
    () =>
      generatePhase4Insights({
        dateFrom,
        dateTo,
        campaignConversions: filteredCampaigns,
        trackingWarnings,
        leads: data?.attributionLeads ?? [],
      }),
    [dateFrom, dateTo, filteredCampaigns, trackingWarnings, data?.attributionLeads]
  );

  const categories = useMemo(
    () =>
      Array.from(
        new Set((data?.conversionActions ?? []).map((a) => a.category))
      ).sort(),
    [data?.conversionActions]
  );

  const devices = useMemo(
    () =>
      Array.from(
        new Set((data?.actionPerformance ?? []).map((p) => p.device))
      ).sort(),
    [data?.actionPerformance]
  );

  const selectedAction = useMemo(
    () =>
      (data?.conversionActions ?? []).find((a) => a.id === selectedActionId) ??
      null,
    [data?.conversionActions, selectedActionId]
  );

  const cplPaise =
    leadBreakdown.matchedLeads > 0
      ? Math.round(report.totalSpendPaise / leadBreakdown.matchedLeads)
      : null;

  const maxDailyConv = Math.max(
    1,
    ...(data?.dailyTrend ?? []).map((d) => d.conversions)
  );

  const TABS: Array<{
    key: Phase4Tab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    { key: 'overview', label: 'Conversions & Report', icon: <Target className="h-3.5 w-3.5" /> },
    { key: 'actions', label: 'Conversion Actions', icon: <Activity className="h-3.5 w-3.5" /> },
    { key: 'attribution', label: 'Campaign Attribution', icon: <GitBranch className="h-3.5 w-3.5" /> },
    {
      key: 'health',
      label: 'Tracking Health',
      icon: <ShieldAlert className="h-3.5 w-3.5" />,
      badge: trackingWarnings.length || undefined,
    },
    { key: 'crm', label: 'CRM Readiness', icon: <Database className="h-3.5 w-3.5" /> },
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
            Conversion Intelligence & Attribution Analytics
          </h2>
          <p className="text-xs text-slate-500">
            Phase 4 read-only attribution · {dateFrom} to {dateTo}
            {data?.cached ? ' · cached' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={filteredCampaigns.length === 0}
            onClick={() =>
              downloadCsv(
                buildConversionReportCsv({
                  dateFrom,
                  dateTo,
                  report,
                  campaigns: filteredCampaigns,
                }),
                `google-ads-conversions-${dateFrom}-to-${dateTo}.csv`
              )
            }
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Conversion CSV
          </button>
          <button
            type="button"
            onClick={() => void loadPhase4(true)}
            disabled={loading || !isConnected}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <select
          value={campaignFilter}
          onChange={(e) => setCampaignFilter(e.target.value)}
          className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
        >
          <option value="ALL">All Campaigns</option>
          {campaignList.map((c) => (
            <option key={c.campaignId} value={c.campaignId}>
              {c.campaignName}
            </option>
          ))}
        </select>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
        >
          <option value="ALL">All Categories</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
        <select
          value={deviceFilter}
          onChange={(e) => setDeviceFilter(e.target.value)}
          className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
        >
          <option value="ALL">All Devices</option>
          {devices.map((d) => (
            <option key={d} value={d}>
              {d.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
      </div>

      {/* Tabs */}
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
                      : 'bg-amber-100 text-amber-800'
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

      <div className="mt-5">
        {/* OVERVIEW & EXECUTIVE REPORT */}
        {tab === 'overview' && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                { label: 'Total Conversions', value: report.totalConversions.toLocaleString('en-IN') },
                {
                  label: 'Conversion Value',
                  value:
                    report.totalConversionValue !== null
                      ? `₹${report.totalConversionValue.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
                      : 'Not available',
                },
                { label: 'Conversion Rate', value: `${report.overallConversionRatePct.toFixed(2)}%` },
                {
                  label: 'Cost Per Conversion',
                  value:
                    report.avgCostPerConversionPaise !== null
                      ? formatMarketingCurrency(report.avgCostPerConversionPaise, currency)
                      : 'Not available',
                },
                {
                  label: 'Cost Per Lead (Matched)',
                  value:
                    cplPaise !== null
                      ? formatMarketingCurrency(cplPaise, currency)
                      : 'Not available',
                },
                {
                  label: 'ROAS (Verified Value)',
                  value: report.roas !== null ? `${report.roas.toFixed(2)}x` : 'Not available',
                },
                {
                  label: 'Total Spend',
                  value: formatMarketingCurrency(report.totalSpendPaise, currency),
                },
                {
                  label: 'CRM Coverage',
                  value:
                    leadBreakdown.totalLeads > 0
                      ? `${leadBreakdown.matchedLeads}/${leadBreakdown.totalLeads} matched`
                      : '0 synced',
                },
              ].map((card) => (
                <div
                  key={card.label}
                  className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-3.5"
                >
                  <div className="text-[11px] font-medium text-slate-500">
                    {card.label}
                  </div>
                  <div className="mt-1 text-base font-semibold tabular-nums text-slate-900">
                    {card.value}
                  </div>
                </div>
              ))}
            </div>

            {/* Daily Conversion Trend */}
            <div className="rounded-xl border border-slate-200/70 bg-slate-50/30 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <TrendingUp className="h-4 w-4 text-[#635BDB]" />
                Daily Conversion Trend
              </div>
              {(data?.dailyTrend ?? []).length === 0 ? (
                <p className="py-5 text-center text-xs text-slate-500">
                  No daily conversion records returned for this range.
                </p>
              ) : (
                <div className="mt-3 flex items-end gap-1.5 overflow-x-auto pb-1">
                  {data?.dailyTrend.map((d) => (
                    <div
                      key={d.date}
                      className="flex min-w-[36px] flex-1 flex-col items-center gap-1"
                      title={`${d.date}: ${d.conversions} conv · ${d.clicks} clicks · ${formatMarketingCurrency(d.spendPaise, currency)}`}
                    >
                      <span className="text-[10px] tabular-nums text-slate-500">
                        {d.conversions}
                      </span>
                      <div className="flex h-24 w-full items-end rounded-md bg-slate-200/60 p-0.5">
                        <div
                          className="w-full rounded-sm bg-emerald-500"
                          style={{
                            height: `${d.conversions > 0 ? Math.max(8, (d.conversions / maxDailyConv) * 100) : 2}%`,
                          }}
                        />
                      </div>
                      <span className="text-[9px] text-slate-500">{d.date.slice(5)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Executive Conversion Report */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {[
                { label: 'Best Conversion Campaign', value: report.bestConversionCampaign },
                { label: 'Worst Performing Campaign', value: report.worstPerformingCampaign },
                { label: 'Tracking Health', value: report.trackingHealthSummary },
                { label: 'CRM Attribution Coverage', value: report.crmAttributionCoverage },
                { label: 'Main Business Concern', value: report.mainBusinessConcern },
                { label: 'Recommended Next Action', value: report.recommendedNextAction },
              ].map((item) => (
                <div
                  key={item.label}
                  className="rounded-xl border border-slate-200/80 bg-white p-3.5 text-xs"
                >
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    {item.label}
                  </div>
                  <p className="mt-1 text-slate-800">{item.value}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* CONVERSION ACTIONS */}
        {tab === 'actions' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-xs text-slate-500">
                Click any conversion action row to inspect configuration details.
              </p>
              <button
                type="button"
                disabled={(data?.conversionActions ?? []).length === 0}
                onClick={() =>
                  downloadCsv(
                    buildConversionActionsCsv(
                      data?.conversionActions ?? [],
                      filteredActionPerf
                    ),
                    `google-ads-conversion-actions-${dateFrom}-to-${dateTo}.csv`
                  )
                }
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Download className="h-3 w-3" />
                Actions CSV
              </button>
            </div>
            {(data?.conversionActions ?? []).length === 0 ? (
              <EmptyState
                title="No conversion actions returned"
                description="No conversion actions were returned by Google Ads API v26."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                    <tr>
                      <th className="px-3 py-2 text-left">Action</th>
                      <th className="px-3 py-2 text-left">Category</th>
                      <th className="px-3 py-2 text-left">Status</th>
                      <th className="px-3 py-2 text-left">Model</th>
                      <th className="px-3 py-2 text-right">Lookback</th>
                      <th className="px-3 py-2 text-right">Conv.</th>
                      <th className="px-3 py-2 text-right">Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {data?.conversionActions.map((a) => {
                      const matched = filteredActionPerf.filter(
                        (p) => p.conversionActionId === a.id
                      );
                      const conv = matched.reduce((s, m) => s + m.conversions, 0);
                      const val = matched.reduce((s, m) => s + m.conversionValue, 0);
                      return (
                        <tr
                          key={a.id}
                          onClick={() =>
                            setSelectedActionId(selectedActionId === a.id ? null : a.id)
                          }
                          className="cursor-pointer hover:bg-indigo-50/40"
                        >
                          <td className="px-3 py-2.5 font-medium text-slate-800">
                            {a.name}
                            {a.primaryForGoal && (
                              <span className="ml-1.5 rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] text-[#635BDB]">
                                Primary
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600">{a.category}</td>
                          <td className="px-3 py-2.5 text-slate-600">{a.status}</td>
                          <td className="px-3 py-2.5 text-slate-600">
                            {a.attributionModel || 'Not available'}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            {a.clickThroughLookbackDays !== null
                              ? `${a.clickThroughLookbackDays}d`
                              : 'N/A'}
                          </td>
                          <td className="px-3 py-2.5 text-right">{conv}</td>
                          <td className="px-3 py-2.5 text-right">
                            {val > 0 ? `₹${val.toFixed(2)}` : 'Not available'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {selectedAction && (
              <div className="rounded-xl border border-indigo-200/70 bg-indigo-50/40 p-4 text-xs space-y-1">
                <div className="font-semibold text-indigo-900">
                  Detail: {selectedAction.name} (ID: {selectedAction.id})
                </div>
                <p className="text-slate-700">
                  Counting Type: <span className="font-medium">{selectedAction.countingType}</span> · Attribution Model:{' '}
                  <span className="font-medium">{selectedAction.attributionModel ?? 'Not available'}</span> · Click-Through Window:{' '}
                  <span className="font-medium">
                    {selectedAction.clickThroughLookbackDays !== null
                      ? `${selectedAction.clickThroughLookbackDays} days`
                      : 'Not available'}
                  </span>
                </p>
              </div>
            )}
          </div>
        )}

        {/* CAMPAIGN ATTRIBUTION */}
        {tab === 'attribution' && (
          <div className="space-y-4">
            <div className="flex items-start gap-2 rounded-xl border border-indigo-200/70 bg-indigo-50/40 p-3.5 text-xs text-slate-700">
              <Info className="h-4 w-4 shrink-0 text-[#635BDB] mt-0.5" />
              <p>
                {data?.attributionBasisNote ??
                  'Google Ads conversions reflect each action’s configured attribution model. Multi-touch cross-channel paths are not invented.'}
              </p>
            </div>
            {filteredCampaigns.length === 0 ? (
              <EmptyState
                title="No campaign conversion data"
                description="No campaign conversion rows returned for this date range."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                    <tr>
                      <th className="px-3 py-2 text-left">Campaign</th>
                      <th className="px-3 py-2 text-right">Spend</th>
                      <th className="px-3 py-2 text-right">Clicks</th>
                      <th className="px-3 py-2 text-right">Conv.</th>
                      <th className="px-3 py-2 text-right">Conv. Value</th>
                      <th className="px-3 py-2 text-right">Conv. Rate</th>
                      <th className="px-3 py-2 text-right">Cost / Conv.</th>
                      <th className="px-3 py-2 text-right">ROAS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {filteredCampaigns.map((c) => {
                      const k = computeKpiSummary(c);
                      const roas = computeRoas(c.conversionValue, c.spendPaise);
                      return (
                        <tr key={c.campaignId}>
                          <td className="px-3 py-2.5 font-medium text-slate-800">{c.campaignName}</td>
                          <td className="px-3 py-2.5 text-right">{formatMarketingCurrency(c.spendPaise, currency)}</td>
                          <td className="px-3 py-2.5 text-right">{c.clicks}</td>
                          <td className="px-3 py-2.5 text-right font-semibold">{c.conversions}</td>
                          <td className="px-3 py-2.5 text-right">
                            {c.conversionValue > 0 ? `₹${c.conversionValue.toFixed(2)}` : 'Not available'}
                          </td>
                          <td className="px-3 py-2.5 text-right">{k.conversionRatePct.toFixed(2)}%</td>
                          <td className="px-3 py-2.5 text-right">
                            {c.conversions > 0
                              ? formatMarketingCurrency(k.costPerConversionPaise, currency)
                              : 'Not available'}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            {roas !== null ? `${roas.toFixed(2)}x` : 'Not available'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* TRACKING HEALTH MONITOR */}
        {tab === 'health' && (
          <div className="space-y-3">
            {trackingWarnings.length === 0 ? (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-xs text-emerald-800">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>No conversion tracking errors or configuration warnings flagged for this range.</span>
              </div>
            ) : (
              trackingWarnings.map((w) => (
                <div
                  key={w.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/40 p-4 text-xs space-y-1.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        w.severity === 'CRITICAL'
                          ? 'bg-rose-100 text-rose-700'
                          : w.severity === 'WARNING'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-sky-100 text-sky-700'
                      }`}
                    >
                      {w.severity}
                    </span>
                    <span className="font-semibold text-slate-900">{w.title}</span>
                    <span className="text-[10px] text-slate-400">{w.dateRange}</span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-700">{w.supportingMetrics}</p>
                  <p className="text-slate-600">{w.explanation}</p>
                  <p className="text-slate-700">
                    <span className="font-semibold">Verify:</span> {w.verificationStep}
                  </p>
                </div>
              ))
            )}
          </div>
        )}

        {/* CRM & WEBSITE LEAD ATTRIBUTION READINESS */}
        {tab === 'crm' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-4 text-xs space-y-2">
              <div className="font-semibold text-slate-900">
                Website Lead Attribution Readiness (arthovista.com → Task Tracker)
              </div>
              <div className="flex flex-wrap gap-3 text-[11px]">
                <span>
                  Webhook Secret:{' '}
                  <strong className={data?.readiness.webhookSecretConfigured ? 'text-emerald-700' : 'text-amber-700'}>
                    {data?.readiness.webhookSecretConfigured ? 'Configured' : 'Missing'}
                  </strong>
                </span>
                <span>
                  Workspace Binding:{' '}
                  <strong className={data?.readiness.attributionWorkspaceConfigured ? 'text-emerald-700' : 'text-amber-700'}>
                    {data?.readiness.attributionWorkspaceConfigured ? 'Configured' : 'Missing'}
                  </strong>
                </span>
                <span>
                  Leads in Range:{' '}
                  <strong>{leadBreakdown.totalLeads}</strong> ({leadBreakdown.matchedLeads} matched · {leadBreakdown.unmatchedLeads} unmatched)
                </span>
              </div>
              <p className="text-slate-600">
                <span className="font-medium text-slate-800">Supported schema fields:</span>{' '}
                {(data?.readiness.supportedFields ?? []).join(', ') || 'utmSource, utmMedium, utmCampaign, utmContent, utmTerm, landingPage'}
              </p>
              <p className="text-amber-800">
                <span className="font-medium">Missing for click-ID verified attribution:</span>{' '}
                {(data?.readiness.missingSchemaFields ?? ['gclid', 'gbraid/wbraid', 'gaClientId', 'leadSource']).join(', ')}
              </p>
              <p className="text-[11px] text-slate-500">
                {data?.readiness.proposedSchemaNotes}
              </p>
            </div>

            {leadBreakdown.totalLeads === 0 ? (
              <EmptyState
                title="No CRM attribution leads in range"
                description="Once arthovista.com posts verified leads to POST /api/marketing/attribution/ingest, campaign and landing page attribution breakdowns will render here automatically."
              />
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <MiniBreakdown title="Leads by Campaign" rows={leadBreakdown.byCampaign} />
                <MiniBreakdown title="Leads by Source / Medium" rows={leadBreakdown.bySourceMedium} />
                <MiniBreakdown title="Leads by Landing Page" rows={leadBreakdown.byLandingPage} />
                <div className="rounded-xl border border-slate-200/80 p-3.5 text-xs space-y-1.5">
                  <div className="font-semibold text-slate-800">Lead Stage Breakdown</div>
                  {leadBreakdown.byStage.map((s) => (
                    <div key={s.stage} className="flex justify-between text-slate-600">
                      <span>{s.stage}</span>
                      <span className="font-medium tabular-nums text-slate-900">{s.count}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ATTRIBUTION INSIGHTS */}
        {tab === 'insights' && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {insights.length === 0 ? (
              <EmptyState
                title="No attribution insights flagged"
                description="No high-spend zero-conversion campaigns or CRM outcome gaps were detected."
              />
            ) : (
              insights.map((ins) => (
                <div
                  key={ins.id}
                  className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-4 text-xs space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-slate-900">{ins.title}</span>
                    <span className="rounded-full bg-white border border-slate-200 px-2 py-0.5 text-[10px] text-slate-500 shrink-0">
                      {ins.severity}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-700">{ins.supportingMetrics}</p>
                  <p className="text-slate-600">{ins.explanation}</p>
                  <p className="text-slate-700">
                    <span className="font-semibold">Next step:</span> {ins.suggestedNextStep}
                  </p>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function MiniBreakdown({
  title,
  rows,
}: {
  title: string;
  rows: Array<{ key: string; total: number; qualified: number }>;
}) {
  return (
    <div className="rounded-xl border border-slate-200/80 p-3.5 text-xs space-y-1.5">
      <div className="font-semibold text-slate-800">{title}</div>
      {rows.slice(0, 6).map((r) => (
        <div key={r.key} className="flex items-center justify-between gap-2 text-slate-600">
          <span className="truncate">{r.key}</span>
          <span className="tabular-nums shrink-0 text-slate-900">
            {r.total} ({r.qualified} qual.)
          </span>
        </div>
      ))}
    </div>
  );
}
