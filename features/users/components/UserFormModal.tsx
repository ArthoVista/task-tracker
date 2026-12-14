'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Copy, KeyRound, Shield } from 'lucide-react';
import { Modal } from '@/components/common/Modal';
import { useWorkspace } from '@/features/providers';
import { listOnboardingTemplatesAction } from '@/features/hr/actions/onboarding.actions';
import type { OnboardingTemplateDTO } from '@/features/hr/types';
import {
  AvailabilityStatus,
  EmploymentType,
  TeamMember,
  UserStatus,
} from '@/types';
import { formatRoleLabel, hasClientPermission } from '@/lib/auth-client';

const AVAILABILITIES: AvailabilityStatus[] = [
  'Available',
  'In Meeting',
  'Focus Mode',
  'On Leave',
];

interface UserFormModalProps {
  open: boolean;
  onClose: () => void;
  editingUser?: TeamMember | null;
}

function UserFormBody({
  editingUser,
  onDone,
  onCredentialsCreated,
}: {
  editingUser: TeamMember | null;
  onDone: () => void;
  onCredentialsCreated: (creds: {
    name: string;
    email: string;
    roleName: string;
    departmentName: string;
    temporaryPassword: string;
    mustChangePassword: boolean;
  }) => void;
}) {
  const {
    roles,
    departments,
    teams,
    teamMembers,
    permissions,
    currentMember,
    createEmployeeAccount,
    updateUser,
  } = useWorkspace();

  const isAdminActor = Boolean(
    currentMember?.isAdminRole || currentMember?.systemRole === 'ADMIN'
  );

  const defaultRoleId =
    editingUser?.roleId ??
    roles.find((r) => r.name === 'EMPLOYEE')?.id ??
    roles[0]?.id ??
    '';
  const activeDepartments = departments.filter(
    (d) =>
      (d.isActive !== false || d.id === editingUser?.departmentId) &&
      d.name !== 'Admin'
  );
  const defaultDeptId =
    editingUser?.departmentId ??
    activeDepartments.find((d) => d.name === 'IT')?.id ??
    activeDepartments[0]?.id ??
    departments[0]?.id ??
    '';

  const [name, setName] = useState(editingUser?.name ?? '');
  const [email, setEmail] = useState(editingUser?.email ?? '');
  const [autoGeneratePassword, setAutoGeneratePassword] = useState(true);
  const [requirePasswordChange, setRequirePasswordChange] = useState(true);
  const [password, setPassword] = useState('');
  const [employeeCode, setEmployeeCode] = useState(editingUser?.employeeCode ?? '');
  const [employmentType, setEmploymentType] = useState<EmploymentType>(
    editingUser?.employmentType ?? 'FULL_TIME'
  );
  const [phone, setPhone] = useState(editingUser?.phone ?? '');
  const [roleTitle, setRoleTitle] = useState(editingUser?.roleTitle ?? '');
  const [roleId, setRoleId] = useState(defaultRoleId);
  const [departmentId, setDepartmentId] = useState(defaultDeptId);
  const [teamId, setTeamId] = useState(editingUser?.teamId ?? '');
  const [managerId, setManagerId] = useState(editingUser?.managerId ?? '');
  const [teamLeadId, setTeamLeadId] = useState(editingUser?.teamLeadId ?? '');
  const [status, setStatus] = useState<UserStatus>(
    editingUser?.status ?? 'ACTIVE'
  );
  const [availability, setAvailability] = useState<AvailabilityStatus>(
    editingUser?.availability ?? 'Available'
  );
  const [location, setLocation] = useState(
    editingUser?.location ?? 'Bengaluru, IN'
  );
  const [bio, setBio] = useState(editingUser?.bio ?? '');
  const [onboardingTemplateId, setOnboardingTemplateId] = useState('');
  const [joiningDate, setJoiningDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [onboardingTemplates, setOnboardingTemplates] = useState<
    OnboardingTemplateDTO[]
  >([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const canAssignOnboarding =
    hasClientPermission(currentMember, 'hr.onboarding.assign') ||
    hasClientPermission(currentMember, 'hr.onboarding.manage');

  useEffect(() => {
    if (editingUser || !canAssignOnboarding) return;
    let active = true;
    void listOnboardingTemplatesAction({ activeOnly: true }).then((res) => {
      if (active && res.ok) {
        setOnboardingTemplates(res.data);
      }
    });
    return () => {
      active = false;
    };
  }, [editingUser, canAssignOnboarding]);

  const assignableRoles = roles.filter(
    (r) => isAdminActor || (!r.isAdmin && r.name !== 'ADMIN')
  );

  const managerCandidates = teamMembers.filter(
    (m) =>
      m.id !== editingUser?.id &&
      m.status === 'ACTIVE' &&
      !m.deletedAt &&
      (m.systemRole === 'ADMIN' || m.systemRole === 'MANAGER')
  );
  const leadCandidates = teamMembers.filter(
    (m) =>
      m.id !== editingUser?.id &&
      m.status === 'ACTIVE' &&
      !m.deletedAt &&
      (m.systemRole === 'TEAM_LEAD' ||
        m.systemRole === 'MANAGER' ||
        m.systemRole === 'ADMIN')
  );
  const deptTeams = teams.filter(
    (t) =>
      (!departmentId || t.departmentId === departmentId) &&
      (t.isActive !== false || t.id === editingUser?.teamId)
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim() || !roleTitle.trim() || !roleId || !departmentId) {
      setError('Name, email, job title, role, and department are required.');
      return;
    }

    if (!editingUser) {
      if (!autoGeneratePassword && password.trim().length < 6) {
        setError('Initial password must be at least 6 characters.');
        return;
      }

      setError('');
      setSubmitting(true);

      const created = await createEmployeeAccount({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        ...(autoGeneratePassword
          ? { autoGeneratePassword: true, requirePasswordChange }
          : { password: password.trim(), requirePasswordChange }),
        roleTitle: roleTitle.trim(),
        roleId,
        departmentId,
        teamId: teamId || null,
        managerId: managerId || null,
        teamLeadId: teamLeadId || null,
        status,
        availability,
        employeeCode: employeeCode.trim() || null,
        employmentType,
        phone: phone.trim(),
        location: location.trim() || 'Remote',
        bio: bio.trim(),
        ...(onboardingTemplateId ? { onboardingTemplateId, joiningDate } : {}),
      });
      setSubmitting(false);
      if (created) {
        if (created.temporaryPassword) {
          onCredentialsCreated({
            name: created.user.name,
            email: created.user.email,
            roleName: formatRoleLabel(created.user.systemRole),
            departmentName: created.user.department,
            temporaryPassword: created.temporaryPassword,
            mustChangePassword: Boolean(created.user.mustChangePassword),
          });
        } else {
          onDone();
        }
      }
      return;
    }

    if (editingUser) {
      setError('');
      setSubmitting(true);
      const updated = await updateUser(editingUser.id, {
        name: name.trim(),
        email: email.trim().toLowerCase(),
        roleTitle: roleTitle.trim(),
        ...(permissions.canManageRoles ? { roleId } : {}),
        departmentId,
        teamId: teamId || null,
        managerId: managerId || null,
        teamLeadId: teamLeadId || null,
        status,
        availability,
        employeeCode: employeeCode.trim() || null,
        employmentType,
        phone: phone.trim(),
        location: location.trim(),
        bio: bio.trim(),
      });
      setSubmitting(false);
      if (updated) onDone();
    }
  };

  return (
    <form id="user-management-form" onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <div className="min-w-0">
          <label
            htmlFor="user-full-name"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Full Name <span className="text-rose-500">*</span>
          </label>
          <input
            id="user-full-name"
            name="name"
            type="text"
            required
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Riya Kapoor"
            className="h-9 w-full rounded-[10px] border border-slate-200 px-3 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
          />
        </div>

        <div className="min-w-0">
          <label
            htmlFor="user-email"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Work Email <span className="text-rose-500">*</span>
          </label>
          <input
            id="user-email"
            name="email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="riya@arthovista.com"
            className="h-9 w-full rounded-[10px] border border-slate-200 px-3 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
          />
        </div>

        {!editingUser && (
          <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <KeyRound className="h-3.5 w-3.5 text-[#635BDB]" />
                Account Password Setup
              </div>
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setAutoGeneratePassword(true);
                    setRequirePasswordChange(true);
                  }}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    autoGeneratePassword
                      ? 'bg-[#635BDB] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Auto-generate Temporary
                </button>
                <button
                  type="button"
                  onClick={() => setAutoGeneratePassword(false)}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    !autoGeneratePassword
                      ? 'bg-[#635BDB] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Set Password Manually
                </button>
              </div>
            </div>

            {autoGeneratePassword ? (
              <p className="text-[11px] leading-relaxed text-slate-600">
                A high-entropy 14-character temporary password will be generated on the server and displayed once after account creation so you can share it securely with the employee.
              </p>
            ) : (
              <div>
                <label
                  htmlFor="user-password"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Initial Password <span className="text-rose-500">*</span>
                </label>
                <input
                  id="user-password"
                  name="password"
                  type="password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="h-9 w-full rounded-[10px] border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
                />
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={requirePasswordChange}
                onChange={(e) => setRequirePasswordChange(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-[#635BDB] focus:ring-[#635BDB]"
              />
              <span>Require employee to set a new password on first login</span>
            </label>
          </div>
        )}

        <div className="min-w-0">
          <label
            htmlFor="user-job-title"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Job Title <span className="text-rose-500">*</span>
          </label>
          <input
            id="user-job-title"
            name="roleTitle"
            type="text"
            required
            value={roleTitle}
            onChange={(e) => setRoleTitle(e.target.value)}
            placeholder="e.g., Product Designer"
            className="h-9 w-full rounded-[10px] border border-slate-200 px-3 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
          />
        </div>

        <div className="min-w-0">
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="user-role"
              className="block text-xs font-medium text-slate-700"
            >
              RBAC Role
            </label>
            {isAdminActor && (
              <Link
                href="/dashboard/roles"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#635BDB] hover:text-[#5249C9]"
              >
                <Shield className="h-3 w-3" />
                Manage Role Permissions
              </Link>
            )}
          </div>
          <select
            id="user-role"
            name="roleId"
            value={roleId}
            disabled={editingUser ? !permissions.canManageRoles : false}
            onChange={(e) => setRoleId(e.target.value)}
            className="h-9 w-full rounded-[10px] border border-slate-200 bg-white px-2.5 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 focus:border-[#635BDB] focus:outline-none"
          >
            {assignableRoles.map((r) => (
              <option key={r.id} value={r.id}>
                {formatRoleLabel(r.name)}
                {r.isSystem ? '' : ' (Custom)'}
                {` — ${r.permissions.length} perms`}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-0">
          <label
            htmlFor="user-department"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Department
          </label>
          <select
            id="user-department"
            name="departmentId"
            value={departmentId}
            onChange={(e) => {
              setDepartmentId(e.target.value);
              setTeamId('');
            }}
            className="h-9 w-full rounded-[10px] border border-slate-200 bg-white px-2.5 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
          >
            {departments
              .filter(
                (d) =>
                  (d.isActive !== false || d.id === editingUser?.departmentId) &&
                  (d.name !== 'Admin' ||
                    d.id === editingUser?.departmentId ||
                    Boolean(
                      roles.find((r) => r.id === roleId)?.isAdmin ||
                        roles.find((r) => r.id === roleId)?.name === 'ADMIN'
                    ))
              )
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
          </select>
        </div>

        <div className="min-w-0">
          <label
            htmlFor="user-team"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Team
          </label>
          <select
            id="user-team"
            name="teamId"
            value={teamId}
            onChange={(e) => setTeamId(e.target.value)}
            className="h-9 w-full rounded-[10px] border border-slate-200 bg-white px-2.5 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
          >
            <option value="">No Team Assigned</option>
            {deptTeams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-0">
          <label
            htmlFor="user-manager"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Reporting Manager
          </label>
          <select
            id="user-manager"
            name="managerId"
            value={managerId}
            onChange={(e) => setManagerId(e.target.value)}
            className="h-9 w-full rounded-[10px] border border-slate-200 bg-white px-2.5 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
          >
            <option value="">None</option>
            {managerCandidates.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({formatRoleLabel(m.systemRole)})
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-0">
          <label
            htmlFor="user-team-lead"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Team Lead
          </label>
          <select
            id="user-team-lead"
            name="teamLeadId"
            value={teamLeadId}
            onChange={(e) => setTeamLeadId(e.target.value)}
            className="h-9 w-full rounded-[10px] border border-slate-200 bg-white px-2.5 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
          >
            <option value="">None</option>
            {leadCandidates.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({formatRoleLabel(m.systemRole)})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="user-status"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Account Status
          </label>
          <select
            id="user-status"
            name="status"
            value={status}
            onChange={(e) => setStatus(e.target.value as UserStatus)}
            className="h-9 w-full rounded-[10px] border border-slate-200 bg-white px-2.5 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
          >
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive</option>
          </select>
        </div>

        <div>
          <label
            htmlFor="user-availability"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Availability
          </label>
          <select
            id="user-availability"
            name="availability"
            value={availability}
            onChange={(e) =>
              setAvailability(e.target.value as AvailabilityStatus)
            }
            className="h-9 w-full rounded-[10px] border border-slate-200 bg-white px-2.5 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
          >
            {AVAILABILITIES.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="user-employee-code"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Employee Code
          </label>
          <input
            id="user-employee-code"
            name="employeeCode"
            type="text"
            value={employeeCode}
            onChange={(e) => setEmployeeCode(e.target.value)}
            placeholder="e.g., AV-EMP-042"
            className="h-9 w-full rounded-[10px] border border-slate-200 px-3 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="user-employment-type"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Employment Type
          </label>
          <select
            id="user-employment-type"
            name="employmentType"
            value={employmentType}
            onChange={(e) => setEmploymentType(e.target.value as EmploymentType)}
            className="h-9 w-full rounded-[10px] border border-slate-200 bg-white px-2.5 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
          >
            <option value="FULL_TIME">Full-Time</option>
            <option value="PART_TIME">Part-Time</option>
            <option value="CONTRACT">Contract</option>
            <option value="INTERN">Intern</option>
          </select>
        </div>

        <div>
          <label
            htmlFor="user-phone"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Phone
          </label>
          <input
            id="user-phone"
            name="phone"
            type="text"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+91-98..."
            className="h-9 w-full rounded-[10px] border border-slate-200 px-3 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="user-location"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Location
          </label>
          <input
            id="user-location"
            name="location"
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            className="h-9 w-full rounded-[10px] border border-slate-200 px-3 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
          />
        </div>

        {!editingUser && canAssignOnboarding && (
          <>
            <div>
              <label
                htmlFor="user-joining-date"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Joining Date
              </label>
              <input
                id="user-joining-date"
                name="joiningDate"
                type="date"
                value={joiningDate}
                onChange={(e) => setJoiningDate(e.target.value)}
                className="h-9 w-full rounded-[10px] border border-slate-200 px-3 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="user-onboarding-template"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Onboarding Template (Optional)
              </label>
              <select
                id="user-onboarding-template"
                name="onboardingTemplateId"
                value={onboardingTemplateId}
                onChange={(e) => setOnboardingTemplateId(e.target.value)}
                className="h-9 w-full rounded-[10px] border border-slate-200 bg-white px-2.5 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
              >
                <option value="">Assign later in HR Onboarding</option>
                {onboardingTemplates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name} ({tpl.itemCount} tasks)
                  </option>
                ))}
              </select>
            </div>
          </>
        )}
      </div>

      <div>
        <label
          htmlFor="user-bio"
          className="block text-xs font-medium text-slate-700 mb-1.5"
        >
          Role Summary
        </label>
        <textarea
          id="user-bio"
          name="bio"
          rows={2}
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          placeholder="Brief description of responsibilities..."
          className="w-full rounded-[10px] border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#635BDB] focus:outline-none"
        />
      </div>

      <input type="hidden" value={submitting ? '1' : '0'} />
    </form>
  );
}

export function UserFormModal({
  open,
  onClose,
  editingUser = null,
}: UserFormModalProps) {
  const [createdCredentials, setCreatedCredentials] = useState<{
    name: string;
    email: string;
    roleName: string;
    departmentName: string;
    temporaryPassword: string;
    mustChangePassword: boolean;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string>('');

  const handleClose = () => {
    setCreatedCredentials(null);
    setCopiedKey('');
    onClose();
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? '' : prev)), 2000);
    } catch {
      // Clipboard API unavailable; text remains selectable in UI.
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={
        createdCredentials
          ? 'Employee Account Created'
          : editingUser
            ? `Edit ${editingUser.name}`
            : 'Create Employee Account'
      }
      subtitle={
        createdCredentials
          ? 'Share these credentials securely. The temporary password will not be shown again.'
          : 'Configure employee profile, department, reporting hierarchy, and RBAC role.'
      }
      maxWidth="620px"
      footer={
        createdCredentials ? (
          <button
            type="button"
            onClick={handleClose}
            className="h-9 rounded-[10px] bg-[#635BDB] px-5 text-xs font-medium text-white hover:bg-[#5249C9]"
          >
            Done
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={handleClose}
              className="h-9 rounded-[10px] border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="user-management-form"
              className="h-9 rounded-[10px] bg-[#635BDB] px-4 text-xs font-medium text-white hover:bg-[#5249C9]"
            >
              {editingUser ? 'Save Changes' : 'Create Employee'}
            </button>
          </>
        )
      }
    >
      {open &&
        (createdCredentials ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              {createdCredentials.mustChangePassword
                ? 'One-time credentials below: the employee will be required to change this temporary password immediately after signing in.'
                : 'One-time credentials shown below. Copy and share securely with the employee.'}
            </div>

            <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500">Employee</span>
                <span className="font-semibold text-slate-900">
                  {createdCredentials.name} ({createdCredentials.roleName} ·{' '}
                  {createdCredentials.departmentName})
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Work Email
                  </div>
                  <div className="truncate font-mono text-xs text-slate-900 select-all">
                    {createdCredentials.email}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopy('email', createdCredentials.email)}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-slate-200 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  {copiedKey === 'email' ? (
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

              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Temporary Password
                  </div>
                  <div className="truncate font-mono text-xs font-semibold text-slate-900 select-all">
                    {createdCredentials.temporaryPassword}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy('password', createdCredentials.temporaryPassword)
                  }
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-slate-200 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  {copiedKey === 'password' ? (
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

              <div className="pt-1 flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy(
                      'both',
                      `Email: ${createdCredentials.email}\nTemporary Password: ${createdCredentials.temporaryPassword}`
                    )
                  }
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#635BDB] hover:text-[#5249C9]"
                >
                  {copiedKey === 'both' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" /> Copied credentials
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" /> Copy Email &amp; Password
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <UserFormBody
            key={editingUser?.id ?? 'new-user'}
            editingUser={editingUser}
            onDone={handleClose}
            onCredentialsCreated={(creds) => setCreatedCredentials(creds)}
          />
        ))}
    </Modal>
  );
}

