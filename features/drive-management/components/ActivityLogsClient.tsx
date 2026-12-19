'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  KeyRound,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterDropdown } from '@/components/common/FilterDropdown';
import { Modal } from '@/components/common/Modal';
import { PaginationBar } from '@/components/common/PaginationBar';
import { SearchInput } from '@/components/common/SearchInput';
import { cn, formatTimestamp, triggerBrowserCsvDownload } from '@/lib/utils';
import {
  exportActivityLogsAction,
  getDriveOverviewAction,
  listActivityLogsAction,
} from '../actions';
import type {
  DriveActivityCategory,
  DriveActivityLogRowDTO,
  DriveActivityLogsPageDataDTO,
  DriveIntegrationStatusDTO,
} from '../types';
import { DriveSectionHeader } from './DriveSectionHeader';

const CATEGORY_STYLE: Record<Exclude<DriveActivityCategory, 'ALL'>, string> = {
  FILE_OPERATIONS: 'border-sky-200 bg-sky-50 text-sky-700',
  PERMISSIONS: 'border-indigo-200 bg-indigo-50 text-[#5249C9]',
  ACCESS_REQUESTS: 'border-violet-200 bg-violet-50 text-violet-700',
  GOOGLE_SYNC: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  SECURITY: 'border-rose-200 bg-rose-50 text-rose-700',
};

export function ActivityLogsClient() {
  const [data, setData] = useState<DriveActivityLogsPageDataDTO | null>(null);
  const [integration, setIntegration] = useState<DriveIntegrationStatusDTO | undefined>(
    undefined
  );
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [employeeId, setEmployeeId] = useState('ALL');
  const [action, setAction] = useState('ALL');
  const [category, setCategory] = useState<DriveActivityCategory>('ALL');
  const [clientId, setClientId] = useState('ALL');
  const [folderId, setFolderId] = useState('ALL');
  const [outcome, setOutcome] = useState<'ALL' | 'SUCCESS' | 'FAILED'>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [detailEvent, setDetailEvent] = useState<DriveActivityLogRowDTO | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    const logsRes = await listActivityLogsAction({
      search,
      employeeId,
      action,
      category,
      clientId,
      folderId,
      outcome,
      dateFrom,
      dateTo,
      sortOrder,
      page,
      pageSize,
    });
    setLoading(false);
    if (!logsRes.ok) {
      setError(logsRes.error);
      return;
    }
    setData(logsRes.data);
  }, [
    action,
    category,
    clientId,
    dateFrom,
    dateTo,
    employeeId,
    folderId,
    outcome,
    page,
    pageSize,
    search,
    sortOrder,
  ]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadLogs();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadLogs]);

  useEffect(() => {
    let active = true;
    void getDriveOverviewAction().then((overviewRes) => {
      if (active && overviewRes.ok) {
        setIntegration(overviewRes.data.integration);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const allFolders = data?.filters.folders;
  const visibleFolders = useMemo(() => {
    if (!allFolders) return [];
    if (clientId === 'ALL') return allFolders;
    return allFolders.filter((f) => f.clientId === clientId);
  }, [allFolders, clientId]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const resetFilters = () => {
    setSearch('');
    setEmployeeId('ALL');
    setAction('ALL');
    setCategory('ALL');
    setClientId('ALL');
    setFolderId('ALL');
    setOutcome('ALL');
    setDateFrom('');
    setDateTo('');
    setSortOrder('newest');
    setPage(1);
  };

  const handleExport = async () => {
    setExporting(true);
    setError(null);
    const res = await exportActivityLogsAction({
      search,
      employeeId,
      action,
      category,
      clientId,
      folderId,
      outcome,
      dateFrom,
      dateTo,
      sortOrder,
      page: 1,
      pageSize: 200,
    });
    setExporting(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    triggerBrowserCsvDownload(res.data.csvContent, res.data.filename);
    setNotice(`Exported ${res.data.rowCount} filtered audit events to CSV.`);
  };

  const stats = data?.stats;
  const total = data?.total ?? 0;

  return (
    <div className="space-y-5">
      <DriveSectionHeader
        title="Activity Logs"
        subtitle="Immutable, server-generated audit trail covering document actions, permission changes, access requests, security checks, and Google sync."
        integration={integration}
        onRefresh={() => void loadLogs()}
        refreshing={loading}
        actions={
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={exporting}
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#635BDB] px-3.5 text-xs font-semibold text-white hover:bg-[#5249C9] disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            {exporting ? 'Exporting...' : 'Export Filtered CSV'}
          </button>
        }
      />

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-700">
          {notice}
        </div>
      )}

      {/* 5 Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {[
          { label: 'Total Events', value: stats?.totalEvents ?? 0, icon: Activity, tone: 'text-indigo-600 bg-indigo-50' },
          { label: 'Successful Actions', value: stats?.successfulActions ?? 0, icon: CheckCircle2, tone: 'text-emerald-600 bg-emerald-50' },
          { label: 'Failed Actions', value: stats?.failedActions ?? 0, icon: XCircle, tone: 'text-rose-600 bg-rose-50' },
          { label: 'Access Denied Events', value: stats?.accessDeniedEvents ?? 0, icon: ShieldAlert, tone: 'text-amber-600 bg-amber-50' },
          { label: 'Permission Changes', value: stats?.permissionChanges ?? 0, icon: KeyRound, tone: 'text-violet-600 bg-violet-50' },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-500">{card.label}</span>
                <span className={`rounded-lg p-1.5 ${card.tone}`}>
                  <Icon className="h-3.5 w-3.5" />
                </span>
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-900">{card.value}</p>
            </div>
          );
        })}
      </div>

      {/* Filters Toolbar */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900">
            Audit Event Stream ({total} matching)
          </span>
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            Reset Filters
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <SearchInput
            value={search}
            onChange={(val) => {
              setSearch(val);
              setPage(1);
            }}
            placeholder="Search actor, file, folder..."
          />
          <FilterDropdown
            label="Employee"
            value={employeeId}
            onChange={(val) => {
              setEmployeeId(val);
              setPage(1);
            }}
            options={[
              { label: 'All Actors', value: 'ALL' },
              ...(data?.filters.employees ?? []).map((e) => ({ label: e.name, value: e.id })),
            ]}
          />
          <FilterDropdown
            label="Category"
            value={category}
            onChange={(val) => {
              setCategory(val as DriveActivityCategory);
              setPage(1);
            }}
            options={[
              { label: 'All Categories', value: 'ALL' },
              { label: 'File Operations', value: 'FILE_OPERATIONS' },
              { label: 'Permissions', value: 'PERMISSIONS' },
              { label: 'Access Requests', value: 'ACCESS_REQUESTS' },
              { label: 'Google Sync', value: 'GOOGLE_SYNC' },
              { label: 'Security / Denied', value: 'SECURITY' },
            ]}
          />
          <FilterDropdown
            label="Action Type"
            value={action}
            onChange={(val) => {
              setAction(val);
              setPage(1);
            }}
            options={[
              { label: 'All Actions', value: 'ALL' },
              ...(data?.filters.actions ?? []).map((a) => ({ label: a, value: a })),
            ]}
          />
          <FilterDropdown
            label="Outcome"
            value={outcome}
            onChange={(val) => {
              setOutcome(val as 'ALL' | 'SUCCESS' | 'FAILED');
              setPage(1);
            }}
            options={[
              { label: 'All Outcomes', value: 'ALL' },
              { label: 'Success Only', value: 'SUCCESS' },
              { label: 'Failed Only', value: 'FAILED' },
            ]}
          />
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <FilterDropdown
            label="Client"
            value={clientId}
            onChange={(val) => {
              setClientId(val);
              setFolderId('ALL');
              setPage(1);
            }}
            options={[
              { label: 'All Clients', value: 'ALL' },
              ...(data?.filters.clients ?? []).map((c) => ({
                label: `${c.name} (${c.code})`,
                value: c.id,
              })),
            ]}
          />
          <FilterDropdown
            label="Folder"
            value={folderId}
            onChange={(val) => {
              setFolderId(val);
              setPage(1);
            }}
            options={[
              { label: 'All Folders', value: 'ALL' },
              ...visibleFolders.map((f) => ({ label: f.path, value: f.id })),
            ]}
          />
          <input
            type="date"
            aria-label="Date from"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-[10px] border border-slate-200 bg-white px-3 text-xs"
          />
          <input
            type="date"
            aria-label="Date to"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-[10px] border border-slate-200 bg-white px-3 text-xs"
          />
          <FilterDropdown
            label="Sort Order"
            value={sortOrder}
            onChange={(val) => {
              setSortOrder(val as 'newest' | 'oldest');
              setPage(1);
            }}
            options={[
              { label: 'Newest First', value: 'newest' },
              { label: 'Oldest First', value: 'oldest' },
            ]}
          />
        </div>
      </div>

      {/* Audit Table */}
      {(data?.logs.length ?? 0) === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8">
          <EmptyState
            title="No audit events found"
            description="Adjust date ranges or filters to view matching activity log entries."
          />
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-8 px-3 py-3" />
                  <th className="px-3 py-3">Actor / Affected</th>
                  <th className="px-3 py-3">Action & Category</th>
                  <th className="px-3 py-3">Target / Resource</th>
                  <th className="px-3 py-3">Outcome</th>
                  <th className="px-3 py-3">Timestamp</th>
                  <th className="px-4 py-3 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data!.logs.map((log) => {
                  const isExpanded = expandedIds.includes(log.id);
                  const hasMetadata = Object.keys(log.metadata).length > 0;
                  return (
                    <React.Fragment key={log.id}>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 text-center">
                          {hasMetadata && (
                            <button
                              type="button"
                              onClick={() => toggleExpand(log.id)}
                              aria-label="Toggle metadata"
                              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                            >
                              {isExpanded ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-semibold text-slate-900">{log.actorName}</p>
                          <p className="text-[11px] text-slate-400">
                            {log.actorEmail || 'System'}
                            {log.affectedUserName ? ` -> ${log.affectedUserName}` : ''}
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="font-mono text-[11px] font-semibold text-slate-800">
                            {log.action}
                          </span>
                          <div className="mt-1">
                            <span
                              className={cn(
                                'inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                                CATEGORY_STYLE[log.category]
                              )}
                            >
                              {log.category.replace('_', ' ')}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 max-w-[300px]">
                          <p className="truncate font-medium text-slate-800" title={log.targetLabel}>
                            {log.targetLabel}
                          </p>
                          <p className="truncate text-[11px] text-slate-400">
                            {[log.clientName, log.folderPath, log.documentName]
                              .filter(Boolean)
                              .join(' · ') || 'Workspace scope'}
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={cn(
                              'inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                              log.success
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-rose-200 bg-rose-50 text-rose-700'
                            )}
                          >
                            {log.success ? 'Success' : 'Failed'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-slate-500">
                          {formatTimestamp(log.createdAt)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => setDetailEvent(log)}
                            className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            <Eye className="h-3 w-3" />
                            Inspect
                          </button>
                        </td>
                      </tr>
                      {isExpanded && hasMetadata && (
                        <tr className="bg-slate-50/80">
                          <td />
                          <td colSpan={6} className="px-4 py-2.5">
                            <pre className="max-h-40 overflow-auto rounded-lg border border-slate-200 bg-white p-2.5 font-mono text-[11px] text-slate-700">
                              {JSON.stringify(log.metadata, null, 2)}
                            </pre>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <PaginationBar
            page={page}
            pageSize={pageSize}
            total={total}
            itemLabel="events"
            pageSizeOptions={[25, 50, 100]}
            onPageChange={setPage}
            onPageSizeChange={(nextSize) => {
              setPageSize(nextSize);
              setPage(1);
            }}
          />
        </div>
      )}

      {/* Event Details Drawer */}
      <Modal
        open={Boolean(detailEvent)}
        onClose={() => setDetailEvent(null)}
        variant="drawer"
        maxWidth="540px"
        title={detailEvent ? `Audit Event · ${detailEvent.action}` : 'Audit Event Details'}
        subtitle={detailEvent ? formatTimestamp(detailEvent.createdAt) : ''}
      >
        {detailEvent && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div>
                <p className="text-[11px] text-slate-400">Actor</p>
                <p className="font-semibold text-slate-900">{detailEvent.actorName}</p>
                <p className="text-[11px] text-slate-500">{detailEvent.actorEmail || 'System'}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Outcome</p>
                <p
                  className={cn(
                    'font-semibold',
                    detailEvent.success ? 'text-emerald-700' : 'text-rose-700'
                  )}
                >
                  {detailEvent.success ? 'Succeeded' : 'Failed'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Client</p>
                <p className="font-medium text-slate-800">{detailEvent.clientName ?? '—'}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Affected Employee</p>
                <p className="font-medium text-slate-800">{detailEvent.affectedUserName ?? '—'}</p>
              </div>
              <div className="col-span-2">
                <p className="text-[11px] text-slate-400">Folder / Document</p>
                <p className="font-mono text-[11px] text-slate-800">
                  {detailEvent.folderPath ?? detailEvent.documentName ?? detailEvent.targetLabel}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Client IP</p>
                <p className="font-mono text-[11px] text-slate-700">
                  {detailEvent.ipAddress || 'Unavailable'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Event ID</p>
                <p className="font-mono text-[11px] text-slate-700">{detailEvent.id}</p>
              </div>
              {detailEvent.userAgent && (
                <div className="col-span-2">
                  <p className="text-[11px] text-slate-400">User Agent</p>
                  <p className="break-all text-[11px] text-slate-600">{detailEvent.userAgent}</p>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <p className="font-semibold text-slate-900">Sanitized Event Metadata</p>
              <pre className="max-h-72 overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800">
                {JSON.stringify(detailEvent.metadata, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
