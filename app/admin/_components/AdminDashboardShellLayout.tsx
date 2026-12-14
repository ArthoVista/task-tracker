import React, { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { WorkspaceProvider } from '@/features/providers';
import { ForcePasswordChangeGate } from '@/features/auth/components/ForcePasswordChangeGate';
import { getAuthenticatedUser } from '@/lib/rbac';
import { loadHrWorkspaceReferenceBundle } from '@/lib/workspace-loader';

async function AdminDashboardShellGuard({
  children,
  nextPath,
}: {
  children: React.ReactNode;
  nextPath: string;
}) {
  const user = await getAuthenticatedUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }

  if (user.mustChangePassword) {
    return <ForcePasswordChangeGate userName={user.name} userEmail={user.email} />;
  }

  const refBundle = await loadHrWorkspaceReferenceBundle(user);

  return (
    <WorkspaceProvider initialBundle={refBundle} skipAutoFetch>
      <DashboardLayout>{children}</DashboardLayout>
    </WorkspaceProvider>
  );
}

/**
 * Shared server-rendered Dashboard shell for workspace admin access control pages
 * (Finance Access, HR Access, Marketing Access).
 */
export function AdminDashboardShellLayout({
  children,
  nextPath,
  loadingLabel = 'Loading workspace access console...',
}: {
  children: React.ReactNode;
  nextPath: string;
  loadingLabel?: string;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-[#F8F9FB]">
          <div className="flex items-center gap-2.5 text-xs font-medium text-slate-500">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-[#635BDB]" />
            {loadingLabel}
          </div>
        </div>
      }
    >
      <AdminDashboardShellGuard nextPath={nextPath}>
        {children}
      </AdminDashboardShellGuard>
    </Suspense>
  );
}
