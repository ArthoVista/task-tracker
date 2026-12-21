'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  BarChart3,
  KeyRound,
  Layers,
  Megaphone,
  RefreshCw,
  Search,
} from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { formatMarketingCurrency } from '../lib/formulas';
import { computeKpiSummary } from '../lib/google-ads/analytics-math';
import type { GoogleAdsIntelligenceDTO } from '../lib/google-ads/intelligence';
import type { PlatformDailyMetricDTO } from '../services';
import type { MarketingCampaignDTO } from '../types';
import { CampaignStatusBadge } from './MarketingBadges';

type DetailTab = 'adGroups' | 'ads' | 'keywords' | 'searchTerms';

interface Props {
  campaign: MarketingCampaignDTO;
  accountId: string;
  isConnected: boolean;
  dailyMetrics: PlatformDailyMetricDTO[];
}

function defaultRange() {
  const to = new Date();
  const from = new Date(to);
  from.setUTCDate(from.getUTCDate() - 29);
  return {
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
  };
}

export function GoogleAdsCampaignDetailClient({
  campaign,
  accountId,
  isConnected,
  dailyMetrics,
}: Props) {
  const init = useMemo(() => defaultRange(), []);
  const [dateFrom, setDateFrom] = useState(init.from);
  const [dateTo, setDateTo] = useState(init.to);
  const [tab, setTab] = useState<DetailTab>('adGroups');
  const [intel, setIntel] = useState<GoogleAdsIntelligenceDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const externalId = campaign.externalCampaignId || '';

  const filteredDaily = useMemo(
    () =>
      dailyMetrics
        .filter((m) => m.campaignId === campaign.id && m.metricDate >= dateFrom && m.metricDate <= dateTo)
        .sort((a, b) => a.metricDate.localeCompare(b.metricDate)),
    [dailyMetrics, campaign.id, dateFrom, dateTo]
  );

  const kpi = useMemo(() => {
    if (filteredDaily.length > 0) {
      return computeKpiSummary({
        spendPaise: filteredDaily.reduce((s, m) => s + m.spendPaise, 0),
        impressions: filteredDaily.reduce((s, m) => s + m.impressions, 0),
        clicks: filteredDaily.reduce((s, m) => s + m.clicks, 0),
        conversions: filteredDaily.reduce((s, m) => s + m.conversionsCount, 0),
      });
    }
    return computeKpiSummary({
      spendPaise: campaign.actualSpendPaise,
      impressions: campaign.impressions,
      clicks: campaign.clicks,
      conversions: campaign.conversionsCount,
    });
  }, [filteredDaily, campaign]);

  const loadDetail = async (forceRefresh = false) => {
    if (!isConnected || !accountId || !/^\d+$/.test(externalId)) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        accountId,
        dateFrom,
        dateTo,
        campaignId: externalId,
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
        setError(json.error || 'Unable to load live campaign intelligence.');
      } else {
        setIntel(json.data);
      }
    } catch {
      setError('Network error while loading campaign intelligence.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDetail(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, isConnected, externalId, dateFrom, dateTo]);

  const maxSpend = Math.max(1, ...filteredDaily.map((d) => d.spendPaise));

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <Link
            href="/marketing/google-ads"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#635BDB] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Google Ads Analytics
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold text-slate-900">
              {campaign.name}
            </h1>
            <CampaignStatusBadge status={campaign.status} />
          </div>
          <p className="text-xs text-slate-500">
            Campaign ID:{' '}
            <span className="font-mono text-slate-700">
              {externalId || campaign.code}
            </span>{' '}
            · Type:{' '}
            <span className="text-slate-700">
              {intel?.campaignMeta?.channelType
                ? intel.campaignMeta.channelType.replace(/_/g, ' ')
                : 'Not available'}
            </span>{' '}
            · Daily Budget:{' '}
            <span className="font-medium text-slate-700">
              {intel?.campaignMeta?.dailyBudgetPaise
                ? formatMarketingCurrency(
                    intel.campaignMeta.dailyBudgetPaise,
                    campaign.currency
                  )
                : campaign.budgetPaise > 0
                  ? formatMarketingCurrency(campaign.budgetPaise, campaign.currency)
                  : 'Not available'}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
          />
          <span className="text-xs text-slate-400">to</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
          />
          <button
            type="button"
            disabled={loading || !isConnected}
            onClick={() => void loadDetail(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* 8 KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'Total Spend', value: formatMarketingCurrency(kpi.spendPaise, campaign.currency) },
          { label: 'Impressions', value: kpi.impressions.toLocaleString('en-IN') },
          { label: 'Clicks', value: kpi.clicks.toLocaleString('en-IN') },
          { label: 'CTR', value: `${kpi.ctrPct.toFixed(2)}%` },
          { label: 'Average CPC', value: formatMarketingCurrency(kpi.avgCpcPaise, campaign.currency) },
          { label: 'Conversions', value: kpi.conversions.toLocaleString('en-IN') },
          { label: 'Conversion Rate', value: `${kpi.conversionRatePct.toFixed(2)}%` },
          {
            label: 'Cost Per Conversion',
            value:
              kpi.conversions > 0
                ? formatMarketingCurrency(kpi.costPerConversionPaise, campaign.currency)
                : 'Not available',
          },
        ].map((card) => (
          <div
            key={card.label}
            className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm"
          >
            <div className="text-[11px] font-medium text-slate-500">
              {card.label}
            </div>
            <div className="mt-1.5 text-lg font-semibold tabular-nums text-slate-900">
              {card.value}
            </div>
          </div>
        ))}
      </div>

      {/* Daily Trend Bar Visualization */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-[#635BDB]" />
          <h2 className="text-sm font-semibold text-slate-900">
            Campaign Daily Spend Trend
          </h2>
        </div>
        {filteredDaily.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            No daily records synced for this campaign in the selected date range.
          </p>
        ) : (
          <div className="mt-4 flex items-end gap-2 overflow-x-auto pb-2">
            {filteredDaily.map((d) => (
              <div
                key={d.metricDate}
                className="flex min-w-[44px] flex-1 flex-col items-center gap-1"
                title={`${d.metricDate}: ${formatMarketingCurrency(d.spendPaise, campaign.currency)} · ${d.clicks} clicks · ${d.conversionsCount} conv`}
              >
                <span className="text-[10px] tabular-nums text-slate-500">
                  {d.clicks}
                </span>
                <div className="flex h-32 w-full items-end rounded-lg bg-slate-100/80 p-0.5">
                  <div
                    className="w-full rounded-md bg-[#635BDB] transition-all"
                    style={{
                      height: `${Math.max(4, (d.spendPaise / maxSpend) * 100)}%`,
                    }}
                  />
                </div>
                <span className="text-[10px] text-slate-500">
                  {d.metricDate.slice(5)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Tabbed Breakdown: Ad Groups, Ads, Keywords, Search Terms */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap gap-1.5 border-b border-slate-200/80 pb-3">
          {(
            [
              { key: 'adGroups', label: `Ad Groups (${intel?.adGroups.length ?? 0})`, icon: <Layers className="h-3.5 w-3.5" /> },
              { key: 'ads', label: `Ads (${intel?.ads.length ?? 0})`, icon: <Megaphone className="h-3.5 w-3.5" /> },
              { key: 'keywords', label: `Keywords (${intel?.keywords.length ?? 0})`, icon: <KeyRound className="h-3.5 w-3.5" /> },
              { key: 'searchTerms', label: `Search Terms (${intel?.searchTerms.length ?? 0})`, icon: <Search className="h-3.5 w-3.5" /> },
            ] as Array<{ key: DetailTab; label: string; icon: React.ReactNode }>
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === t.key
                  ? 'bg-[#635BDB] text-white'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>

        {error && (
          <p className="mt-3 text-xs text-amber-700">{error}</p>
        )}

        <div className="mt-4 overflow-x-auto">
          {tab === 'adGroups' &&
            ((intel?.adGroups ?? []).length === 0 ? (
              <EmptyState
                title="No ad groups loaded"
                description="Connect Google Ads OAuth and refresh to view campaign ad groups."
              />
            ) : (
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left">Ad Group</th>
                    <th className="px-3 py-2 text-left">Status</th>
                    <th className="px-3 py-2 text-right">Impressions</th>
                    <th className="px-3 py-2 text-right">Clicks</th>
                    <th className="px-3 py-2 text-right">Spend</th>
                    <th className="px-3 py-2 text-right">Conversions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {intel?.adGroups.map((ag) => (
                    <tr key={ag.id}>
                      <td className="px-3 py-2.5 font-medium text-slate-800">{ag.name}</td>
                      <td className="px-3 py-2.5 text-slate-600">{ag.status}</td>
                      <td className="px-3 py-2.5 text-right">{ag.impressions.toLocaleString('en-IN')}</td>
                      <td className="px-3 py-2.5 text-right">{ag.clicks.toLocaleString('en-IN')}</td>
                      <td className="px-3 py-2.5 text-right font-semibold">{formatMarketingCurrency(ag.spendPaise, campaign.currency)}</td>
                      <td className="px-3 py-2.5 text-right">{ag.conversions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}

          {tab === 'ads' &&
            ((intel?.ads ?? []).length === 0 ? (
              <EmptyState
                title="No ads loaded"
                description="No active ads were returned for this campaign in the selected date window."
              />
            ) : (
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left">Ad</th>
                    <th className="px-3 py-2 text-left">Ad Group</th>
                    <th className="px-3 py-2 text-left">Status</th>
                    <th className="px-3 py-2 text-right">Clicks</th>
                    <th className="px-3 py-2 text-right">CTR</th>
                    <th className="px-3 py-2 text-right">Spend</th>
                    <th className="px-3 py-2 text-right">Conv.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {intel?.ads.map((a) => (
                    <tr key={`${a.id}-${a.adGroupName}`}>
                      <td className="px-3 py-2.5 font-medium text-slate-800">{a.name}</td>
                      <td className="px-3 py-2.5 text-slate-600">{a.adGroupName}</td>
                      <td className="px-3 py-2.5 text-slate-600">{a.status}</td>
                      <td className="px-3 py-2.5 text-right">{a.clicks.toLocaleString('en-IN')}</td>
                      <td className="px-3 py-2.5 text-right">{(a.ctr * 100).toFixed(2)}%</td>
                      <td className="px-3 py-2.5 text-right font-semibold">{formatMarketingCurrency(a.spendPaise, campaign.currency)}</td>
                      <td className="px-3 py-2.5 text-right">{a.conversions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}

          {tab === 'keywords' &&
            ((intel?.keywords ?? []).length === 0 ? (
              <EmptyState
                title="No keywords loaded"
                description="No keyword records were returned for this campaign in the selected date window."
              />
            ) : (
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left">Keyword</th>
                    <th className="px-3 py-2 text-left">Match</th>
                    <th className="px-3 py-2 text-center">QS</th>
                    <th className="px-3 py-2 text-right">Clicks</th>
                    <th className="px-3 py-2 text-right">Spend</th>
                    <th className="px-3 py-2 text-right">Conv.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {intel?.keywords.map((kw, i) => (
                    <tr key={`${kw.criterionId}-${i}`}>
                      <td className="px-3 py-2.5 font-medium text-slate-800">{kw.text}</td>
                      <td className="px-3 py-2.5 text-slate-600">{kw.matchType}</td>
                      <td className="px-3 py-2.5 text-center">{kw.qualityScore ?? 'N/A'}</td>
                      <td className="px-3 py-2.5 text-right">{kw.clicks}</td>
                      <td className="px-3 py-2.5 text-right font-semibold">{formatMarketingCurrency(kw.spendPaise, campaign.currency)}</td>
                      <td className="px-3 py-2.5 text-right">{kw.conversions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}

          {tab === 'searchTerms' &&
            ((intel?.searchTerms ?? []).length === 0 ? (
              <EmptyState
                title="No search terms loaded"
                description="No search term records were returned for this campaign in the selected date window."
              />
            ) : (
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left">Search Term</th>
                    <th className="px-3 py-2 text-right">Impressions</th>
                    <th className="px-3 py-2 text-right">Clicks</th>
                    <th className="px-3 py-2 text-right">Spend</th>
                    <th className="px-3 py-2 text-right">Conv.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {intel?.searchTerms.map((st, i) => (
                    <tr key={`${st.searchTerm}-${i}`}>
                      <td className="px-3 py-2.5 font-medium text-slate-800">{st.searchTerm}</td>
                      <td className="px-3 py-2.5 text-right">{st.impressions.toLocaleString('en-IN')}</td>
                      <td className="px-3 py-2.5 text-right">{st.clicks}</td>
                      <td className="px-3 py-2.5 text-right font-semibold">{formatMarketingCurrency(st.spendPaise, campaign.currency)}</td>
                      <td className="px-3 py-2.5 text-right">{st.conversions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
        </div>
      </div>
    </div>
  );
}
