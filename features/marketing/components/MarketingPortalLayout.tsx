'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  BarChart3,
  ChevronRight,
  Coins,
  FolderKanban,
  Globe,
  LayoutDashboard,
  Link2,
  LogOut,
  Megaphone,
  Menu,
  PlugZap,
  Settings,
  Share2,
  ShieldCheck,
  Target,
  X,
} from 'lucide-react';
import { useGlobalToasts } from '@/components/providers/ToastProvider';
import { logoutAction } from '@/features/auth/actions/auth.actions';
import { PortalNotificationBell } from '@/features/notifications/components/PortalNotificationBell';
import { cn } from '@/lib/utils';
import { MARKETING_PORTAL_ROUTES } from '../constants/navigation';
import type { MarketingPortalContextDTO } from '../types';

function getMarketingRouteIcon(key: string) {
  switch (key) {
    case 'overview':
      return LayoutDashboard;
    case 'campaigns':
      return FolderKanban;
    case 'google-ads':
      return Globe;
    case 'meta-ads':
      return Share2;
    case 'website-traffic':
      return BarChart3;
    case 'leads':
      return Target;
    case 'utm-builder':
      return Link2;
    case 'budget':
      return Coins;
    case 'reports':
      return BarChart3;
    case 'integrations':
      return PlugZap;
    case 'settings':
      return Settings;
    default:
      return Megaphone;
  }
}

function MarketingSidebar({
  context,
  onNavigate,
  mobile = false,
}: {
  context: MarketingPortalContextDTO;
  onNavigate?: () => void;
  mobile?: boolean;
}) {
  const pathname = usePathname();
  const visibleRoutes = MARKETING_PORTAL_ROUTES.filter(
    (route) =>
      context.isAdmin ||
      context.grantedPermissions.includes(route.requiredPermission)
  );

  return (
    <aside
      className={cn(
        'flex h-full flex-col border-r border-slate-200/90 bg-white print:hidden',
        mobile ? 'w-72' : 'hidden w-[264px] shrink-0 lg:flex'
      )}
    >
      <div className="flex h-16 items-center gap-3 border-b border-slate-100 px-4">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#635BDB] to-[#4338CA] text-white shadow-sm">
          <Megaphone className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-bold tracking-tight text-slate-900">
            ArthoVista Marketing
          </div>
          <p className="truncate text-[11px] font-medium text-slate-500">
            {context.workspaceName}
          </p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        <div>
          <p className="mb-2 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Marketing
          </p>
          <nav className="space-y-1">
            {visibleRoutes.map((route) => {
              const Icon = getMarketingRouteIcon(route.key);
              const isActive =
                route.href === '/marketing'
                  ? pathname === '/marketing'
                  : pathname === route.href ||
                    pathname.startsWith(`${route.href}/`);
              return (
                <Link
                  key={route.key}
                  href={route.href}
                  prefetch={false}
                  onClick={onNavigate}
                  className={cn(
                    'group flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13px] font-medium transition-colors',
                    isActive
                      ? 'bg-indigo-50 text-[#5249C9]'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  )}
                >
                  <Icon
                    className={cn(
                      'h-4 w-4 shrink-0',
                      isActive
                        ? 'text-[#635BDB]'
                        : 'text-slate-400 group-hover:text-slate-600'
                    )}
                  />
                  <span className="truncate">{route.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="border-t border-slate-100 pt-4">
          <p className="mb-2 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Workspace Shortcuts
          </p>
          <div className="space-y-1">
            <Link
              href="/dashboard"
              prefetch={false}
              onClick={onNavigate}
              className="flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            >
              <ArrowLeft className="h-4 w-4 text-slate-400" />
              <span>Main Workspace</span>
            </Link>
            <Link
              href="/analytics/marketing"
              prefetch={false}
              onClick={onNavigate}
              className="flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            >
              <BarChart3 className="h-4 w-4 text-slate-400" />
              <span>Analytics &amp; MIS</span>
            </Link>
            {context.isAdmin && (
              <Link
                href="/admin/marketing-access"
                prefetch={false}
                onClick={onNavigate}
                className="flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              >
                <ShieldCheck className="h-4 w-4 text-slate-400" />
                <span>Marketing Access</span>
              </Link>
            )}
          </div>
        </div>
      </div>

      <div className="border-t border-slate-200/80 p-3">
        <div className="flex items-center gap-2.5 rounded-[10px] border border-slate-200/80 bg-slate-50/70 p-2">
          <div
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
            style={{ backgroundColor: context.avatarColor || '#635BDB' }}
          >
            {context.userInitials}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-semibold text-slate-900">
              {context.userName}
            </div>
            <div className="truncate text-[11px] text-slate-500">
              {context.isAdmin ? 'Workspace Admin' : context.roleName}
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}

export function MarketingPortalLayout({
  context,
  children,
}: {
  context: MarketingPortalContextDTO;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { pushToast } = useGlobalToasts();
  const [mobileOpen, setMobileOpen] = useState(false);

  const currentRoute =
    MARKETING_PORTAL_ROUTES.find((r) =>
      r.href === '/marketing'
        ? pathname === '/marketing'
        : pathname === r.href || pathname.startsWith(`${r.href}/`)
    ) ?? MARKETING_PORTAL_ROUTES[0];

  const handleLogout = async () => {
    await logoutAction();
    pushToast({ title: 'Signed out of ArthoVista Workspace', variant: 'default' });
    router.replace('/login');
  };

  return (
    <div className="flex min-h-dvh bg-[#F8F9FB] text-slate-900">
      <MarketingSidebar context={context} />

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden print:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 flex h-full">
            <MarketingSidebar
              context={context}
              mobile
              onNavigate={() => setMobileOpen(false)}
            />
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
              className="m-3 flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-700 shadow"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200/80 bg-white/90 px-4 backdrop-blur-sm sm:px-6 print:hidden">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <nav
              aria-label="Breadcrumb"
              className="flex items-center gap-1.5 text-xs text-slate-500"
            >
              <Link href="/marketing" className="font-medium hover:text-slate-900">
                Marketing
              </Link>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="truncate font-semibold text-slate-900">
                {currentRoute.label}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <PortalNotificationBell />
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <LogOut className="h-3.5 w-3.5 text-slate-500" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-[1440px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
