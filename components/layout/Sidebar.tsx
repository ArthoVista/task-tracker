'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BarChart3,
  Bell,
  BriefcaseBusiness,
  CalendarDays,
  CalendarRange,
  Check,
  CheckSquare,
  ChevronDown,
  Clock,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  GraduationCap,
  HardDrive,
  Inbox,
  KeyRound,
  Landmark,
  LayoutDashboard,
  LineChart,
  ListTodo,
  LogOut,
  Megaphone,
  PanelLeftClose,
  PanelLeftOpen,
  ScanFace,
  ScrollText,
  Settings,
  ShieldCheck,
  Sun,
  UserCircle,
  UserCog,
  Users,
} from 'lucide-react';
import { useWorkspace } from '@/features/providers';
import { UserAvatar } from '@/components/common/UserAvatar';
import { RoleBadge } from '@/components/common/RoleBadge';
import { formatRoleLabel, hasClientPermission } from '@/lib/auth-client';
import { cn } from '@/lib/utils';

import { formatNotificationUnreadBadge } from '@/features/notifications/constants';

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number | string;
}

interface SidebarContentProps {
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onNavigate?: () => void;
  isMobileDrawer?: boolean;
}

export function SidebarContent({
  collapsed = false,
  onToggleCollapse,
  onNavigate,
  isMobileDrawer = false,
}: SidebarContentProps) {
  const pathname = usePathname();
  const {
    workspaces,
    activeWorkspace,
    setActiveWorkspaceId,
    currentMember,
    hasFinanceAccess: hasExplicitFinanceAccess,
    activeRole,
    permissions,
    unreadNotificationCount,
    logout,
    pushToast,
  } = useWorkspace();

  const [wsOpen, setWsOpen] = useState(false);
  const wsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (wsRef.current && !wsRef.current.contains(e.target as Node)) {
        setWsOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const unreadCount = unreadNotificationCount;
  const isAdminSidebar =
    activeRole === 'ADMIN' || Boolean(currentMember?.isAdminRole);
  const canViewHrWorkspace = hasClientPermission(currentMember, 'hr.view');
  const canViewDrivePortal = hasClientPermission(currentMember, 'drive.portal.view');
  const canManageDriveAccess = hasClientPermission(currentMember, 'drive.access.manage');
  const canViewBusinessAnalyticsPortal = hasClientPermission(
    currentMember,
    'analytics.portal.view'
  );
  const canViewMarketingPortal = hasClientPermission(
    currentMember,
    'marketing.portal.view'
  );

  const { primaryItems, adminItems, myDriveItems } = useMemo(() => {
    const role = activeRole ?? 'EMPLOYEE';

    const unreadBadge =
      unreadCount > 0 ? formatNotificationUnreadBadge(unreadCount) : undefined;
    const notifItem: NavItem = {
      label: 'Notifications',
      href: '/dashboard/notifications',
      icon: Bell,
      badge: unreadBadge,
    };

    if (role === 'ADMIN' || currentMember?.isAdminRole) {
      return {
        primaryItems: [
          { label: 'Overview', href: '/dashboard', icon: LayoutDashboard },
          { label: 'All Tasks', href: '/dashboard/tasks', icon: ListTodo },
          { label: 'Projects', href: '/dashboard/projects', icon: FolderKanban },
          { label: 'Analytics', href: '/dashboard/analytics', icon: BarChart3 },
          { label: 'Reports', href: '/dashboard/reports', icon: FileSpreadsheet },
          { label: 'Password Manager', href: '/dashboard/passwords', icon: KeyRound },
        ] as NavItem[],
        myDriveItems: [
          { label: 'My Attendance', href: '/dashboard/my-attendance', icon: Clock },
          { label: 'Face Registration', href: '/hr/face-registration', icon: ScanFace },
          { label: 'My Leaves', href: '/dashboard/my-leaves', icon: CalendarRange },
          { label: 'Holidays & Events', href: '/dashboard/my-holidays', icon: CalendarDays },
          { label: 'Announcements', href: '/dashboard/my-announcements', icon: Megaphone },
        ] as NavItem[],
        adminItems: [
          { label: 'User Management', href: '/dashboard/users', icon: UserCog },
          {
            label: 'Roles & Permissions',
            href: '/dashboard/roles',
            icon: ShieldCheck,
          },
          { label: 'Audit Logs', href: '/dashboard/audit-logs', icon: ScrollText },
          notifItem,
          { label: 'Settings', href: '/dashboard/settings', icon: Settings },
        ] as NavItem[],
      };
    }

    if (role === 'MANAGER') {
      return {
        primaryItems: [
          { label: 'Overview', href: '/dashboard', icon: LayoutDashboard },
          { label: 'My Projects', href: '/dashboard/projects', icon: FolderKanban },
          { label: 'Team Tasks', href: '/dashboard/tasks', icon: ListTodo },
          { label: 'Team Members', href: '/dashboard/team', icon: Users },
          { label: 'Password Manager', href: '/dashboard/passwords', icon: KeyRound },
        ] as NavItem[],
        adminItems: [
          { label: 'Analytics', href: '/dashboard/analytics', icon: BarChart3 },
          { label: 'Reports', href: '/dashboard/reports', icon: FileSpreadsheet },
          notifItem,
        ] as NavItem[],
          myDriveItems: [
          { label: 'My Drive', href: '/dashboard/my-drive', icon: HardDrive },
          { label: 'Access Requests', href: '/dashboard/my-drive/requests', icon: Inbox },
          { label: 'My Documents', href: '/dashboard/my-documents', icon: FileText },
          { label: 'My Onboarding', href: '/dashboard/my-onboarding', icon: CheckSquare },
          { label: 'My Training', href: '/dashboard/my-training', icon: GraduationCap },
          { label: 'My Attendance', href: '/dashboard/my-attendance', icon: Clock },
          { label: 'My Leaves', href: '/dashboard/my-leaves', icon: CalendarRange },
          { label: 'Holidays & Events', href: '/dashboard/my-holidays', icon: CalendarDays },
          { label: 'Announcements', href: '/dashboard/my-announcements', icon: Megaphone },
        ] as NavItem[],
      };
    }

    if (role === 'TEAM_LEAD') {
      return {
        primaryItems: [
          { label: 'Overview', href: '/dashboard', icon: LayoutDashboard },
          { label: 'My Projects', href: '/dashboard/projects', icon: FolderKanban },
          { label: 'Team Tasks', href: '/dashboard/tasks', icon: ListTodo },
          { label: 'Team Members', href: '/dashboard/team', icon: Users },
          { label: 'Password Manager', href: '/dashboard/passwords', icon: KeyRound },
        ] as NavItem[],
        adminItems: [notifItem] as NavItem[],
          myDriveItems: [
          { label: 'My Drive', href: '/dashboard/my-drive', icon: HardDrive },
          { label: 'Access Requests', href: '/dashboard/my-drive/requests', icon: Inbox },
          { label: 'My Documents', href: '/dashboard/my-documents', icon: FileText },
          { label: 'My Onboarding', href: '/dashboard/my-onboarding', icon: CheckSquare },
          { label: 'My Training', href: '/dashboard/my-training', icon: GraduationCap },
          { label: 'My Attendance', href: '/dashboard/my-attendance', icon: Clock },
          { label: 'My Leaves', href: '/dashboard/my-leaves', icon: CalendarRange },
          { label: 'Holidays & Events', href: '/dashboard/my-holidays', icon: CalendarDays },
          { label: 'Announcements', href: '/dashboard/my-announcements', icon: Megaphone },
        ] as NavItem[],
      };
    }

    if (role === 'EMPLOYEE') {
      return {
        primaryItems: [
          { label: 'My Dashboard', href: '/dashboard', icon: LayoutDashboard },
          { label: 'My Tasks', href: '/dashboard/my-tasks', icon: CheckSquare },
          { label: 'My Day', href: '/dashboard/my-day', icon: Sun },
          { label: 'My Projects', href: '/dashboard/projects', icon: FolderKanban },
          { label: 'My Documents', href: '/dashboard/my-documents', icon: FileText },
          { label: 'My Onboarding', href: '/dashboard/my-onboarding', icon: CheckSquare },
          { label: 'My Training', href: '/dashboard/my-training', icon: GraduationCap },
          { label: 'My Attendance', href: '/dashboard/my-attendance', icon: Clock },
          { label: 'My Leaves', href: '/dashboard/my-leaves', icon: CalendarRange },
          { label: 'Holidays & Events', href: '/dashboard/my-holidays', icon: CalendarDays },
          { label: 'Announcements', href: '/dashboard/my-announcements', icon: Megaphone },
          { label: 'Password Manager', href: '/dashboard/passwords', icon: KeyRound },
        ] as NavItem[],
        adminItems: [
          notifItem,
          { label: 'Profile', href: '/dashboard/profile', icon: UserCircle },
        ] as NavItem[],
          myDriveItems: [
          { label: 'My Drive', href: '/dashboard/my-drive', icon: HardDrive },
          { label: 'Access Requests', href: '/dashboard/my-drive/requests', icon: Inbox },
        ] as NavItem[],
      };
    }

    if (role === 'VIEWER') {
      return {
        primaryItems: [
          { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
          {
            label: 'Authorized Projects',
            href: '/dashboard/projects',
            icon: FolderKanban,
          },
          {
            label: 'Authorized Tasks',
            href: '/dashboard/tasks',
            icon: ListTodo,
          },
          {
            label: 'Reports (Read-only)',
            href: '/dashboard/reports',
            icon: FileSpreadsheet,
          },
          { label: 'Password Manager', href: '/dashboard/passwords', icon: KeyRound },
        ] as NavItem[],
        adminItems: [notifItem] as NavItem[],
          myDriveItems: [
          { label: 'My Drive', href: '/dashboard/my-drive', icon: HardDrive },
          { label: 'Access Requests', href: '/dashboard/my-drive/requests', icon: Inbox },
        ] as NavItem[],
      };
    }

    // Custom role: permission-driven navigation
    const customPrimary: NavItem[] = [
      { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
    ];
    if (permissions.canCreateTask || permissions.canEditTask || permissions.canUpdateTaskStatus) {
      customPrimary.push({ label: 'Tasks', href: '/dashboard/tasks', icon: ListTodo });
    }
    if (permissions.canCreateProject || permissions.canEditProject || permissions.canManageProjectMembers) {
      customPrimary.push({ label: 'Projects', href: '/dashboard/projects', icon: FolderKanban });
    } else {
      // Check projects.view via custom role
      if (currentMember?.permissions?.includes('projects.view')) {
        customPrimary.push({ label: 'Projects', href: '/dashboard/projects', icon: FolderKanban });
      }
      if (!customPrimary.some((i) => i.href === '/dashboard/tasks') && currentMember?.permissions?.includes('tasks.view')) {
        customPrimary.push({ label: 'Tasks', href: '/dashboard/tasks', icon: ListTodo });
      }
    }
    if (permissions.canViewUsers) {
      customPrimary.push({ label: 'Team Members', href: '/dashboard/team', icon: Users });
    }
    customPrimary.push({
      label: 'Password Manager',
      href: '/dashboard/passwords',
      icon: KeyRound,
    });

    const customSecondary: NavItem[] = [];
    if (permissions.canViewTeamAnalytics) {
      customSecondary.push({ label: 'Analytics', href: '/dashboard/analytics', icon: BarChart3 });
    }
    if (permissions.canViewAnalytics || permissions.canViewTeamAnalytics) {
      customSecondary.push({ label: 'Reports', href: '/dashboard/reports', icon: FileSpreadsheet });
    }
    if (permissions.canViewSettings) {
      customSecondary.push({ label: 'Settings', href: '/dashboard/settings', icon: Settings });
    }
    customSecondary.push(notifItem);
    customSecondary.push({
      label: 'Profile',
      href: '/dashboard/profile',
      icon: UserCircle,
    });

    return {
      primaryItems: customPrimary,
      adminItems: customSecondary,
      myDriveItems: [
        { label: 'My Drive', href: '/dashboard/my-drive', icon: HardDrive },
        { label: 'Access Requests', href: '/dashboard/my-drive/requests', icon: Inbox },
        { label: 'My Documents', href: '/dashboard/my-documents', icon: FileText },
        { label: 'My Onboarding', href: '/dashboard/my-onboarding', icon: CheckSquare },
        { label: 'My Training', href: '/dashboard/my-training', icon: GraduationCap },
        { label: 'My Attendance', href: '/dashboard/my-attendance', icon: Clock },
        { label: 'My Leaves', href: '/dashboard/my-leaves', icon: CalendarRange },
        { label: 'Holidays & Events', href: '/dashboard/my-holidays', icon: CalendarDays },
        { label: 'Announcements', href: '/dashboard/my-announcements', icon: Megaphone },
      ] as NavItem[],
    };
  }, [activeRole, currentMember, permissions, unreadCount]);

  const activeNavHref = useMemo(() => {
    const candidates = [
      ...primaryItems.map((i) => i.href),
      ...adminItems.map((i) => i.href),
      ...myDriveItems.map((i) => i.href),
      '/dashboard/notifications',
      '/finance/overview',
      '/admin/finance-access',
      '/hr',
      '/admin/hr-access',
      '/marketing',
      '/admin/marketing-access',
      '/admin/drive-management',
      '/admin/drive-management/access',
      '/analytics',
    ];
    let bestMatch = '';
    for (const href of candidates) {
      const isRootIndex =
        href === '/dashboard' || href === '/admin/drive-management';
      const matches = isRootIndex
        ? pathname === href
        : pathname === href || pathname.startsWith(`${href}/`);
      if (matches && href.length > bestMatch.length) {
        bestMatch = href;
      }
    }
    return bestMatch;
  }, [primaryItems, adminItems, myDriveItems, pathname]);

  const isActiveRoute = (href: string) => href === activeNavHref;

  const renderNavLink = (item: NavItem) => {
    const active = isActiveRoute(item.href);
    const Icon = item.icon;
    return (
      <Link
        key={item.href}
        href={item.href}
        prefetch={false}
        onClick={onNavigate}
        title={collapsed ? item.label : undefined}
        className={cn(
          'group relative flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13px] font-medium transition-colors',
          active
            ? 'bg-indigo-50/90 text-[#5249C9]'
            : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900',
          collapsed && 'justify-center px-2'
        )}
      >
        <Icon
          className={cn(
            'h-4 w-4 shrink-0 transition-colors',
            active
              ? 'text-[#635BDB]'
              : 'text-slate-400 group-hover:text-slate-600'
          )}
        />
        {!collapsed && <span className="truncate flex-1">{item.label}</span>}
        {!collapsed && item.badge !== undefined && (
          <span
            className={cn(
              'rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums',
              active
                ? 'bg-[#635BDB] text-white'
                : 'bg-slate-100 text-slate-600'
            )}
          >
            {item.badge}
          </span>
        )}
        {collapsed && item.badge !== undefined && (
          <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[#635BDB]" />
        )}
      </Link>
    );
  };

  return (
    <div className="flex h-full flex-col bg-white">
      {/* Top: Brand + Workspace Header */}
      <div className="border-b border-slate-200/80 px-3 py-3 shrink-0" ref={wsRef}>
        <div className="relative flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => !collapsed && setWsOpen((v) => !v)}
            aria-expanded={wsOpen}
            className={cn(
              'flex min-w-0 flex-1 items-center gap-2.5 rounded-[10px] p-1.5 text-left transition-colors hover:bg-slate-100/80',
              collapsed && 'justify-center'
            )}
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white p-0.5 shadow-xs">
              <Image
                src="/arthovista-logo.png"
                alt="ArthoVista"
                width={24}
                height={24}
                priority
                className="h-full w-full object-contain"
              />
            </div>
            {!collapsed && (
              <>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold text-slate-900 leading-tight">
                    {activeWorkspace.name}
                  </div>
                  <div className="text-[11px] text-slate-400 leading-tight mt-0.5">
                    {activeWorkspace.plan} · {formatRoleLabel(activeRole ?? '')}
                  </div>
                </div>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              </>
            )}
          </button>

          {!isMobileDrawer && onToggleCollapse && !collapsed && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="hidden lg:inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
        </div>

        {wsOpen && !collapsed && (
          <div className="mt-1.5 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg">
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Active Workspace
            </div>
            {workspaces.map((ws) => {
              const selected = ws.id === activeWorkspace.id;
              return (
                <button
                  key={ws.id}
                  type="button"
                  onClick={() => {
                    setActiveWorkspaceId(ws.id);
                    setWsOpen(false);
                    pushToast({
                      title: `Workspace: ${ws.name}`,
                      variant: 'default',
                    });
                  }}
                  className={cn(
                    'flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs transition-colors',
                    selected
                      ? 'bg-indigo-50 text-[#5249C9] font-medium'
                      : 'text-slate-700 hover:bg-slate-50'
                  )}
                >
                  <span className="truncate">{ws.name}</span>
                  {selected && <Check className="h-3.5 w-3.5 text-[#635BDB]" />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {collapsed && !isMobileDrawer && onToggleCollapse && (
        <div className="flex justify-center pt-2.5">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Navigation Sections */}
      <nav
        aria-label="Primary navigation"
        className="flex-1 overflow-y-auto px-3 py-4 space-y-5"
      >
        <div>
          {!collapsed && (
            <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Workspace
            </div>
          )}
          <div className="space-y-0.5">
            {primaryItems.map(renderNavLink)}
          </div>
        </div>

        {myDriveItems.length > 0 && (
          <div>
            {!collapsed && (
              <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                My Drive
              </div>
            )}
            <div className="space-y-0.5">{myDriveItems.map(renderNavLink)}</div>
          </div>
        )}

        {(hasExplicitFinanceAccess || isAdminSidebar) && (
          <div>
            {!collapsed && (
              <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Finance
              </div>
            )}
            <div className="space-y-0.5">
              {hasExplicitFinanceAccess &&
                renderNavLink({
                  label: 'Finance Panel',
                  href: '/finance/overview',
                  icon: Landmark,
                })}
              {isAdminSidebar &&
                renderNavLink({
                  label: 'Finance Access',
                  href: '/admin/finance-access',
                  icon: ShieldCheck,
                })}
            </div>
          </div>
        )}

        {(isAdminSidebar || canViewHrWorkspace) && (
          <div>
            {!collapsed && (
              <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                HR
              </div>
            )}
            <div className="space-y-0.5">
              {renderNavLink({
                label: 'HR Portal',
                href: '/hr',
                icon: BriefcaseBusiness,
              })}
              {isAdminSidebar &&
                renderNavLink({
                  label: 'HR Access',
                  href: '/admin/hr-access',
                  icon: ShieldCheck,
                })}
            </div>
          </div>
        )}

        {(isAdminSidebar || canViewMarketingPortal) && (
          <div>
            {!collapsed && (
              <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Marketing
              </div>
            )}
            <div className="space-y-0.5">
              {renderNavLink({
                label: 'Marketing Portal',
                href: '/marketing',
                icon: Megaphone,
              })}
              {isAdminSidebar &&
                renderNavLink({
                  label: 'Marketing Access',
                  href: '/admin/marketing-access',
                  icon: ShieldCheck,
                })}
            </div>
          </div>
        )}

        {(isAdminSidebar || canViewDrivePortal || canManageDriveAccess) && (
          <div>
            {!collapsed && (
              <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Operations
              </div>
            )}
            <div className="space-y-0.5">
              {(isAdminSidebar || canViewDrivePortal) &&
                renderNavLink({
                  label: 'Drive Management',
                  href: '/admin/drive-management',
                  icon: HardDrive,
                })}
              {(isAdminSidebar || canManageDriveAccess) &&
                renderNavLink({
                  label: 'Drive Access',
                  href: '/admin/drive-management/access',
                  icon: ShieldCheck,
                })}
            </div>
          </div>
        )}

        {(isAdminSidebar || canViewBusinessAnalyticsPortal) && (
          <div>
            {!collapsed && (
              <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Business Analytics &amp; MIS
              </div>
            )}
            <div className="space-y-0.5">
              {renderNavLink({
                label: 'Analytics & MIS Portal',
                href: '/analytics',
                icon: LineChart,
              })}
            </div>
          </div>
        )}

        {adminItems.length > 0 && (
          <div>
            {!collapsed && (
              <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {activeRole === 'ADMIN' ? 'Governance & Admin' : 'More'}
              </div>
            )}
            <div className="space-y-0.5">{adminItems.map(renderNavLink)}</div>
          </div>
        )}
      </nav>

      {/* Bottom User Card */}
      <div className="border-t border-slate-200/80 px-3 py-3 shrink-0">
        {currentMember && (
          <div
            className={cn(
              'flex items-center gap-2.5 rounded-[10px] border border-slate-200/80 bg-slate-50/70 p-2',
              collapsed && 'justify-center p-1.5 border-transparent bg-transparent'
            )}
          >
            <UserAvatar member={currentMember} size="sm" showAvailability />
            {!collapsed && (
              <>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-slate-900">
                    {currentMember.name}
                  </p>
                  <div className="mt-1">
                    <RoleBadge role={currentMember.systemRole} />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await logout();
                    window.location.replace('/login');
                  }}
                  title="Sign out"
                  aria-label="Sign out"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-white hover:text-rose-600 transition-colors"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function Sidebar() {
  const { sidebarCollapsed, toggleSidebar } = useWorkspace();

  return (
    <aside
      className={cn(
        'hidden lg:block shrink-0 border-r border-slate-200 bg-white transition-[width] duration-200',
        sidebarCollapsed ? 'w-[72px]' : 'w-[250px]'
      )}
    >
      <div className="sticky top-0 h-dvh">
        <SidebarContent
          collapsed={sidebarCollapsed}
          onToggleCollapse={toggleSidebar}
        />
      </div>
    </aside>
  );
}
