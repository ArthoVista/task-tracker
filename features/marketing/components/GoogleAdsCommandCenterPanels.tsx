'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Gift,
  Lightbulb,
  Megaphone,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
} from 'lucide-react';
import type { GoogleAdsOverviewSnapshotDTO } from '../lib/google-ads/overview';
import { computeKpiSummary, computeMonthEndSpendProjection } from '../lib/google-ads/analytics-math';
import { formatMarketingCurrency } from '../lib/formulas';

function prettyEnum(val: string): string {
  return val
    .toLowerCase()
    .split('_')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

export function GoogleAdsCommandCenterPanels({
  accountId,
  customerId,
  isConnected,
  actualSpendPaise = 0,
  recordedDays = 0,
  currency = 'INR',
}: {
  accountId: string;
  customerId: string;
  isConnected: boolean;
  actualSpendPaise?: number;
  recordedDays?: number;
  currency?: string;
}) {
  const [snapshot, setSnapshot] = useState<GoogleAdsOverviewSnapshotDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kwTab, setKwTab] = useState<'keywords' | 'searchTerms'>('keywords');

  const loadSnapshot = useCallback(async () => {
    if (!accountId || !isConnected) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/marketing/google-ads/overview?accountId=${encodeURIComponent(accountId)}`,
        { cache: 'no-store' }
      );
      const json = (await res.json()) as {
        ok: boolean;
        data?: GoogleAdsOverviewSnapshotDTO;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.data) {
        setError(json.error || `Unable to load overview (HTTP ${res.status}).`);
      } else {
        setSnapshot(json.data);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error loading overview.');
    } finally {
      setLoading(false);
    }
  }, [accountId, isConnected]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const optScorePct =
    snapshot?.health?.optimizationScore !== null &&
    snapshot?.health?.optimizationScore !== undefined
      ? (snapshot.health.optimizationScore * 100).toFixed(1)
      : null;

  const activeConversions = (snapshot?.conversionActions ?? []).filter(
    (c) => c.status === 'ENABLED'
  );
  const nonActiveConversions = (snapshot?.conversionActions ?? []).filter(
    (c) => c.status !== 'ENABLED'
  );

  return (
    <div className="space-y-5">
      {/* Row 1 — Account Health · Optimization Score · Conversion Tracking Status */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Account Health */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <h2 className="text-sm font-semibold text-slate-900">Account Health</h2>
            </div>
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              disabled={loading || !isConnected}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
              title="Refresh live account overview"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <div className="mt-4 space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Customer ID</span>
              <span className="font-mono font-semibold text-slate-900">
                {snapshot?.health?.customerId || customerId || '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Account Status</span>
              <span className="font-semibold text-emerald-700">
                {snapshot?.health?.status
                  ? prettyEnum(snapshot.health.status)
                  : isConnected
                    ? loading
                      ? 'Checking...'
                      : 'Connected'
                    : 'Not Connected'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Open Recommendations</span>
              <span className="font-semibold text-slate-900">
                {snapshot ? snapshot.recommendations.length : '—'}
              </span>
            </div>
            {error && (
              <div className="mt-2 rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700">
                {error}
              </div>
            )}
          </div>
        </div>

        {/* Optimization Score */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <Sparkles className="h-4 w-4" />
            </div>
            <h2 className="text-sm font-semibold text-slate-900">Optimization Score</h2>
          </div>
          <div className="mt-4">
            {optScorePct !== null ? (
              <>
                <div className="text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
                  {optScorePct}%
                </div>
                <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-[#4F46E5] transition-all"
                    style={{ width: `${Math.min(100, Number(optScorePct))}%` }}
                  />
                </div>
                <p className="mt-2 text-[11px] text-slate-500">
                  Reported directly by Google Ads API v26 (`customer.optimization_score`).
                </p>
              </>
            ) : (
              <p className="text-xs text-slate-500">
                {loading
                  ? 'Loading optimization score...'
                  : snapshot?.sectionErrors.health
                    ? `Unavailable: ${snapshot.sectionErrors.health}`
                    : 'Not returned by Google Ads API for this account.'}
              </p>
            )}
          </div>
        </div>

        {/* Conversion Tracking Status */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                <Target className="h-4 w-4" />
              </div>
              <h2 className="text-sm font-semibold text-slate-900">
                Conversion Tracking
              </h2>
            </div>
            <a
              href="https://ads.google.com/aw/conversions"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline"
            >
              Manage <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <div className="mt-4 space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Enabled Actions</span>
              <span className="font-semibold text-emerald-700">
                {snapshot ? activeConversions.length : '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Other / Inactive</span>
              <span className="font-semibold text-slate-700">
                {snapshot ? nonActiveConversions.length : '—'}
              </span>
            </div>
            {snapshot?.conversionActions.slice(0, 3).map((ca) => (
              <div
                key={ca.id}
                className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px]"
              >
                <span className="truncate font-medium text-slate-700">{ca.name}</span>
                <span className="ml-2 shrink-0 text-slate-500">
                  {prettyEnum(ca.status)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Row 4 — Search Trends & Recommendations */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-sky-600">
                <Search className="h-4 w-4" />
              </div>
              <h2 className="text-base font-semibold text-slate-900">
                Search Trends & Market Insights
              </h2>
            </div>
            <a
              href="https://ads.google.com/aw/keywordplanner/home"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline"
            >
              Keyword Planner <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-slate-600">
            Market-wide search trend cards require Google Ads Keyword Planning API permissions
            (Standard access tier). To avoid showing fabricated search volume numbers, open
            Keyword Planner directly in Google Ads.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-50 text-violet-600">
                <Lightbulb className="h-4 w-4" />
              </div>
              <h2 className="text-base font-semibold text-slate-900">
                Recommendations ({snapshot?.recommendations.length ?? 0})
              </h2>
            </div>
            <a
              href="https://ads.google.com/aw/recommendations"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline"
            >
              View in Google Ads <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <div className="mt-3 space-y-2">
            {!snapshot || snapshot.recommendations.length === 0 ? (
              <p className="text-xs text-slate-500">
                {loading
                  ? 'Loading recommendations...'
                  : 'No open recommendations returned by Google Ads API (read-only mode; no auto-apply changes made).'}
              </p>
            ) : (
              snapshot.recommendations.slice(0, 5).map((r) => (
                <div
                  key={r.resourceName}
                  className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
                >
                  <span className="font-medium text-slate-800">{prettyEnum(r.type)}</span>
                  <span className="text-[11px] text-slate-500">Read-only</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Row 5 — Billing Overview & Promotions */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                <CreditCard className="h-4 w-4" />
              </div>
              <h2 className="text-base font-semibold text-slate-900">
                Billing Overview
              </h2>
            </div>
            <a
              href="https://ads.google.com/aw/billing/summary"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline"
            >
              Google Ads Billing <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <div className="mt-3 space-y-2 text-xs text-slate-600">
            {snapshot?.billingSetups.length ? (
              snapshot.billingSetups.map((bs) => (
                <div
                  key={bs.id}
                  className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2"
                >
                  <span className="font-medium text-slate-700">
                    Billing Setup #{bs.id}
                  </span>
                  <span className="font-semibold text-slate-900">
                    {prettyEnum(bs.status)}
                  </span>
                </div>
              ))
            ) : (
              <p className="text-slate-500">
                {loading
                  ? 'Checking billing setup status...'
                  : 'Detailed balance, cards, and invoices are not exposed via read-only API. Manage payments directly in Google Ads Billing.'}
              </p>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-pink-50 text-pink-600">
                <Gift className="h-4 w-4" />
              </div>
              <h2 className="text-base font-semibold text-slate-900">
                Promotions & Ad Credits
              </h2>
            </div>
            <a
              href="https://ads.google.com/aw/billing/promotions"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline"
            >
              View in Google Ads <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-slate-600">
            Google Ads API does not expose active promotional offer credits or spend-threshold
            progress bars. View available offers directly inside Google Ads Billing → Promotions.
          </p>
        </div>
      </div>

      {/* Budget Intelligence (Daily Budget vs Actual Spend + Projection) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Budget Intelligence
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Daily campaign budgets kept strictly separate from actual spend
            </p>
          </div>
          {(() => {
            const proj = computeMonthEndSpendProjection({
              actualSpendPaise,
              recordedDays,
            });
            return recordedDays > 0 ? (
              <div className="rounded-lg border border-indigo-100 bg-indigo-50 px-3 py-1.5 text-xs text-indigo-900">
                <span className="font-medium">Projected Month-End:</span>{' '}
                <span className="font-bold tabular-nums">
                  {formatMarketingCurrency(proj.projectedMonthEndPaise, currency)}
                </span>{' '}
                <span className="text-[10px] text-indigo-600">
                  ({formatMarketingCurrency(proj.dailyAvgPaise, currency)}/day avg · Projection)
                </span>
              </div>
            ) : null;
          })()}
        </div>

        {!snapshot || snapshot.budgets.length === 0 ? (
          <p className="mt-4 text-xs text-slate-500">
            {loading
              ? 'Loading campaign daily budgets...'
              : 'No campaign daily budgets returned yet.'}
          </p>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {snapshot.budgets.map((b) => (
              <div
                key={b.campaignId}
                className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5 text-xs"
              >
                <div className="truncate font-semibold text-slate-800" title={b.campaignName}>
                  {b.campaignName}
                </div>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className="text-slate-500">Daily Budget</span>
                  <span className="text-sm font-bold text-slate-900 tabular-nums">
                    {formatMarketingCurrency(b.dailyBudgetPaise, currency)}/day
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Keywords & Search Terms Analytics (Strictly Separated Tabs) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Keywords & Search Terms Analytics
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Last 30 days · Keywords and actual user search terms kept strictly separate
            </p>
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setKwTab('keywords')}
              className={`rounded-md px-3 py-1.5 font-medium transition ${
                kwTab === 'keywords'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Keywords ({snapshot?.keywords.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setKwTab('searchTerms')}
              className={`rounded-md px-3 py-1.5 font-medium transition ${
                kwTab === 'searchTerms'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Search Terms ({snapshot?.searchTerms.length ?? 0})
            </button>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          {kwTab === 'keywords' ? (
            !snapshot || snapshot.keywords.length === 0 ? (
              <p className="py-4 text-xs text-slate-500">
                {loading
                  ? 'Loading top keywords...'
                  : snapshot?.sectionErrors.keywords
                    ? `Unavailable: ${snapshot.sectionErrors.keywords}`
                    : 'No keyword metrics returned in the last 30 days.'}
              </p>
            ) : (
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-[11px] font-medium text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left">Keyword</th>
                    <th className="px-3 py-2 text-left">Match</th>
                    <th className="px-3 py-2 text-right">Impr.</th>
                    <th className="px-3 py-2 text-right">Clicks</th>
                    <th className="px-3 py-2 text-right">CTR</th>
                    <th className="px-3 py-2 text-right">Spend</th>
                    <th className="px-3 py-2 text-right">Conv.</th>
                    <th className="px-3 py-2 text-right">Cost/Conv</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {snapshot.keywords.map((kw, idx) => {
                    const k = computeKpiSummary(kw);
                    return (
                      <tr key={`${kw.text}-${idx}`}>
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {kw.text}
                          <div className="text-[10px] text-slate-400">{kw.campaignName}</div>
                        </td>
                        <td className="px-3 py-2 text-slate-600">{prettyEnum(kw.matchType)}</td>
                        <td className="px-3 py-2 text-right">{k.impressions.toLocaleString('en-IN')}</td>
                        <td className="px-3 py-2 text-right">{k.clicks.toLocaleString('en-IN')}</td>
                        <td className="px-3 py-2 text-right">{k.ctrPct.toFixed(2)}%</td>
                        <td className="px-3 py-2 text-right font-medium">{formatMarketingCurrency(k.spendPaise, currency)}</td>
                        <td className="px-3 py-2 text-right">{k.conversions}</td>
                        <td className="px-3 py-2 text-right">{formatMarketingCurrency(k.costPerConversionPaise, currency)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          ) : !snapshot || snapshot.searchTerms.length === 0 ? (
            <p className="py-4 text-xs text-slate-500">
              {loading
                ? 'Loading search terms...'
                : snapshot?.sectionErrors.searchTerms
                  ? `Unavailable: ${snapshot.sectionErrors.searchTerms}`
                  : 'No search term metrics returned in the last 30 days.'}
            </p>
          ) : (
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-[11px] font-medium text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left">Search Term</th>
                  <th className="px-3 py-2 text-right">Impr.</th>
                  <th className="px-3 py-2 text-right">Clicks</th>
                  <th className="px-3 py-2 text-right">CTR</th>
                  <th className="px-3 py-2 text-right">Spend</th>
                  <th className="px-3 py-2 text-right">Conv.</th>
                  <th className="px-3 py-2 text-right">Cost/Conv</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {snapshot.searchTerms.map((st, idx) => {
                  const k = computeKpiSummary(st);
                  return (
                    <tr key={`${st.searchTerm}-${idx}`}>
                      <td className="px-3 py-2 font-medium text-slate-900">
                        {st.searchTerm}
                        <div className="text-[10px] text-slate-400">{st.campaignName}</div>
                      </td>
                      <td className="px-3 py-2 text-right">{k.impressions.toLocaleString('en-IN')}</td>
                      <td className="px-3 py-2 text-right">{k.clicks.toLocaleString('en-IN')}</td>
                      <td className="px-3 py-2 text-right">{k.ctrPct.toFixed(2)}%</td>
                      <td className="px-3 py-2 text-right font-medium">{formatMarketingCurrency(k.spendPaise, currency)}</td>
                      <td className="px-3 py-2 text-right">{k.conversions}</td>
                      <td className="px-3 py-2 text-right">{formatMarketingCurrency(k.costPerConversionPaise, currency)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Row 6 — Ads Overview & Ad Health */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Megaphone className="h-4 w-4 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Ads Overview & Policy Health ({snapshot?.ads.length ?? 0})
            </h2>
          </div>
          <span className="text-[11px] text-slate-500">Last 30 days · Read-only</span>
        </div>

        {!snapshot || snapshot.ads.length === 0 ? (
          <p className="mt-4 text-xs text-slate-500">
            {loading
              ? 'Loading ads and policy statuses...'
              : 'No active ads returned in the last 30 days.'}
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-[11px] font-medium text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left">Ad</th>
                  <th className="px-3 py-2 text-left">Campaign / Group</th>
                  <th className="px-3 py-2 text-left">Policy</th>
                  <th className="px-3 py-2 text-right">Impr.</th>
                  <th className="px-3 py-2 text-right">Clicks</th>
                  <th className="px-3 py-2 text-right">CTR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {snapshot.ads.map((ad) => {
                  const approved = ad.approvalStatus === 'APPROVED';
                  return (
                    <tr key={ad.id}>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-900">{ad.name}</div>
                        <div className="text-[10px] text-slate-400">
                          {prettyEnum(ad.type)} · {prettyEnum(ad.status)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">
                        <div>{ad.campaignName}</div>
                        <div className="text-[10px] text-slate-400">{ad.adGroupName}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            approved
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {approved ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : (
                            <AlertTriangle className="h-3 w-3" />
                          )}
                          {prettyEnum(ad.approvalStatus)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-700">
                        {ad.impressions.toLocaleString('en-IN')}
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-700">
                        {ad.clicks.toLocaleString('en-IN')}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-slate-900">
                        {(ad.ctr * 100).toFixed(2)}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
