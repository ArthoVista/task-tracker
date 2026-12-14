import React, { Suspense } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { WorkspaceProvider } from '@/features/providers';
import { ForcePasswordChangeGate } from '@/features/auth/components/ForcePasswordChangeGate';
import { runWithPerfTrace } from '@/lib/perf';
import { getAuthenticatedUser } from '@/lib/rbac';
import { loadWorkspaceBundleForUser } from '@/lib/workspace-loader';

async function DashboardWorkspaceGuard({
  children,
}: {
  children: React.ReactNode;
}) {
  const hdrs = await headers();
  const traceId = hdrs.get('x-trace-id') ?? undefined;

  return runWithPerfTrace({ traceId, route: '/dashboard' }, async () => {
    const user = await getAuthenticatedUser();
    if (!user) {
      redirect('/login');
    }

    if (user.mustChangePassword) {
      return <ForcePasswordChangeGate userName={user.name} userEmail={user.email} />;
    }

    const initialBundle = await loadWorkspaceBundleForUser(user);

    return (
      <WorkspaceProvider initialBundle={initialBundle} skipAutoFetch>
        <DashboardLayout>{children}</DashboardLayout>
      </WorkspaceProvider>
    );
  });
}

export default function DashboardRootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-[#F8F9FB]">
          <div className="flex items-center gap-2.5 text-xs font-medium text-slate-500">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-[#635BDB]" />
            Loading workspace...
          </div>
        </div>
      }
    >
      <DashboardWorkspaceGuard>{children}</DashboardWorkspaceGuard>
    </Suspense>
  );
}
