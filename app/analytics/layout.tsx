import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { RouteLoadingSkeleton } from '@/components/common/RouteLoadingSkeleton';
import {
  AnalyticsAccessDeniedCard,
  AnalyticsPortalLayout,
} from '@/features/business-analytics/components';
import { resolveOptionalAnalyticsContextForCurrentUser } from '@/features/business-analytics/lib';
import { ForcePasswordChangeGate } from '@/features/auth/components/ForcePasswordChangeGate';

async function AnalyticsLayoutGuard({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, context, deniedReason, isMainAdmin } =
    await resolveOptionalAnalyticsContextForCurrentUser();

  if (!user) {
    redirect('/login?next=/analytics');
  }

  if (user.mustChangePassword) {
    return <ForcePasswordChangeGate userName={user.name} userEmail={user.email} />;
  }

  if (!context) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] p-6">
        <AnalyticsAccessDeniedCard
          message={
            deniedReason ||
            'Your role does not include Business Analytics & MIS Portal access.'
          }
          requiredPermission="analytics.portal.view"
          isMainAdmin={isMainAdmin}
          backHref="/dashboard"
          backLabel="Return to Workspace"
        />
      </div>
    );
  }

  return <AnalyticsPortalLayout context={context}>{children}</AnalyticsPortalLayout>;
}

export default function AnalyticsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense fallback={<RouteLoadingSkeleton />}>
      <AnalyticsLayoutGuard>{children}</AnalyticsLayoutGuard>
    </Suspense>
  );
}
