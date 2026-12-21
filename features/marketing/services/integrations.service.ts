import type { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { recordAuditLog } from '@/lib/audit';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/rbac';
import { runAfterResponseSafely } from '@/lib/server-after';
import {
  buildGoogleAdsOAuthAuthorizeUrl,
  evaluateGoogleAdsReadiness,
  fetchGoogleAdsCampaignMetrics,
  refreshGoogleAdsAccessToken,
  type GoogleAdsApiTransport,
} from '../lib/google-ads/client';
import {
  buildMetaAdsOAuthAuthorizeUrl,
  evaluateMetaAdsReadiness,
  fetchMetaCampaignInsights,
  type MetaApiTransport,
} from '../lib/meta-ads/client';
import { evaluateSalesCrmReadiness } from '../lib/crm-connector/client';
import {
  decryptMarketingOAuthToken,
  encryptMarketingOAuthToken,
} from '../lib/token-crypto';
import {
  findMarketingAccountTokenBundle,
  findMarketingAttributions,
  findMarketingCampaigns,
  findMarketingPlatformAccounts,
  findMarketingSyncLogs,
  isMarketingTableMissingError,
} from '../repositories/marketing.repository';
import { paiseToDecimalString } from '../lib/formulas';
import { buildEnrichedCampaigns } from './marketing-dashboard.service';
import type {
  MarketingCampaignDTO,
  MarketingPlatformAccountDTO,
  MarketingPlatformType,
  MarketingPortalContextDTO,
  MarketingSyncLogDTO,
  PlatformConnectionReadinessDTO,
} from '../types';

export interface PlatformDailyMetricDTO {
  metricDate: string;
  campaignId: string;
  impressions: number;
  clicks: number;
  spendPaise: number;
  conversionsCount: number;
}

export interface PlatformPortalDataDTO {
  context: MarketingPortalContextDTO;
  readiness: PlatformConnectionReadinessDTO;
  accounts: MarketingPlatformAccountDTO[];
  campaigns: MarketingCampaignDTO[];
  syncLogs: MarketingSyncLogDTO[];
  dailyMetrics?: PlatformDailyMetricDTO[];
}

export async function getPlatformIntegrationData(
  context: MarketingPortalContextDTO,
  platform: 'GOOGLE_ADS' | 'META_ADS'
): Promise<PlatformPortalDataDTO> {
  const emptyReadiness =
    platform === 'GOOGLE_ADS'
      ? evaluateGoogleAdsReadiness(0)
      : evaluateMetaAdsReadiness(0);

  try {
    const [accounts, campaigns, metrics, attributions, syncLogs] =
      await Promise.all([
        findMarketingPlatformAccounts({
          workspaceId: context.workspaceId,
          platform,
        }),
        findMarketingCampaigns({
          workspaceId: context.workspaceId,
          platform,
        }),
        prisma.marketingCampaignMetric.findMany({
          where: { workspaceId: context.workspaceId },
          include: {
            campaign: { select: { code: true, name: true, platform: true } },
          },
        }),
        findMarketingAttributions({ workspaceId: context.workspaceId }),
        findMarketingSyncLogs({
          workspaceId: context.workspaceId,
          platform,
          limit: 20,
        }),
      ]);

    const connectedCount = accounts.filter(
      (a) => a.status === 'CONNECTED'
    ).length;

    const readiness =
      platform === 'GOOGLE_ADS'
        ? evaluateGoogleAdsReadiness(connectedCount)
        : evaluateMetaAdsReadiness(connectedCount);

    const dailyMetrics: PlatformDailyMetricDTO[] = metrics
      .filter((m) => m.campaign.platform === platform)
      .map((m) => ({
        metricDate: m.metricDate,
        campaignId: m.campaignId,
        impressions: m.impressions,
        clicks: m.clicks,
        spendPaise: Math.round(Number(m.spendAmount) * 100),
        conversionsCount: m.conversionsCount,
      }))
      .sort((a, b) => a.metricDate.localeCompare(b.metricDate));

    return {
      context,
      readiness,
      accounts,
      campaigns: buildEnrichedCampaigns({
        campaigns,
        metrics,
        attributions,
      }),
      syncLogs,
      dailyMetrics,
    };
  } catch (err) {
    if (!isMarketingTableMissingError(err)) throw err;
    return {
      context: { ...context, schemaPendingSync: true },
      readiness: emptyReadiness,
      accounts: [],
      campaigns: [],
      syncLogs: [],
      dailyMetrics: [],
    };
  }
}

export async function getAllIntegrationsHubData(
  context: MarketingPortalContextDTO
): Promise<{
  context: MarketingPortalContextDTO;
  readiness: PlatformConnectionReadinessDTO[];
  accounts: MarketingPlatformAccountDTO[];
  syncLogs: MarketingSyncLogDTO[];
}> {
  try {
    const [accounts, syncLogs, attributions] = await Promise.all([
      findMarketingPlatformAccounts({ workspaceId: context.workspaceId }),
      findMarketingSyncLogs({ workspaceId: context.workspaceId, limit: 30 }),
      findMarketingAttributions({ workspaceId: context.workspaceId }),
    ]);

    const googleConnected = accounts.filter(
      (a) => a.platform === 'GOOGLE_ADS' && a.status === 'CONNECTED'
    ).length;
    const metaConnected = accounts.filter(
      (a) => a.platform === 'META_ADS' && a.status === 'CONNECTED'
    ).length;
    const crmLinked = attributions.filter((a) =>
      Boolean(a.externalLeadId || a.crmDealId)
    ).length;

    return {
      context,
      readiness: [
        evaluateGoogleAdsReadiness(googleConnected),
        evaluateMetaAdsReadiness(metaConnected),
        evaluateSalesCrmReadiness(crmLinked),
      ],
      accounts,
      syncLogs,
    };
  } catch (err) {
    if (!isMarketingTableMissingError(err)) throw err;
    return {
      context: { ...context, schemaPendingSync: true },
      readiness: [
        evaluateGoogleAdsReadiness(0),
        evaluateMetaAdsReadiness(0),
        evaluateSalesCrmReadiness(0),
      ],
      accounts: [],
      syncLogs: [],
    };
  }
}

export function startPlatformOAuthService(params: {
  workspaceId: string;
  userId: string;
  platform: 'GOOGLE_ADS' | 'META_ADS';
}) {
  if (params.platform === 'GOOGLE_ADS') {
    return buildGoogleAdsOAuthAuthorizeUrl(params);
  }
  return buildMetaAdsOAuthAuthorizeUrl(params);
}

export async function saveEncryptedOAuthAccountConnection(params: {
  workspaceId: string;
  userId: string;
  platform: 'GOOGLE_ADS' | 'META_ADS';
  accountName: string;
  externalAccountId: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date | null;
  oauthScope: string;
  managerAccountId?: string | null;
  facebookPageId?: string | null;
  facebookPageName?: string | null;
  appReviewTier?: string;
  env?: Record<string, string | undefined>;
}) {
  const accessBundle = encryptMarketingOAuthToken(
    params.accessToken,
    params.workspaceId,
    params.platform,
    params.env
  );
  const refreshBundle = params.refreshToken
    ? encryptMarketingOAuthToken(
        params.refreshToken,
        params.workspaceId,
        params.platform,
        params.env
      )
    : null;

  return prisma.marketingPlatformAccount.upsert({
    where: {
      workspaceId_platform_externalAccountId: {
        workspaceId: params.workspaceId,
        platform: params.platform,
        externalAccountId: params.externalAccountId,
      },
    },
    update: {
      accountName: params.accountName,
      status: 'CONNECTED',
      oauthScope: params.oauthScope,
      ...(params.appReviewTier ? { appReviewTier: params.appReviewTier } : {}),
      ...(params.managerAccountId !== undefined
        ? { managerAccountId: params.managerAccountId }
        : {}),
      ...(params.facebookPageId !== undefined
        ? { facebookPageId: params.facebookPageId }
        : {}),
      ...(params.facebookPageName !== undefined
        ? { facebookPageName: params.facebookPageName }
        : {}),
      encryptedAccessToken: accessBundle.ciphertext,
      accessTokenIv: accessBundle.iv,
      accessTokenTag: accessBundle.tag,
      ...(refreshBundle
        ? {
            encryptedRefreshToken: refreshBundle.ciphertext,
            refreshTokenIv: refreshBundle.iv,
            refreshTokenTag: refreshBundle.tag,
          }
        : {}),
      tokenExpiresAt: params.expiresAt ?? null,
      connectedById: params.userId,
      lastSyncError: '',
    },
    create: {
      workspaceId: params.workspaceId,
      platform: params.platform,
      accountName: params.accountName,
      externalAccountId: params.externalAccountId,
      managerAccountId: params.managerAccountId ?? null,
      facebookPageId: params.facebookPageId ?? null,
      facebookPageName: params.facebookPageName ?? null,
      status: 'CONNECTED',
      oauthScope: params.oauthScope,
      appReviewTier: params.appReviewTier ?? 'STANDARD',
      encryptedAccessToken: accessBundle.ciphertext,
      accessTokenIv: accessBundle.iv,
      accessTokenTag: accessBundle.tag,
      encryptedRefreshToken: refreshBundle?.ciphertext ?? '',
      refreshTokenIv: refreshBundle?.iv ?? '',
      refreshTokenTag: refreshBundle?.tag ?? '',
      tokenExpiresAt: params.expiresAt ?? null,
      connectedById: params.userId,
    },
    select: { id: true, accountName: true, externalAccountId: true },
  });
}

export async function updatePlatformSubAccountService(
  user: AuthUser,
  context: MarketingPortalContextDTO,
  input: {
    platformAccountId: string;
    externalAccountId?: string;
    accountName?: string;
    facebookPageId?: string | null;
    facebookPageName?: string | null;
    managerAccountId?: string | null;
  }
) {
  try {
    const existing = await prisma.marketingPlatformAccount.findFirst({
      where: {
        id: input.platformAccountId,
        workspaceId: context.workspaceId,
      },
      select: { id: true, platform: true, accountName: true },
    });
    if (!existing) {
      return { ok: false as const, error: 'Platform account not found in workspace.' };
    }

    await prisma.marketingPlatformAccount.update({
      where: { id: existing.id },
      data: {
        ...(input.externalAccountId !== undefined && {
          externalAccountId: input.externalAccountId.trim(),
        }),
        ...(input.accountName !== undefined && {
          accountName: input.accountName.trim(),
        }),
        ...(input.facebookPageId !== undefined && {
          facebookPageId: input.facebookPageId,
        }),
        ...(input.facebookPageName !== undefined && {
          facebookPageName: input.facebookPageName,
        }),
        ...(input.managerAccountId !== undefined && {
          managerAccountId: input.managerAccountId,
        }),
      },
    });

    await runAfterResponseSafely('marketing:account:update', async () => {
      await recordAuditLog({
        actor: user,
        action: 'MARKETING_PLATFORM_ACCOUNT_UPDATED',
        targetType: 'MARKETING_PLATFORM_ACCOUNT',
        targetId: existing.id,
        targetLabel: input.accountName || existing.accountName,
        metadata: { workspaceId: context.workspaceId, platform: existing.platform },
      });
    });

    return { ok: true as const };
  } catch (err) {
    if (isMarketingTableMissingError(err)) {
      return {
        ok: false as const,
        error: 'Marketing database tables await schema synchronization approval.',
      };
    }
    throw err;
  }
}

interface NormalizedSyncMetricRow {
  externalCampaignId: string;
  campaignName: string;
  status: NonNullable<Prisma.MarketingCampaignCreateManyInput['status']>;
  metricDate: string;
  impressions: number;
  reach: number;
  clicks: number;
  spendPaise: number;
  leadsCount: number;
  conversionsCount: number;
  revenuePaise: number;
  adExternalId: string;
  adName: string;
}

async function persistPlatformSyncRowsBatch(params: {
  workspaceId: string;
  platform: 'GOOGLE_ADS' | 'META_ADS';
  platformAccountId: string;
  dateFrom: string;
  userId: string;
  sourceType: 'GOOGLE_ADS_API' | 'META_MARKETING_API';
  rows: NormalizedSyncMetricRow[];
}): Promise<{ campaignsSynced: number; metricsUpserted: number }> {
  if (params.rows.length === 0) {
    return { campaignsSynced: 0, metricsUpserted: 0 };
  }

  const uniqueExtIds = Array.from(
    new Set(params.rows.map((r) => r.externalCampaignId))
  );
  const existingCampaigns = await prisma.marketingCampaign.findMany({
    where: {
      workspaceId: params.workspaceId,
      platform: params.platform,
      externalCampaignId: { in: uniqueExtIds },
    },
    select: { id: true, externalCampaignId: true },
  });

  const campaignIdByExtId = new Map<string, string>();
  for (const c of existingCampaigns) {
    if (c.externalCampaignId) {
      campaignIdByExtId.set(c.externalCampaignId, c.id);
    }
  }

  const missingByExtId = new Map<string, NormalizedSyncMetricRow>();
  for (const row of params.rows) {
    if (
      !campaignIdByExtId.has(row.externalCampaignId) &&
      !missingByExtId.has(row.externalCampaignId)
    ) {
      missingByExtId.set(row.externalCampaignId, row);
    }
  }

  if (missingByExtId.size > 0) {
    const codePrefix = params.platform === 'GOOGLE_ADS' ? 'GADS' : 'META';
    const utmSource = params.platform === 'GOOGLE_ADS' ? 'google' : 'meta';
    const utmMedium = params.platform === 'GOOGLE_ADS' ? 'cpc' : 'paid_social';

    const created = await prisma.marketingCampaign.createManyAndReturn({
      data: Array.from(missingByExtId.values()).map((row) => ({
        workspaceId: params.workspaceId,
        code: `${codePrefix}-${row.externalCampaignId.slice(-6)}`,
        name: row.campaignName,
        platform: params.platform,
        status: row.status,
        externalCampaignId: row.externalCampaignId,
        platformAccountId: params.platformAccountId,
        startDate: params.dateFrom,
        utmSource,
        utmMedium,
        utmCampaign: row.campaignName.toLowerCase().replace(/\s+/g, '_'),
        createdById: params.userId,
      })),
      skipDuplicates: true,
      select: { id: true, externalCampaignId: true },
    });

    for (const c of created) {
      if (c.externalCampaignId) {
        campaignIdByExtId.set(c.externalCampaignId, c.id);
      }
    }

    if (created.length < missingByExtId.size) {
      const refetched = await prisma.marketingCampaign.findMany({
        where: {
          workspaceId: params.workspaceId,
          platform: params.platform,
          externalCampaignId: { in: Array.from(missingByExtId.keys()) },
        },
        select: { id: true, externalCampaignId: true },
      });
      for (const c of refetched) {
        if (c.externalCampaignId) {
          campaignIdByExtId.set(c.externalCampaignId, c.id);
        }
      }
    }
  }

  // Last-write-wins dedup matching sequential upsert behavior
  const dedupedMetrics = new Map<
    string,
    {
      campaignId: string;
      metricDate: string;
      adExternalId: string;
      row: NormalizedSyncMetricRow;
    }
  >();
  for (const row of params.rows) {
    const campaignId = campaignIdByExtId.get(row.externalCampaignId);
    if (!campaignId) continue;
    const key = `${campaignId}::${row.metricDate}::${row.adExternalId}`;
    dedupedMetrics.set(key, {
      campaignId,
      metricDate: row.metricDate,
      adExternalId: row.adExternalId,
      row,
    });
  }

  const seenCampaignIds = new Set(
    Array.from(dedupedMetrics.values()).map((m) => m.campaignId)
  );
  const uniqueDates = Array.from(
    new Set(Array.from(dedupedMetrics.values()).map((m) => m.metricDate))
  );

  const existingMetrics =
    seenCampaignIds.size > 0 && uniqueDates.length > 0
      ? await prisma.marketingCampaignMetric.findMany({
          where: {
            workspaceId: params.workspaceId,
            campaignId: { in: Array.from(seenCampaignIds) },
            metricDate: { in: uniqueDates },
            sourceType: params.sourceType,
          },
          select: {
            id: true,
            campaignId: true,
            metricDate: true,
            adExternalId: true,
          },
        })
      : [];

  const existingIdByKey = new Map(
    existingMetrics.map((m) => [
      `${m.campaignId}::${m.metricDate}::${m.adExternalId}`,
      m.id,
    ])
  );

  const toCreate: Array<{
    workspaceId: string;
    campaignId: string;
    platformAccountId: string;
    metricDate: string;
    impressions: number;
    reach: number;
    clicks: number;
    spendAmount: string;
    leadsCount: number;
    conversionsCount: number;
    revenueAmount: string;
    sourceType: string;
    adExternalId: string;
    adName: string;
  }> = [];
  const toUpdate: Array<{
    id: string;
    row: NormalizedSyncMetricRow;
  }> = [];

  for (const [key, item] of dedupedMetrics.entries()) {
    const existingId = existingIdByKey.get(key);
    if (existingId) {
      toUpdate.push({ id: existingId, row: item.row });
    } else {
      toCreate.push({
        workspaceId: params.workspaceId,
        campaignId: item.campaignId,
        platformAccountId: params.platformAccountId,
        metricDate: item.metricDate,
        impressions: item.row.impressions,
        reach: item.row.reach,
        clicks: item.row.clicks,
        spendAmount: paiseToDecimalString(item.row.spendPaise),
        leadsCount: item.row.leadsCount,
        conversionsCount: item.row.conversionsCount,
        revenueAmount: paiseToDecimalString(item.row.revenuePaise),
        sourceType: params.sourceType,
        adExternalId: item.adExternalId,
        adName: item.row.adName,
      });
    }
  }

  if (toCreate.length > 0) {
    await prisma.marketingCampaignMetric.createMany({
      data: toCreate,
      skipDuplicates: true,
    });
  }

  for (let i = 0; i < toUpdate.length; i += 25) {
    const chunk = toUpdate.slice(i, i + 25);
    await prisma.$transaction(
      chunk.map((item) =>
        prisma.marketingCampaignMetric.update({
          where: { id: item.id },
          data: {
            impressions: item.row.impressions,
            reach: item.row.reach,
            clicks: item.row.clicks,
            spendAmount: paiseToDecimalString(item.row.spendPaise),
            leadsCount: item.row.leadsCount,
            conversionsCount: item.row.conversionsCount,
            revenueAmount: paiseToDecimalString(item.row.revenuePaise),
            adName: item.row.adName,
            platformAccountId: params.platformAccountId,
          },
        })
      )
    );
  }

  return {
    campaignsSynced: seenCampaignIds.size,
    metricsUpserted: params.rows.length,
  };
}

export async function triggerManualPlatformSyncService(
  user: AuthUser,
  context: MarketingPortalContextDTO,
  input: {
    platform: 'GOOGLE_ADS' | 'META_ADS';
    platformAccountId: string;
    dateFrom: string;
    dateTo: string;
    idempotencyKey?: string;
  },
  deps?: {
    googleTransport?: GoogleAdsApiTransport;
    metaTransport?: MetaApiTransport;
    env?: Record<string, string | undefined>;
  }
) {
  const env = deps?.env ?? process.env;
  const computedIdempKey =
    input.idempotencyKey ||
    createHash('sha256')
      .update(
        `${context.workspaceId}:${input.platform}:${input.platformAccountId}:${input.dateFrom}:${input.dateTo}`
      )
      .digest('hex')
      .slice(0, 32);

  let syncLogId: string | null = null;
  try {
    const existingSync = await prisma.marketingSyncLog.findUnique({
      where: {
        workspaceId_idempotencyKey: {
          workspaceId: context.workspaceId,
          idempotencyKey: computedIdempKey,
        },
      },
      select: { id: true, status: true, campaignsSynced: true, metricsUpserted: true },
    });

    if (
      existingSync &&
      (existingSync.status === 'COMPLETED' || existingSync.status === 'RUNNING')
    ) {
      return {
        ok: true as const,
        deduplicated: true,
        campaignsSynced: existingSync.campaignsSynced,
        metricsUpserted: existingSync.metricsUpserted,
      };
    }

    const tokenBundle = await findMarketingAccountTokenBundle(
      context.workspaceId,
      input.platformAccountId
    );
    if (!tokenBundle || tokenBundle.platform !== input.platform) {
      return {
        ok: false as const,
        error: 'Authorized platform account not found in this workspace.',
      };
    }
    if (tokenBundle.status !== 'CONNECTED' || !tokenBundle.encryptedAccessToken) {
      return {
        ok: false as const,
        error:
          'Account authorization is pending. Complete OAuth connection before triggering synchronization.',
      };
    }

    let accessToken = decryptMarketingOAuthToken(
      {
        ciphertext: tokenBundle.encryptedAccessToken,
        iv: tokenBundle.accessTokenIv,
        tag: tokenBundle.accessTokenTag,
      },
      context.workspaceId,
      input.platform,
      env
    );

    if (existingSync) {
      if (existingSync.status === 'COMPLETED' || existingSync.status === 'RUNNING') {
        return {
          ok: true as const,
          deduplicated: true,
          campaignsSynced: existingSync.campaignsSynced,
          metricsUpserted: existingSync.metricsUpserted,
        };
      }

      if (existingSync.status === 'FAILED') {
        const claimed = await prisma.marketingSyncLog.updateMany({
          where: {
            id: existingSync.id,
            workspaceId: context.workspaceId,
            status: 'FAILED',
          },
          data: {
            status: 'RUNNING',
            errorSummary: '',
            campaignsSynced: 0,
            metricsUpserted: 0,
            adsSynced: 0,
            startedAt: new Date(),
            completedAt: null,
            triggeredById: user.id,
          },
        });
        if (claimed.count === 0) {
          return {
            ok: true as const,
            deduplicated: true,
            campaignsSynced: existingSync.campaignsSynced,
            metricsUpserted: existingSync.metricsUpserted,
          };
        }
        syncLogId = existingSync.id;
      }
    }

    if (!syncLogId) {
      const syncLog = await prisma.marketingSyncLog.create({
        data: {
          workspaceId: context.workspaceId,
          platformAccountId: tokenBundle.id,
          platform: input.platform,
          syncType: 'MANUAL_SYNC',
          status: 'RUNNING',
          idempotencyKey: computedIdempKey,
          triggeredById: user.id,
        },
        select: { id: true },
      });
      syncLogId = syncLog.id;
    }

    let campaignsSynced = 0;
    let metricsUpserted = 0;
    let adsSynced = 0;
    let rateLimitInfoJson = '{}';

    if (input.platform === 'GOOGLE_ADS') {
      if (
        tokenBundle.tokenExpiresAt &&
        tokenBundle.tokenExpiresAt.getTime() < Date.now() + 60_000 &&
        tokenBundle.encryptedRefreshToken
      ) {
        const refreshed = await refreshGoogleAdsAccessToken({
          encryptedRefreshToken: tokenBundle.encryptedRefreshToken,
          refreshTokenIv: tokenBundle.refreshTokenIv,
          refreshTokenTag: tokenBundle.refreshTokenTag,
          workspaceId: context.workspaceId,
          env,
          transport: deps?.googleTransport,
        });
        if (!refreshed.ok) {
          await prisma.marketingSyncLog.update({
            where: { id: syncLogId },
            data: {
              status: 'FAILED',
              errorSummary: refreshed.error,
              completedAt: new Date(),
            },
          });
          return { ok: false as const, error: refreshed.error };
        }
        accessToken = refreshed.accessToken;
        await prisma.marketingPlatformAccount.update({
          where: { id: tokenBundle.id },
          data: {
            encryptedAccessToken: refreshed.encryptedBundle.ciphertext,
            accessTokenIv: refreshed.encryptedBundle.iv,
            accessTokenTag: refreshed.encryptedBundle.tag,
            tokenExpiresAt: refreshed.expiresAt,
          },
        });
      }

      const apiRes = await fetchGoogleAdsCampaignMetrics({
        accessToken,
        customerId: tokenBundle.externalAccountId,
        managerCustomerId: tokenBundle.managerAccountId,
        dateFrom: input.dateFrom,
        dateTo: input.dateTo,
        env,
        transport: deps?.googleTransport,
      });

      if (!apiRes.ok) {
        await Promise.all([
          prisma.marketingSyncLog.update({
            where: { id: syncLogId },
            data: {
              status: 'FAILED',
              errorSummary: apiRes.error,
              completedAt: new Date(),
            },
          }),
          prisma.marketingPlatformAccount.update({
            where: { id: tokenBundle.id },
            data: {
              lastSyncedAt: new Date(),
              lastSyncStatus: 'FAILED',
              lastSyncError: apiRes.error,
            },
          }),
        ]);
        return { ok: false as const, error: apiRes.error };
      }

      const persisted = await persistPlatformSyncRowsBatch({
        workspaceId: context.workspaceId,
        platform: 'GOOGLE_ADS',
        platformAccountId: tokenBundle.id,
        dateFrom: input.dateFrom,
        userId: user.id,
        sourceType: 'GOOGLE_ADS_API',
        rows: apiRes.rows.map((row) => ({
          externalCampaignId: row.externalCampaignId,
          campaignName: row.campaignName,
          status: row.status,
          metricDate: row.metricDate,
          impressions: row.impressions,
          reach: 0,
          clicks: row.clicks,
          spendPaise: row.spendPaise,
          leadsCount: row.conversionsCount,
          conversionsCount: row.conversionsCount,
          revenuePaise: row.revenuePaise,
          adExternalId: 'CAMPAIGN_AGGREGATE',
          adName: '',
        })),
      });
      campaignsSynced = persisted.campaignsSynced;
      metricsUpserted = persisted.metricsUpserted;
    } else {
      const metaRes = await fetchMetaCampaignInsights({
        accessToken,
        adAccountId: tokenBundle.externalAccountId,
        dateFrom: input.dateFrom,
        dateTo: input.dateTo,
        transport: deps?.metaTransport,
      });

      if (!metaRes.ok) {
        await Promise.all([
          prisma.marketingSyncLog.update({
            where: { id: syncLogId },
            data: {
              status: 'FAILED',
              errorSummary: metaRes.error,
              completedAt: new Date(),
            },
          }),
          prisma.marketingPlatformAccount.update({
            where: { id: tokenBundle.id },
            data: {
              lastSyncedAt: new Date(),
              lastSyncStatus: 'FAILED',
              lastSyncError: metaRes.error,
            },
          }),
        ]);
        return { ok: false as const, error: metaRes.error };
      }

      rateLimitInfoJson = metaRes.rateLimitHeader;
      const seenAdIds = new Set(metaRes.rows.map((r) => r.adExternalId));
      const persisted = await persistPlatformSyncRowsBatch({
        workspaceId: context.workspaceId,
        platform: 'META_ADS',
        platformAccountId: tokenBundle.id,
        dateFrom: input.dateFrom,
        userId: user.id,
        sourceType: 'META_MARKETING_API',
        rows: metaRes.rows.map((row) => ({
          externalCampaignId: row.externalCampaignId,
          campaignName: row.campaignName,
          status: row.status,
          metricDate: row.metricDate,
          impressions: row.impressions,
          reach: row.reach,
          clicks: row.clicks,
          spendPaise: row.spendPaise,
          leadsCount: row.leadsCount,
          conversionsCount: row.conversionsCount,
          revenuePaise: row.revenuePaise,
          adExternalId: row.adExternalId,
          adName: row.adName,
        })),
      });
      campaignsSynced = persisted.campaignsSynced;
      metricsUpserted = persisted.metricsUpserted;
      adsSynced = seenAdIds.size;
    }

    await Promise.all([
      prisma.marketingSyncLog.update({
        where: { id: syncLogId },
        data: {
          status: 'COMPLETED',
          campaignsSynced,
          metricsUpserted,
          adsSynced,
          rateLimitInfoJson,
          completedAt: new Date(),
        },
      }),
      prisma.marketingPlatformAccount.update({
        where: { id: tokenBundle.id },
        data: {
          lastSyncedAt: new Date(),
          lastSyncStatus: 'COMPLETED',
          lastSyncError: '',
        },
      }),
    ]);

    await runAfterResponseSafely('marketing:sync:complete', async () => {
      await recordAuditLog({
        actor: user,
        action: 'MARKETING_PLATFORM_SYNC_COMPLETED',
        targetType: 'MARKETING_PLATFORM_ACCOUNT',
        targetId: tokenBundle.id,
        targetLabel: tokenBundle.accountName,
        metadata: {
          workspaceId: context.workspaceId,
          platform: input.platform,
          campaignsSynced,
          metricsUpserted,
        },
      });
    });

    return {
      ok: true as const,
      deduplicated: false,
      campaignsSynced,
      metricsUpserted,
    };
  } catch (err) {
    if (syncLogId && !isMarketingTableMissingError(err)) {
      await prisma.marketingSyncLog
        .update({
          where: { id: syncLogId },
          data: {
            status: 'FAILED',
            errorSummary:
              err instanceof Error ? err.message.slice(0, 500) : 'Sync failed',
            completedAt: new Date(),
          },
        })
        .catch(() => undefined);
    }
    if (isMarketingTableMissingError(err)) {
      return {
        ok: false as const,
        error: 'Marketing database tables await schema synchronization approval.',
      };
    }
    throw err;
  }
}

export function disconnectMarketingAccountNotice(platform: MarketingPlatformType) {
  return `Disconnected ${platform} account.`;
}
