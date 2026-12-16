'use client';

import React, { useId, useState } from 'react';
import { Modal } from '@/components/common/Modal';
import { updateHrmsPolicyAction } from '../../actions/attendance/settings.actions';
import type { HrmsPolicySettingsDTO } from '../../types';

interface HrmsPolicySettingsModalProps {
  open: boolean;
  policy: HrmsPolicySettingsDTO;
  onClose: () => void;
  onSaved: (updated: HrmsPolicySettingsDTO) => void;
}

export function HrmsPolicySettingsModal({
  open,
  policy,
  onClose,
  onSaved,
}: HrmsPolicySettingsModalProps) {
  const baseId = useId();
  const [form, setForm] = useState({
    officeName: policy.officeName,
    officeLatitude: policy.officeLatitude,
    officeLongitude: policy.officeLongitude,
    geofenceRadiusMeters: policy.geofenceRadiusMeters,
    enforceGeofence: policy.enforceGeofence,
    requireFaceVerification: policy.requireFaceVerification,
    shiftStartTime: policy.shiftStartTime,
    shiftEndTime: policy.shiftEndTime,
    lateGraceMinutes: policy.lateGraceMinutes,
    requiredDailyHours: policy.requiredDailyHours,
    halfDayHoursThreshold: policy.halfDayHoursThreshold,
    workingDaysCsv: policy.workingDaysCsv,
    defaultClQuota: policy.defaultClQuota,
    defaultSlQuota: policy.defaultSlQuota,
    defaultElQuota: policy.defaultElQuota,
    defaultCompOffQuota: policy.defaultCompOffQuota,
    faceMatchThreshold: policy.faceMatchThreshold,
  });
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCaptureOfficeLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setError('Geolocation is not supported in this browser.');
      return;
    }
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setForm((prev) => ({
          ...prev,
          officeLatitude: Number(pos.coords.latitude.toFixed(7)),
          officeLongitude: Number(pos.coords.longitude.toFixed(7)),
        }));
      },
      (err) => {
        setLocating(false);
        setError(err.message || 'Unable to capture live office coordinates.');
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 }
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await updateHrmsPolicyAction(form);
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onSaved(res.data);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Geofence, Shift & Leave Quota Policy"
      subtitle="Configure workspace office coordinates, attendance enforcement, working hours, and default yearly leave quotas."
      maxWidth="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`${baseId}-officeName`} className="mb-1 block text-xs font-medium text-slate-700">
              Office Location Name
            </label>
            <input
              id={`${baseId}-officeName`}
              type="text"
              required
              value={form.officeName}
              onChange={(e) => setForm({ ...form, officeName: e.target.value })}
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor={`${baseId}-geofenceRadius`} className="mb-1 block text-xs font-medium text-slate-700">
              Geofence Radius (meters)
            </label>
            <input
              id={`${baseId}-geofenceRadius`}
              type="number"
              min={20}
              max={50000}
              value={form.geofenceRadiusMeters}
              onChange={(e) =>
                setForm({ ...form, geofenceRadiusMeters: Number(e.target.value) })
              }
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm"
            />
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label htmlFor={`${baseId}-officeLat`} className="block text-xs font-medium text-slate-700">
                Office Latitude
              </label>
              <button
                type="button"
                disabled={locating}
                onClick={handleCaptureOfficeLocation}
                className="text-[11px] font-semibold text-[#635BDB] hover:underline disabled:opacity-50"
              >
                {locating ? 'Fetching...' : 'Use Current Live Location'}
              </button>
            </div>
            <input
              id={`${baseId}-officeLat`}
              type="number"
              step="0.0000001"
              value={form.officeLatitude}
              onChange={(e) =>
                setForm({ ...form, officeLatitude: Number(e.target.value) })
              }
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor={`${baseId}-officeLng`} className="mb-1 block text-xs font-medium text-slate-700">
              Office Longitude
            </label>
            <input
              id={`${baseId}-officeLng`}
              type="number"
              step="0.0000001"
              value={form.officeLongitude}
              onChange={(e) =>
                setForm({ ...form, officeLongitude: Number(e.target.value) })
              }
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div>
            <label htmlFor={`${baseId}-shiftStart`} className="mb-1 block text-xs font-medium text-slate-700">
              Shift Start
            </label>
            <input
              id={`${baseId}-shiftStart`}
              type="time"
              value={form.shiftStartTime}
              onChange={(e) => setForm({ ...form, shiftStartTime: e.target.value })}
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor={`${baseId}-shiftEnd`} className="mb-1 block text-xs font-medium text-slate-700">
              Shift End
            </label>
            <input
              id={`${baseId}-shiftEnd`}
              type="time"
              value={form.shiftEndTime}
              onChange={(e) => setForm({ ...form, shiftEndTime: e.target.value })}
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor={`${baseId}-grace`} className="mb-1 block text-xs font-medium text-slate-700">
              Grace (min)
            </label>
            <input
              id={`${baseId}-grace`}
              type="number"
              min={0}
              max={180}
              value={form.lateGraceMinutes}
              onChange={(e) =>
                setForm({ ...form, lateGraceMinutes: Number(e.target.value) })
              }
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor={`${baseId}-halfDayHours`} className="mb-1 block text-xs font-medium text-slate-700">
              Half Day Min (h)
            </label>
            <input
              id={`${baseId}-halfDayHours`}
              type="number"
              step="0.5"
              min={0.5}
              max={12}
              value={form.halfDayHoursThreshold}
              onChange={(e) =>
                setForm({ ...form, halfDayHoursThreshold: Number(e.target.value) })
              }
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor={`${baseId}-fullDayHours`} className="mb-1 block text-xs font-medium text-slate-700">
              Full Day Hours
            </label>
            <input
              id={`${baseId}-fullDayHours`}
              type="number"
              step="0.25"
              min={1}
              max={16}
              value={form.requiredDailyHours}
              onChange={(e) =>
                setForm({ ...form, requiredDailyHours: Number(e.target.value) })
              }
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`${baseId}-workingDays`} className="mb-1 block text-xs font-medium text-slate-700">
              Working Days CSV (e.g. MON,TUE,WED,THU,FRI,SAT)
            </label>
            <input
              id={`${baseId}-workingDays`}
              type="text"
              value={form.workingDaysCsv}
              onChange={(e) => setForm({ ...form, workingDaysCsv: e.target.value })}
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor={`${baseId}-faceThreshold`} className="mb-1 block text-xs font-medium text-slate-700">
              Face Match Distance Threshold
            </label>
            <input
              id={`${baseId}-faceThreshold`}
              type="number"
              step="0.01"
              min={0.2}
              max={0.75}
              value={form.faceMatchThreshold}
              onChange={(e) =>
                setForm({ ...form, faceMatchThreshold: Number(e.target.value) })
              }
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div>
            <label htmlFor={`${baseId}-clQuota`} className="mb-1 block text-xs font-medium text-slate-700">CL Quota</label>
            <input
              id={`${baseId}-clQuota`}
              type="number"
              min={0}
              value={form.defaultClQuota}
              onChange={(e) => setForm({ ...form, defaultClQuota: Number(e.target.value) })}
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor={`${baseId}-slQuota`} className="mb-1 block text-xs font-medium text-slate-700">SL Quota</label>
            <input
              id={`${baseId}-slQuota`}
              type="number"
              min={0}
              value={form.defaultSlQuota}
              onChange={(e) => setForm({ ...form, defaultSlQuota: Number(e.target.value) })}
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor={`${baseId}-elQuota`} className="mb-1 block text-xs font-medium text-slate-700">EL Quota</label>
            <input
              id={`${baseId}-elQuota`}
              type="number"
              min={0}
              value={form.defaultElQuota}
              onChange={(e) => setForm({ ...form, defaultElQuota: Number(e.target.value) })}
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor={`${baseId}-compOffQuota`} className="mb-1 block text-xs font-medium text-slate-700">
              Comp-Off Quota
            </label>
            <input
              id={`${baseId}-compOffQuota`}
              type="number"
              min={0}
              value={form.defaultCompOffQuota}
              onChange={(e) =>
                setForm({ ...form, defaultCompOffQuota: Number(e.target.value) })
              }
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-6 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
          <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={form.enforceGeofence}
              onChange={(e) => setForm({ ...form, enforceGeofence: e.target.checked })}
              className="rounded border-slate-300 text-[#635BDB]"
            />
            Enforce Office Geofence on Check-In/Out
          </label>
          <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={form.requireFaceVerification}
              onChange={(e) =>
                setForm({ ...form, requireFaceVerification: e.target.checked })
              }
              className="rounded border-slate-300 text-[#635BDB]"
            />
            Require Biometric Face Enrollment Match
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg border border-slate-200 px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="h-9 rounded-lg bg-[#635BDB] px-4 text-xs font-medium text-white hover:bg-[#5249C9] disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Policy'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
