'use client';

import React, { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowUpDown,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Eye,
  IndianRupee,
  MousePointerClick,
  Percent,
  Printer,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Target,
  X,
  XCircle,
} from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { useGlobalToasts } from '@/components/providers/ToastProvider';
import { todayYmdLocal } from '@/lib/domain-helpers';
import { formatTimestamp } from '@/lib/utils';
import {
  getPlatformIntegrationDataAction,
  initiatePlatformOAuthAction,
  triggerManualPlatformSyncAction,
  updatePlatformSubAccountAction,
} from '../actions';
import { formatMarketingCurrency } from '../lib/formulas';
import type { PlatformPortalDataDTO } from '../services';
import type { MarketingCampaignDTO } from '../types';
import {
  CampaignStatusBadge,
  SchemaSyncPendingBanner,
} from './MarketingBadges';
import {
  GoogleAdsChartsGrid,
  type DailyAggregatedPoint,
} from './GoogleAdsChartsGrid';
import { GoogleAdsCommandCenterPanels } from './GoogleAdsCommandCenterPanels';
import { GoogleAdsIntelligenceHub } from './GoogleAdsIntelligenceHub';
import { GoogleAdsPhase3Panel } from './GoogleAdsPhase3Panel';
import { GoogleAdsPhase4Panel } from './GoogleAdsPhase4Panel';
import { GoogleAdsPhase5UnifiedPanel } from './GoogleAdsPhase5UnifiedPanel';
import {
  buildCampaignPerformanceCsv,
  buildDateWiseMetricsCsv,
  computeDeltaPct,
  computeKpiSummary,
  computePreviousPeriod,
} from '../lib/google-ads/analytics-math';

type SortKey = 'actualSpendPaise' | 'clicks' | 'impressions' | 'conversionsCount';
type DatePreset =
  | 'today'
  | 'yesterday'
  | '7d'
  | '30d'
  | 'this_month'
  | 'last_month'
  | 'custom';

const DATE_PRESETS: Array<{ key: DatePreset; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
  { key: 'custom', label: 'Custom' },
];

function computePresetDates(preset: Exclude<DatePreset, 'custom'>): {
  from: string;
  to: string;
} {
  const now = new Date();
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  if (preset === 'today') {
    const t = ymd(now);
    return { from: t, to: t };
  }
  if (preset === 'yesterday') {
    const y = new Date(now);
    y.setUTCDate(y.getUTCDate() - 1);
    const s = ymd(y);
    return { from: s, to: s };
  }
  if (preset === '7d') {
    const start = new Date(now);
    start.setUTCDate(start.getUTCDate() - 6);
    return { from: ymd(start), to: ymd(now) };
  }
  if (preset === '30d') {
    const start = new Date(now);
    start.setUTCDate(start.getUTCDate() - 29);
    return { from: ymd(start), to: ymd(now) };
  }
  if (preset === 'this_month') {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    return { from: ymd(start), to: ymd(now) };
  }
  // last_month
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
  return { from: ymd(start), to: ymd(end) };
}

function computeCtr(clicks: number, impressions: number): string {
  if (impressions <= 0) return '0.00%';
  return `${((clicks / impressions) * 100).toFixed(2)}%`;
}

function computeAvgCpcPaise(spendPaise: number, clicks: number): number {
  if (clicks <= 0) return 0;
  return Math.round(spendPaise / clicks);
}

export function GoogleAdsAnalyticsClient({
  initialData,
}: {
  initialData: PlatformPortalDataDTO;
}) {
  const { pushToast } = useGlobalToasts();
  const [data, setData] = useState(initialData);
  const [selectedAccountId, setSelectedAccountId] = useState(
    initialData.accounts[0]?.id ?? ''
  );
  const [extAccountInput, setExtAccountInput] = useState(
    initialData.accounts[0]?.externalAccountId ?? ''
  );
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [dateTo, setDateTo] = useState(todayYmdLocal());

  // Interactive UI states
  const [datePreset, setDatePreset] = useState<DatePreset>('30d');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('actualSpendPaise');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [activeCampaign, setActiveCampaign] = useState<MarketingCampaignDTO | null>(null);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);

  const [isPending, startTransition] = useTransition();
  const [isSyncing, setIsSyncing] = useState(false);

  const applyPreset = (preset: DatePreset) => {
    setDatePreset(preset);
    if (preset !== 'custom') {
      const range = computePresetDates(preset);
      setDateFrom(range.from);
      setDateTo(range.to);
    }
  };

  const selectedAccount = useMemo(
    () => data.accounts.find((a) => a.id === selectedAccountId) ?? data.accounts[0] ?? null,
    [data.accounts, selectedAccountId]
  );

  // Filter real dailyMetrics by selected global date range
  const rangeDailyMetrics = useMemo(() => {
    const raw = data.dailyMetrics ?? [];
    return raw.filter((m) => m.metricDate >= dateFrom && m.metricDate <= dateTo);
  }, [data.dailyMetrics, dateFrom, dateTo]);

  // Aggregate daily points for Charts A & B
  const dailyPoints: DailyAggregatedPoint[] = useMemo(() => {
    const byDate = new Map<string, DailyAggregatedPoint>();
    for (const m of rangeDailyMetrics) {
      const cur = byDate.get(m.metricDate) ?? {
        date: m.metricDate,
        impressions: 0,
        clicks: 0,
        spendPaise: 0,
        conversions: 0,
      };
      cur.impressions += m.impressions;
      cur.clicks += m.clicks;
      cur.spendPaise += m.spendPaise;
      cur.conversions += m.conversionsCount;
      byDate.set(m.metricDate, cur);
    }
    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  }, [rangeDailyMetrics]);

  // Enrich campaigns using real dailyMetrics inside selected date range (when available)
  const rangedCampaigns = useMemo(() => {
    if (!data.dailyMetrics || data.dailyMetrics.length === 0) return data.campaigns;
    const byCampaign = new Map<
      string,
      { impressions: number; clicks: number; spendPaise: number; conversions: number }
    >();
    for (const m of rangeDailyMetrics) {
      const cur = byCampaign.get(m.campaignId) ?? {
        impressions: 0,
        clicks: 0,
        spendPaise: 0,
        conversions: 0,
      };
      cur.impressions += m.impressions;
      cur.clicks += m.clicks;
      cur.spendPaise += m.spendPaise;
      cur.conversions += m.conversionsCount;
      byCampaign.set(m.campaignId, cur);
    }
    return data.campaigns.map((c) => {
      const agg = byCampaign.get(c.id);
      if (!agg) {
        return {
          ...c,
          impressions: 0,
          clicks: 0,
          actualSpendPaise: 0,
          conversionsCount: 0,
        };
      }
      return {
        ...c,
        impressions: agg.impressions,
        clicks: agg.clicks,
        actualSpendPaise: agg.spendPaise,
        conversionsCount: agg.conversions,
      };
    });
  }, [data.campaigns, data.dailyMetrics, rangeDailyMetrics]);

  // Real KPI totals computed strictly from synchronized campaigns inside selected date range
  const totals = useMemo(() => {
    let spendPaise = 0;
    let impressions = 0;
    let clicks = 0;
    let conversions = 0;
    for (const c of rangedCampaigns) {
      spendPaise += c.actualSpendPaise || 0;
      impressions += c.impressions || 0;
      clicks += c.clicks || 0;
      conversions += c.conversionsCount || 0;
    }
    return { spendPaise, impressions, clicks, conversions };
  }, [rangedCampaigns]);

  // Filter & sort campaigns
  const filteredCampaigns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rangedCampaigns
      .filter((c) => {
        if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          c.code.toLowerCase().includes(q) ||
          (c.externalCampaignId ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const diff = (a[sortKey] || 0) - (b[sortKey] || 0);
        return sortDir === 'desc' ? -diff : diff;
      });
  }, [rangedCampaigns, searchQuery, statusFilter, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const refresh = () => {
    startTransition(async () => {
      const res = await getPlatformIntegrationDataAction('GOOGLE_ADS');
      if (res.ok) setData(res.data);
    });
  };

  const handleOAuthConnect = () => {
    startTransition(async () => {
      const res = await initiatePlatformOAuthAction('GOOGLE_ADS');
      if (!res.ok) {
        pushToast({
          title: 'OAuth Configuration Required',
          description: res.error,
          variant: 'danger',
        });
        return;
      }
      window.location.href = res.data.authorizeUrl;
    });
  };

  const handleManualSync = () => {
    if (isSyncing) return;
    if (!selectedAccountId) {
      pushToast({
        title: 'No connected account selected',
        description: 'Authorize a Google Ads account first.',
        variant: 'danger',
      });
      return;
    }
    setIsSyncing(true);
    startTransition(async () => {
      try {
        const res = await triggerManualPlatformSyncAction({
          platform: 'GOOGLE_ADS',
          platformAccountId: selectedAccountId,
          dateFrom,
          dateTo,
        });
        if (!res.ok) {
          pushToast({ title: 'Sync failed', description: res.error, variant: 'danger' });
          refresh();
          return;
        }
        pushToast({
          title: res.data.deduplicated
            ? 'Sync already recorded for this window'
            : 'Google Ads sync completed',
          description: `Campaigns: ${res.data.campaignsSynced}, Metrics updated: ${res.data.metricsUpserted}`,
          variant: 'success',
        });
        refresh();
      } finally {
        setIsSyncing(false);
      }
    });
  };

  const handleUpdateSubAccount = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAccountId) return;
    startTransition(async () => {
      const res = await updatePlatformSubAccountAction({
        platformAccountId: selectedAccountId,
        externalAccountId: extAccountInput,
      });
      if (!res.ok) {
        pushToast({ title: res.error, variant: 'danger' });
        return;
      }
      pushToast({ title: 'Account selection updated', variant: 'success' });
      refresh();
    });
  };

  // Previous equivalent period KPIs (strictly from real dailyMetrics — null if no prior rows)
  const prevTotals = useMemo(() => {
    const prevRange = computePreviousPeriod(dateFrom, dateTo);
    if (!prevRange || !data.dailyMetrics) return null;
    const prevRows = data.dailyMetrics.filter(
      (m) => m.metricDate >= prevRange.from && m.metricDate <= prevRange.to
    );
    if (prevRows.length === 0) return null;
    return computeKpiSummary(
      prevRows.reduce(
        (acc, m) => ({
          spendPaise: acc.spendPaise + m.spendPaise,
          impressions: acc.impressions + m.impressions,
          clicks: acc.clicks + m.clicks,
          conversions: acc.conversions + m.conversionsCount,
        }),
        { spendPaise: 0, impressions: 0, clicks: 0, conversions: 0 }
      )
    );
  }, [data.dailyMetrics, dateFrom, dateTo]);

  const currentKpi = useMemo(() => computeKpiSummary(totals), [totals]);

  const triggerDownload = (csv: string, filename: string) => {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const isConnected = data.readiness.status === 'CONNECTED';
  const currency = selectedAccount?.currency || 'INR';

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-indigo-100 bg-indigo-50 text-[#635BDB]">
            <BarChart3 className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-tight text-slate-900">
                Google Ads Analytics
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  isConnected
                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200'
                    : 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-200'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isConnected ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                {isConnected ? 'Connected' : data.readiness.status}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Monitor advertising performance, campaign health, and marketing efficiency.
              {selectedAccount?.lastSyncedAt && (
                <span className="ml-2 inline-flex items-center gap-1 text-slate-400">
                  <Clock className="h-3 w-3" />
                  Last sync: {formatTimestamp(selectedAccount.lastSyncedAt)}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={refresh}
            disabled={isPending}
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isPending ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleOAuthConnect}
            disabled={isPending || !data.readiness.oauthConfigured}
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#635BDB] px-3.5 text-xs font-medium text-white shadow-sm transition hover:bg-[#5249C9] disabled:opacity-50"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {isConnected ? 'Reconnect Google Ads' : 'Connect Google Ads (OAuth 2.0)'}
          </button>
        </div>
      </div>

      <SchemaSyncPendingBanner show={data.context.schemaPendingSync} />

      {data.readiness.missingEnvKeys.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900">
          Missing server environment variables:{' '}
          <span className="font-mono font-semibold">
            {data.readiness.missingEnvKeys.join(', ')}
          </span>
        </div>
      )}

      {/* Global Date Range Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-1.5">
          {DATE_PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => applyPreset(p.key)}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                datePreset === p.key
                  ? 'bg-[#635BDB] text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDatePreset('custom');
              setDateFrom(e.target.value);
            }}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700"
          />
          <span className="text-slate-400">to</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDatePreset('custom');
              setDateTo(e.target.value);
            }}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700"
          />
        </div>
      </div>

      {/* 8-Card KPI Grid with Real Previous-Period Deltas */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Total Spend"
          value={formatMarketingCurrency(currentKpi.spendPaise, currency)}
          deltaPct={prevTotals ? computeDeltaPct(currentKpi.spendPaise, prevTotals.spendPaise) : null}
          icon={IndianRupee}
          accent="text-[#635BDB] bg-indigo-50"
        />
        <KpiCard
          label="Impressions"
          value={currentKpi.impressions.toLocaleString('en-IN')}
          deltaPct={prevTotals ? computeDeltaPct(currentKpi.impressions, prevTotals.impressions) : null}
          icon={Eye}
          accent="text-emerald-600 bg-emerald-50"
        />
        <KpiCard
          label="Clicks"
          value={currentKpi.clicks.toLocaleString('en-IN')}
          deltaPct={prevTotals ? computeDeltaPct(currentKpi.clicks, prevTotals.clicks) : null}
          icon={MousePointerClick}
          accent="text-sky-600 bg-sky-50"
        />
        <KpiCard
          label="CTR"
          value={`${currentKpi.ctrPct.toFixed(2)}%`}
          deltaPct={prevTotals ? computeDeltaPct(currentKpi.ctrPct, prevTotals.ctrPct) : null}
          icon={Percent}
          accent="text-slate-700 bg-slate-100"
        />
        <KpiCard
          label="Average CPC"
          value={formatMarketingCurrency(currentKpi.avgCpcPaise, currency)}
          deltaPct={prevTotals ? computeDeltaPct(currentKpi.avgCpcPaise, prevTotals.avgCpcPaise) : null}
          icon={Activity}
          accent="text-violet-600 bg-violet-50"
        />
        <KpiCard
          label="Conversions"
          value={currentKpi.conversions.toLocaleString('en-IN')}
          deltaPct={prevTotals ? computeDeltaPct(currentKpi.conversions, prevTotals.conversions) : null}
          icon={Target}
          accent="text-amber-600 bg-amber-50"
        />
        <KpiCard
          label="Conversion Rate"
          value={`${currentKpi.conversionRatePct.toFixed(2)}%`}
          deltaPct={
            prevTotals
              ? computeDeltaPct(currentKpi.conversionRatePct, prevTotals.conversionRatePct)
              : null
          }
          icon={Percent}
          accent="text-teal-600 bg-teal-50"
        />
        <KpiCard
          label="Cost Per Conversion"
          value={formatMarketingCurrency(currentKpi.costPerConversionPaise, currency)}
          deltaPct={
            prevTotals
              ? computeDeltaPct(
                  currentKpi.costPerConversionPaise,
                  prevTotals.costPerConversionPaise
                )
              : null
          }
          icon={IndianRupee}
          accent="text-rose-600 bg-rose-50"
        />
      </div>

      {/* Multi-Chart Analytics Grid (All 6 Graphs Visible Simultaneously) */}
      <GoogleAdsChartsGrid
        dailyPoints={dailyPoints}
        campaigns={rangedCampaigns}
        currency={currency}
        dateFrom={dateFrom}
        dateTo={dateTo}
      />

      {/* Executive Command Center Panels (Health, Optimization Score, Conversions, Budgets, Keywords, Search Terms, Ads) */}
      {selectedAccount && (
        <GoogleAdsCommandCenterPanels
          accountId={selectedAccount.id}
          customerId={selectedAccount.externalAccountId}
          isConnected={isConnected}
          actualSpendPaise={currentKpi.spendPaise}
          recordedDays={dailyPoints.length}
          currency={currency}
        />
      )}

      {/* Phase 2 Advanced Intelligence Center (Devices, Geography, Ads, Quality Score, Compare, Alerts, Insights) */}
      {selectedAccount && (
        <GoogleAdsIntelligenceHub
          accountId={selectedAccount.id}
          customerId={selectedAccount.externalAccountId}
          isConnected={isConnected}
          dateFrom={dateFrom}
          dateTo={dateTo}
          currency={currency}
          campaigns={rangedCampaigns}
          currentPeriod={{
            spendPaise: currentKpi.spendPaise,
            impressions: currentKpi.impressions,
            clicks: currentKpi.clicks,
            conversions: currentKpi.conversions,
          }}
          previousPeriod={prevTotals}
          recordedDays={dailyPoints.length}
          syncLogs={data.syncLogs}
        />
      )}

      {/* Phase 3 Optimization & Audit Intelligence (Executive Summary, Search Terms, Landing Pages, Auction Share, Change History) */}
      {selectedAccount && (
        <GoogleAdsPhase3Panel
          accountId={selectedAccount.id}
          customerId={selectedAccount.externalAccountId}
          isConnected={isConnected}
          dateFrom={dateFrom}
          dateTo={dateTo}
          currency={currency}
          campaigns={rangedCampaigns}
          currentPeriod={{
            spendPaise: currentKpi.spendPaise,
            impressions: currentKpi.impressions,
            clicks: currentKpi.clicks,
            conversions: currentKpi.conversions,
          }}
          previousPeriod={prevTotals}
        />
      )}

      {/* Phase 4 Conversion Intelligence & Attribution Analytics */}
      {selectedAccount && (
        <GoogleAdsPhase4Panel
          accountId={selectedAccount.id}
          customerId={selectedAccount.externalAccountId}
          isConnected={isConnected}
          dateFrom={dateFrom}
          dateTo={dateTo}
          currency={currency}
          previousConversions={prevTotals ? prevTotals.conversions : null}
        />
      )}

      {/* Phase 5 Unified Marketing Intelligence (Google Ads + Website + CRM — no GA4/GTM) */}
      <GoogleAdsPhase5UnifiedPanel
        dateFrom={dateFrom}
        dateTo={dateTo}
        currency={currency}
      />

      {/* Compact Manual Sync Panel */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <RefreshCw className="h-4 w-4 text-[#635BDB]" />
              <h2 className="text-sm font-semibold text-slate-900">
                Manual Synchronization
              </h2>
            </div>
            <p className="text-xs text-slate-500">
              Account:{' '}
              <span className="font-mono font-semibold text-slate-700">
                {selectedAccount ? selectedAccount.externalAccountId : 'None'}
              </span>{' '}
              · Window: {dateFrom} to {dateTo}
            </p>
          </div>
          <button
            type="button"
            onClick={handleManualSync}
            disabled={isPending || isSyncing || !selectedAccountId}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[10px] bg-[#635BDB] px-4 text-xs font-medium text-white shadow-sm transition hover:bg-[#5249C9] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            {isSyncing ? 'Synchronizing...' : 'Run Sync'}
          </button>
        </div>
      </div>

      {/* Campaign Performance Table */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Campaign Performance ({filteredCampaigns.length})
            </h2>
            <p className="text-[11px] text-slate-500">
              Click any campaign row to inspect detailed metrics.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search campaigns..."
                className="h-8 w-48 rounded-lg border border-slate-200 bg-white pl-8 pr-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#635BDB] focus:outline-none"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-[#635BDB] focus:outline-none"
            >
              <option value="ALL">All Statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="PAUSED">Paused</option>
              <option value="COMPLETED">Completed</option>
            </select>
            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  buildCampaignPerformanceCsv(filteredCampaigns),
                  `google-ads-campaigns-${dateFrom}-to-${dateTo}.csv`
                )
              }
              disabled={filteredCampaigns.length === 0}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              Campaigns CSV
            </button>
            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  buildDateWiseMetricsCsv(dailyPoints),
                  `google-ads-daily-${dateFrom}-to-${dateTo}.csv`
                )
              }
              disabled={dailyPoints.length === 0}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              Daily CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Printer className="h-3.5 w-3.5" />
              PDF
            </button>
          </div>
        </div>

        {filteredCampaigns.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              title="No campaigns match your view"
              description={
                data.campaigns.length === 0
                  ? 'Run Manual Synchronization above to import campaigns from your connected Google Ads account.'
                  : 'Try adjusting your search query or status filter.'
              }
            />
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                <tr>
                  <th className="px-3 py-2.5 text-left">Campaign</th>
                  <th className="px-3 py-2.5 text-left">Status</th>
                  <SortableTh
                    label="Impressions"
                    active={sortKey === 'impressions'}
                    onClick={() => toggleSort('impressions')}
                  />
                  <SortableTh
                    label="Clicks"
                    active={sortKey === 'clicks'}
                    onClick={() => toggleSort('clicks')}
                  />
                  <th className="px-3 py-2.5 text-right">CTR</th>
                  <th className="px-3 py-2.5 text-right">Avg. CPC</th>
                  <SortableTh
                    label="Spend"
                    active={sortKey === 'actualSpendPaise'}
                    onClick={() => toggleSort('actualSpendPaise')}
                  />
                  <SortableTh
                    label="Conversions"
                    active={sortKey === 'conversionsCount'}
                    onClick={() => toggleSort('conversionsCount')}
                  />
                  <th className="px-3 py-2.5 text-right">Conv. Rate</th>
                  <th className="px-3 py-2.5 text-right">Cost / Conv.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {filteredCampaigns.map((c) => {
                  const rowKpi = computeKpiSummary({
                    spendPaise: c.actualSpendPaise,
                    impressions: c.impressions,
                    clicks: c.clicks,
                    conversions: c.conversionsCount,
                  });
                  return (
                  <tr
                    key={c.id}
                    onClick={() => setActiveCampaign(c)}
                    className="cursor-pointer transition hover:bg-indigo-50/40"
                  >
                    <td className="px-3 py-3">
                      <Link
                        href={`/marketing/google-ads/campaigns/${c.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-medium text-slate-900 hover:text-[#635BDB] hover:underline"
                      >
                        {c.name}
                      </Link>
                      <div className="font-mono text-[10px] text-slate-400">
                        ID: {c.externalCampaignId || c.code}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <CampaignStatusBadge status={c.status} />
                    </td>
                    <td className="px-3 py-3 text-right text-slate-700">
                      {c.impressions.toLocaleString('en-IN')}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-700">
                      {c.clicks.toLocaleString('en-IN')}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-600">
                      {computeCtr(c.clicks, c.impressions)}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-600">
                      {formatMarketingCurrency(
                        computeAvgCpcPaise(c.actualSpendPaise, c.clicks),
                        c.currency
                      )}
                    </td>
                    <td className="px-3 py-3 text-right font-semibold text-slate-900">
                      {formatMarketingCurrency(c.actualSpendPaise, c.currency)}
                    </td>
                    <td className="px-3 py-3 text-right font-medium text-slate-800">
                      {c.conversionsCount.toLocaleString('en-IN')}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-600">
                      {c.clicks > 0 ? `${rowKpi.conversionRatePct.toFixed(2)}%` : '0.00%'}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-600">
                      {c.conversionsCount > 0
                        ? formatMarketingCurrency(rowKpi.costPerConversionPaise, c.currency)
                        : '—'}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Sync History + Account Configuration */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm xl:col-span-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Synchronization History ({data.syncLogs.length})
          </h2>
          {data.syncLogs.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              No synchronization runs logged yet.
            </p>
          ) : (
            <div className="mt-3 space-y-2 text-xs">
              {data.syncLogs.map((log) => {
                const isExpanded = expandedLogId === log.id;
                const ok = log.status === 'COMPLETED';
                return (
                  <div
                    key={log.id}
                    className="overflow-hidden rounded-xl border border-slate-200/70 bg-slate-50/40"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedLogId(isExpanded ? null : log.id)
                      }
                      className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition hover:bg-slate-50"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {ok ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                        ) : (
                          <XCircle className="h-4 w-4 shrink-0 text-rose-500" />
                        )}
                        <span className="font-semibold text-slate-800">
                          {log.syncType}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            ok
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {log.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-slate-500 shrink-0">
                        <span>
                          {log.campaignsSynced} campaigns · {log.metricsUpserted} metrics
                        </span>
                        <span>{formatTimestamp(log.startedAt)}</span>
                        {isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                      </div>
                    </button>
                    {isExpanded && (
                      <div className="border-t border-slate-200/70 bg-white px-4 py-3 text-[11px] text-slate-600 space-y-1">
                        <div>
                          <span className="font-medium text-slate-700">Started:</span>{' '}
                          {formatTimestamp(log.startedAt)}
                        </div>
                        {log.completedAt && (
                          <div>
                            <span className="font-medium text-slate-700">Completed:</span>{' '}
                            {formatTimestamp(log.completedAt)}
                          </div>
                        )}
                        {log.errorSummary && (
                          <div className="rounded-md bg-rose-50 px-2.5 py-1.5 text-rose-700">
                            {log.errorSummary}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Account Configuration */}
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2">
            <Settings2 className="h-4 w-4 text-[#635BDB]" />
            <h2 className="text-sm font-semibold text-slate-900">
              Account Connection
            </h2>
          </div>

          {data.accounts.length === 0 ? (
            <div className="mt-4">
              <EmptyState
                title="No authorized accounts"
                description="Connect a Google Ads account using OAuth 2.0 above."
              />
            </div>
          ) : (
            <form onSubmit={handleUpdateSubAccount} className="mt-4 space-y-3 text-xs">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Authorized Account
                </label>
                <select
                  value={selectedAccountId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedAccountId(id);
                    const found = data.accounts.find((a) => a.id === id);
                    setExtAccountInput(found?.externalAccountId ?? '');
                  }}
                  className="h-9 w-full rounded-[10px] border border-slate-200 bg-white px-2.5 text-slate-800"
                >
                  {data.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.accountName} ({a.externalAccountId})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Customer ID
                </label>
                <input
                  type="text"
                  value={extAccountInput}
                  onChange={(e) => setExtAccountInput(e.target.value)}
                  className="h-9 w-full rounded-[10px] border border-slate-200 px-3 font-mono text-slate-800"
                />
              </div>
              {selectedAccount?.createdAt && (
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>Connected</span>
                  <span>{formatTimestamp(selectedAccount.createdAt)}</span>
                </div>
              )}
              <button
                type="submit"
                disabled={isPending}
                className="h-9 w-full rounded-[10px] border border-slate-200 bg-white px-4 font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                Save Account Selection
              </button>
              <div className="flex items-center gap-1.5 pt-1 text-[10px] text-slate-400">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                Tokens remain AES-256-GCM encrypted server-side.
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Campaign Detail Slide-Over Drawer */}
      {activeCampaign && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/25 backdrop-blur-[1px]"
          onClick={() => setActiveCampaign(null)}
        >
          <div
            className="h-full w-full max-w-md overflow-y-auto bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <CampaignStatusBadge status={activeCampaign.status} />
                <h2 className="mt-2 text-lg font-semibold text-slate-900">
                  {activeCampaign.name}
                </h2>
                <p className="mt-0.5 font-mono text-xs text-slate-400">
                  Campaign ID: {activeCampaign.externalCampaignId || activeCampaign.code}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveCampaign(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-3">
              <DrawerStat
                label="Total Spend"
                value={formatMarketingCurrency(
                  activeCampaign.actualSpendPaise,
                  activeCampaign.currency
                )}
              />
              <DrawerStat
                label="Conversions"
                value={activeCampaign.conversionsCount.toLocaleString('en-IN')}
              />
              <DrawerStat
                label="Impressions"
                value={activeCampaign.impressions.toLocaleString('en-IN')}
              />
              <DrawerStat
                label="Clicks"
                value={activeCampaign.clicks.toLocaleString('en-IN')}
              />
              <DrawerStat
                label="CTR"
                value={computeCtr(
                  activeCampaign.clicks,
                  activeCampaign.impressions
                )}
              />
              <DrawerStat
                label="Avg. CPC"
                value={formatMarketingCurrency(
                  computeAvgCpcPaise(
                    activeCampaign.actualSpendPaise,
                    activeCampaign.clicks
                  ),
                  activeCampaign.currency
                )}
              />
            </div>

            <div className="mt-6 space-y-2 rounded-xl border border-slate-100 bg-slate-50 p-4 text-xs text-slate-600">
              <div className="flex justify-between">
                <span>Start Date</span>
                <span className="font-medium text-slate-800">
                  {activeCampaign.startDate}
                </span>
              </div>
              {activeCampaign.endDate && (
                <div className="flex justify-between">
                  <span>End Date</span>
                  <span className="font-medium text-slate-800">
                    {activeCampaign.endDate}
                  </span>
                </div>
              )}
              {activeCampaign.landingPageUrl && (
                <div className="flex justify-between gap-4">
                  <span>Landing Page</span>
                  <span className="truncate font-medium text-slate-800">
                    {activeCampaign.landingPageUrl}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  deltaPct,
  icon: Icon,
  accent,
}: {
  label: string;
  value: string;
  deltaPct?: number | null;
  icon: typeof IndianRupee;
  accent: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm transition hover:border-slate-300">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-slate-500">{label}</span>
        <div className={`flex h-7 w-7 items-center justify-center rounded-lg ${accent}`}>
          <Icon className="h-3.5 w-3.5" />
        </div>
      </div>
      <div className="mt-2.5 text-xl font-semibold tracking-tight text-slate-900 tabular-nums">
        {value}
      </div>
      {deltaPct !== null && deltaPct !== undefined && (
        <div
          className={`mt-1 text-[11px] font-medium tabular-nums ${
            deltaPct >= 0 ? 'text-emerald-600' : 'text-rose-600'
          }`}
        >
          {deltaPct >= 0 ? '+' : ''}
          {deltaPct.toFixed(1)}% vs prev. period
        </div>
      )}
    </div>
  );
}

function SortableTh({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <th className="px-3 py-2.5 text-right">
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex items-center gap-1 font-medium transition hover:text-slate-900 ${
          active ? 'text-[#635BDB]' : 'text-slate-500'
        }`}
      >
        {label}
        <ArrowUpDown className="h-3 w-3" />
      </button>
    </th>
  );
}

function DrawerStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-200/80 bg-white p-3">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="mt-1 text-base font-semibold text-slate-900 tabular-nums">
        {value}
      </div>
    </div>
  );
}
