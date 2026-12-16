'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Clock,
  Edit3,
  LogOut,
  MapPin,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { EmptyState } from '@/components/common/EmptyState';
import { PaginationBar } from '@/components/common/PaginationBar';
import { HrmsStatCard } from '../../components/shared/HrmsStatCard';
import { HrmsCalendarGrid } from '../../components/shared/HrmsCalendarGrid';
import {
  AttendanceStatusPill,
  CorrectionStatusPill,
} from '../../components/shared/AttendanceStatusPill';
import { AttendanceCheckModal } from '../../components/attendance/AttendanceCheckModal';
import { CorrectionRequestModal } from '../../components/attendance/CorrectionRequestModal';
import { useGeolocation } from '../../hooks/useGeolocation';
import {
  checkInAction,
  checkOutAction,
  getMyAttendanceWorkspaceAction,
} from '../../actions/attendance/attendance.actions';
import { acceptBiometricConsentAction } from '../../actions/attendance/biometric.actions';
import { listHolidaysAction } from '../../actions/holidays/holiday.actions';
import {
  BIOMETRIC_CONSENT_DISCLOSURE,
  BIOMETRIC_CONSENT_POLICY_VERSION,
  HRMS_DEFAULT_PAGE_SIZE,
} from '../../config';
import { formatDateKeyInTimezone, formatTimeHhMmInTimezone } from '../../utils/dateTime';
import type {
  AttendanceRecordDTO,
  BiometricStatusDTO,
  HolidayDTO,
  HrmsPolicySettingsDTO,
  LivenessTelemetryInput,
} from '../../types';

export function MyAttendancePage() {
  const [today, setToday] = useState<AttendanceRecordDTO | null>(null);
  const [history, setHistory] = useState<AttendanceRecordDTO[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [calendarRecords, setCalendarRecords] = useState<AttendanceRecordDTO[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(HRMS_DEFAULT_PAGE_SIZE);
  const [holidays, setHolidays] = useState<HolidayDTO[]>([]);
  const [policy, setPolicy] = useState<HrmsPolicySettingsDTO | null>(null);
  const [biometricStatus, setBiometricStatus] = useState<BiometricStatusDTO | null>(null);
  const [todayDateKey, setTodayDateKey] = useState(() => formatDateKeyInTimezone());
  const [monthKey, setMonthKey] = useState(() => formatDateKeyInTimezone().slice(0, 7));
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [terminalMode, setTerminalMode] = useState<'check-in' | 'check-out' | null>(null);
  const [consentBusy, setConsentBusy] = useState(false);
  const [correctionRecord, setCorrectionRecord] = useState<AttendanceRecordDTO | null>(null);

  const geo = useGeolocation(policy);

  const loadData = useCallback(async () => {
    const [attRes, holRes] = await Promise.all([
      getMyAttendanceWorkspaceAction({ monthKey, page, pageSize }),
      listHolidaysAction(Number(monthKey.slice(0, 4))),
    ]);
    setLoading(false);
    if (attRes.ok) {
      setToday(attRes.data.today);
      setHistory(attRes.data.history.items);
      setHistoryTotal(attRes.data.history.total);
      setCalendarRecords(attRes.data.calendarRecords);
      setPolicy(attRes.data.policy);
      setBiometricStatus(attRes.data.biometricStatus);
      setTodayDateKey(attRes.data.todayDateKey);
    } else {
      setBanner({ type: 'error', text: attRes.error });
    }
    if (holRes.ok) {
      setHolidays(holRes.data);
    }
  }, [monthKey, page, pageSize]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      getMyAttendanceWorkspaceAction({ monthKey, page, pageSize }),
      listHolidaysAction(Number(monthKey.slice(0, 4))),
    ]).then(([attRes, holRes]) => {
      if (!active) return;
      setLoading(false);
      if (attRes.ok) {
        setToday(attRes.data.today);
        setHistory(attRes.data.history.items);
        setHistoryTotal(attRes.data.history.total);
        setCalendarRecords(attRes.data.calendarRecords);
        setPolicy(attRes.data.policy);
        setBiometricStatus(attRes.data.biometricStatus);
        setTodayDateKey(attRes.data.todayDateKey);
      } else {
        setBanner({ type: 'error', text: attRes.error });
      }
      if (holRes.ok) {
        setHolidays(holRes.data);
      }
    });
    return () => {
      active = false;
    };
  }, [monthKey, page, pageSize]);

  const handleTerminalVerified = useCallback(
    async (payload: {
      latitude: number | null;
      longitude: number | null;
      descriptor: number[] | null;
      livenessTelemetry?: LivenessTelemetryInput;
    }): Promise<boolean> => {
      setBanner(null);
      if (terminalMode === 'check-out') {
        const res = await checkOutAction({
          latitude: payload.latitude,
          longitude: payload.longitude,
          descriptor: payload.descriptor,
          livenessTelemetry: payload.livenessTelemetry,
        });
        if (!res.ok) {
          setBanner({ type: 'error', text: res.error });
          return false;
        }
        setBanner({
          type: 'success',
          text: `Checked out (${res.data.workHours}h logged).`,
        });
        await loadData();
        return true;
      }

      const res = await checkInAction({
        latitude: payload.latitude,
        longitude: payload.longitude,
        descriptor: payload.descriptor,
        livenessTelemetry: payload.livenessTelemetry,
      });
      if (!res.ok) {
        setBanner({ type: 'error', text: res.error });
        return false;
      }
      setBanner({ type: 'success', text: 'Checked in successfully.' });
      await loadData();
      return true;
    },
    [loadData, terminalMode]
  );

  const pendingAdminRegistration = Boolean(
    policy?.requireFaceVerification && !biometricStatus?.enrolled
  );

  const handleCheckInClick = () => {
    setBanner(null);
    if (pendingAdminRegistration) {
      setBanner({
        type: 'error',
        text: biometricStatus?.consentAccepted
          ? 'Your biometric consent is accepted. Ask Admin/HR to complete your Face Registration on the Admin Face Registration page.'
          : 'Accept Biometric Privacy Consent below, then ask Admin/HR to complete your Face Registration.',
      });
      return;
    }
    setTerminalMode('check-in');
  };

  const handleCheckOutClick = () => {
    setBanner(null);
    if (pendingAdminRegistration) {
      setBanner({
        type: 'error',
        text: 'Admin/HR must complete your Face Registration before Check-Out.',
      });
      return;
    }
    setTerminalMode('check-out');
  };

  const handleAcceptConsent = async () => {
    setConsentBusy(true);
    setBanner(null);
    const res = await acceptBiometricConsentAction(BIOMETRIC_CONSENT_POLICY_VERSION);
    setConsentBusy(false);
    if (!res.ok) {
      setBanner({ type: 'error', text: res.error });
      return;
    }
    setBiometricStatus(res.data);
    setBanner({
      type: 'success',
      text: 'Biometric consent recorded! Admin/HR can now register your face from the Admin Face Registration page.',
    });
  };

  const monthRecords = useMemo(
    () => calendarRecords.filter((r) => r.dateKey.startsWith(monthKey)),
    [calendarRecords, monthKey]
  );

  const summary = useMemo(() => {
    const present = monthRecords.filter(
      (r) => r.status === 'PRESENT' || r.status === 'LATE'
    ).length;
    const late = monthRecords.filter((r) => r.isLate).length;
    const totalHours = monthRecords.reduce((acc, r) => acc + r.workHours, 0);
    return {
      present,
      late,
      totalHours: Number(totalHours.toFixed(1)),
    };
  }, [monthRecords]);

  const columns: ColumnDef<AttendanceRecordDTO>[] = [
    {
      key: 'dateKey',
      header: 'Date',
      render: (r) => <span className="font-medium text-slate-900 tabular-nums">{r.dateKey}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <AttendanceStatusPill status={r.status} />,
    },
    {
      key: 'checkIn',
      header: 'Check-In',
      render: (r) => (
        <span className="text-slate-700 tabular-nums">
          {r.checkInTime
            ? formatTimeHhMmInTimezone(new Date(r.checkInTime), policy?.timezone)
            : '—'}
        </span>
      ),
    },
    {
      key: 'checkOut',
      header: 'Check-Out',
      render: (r) => (
        <span className="text-slate-700 tabular-nums">
          {r.checkOutTime
            ? formatTimeHhMmInTimezone(new Date(r.checkOutTime), policy?.timezone)
            : '—'}
        </span>
      ),
    },
    {
      key: 'hours',
      header: 'Hours',
      render: (r) => (
        <span className="text-slate-700 tabular-nums">
          {r.workHours}h{r.overtimeHours > 0 ? ` (+${r.overtimeHours}h OT)` : ''}
        </span>
      ),
    },
    {
      key: 'verification',
      header: 'Verification',
      render: (r) => (
        <div className="flex flex-wrap gap-1 text-[11px]">
          {r.geoVerified && (
            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700">
              GPS {r.checkInDistanceMeters ?? 0}m
            </span>
          )}
          {r.faceMatched && (
            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[#5249C9]">
              Face Match
            </span>
          )}
          {!r.geoVerified && !r.faceMatched && (
            <span className="text-slate-400">{r.checkInMethod}</span>
          )}
        </div>
      ),
    },
    {
      key: 'correction',
      header: 'Correction',
      render: (r) =>
        r.correctionStatus !== 'NONE' ? (
          <CorrectionStatusPill status={r.correctionStatus} />
        ) : (
          <button
            type="button"
            onClick={() => setCorrectionRecord(r)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
          >
            <Edit3 className="h-3 w-3" />
            Request Fix
          </button>
        ),
    },
  ];

  return (
    <div className="mx-auto max-w-[1300px] space-y-5">
      <PageHeader
        title="My Attendance"
        subtitle={`Today (${todayDateKey}) · Shift ${policy?.shiftStartTime ?? '10:00'} – ${policy?.shiftEndTime ?? '18:15'} (${policy?.timezone ?? 'Asia/Kolkata'})`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void geo.captureLocation()}
              disabled={geo.loading}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <MapPin className="h-3.5 w-3.5 text-[#635BDB]" />
              {geo.loading ? 'Locating...' : 'Verify GPS'}
            </button>
            {!today?.checkInTime ? (
              <button
                type="button"
                onClick={handleCheckInClick}
                disabled={loading || pendingAdminRegistration}
                title={
                  pendingAdminRegistration
                    ? 'Awaiting Admin Face Registration'
                    : undefined
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#635BDB] px-4 text-xs font-medium text-white hover:bg-[#5249C9] disabled:opacity-50"
              >
                <Camera className="h-3.5 w-3.5" />
                {pendingAdminRegistration ? 'Registration Pending' : 'Check In'}
              </button>
            ) : !today?.checkOutTime ? (
              <button
                type="button"
                onClick={handleCheckOutClick}
                disabled={loading}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-slate-900 px-4 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                Check Out
              </button>
            ) : (
              <span className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-emerald-200 bg-emerald-50 px-3 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Completed ({today.workHours}h)
              </span>
            )}
          </div>
        }
      />

      {banner && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium ${
            banner.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700'
          }`}
        >
          {banner.text}
        </div>
      )}

      {pendingAdminRegistration && !loading && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-2.5 text-xs text-amber-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <strong>Face Registration Pending (Admin Only):</strong>{' '}
              {biometricStatus?.consentAccepted
                ? 'Your privacy consent is accepted. Ask your Admin/HR to scan and complete your Face Registration.'
                : 'Ask your Admin/HR to scan and complete your Face Registration from Admin → Face Registration. You can also review the biometric privacy notice below.'}
            </div>
            {!biometricStatus?.consentAccepted ? (
              <button
                type="button"
                disabled={consentBusy}
                onClick={() => void handleAcceptConsent()}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#635BDB] px-3 text-xs font-semibold text-white hover:bg-[#5249C9] disabled:opacity-50"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {consentBusy ? 'Saving...' : 'Accept Biometric Consent'}
              </button>
            ) : (
              <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-semibold text-emerald-800">
                Consent Accepted — Ready for Admin Scan
              </span>
            )}
          </div>
          <p className="text-[11px] leading-relaxed text-amber-800">
            {BIOMETRIC_CONSENT_DISCLOSURE}
          </p>
        </div>
      )}

      {policy?.enforceGeofence && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-3 sm:px-4 text-xs text-slate-600">
          <div className="flex min-w-0 items-start sm:items-center gap-2">
            <MapPin className="mt-0.5 sm:mt-0 h-4 w-4 shrink-0 text-[#635BDB]" />
            <span className="min-w-0 break-words">
              Office Geofence: <strong>{policy.officeName}</strong> (radius{' '}
              {policy.geofenceRadiusMeters}m)
            </span>
          </div>
          {geo.distanceMeters !== null ? (
            <span
              className={`font-semibold ${
                geo.withinGeofence ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              Current distance: {geo.distanceMeters}m{' '}
              {geo.withinGeofence ? '(Inside Geofence)' : '(Outside Geofence)'}
            </span>
          ) : geo.error ? (
            <span className="text-amber-700">{geo.error}</span>
          ) : (
            <span className="text-slate-400">
              Location &amp; camera verified on Check-In / Check-Out
            </span>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <HrmsStatCard
          label="Today Status"
          value={today ? today.status.replace('_', ' ') : 'NOT CHECKED IN'}
          hint={
            today?.checkInTime
              ? `In: ${formatTimeHhMmInTimezone(new Date(today.checkInTime), policy?.timezone)}`
              : 'Click Check In to log start of day'
          }
          icon={<Clock className="h-4 w-4 text-[#635BDB]" />}
        />
        <HrmsStatCard
          label="Days Attended (Month)"
          value={summary.present}
          hint={`${summary.late} late check-in(s)`}
          icon={<CheckCircle2 className="h-4 w-4 text-emerald-600" />}
        />
        <HrmsStatCard
          label="Hours Logged (Month)"
          value={`${summary.totalHours}h`}
          hint={`Target ${policy?.requiredDailyHours ?? 8}h/day`}
          icon={<Clock className="h-4 w-4 text-indigo-600" />}
        />
        <HrmsStatCard
          label="Face Biometrics"
          value={biometricStatus?.enrolled ? 'Registered' : 'Not Registered'}
          hint={
            biometricStatus?.enrolled
              ? `${biometricStatus.descriptorCount} encrypted sample(s) saved`
              : 'First-time face scan needed to check in'
          }
          icon={
            biometricStatus?.enrolled ? (
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
            ) : (
              <ShieldAlert className="h-4 w-4 text-amber-600" />
            )
          }
        />
      </div>

      {/* Temporarily commented out: Biometric Privacy & Consent card */}

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Monthly Attendance Calendar
          </h2>
          <input
            type="month"
            aria-label="Select attendance calendar month"
            value={monthKey}
            onChange={(e) => setMonthKey(e.target.value)}
            className="h-8 w-full sm:w-auto rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
          />
        </div>
        <HrmsCalendarGrid
          monthKey={monthKey}
          attendanceRecords={monthRecords}
          holidays={holidays}
          todayDateKey={todayDateKey}
          timezone={policy?.timezone}
          canMarkToday={!today?.checkInTime && !loading && !pendingAdminRegistration}
          canCheckOutToday={Boolean(
            today?.checkInTime && !today?.checkOutTime && !loading && !pendingAdminRegistration
          )}
          markingBusy={Boolean(terminalMode)}
          onMarkToday={handleCheckInClick}
          onCheckOutToday={handleCheckOutClick}
        />
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">
          Recent Attendance Logs
        </h2>
        {loading ? (
          <div className="py-10 text-center text-xs text-slate-500">
            Loading attendance logs...
          </div>
        ) : (
          <DataTable
            data={history}
            columns={columns}
            keyExtractor={(r) => r.id}
            emptyState={
              <EmptyState
                icon={<Clock className="h-5 w-5" />}
                title="No attendance records yet"
                description="Your daily check-in and check-out history will appear here."
              />
            }
          />
        )}
        <PaginationBar
          page={page}
          pageSize={pageSize}
          total={historyTotal}
          itemLabel="attendance records"
          onPageChange={setPage}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize);
            setPage(1);
          }}
          className="mt-3"
        />
      </div>

      {terminalMode && (
        <AttendanceCheckModal
          key={terminalMode}
          open={Boolean(terminalMode)}
          mode={terminalMode}
          policy={policy}
          todayRecord={today}
          requireBiometricDescriptor={Boolean(
            policy?.requireFaceVerification && biometricStatus?.enrolled
          )}
          onClose={() => setTerminalMode(null)}
          onVerified={handleTerminalVerified}
        />
      )}

      <CorrectionRequestModal
        key={correctionRecord?.id ?? 'none'}
        open={Boolean(correctionRecord)}
        record={correctionRecord}
        onClose={() => setCorrectionRecord(null)}
        onSubmitted={() => {
          setBanner({ type: 'success', text: 'Correction request submitted for review.' });
          void loadData();
        }}
      />
    </div>
  );
}
