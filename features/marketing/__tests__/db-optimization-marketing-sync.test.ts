import test from 'node:test';
import assert from 'node:assert/strict';

import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/rbac';
import { encryptMarketingOAuthToken } from '../lib/token-crypto';
import { triggerManualPlatformSyncService } from '../services/integrations.service';
import type { MarketingPortalContextDTO } from '../types';

type RestoreFn = () => void;

function patchMethod<T extends object, K extends keyof T>(
  obj: T,
  key: K,
  replacement: unknown
): RestoreFn {
  const original = obj[key];
  Object.defineProperty(obj, key, {
    value: replacement,
    configurable: true,
    writable: true,
  });
  return () => {
    Object.defineProperty(obj, key, {
      value: original,
      configurable: true,
      writable: true,
    });
  };
}

function runRestores(restores: RestoreFn[]): void {
  while (restores.length > 0) {
    restores.pop()?.();
  }
}

const ENV = {
  MARKETING_ENCRYPTION_KEY: 'b'.repeat(64),
  GOOGLE_ADS_DEVELOPER_TOKEN: 'dev-token',
};

const MKT_CTX = {
  userId: 'u-mkt',
  workspaceId: 'ws-mkt',
  isMainAdmin: true,
  effectiveRole: 'ADMIN_OVERSIGHT',
  capabilities: ['marketing.integrations.sync'],
} as unknown as MarketingPortalContextDTO;

const ACTOR = {
  id: 'u-mkt',
  name: 'Marketing Admin',
  email: 'mkt@arthovista.com',
  roleName: 'ADMIN',
  workspaceId: 'ws-mkt',
} as unknown as AuthUser;

test('triggerManualPlatformSyncService batches campaign lookups/creation and metric writes without N+1 upserts', async () => {
  const restores: RestoreFn[] = [];
  const encAccess = encryptMarketingOAuthToken('tok-access', 'ws-mkt', 'GOOGLE_ADS', ENV);
  let campaignCreateManyCalls = 0;
  let createdMetricsCount = 0;
  let metricTxUpdates = 0;

  try {
    restores.push(
      patchMethod(prisma.marketingSyncLog, 'findUnique', async () => null),
      patchMethod(prisma.marketingPlatformAccount, 'findFirst', async () => ({
        id: 'acc-1',
        workspaceId: 'ws-mkt',
        platform: 'GOOGLE_ADS',
        accountName: 'ArthoVista Google Ads',
        externalAccountId: '123-456-7890',
        status: 'CONNECTED',
        encryptedAccessToken: encAccess.ciphertext,
        accessTokenIv: encAccess.iv,
        accessTokenTag: encAccess.tag,
        encryptedRefreshToken: '',
        refreshTokenIv: '',
        refreshTokenTag: '',
        tokenExpiresAt: new Date(Date.now() + 3600_000),
      })),
      patchMethod(prisma.marketingSyncLog, 'create', async () => ({ id: 'log-1' })),
      patchMethod(prisma.marketingCampaign, 'findMany', async () => [
        { id: 'cmp-existing', externalCampaignId: 'ext-1' },
      ]),
      patchMethod(
        prisma.marketingCampaign,
        'createManyAndReturn',
        async (args: { data: Array<{ externalCampaignId: string }> }) => {
          campaignCreateManyCalls += 1;
          return args.data.map((d, idx) => ({
            id: `cmp-new-${idx + 1}`,
            externalCampaignId: d.externalCampaignId,
          }));
        }
      ),
      patchMethod(prisma.marketingCampaignMetric, 'findMany', async () => [
        {
          id: 'met-existing-1',
          campaignId: 'cmp-existing',
          metricDate: '2026-12-16',
          adExternalId: 'CAMPAIGN_AGGREGATE',
        },
      ]),
      patchMethod(
        prisma.marketingCampaignMetric,
        'createMany',
        async (args: { data: unknown[] }) => {
          createdMetricsCount = args.data.length;
          return { count: args.data.length };
        }
      ),
      patchMethod(
        prisma.marketingCampaignMetric,
        'update',
        (args: unknown) => args
      ),
      patchMethod(prisma, '$transaction', async (ops: unknown[]) => {
        metricTxUpdates += ops.length;
        return ops;
      }),
      patchMethod(prisma.marketingSyncLog, 'update', async () => ({})),
      patchMethod(prisma.marketingPlatformAccount, 'update', async () => ({})),
      patchMethod(prisma.auditLog, 'create', async () => ({ id: 'aud-m' }))
    );

    const res = await triggerManualPlatformSyncService(
      ACTOR,
      MKT_CTX,
      {
        platform: 'GOOGLE_ADS',
        platformAccountId: 'acc-1',
        dateFrom: '2026-12-15',
        dateTo: '2026-12-17',
      },
      {
        env: ENV,
        googleTransport: {
          fetchImpl: async () =>
            new Response(
              JSON.stringify({
                results: [
                  {
                    campaign: {
                      id: 'ext-1',
                      name: 'Search Brand',
                      status: 'ENABLED',
                    },
                    segments: { date: '2026-12-16' },
                    metrics: {
                      impressions: '100',
                      clicks: '10',
                      costMicros: '500000000',
                      conversions: '2',
                      conversionsValue: '1000',
                    },
                  },
                  {
                    campaign: {
                      id: 'ext-2',
                      name: 'PMax Leads',
                      status: 'ENABLED',
                    },
                    segments: { date: '2026-12-16' },
                    metrics: {
                      impressions: '200',
                      clicks: '20',
                      costMicros: '700000000',
                      conversions: '3',
                      conversionsValue: '1500',
                    },
                  },
                  {
                    campaign: {
                      id: 'ext-2',
                      name: 'PMax Leads',
                      status: 'ENABLED',
                    },
                    segments: { date: '2026-12-17' },
                    metrics: {
                      impressions: '300',
                      clicks: '30',
                      costMicros: '900000000',
                      conversions: '4',
                      conversionsValue: '2000',
                    },
                  },
                ],
              }),
              {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              }
            ),
        },
      }
    );

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.campaignsSynced, 2);
      assert.equal(res.metricsUpserted, 3);
    }
    assert.equal(campaignCreateManyCalls, 1); // ext-2 created in 1 batch
    assert.equal(createdMetricsCount, 2); // 2 new metric dates created in batch
    assert.equal(metricTxUpdates, 1); // 1 existing metric updated in $transaction
  } finally {
    runRestores(restores);
  }
});
