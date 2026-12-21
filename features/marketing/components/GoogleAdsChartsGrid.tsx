'use client';

import React, { useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  IndianRupee,
  Info,
  MousePointerClick,
  Percent,
  Target,
  TrendingUp,
} from 'lucide-react';
import { formatMarketingCurrency } from '../lib/formulas';
import type { MarketingCampaignDTO } from '../types';

export interface DailyAggregatedPoint {
  date: string;
  impressions: number;
  clicks: number;
  spendPaise: number;
  conversions: number;
}

const PALETTE = [
  '#4F46E5',
  '#0284C7',
  '#059669',
  '#D97706',
  '#DB2777',
  '#7C3AED',
  '#0D9488',
  '#475569',
];

function shortDate(ymd: string): string {
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  const m = months[Number(parts[1]) - 1] ?? parts[1];
  return `${Number(parts[2])} ${m}`;
}

function ChartEmpty({ message }: { message: string }) {
  return (
    <div className="flex h-60 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-6 text-center">
      <BarChart3 className="h-6 w-6 text-slate-300" />
      <p className="mt-2 text-sm text-slate-500">{message}</p>
    </div>
  );
}

/**
 * Large, high-contrast pure-SVG Donut Chart with interactive legend.
 */
function DonutChart({
  segments,
  centerLabel,
  centerValue,
}: {
  segments: Array<{ label: string; value: number; formatted: string; color: string }>;
  centerLabel: string;
  centerValue: string;
}) {
  const total = segments.reduce((acc, s) => acc + s.value, 0);
  const radius = 64;
  const circumference = 2 * Math.PI * radius;

  const arcs = useMemo(() => {
    let cumulative = 0;
    return segments.map((seg) => {
      const pct = total > 0 ? seg.value / total : 0;
      const dash = pct * circumference;
      const offset = -cumulative * circumference;
      cumulative += pct;
      return { ...seg, pct: pct * 100, dash, offset };
    });
  }, [segments, total, circumference]);

  if (total <= 0 || segments.length === 0) {
    return <ChartEmpty message="No positive values in the selected date range." />;
  }

  return (
    <div className="flex flex-col items-center gap-5">
      <div className="relative h-44 w-44 shrink-0">
        <svg viewBox="0 0 160 160" className="h-full w-full -rotate-90">
          <circle
            cx="80"
            cy="80"
            r={radius}
            fill="none"
            stroke="#E2E8F0"
            strokeWidth="22"
          />
          {arcs.map((a) => (
            <circle
              key={a.label}
              cx="80"
              cy="80"
              r={radius}
              fill="none"
              stroke={a.color}
              strokeWidth="22"
              strokeDasharray={`${a.dash} ${circumference}`}
              strokeDashoffset={a.offset}
              className="transition-all duration-300"
            >
              <title>{`${a.label}: ${a.formatted} (${a.pct.toFixed(1)}%)`}</title>
            </circle>
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            {centerLabel}
          </span>
          <span className="mt-1 text-base font-bold text-slate-900 tabular-nums">
            {centerValue}
          </span>
        </div>
      </div>

      <div className="w-full space-y-2 text-xs">
        {arcs.map((a) => (
          <div
            key={a.label}
            className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-50"
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: a.color }}
              />
              <span className="truncate font-medium text-slate-800" title={a.label}>
                {a.label}
              </span>
            </div>
            <div className="shrink-0 tabular-nums text-right whitespace-nowrap">
              <span className="font-semibold text-slate-900">{a.formatted}</span>
              <span className="ml-1.5 text-[11px] font-medium text-slate-500">
                {a.pct.toFixed(1)}%
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function GoogleAdsChartsGrid({
  dailyPoints,
  campaigns,
  currency,
  dateFrom,
  dateTo,
}: {
  dailyPoints: DailyAggregatedPoint[];
  campaigns: MarketingCampaignDTO[];
  currency: string;
  dateFrom?: string;
  dateTo?: string;
}) {
  const [showImpressions, setShowImpressions] = useState(true);
  const [showClicks, setShowClicks] = useState(true);
  const [showConversions, setShowConversions] = useState(true);
  const [hoveredPerfIdx, setHoveredPerfIdx] = useState<number | null>(null);
  const [hoveredSpendIdx, setHoveredSpendIdx] = useState<number | null>(null);

  // Real Executive Performance Highlights (zero fabricated values)
  const highlights = useMemo(() => {
    if (campaigns.length === 0) return null;
    const totalSpendPaise = campaigns.reduce((s, c) => s + (c.actualSpendPaise || 0), 0);
    const totalClicks = campaigns.reduce((s, c) => s + (c.clicks || 0), 0);
    const avgCpcPaise = totalClicks > 0 ? Math.round(totalSpendPaise / totalClicks) : 0;

    const bySpend = [...campaigns].sort((a, b) => b.actualSpendPaise - a.actualSpendPaise)[0];
    const byConv = [...campaigns].sort((a, b) => b.conversionsCount - a.conversionsCount)[0];
    const byCtr = [...campaigns]
      .map((c) => ({
        name: c.name,
        ctr: c.impressions > 0 ? (c.clicks / c.impressions) * 100 : 0,
      }))
      .sort((a, b) => b.ctr - a.ctr)[0];

    return {
      highestSpend: bySpend,
      highestCtr: byCtr,
      mostConv: byConv,
      avgCpcPaise,
      totalCampaigns: campaigns.length,
    };
  }, [campaigns]);

  // Expected calendar days inside selected window (for honest data coverage message)
  const expectedDays = useMemo(() => {
    if (!dateFrom || !dateTo) return null;
    const a = Date.parse(`${dateFrom}T00:00:00Z`);
    const b = Date.parse(`${dateTo}T00:00:00Z`);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
    return Math.round((b - a) / 86_400_000) + 1;
  }, [dateFrom, dateTo]);

  // Chart A — Performance Over Time (large, crisp axes & rich hover tooltip)
  const perfPaths = useMemo(() => {
    const W = 820;
    const H = 260;
    const PAD_L = 56;
    const PAD_R = 28;
    const PAD_T = 22;
    const PAD_B = 40;
    const plotW = W - PAD_L - PAD_R;
    const plotH = H - PAD_T - PAD_B;

    const maxImp = Math.max(...dailyPoints.map((p) => p.impressions), 1);
    const maxClk = Math.max(...dailyPoints.map((p) => p.clicks), 1);
    const maxConv = Math.max(...dailyPoints.map((p) => p.conversions), 1);

    const getX = (idx: number) =>
      dailyPoints.length === 1
        ? PAD_L + plotW / 2
        : PAD_L + (idx / (dailyPoints.length - 1)) * plotW;

    const buildPath = (getter: (p: DailyAggregatedPoint) => number, maxV: number) =>
      dailyPoints
        .map((p, idx) => {
          const x = getX(idx);
          const y = PAD_T + plotH - (getter(p) / maxV) * plotH;
          return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
        })
        .join(' ');

    return {
      W,
      H,
      PAD_L,
      PAD_R,
      PAD_T,
      PAD_B,
      plotW,
      plotH,
      maxImp,
      maxClk,
      maxConv,
      getX,
      impPath: buildPath((p) => p.impressions, maxImp),
      clkPath: buildPath((p) => p.clicks, maxClk),
      convPath: buildPath((p) => p.conversions, maxConv),
    };
  }, [dailyPoints]);

  // Chart B — Spend & Conversion Trend
  const spendMax = Math.max(...dailyPoints.map((p) => p.spendPaise), 1);
  const convMax = Math.max(...dailyPoints.map((p) => p.conversions), 1);

  // Chart C — Campaign Spend Distribution
  const totalSpendPaise = campaigns.reduce((s, c) => s + (c.actualSpendPaise || 0), 0);
  const spendSegments = campaigns
    .filter((c) => c.actualSpendPaise > 0)
    .sort((a, b) => b.actualSpendPaise - a.actualSpendPaise)
    .slice(0, 6)
    .map((c, idx) => ({
      label: c.name,
      value: c.actualSpendPaise,
      formatted: formatMarketingCurrency(c.actualSpendPaise, currency),
      color: PALETTE[idx % PALETTE.length],
    }));

  // Chart D — Clicks vs Conversions
  const maxClkConv = Math.max(
    ...campaigns.flatMap((c) => [c.clicks, c.conversionsCount]),
    1
  );

  // Chart E — Campaign CTR Comparison (sorted descending by CTR)
  const ctrRows = [...campaigns]
    .map((c) => ({
      id: c.id,
      name: c.name,
      ctr: c.impressions > 0 ? (c.clicks / c.impressions) * 100 : 0,
      avgCpcPaise: c.clicks > 0 ? Math.round(c.actualSpendPaise / c.clicks) : 0,
    }))
    .sort((a, b) => b.ctr - a.ctr)
    .slice(0, 8);
  const maxCtr = Math.max(...ctrRows.map((r) => r.ctr), 0.1);

  // Chart F — Campaign Status Distribution (only statuses present in real data)
  const statusMap = new Map<string, number>();
  for (const c of campaigns) {
    statusMap.set(c.status, (statusMap.get(c.status) ?? 0) + 1);
  }
  const statusColorMap: Record<string, string> = {
    ACTIVE: '#059669',
    PAUSED: '#D97706',
    COMPLETED: '#475569',
    DRAFT: '#94A3B8',
  };
  const statusSegments = Array.from(statusMap.entries()).map(([status, count]) => ({
    label: status === 'ACTIVE' ? 'Enabled' : status.charAt(0) + status.slice(1).toLowerCase(),
    value: count,
    formatted: `${count}`,
    color: statusColorMap[status] ?? '#4F46E5',
  }));

  const hoveredPerf = hoveredPerfIdx !== null ? dailyPoints[hoveredPerfIdx] : null;
  const hoveredSpend = hoveredSpendIdx !== null ? dailyPoints[hoveredSpendIdx] : null;

  return (
    <div className="space-y-5">
      {/* Executive Performance Highlights */}
      {highlights && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3.5 flex items-center gap-2">
            <Award className="h-4.5 w-4.5 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Performance Highlights
            </h2>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <HighlightItem
              icon={IndianRupee}
              label="Highest Spend"
              value={formatMarketingCurrency(highlights.highestSpend.actualSpendPaise, currency)}
              sub={highlights.highestSpend.name}
              tone="bg-indigo-50 text-indigo-600"
            />
            <HighlightItem
              icon={Percent}
              label="Highest CTR"
              value={`${highlights.highestCtr.ctr.toFixed(2)}%`}
              sub={highlights.highestCtr.name}
              tone="bg-emerald-50 text-emerald-600"
            />
            <HighlightItem
              icon={Target}
              label="Most Conversions"
              value={highlights.mostConv.conversionsCount.toLocaleString('en-IN')}
              sub={highlights.mostConv.name}
              tone="bg-amber-50 text-amber-600"
            />
            <HighlightItem
              icon={MousePointerClick}
              label="Average CPC"
              value={formatMarketingCurrency(highlights.avgCpcPaise, currency)}
              sub="Across selected period"
              tone="bg-sky-50 text-sky-600"
            />
            <HighlightItem
              icon={TrendingUp}
              label="Total Campaigns"
              value={String(highlights.totalCampaigns)}
              sub="Synchronized campaigns"
              tone="bg-slate-100 text-slate-700"
            />
          </div>
        </div>
      )}

      {/* Honest Data Coverage Notice when daily DB history is sparser than selected window */}
      {expectedDays && dailyPoints.length > 0 && dailyPoints.length < expectedDays && (
        <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-2.5 text-xs text-sky-900">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
          <p>
            Showing <strong>{dailyPoints.length}</strong> recorded day
            {dailyPoints.length === 1 ? '' : 's'} with synchronized Google Ads data inside your{' '}
            <strong>{expectedDays}-day</strong> window ({shortDate(dateFrom!)} –{' '}
            {shortDate(dateTo!)}). Missing days are not fabricated.
          </p>
        </div>
      )}

      {/* Row 1 — Full-Width Performance Over Time */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 sm:text-lg">
              Performance Over Time
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Daily impressions, clicks, and conversions (each series scaled to its peak for clear readability; hover for exact values)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <ToggleChip
              label={`Impressions (max ${perfPaths.maxImp.toLocaleString('en-IN')})`}
              color="#059669"
              active={showImpressions}
              onClick={() => setShowImpressions((v) => !v)}
            />
            <ToggleChip
              label={`Clicks (max ${perfPaths.maxClk.toLocaleString('en-IN')})`}
              color="#0284C7"
              active={showClicks}
              onClick={() => setShowClicks((v) => !v)}
            />
            <ToggleChip
              label={`Conversions (max ${perfPaths.maxConv.toLocaleString('en-IN')})`}
              color="#D97706"
              active={showConversions}
              onClick={() => setShowConversions((v) => !v)}
            />
          </div>
        </div>

        {/* Rich Interactive Tooltip Readout */}
        {hoveredPerf && (
          <div className="mt-3 flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm">
            <span className="font-semibold text-slate-900">
              {shortDate(hoveredPerf.date)}
            </span>
            <span className="text-emerald-700 font-medium tabular-nums">
              Impressions: {hoveredPerf.impressions.toLocaleString('en-IN')}
            </span>
            <span className="text-sky-700 font-medium tabular-nums">
              Clicks: {hoveredPerf.clicks.toLocaleString('en-IN')}
            </span>
            <span className="text-amber-700 font-medium tabular-nums">
              Conversions: {hoveredPerf.conversions.toLocaleString('en-IN')}
            </span>
          </div>
        )}

        {dailyPoints.length === 0 ? (
          <div className="mt-4">
            <ChartEmpty message="No daily historical metrics recorded for this date range yet. Run Manual Synchronization to populate daily data." />
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <svg
              viewBox={`0 0 ${perfPaths.W} ${perfPaths.H}`}
              className="h-72 w-full min-w-[580px]"
              onMouseLeave={() => setHoveredPerfIdx(null)}
            >
              {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                const y = perfPaths.PAD_T + t * perfPaths.plotH;
                const labelVal = Math.round((1 - t) * 100);
                return (
                  <g key={t}>
                    <line
                      x1={perfPaths.PAD_L}
                      x2={perfPaths.W - perfPaths.PAD_R}
                      y1={y}
                      y2={y}
                      stroke="#E2E8F0"
                      strokeDasharray={t === 1 ? undefined : '4 4'}
                      strokeWidth="1"
                    />
                    <text
                      x={perfPaths.PAD_L - 10}
                      y={y + 4}
                      textAnchor="end"
                      className="fill-slate-500 text-[12px] font-medium"
                    >
                      {labelVal}%
                    </text>
                  </g>
                );
              })}

              {showImpressions && (
                <>
                  <path d={perfPaths.impPath} fill="none" stroke="#059669" strokeWidth="3" />
                  {dailyPoints.map((p, i) => {
                    const y =
                      perfPaths.PAD_T +
                      perfPaths.plotH -
                      (p.impressions / perfPaths.maxImp) * perfPaths.plotH;
                    return (
                      <circle
                        key={`i-${i}`}
                        cx={perfPaths.getX(i)}
                        cy={y}
                        r={hoveredPerfIdx === i ? 6.5 : 5}
                        fill="#059669"
                        stroke="#FFFFFF"
                        strokeWidth="2"
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredPerfIdx(i)}
                      />
                    );
                  })}
                </>
              )}

              {showClicks && (
                <>
                  <path d={perfPaths.clkPath} fill="none" stroke="#0284C7" strokeWidth="3" />
                  {dailyPoints.map((p, i) => {
                    const y =
                      perfPaths.PAD_T +
                      perfPaths.plotH -
                      (p.clicks / perfPaths.maxClk) * perfPaths.plotH;
                    return (
                      <circle
                        key={`c-${i}`}
                        cx={perfPaths.getX(i)}
                        cy={y}
                        r={hoveredPerfIdx === i ? 6.5 : 5}
                        fill="#0284C7"
                        stroke="#FFFFFF"
                        strokeWidth="2"
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredPerfIdx(i)}
                      />
                    );
                  })}
                </>
              )}

              {showConversions && (
                <>
                  <path d={perfPaths.convPath} fill="none" stroke="#D97706" strokeWidth="3" />
                  {dailyPoints.map((p, i) => {
                    const y =
                      perfPaths.PAD_T +
                      perfPaths.plotH -
                      (p.conversions / perfPaths.maxConv) * perfPaths.plotH;
                    return (
                      <circle
                        key={`v-${i}`}
                        cx={perfPaths.getX(i)}
                        cy={y}
                        r={hoveredPerfIdx === i ? 6.5 : 5}
                        fill="#D97706"
                        stroke="#FFFFFF"
                        strokeWidth="2"
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredPerfIdx(i)}
                      />
                    );
                  })}
                </>
              )}

              {dailyPoints.map((p, idx) => {
                if (
                  dailyPoints.length > 10 &&
                  idx % Math.ceil(dailyPoints.length / 8) !== 0 &&
                  idx !== dailyPoints.length - 1
                ) {
                  return null;
                }
                return (
                  <text
                    key={p.date}
                    x={perfPaths.getX(idx)}
                    y={perfPaths.H - 12}
                    textAnchor="middle"
                    className="fill-slate-600 text-[12px] font-medium"
                  >
                    {shortDate(p.date)}
                  </text>
                );
              })}
            </svg>
          </div>
        )}
      </div>

      {/* Row 2 — Spend & Conversion Trend (60%) + Campaign Spend Distribution (40%) */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm xl:col-span-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900 sm:text-lg">
                Spend & Conversion Trend
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Daily advertising spend (bars in {currency}) vs conversions (line)
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs font-medium text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-sm bg-[#4F46E5]" /> Spend
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1 w-4 rounded bg-[#D97706]" /> Conversions
              </span>
            </div>
          </div>

          {hoveredSpend && (
            <div className="mt-3 flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm">
              <span className="font-semibold text-slate-900">
                {shortDate(hoveredSpend.date)}
              </span>
              <span className="font-medium text-indigo-700 tabular-nums">
                Spend: {formatMarketingCurrency(hoveredSpend.spendPaise, currency)}
              </span>
              <span className="font-medium text-amber-700 tabular-nums">
                Conversions: {hoveredSpend.conversions.toLocaleString('en-IN')}
              </span>
            </div>
          )}

          {dailyPoints.length === 0 ? (
            <div className="mt-4">
              <ChartEmpty message="No daily spend or conversion data in selected range." />
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <svg
                viewBox="0 0 600 245"
                className="h-64 w-full min-w-[440px]"
                onMouseLeave={() => setHoveredSpendIdx(null)}
              >
                {[0, 0.5, 1].map((t) => {
                  const y = 24 + t * 172;
                  return (
                    <line
                      key={t}
                      x1="64"
                      x2="540"
                      y1={y}
                      y2={y}
                      stroke="#E2E8F0"
                      strokeDasharray={t === 1 ? undefined : '4 4'}
                    />
                  );
                })}
                <text x="58" y="28" textAnchor="end" className="fill-slate-600 text-[12px] font-medium">
                  {formatMarketingCurrency(spendMax, currency)}
                </text>
                <text x="58" y="200" textAnchor="end" className="fill-slate-500 text-[12px]">
                  ₹0
                </text>
                <text x="546" y="28" className="fill-amber-700 text-[12px] font-semibold">
                  {convMax} conv
                </text>
                <text x="546" y="200" className="fill-slate-500 text-[12px]">
                  0
                </text>

                {dailyPoints.map((p, idx) => {
                  const slotW = 476 / Math.max(dailyPoints.length, 1);
                  const barW = Math.min(44, Math.max(10, slotW * 0.52));
                  const cx = 64 + idx * slotW + slotW / 2;
                  const bh = (p.spendPaise / spendMax) * 172;
                  return (
                    <g
                      key={`b-${p.date}`}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredSpendIdx(idx)}
                    >
                      <rect
                        x={cx - barW / 2}
                        y={196 - bh}
                        width={barW}
                        height={Math.max(bh, p.spendPaise > 0 ? 3 : 0)}
                        rx="5"
                        fill={hoveredSpendIdx === idx ? '#4338CA' : '#4F46E5'}
                      />
                      <text
                        x={cx}
                        y="224"
                        textAnchor="middle"
                        className="fill-slate-600 text-[12px] font-medium"
                      >
                        {shortDate(p.date)}
                      </text>
                    </g>
                  );
                })}

                <path
                  d={dailyPoints
                    .map((p, idx) => {
                      const slotW = 476 / Math.max(dailyPoints.length, 1);
                      const cx = 64 + idx * slotW + slotW / 2;
                      const cy = 196 - (p.conversions / convMax) * 172;
                      return `${idx === 0 ? 'M' : 'L'} ${cx.toFixed(1)} ${cy.toFixed(1)}`;
                    })
                    .join(' ')}
                  fill="none"
                  stroke="#D97706"
                  strokeWidth="3"
                />
                {dailyPoints.map((p, idx) => {
                  const slotW = 476 / Math.max(dailyPoints.length, 1);
                  const cx = 64 + idx * slotW + slotW / 2;
                  const cy = 196 - (p.conversions / convMax) * 172;
                  return (
                    <circle
                      key={`d-${p.date}`}
                      cx={cx}
                      cy={cy}
                      r={hoveredSpendIdx === idx ? 6.5 : 5}
                      fill="#D97706"
                      stroke="#FFFFFF"
                      strokeWidth="2"
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredSpendIdx(idx)}
                    />
                  );
                })}
              </svg>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm xl:col-span-2">
          <h2 className="text-base font-semibold text-slate-900 sm:text-lg">
            Campaign Spend Distribution
          </h2>
          <p className="mb-5 mt-0.5 text-xs text-slate-500">
            Share of total spend across synchronized campaigns
          </p>
          <DonutChart
            segments={spendSegments}
            centerLabel="Total Spend"
            centerValue={formatMarketingCurrency(totalSpendPaise, currency)}
          />
        </div>
      </div>

      {/* Row 3 — Clicks vs Conversions (50%) + Campaign CTR Comparison (50%) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900 sm:text-lg">
                Clicks vs Conversions
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">Campaign-wise comparison</p>
            </div>
            <div className="flex items-center gap-4 text-xs font-medium text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-sm bg-[#0284C7]" /> Clicks
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-sm bg-[#D97706]" /> Conversions
              </span>
            </div>
          </div>

          {campaigns.length === 0 ? (
            <div className="mt-4">
              <ChartEmpty message="No campaign clicks or conversions yet." />
            </div>
          ) : (
            <div className="mt-5 space-y-4">
              {[...campaigns]
                .sort((a, b) => b.clicks - a.clicks)
                .slice(0, 6)
                .map((c) => (
                  <div key={c.id} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <span className="truncate font-semibold text-slate-800">{c.name}</span>
                      <span className="shrink-0 tabular-nums text-xs font-semibold text-slate-600">
                        {c.clicks.toLocaleString('en-IN')} clicks ·{' '}
                        {c.conversionsCount.toLocaleString('en-IN')} conv
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      <div className="h-3 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-[#0284C7] transition-all duration-300"
                          style={{
                            width: `${Math.max(c.clicks > 0 ? 4 : 0, (c.clicks / maxClkConv) * 100)}%`,
                          }}
                          title={`Clicks: ${c.clicks.toLocaleString('en-IN')}`}
                        />
                      </div>
                      <div className="h-3 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-[#D97706] transition-all duration-300"
                          style={{
                            width: `${Math.max(
                              c.conversionsCount > 0 ? 4 : 0,
                              (c.conversionsCount / maxClkConv) * 100
                            )}%`,
                          }}
                          title={`Conversions: ${c.conversionsCount.toLocaleString('en-IN')}`}
                        />
                      </div>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900 sm:text-lg">
            Campaign CTR Comparison
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Sorted highest to lowest CTR % with average CPC
          </p>

          {ctrRows.length === 0 ? (
            <div className="mt-4">
              <ChartEmpty message="No campaign CTR data available yet." />
            </div>
          ) : (
            <div className="mt-5 space-y-4">
              {ctrRows.map((r) => (
                <div key={r.id} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="truncate font-semibold text-slate-800">{r.name}</span>
                    <span className="shrink-0 tabular-nums text-xs">
                      <span className="font-bold text-slate-900">{r.ctr.toFixed(2)}%</span>
                      <span className="ml-2 font-medium text-slate-500">
                        CPC {formatMarketingCurrency(r.avgCpcPaise, currency)}
                      </span>
                    </span>
                  </div>
                  <div className="h-3.5 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-[#059669] transition-all duration-300"
                      style={{
                        width: `${Math.max(r.ctr > 0 ? 4 : 0, (r.ctr / maxCtr) * 100)}%`,
                      }}
                      title={`${r.name}: ${r.ctr.toFixed(2)}% CTR`}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Row 4 — Campaign Status Distribution */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900 sm:text-lg">
          Campaign Status Distribution
        </h2>
        <p className="mb-5 mt-0.5 text-xs text-slate-500">
          Statuses returned from synchronized Google Ads campaigns
        </p>
        <DonutChart
          segments={statusSegments}
          centerLabel="Campaigns"
          centerValue={String(campaigns.length)}
        />
      </div>
    </div>
  );
}

function HighlightItem({
  icon: Icon,
  label,
  value,
  sub,
  tone,
}: {
  icon: typeof IndianRupee;
  label: string;
  value: string;
  sub: string;
  tone: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5">
      <div className="flex items-center gap-2">
        <div className={`flex h-7 w-7 items-center justify-center rounded-lg ${tone}`}>
          <Icon className="h-3.5 w-3.5" />
        </div>
        <span className="text-xs font-medium text-slate-600">{label}</span>
      </div>
      <div className="mt-2 text-lg font-bold text-slate-900 tabular-nums">{value}</div>
      <div className="mt-0.5 truncate text-xs text-slate-500" title={sub}>
        {sub}
      </div>
    </div>
  );
}

function ToggleChip({
  label,
  color,
  active,
  onClick,
}: {
  label: string;
  color: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-medium transition ${
        active
          ? 'border-slate-300 bg-white text-slate-900 shadow-sm'
          : 'border-slate-200 bg-slate-50 text-slate-400 line-through'
      }`}
    >
      <span
        className="h-2.5 w-2.5 rounded-full"
        style={{ backgroundColor: active ? color : '#CBD5E1' }}
      />
      {label}
    </button>
  );
}
