'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { FirstTimeFaceRegisterModal } from '../../components/attendance/FirstTimeFaceRegisterModal';
import { getMyBiometricStatusAction } from '../../actions/attendance/biometric.actions';
import { HRMS_DEFAULT_POLICY } from '../../config';
import type { BiometricStatusDTO } from '../../types';

export function MyFaceRegistrationPage() {
  const [status, setStatus] = useState<BiometricStatusDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const loadStatus = useCallback(async () => {
    const res = await getMyBiometricStatusAction();
    setLoading(false);
    if (res.ok) {
      setStatus(res.data);
    } else {
      setBanner({ type: 'error', text: res.error });
    }
  }, []);

  useEffect(() => {
    let active = true;
    void getMyBiometricStatusAction().then((res) => {
      if (!active) return;
      setLoading(false);
      if (res.ok) {
        setStatus(res.data);
      } else {
        setBanner({ type: 'error', text: res.error });
      }
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="mx-auto max-w-[960px] space-y-5">
      <PageHeader
        title="My Face Registration"
        subtitle={`New employees register their live face once here. Daily Check-In and Check-Out match your registered face within the ${HRMS_DEFAULT_POLICY.geofenceRadiusMeters}m office range.`}
        actions={
          <Link
            href="/dashboard/my-attendance"
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Go to My Attendance
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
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

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
          Checking your face registration status...
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Employee Biometric Profile
                </p>
                <h2 className="mt-0.5 text-base font-semibold text-slate-900">
                  {status?.employeeName ?? 'Employee'}
                </h2>
                <p className="text-xs text-slate-500">
                  {status?.employeeCode ?? 'Active Workspace Member'}
                  {status?.departmentName ? ` · ${status.departmentName}` : ''}
                </p>
              </div>
              {status?.enrolled ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Registered ({status.descriptorCount} samples)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Pending Registration
                </span>
              )}
            </div>

            {status?.enrolled ? (
              <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-900">
                <div className="flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  Face Registration Complete &amp; Locked
                </div>
                <p className="leading-relaxed text-emerald-800">
                  Your encrypted 128-D facial embeddings were saved on{' '}
                  <strong>{status.enrolledAt ? status.enrolledAt.slice(0, 10) : 'record'}</strong>.
                  From now on, only your matched face can Check In and Check Out inside the{' '}
                  <strong>{HRMS_DEFAULT_POLICY.geofenceRadiusMeters}m</strong> office geofence.
                </p>
                <p className="text-[11px] text-emerald-700">
                  Note: Self re-registration is locked for security. Contact HR/Admin if you ever
                  need a biometric reset.
                </p>
                <div className="pt-1">
                  <Link
                    href="/dashboard/my-attendance"
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#635BDB] px-4 text-xs font-semibold text-white hover:bg-[#5249C9]"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    Proceed to Check In / Check Out
                  </Link>
                </div>
              </div>
            ) : (
              <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-700">
                <div className="flex items-center gap-2 font-semibold text-slate-900">
                  <UserCheck className="h-4 w-4 text-[#635BDB]" />
                  One-Time Face Scan Setup
                </div>
                <ol className="list-decimal space-y-1.5 pl-4 text-slate-600">
                  <li>Allow camera access when prompted.</li>
                  <li>Look inside the circular guide while 5 multi-angle face frames are captured.</li>
                  <li>Accept the biometric privacy notice and save your encrypted profile.</li>
                  <li>
                    Mark daily attendance from My Attendance using your saved face +{' '}
                    {HRMS_DEFAULT_POLICY.geofenceRadiusMeters}m GPS.
                  </li>
                </ol>
                <button
                  type="button"
                  onClick={() => setModalOpen(true)}
                  className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#635BDB] px-4 text-xs font-semibold text-white hover:bg-[#5249C9]"
                >
                  <Camera className="h-4 w-4" />
                  Start First-Time Face Registration
                </button>
              </div>
            )}
          </div>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
              Attendance Verification Rules
            </h3>
            <div className="space-y-3 text-xs text-slate-600">
              <div className="flex items-start gap-2.5 rounded-lg border border-slate-100 bg-slate-50 p-3">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#635BDB]" />
                <div>
                  <p className="font-semibold text-slate-800">
                    Strict {HRMS_DEFAULT_POLICY.geofenceRadiusMeters}m Office Range
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed">
                    {HRMS_DEFAULT_POLICY.officeName} ({HRMS_DEFAULT_POLICY.officeLatitude},{' '}
                    {HRMS_DEFAULT_POLICY.officeLongitude})
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2.5 rounded-lg border border-slate-100 bg-slate-50 p-3">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <div>
                  <p className="font-semibold text-slate-800">
                    Encrypted Face Match Required
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed">
                    Both Check-In and Check-Out verify your live face against your encrypted
                    profile on the server.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {modalOpen && (
        <FirstTimeFaceRegisterModal
          open={modalOpen}
          snapshotStorageConfigured={Boolean(status?.snapshotStorageConfigured)}
          onClose={() => setModalOpen(false)}
          onRegistered={(updated) => {
            setStatus(updated);
            setBanner({
              type: 'success',
              text: `Face registered successfully! You can now mark daily Check-In & Check-Out with your face and ${HRMS_DEFAULT_POLICY.geofenceRadiusMeters}m GPS.`,
            });
            void loadStatus();
          }}
        />
      )}
    </div>
  );
}
