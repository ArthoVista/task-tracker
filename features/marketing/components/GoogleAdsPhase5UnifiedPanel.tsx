'use client';

import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Download,
  Filter,
  GitMerge,
  Layers,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { formatMarketingCurrency } from '../lib/formulas';
import {
  buildUnifiedMarketingCsv,
  type UnifiedMarketingSummaryDTO,
} from '../lib/google-ads/phase5-unified-engine';

type UnifiedTab = 'overview' | 'campaigns' | 'sources' | 'health';

interface Props {
  dateFrom: string;
  dateTo: string;
  currency: string;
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

export function GoogleAdsPhase5UnifiedPanel({
  dateFrom,
  dateTo,
  currency,
}: Props) {
  const [tab, setTab] = useState<UnifiedTab>('overview');
  const [data, setData] = useState<UnifiedMarketingSummaryDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadUnified = async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ dateFrom, dateTo });
      const res = await fetch(`/api/marketing/google-ads/unified?${qs}`, {
        cache: 'no-store',
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: UnifiedMarketingSummaryDTO;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.data) {
        setError(json.error || 'Unable to load unified marketing intelligence.');
      } else {
        setData(json.data);
      }
    } catch {
      setError('Network error while loading unified marketing intelligence.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadUnified();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateFrom, dateTo]);

  const TABS: Array<{ key: UnifiedTab; label: string; icon: React.ReactNode }> = [
    { key: 'overview', label: 'Unified Funnel', icon: <Filter className="h-3.5 w-3.5" /> },
    { key: 'campaigns', label: 'Ads + CRM Match', icon: <GitMerge className="h-3.5 w-3.5" /> },
    { key: 'sources', label: 'Lead Sources', icon: <Layers className="h-3.5 w-3.5" /> },
    { key: 'health', label: 'Integration Health', icon: <ShieldCheck className="h-3.5 w-3.5" /> },
  ];

  const t = data?.totals;

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Unified Marketing Intelligence (Google Ads + Website + CRM)
          </h2>
          <p className="text-xs text-slate-500">
            Phase 5 deterministic attribution · {dateFrom} to {dateTo} · Excludes GA4 & GTM
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!data || data.campaigns.length === 0}
            onClick={() =>
              data &&
              downloadCsv(
                buildUnifiedMarketingCsv(data),
                `unified-marketing-${dateFrom}-to-${dateTo}.csv`
              )
            }
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Unified CSV
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadUnified()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="mt-4 flex flex-wrap gap-1.5 border-b border-slate-200/80 pb-3">
        {TABS.map((item) => {
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                active
                  ? 'bg-[#635BDB] text-white shadow-sm'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {item.icon}
              {item.label}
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

      {data && t && (
        <div className="mt-5">
          {/* OVERVIEW & FUNNEL */}
          {tab === 'overview' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[
                  { label: 'Total Ad Spend', value: formatMarketingCurrency(t.spendPaise, currency) },
                  { label: 'Total Clicks', value: t.clicks.toLocaleString('en-IN') },
                  { label: 'Website Leads (CRM)', value: t.totalLeads.toLocaleString('en-IN') },
                  { label: 'Qualified Leads', value: t.qualifiedLeads.toLocaleString('en-IN') },
                  { label: 'Deals Created', value: t.dealsCreated.toLocaleString('en-IN') },
                  {
                    label: 'Verified Revenue',
                    value:
                      t.attributedRevenuePaise > 0
                        ? formatMarketingCurrency(t.attributedRevenuePaise, currency)
                        : 'Not available',
                  },
                  {
                    label: 'Cost Per Lead (CPL)',
                    value:
                      t.costPerLeadPaise !== null
                        ? formatMarketingCurrency(t.costPerLeadPaise, currency)
                        : 'Not available',
                  },
                  {
                    label: 'Cost Per Qualified Lead',
                    value:
                      t.costPerQualifiedLeadPaise !== null
                        ? formatMarketingCurrency(t.costPerQualifiedLeadPaise, currency)
                        : 'Not available',
                  },
                ].map((c) => (
                  <div
                    key={c.label}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-3.5"
                  >
                    <div className="text-[11px] font-medium text-slate-500">
                      {c.label}
                    </div>
                    <div className="mt-1 text-base font-semibold tabular-nums text-slate-900">
                      {c.value}
                    </div>
                  </div>
                ))}
              </div>

              {/* Funnel */}
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/30 p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800">
                    End-to-End Marketing Funnel
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Google Ads Conversions ({t.googleAdsConversions}) kept separate from CRM Leads ({t.totalLeads})
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 md:grid-cols-6">
                  {data.funnel.map((stage, idx) => (
                    <div
                      key={stage.key}
                      className={`relative rounded-xl border p-3 ${
                        stage.available
                          ? 'border-indigo-200/70 bg-white'
                          : 'border-slate-200/70 bg-slate-50/60 opacity-75'
                      }`}
                    >
                      <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                        {stage.label}
                      </div>
                      <div className="mt-1 text-sm font-semibold tabular-nums text-slate-900">
                        {stage.formattedValue}
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-500">
                        {stage.conversionFromPrevPct !== null
                          ? `${stage.conversionFromPrevPct.toFixed(1)}% from prev`
                          : stage.available
                            ? 'Observed'
                            : 'Unavailable'}
                      </div>
                      {idx < data.funnel.length - 1 && (
                        <ArrowRight className="hidden md:block absolute -right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-300 z-10" />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* CAMPAIGN MATCH */}
          {tab === 'campaigns' && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-3 text-[11px] text-slate-600">
                <span>
                  Matched: <strong className="text-emerald-700">{t.matchedLeads}</strong>
                </span>
                <span>
                  Ambiguous: <strong className="text-amber-700">{t.ambiguousLeads}</strong>
                </span>
                <span>
                  Unmatched: <strong className="text-rose-700">{t.unmatchedLeads}</strong>
                </span>
                <span>
                  Duplicates Removed: <strong>{t.duplicateLeadsRemoved}</strong>
                </span>
              </div>

              {data.campaigns.length === 0 ? (
                <EmptyState
                  title="No Google Ads campaigns synced"
                  description="Synchronize Google Ads campaigns to inspect side-by-side CRM attribution."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                      <tr>
                        <th className="px-3 py-2 text-left">Campaign</th>
                        <th className="px-3 py-2 text-right">Spend</th>
                        <th className="px-3 py-2 text-right">Clicks</th>
                        <th className="px-3 py-2 text-right">Ads Conv.</th>
                        <th className="px-3 py-2 text-right">CRM Leads</th>
                        <th className="px-3 py-2 text-right">Qualified</th>
                        <th className="px-3 py-2 text-right">Deals</th>
                        <th className="px-3 py-2 text-right">CPL</th>
                        <th className="px-3 py-2 text-right">ROAS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {data.campaigns.map((c) => (
                        <tr key={c.campaignId}>
                          <td className="px-3 py-2.5 font-medium text-slate-800">{c.campaignName}</td>
                          <td className="px-3 py-2.5 text-right">{formatMarketingCurrency(c.spendPaise, currency)}</td>
                          <td className="px-3 py-2.5 text-right">{c.clicks}</td>
                          <td className="px-3 py-2.5 text-right text-slate-600">{c.googleAdsConversions}</td>
                          <td className="px-3 py-2.5 text-right font-semibold">{c.crmLeads}</td>
                          <td className="px-3 py-2.5 text-right">{c.qualifiedLeads}</td>
                          <td className="px-3 py-2.5 text-right">{c.dealsCreated}</td>
                          <td className="px-3 py-2.5 text-right">
                            {c.costPerLeadPaise !== null
                              ? formatMarketingCurrency(c.costPerLeadPaise, currency)
                              : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            {c.roas !== null ? `${c.roas.toFixed(2)}x` : 'N/A'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {data.highSpendZeroLeadCampaigns.length > 0 && (
                <div className="rounded-xl border border-amber-200/70 bg-amber-50/40 p-3.5 text-xs">
                  <div className="font-semibold text-amber-900">
                    Highest-Spending Campaigns with Zero Matched CRM Leads
                  </div>
                  <div className="mt-1 flex flex-wrap gap-2 text-amber-800">
                    {data.highSpendZeroLeadCampaigns.map((c) => (
                      <span
                        key={c.campaignId}
                        className="rounded-full border border-amber-200 bg-white px-2.5 py-0.5 text-[11px]"
                      >
                        {c.campaignName} · {formatMarketingCurrency(c.spendPaise, currency)}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* LEAD SOURCES */}
          {tab === 'sources' &&
            (data.leadSources.length === 0 ? (
              <EmptyState
                title="No website/CRM leads recorded in range"
                description="Once arthovista.com submits attributed leads to /api/marketing/attribution/ingest, source/medium breakdowns will appear here."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                    <tr>
                      <th className="px-3 py-2 text-left">Source / Medium</th>
                      <th className="px-3 py-2 text-right">Total Leads</th>
                      <th className="px-3 py-2 text-right">Qualified</th>
                      <th className="px-3 py-2 text-right">Deals</th>
                      <th className="px-3 py-2 text-right">Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {data.leadSources.map((s) => (
                      <tr key={s.sourceMedium}>
                        <td className="px-3 py-2.5 font-medium text-slate-800">{s.sourceMedium}</td>
                        <td className="px-3 py-2.5 text-right">{s.totalLeads}</td>
                        <td className="px-3 py-2.5 text-right">{s.qualifiedLeads}</td>
                        <td className="px-3 py-2.5 text-right">{s.dealsCreated}</td>
                        <td className="px-3 py-2.5 text-right">
                          {s.revenuePaise > 0
                            ? formatMarketingCurrency(s.revenuePaise, currency)
                            : 'Not available'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}

          {/* INTEGRATION HEALTH */}
          {tab === 'health' && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3 text-xs">
              {[
                {
                  label: 'Google Ads Connection',
                  value: data.health.googleAdsStatus,
                  note: data.health.googleAdsVerifiedAt
                    ? `Last synced: ${data.health.googleAdsVerifiedAt}`
                    : 'Not yet verified by sync',
                },
                {
                  label: 'Attribution Webhook',
                  value: data.health.attributionEndpointConfigured
                    ? 'CONFIGURED'
                    : 'PENDING SECRET',
                  note: 'POST /api/marketing/attribution/ingest',
                },
                {
                  label: 'Workspace Binding',
                  value: data.health.attributionWorkspaceConfigured
                    ? 'CONFIGURED'
                    : 'MISSING',
                  note: 'Server-side workspace isolation',
                },
                {
                  label: 'Latest Sync Status',
                  value: data.health.lastSyncStatus ?? 'NO RUNS',
                  note: data.health.lastSyncError ?? data.health.lastSyncAt ?? '—',
                },
                {
                  label: 'Missing Identifiers',
                  value: String(data.health.missingIdentifierCount),
                  note: 'Leads missing utm_campaign & click IDs',
                },
                {
                  label: 'Unmatched / Ambiguous',
                  value: `${data.health.unmatchedCount} / ${data.health.ambiguousCount}`,
                  note: `${data.health.crmRecordsInRange} CRM records in range`,
                },
              ].map((card) => (
                <div
                  key={card.label}
                  className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-3.5 space-y-1"
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                    <Activity className="h-3.5 w-3.5" />
                    {card.label}
                  </div>
                  <div className="text-sm font-semibold text-slate-900">
                    {card.value}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {card.note}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
