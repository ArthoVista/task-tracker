'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { Sidebar, SidebarContent } from './Sidebar';
import { Header } from './Header';
import { Modal } from '@/components/common/Modal';
import { AccessDenied } from '@/components/common/AccessDenied';
import { OverlayLoadingFallback } from '@/components/common/LazyFallback';
import { useWorkspace } from '@/features/providers';
import { ForcePasswordChangeGate } from '@/features/auth/components/ForcePasswordChangeGate';
import { isRouteAllowedForUser } from '@/lib/auth-client';

const CreateTaskDialog = dynamic(
  () =>
    import('@/features/tasks/components/CreateTaskDialog').then(
      (m) => m.CreateTaskDialog
    ),
  { ssr: false, loading: () => <OverlayLoadingFallback /> }
);
const TaskDetailsDrawer = dynamic(
  () =>
    import('@/features/tasks/components/TaskDetailsDrawer').then(
      (m) => m.TaskDetailsDrawer
    ),
  { ssr: false, loading: () => <OverlayLoadingFallback /> }
);
const CreateProjectDialog = dynamic(
  () =>
    import('@/features/projects/components/CreateProjectDialog').then(
      (m) => m.CreateProjectDialog
    ),
  { ssr: false, loading: () => <OverlayLoadingFallback /> }
);

export function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const {
    authReady,
    isAuthenticated,
    currentMember,
    createProjectModalOpen,
    createTaskModalOpen,
    selectedTaskId,
  } = useWorkspace();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    if (authReady && !isAuthenticated) {
      const target =
        pathname &&
        (pathname.startsWith('/dashboard') || pathname.startsWith('/admin')) &&
        pathname !== '/dashboard'
          ? `/login?next=${encodeURIComponent(pathname)}`
          : '/login';
      window.location.replace(target);
    }
  }, [authReady, isAuthenticated, pathname]);

  if (!authReady || !isAuthenticated || !currentMember) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#F8F9FB]">
        <div className="flex items-center gap-2.5 text-xs font-medium text-slate-500">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-[#635BDB]" />
          {authReady ? 'Redirecting to sign in...' : 'Loading workspace...'}
        </div>
      </div>
    );
  }

  if (currentMember.mustChangePassword) {
    return (
      <ForcePasswordChangeGate
        userName={currentMember.name}
        userEmail={currentMember.email}
      />
    );
  }

  const routeAllowed = isRouteAllowedForUser(pathname, currentMember);

  return (
    <div className="flex min-h-dvh bg-[#F8F9FB]">
      <Sidebar />

      <div className="flex min-w-0 flex-1 flex-col overflow-x-hidden">
        <Header onOpenMobileNav={() => setMobileNavOpen(true)} />
        <main className="w-full min-w-0 flex-1 px-3 py-4 sm:px-4 sm:py-6 lg:px-8">
          {routeAllowed ? (
            children
          ) : (
            <AccessDenied
              title="Page Restricted (403)"
              description={`The ${currentMember.systemRole} role does not have permission to access ${pathname}.`}
            />
          )}
        </main>
      </div>

      {/* Mobile Navigation Drawer */}
      <Modal
        open={mobileNavOpen}
        onClose={() => setMobileNavOpen(false)}
        title="Navigation menu"
        variant="nav-drawer"
        hideHeader
        className="p-0"
      >
        <div className="-mx-5 -my-4 h-dvh">
          <SidebarContent
            isMobileDrawer
            onNavigate={() => setMobileNavOpen(false)}
          />
        </div>
      </Modal>

      {/* Global Interactive Modals & Drawers */}
      {createTaskModalOpen && <CreateTaskDialog />}
      {Boolean(selectedTaskId) && <TaskDetailsDrawer />}
      {createProjectModalOpen && <CreateProjectDialog />}
    </div>
  );
}
