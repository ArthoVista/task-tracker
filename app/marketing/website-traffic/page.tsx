import { Suspense } from 'react';
import { RouteLoadingSkeleton } from '@/components/common/RouteLoadingSkeleton';
import { WebsiteTrafficGa4Client } from '@/features/marketing/components/WebsiteTrafficGa4Client';
import { MarketingSectionGate } from '../_components/MarketingSectionGate';

async function WebsiteTrafficInner() {
  return (
    <MarketingSectionGate
      requiredPermission="marketing.portal.view"
      redirectPath="/marketing/website-traffic"
      render={async () => <WebsiteTrafficGa4Client />}
    />
  );
}

export default function WebsiteTrafficPage() {
  return (
    <Suspense fallback={<RouteLoadingSkeleton />}>
      <WebsiteTrafficInner />
    </Suspense>
  );
}
