'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  FileSpreadsheet,
  LogIn,
  LogOut,
  Users,
} from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { SearchInput } from '@/components/common/SearchInput';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { EmptyState } from '@/components/common/EmptyState';
import { PaginationBar } from '@/components/common/PaginationBar';
import type { HrAccessContextDTO } from '@/features/hr/types';
import { AttendanceStatusPill } from '../../components/shared/AttendanceStatusPill';
import { HrmsStatCard } from '../../components/shared/HrmsStatCard';
import { triggerTextFileDownload } from '../../components/shared/downloadFile';
import {
  exportHrmsReportAction,
  getHrmsMonthlyReportAction,
} from '../../actions/attendance/reports.actions';
import { HRMS_DEFAULT_PAGE_SIZE } from '../../config';
import {
  formatDateKeyInTimezone,
  formatTime12hInTimezone,
} from '../../utils/dateTime';
import type {
  AttendanceCheckInMethod,
  EmployeeMonthlyAttendanceSummaryDTO,
  HrmsMonthlyReportDTO,
  LeaveReportSummaryRowDTO,
} from '../../types';

const PUNCH_METHOD_LABELS: Record<AttendanceCheckInMethod, string> = {
  BIOMETRIC: 'Biometric',
  GEO_ONLY: 'Geofence',
  MANUAL: 'Manual',
  ADMIN_MARKED: 'Admin Marked',
};

function formatPunchDateLabel(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return 'Today';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      timeZone: 'UTC',
    }).format(new Date(`${dateKey}T00:00:00Z`));
  } catch {
    return dateKey;
  }
}

function CheckInBadge({
  timeIso,
  timeZone,
  isLate,
  lateByMinutes,
}: {
  timeIso: string | null;
  timeZone?: string;
  isLate: boolean;
  lateByMinutes: number;
}) {
  if (!timeIso) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-400">
        <LogIn className="h-3 w-3 shrink-0" />
        —
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium tabular-nums ${
        isLate
          ? 'border-amber-200 bg-amber-50 text-amber-800'
          : 'border-emerald-200 bg-emerald-50 text-emerald-700'
      }`}
    >
      <LogIn className="h-3 w-3 shrink-0" />
      {formatTime12hInTimezone(new Date(timeIso), timeZone)}
      {isLate && lateByMinutes > 0 && (
        <span className="text-[10px] font-semibold text-amber-700">
          +{lateByMinutes}m
        </span>
      )}
    </span>
  );
}

function CheckOutBadge({
  timeIso,
  hasCheckIn,
  isActiveShift,
  timeZone,
  activeLabel = 'Active',
  missingLabel = 'No out',
}: {
  timeIso: string | null;
  hasCheckIn: boolean;
  isActiveShift: boolean;
  timeZone?: string;
  activeLabel?: string;
  missingLabel?: string;
}) {
  if (timeIso) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50/70 px-2 py-0.5 text-[11px] font-medium tabular-nums text-[#5249C9]">
        <LogOut className="h-3 w-3 shrink-0" />
        {formatTime12hInTimezone(new Date(timeIso), timeZone)}
      </span>
    );
  }
  if (isActiveShift) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/70 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
        {activeLabel}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-400">
      <LogOut className="h-3 w-3 shrink-0" />
      {hasCheckIn ? missingLabel : '—'}
    </span>
  );
}

export function HrReportsPage({ context }: { context: HrAccessContextDTO }) {
  const canExport =
    context.isMainAdmin || context.grantedPermissions.includes('hr.reports.export');

  const [monthKey, setMonthKey] = useState(() => formatDateKeyInTimezone().slice(0, 7));
  const [departmentId, setDepartmentId] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(HRMS_DEFAULT_PAGE_SIZE);
  const [activeTab, setActiveTab] = useState<'attendance' | 'leaves' | 'holidays'>(
    'attendance'
  );
  const [report, setReport] = useState<HrmsMonthlyReportDTO | null>(null);
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedUserIds, setExpandedUserIds] = useState<Set<string>>(() => new Set());

  const reportTimeZone = report?.timezone;
  const todayKey = formatDateKeyInTimezone(new Date(), reportTimeZone);

  const toggleExpandedUser = (userId: string) => {
    setExpandedUserIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  useEffect(() => {
    let active = true;
    void getHrmsMonthlyReportAction({
      monthKey,
      departmentId: departmentId || undefined,
      search: search || undefined,
      page,
      pageSize,
    }).then((res) => {
      if (!active) return;
      setLoading(false);
      if (res.ok) {
        setReport(res.data.report);
        setDepartments(res.data.departments);
        setExpandedUserIds(new Set());
      } else {
        setError(res.error);
      }
    });
    return () => {
      active = false;
    };
  }, [monthKey, departmentId, search, page, pageSize]);

  const handleExport = async (
    reportType: 'attendance' | 'leaves',
    format: 'csv' | 'excel'
  ) => {
    setExporting(true);
    const res = await exportHrmsReportAction({
      monthKey,
      departmentId: departmentId || undefined,
      search: search || undefined,
      reportType,
      format,
    });
    setExporting(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    triggerTextFileDownload(res.data);
  };

  const attCols: ColumnDef<EmployeeMonthlyAttendanceSummaryDTO>[] = [
    {
      key: 'employee',
      header: 'Employee',
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900">{r.employeeName}</div>
          <div className="text-[11px] text-slate-500">
            {r.employeeCode ?? '—'} · {r.departmentName ?? 'Unassigned'}
          </div>
        </div>
      ),
    },
    {
      key: 'checkInOut',
      header: 'Check-In / Check-Out',
      render: (r) => {
        if (!r.latestPunchDateKey || (!r.latestCheckInTime && !r.latestCheckOutTime)) {
          return <span className="text-xs text-slate-400">No punches</span>;
        }
        const dateLabel = formatPunchDateLabel(r.latestPunchDateKey, todayKey);
        const isActiveShift =
          Boolean(r.latestCheckInTime) &&
          !r.latestCheckOutTime &&
          r.latestPunchDateKey === todayKey;
        const showAvg =
          r.dailyLogs.length > 1 && (r.avgCheckInTime || r.avgCheckOutTime);

        return (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <CheckInBadge
                timeIso={r.latestCheckInTime}
                timeZone={reportTimeZone}
                isLate={r.latestIsLate}
                lateByMinutes={r.latestLateByMinutes}
              />
              <span className="text-[11px] text-slate-300">→</span>
              <CheckOutBadge
                timeIso={r.latestCheckOutTime}
                hasCheckIn={Boolean(r.latestCheckInTime)}
                isActiveShift={isActiveShift}
                timeZone={reportTimeZone}
              />
            </div>
            <div className="text-[11px] text-slate-500 tabular-nums">
              <span>{dateLabel}</span>
              {showAvg && (
                <span>
                  {' · '}Avg {r.avgCheckInTime ?? '—'} – {r.avgCheckOutTime ?? '—'}
                </span>
              )}
            </div>
          </div>
        );
      },
    },
    {
      key: 'present',
      header: 'Present / Late / Half',
      render: (r) => (
        <span className="tabular-nums text-xs text-slate-700">
          {r.presentDays} / {r.lateDays} / {r.halfDays}
        </span>
      ),
    },
    {
      key: 'leaveAbsent',
      header: 'Leave / Absent',
      render: (r) => (
        <span className="tabular-nums text-xs text-slate-700">
          {r.onLeaveDays} / {r.absentDays}
        </span>
      ),
    },
    {
      key: 'hours',
      header: 'Hours (OT)',
      render: (r) => (
        <span className="tabular-nums text-xs text-slate-700">
          {r.totalWorkHours}h ({r.totalOvertimeHours}h OT)
        </span>
      ),
    },
    {
      key: 'rate',
      header: 'Attendance %',
      render: (r) => (
        <span
          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
            r.shortAttendanceFlag
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700'
          }`}
        >
          {r.attendancePercentage}%
        </span>
      ),
    },
    {
      key: 'logs',
      header: 'Daily Logs',
      headerClassName: 'text-right',
      className: 'text-right',
      render: (r) => {
        if (r.dailyLogs.length === 0) {
          return <span className="text-xs text-slate-300">—</span>;
        }
        const isExpanded = expandedUserIds.has(r.userId);
        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleExpandedUser(r.userId);
            }}
            aria-expanded={isExpanded}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
              isExpanded
                ? 'border-[#635BDB]/30 bg-indigo-50 text-[#5249C9]'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <span className="tabular-nums">
              {r.dailyLogs.length} {r.dailyLogs.length === 1 ? 'day' : 'days'}
            </span>
            {isExpanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>
        );
      },
    },
  ];

  const leaveCols: ColumnDef<LeaveReportSummaryRowDTO>[] = [
    {
      key: 'employee',
      header: 'Employee',
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900">{r.employeeName}</div>
          <div className="text-[11px] text-slate-500">{r.departmentName ?? '—'}</div>
        </div>
      ),
    },
    {
      key: 'cl',
      header: 'CL Used',
      render: (r) => <span className="tabular-nums">{r.clUsed}</span>,
    },
    {
      key: 'sl',
      header: 'SL Used',
      render: (r) => <span className="tabular-nums">{r.slUsed}</span>,
    },
    {
      key: 'el',
      header: 'EL Used',
      render: (r) => <span className="tabular-nums">{r.elUsed}</span>,
    },
    {
      key: 'lop',
      header: 'Comp-Off / LOP',
      render: (r) => (
        <span className="tabular-nums">
          {r.compOffUsed} / {r.lopUsed}
        </span>
      ),
    },
    {
      key: 'counts',
      header: 'Approved / Pending',
      render: (r) => (
        <span className="tabular-nums text-xs">
          {r.approvedCount} approved · {r.pendingCount} pending
        </span>
      ),
    },
  ];

  return (
    <div className="mx-auto max-w-[1400px] space-y-5">
      <PageHeader
        title="HRMS Reports & Exports"
        subtitle="Monthly attendance summaries, short-attendance alerts (<75%), leave utilization, and CSV/Excel exports."
        actions={
          canExport ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={exporting}
                onClick={() =>
                  void handleExport(
                    activeTab === 'leaves' ? 'leaves' : 'attendance',
                    'csv'
                  )
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
              <button
                type="button"
                disabled={exporting}
                onClick={() =>
                  void handleExport(
                    activeTab === 'leaves' ? 'leaves' : 'attendance',
                    'excel'
                  )
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#635BDB] px-3.5 text-xs font-medium text-white hover:bg-[#5249C9]"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Export Excel (.xls)
              </button>
            </div>
          ) : undefined
        }
      />

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <HrmsStatCard
          label="Working Days (MTD)"
          value={report?.workingDaysInMonth ?? 0}
          hint={`${report?.holidaysInMonth.length ?? 0} holiday(s) in ${monthKey}`}
          icon={<CalendarDays className="h-4 w-4 text-[#635BDB]" />}
        />
        <HrmsStatCard
          label="Avg Attendance Rate"
          value={`${report?.averageAttendanceRate ?? 0}%`}
          hint="Across active department roster"
          icon={<Users className="h-4 w-4 text-emerald-600" />}
        />
        <HrmsStatCard
          label="Short Attendance (<75%)"
          value={report?.shortAttendanceCount ?? 0}
          hint="Employees below policy threshold"
          icon={<AlertTriangle className="h-4 w-4 text-rose-600" />}
        />
        <HrmsStatCard
          label="Total Hours Logged"
          value={`${report?.totalWorkHoursAll ?? 0}h`}
          hint={`${report?.totalOvertimeHoursAll ?? 0}h overtime`}
          icon={<Clock className="h-4 w-4 text-indigo-600" />}
        />
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 rounded-lg bg-slate-100 p-1">
            {(['attendance', 'leaves', 'holidays'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTab === tab
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab === 'attendance'
                  ? 'Attendance Summary'
                  : tab === 'leaves'
                    ? 'Leave Summary'
                    : 'Month Holidays'}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="w-full sm:w-52">
              <SearchInput
                value={search}
                onChange={(val) => {
                  setSearch(val);
                  setPage(1);
                }}
                placeholder="Search employee or code..."
              />
            </div>
            <input
              type="month"
              aria-label="Select report month"
              value={monthKey}
              onChange={(e) => {
                setMonthKey(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-lg border border-slate-200 px-2.5 text-xs"
            />
            <select
              aria-label="Filter report by department"
              value={departmentId}
              onChange={(e) => {
                setDepartmentId(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
            >
              <option value="">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-xs text-slate-500">
            Generating monthly HRMS report...
          </div>
        ) : activeTab === 'attendance' ? (
          <>
            <DataTable
              data={report?.attendanceRows ?? []}
              columns={attCols}
              keyExtractor={(r) => r.userId}
              onRowClick={(r) => {
                if (r.dailyLogs.length > 0) toggleExpandedUser(r.userId);
              }}
              expandedRowKeys={expandedUserIds}
              renderExpandedRow={(r) => (
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-indigo-50 text-[#635BDB]">
                        <Clock className="h-3.5 w-3.5" />
                      </span>
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          {r.employeeName} — Daily Check-In &amp; Check-Out History
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {r.dailyLogs.length} recorded{' '}
                          {r.dailyLogs.length === 1 ? 'entry' : 'entries'} in {monthKey}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      {r.avgCheckInTime && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-medium text-slate-700 tabular-nums">
                          <LogIn className="h-3 w-3 text-emerald-600" />
                          Avg In: {r.avgCheckInTime}
                        </span>
                      )}
                      {r.avgCheckOutTime && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-medium text-slate-700 tabular-nums">
                          <LogOut className="h-3 w-3 text-[#635BDB]" />
                          Avg Out: {r.avgCheckOutTime}
                        </span>
                      )}
                      <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-medium text-slate-700 tabular-nums">
                        Total: {r.totalWorkHours}h
                        {r.totalOvertimeHours > 0 ? ` (+${r.totalOvertimeHours}h OT)` : ''}
                      </span>
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-lg border border-slate-100">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="border-b border-slate-100 bg-slate-50/80 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2">Check-In</th>
                          <th className="px-3 py-2">Check-Out</th>
                          <th className="px-3 py-2">Work Hours</th>
                          <th className="px-3 py-2">Method</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {r.dailyLogs.map((log) => {
                          const logIsActive =
                            Boolean(log.checkInTime) &&
                            !log.checkOutTime &&
                            log.dateKey === todayKey;
                          return (
                            <tr key={log.dateKey} className="hover:bg-slate-50/60">
                              <td className="px-3 py-2 font-medium text-slate-800 tabular-nums whitespace-nowrap">
                                {log.dateKey === todayKey ? (
                                  <span>
                                    {log.dateKey}{' '}
                                    <span className="ml-1 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#5249C9]">
                                      Today
                                    </span>
                                  </span>
                                ) : (
                                  log.dateKey
                                )}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <AttendanceStatusPill status={log.status} />
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <CheckInBadge
                                  timeIso={log.checkInTime}
                                  timeZone={reportTimeZone}
                                  isLate={log.isLate}
                                  lateByMinutes={log.lateByMinutes}
                                />
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <CheckOutBadge
                                  timeIso={log.checkOutTime}
                                  hasCheckIn={Boolean(log.checkInTime)}
                                  isActiveShift={logIsActive}
                                  timeZone={reportTimeZone}
                                  activeLabel="On shift"
                                  missingLabel="Not checked out"
                                />
                              </td>
                              <td className="px-3 py-2 text-slate-700 tabular-nums whitespace-nowrap">
                                {log.workHours}h
                                {log.overtimeHours > 0 ? ` (+${log.overtimeHours}h OT)` : ''}
                              </td>
                              <td className="px-3 py-2 text-[11px] text-slate-500 whitespace-nowrap">
                                {PUNCH_METHOD_LABELS[log.checkInMethod] ?? log.checkInMethod}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              emptyState={
                <EmptyState
                  icon={<Users className="h-5 w-5" />}
                  title="No employee attendance data"
                  description="Active employees in this workspace will appear here."
                />
              }
            />
            <PaginationBar
              page={page}
              pageSize={pageSize}
              total={report?.totalEmployees ?? 0}
              itemLabel="employees"
              onPageChange={setPage}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPage(1);
              }}
            />
          </>
        ) : activeTab === 'leaves' ? (
          <>
            <DataTable
              data={report?.leaveRows ?? []}
              columns={leaveCols}
              keyExtractor={(r) => r.userId}
              emptyState={
                <EmptyState
                  icon={<CalendarDays className="h-5 w-5" />}
                  title="No leave data"
                  description="Leave utilization records will appear here."
                />
              }
            />
            <PaginationBar
              page={page}
              pageSize={pageSize}
              total={report?.totalEmployees ?? 0}
              itemLabel="employees"
              onPageChange={setPage}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPage(1);
              }}
            />
          </>
        ) : (
          <div className="space-y-2">
            {(report?.holidaysInMonth ?? []).length === 0 ? (
              <EmptyState
                icon={<CalendarDays className="h-5 w-5" />}
                title="No holidays in this month"
                description={`No holidays configured for ${monthKey}.`}
              />
            ) : (
              report!.holidaysInMonth.map((h) => (
                <div
                  key={h.id}
                  className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50/50 px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <span className="font-semibold text-slate-900">{h.name}</span>
                    <span className="ml-2 text-slate-500">{h.type}</span>
                  </div>
                  <span className="font-medium text-slate-700 tabular-nums">
                    {h.dateKey}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
