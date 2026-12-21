import { Suspense } from 'react';
import { RouteLoadingSkeleton } from '@/components/common/RouteLoadingSkeleton';
import { GoogleAdsAnalyticsClient } from '@/features/marketing/components/GoogleAdsAnalyticsClient';
import { getPlatformIntegrationData } from '@/features/marketing/services';
import { MarketingSectionGate } from '../_components/MarketingSectionGate';

async function GoogleAdsInner() {
  return (
    <MarketingSectionGate
      requiredPermission="marketing.integrations.manage"
      redirectPath="/marketing/google-ads"
      render={async (context) => {
        const data = await getPlatformIntegrationData(context, 'GOOGLE_ADS');
        return <GoogleAdsAnalyticsClient initialData={data} />;
      }}
    />
  );
}

export default function GoogleAdsPage() {
  return (
    <Suspense fallback={<RouteLoadingSkeleton />}>
      <GoogleAdsInner />
    </Suspense>
  );
}
