import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { RouteLoadingSkeleton } from '@/components/common/RouteLoadingSkeleton';
import { GoogleAdsCampaignDetailClient } from '@/features/marketing/components/GoogleAdsCampaignDetailClient';
import { getPlatformIntegrationData } from '@/features/marketing/services';
import { MarketingSectionGate } from '../../../_components/MarketingSectionGate';

async function CampaignDetailInner({ campaignId }: { campaignId: string }) {
  return (
    <MarketingSectionGate
      requiredPermission="marketing.integrations.manage"
      redirectPath={`/marketing/google-ads/campaigns/${campaignId}`}
      render={async (context) => {
        const data = await getPlatformIntegrationData(context, 'GOOGLE_ADS');
        const campaign = data.campaigns.find(
          (c) => c.id === campaignId || c.externalCampaignId === campaignId
        );
        if (!campaign) {
          notFound();
        }
        const account =
          data.accounts.find((a) => a.status === 'CONNECTED') ??
          data.accounts[0];
        return (
          <GoogleAdsCampaignDetailClient
            campaign={campaign}
            accountId={account?.id ?? ''}
            isConnected={account?.status === 'CONNECTED'}
            dailyMetrics={data.dailyMetrics ?? []}
          />
        );
      }}
    />
  );
}

export default async function GoogleAdsCampaignDetailPage({
  params,
}: {
  params: Promise<{ campaignId: string }>;
}) {
  const { campaignId } = await params;
  return (
    <Suspense fallback={<RouteLoadingSkeleton />}>
      <CampaignDetailInner campaignId={campaignId} />
    </Suspense>
  );
}
