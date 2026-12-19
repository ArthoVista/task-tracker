'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Inbox,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterDropdown } from '@/components/common/FilterDropdown';
import { Modal } from '@/components/common/Modal';
import { cn, formatTimestamp } from '@/lib/utils';
import {
  approveAccessRequestAction,
  getDriveOverviewAction,
  listAdminAccessRequestsAction,
  rejectAccessRequestAction,
  retryRequestGoogleSyncAction,
} from '../actions';
import type {
  AccessRequestItemDTO,
  AdminAccessRequestsDataDTO,
  DriveIntegrationStatusDTO,
  DrivePermissionCapabilities,
  DriveRequestStatus,
} from '../types';
import { DriveSectionHeader } from './DriveSectionHeader';
import { CapabilityBadges } from './PermissionBadges';

const STATUS_BADGE: Record<DriveRequestStatus, { label: string; cls: string }> = {
  PENDING: { label: 'Pending', cls: 'border-amber-200 bg-amber-50 text-amber-800' },
  APPROVED: { label: 'Approved', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  REJECTED: { label: 'Rejected', cls: 'border-rose-200 bg-rose-50 text-rose-700' },
  CANCELLED: { label: 'Cancelled', cls: 'border-slate-200 bg-slate-100 text-slate-600' },
  EXPIRED: { label: 'Expired', cls: 'border-slate-200 bg-slate-100 text-slate-500' },
};

const CAP_LIST: Array<{ key: keyof DrivePermissionCapabilities; label: string }> = [
  { key: 'canView', label: 'View' },
  { key: 'canUpload', label: 'Upload' },
  { key: 'canEdit', label: 'Edit' },
  { key: 'canDownload', label: 'Download' },
  { key: 'canDelete', label: 'Delete' },
  { key: 'canShare', label: 'Share' },
];

function computeFutureDateInput(days: number): string {
  const target = new Date();
  target.setUTCDate(target.getUTCDate() + days);
  return target.toISOString().slice(0, 10);
}

export function AccessRequestsClient() {
  const [data, setData] = useState<AdminAccessRequestsDataDTO | null>(null);
  const [integration, setIntegration] = useState<DriveIntegrationStatusDTO | undefined>(
    undefined
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);

  const [employeeId, setEmployeeId] = useState('ALL');
  const [clientId, setClientId] = useState('ALL');
  const [folderId, setFolderId] = useState('ALL');
  const [departmentId, setDepartmentId] = useState('ALL');
  const [status, setStatus] = useState<DriveRequestStatus | 'ALL'>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [reviewTarget, setReviewTarget] = useState<AccessRequestItemDTO | null>(null);
  const [approvedCaps, setApprovedCaps] = useState<DrivePermissionCapabilities>({
    canView: true,
    canUpload: false,
    canEdit: false,
    canDownload: false,
    canDelete: false,
    canShare: false,
  });
  const [inheritChildren, setInheritChildren] = useState(true);
  const [isOverride, setIsOverride] = useState(false);
  const [expiresAtInput, setExpiresAtInput] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [deciding, setDeciding] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    const reqRes = await listAdminAccessRequestsAction({
      employeeId,
      clientId,
      folderId,
      departmentId,
      status,
      dateFrom,
      dateTo,
    });
    setLoading(false);
    if (!reqRes.ok) {
      setError(reqRes.error);
      return;
    }
    setData(reqRes.data);
  }, [clientId, dateFrom, dateTo, departmentId, employeeId, folderId, status]);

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

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadData]);

  const allFolders = data?.filters.folders;
  const visibleFolders = useMemo(() => {
    if (!allFolders) return [];
    if (clientId === 'ALL') return allFolders;
    return allFolders.filter((f) => f.clientId === clientId);
  }, [allFolders, clientId]);

  const openReviewModal = (req: AccessRequestItemDTO) => {
    setReviewTarget(req);
    setApprovedCaps({ ...(req.approvedPermissions ?? req.requestedPermissions), canView: true });
    setInheritChildren(true);
    setIsOverride(false);
    if (req.requestedDurationDays) {
      setExpiresAtInput(computeFutureDateInput(req.requestedDurationDays));
    } else if (req.expiresAt) {
      setExpiresAtInput(req.expiresAt.slice(0, 10));
    } else {
      setExpiresAtInput('');
    }
    setInternalNote(req.internalNote || '');
  };

  const handleApprove = async () => {
    if (!reviewTarget) return;
    setDeciding(true);
    setError(null);
    setSyncWarning(null);
    const res = await approveAccessRequestAction({
      requestId: reviewTarget.id,
      approvedCapabilities: { ...approvedCaps, canView: true },
      inheritChildren,
      isOverride,
      expiresAt: expiresAtInput ? new Date(`${expiresAtInput}T23:59:59.000Z`).toISOString() : null,
      internalNote,
    });
    setDeciding(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setReviewTarget(null);
    if (res.data.googleSyncStatus === 'FAILED') {
      setSyncWarning(
        `APPLICATION ACCESS UPDATED – GOOGLE DRIVE SYNC FAILED: ${res.data.googleSyncError}`
      );
    } else if (res.data.googleSyncStatus === 'SYNCED') {
      setNotice('Access request approved and synchronized with Google Drive.');
    } else {
      setNotice('Application folder access approved and granted.');
    }
    await loadData();
  };

  const handleReject = async () => {
    if (!reviewTarget) return;
    if (!internalNote.trim() || internalNote.trim().length < 3) {
      setError('Add a brief explanation note before rejecting this access request.');
      return;
    }
    setDeciding(true);
    setError(null);
    const res = await rejectAccessRequestAction({
      requestId: reviewTarget.id,
      internalNote: internalNote.trim(),
    });
    setDeciding(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setReviewTarget(null);
    setNotice('Access request declined without granting folder permissions.');
    await loadData();
  };

  const handleRetrySync = async (requestId: string) => {
    setError(null);
    const res = await retryRequestGoogleSyncAction(requestId);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    if (res.data.googleSyncStatus === 'FAILED') {
      setSyncWarning(`Google Drive permission retry failed: ${res.data.error}`);
    } else {
      setNotice(`Google Drive permission sync updated: ${res.data.googleSyncStatus}`);
    }
    await loadData();
  };

  const stats = data?.stats;

  return (
    <div className="space-y-5">
      <DriveSectionHeader
        title="Access Requests"
        subtitle="Review employee folder access requests, configure exact granted capabilities and expiry, and monitor Google Drive permission sync."
        integration={integration}
        onRefresh={() => void loadData()}
        refreshing={loading}
      />

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          {error}
        </div>
      )}
      {syncWarning && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          <span>{syncWarning}</span>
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
          { label: 'Total Requests', value: stats?.totalRequests ?? 0, icon: Inbox, tone: 'text-indigo-600 bg-indigo-50' },
          { label: 'Pending Review', value: stats?.pendingRequests ?? 0, icon: Clock, tone: 'text-amber-600 bg-amber-50' },
          { label: 'Approved', value: stats?.approvedRequests ?? 0, icon: CheckCircle2, tone: 'text-emerald-600 bg-emerald-50' },
          { label: 'Rejected', value: stats?.rejectedRequests ?? 0, icon: XCircle, tone: 'text-rose-600 bg-rose-50' },
          { label: 'Cancelled', value: stats?.cancelledRequests ?? 0, icon: Ban, tone: 'text-slate-600 bg-slate-100' },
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

      {/* Filters */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-900">
            Request Queue ({data?.requests.length ?? 0})
          </span>
          <button
            type="button"
            onClick={() => {
              setEmployeeId('ALL');
              setClientId('ALL');
              setFolderId('ALL');
              setDepartmentId('ALL');
              setStatus('ALL');
              setDateFrom('');
              setDateTo('');
            }}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            Reset Filters
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <FilterDropdown
            label="Employee"
            value={employeeId}
            onChange={setEmployeeId}
            options={[
              { label: 'All Employees', value: 'ALL' },
              ...(data?.filters.employees ?? []).map((e) => ({ label: e.name, value: e.id })),
            ]}
          />
          <FilterDropdown
            label="Department"
            value={departmentId}
            onChange={setDepartmentId}
            options={[
              { label: 'All Departments', value: 'ALL' },
              ...(data?.filters.departments ?? []).map((d) => ({ label: d.name, value: d.id })),
            ]}
          />
          <FilterDropdown
            label="Client"
            value={clientId}
            onChange={(val) => {
              setClientId(val);
              setFolderId('ALL');
            }}
            options={[
              { label: 'All Clients', value: 'ALL' },
              ...(data?.filters.clients ?? []).map((c) => ({ label: `${c.name} (${c.code})`, value: c.id })),
            ]}
          />
          <FilterDropdown
            label="Folder"
            value={folderId}
            onChange={setFolderId}
            options={[
              { label: 'All Folders', value: 'ALL' },
              ...visibleFolders.map((f) => ({ label: f.path, value: f.id })),
            ]}
          />
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <FilterDropdown
            label="Request Status"
            value={status}
            onChange={(val) => setStatus(val as DriveRequestStatus | 'ALL')}
            options={[
              { label: 'All Statuses', value: 'ALL' },
              { label: 'Pending', value: 'PENDING' },
              { label: 'Approved', value: 'APPROVED' },
              { label: 'Rejected', value: 'REJECTED' },
              { label: 'Cancelled', value: 'CANCELLED' },
              { label: 'Expired', value: 'EXPIRED' },
            ]}
          />
          <input
            type="date"
            aria-label="Request date from"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="h-9 rounded-[10px] border border-slate-200 bg-white px-3 text-xs"
          />
          <input
            type="date"
            aria-label="Request date to"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="h-9 rounded-[10px] border border-slate-200 bg-white px-3 text-xs"
          />
        </div>
      </div>

      {/* Requests Table */}
      {(data?.requests.length ?? 0) === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8">
          <EmptyState
            title="No access requests matching filters"
            description="Employee access requests submitted via My Drive appear here for approval or rejection."
          />
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-3 py-3">Client / Folder</th>
                  <th className="px-3 py-3">Requested</th>
                  <th className="px-3 py-3">Reason</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Google Sync</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data!.requests.map((req) => {
                  const statusMeta = STATUS_BADGE[req.status];
                  return (
                    <tr key={req.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">{req.requesterName}</p>
                        <p className="text-[11px] text-slate-400">
                          {req.departmentName} · {req.requesterEmail}
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        <p className="font-medium text-slate-800">{req.clientName}</p>
                        <p className="font-mono text-[11px] text-slate-500">{req.folderPath}</p>
                      </td>
                      <td className="px-3 py-3">
                        <CapabilityBadges
                          capabilities={req.approvedPermissions ?? req.requestedPermissions}
                        />
                        <p className="mt-1 text-[10px] text-slate-400">
                          {req.requestedDurationDays
                            ? `${req.requestedDurationDays}d requested`
                            : 'Ongoing'}
                        </p>
                      </td>
                      <td className="px-3 py-3 max-w-[240px]">
                        <p className="line-clamp-2 text-[11px] text-slate-600">{req.reason}</p>
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={cn(
                            'inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                            statusMeta.cls
                          )}
                        >
                          {statusMeta.label}
                        </span>
                        <p className="mt-1 text-[10px] text-slate-400">
                          {formatTimestamp(req.createdAt)}
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        {req.status === 'APPROVED' ? (
                          <span
                            className={cn(
                              'inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                              req.googleSyncStatus === 'SYNCED'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : req.googleSyncStatus === 'FAILED'
                                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                                  : 'border-slate-200 bg-slate-100 text-slate-600'
                            )}
                          >
                            {req.googleSyncStatus === 'NOT_APPLICABLE'
                              ? 'Local Only'
                              : req.googleSyncStatus}
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openReviewModal(req)}
                            className="inline-flex h-7 items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 text-[11px] font-semibold text-[#5249C9] hover:bg-indigo-100 cursor-pointer"
                          >
                            <ShieldCheck className="h-3 w-3" />
                            {req.status === 'PENDING' ? 'Review' : 'Details'}
                          </button>
                          {req.status === 'APPROVED' && req.googleSyncStatus === 'FAILED' && (
                            <button
                              type="button"
                              onClick={() => void handleRetrySync(req.id)}
                              title="Retry Google Drive permission synchronization"
                              className="inline-flex h-7 items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
                            >
                              <RotateCw className="h-3 w-3" />
                              Retry Sync
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Review & Decision Modal */}
      <Modal
        open={Boolean(reviewTarget)}
        onClose={() => setReviewTarget(null)}
        maxWidth="620px"
        title={reviewTarget ? `Review Access Request · ${reviewTarget.requesterName}` : 'Request Details'}
        subtitle={
          reviewTarget ? `${reviewTarget.clientName} · ${reviewTarget.folderPath}` : ''
        }
        footer={
          reviewTarget ? (
            <div className="flex w-full items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="inline-flex h-9 items-center rounded-[10px] border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Close
              </button>

              {reviewTarget.status === 'PENDING' && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={deciding}
                    onClick={() => void handleReject()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-rose-200 bg-rose-50 px-3.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Reject Request
                  </button>
                  <button
                    type="button"
                    disabled={deciding}
                    onClick={() => void handleApprove()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#635BDB] px-4 text-xs font-semibold text-white hover:bg-[#5249C9] disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {deciding ? 'Approving...' : 'Approve & Grant Access'}
                  </button>
                </div>
              )}
            </div>
          ) : null
        }
      >
        {reviewTarget && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">{reviewTarget.requesterName}</span>
                <span className="text-[11px] text-slate-500">{reviewTarget.departmentName}</span>
              </div>
              <p className="text-slate-600">{reviewTarget.reason}</p>
            </div>

            {reviewTarget.existingPermissionSummary && (
              <div className="rounded-xl border border-slate-200 p-3 space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-700">
                  Requester Existing Active Permissions on Folder
                </p>
                <CapabilityBadges capabilities={reviewTarget.existingPermissionSummary} />
              </div>
            )}

            {reviewTarget.status === 'PENDING' ? (
              <>
                <div className="space-y-2">
                  <p className="font-semibold text-slate-900">Granted Capabilities</p>
                  <div className="grid grid-cols-3 gap-2">
                    {CAP_LIST.map((cap) => (
                      <label
                        key={cap.key}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-medium text-slate-800 cursor-pointer"
                      >
                        <span>{cap.label}</span>
                        <input
                          type="checkbox"
                          checked={approvedCaps[cap.key]}
                          disabled={cap.key === 'canView'}
                          onChange={(e) =>
                            setApprovedCaps((prev) => ({
                              ...prev,
                              [cap.key]: e.target.checked,
                            }))
                          }
                          className="h-4 w-4 rounded border-slate-300 text-[#635BDB] cursor-pointer"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inheritChildren}
                      onChange={(e) => setInheritChildren(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-[#635BDB] cursor-pointer"
                    />
                    Inherit children
                  </label>
                  <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isOverride}
                      onChange={(e) => setIsOverride(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-[#635BDB] cursor-pointer"
                    />
                    Child override
                  </label>
                  <input
                    type="date"
                    aria-label="Expiration date"
                    value={expiresAtInput}
                    onChange={(e) => setExpiresAtInput(e.target.value)}
                    className="h-9 rounded-lg border border-slate-200 bg-white px-2.5"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-medium text-slate-700">
                    Internal Decision Note (required for rejection)
                  </label>
                  <textarea
                    rows={2}
                    value={internalNote}
                    onChange={(e) => setInternalNote(e.target.value)}
                    placeholder="Document approval scope or reason for decline..."
                    className="w-full rounded-[10px] border border-slate-200 bg-white p-2.5"
                  />
                </div>
              </>
            ) : (
              <div className="space-y-2 rounded-xl border border-slate-200 p-3.5">
                <p className="font-semibold text-slate-900">Decision Summary</p>
                <p className="text-slate-600">
                  Reviewed by: <span className="font-medium">{reviewTarget.reviewedByName ?? 'System'}</span>
                  {reviewTarget.reviewedAt ? ` on ${formatTimestamp(reviewTarget.reviewedAt)}` : ''}
                </p>
                <p className="text-slate-600">Note: {reviewTarget.internalNote || '—'}</p>
                {reviewTarget.googleSyncError && (
                  <p className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700">
                    Google Sync Error: {reviewTarget.googleSyncError}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
