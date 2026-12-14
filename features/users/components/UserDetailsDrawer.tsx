'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  CheckCircle2,
  Edit3,
  Mail,
  MapPin,
  Shield,
  UserCheck,
  Users,
} from 'lucide-react';
import { Modal } from '@/components/common/Modal';
import { UserAvatar } from '@/components/common/UserAvatar';
import { RoleBadge } from '@/components/common/RoleBadge';
import { useWorkspace } from '@/features/providers';
import { getUserByIdAction } from '@/features/team/actions/team.actions';
import { PERMISSION_CATALOG } from '@/lib/permissions-catalog';
import { PermissionKey, TeamMember } from '@/types';
import { cn, formatShortDate } from '@/lib/utils';

interface UserDetailsDrawerProps {
  user: TeamMember | null;
  onClose: () => void;
  onEdit: (user: TeamMember) => void;
}

const RESOURCE_TITLES: Record<string, string> = {
  users: 'Users',
  projects: 'Projects',
  tasks: 'Tasks',
  analytics: 'Analytics & MIS Portal',
  settings: 'Settings',
  hr: 'HR Management',
  drive: 'Drive Management Portal',
};

const RESOURCE_ORDER = [
  'users',
  'projects',
  'tasks',
  'analytics',
  'settings',
  'hr',
  'drive',
] as const;

export function UserDetailsDrawer({
  user,
  onClose,
  onEdit,
}: UserDetailsDrawerProps) {
  const { permissions, roles, tasks, projects, currentMember } = useWorkspace();
  const [detailedUser, setDetailedUser] = useState<TeamMember | null>(user);

  const permissionGroups = useMemo(() => {
    const byRes = new Map<string, Array<{ key: PermissionKey; label: string }>>();
    for (const perm of PERMISSION_CATALOG) {
      const list = byRes.get(perm.resource);
      const entry = { key: perm.key, label: perm.key };
      if (list) list.push(entry);
      else byRes.set(perm.resource, [entry]);
    }
    return RESOURCE_ORDER.map((res) => ({
      resource: RESOURCE_TITLES[res] ?? res,
      items: byRes.get(res) ?? [],
    })).filter((g) => g.items.length > 0);
  }, []);

  useEffect(() => {
    if (!user) return;
    if (user.permissions !== undefined && user.teamName !== undefined) {
      return;
    }
    let active = true;
    getUserByIdAction(user.id)
      .then((res) => {
        if (active && res.ok) {
          setDetailedUser(res.data);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  const target = detailedUser?.id === user?.id ? detailedUser : user;
  const roleObj = target ? roles.find((r) => r.id === target.roleId) : undefined;
  const effectivePermissions = new Set<PermissionKey>(
    target?.permissions ?? roleObj?.permissions ?? []
  );

  const canEditTarget =
    permissions.canEditUsers &&
    (!target?.isAdminRole ||
      Boolean(currentMember?.isAdminRole || currentMember?.systemRole === 'ADMIN'));

  const assignedTaskCount = target
    ? tasks.filter((t) => t.assigneeId === target.id).length
    : 0;
  const projectCount = target
    ? projects.filter(
        (p) => p.ownerId === target.id || p.memberIds.includes(target.id)
      ).length
    : 0;

  return (
    <Modal
      open={Boolean(user)}
      onClose={onClose}
      title={target ? target.name : 'User Details'}
      subtitle={target ? `${target.roleTitle} · ${target.department}` : undefined}
      variant="drawer"
      maxWidth="560px"
      footer={
        target ? (
          <div className="flex w-full items-center justify-between">
            {canEditTarget ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEdit(target);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Edit Account
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-[10px] bg-[#635BDB] px-4 text-xs font-medium text-white hover:bg-[#5249C9]"
            >
              Close
            </button>
          </div>
        ) : undefined
      }
    >
      {target && (
        <div className="space-y-5">
          {/* Identity Card */}
          <div className="flex items-start gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <UserAvatar member={target} size="lg" showAvailability />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-slate-900">
                  {target.name}
                </h2>
                <RoleBadge role={target.systemRole} />
                <span
                  className={cn(
                    'rounded-md border px-2 py-0.5 text-[10px] font-semibold',
                    target.status === 'ACTIVE'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-rose-200 bg-rose-50 text-rose-700'
                  )}
                >
                  {target.status}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600">{target.roleTitle}</p>
              <div className="mt-2.5 flex flex-wrap gap-3 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Mail className="h-3 w-3" />
                  {target.email}
                </span>
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3 w-3" />
                  {target.location}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3 w-3" />
                  Joined {formatShortDate(target.joinedDate)}
                </span>
                {target.createdAt && (
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="h-3 w-3" />
                    Account Created {formatShortDate(target.createdAt.slice(0, 10))}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Reporting & Org Structure */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                <Building2 className="h-3.5 w-3.5" />
                Department &amp; Team
              </div>
              <div className="mt-1 text-xs font-semibold text-slate-900">
                {target.department}
              </div>
              <div className="text-[11px] text-slate-500">
                {target.teamName || 'No specific team'}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                <Users className="h-3.5 w-3.5" />
                Reporting Line
              </div>
              <div className="mt-1 text-xs text-slate-700">
                <span className="text-slate-400">Manager:</span>{' '}
                <strong className="text-slate-900">
                  {target.managerName || '—'}
                </strong>
              </div>
              <div className="text-xs text-slate-700">
                <span className="text-slate-400">Team Lead:</span>{' '}
                <strong className="text-slate-900">
                  {target.teamLeadName || '—'}
                </strong>
              </div>
            </div>
          </div>

          {/* Scope Metrics */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="text-[11px] text-slate-500">
                Authorized Projects
              </div>
              <div className="mt-0.5 text-lg font-semibold text-slate-900 tabular-nums">
                {projectCount}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="text-[11px] text-slate-500">Assigned Tasks</div>
              <div className="mt-0.5 text-lg font-semibold text-slate-900 tabular-nums">
                {assignedTaskCount}
              </div>
            </div>
          </div>

          {/* Effective Permissions from Canonical Catalog */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Shield className="h-4 w-4 text-[#635BDB]" />
                <h3 className="text-xs font-semibold text-slate-900">
                  Effective Granular Permissions ({effectivePermissions.size})
                </h3>
              </div>
              <span className="text-[11px] text-slate-400">
                Inherited from {target.systemRole}
              </span>
            </div>

            <div className="space-y-3">
              {permissionGroups.map((group) => (
                <div key={group.resource}>
                  <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {group.resource}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {group.items.map((item) => {
                      const granted =
                        (!item.key.startsWith('hr.') &&
                          (target.isAdminRole ||
                            target.systemRole === 'ADMIN')) ||
                        effectivePermissions.has(item.key);
                      return (
                        <span
                          key={item.key}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px]',
                            granted
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-slate-200 bg-slate-50 text-slate-400 line-through'
                          )}
                        >
                          {granted && <CheckCircle2 className="h-2.5 w-2.5" />}
                          {item.label}
                        </span>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {target.bio && (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                <UserCheck className="h-3.5 w-3.5" />
                Summary
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {target.bio}
              </p>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
