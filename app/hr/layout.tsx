import React, { Suspense } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft, ShieldAlert, ShieldCheck } from 'lucide-react';
import { HrLayout } from '@/features/hr';
import { resolveOptionalHrContextForCurrentUser } from '@/features/hr/lib/authorization';
import { WorkspaceProvider } from '@/features/providers';
import { ForcePasswordChangeGate } from '@/features/auth/components/ForcePasswordChangeGate';
import { loadHrWorkspaceReferenceBundle } from '@/lib/workspace-loader';

async function HrLayoutGuard({ children }: { children: React.ReactNode }) {
  const { user, context, deniedReason, isMainAdmin } =
    await resolveOptionalHrContextForCurrentUser();

  if (!user) {
    redirect('/login?next=/hr');
  }

  if (user.mustChangePassword) {
    return <ForcePasswordChangeGate userName={user.name} userEmail={user.email} />;
  }

  if (!context) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#F8F9FB] px-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-base font-bold text-slate-900">
            HR Workspace Restricted (403)
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            {deniedReason ||
              'Your role does not currently hold explicit HR permissions.'}
          </p>
          <p className="mt-2 text-[11px] text-slate-400">
            Signed in as {user.name} ({user.email})
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {isMainAdmin && (
              <Link
                href="/admin/hr-access"
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-[#5249C9] hover:bg-indigo-100"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Configure HR Access
              </Link>
            )}
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#635BDB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5249C9]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Return to Main Workspace
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const hrBundle = await loadHrWorkspaceReferenceBundle(user);

  return (
    <WorkspaceProvider initialBundle={hrBundle} skipAutoFetch>
      <HrLayout context={context}>{children}</HrLayout>
    </WorkspaceProvider>
  );
}

export default function HrRootLayout({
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
            Loading HR Workspace...
          </div>
        </div>
      }
    >
      <HrLayoutGuard>{children}</HrLayoutGuard>
    </Suspense>
  );
}
