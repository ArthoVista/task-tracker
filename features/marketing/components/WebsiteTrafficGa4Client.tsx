'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Globe2,
  Lightbulb,
  MonitorSmartphone,
  Printer,
  RefreshCw,
  Search,
  Share2,
  TrendingDown,
  TrendingUp,
  Users,
  Zap,
} from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import type {
  Ga4Phase2DatePreset,
  Ga4Phase2ReportDTO,
  Ga4TechRow,
} from '@/features/business-analytics/lib/ga4/phase2-client';
import {
  buildGa4AcquisitionCsv,
  buildGa4EventsCsv,
  buildGa4ExecutiveCsv,
  buildGa4ExecutiveSummary,
  buildGa4GeoCsv,
  buildGa4PagesCsv,
  computeGa4PctDelta,
  generateGa4Insights,
} from '@/features/business-analytics/lib/ga4/phase2-engine';

type Ga4Tab =
  | 'overview'
  | 'acquisition'
  | 'pages'
  | 'audience'
  | 'devices'
  | 'events'
  | 'geography'
  | 'insights'
  | 'reports';

const DATE_PRESETS: Array<{ key: Ga4Phase2DatePreset; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: '7d', label: '7d' },
  { key: '14d', label: '14d' },
  { key: '30d', label: '30d' },
  { key: '90d', label: '90d' },
  { key: 'this_month', label: 'This Month' },
  { key: 'last_month', label: 'Last Month' },
  { key: 'custom', label: 'Custom' },
];

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m ${rem}s` : `${rem}s`;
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

function DeltaPill({ delta }: { delta: number | null }) {
  if (delta === null || !Number.isFinite(delta)) {
    return <span className="text-[10px] text-slate-400">No prior baseline</span>;
  }
  const positive = delta >= 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
        positive ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
      }`}
    >
      {positive ? <TrendingUp className="h-2.5 w-2.5" /> : <TrendingDown className="h-2.5 w-2.5" />}
      {positive ? '+' : ''}
      {delta.toFixed(1)}%
    </span>
  );
}

export function WebsiteTrafficGa4Client() {
  const [preset, setPreset] = useState<Ga4Phase2DatePreset>('30d');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [tab, setTab] = useState<Ga4Tab>('overview');
  const [report, setReport] = useState<Ga4Phase2ReportDTO | null>(null);
  const [missingVars, setMissingVars] = useState<string[]>([]);
  const [status, setStatus] = useState<'LOADING' | 'READY' | 'CONFIG' | 'ERROR'>('LOADING');
  const [error, setError] = useState<string | null>(null);
  const [acqSearch, setAcqSearch] = useState('');
  const [pageSearch, setPageSearch] = useState('');
  const [pageMode, setPageMode] = useState<'pages' | 'landing'>('pages');
  const [pageNum, setPageNum] = useState(1);

  const loadData = async (forceRefresh = false) => {
    if (preset === 'custom' && (!customStart || !customEnd)) return;
    setStatus('LOADING');
    setError(null);
    try {
      const qs = new URLSearchParams({ range: preset });
      if (preset === 'custom') {
        qs.set('startDate', customStart);
        qs.set('endDate', customEnd);
      }
      if (forceRefresh) qs.set('refresh', '1');
      const res = await fetch(`/api/analytics/ga4/phase2?${qs}`, { cache: 'no-store' });
      const json = (await res.json()) as {
        ok: boolean;
        status?: string;
        missingVars?: string[];
        report?: Ga4Phase2ReportDTO;
        error?: string;
      };
      if (json.status === 'CONFIGURATION_REQUIRED') {
        setMissingVars(json.missingVars ?? []);
        setStatus('CONFIG');
        return;
      }
      if (!res.ok || !json.ok || !json.report) {
        setError(json.error || 'Unable to load GA4 analytics.');
        setStatus('ERROR');
        return;
      }
      setReport(json.report);
      setPageNum(1);
      setStatus('READY');
    } catch {
      setError('Network error while loading GA4 website analytics.');
      setStatus('ERROR');
    }
  };

  useEffect(() => {
    void loadData(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, customStart, customEnd]);

  const insights = useMemo(() => (report ? generateGa4Insights(report) : []), [report]);
  const summary = useMemo(
    () => (report ? buildGa4ExecutiveSummary(report, insights) : null),
    [report, insights]
  );

  const filteredAcq = useMemo(() => {
    const q = acqSearch.trim().toLowerCase();
    const list = report?.acquisition ?? [];
    if (!q) return list;
    return list.filter(
      (r) =>
        r.channel.toLowerCase().includes(q) ||
        r.source.toLowerCase().includes(q) ||
        r.medium.toLowerCase().includes(q) ||
        r.campaign.toLowerCase().includes(q)
    );
  }, [report?.acquisition, acqSearch]);

  const filteredPages = useMemo(() => {
    const q = pageSearch.trim().toLowerCase();
    const list = (pageMode === 'pages' ? report?.pages : report?.landingPages) ?? [];
    if (!q) return list;
    return list.filter(
      (p) => p.path.toLowerCase().includes(q) || p.title.toLowerCase().includes(q)
    );
  }, [report?.pages, report?.landingPages, pageMode, pageSearch]);

  const PAGE_SIZE = 10;
  const pageTotalPages = Math.max(1, Math.ceil(filteredPages.length / PAGE_SIZE));
  const pagedPages = filteredPages.slice((pageNum - 1) * PAGE_SIZE, pageNum * PAGE_SIZE);

  const TABS: Array<{ key: Ga4Tab; label: string; icon: React.ReactNode; badge?: number }> = [
    { key: 'overview', label: 'Overview', icon: <BarChart3 className="h-3.5 w-3.5" /> },
    { key: 'acquisition', label: 'Traffic Acquisition', icon: <Share2 className="h-3.5 w-3.5" /> },
    { key: 'pages', label: 'Landing Pages', icon: <FileText className="h-3.5 w-3.5" /> },
    { key: 'audience', label: 'Audience', icon: <Users className="h-3.5 w-3.5" /> },
    { key: 'devices', label: 'Devices & Tech', icon: <MonitorSmartphone className="h-3.5 w-3.5" /> },
    { key: 'events', label: 'Events & Conversions', icon: <Zap className="h-3.5 w-3.5" /> },
    { key: 'geography', label: 'Geography', icon: <Globe2 className="h-3.5 w-3.5" /> },
    {
      key: 'insights',
      label: 'Insights',
      icon: <Lightbulb className="h-3.5 w-3.5" />,
      badge: insights.length || undefined,
    },
    { key: 'reports', label: 'Reports', icon: <Briefcase className="h-3.5 w-3.5" /> },
  ];

  const ov = report?.overview;
  const pov = report?.previousOverview;
  const ovOk = report?.overviewAvailable ?? false;
  const povOk = report?.previousOverviewAvailable ?? false;

  const kpiCards =
    ov && pov
      ? [
          { label: 'Total Users', value: ovOk ? ov.totalUsers.toLocaleString('en-IN') : '—', delta: ovOk && povOk ? computeGa4PctDelta(ov.totalUsers, pov.totalUsers) : null, tip: 'Unique users who visited arthovista.com' },
          { label: 'Active Users', value: ovOk ? ov.activeUsers.toLocaleString('en-IN') : '—', delta: ovOk && povOk ? computeGa4PctDelta(ov.activeUsers, pov.activeUsers) : null, tip: 'Users with an engaged session or event' },
          { label: 'New Users', value: ovOk ? ov.newUsers.toLocaleString('en-IN') : '—', delta: ovOk && povOk ? computeGa4PctDelta(ov.newUsers, pov.newUsers) : null, tip: 'First-time visitors in range' },
          { label: 'Returning Users', value: ovOk ? ov.returningUsers.toLocaleString('en-IN') : '—', delta: ovOk && povOk ? computeGa4PctDelta(ov.returningUsers, pov.returningUsers) : null, tip: 'From GA4 newVsReturning dimension (fallback: Total minus New)' },
          { label: 'Sessions', value: ovOk ? ov.sessions.toLocaleString('en-IN') : '—', delta: ovOk && povOk ? computeGa4PctDelta(ov.sessions, pov.sessions) : null, tip: 'Total visits started on arthovista.com' },
          { label: 'Engaged Sessions', value: ovOk ? ov.engagedSessions.toLocaleString('en-IN') : '—', delta: ovOk && povOk ? computeGa4PctDelta(ov.engagedSessions, pov.engagedSessions) : null, tip: 'Sessions >10s, with key event, or 2+ views' },
          { label: 'Engagement Rate', value: ovOk ? `${(ov.engagementRate * 100).toFixed(1)}%` : '—', delta: ovOk && povOk ? computeGa4PctDelta(ov.engagementRate, pov.engagementRate) : null, tip: 'Share of engaged sessions' },
          { label: 'Avg. Engagement Time', value: ovOk ? formatDuration(ov.avgEngagementTimeSeconds) : '—', delta: ovOk && povOk ? computeGa4PctDelta(ov.avgEngagementTimeSeconds, pov.avgEngagementTimeSeconds) : null, tip: 'Average active engagement duration per active user' },
          { label: 'Page Views', value: ovOk ? ov.views.toLocaleString('en-IN') : '—', delta: ovOk && povOk ? computeGa4PctDelta(ov.views, pov.views) : null, tip: 'Total screenPageViews recorded' },
          { label: 'Total Events', value: ovOk ? ov.events.toLocaleString('en-IN') : '—', delta: ovOk && povOk ? computeGa4PctDelta(ov.events, pov.events) : null, tip: 'Total GA4 events fired' },
          { label: 'Key Events', value: ovOk ? ov.keyEvents.toLocaleString('en-IN') : '—', delta: ovOk && povOk ? computeGa4PctDelta(ov.keyEvents, pov.keyEvents) : null, tip: 'Configured GA4 conversion/key events' },
          { label: 'Sessions / User', value: ovOk ? ov.sessionsPerUser.toFixed(2) : '—', delta: ovOk && povOk ? computeGa4PctDelta(ov.sessionsPerUser, pov.sessionsPerUser) : null, tip: 'Average sessions per user' },
        ]
      : [];

  return (
    <div className="space-y-5 p-4 md:p-6">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Website Traffic (GA4)</h1>
          <p className="text-xs text-slate-500">
            Live Google Analytics 4 intelligence for{' '}
            <a
              href="https://arthovista.com"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-[#635BDB] hover:underline"
            >
              arthovista.com <ExternalLink className="h-3 w-3" />
            </a>
            {report ? ` · Property ${report.propertyId} · ${report.dateRange.startDate} to ${report.dateRange.endDate}` : ''}
            {report?.cached ? ' · cached' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {DATE_PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setPreset(p.key)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                preset === p.key
                  ? 'border-[#635BDB] bg-[#635BDB] text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {p.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={status === 'LOADING'}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${status === 'LOADING' ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {preset === 'custom' && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            type="date"
            value={customStart}
            onChange={(e) => setCustomStart(e.target.value)}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5"
          />
          <span className="text-slate-400">to</span>
          <input
            type="date"
            value={customEnd}
            onChange={(e) => setCustomEnd(e.target.value)}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5"
          />
        </div>
      )}

      {/* Configuration Notice */}
      {status === 'CONFIG' && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5 text-xs text-amber-900 space-y-2">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4" />
            GA4 Data API Setup Required (Live Data Pending)
          </div>
          <p>
            Add these server environment variables to <code>task-tracker/.env</code> and restart the server:
          </p>
          <div className="flex flex-wrap gap-1.5">
            {missingVars.map((v) => (
              <span key={v} className="rounded-md bg-white border border-amber-200 px-2 py-0.5 font-mono text-[11px]">
                {v}
              </span>
            ))}
          </div>
        </div>
      )}

      {status === 'ERROR' && error && (
        <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {status === 'LOADING' && !report && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl bg-slate-100" />
          ))}
        </div>
      )}

      {report && status !== 'CONFIG' && (
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
          {Object.keys(report.sectionErrors ?? {}).length > 0 && (
            <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
              <div className="font-semibold">Some GA4 sections returned errors:</div>
              <ul className="mt-1 list-disc pl-4 space-y-0.5 text-[11px]">
                {Object.entries(report.sectionErrors).map(([section, msg]) => (
                  <li key={section}>
                    <strong className="capitalize">{section}:</strong> {msg}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {/* 9-Tab Navigation */}
          <div className="flex flex-wrap gap-1.5 border-b border-slate-200/80 pb-3">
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
                    <span className={`ml-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${active ? 'bg-white/20 text-white' : 'bg-indigo-100 text-[#635BDB]'}`}>
                      {t.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="mt-5">
            {/* 1. OVERVIEW */}
            {tab === 'overview' && (
              <div className="space-y-5">
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
                  {kpiCards.map((c) => (
                    <div
                      key={c.label}
                      title={c.tip}
                      className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-3.5"
                    >
                      <div className="text-[11px] font-medium text-slate-500">{c.label}</div>
                      <div className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{c.value}</div>
                      <div className="mt-1">
                        <DeltaPill delta={c.delta} />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="rounded-xl border border-slate-200/70 bg-slate-50/30 p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <Activity className="h-4 w-4 text-[#635BDB]" />
                    Daily Sessions & Active Users Trend
                  </div>
                  {report.daily.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">No daily data points returned.</p>
                  ) : (
                    <div className="mt-3 flex items-end gap-1.5 overflow-x-auto pb-1">
                      {(() => {
                        const maxSess = Math.max(1, ...report.daily.map((d) => d.sessions));
                        return report.daily.map((d) => (
                          <div
                            key={d.date}
                            title={`${d.date}: ${d.sessions} sessions · ${d.activeUsers} users · ${d.views} views · ${d.keyEvents} key events`}
                            className="flex min-w-[28px] flex-1 flex-col items-center gap-1"
                          >
                            <span className="text-[9px] tabular-nums text-slate-500">{d.sessions}</span>
                            <div className="flex h-28 w-full items-end rounded bg-slate-200/60 p-0.5">
                              <div
                                className="w-full rounded-sm bg-[#635BDB]"
                                style={{ height: `${Math.max(3, (d.sessions / maxSess) * 100)}%` }}
                              />
                            </div>
                            <span className="text-[9px] text-slate-500">{d.date.slice(5)}</span>
                          </div>
                        ));
                      })()}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 2. TRAFFIC ACQUISITION */}
            {tab === 'acquisition' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={acqSearch}
                      onChange={(e) => setAcqSearch(e.target.value)}
                      placeholder="Filter channel, source, campaign..."
                      className="h-8 w-64 rounded-lg border border-slate-200 pl-8 pr-2.5 text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadCsv(buildGa4AcquisitionCsv(filteredAcq), `ga4-acquisition-${report.dateRange.startDate}-to-${report.dateRange.endDate}.csv`)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Acquisition CSV
                  </button>
                </div>
                {filteredAcq.length === 0 ? (
                  <EmptyState title="No acquisition rows" description="No traffic source records matched this filter." />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                        <tr>
                          <th className="px-3 py-2 text-left">Channel</th>
                          <th className="px-3 py-2 text-left">Source / Medium</th>
                          <th className="px-3 py-2 text-left">Campaign</th>
                          <th className="px-3 py-2 text-right">Users</th>
                          <th className="px-3 py-2 text-right">Sessions</th>
                          <th className="px-3 py-2 text-right">Eng. Rate</th>
                          <th className="px-3 py-2 text-right">Views</th>
                          <th className="px-3 py-2 text-right">Key Events</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {filteredAcq.slice(0, 30).map((r, i) => (
                          <tr key={`${r.channel}-${r.source}-${r.campaign}-${i}`}>
                            <td className="px-3 py-2.5 font-medium text-slate-800">{r.channel}</td>
                            <td className="px-3 py-2.5 text-slate-600">{r.source} / {r.medium}</td>
                            <td className="px-3 py-2.5 text-slate-600">{r.campaign}</td>
                            <td className="px-3 py-2.5 text-right">{r.activeUsers}</td>
                            <td className="px-3 py-2.5 text-right font-semibold">{r.sessions}</td>
                            <td className="px-3 py-2.5 text-right">{(r.engagementRate * 100).toFixed(1)}%</td>
                            <td className="px-3 py-2.5 text-right">{r.views}</td>
                            <td className="px-3 py-2.5 text-right">{r.keyEvents}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* 3. LANDING PAGES */}
            {tab === 'pages' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => { setPageMode('pages'); setPageNum(1); }}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${pageMode === 'pages' ? 'border-[#635BDB] bg-indigo-50 text-[#635BDB]' : 'border-slate-200 text-slate-600'}`}
                    >
                      Top Pages
                    </button>
                    <button
                      type="button"
                      onClick={() => { setPageMode('landing'); setPageNum(1); }}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${pageMode === 'landing' ? 'border-[#635BDB] bg-indigo-50 text-[#635BDB]' : 'border-slate-200 text-slate-600'}`}
                    >
                      Landing Pages
                    </button>
                    <input
                      type="text"
                      value={pageSearch}
                      onChange={(e) => { setPageSearch(e.target.value); setPageNum(1); }}
                      placeholder="Search path or title..."
                      className="h-8 w-52 rounded-lg border border-slate-200 px-2.5 text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadCsv(buildGa4PagesCsv(filteredPages), `ga4-${pageMode}-${report.dateRange.startDate}-to-${report.dateRange.endDate}.csv`)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Pages CSV
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                      <tr>
                        <th className="px-3 py-2 text-left">Path / Title</th>
                        <th className="px-3 py-2 text-right">Views</th>
                        <th className="px-3 py-2 text-right">Users</th>
                        <th className="px-3 py-2 text-right">Sessions</th>
                        <th className="px-3 py-2 text-right">Eng. Rate</th>
                        <th className="px-3 py-2 text-right">Avg. Time</th>
                        <th className="px-3 py-2 text-right">Key Events</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {pagedPages.map((p, i) => (
                        <tr key={`${p.path}-${i}`}>
                          <td className="px-3 py-2.5 max-w-[300px]">
                            <div className="font-mono text-[11px] text-slate-800 truncate">{p.path}</div>
                            {p.title && <div className="text-[10px] text-slate-400 truncate">{p.title}</div>}
                            {p.views >= 30 && p.engagementRate < 0.35 && (
                              <span className="mt-0.5 inline-flex rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">
                                Low engagement
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold">{p.views}</td>
                          <td className="px-3 py-2.5 text-right">{p.activeUsers}</td>
                          <td className="px-3 py-2.5 text-right">{p.sessions}</td>
                          <td className="px-3 py-2.5 text-right">{(p.engagementRate * 100).toFixed(1)}%</td>
                          <td className="px-3 py-2.5 text-right">{formatDuration(p.avgEngagementTimeSeconds)}</td>
                          <td className="px-3 py-2.5 text-right">{p.keyEvents}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {pageTotalPages > 1 && (
                  <div className="flex items-center justify-end gap-2 text-xs text-slate-600">
                    <button type="button" disabled={pageNum <= 1} onClick={() => setPageNum(pageNum - 1)} className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 px-2 disabled:opacity-40">
                      <ChevronLeft className="h-3.5 w-3.5" /> Prev
                    </button>
                    <span>Page {pageNum} of {pageTotalPages}</span>
                    <button type="button" disabled={pageNum >= pageTotalPages} onClick={() => setPageNum(pageNum + 1)} className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 px-2 disabled:opacity-40">
                      Next <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* 4. AUDIENCE */}
            {tab === 'audience' && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-4 text-xs space-y-2">
                  <div className="font-semibold text-slate-800">New vs Returning Users</div>
                  <div className="flex justify-between">
                    <span>New Users</span>
                    <span className="font-semibold tabular-nums">{report.overview.newUsers.toLocaleString('en-IN')}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Returning Users (derived)</span>
                    <span className="font-semibold tabular-nums">{report.overview.returningUsers.toLocaleString('en-IN')}</span>
                  </div>
                </div>
                <TechMiniTable title="Languages" rows={report.languages} />
                <TechMiniTable title="Devices" rows={report.devices} />
                <TechMiniTable title="Operating Systems" rows={report.operatingSystems} />
              </div>
            )}

            {/* 5. DEVICES & TECH */}
            {tab === 'devices' && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <TechMiniTable title="Device Categories" rows={report.devices} />
                <TechMiniTable title="Browsers" rows={report.browsers} />
                <TechMiniTable title="Operating Systems" rows={report.operatingSystems} />
                <TechMiniTable title="Screen Resolutions" rows={report.screenResolutions} />
              </div>
            )}

            {/* 6. EVENTS & CONVERSIONS */}
            {tab === 'events' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-slate-500">Only events actually returned by GA4 are displayed.</p>
                  <button
                    type="button"
                    onClick={() => downloadCsv(buildGa4EventsCsv(report.events), `ga4-events-${report.dateRange.startDate}-to-${report.dateRange.endDate}.csv`)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Events CSV
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                      <tr>
                        <th className="px-3 py-2 text-left">Event Name</th>
                        <th className="px-3 py-2 text-right">Event Count</th>
                        <th className="px-3 py-2 text-right">Total Users</th>
                        <th className="px-3 py-2 text-right">Per User</th>
                        <th className="px-3 py-2 text-right">Key Events</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {report.events.map((e) => (
                        <tr key={e.eventName}>
                          <td className="px-3 py-2.5 font-mono text-[11px] text-slate-800">{e.eventName}</td>
                          <td className="px-3 py-2.5 text-right font-semibold">{e.eventCount.toLocaleString('en-IN')}</td>
                          <td className="px-3 py-2.5 text-right">{e.totalUsers.toLocaleString('en-IN')}</td>
                          <td className="px-3 py-2.5 text-right">{e.eventCountPerUser.toFixed(2)}</td>
                          <td className="px-3 py-2.5 text-right">{e.keyEvents}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 7. GEOGRAPHY */}
            {tab === 'geography' && (
              <div className="space-y-4">
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => downloadCsv(buildGa4GeoCsv(report.geography), `ga4-geo-${report.dateRange.startDate}-to-${report.dateRange.endDate}.csv`)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Geography CSV
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50/80 text-[11px] font-medium text-slate-500">
                      <tr>
                        <th className="px-3 py-2 text-left">Country</th>
                        <th className="px-3 py-2 text-left">City</th>
                        <th className="px-3 py-2 text-right">Users</th>
                        <th className="px-3 py-2 text-right">Sessions</th>
                        <th className="px-3 py-2 text-right">Views</th>
                        <th className="px-3 py-2 text-right">Eng. Rate</th>
                        <th className="px-3 py-2 text-right">Key Events</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {report.geography.map((g, i) => (
                        <tr key={`${g.country}-${g.city}-${i}`}>
                          <td className="px-3 py-2.5 font-medium text-slate-800">{g.country}</td>
                          <td className="px-3 py-2.5 text-slate-600">{g.city}</td>
                          <td className="px-3 py-2.5 text-right">{g.activeUsers}</td>
                          <td className="px-3 py-2.5 text-right font-semibold">{g.sessions}</td>
                          <td className="px-3 py-2.5 text-right">{g.views}</td>
                          <td className="px-3 py-2.5 text-right">{(g.engagementRate * 100).toFixed(1)}%</td>
                          <td className="px-3 py-2.5 text-right">{g.keyEvents}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 8. INSIGHTS */}
            {tab === 'insights' && (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {insights.length === 0 ? (
                  <EmptyState title="No GA4 insights flagged" description="All observed website metrics are stable for this date range." />
                ) : (
                  insights.map((ins) => (
                    <div key={ins.id} className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-4 text-xs space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-slate-900">{ins.title}</span>
                        <span className="rounded-full bg-white border border-slate-200 px-2 py-0.5 text-[10px] shrink-0">
                          {ins.severity}
                        </span>
                      </div>
                      <p className="text-slate-600">{ins.description}</p>
                      <p className="font-mono text-[11px] text-slate-700">{ins.supportingMetrics}</p>
                      <p className="text-[10px] text-slate-400">{ins.dateRange}</p>
                      <p className="text-slate-700"><strong>Next step:</strong> {ins.suggestedAction}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* 9. EXECUTIVE REPORTS */}
            {tab === 'reports' && summary && (
              <div className="space-y-4">
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => downloadCsv(buildGa4ExecutiveCsv(summary, report.dateRange), `ga4-executive-${report.dateRange.startDate}-to-${report.dateRange.endDate}.csv`)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Executive CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Print / PDF
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3 text-xs">
                  {[
                    { label: 'Total Website Users', value: summary.totalUsers.toLocaleString('en-IN') },
                    { label: 'Total Sessions', value: summary.totalSessions.toLocaleString('en-IN') },
                    { label: 'Page Views', value: summary.totalViews.toLocaleString('en-IN') },
                    { label: 'Organic Traffic Share', value: `${summary.organicPct}%` },
                    { label: 'Paid Traffic Share', value: `${summary.paidPct}%` },
                    { label: 'Engagement Rate', value: `${summary.engagementRatePct}%` },
                    { label: 'Total Key Events', value: summary.totalKeyEvents.toLocaleString('en-IN') },
                    { label: 'Best Traffic Channel', value: summary.bestChannel },
                    { label: 'Best Landing Page', value: summary.bestLandingPage },
                    { label: 'Best Country', value: summary.bestCountry },
                    { label: 'Best Device', value: summary.bestDevice },
                    { label: 'Biggest Concern', value: summary.biggestConcern },
                  ].map((item) => (
                    <div key={item.label} className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-3.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{item.label}</div>
                      <div className="mt-1 font-medium text-slate-900">{item.value}</div>
                    </div>
                  ))}
                </div>
                <div className="rounded-xl border border-indigo-200/70 bg-indigo-50/40 p-4 text-xs text-slate-800">
                  <strong>Recommended Next Action:</strong> {summary.recommendedNextAction}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function TechMiniTable({ title, rows }: { title: string; rows: Ga4TechRow[] }) {
  return (
    <div className="rounded-xl border border-slate-200/80 p-4 text-xs space-y-2">
      <div className="font-semibold text-slate-800">{title}</div>
      {rows.length === 0 ? (
        <p className="text-slate-400">Not available</p>
      ) : (
        rows.slice(0, 8).map((r) => (
          <div key={r.dimension} className="flex items-center justify-between gap-2 text-slate-600">
            <span className="truncate">{r.dimension}</span>
            <span className="tabular-nums shrink-0 text-slate-900">
              {r.sessions} sess · {(r.engagementRate * 100).toFixed(0)}% eng
            </span>
          </div>
        ))
      )}
    </div>
  );
}
