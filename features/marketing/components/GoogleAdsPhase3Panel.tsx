'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  History,
  Info,
  Lightbulb,
  Link2,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { formatMarketingCurrency } from '../lib/formulas';
import type { MarketingCampaignDTO } from '../types';
import { computeKpiSummary } from '../lib/google-ads/analytics-math';
import type { GoogleAdsPhase3DTO } from '../lib/google-ads/phase3-intelligence';
import {
  buildExecutiveSummary,
  buildLandingPagesCsv,
  buildNegativeKeywordSuggestions,
  buildSearchTermsCsv,
  generatePhase3AdvancedInsights,
} from '../lib/google-ads/phase3-engine';

type Phase3Tab =
  | 'summary'
  | 'searchTerms'
  | 'landingPages'
  | 'auction'
  | 'changeHistory'
  | 'insights';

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

function pctOrNA(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return 'Not available';
  return `${(val * 100).toFixed(1)}%`;
}

export function GoogleAdsPhase3Panel({
  accountId,
  customerId,
  isConnected,
  dateFrom,
  dateTo,
  currency,
  campaigns,
  currentPeriod,
  previousPeriod,
}: Props) {
  const [tab, setTab] = useState<Phase3Tab>('summary');
  const [data, setData] = useState<GoogleAdsPhase3DTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stCampaignFilter, setStCampaignFilter] = useState('ALL');
  const [stAdGroupFilter, setStAdGroupFilter] = useState('ALL');
  const [stPage, setStPage] = useState(1);
  const [lpPage, setLpPage] = useState(1);
  const [cePage, setCePage] = useState(1);

  const loadPhase3 = async (forceRefresh = false) => {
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
      const res = await fetch(`/api/marketing/google-ads/phase3?${qs}`, {
        cache: 'no-store',
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: GoogleAdsPhase3DTO;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.data) {
        setError(json.error || 'Unable to load Phase 3 intelligence.');
      } else {
        setData(json.data);
        setStPage(1);
        setLpPage(1);
        setCePage(1);
      }
    } catch {
      setError('Network error while loading Phase 3 intelligence.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPhase3(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, isConnected, dateFrom, dateTo]);

  const campaignOptions = useMemo(
    () =>
      Array.from(
        new Set((data?.searchTerms ?? []).map((t) => t.campaignName))
      ).sort(),
    [data?.searchTerms]
  );

  const adGroupOptions = useMemo(
    () =>
      Array.from(
        new Set(
          (data?.searchTerms ?? [])
            .filter(
              (t) =>
                stCampaignFilter === 'ALL' || t.campaignName === stCampaignFilter
            )
            .map((t) => t.adGroupName)
        )
      ).sort(),
    [data?.searchTerms, stCampaignFilter]
  );

  const filteredSearchTerms = useMemo(
    () =>
      (data?.searchTerms ?? []).filter(
        (t) =>
          (stCampaignFilter === 'ALL' || t.campaignName === stCampaignFilter) &&
          (stAdGroupFilter === 'ALL' || t.adGroupName === stAdGroupFilter)
      ),
    [data?.searchTerms, stCampaignFilter, stAdGroupFilter]
  );

  const negativeSuggestions = useMemo(
    () => buildNegativeKeywordSuggestions(filteredSearchTerms),
    [filteredSearchTerms]
  );

  const advancedInsights = useMemo(
    () =>
      generatePhase3AdvancedInsights({
        dateFrom,
        dateTo,
        currentPeriod,
        previousPeriod,
        campaigns,
        searchTerms: data?.searchTerms ?? [],
        landingPages: data?.landingPages ?? [],
      }),
    [
      dateFrom,
      dateTo,
      currentPeriod,
      previousPeriod,
      campaigns,
      data?.searchTerms,
      data?.landingPages,
    ]
  );

  const executiveSummary = useMemo(
    () =>
      buildExecutiveSummary({
        currentPeriod,
        campaigns,
        insights: advancedInsights,
      }),
    [currentPeriod, campaigns, advancedInsights]
  );

  const PAGE_SIZE = 10;
  const stTotalPages = Math.max(1, Math.ceil(filteredSearchTerms.length / PAGE_SIZE));
  const pagedTerms = filteredSearchTerms.slice(
    (stPage - 1) * PAGE_SIZE,
    stPage * PAGE_SIZE
  );

  const lpRows = data?.landingPages ?? [];
  const lpTotalPages = Math.max(1, Math.ceil(lpRows.length / PAGE_SIZE));
  const pagedLandingPages = lpRows.slice(
    (lpPage - 1) * PAGE_SIZE,
    lpPage * PAGE_SIZE
  );

  const ceRows = data?.changeEvents ?? [];
  const ceTotalPages = Math.max(1, Math.ceil(ceRows.length / PAGE_SIZE));
  const pagedChangeEvents = ceRows.slice(
    (cePage - 1) * PAGE_SIZE,
    cePage * PAGE_SIZE
  );

  const TABS: Array<{
    key: Phase3Tab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    { key: 'summary', label: 'Executive Summary', icon: <Briefcase className="h-3.5 w-3.5" /> },
    { key: 'searchTerms', label: 'Search Terms', icon: <Search className="h-3.5 w-3.5" /> },
    { key: 'landingPages', label: 'Landing Pages', icon: <Link2 className="h-3.5 w-3.5" /> },
    { key: 'auction', label: 'Auction Insights', icon: <Award className="h-3.5 w-3.5" /> },
    { key: 'changeHistory', label: 'Change History', icon: <History className="h-3.5 w-3.5" /> },
    {
      key: 'insights',
      label: 'Deep Insights',
      icon: <Lightbulb className="h-3.5 w-3.5" />,
      badge: advancedInsights.length || undefined,
    },
  ];

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Optimization & Audit Intelligence
          </h2>
          <p className="text-xs text-slate-500">
            Phase 3 read-only diagnostics · {dateFrom} to {dateTo}
            {data?.cached ? ' · cached' : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadPhase3(true)}
          disabled={loading || !isConnected}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Tab Bar */}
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

      <div className="mt-5">
        {/* EXECUTIVE SUMMARY */}
        {tab === 'summary' && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {[
              { label: 'Overall Account Performance', value: executiveSummary.overallPerformance },
              { label: 'Best Performing Campaign', value: executiveSummary.bestPerformingCampaign },
              { label: 'Highest Spending Campaign', value: executiveSummary.highestSpendingCampaign },
              { label: 'Most Efficient (Cost / Conv.)', value: executiveSummary.mostEfficientCampaign },
              { label: 'Biggest Performance Concern', value: executiveSummary.biggestConcern },
              { label: 'Recommended Next Action', value: executiveSummary.recommendedNextAction },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-4"
              >
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  {item.label}
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-800">
                  {item.value}
                </p>
              </div>
            ))}
          </div>
        )}

        {/* SEARCH TERMS INTELLIGENCE */}
        {tab === 'searchTerms' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={stCampaignFilter}
                  onChange={(e) => {
                    setStCampaignFilter(e.target.value);
                    setStAdGroupFilter('ALL');
                    setStPage(1);
                  }}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
                >
                  <option value="ALL">All Campaigns</option>
                  {campaignOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  value={stAdGroupFilter}
                  onChange={(e) => {
                    setStAdGroupFilter(e.target.value);
                    setStPage(1);
                  }}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
                >
                  <option value="ALL">All Ad Groups</option>
                  {adGroupOptions.map((ag) => (
                    <option key={ag} value={ag}>
                      {ag}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={filteredSearchTerms.length === 0}
                onClick={() =>
                  downloadCsv(
                    buildSearchTermsCsv(filteredSearchTerms),
                    `google-ads-search-terms-${dateFrom}-to-${dateTo}.csv`
                  )
                }
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Search Terms CSV
              </button>
            </div>

            {data?.sectionErrors.searchTerms && (
              <p className="text-xs text-amber-700">{data.sectionErrors.searchTerms}</p>
            )}

            {negativeSuggestions.length > 0 && (
              <div className="rounded-xl border border-amber-200/70 bg-amber-50/40 p-3.5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                  <ShieldCheck className="h-4 w-4" />
                  Informational Negative Keyword Candidates (Read-Only)
                </div>
                <p className="text-[11px] text-amber-800">
                  High-cost or high-click queries with 0 conversions. Review manually in Google Ads before making any keyword changes:
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {negativeSuggestions.map((s) => (
                    <span
                      key={`${s.searchTerm}-${s.campaignName}`}
                      title={s.reason}
                      className="rounded-full border border-amber-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-amber-900"
                    >
                      {s.searchTerm} · {formatMarketingCurrency(s.spendPaise, currency)}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {filteredSearchTerms.length === 0 ? (
              <EmptyState
                title="No search terms found"
                description="No search query records matched the selected date range and filters."
              />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                      <tr>
                        <th className="px-3 py-2 text-left">Search Term</th>
                        <th className="px-3 py-2 text-left">Campaign / Ad Group</th>
                        <th className="px-3 py-2 text-right">Clicks</th>
                        <th className="px-3 py-2 text-right">CTR</th>
                        <th className="px-3 py-2 text-right">Avg. CPC</th>
                        <th className="px-3 py-2 text-right">Spend</th>
                        <th className="px-3 py-2 text-right">Conv.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {pagedTerms.map((t, i) => (
                        <tr key={`${t.searchTerm}-${t.adGroupName}-${i}`}>
                          <td className="px-3 py-2.5 font-medium text-slate-800">
                            {t.searchTerm}
                            {t.conversions > 0 && (
                              <span className="ml-1.5 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                                Converting
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600">
                            <div>{t.campaignName}</div>
                            <div className="text-[10px] text-slate-400">{t.adGroupName}</div>
                          </td>
                          <td className="px-3 py-2.5 text-right">{t.clicks}</td>
                          <td className="px-3 py-2.5 text-right">{(t.ctr * 100).toFixed(2)}%</td>
                          <td className="px-3 py-2.5 text-right">{formatMarketingCurrency(t.avgCpcPaise, currency)}</td>
                          <td className="px-3 py-2.5 text-right font-semibold">{formatMarketingCurrency(t.spendPaise, currency)}</td>
                          <td className="px-3 py-2.5 text-right">{t.conversions}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pager page={stPage} totalPages={stTotalPages} onChange={setStPage} />
              </>
            )}
          </div>
        )}

        {/* LANDING PAGES */}
        {tab === 'landingPages' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-xs text-slate-500">
                Final URL performance from Google Ads `landing_page_view`. Ad group mapping is not returned by this view.
              </p>
              <button
                type="button"
                disabled={lpRows.length === 0}
                onClick={() =>
                  downloadCsv(
                    buildLandingPagesCsv(lpRows),
                    `google-ads-landing-pages-${dateFrom}-to-${dateTo}.csv`
                  )
                }
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Landing Pages CSV
              </button>
            </div>
            {data?.sectionErrors.landingPages && (
              <p className="text-xs text-amber-700">{data.sectionErrors.landingPages}</p>
            )}
            {lpRows.length === 0 ? (
              <EmptyState
                title="No landing page records"
                description="No landing_page_view rows were returned for this date range."
              />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                      <tr>
                        <th className="px-3 py-2 text-left">Landing Page URL</th>
                        <th className="px-3 py-2 text-left">Campaign</th>
                        <th className="px-3 py-2 text-right">Impressions</th>
                        <th className="px-3 py-2 text-right">Clicks</th>
                        <th className="px-3 py-2 text-right">Spend</th>
                        <th className="px-3 py-2 text-right">Conv.</th>
                        <th className="px-3 py-2 text-right">Conv. Rate</th>
                        <th className="px-3 py-2 text-right">Cost / Conv.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {pagedLandingPages.map((lp, i) => {
                        const k = computeKpiSummary(lp);
                        const poor = lp.clicks >= 15 && k.conversionRatePct < 2;
                        return (
                          <tr key={`${lp.url}-${i}`}>
                            <td className="px-3 py-2.5 max-w-[280px]">
                              <div className="font-mono text-[11px] text-slate-800 truncate">
                                {lp.url || 'Not available'}
                              </div>
                              {poor && (
                                <span className="mt-0.5 inline-flex rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700">
                                  High clicks / low conv.
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-slate-600">{lp.campaignName}</td>
                            <td className="px-3 py-2.5 text-right">{k.impressions.toLocaleString('en-IN')}</td>
                            <td className="px-3 py-2.5 text-right">{k.clicks.toLocaleString('en-IN')}</td>
                            <td className="px-3 py-2.5 text-right font-semibold">{formatMarketingCurrency(k.spendPaise, currency)}</td>
                            <td className="px-3 py-2.5 text-right">{k.conversions}</td>
                            <td className="px-3 py-2.5 text-right">{k.conversionRatePct.toFixed(2)}%</td>
                            <td className="px-3 py-2.5 text-right">
                              {k.conversions > 0
                                ? formatMarketingCurrency(k.costPerConversionPaise, currency)
                                : 'Not available'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Pager page={lpPage} totalPages={lpTotalPages} onChange={setLpPage} />
              </>
            )}
          </div>
        )}

        {/* AUCTION INSIGHTS */}
        {tab === 'auction' && (
          <div className="space-y-4">
            <div className="flex flex-col gap-2 rounded-xl border border-indigo-200/70 bg-indigo-50/40 p-4 text-xs text-slate-700 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2">
                <Info className="h-4 w-4 shrink-0 text-[#635BDB] mt-0.5" />
                <p>
                  {data?.auctionCompetitorLimitation ??
                    'Competitor domains, overlap rate, position above rate, and outranking share are not exposed in standard Google Ads API v26 GAQL queries. Campaign-level impression share metrics are displayed below when available.'}
                </p>
              </div>
              <a
                href={`https://ads.google.com/aw/auctioninsights?externalId=${customerId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 text-xs font-medium text-[#635BDB] hover:bg-indigo-50"
              >
                Open in Google Ads
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>

            {data?.sectionErrors.auction && (
              <p className="text-xs text-amber-700">{data.sectionErrors.auction}</p>
            )}

            {(data?.auctionMetrics ?? []).length === 0 ? (
              <EmptyState
                title="No impression share metrics returned"
                description="Google Ads populates impression share only after sufficient search auction eligibility."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                    <tr>
                      <th className="px-3 py-2 text-left">Campaign</th>
                      <th className="px-3 py-2 text-right">Search Impr. Share</th>
                      <th className="px-3 py-2 text-right">Top of Page Share</th>
                      <th className="px-3 py-2 text-right">Absolute Top Share</th>
                      <th className="px-3 py-2 text-right">Overlap / Outranking</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {data?.auctionMetrics.map((m) => (
                      <tr key={m.campaignId}>
                        <td className="px-3 py-2.5 font-medium text-slate-800">{m.campaignName}</td>
                        <td className="px-3 py-2.5 text-right">{pctOrNA(m.searchImpressionShare)}</td>
                        <td className="px-3 py-2.5 text-right">{pctOrNA(m.searchTopImpressionShare)}</td>
                        <td className="px-3 py-2.5 text-right">{pctOrNA(m.searchAbsoluteTopImpressionShare)}</td>
                        <td className="px-3 py-2.5 text-right text-slate-400">Google Ads UI only</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* CHANGE HISTORY */}
        {tab === 'changeHistory' && (
          <div className="space-y-4">
            <p className="text-xs text-slate-500">
              Official Google Ads `change_event` audit log (API supports changes within the last 30 days).
            </p>
            {data?.sectionErrors.changeEvents && (
              <p className="text-xs text-amber-700">{data.sectionErrors.changeEvents}</p>
            )}
            {ceRows.length === 0 ? (
              <EmptyState
                title="No recent account changes"
                description="No change_event records were returned for the last 29 days."
              />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                      <tr>
                        <th className="px-3 py-2 text-left">Date / Time</th>
                        <th className="px-3 py-2 text-left">Entity / Operation</th>
                        <th className="px-3 py-2 text-left">Campaign / Group</th>
                        <th className="px-3 py-2 text-left">Changed Fields</th>
                        <th className="px-3 py-2 text-left">User</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pagedChangeEvents.map((ev, i) => (
                        <tr key={`${ev.changeDateTime}-${ev.resourceType}-${i}`}>
                          <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                            {ev.changeDateTime}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="font-medium text-slate-800">{ev.resourceType}</span>
                            <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                              {ev.operation}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-slate-600">
                            {ev.campaignName || 'Account-level'}
                            {ev.adGroupName ? ` · ${ev.adGroupName}` : ''}
                          </td>
                          <td className="px-3 py-2.5 text-[11px] text-slate-600 max-w-[240px]">
                            <div className="truncate">
                              {ev.changedFields.length > 0
                                ? ev.changedFields.join(', ')
                                : 'Not available'}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-[11px] text-slate-500">
                            {ev.userEmail || 'Not available'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pager page={cePage} totalPages={ceTotalPages} onChange={setCePage} />
              </>
            )}
          </div>
        )}

        {/* ADVANCED PERFORMANCE INSIGHTS */}
        {tab === 'insights' && (
          <div className="space-y-3">
            {advancedInsights.length === 0 ? (
              <EmptyState
                title="No deep performance anomalies detected"
                description="All analyzed search terms, landing pages, and campaigns are within expected efficiency bounds."
              />
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {advancedInsights.map((ins) => (
                  <div
                    key={ins.id}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-4 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-900">
                        {ins.title}
                      </h3>
                      <span className="rounded-full bg-white border border-slate-200 px-2 py-0.5 text-[10px] font-medium text-slate-500 shrink-0">
                        {ins.dateRange}
                      </span>
                    </div>
                    <p className="rounded-lg border border-slate-200/70 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-700">
                      {ins.supportingMetrics}
                    </p>
                    <p className="text-[11px] text-slate-600">
                      <span className="font-semibold text-slate-800">Suggested:</span>{' '}
                      {ins.suggestedAction}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function Pager({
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
