'use client';

import React, { useCallback, useDeferredValue, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Check,
  Copy,
  Edit3,
  Eye,
  KeyRound,
  Plus,
  Power,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useWorkspace } from '@/features/providers';
import { PageHeader } from '@/components/common/PageHeader';
import { SearchInput } from '@/components/common/SearchInput';
import { FilterDropdown } from '@/components/common/FilterDropdown';
import { DataTable, ColumnDef } from '@/components/common/DataTable';
import { PaginationBar } from '@/components/common/PaginationBar';
import { UserAvatar } from '@/components/common/UserAvatar';
import { RoleBadge } from '@/components/common/RoleBadge';
import { EmptyState } from '@/components/common/EmptyState';
import { AccessDenied } from '@/components/common/AccessDenied';
import { Modal } from '@/components/common/Modal';
import { OverlayLoadingFallback } from '@/components/common/LazyFallback';
import {
  getUserLifecycleDependenciesAction,
  listUsersDirectoryAction,
} from '@/features/team/actions/team.actions';
import type {
  HrEmployeeDTO,
  HrEmployeeDependencySummaryDTO,
} from '@/features/hr/types';
import type { EmploymentType, TeamMember } from '@/types';
import { formatRoleLabel } from '@/lib/auth-client';
import { cn, formatShortDate } from '@/lib/utils';

const UserFormModal = dynamic(
  () => import('./UserFormModal').then((m) => m.UserFormModal),
  { ssr: false, loading: () => <OverlayLoadingFallback /> }
);
const UserDetailsDrawer = dynamic(
  () => import('./UserDetailsDrawer').then((m) => m.UserDetailsDrawer),
  { ssr: false, loading: () => <OverlayLoadingFallback /> }
);
const UserLifecycleModals = dynamic(
  () => import('./UserLifecycleModals').then((m) => m.UserLifecycleModals),
  { ssr: false, loading: () => <OverlayLoadingFallback /> }
);

function mapEmployeeToTeamMember(
  row: HrEmployeeDTO,
  fallbackMember?: TeamMember
): TeamMember {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    email: row.email,
    loginRole: fallbackMember?.loginRole ?? 'IT',
    roleTitle: row.roleTitle,
    systemRole: row.roleName,
    roleId: row.roleId,
    isAdminRole: row.roleName === 'ADMIN',
    department: row.departmentName,
    departmentId: row.departmentId,
    teamId: row.teamId,
    teamName: row.teamName,
    managerId: row.managerId,
    managerName: row.managerName,
    teamLeadId: row.teamLeadId,
    teamLeadName: row.teamLeadName,
    employeeCode: row.employeeCode,
    employmentType: row.employmentType,
    phone: row.phone,
    onboardingStatus: row.onboardingStatus,
    offboardedAt: row.offboardedAt,
    deletedAt: row.deletedAt,
    tokenVersion: row.tokenVersion,
    status: row.status,
    availability: (row.availability as TeamMember['availability']) || 'Available',
    avatarColor: row.avatarColor,
    initials: row.initials,
    location: row.location,
    joinedDate: row.joinedDate,
    createdAt: row.createdAt,
    bio: row.bio,
    permissions: fallbackMember?.permissions,
  };
}

export function UsersClient() {
  const {
    teamMembers,
    roles,
    departments,
    teams,
    permissions,
    currentMember,
    updateUser,
    deleteUser,
    resetEmployeePassword,
  } = useWorkspace();

  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [roleFilter, setRoleFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState('all');
  const [teamFilter, setTeamFilter] = useState('all');
  const [employmentFilter, setEmploymentFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<
    'ALL' | 'ACTIVE' | 'INACTIVE' | 'DELETED'
  >('ALL');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [rows, setRows] = useState<HrEmployeeDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<TeamMember | null>(null);
  const [drawerUser, setDrawerUser] = useState<TeamMember | null>(null);

  const [userToDelete, setUserToDelete] = useState<HrEmployeeDTO | null>(null);
  const [userToDeactivate, setUserToDeactivate] = useState<HrEmployeeDTO | null>(
    null
  );
  const [depSummary, setDepSummary] =
    useState<HrEmployeeDependencySummaryDTO | null>(null);
  const [depLoading, setDepLoading] = useState(false);
  const [reassignTargetId, setReassignTargetId] = useState('');
  const [acknowledgeOutstanding, setAcknowledgeOutstanding] = useState(false);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);

  const [userToResetPassword, setUserToResetPassword] =
    useState<HrEmployeeDTO | null>(null);
  const [resetAutoGenerate, setResetAutoGenerate] = useState(true);
  const [resetManualPassword, setResetManualPassword] = useState('');
  const [resetRequireChange, setResetRequireChange] = useState(true);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState('');
  const [resetResultPassword, setResetResultPassword] = useState<string | null>(
    null
  );
  const [copiedReset, setCopiedReset] = useState(false);

  const isAdminActor = Boolean(
    currentMember?.isAdminRole || currentMember?.systemRole === 'ADMIN'
  );

  const canAccessPage = isAdminActor;

  const loadDirectory = useCallback(async () => {
    if (!canAccessPage) return;
    setLoading(true);
    const res = await listUsersDirectoryAction({
      search: deferredSearch,
      departmentId: deptFilter === 'all' ? 'ALL' : deptFilter,
      teamId: teamFilter === 'all' ? 'ALL' : teamFilter,
      roleId: roleFilter === 'all' ? 'ALL' : roleFilter,
      employmentType:
        employmentFilter === 'all'
          ? 'ALL'
          : (employmentFilter as EmploymentType),
      status: statusFilter,
      page,
      pageSize,
    });
    setLoading(false);
    if (res.ok) {
      setRows(res.data.items);
      setTotal(res.data.total);
    }
  }, [
    canAccessPage,
    deferredSearch,
    deptFilter,
    teamFilter,
    roleFilter,
    employmentFilter,
    statusFilter,
    page,
    pageSize,
  ]);

  useEffect(() => {
    if (!canAccessPage) return;
    let active = true;
    void listUsersDirectoryAction({
      search: deferredSearch,
      departmentId: deptFilter === 'all' ? 'ALL' : deptFilter,
      teamId: teamFilter === 'all' ? 'ALL' : teamFilter,
      roleId: roleFilter === 'all' ? 'ALL' : roleFilter,
      employmentType:
        employmentFilter === 'all'
          ? 'ALL'
          : (employmentFilter as EmploymentType),
      status: statusFilter,
      page,
      pageSize,
    }).then((res) => {
      if (!active) return;
      setLoading(false);
      if (res.ok) {
        setRows(res.data.items);
        setTotal(res.data.total);
      }
    });
    return () => {
      active = false;
    };
  }, [
    canAccessPage,
    deferredSearch,
    deptFilter,
    teamFilter,
    roleFilter,
    employmentFilter,
    statusFilter,
    page,
    pageSize,
  ]);

  useEffect(() => {
    const target = userToDelete ?? userToDeactivate;
    if (!target) return;
    let active = true;
    void getUserLifecycleDependenciesAction(target.id).then((res) => {
      if (!active) return;
      setDepLoading(false);
      if (res.ok) {
        setDepSummary(res.data);
      }
    });
    return () => {
      active = false;
    };
  }, [userToDelete, userToDeactivate]);

  if (!canAccessPage) {
    return (
      <AccessDenied
        title="User Management Restricted"
        description="You do not have administrative permissions to manage workspace user accounts."
      />
    );
  }

  const activeSuccessorCandidates = teamMembers.filter(
    (m) =>
      m.status === 'ACTIVE' &&
      !m.deletedAt &&
      m.id !== userToDelete?.id &&
      m.id !== userToDeactivate?.id
  );

  const resolveMember = (row: HrEmployeeDTO) =>
    mapEmployeeToTeamMember(
      row,
      teamMembers.find((m) => m.id === row.id)
    );

  const handleConfirmDeactivate = async () => {
    if (!userToDeactivate) return;
    setLifecycleBusy(true);
    const updated = await updateUser(userToDeactivate.id, { status: 'INACTIVE' });
    setLifecycleBusy(false);
    if (updated) {
      setUserToDeactivate(null);
      await loadDirectory();
    }
  };

  const handleConfirmSoftDelete = async () => {
    if (!userToDelete) return;
    setLifecycleBusy(true);
    const ok = await deleteUser(userToDelete.id, {
      reassignToUserId: reassignTargetId || null,
      acknowledgeOutstanding,
    });
    setLifecycleBusy(false);
    if (ok) {
      setUserToDelete(null);
      await loadDirectory();
    }
  };

  const closeResetModal = () => {
    setUserToResetPassword(null);
    setResetAutoGenerate(true);
    setResetManualPassword('');
    setResetRequireChange(true);
    setResetError('');
    setResetResultPassword(null);
    setCopiedReset(false);
  };

  const handleConfirmPasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userToResetPassword || resetBusy) return;
    if (!resetAutoGenerate && resetManualPassword.trim().length < 6) {
      setResetError('New password must be at least 6 characters.');
      return;
    }

    setResetError('');
    setResetBusy(true);
    const res = await resetEmployeePassword(userToResetPassword.id, {
      ...(resetAutoGenerate
        ? { autoGenerate: true, requirePasswordChange: resetRequireChange }
        : {
            password: resetManualPassword.trim(),
            requirePasswordChange: resetRequireChange,
          }),
    });
    setResetBusy(false);
    if (!res) return;

    if (res.temporaryPassword) {
      setResetResultPassword(res.temporaryPassword);
    } else {
      closeResetModal();
    }
  };

  const columns: ColumnDef<HrEmployeeDTO>[] = [
    {
      key: 'name',
      header: 'Employee',
      render: (row) => (
        <div className="flex items-center gap-3 min-w-[200px]">
          <UserAvatar member={resolveMember(row)} size="sm" showAvailability />
          <div className="min-w-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDrawerUser(resolveMember(row));
              }}
              className="block truncate text-xs font-semibold text-slate-900 hover:text-[#635BDB] text-left"
            >
              {row.name}
            </button>
            <div className="truncate text-[11px] text-slate-500">
              {row.roleTitle}
              {row.employeeCode ? ` · ${row.employeeCode}` : ''}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'email',
      header: 'Email',
      render: (row) => (
        <span className="text-xs text-slate-600">{row.email}</span>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      render: (row) => {
        const targetIsAdmin = row.roleName === 'ADMIN';
        if (permissions.canManageRoles && isAdminActor && !row.deletedAt) {
          return (
            <div onClick={(e) => e.stopPropagation()}>
              <select
                aria-label={`Change role for ${row.name}`}
                value={row.roleId}
                disabled={row.id === currentMember?.id && targetIsAdmin}
                onChange={async (e) => {
                  const res = await updateUser(row.id, {
                    roleId: e.target.value,
                  });
                  if (res) await loadDirectory();
                }}
                className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 disabled:bg-slate-50 disabled:text-slate-500 focus:border-[#635BDB] focus:outline-none"
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {formatRoleLabel(r.name)}
                  </option>
                ))}
              </select>
            </div>
          );
        }
        return <RoleBadge role={row.roleName} />;
      },
    },
    {
      key: 'department',
      header: 'Department & Team',
      render: (row) => (
        <div className="text-xs text-slate-700">
          <div>{row.departmentName}</div>
          <div className="text-[11px] text-slate-400">
            {row.teamName ? row.teamName : 'No team'}
            {row.managerName ? ` · Mgr: ${row.managerName}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => {
        const isDeleted = Boolean(row.deletedAt);
        return (
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium',
              isDeleted
                ? 'border-rose-200 bg-rose-50 text-rose-700'
                : row.status === 'ACTIVE'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-slate-200 bg-slate-100 text-slate-600'
            )}
          >
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                isDeleted
                  ? 'bg-rose-500'
                  : row.status === 'ACTIVE'
                    ? 'bg-emerald-500'
                    : 'bg-slate-400'
              )}
            />
            {isDeleted
              ? 'Soft-Deleted'
              : row.status === 'ACTIVE'
                ? 'Active'
                : 'Inactive'}
          </span>
        );
      },
    },
    {
      key: 'createdAt',
      header: 'Created',
      render: (row) => (
        <span className="text-xs text-slate-500 tabular-nums">
          {row.createdAt
            ? formatShortDate(row.createdAt.slice(0, 10))
            : formatShortDate(row.joinedDate)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      headerClassName: 'text-right',
      className: 'text-right',
      render: (row) => {
        const targetIsAdmin = row.roleName === 'ADMIN';
        const protectedAdmin = targetIsAdmin && !isAdminActor;
        const isDeleted = Boolean(row.deletedAt);
        return (
          <div
            className="inline-flex items-center justify-end gap-1"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setDrawerUser(resolveMember(row))}
              title="View permissions & details"
              aria-label={`View permissions for ${row.name}`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-[#635BDB]"
            >
              <Eye className="h-3.5 w-3.5" />
            </button>

            {permissions.canEditUsers && !protectedAdmin && !isDeleted && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setEditingUser(resolveMember(row));
                    setFormOpen(true);
                  }}
                  title="Edit user"
                  aria-label={`Edit ${row.name}`}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUserToResetPassword(row);
                    setResetAutoGenerate(true);
                    setResetManualPassword('');
                    setResetRequireChange(true);
                    setResetError('');
                    setResetResultPassword(null);
                  }}
                  title="Reset password"
                  aria-label={`Reset password for ${row.name}`}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-[#635BDB]"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={row.id === currentMember?.id}
                  onClick={async () => {
                    if (row.status === 'ACTIVE') {
                      setDepSummary(null);
                      setReassignTargetId('');
                      setAcknowledgeOutstanding(false);
                      setDepLoading(true);
                      setUserToDeactivate(row);
                    } else {
                      const updated = await updateUser(row.id, {
                        status: 'ACTIVE',
                      });
                      if (updated) await loadDirectory();
                    }
                  }}
                  title={
                    row.status === 'ACTIVE' ? 'Deactivate user' : 'Activate user'
                  }
                  aria-label={
                    row.status === 'ACTIVE'
                      ? `Deactivate ${row.name}`
                      : `Activate ${row.name}`
                  }
                  className={cn(
                    'inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white transition-colors disabled:opacity-40',
                    row.status === 'ACTIVE'
                      ? 'text-amber-600 hover:bg-amber-50'
                      : 'text-emerald-600 hover:bg-emerald-50'
                  )}
                >
                  <Power className="h-3.5 w-3.5" />
                </button>
              </>
            )}

            {permissions.canDeleteUsers &&
              isAdminActor &&
              row.id !== currentMember?.id &&
              !isDeleted && (
                <button
                  type="button"
                  onClick={() => {
                    setDepSummary(null);
                    setReassignTargetId('');
                    setAcknowledgeOutstanding(false);
                    setDepLoading(true);
                    setUserToDelete(row);
                  }}
                  title="Soft-delete user"
                  aria-label={`Soft-delete ${row.name}`}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}

            {protectedAdmin && (
              <span
                title="Protected ADMIN account"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-medium text-slate-500"
              >
                <ShieldAlert className="h-3 w-3" />
                Protected
              </span>
            )}
          </div>
        );
      },
    },
  ];

  const hasOutstandingWork = Boolean(
    depSummary &&
      (depSummary.ownedProjectCount > 0 || depSummary.openAssignedTaskCount > 0)
  );

  return (
    <div className="mx-auto max-w-[1400px] space-y-5">
      <PageHeader
        title="User Management"
        subtitle="Manage employee accounts, RBAC role assignments, reporting lines, and lifecycle safety."
        badge={
          <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-600 tabular-nums">
            {total}
          </span>
        }
        actions={
          permissions.canCreateUsers ? (
            <button
              type="button"
              onClick={() => {
                setEditingUser(null);
                setFormOpen(true);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#635BDB] px-3.5 text-xs font-medium text-white hover:bg-[#5249C9]"
            >
              <Plus className="h-3.5 w-3.5" />
              Create Employee
            </button>
          ) : undefined
        }
      />

      {/* Search & Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
        <SearchInput
          value={search}
          onChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
          placeholder="Search name, email, or employee code..."
          className="w-full sm:w-72"
        />
        <FilterDropdown
          label="Role"
          value={roleFilter}
          onChange={(val) => {
            setRoleFilter(val);
            setPage(1);
          }}
          options={[
            { label: 'All Roles', value: 'all' },
            ...roles.map((r) => ({ label: formatRoleLabel(r.name), value: r.id })),
          ]}
        />
        <FilterDropdown
          label="Department"
          value={deptFilter}
          onChange={(val) => {
            setDeptFilter(val);
            setTeamFilter('all');
            setPage(1);
          }}
          options={[
            { label: 'All Departments', value: 'all' },
            ...departments.map((d) => ({ label: d.name, value: d.id })),
          ]}
        />
        <FilterDropdown
          label="Team"
          value={teamFilter}
          onChange={(val) => {
            setTeamFilter(val);
            setPage(1);
          }}
          options={[
            { label: 'All Teams', value: 'all' },
            ...teams
              .filter(
                (t) => deptFilter === 'all' || t.departmentId === deptFilter
              )
              .map((t) => ({ label: t.name, value: t.id })),
          ]}
        />
        <FilterDropdown
          label="Type"
          value={employmentFilter}
          onChange={(val) => {
            setEmploymentFilter(val);
            setPage(1);
          }}
          options={[
            { label: 'All Types', value: 'all' },
            { label: 'Full-Time', value: 'FULL_TIME' },
            { label: 'Part-Time', value: 'PART_TIME' },
            { label: 'Contract', value: 'CONTRACT' },
            { label: 'Intern', value: 'INTERN' },
          ]}
        />
        <FilterDropdown
          label="Status"
          value={statusFilter}
          onChange={(val) => {
            setStatusFilter(val as 'ALL' | 'ACTIVE' | 'INACTIVE' | 'DELETED');
            setPage(1);
          }}
          options={[
            { label: 'Active & Inactive', value: 'ALL' },
            { label: 'Active', value: 'ACTIVE' },
            { label: 'Inactive', value: 'INACTIVE' },
            { label: 'Soft-Deleted', value: 'DELETED' },
          ]}
        />
      </div>

      {/* Employee Directory Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading && rows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Loading employee directory...
          </div>
        ) : (
          <DataTable
            data={rows}
            columns={columns}
            keyExtractor={(row) => row.id}
            onRowClick={(row) => setDrawerUser(resolveMember(row))}
            caption="Workspace user accounts and role assignments"
            emptyState={
              <div className="p-6">
                <EmptyState
                  title="No users match your filters"
                  description="Adjust your search query or role/department/status filters."
                />
              </div>
            }
          />
        )}
        <PaginationBar
          page={page}
          pageSize={pageSize}
          total={total}
          itemLabel="employees"
          pageSizeOptions={[10, 20, 50]}
          onPageChange={setPage}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize);
            setPage(1);
          }}
        />
      </div>

      {formOpen && (
        <UserFormModal
          open={formOpen}
          onClose={() => {
            setFormOpen(false);
            setEditingUser(null);
            void loadDirectory();
          }}
          editingUser={editingUser}
        />
      )}

      {drawerUser && (
        <UserDetailsDrawer
          user={teamMembers.find((m) => m.id === drawerUser.id) ?? drawerUser}
          onClose={() => setDrawerUser(null)}
          onEdit={(u) => {
            setEditingUser(u);
            setFormOpen(true);
          }}
        />
      )}

      {userToResetPassword && (
        <Modal
          open={Boolean(userToResetPassword)}
          onClose={closeResetModal}
          title={
            resetResultPassword
              ? `Temporary Password Issued — ${userToResetPassword.name}`
              : `Reset Password — ${userToResetPassword.name}`
          }
          subtitle={
            resetResultPassword
              ? 'Share this temporary password securely. Existing sessions for this user have been signed out.'
              : `${userToResetPassword.email} · Active sessions will be invalidated immediately.`
          }
          maxWidth="480px"
          footer={
            resetResultPassword ? (
              <button
                type="button"
                onClick={closeResetModal}
                className="h-9 rounded-[10px] bg-[#635BDB] px-5 text-xs font-medium text-white hover:bg-[#5249C9]"
              >
                Done
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={closeResetModal}
                  className="h-9 rounded-[10px] border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  form="admin-reset-password-form"
                  disabled={resetBusy}
                  className="h-9 rounded-[10px] bg-[#635BDB] px-4 text-xs font-medium text-white hover:bg-[#5249C9] disabled:opacity-60"
                >
                  {resetBusy ? 'Resetting...' : 'Reset Password'}
                </button>
              </>
            )
          }
        >
          {resetResultPassword ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                Shown only once. Copy and send securely to {userToResetPassword.email}.
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                <span className="font-mono text-xs font-semibold text-slate-900 select-all">
                  {resetResultPassword}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(resetResultPassword);
                      setCopiedReset(true);
                      setTimeout(() => setCopiedReset(false), 2000);
                    } catch {
                      // Clipboard unavailable
                    }
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  {copiedReset ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" /> Copy
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <form
              id="admin-reset-password-form"
              onSubmit={handleConfirmPasswordReset}
              className="space-y-3.5"
            >
              {resetError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {resetError}
                </div>
              )}

              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setResetAutoGenerate(true);
                    setResetRequireChange(true);
                  }}
                  className={`rounded-md px-3 py-1.5 font-medium ${
                    resetAutoGenerate
                      ? 'bg-[#635BDB] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Generate Temporary
                </button>
                <button
                  type="button"
                  onClick={() => setResetAutoGenerate(false)}
                  className={`rounded-md px-3 py-1.5 font-medium ${
                    !resetAutoGenerate
                      ? 'bg-[#635BDB] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Set Manually
                </button>
              </div>

              {!resetAutoGenerate && (
                <div>
                  <label
                    htmlFor="admin-reset-manual-password"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    New Password <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="admin-reset-manual-password"
                    type="password"
                    required
                    minLength={6}
                    value={resetManualPassword}
                    onChange={(e) => setResetManualPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="h-9 w-full rounded-[10px] border border-slate-200 px-3 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
                  />
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetRequireChange}
                  onChange={(e) => setResetRequireChange(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#635BDB]"
                />
                <span>Require employee to change password on next sign-in</span>
              </label>
            </form>
          )}
        </Modal>
      )}

      {(userToDeactivate || userToDelete) && (
        <UserLifecycleModals
          userToDeactivate={userToDeactivate}
          userToDelete={userToDelete}
          depLoading={depLoading}
          depSummary={depSummary}
          lifecycleBusy={lifecycleBusy}
          hasOutstandingWork={hasOutstandingWork}
          reassignTargetId={reassignTargetId}
          onChangeReassignTargetId={setReassignTargetId}
          acknowledgeOutstanding={acknowledgeOutstanding}
          onChangeAcknowledgeOutstanding={setAcknowledgeOutstanding}
          activeSuccessorCandidates={activeSuccessorCandidates}
          onCloseDeactivate={() => setUserToDeactivate(null)}
          onConfirmDeactivate={() => void handleConfirmDeactivate()}
          onCloseDelete={() => setUserToDelete(null)}
          onConfirmSoftDelete={() => void handleConfirmSoftDelete()}
        />
      )}
    </div>
  );
}
