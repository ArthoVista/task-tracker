'use client';

import React, { useId, useState } from 'react';
import { Modal } from '@/components/common/Modal';
import { submitAttendanceCorrectionAction } from '../../actions/attendance/attendance.actions';
import type { AttendanceRecordDTO } from '../../types';

interface CorrectionRequestModalProps {
  open: boolean;
  record: AttendanceRecordDTO | null;
  onClose: () => void;
  onSubmitted: () => void;
}

export function CorrectionRequestModal({
  open,
  record,
  onClose,
  onSubmitted,
}: CorrectionRequestModalProps) {
  const checkInId = useId();
  const checkOutId = useId();
  const reasonId = useId();
  const [requestedCheckInTime, setRequestedCheckInTime] = useState('10:00');
  const [requestedCheckOutTime, setRequestedCheckOutTime] = useState('18:15');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!record) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const res = await submitAttendanceCorrectionAction({
      attendanceId: record.id,
      requestedCheckInTime: requestedCheckInTime || null,
      requestedCheckOutTime: requestedCheckOutTime || null,
      reason,
    });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setReason('');
    onSubmitted();
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Request Attendance Correction"
      subtitle={`Date: ${record.dateKey} · Submit corrected check-in/out times for HR/Manager review.`}
      maxWidth="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={checkInId} className="mb-1 block text-xs font-medium text-slate-700">
              Requested Check-In (IST)
            </label>
            <input
              id={checkInId}
              type="time"
              value={requestedCheckInTime}
              onChange={(e) => setRequestedCheckInTime(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm text-slate-800 focus:border-[#635BDB] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor={checkOutId} className="mb-1 block text-xs font-medium text-slate-700">
              Requested Check-Out (IST)
            </label>
            <input
              id={checkOutId}
              type="time"
              value={requestedCheckOutTime}
              onChange={(e) => setRequestedCheckOutTime(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm text-slate-800 focus:border-[#635BDB] focus:outline-none"
            />
          </div>
        </div>
        <div>
          <label htmlFor={reasonId} className="mb-1 block text-xs font-medium text-slate-700">
            Reason <span className="text-rose-500">*</span>
          </label>
          <textarea
            id={reasonId}
            rows={3}
            required
            minLength={5}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Explain missed punch, field visit, or GPS/camera glitch..."
            className="w-full rounded-lg border border-slate-200 p-2.5 text-sm text-slate-800 focus:border-[#635BDB] focus:outline-none"
          />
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
            disabled={submitting}
            className="h-9 rounded-lg bg-[#635BDB] px-4 text-xs font-medium text-white hover:bg-[#5249C9] disabled:opacity-50"
          >
            {submitting ? 'Submitting...' : 'Submit Request'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
