import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireMarketingPermission } from '@/features/marketing/lib/authorization';
import { validateDateRangeInput } from '@/features/marketing/lib/google-ads/intelligence';
import {
  buildUnifiedMarketingSummary,
  type UnifiedCampaignInputDTO,
  type UnifiedLeadRecordDTO,
} from '@/features/marketing/lib/google-ads/phase5-unified-engine';
import { isMarketingTableMissingError } from '@/features/marketing/repositories/marketing.repository';

/**
 * Read-only, workspace-scoped Phase 5 Unified Marketing Intelligence endpoint.
 * Connects Google Ads v26 synced DB metrics + Website/CRM MarketingAttribution rows.
 * Excludes GA4 and GTM entirely by scope. Always returns Cache-Control: no-store.
 */
export async function GET(request: NextRequest) {
  try {
    const { context } = await requireMarketingPermission('marketing.integrations.manage');
    const sp = request.nextUrl.searchParams;
    const dateFrom = sp.get('dateFrom')?.trim() || '';
    const dateTo = sp.get('dateTo')?.trim() || '';

    const dateCheck = validateDateRangeInput(dateFrom, dateTo);
    if (!dateCheck.valid) {
      return NextResponse.json(
        { ok: false, error: 'Valid dateFrom and dateTo (YYYY-MM-DD) are required.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const [campaignsRaw, metricsRaw, attributionRaw, accountsRaw, syncLogsRaw] =
      await Promise.all([
        prisma.marketingCampaign.findMany({
          where: {
            workspaceId: context.workspaceId,
            platform: 'GOOGLE_ADS',
          },
          select: {
            id: true,
            code: true,
            name: true,
            externalCampaignId: true,
            utmCampaign: true,
            status: true,
          },
        }),
        prisma.marketingCampaignMetric.findMany({
          where: {
            workspaceId: context.workspaceId,
            metricDate: { gte: dateCheck.from, lte: dateCheck.to },
          },
          select: {
            campaignId: true,
            impressions: true,
            clicks: true,
            spendAmount: true,
            conversionsCount: true,
          },
        }),
        prisma.marketingAttribution.findMany({
          where: {
            workspaceId: context.workspaceId,
            leadCreatedDate: { gte: dateCheck.from, lte: dateCheck.to },
          },
          select: {
            id: true,
            workspaceId: true,
            campaignId: true,
            utmSource: true,
            utmMedium: true,
            utmCampaign: true,
            utmTerm: true,
            utmContent: true,
            landingPage: true,
            referrer: true,
            attributionModel: true,
            leadStage: true,
            externalLeadId: true,
            crmDealId: true,
            attributedRevenue: true,
            leadCreatedDate: true,
          },
          orderBy: { leadCreatedDate: 'desc' },
          take: 500,
        }),
        prisma.marketingPlatformAccount.findMany({
          where: {
            workspaceId: context.workspaceId,
            platform: 'GOOGLE_ADS',
          },
          select: {
            status: true,
            lastSyncedAt: true,
          },
          take: 5,
        }),
        prisma.marketingSyncLog.findMany({
          where: {
            workspaceId: context.workspaceId,
          },
          select: {
            status: true,
            completedAt: true,
            startedAt: true,
            errorSummary: true,
          },
          orderBy: { startedAt: 'desc' },
          take: 1,
        }),
      ]);

    const metricAgg = new Map<
      string,
      { impressions: number; clicks: number; spendPaise: number; conversions: number }
    >();
    for (const m of metricsRaw) {
      const prev = metricAgg.get(m.campaignId) ?? {
        impressions: 0,
        clicks: 0,
        spendPaise: 0,
        conversions: 0,
      };
      prev.impressions += m.impressions;
      prev.clicks += m.clicks;
      prev.spendPaise += Math.round(Number(m.spendAmount ?? 0) * 100);
      prev.conversions += m.conversionsCount;
      metricAgg.set(m.campaignId, prev);
    }

    const campaigns: UnifiedCampaignInputDTO[] = campaignsRaw.map((c) => {
      const agg = metricAgg.get(c.id);
      return {
        id: c.id,
        code: c.code,
        name: c.name,
        externalCampaignId: c.externalCampaignId,
        utmCampaign: c.utmCampaign,
        status: c.status,
        impressions: agg?.impressions ?? 0,
        clicks: agg?.clicks ?? 0,
        spendPaise: agg?.spendPaise ?? 0,
        googleAdsConversions: agg?.conversions ?? 0,
      };
    });

    const leads: UnifiedLeadRecordDTO[] = attributionRaw.map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      campaignId: r.campaignId,
      utmSource: r.utmSource,
      utmMedium: r.utmMedium,
      utmCampaign: r.utmCampaign,
      utmTerm: r.utmTerm,
      utmContent: r.utmContent,
      landingPage: r.landingPage,
      referrer: r.referrer,
      attributionModel: r.attributionModel,
      leadStage: r.leadStage,
      externalLeadId: r.externalLeadId,
      crmDealId: r.crmDealId,
      attributedRevenuePaise: Math.round(Number(r.attributedRevenue ?? 0) * 100),
      leadCreatedDate: r.leadCreatedDate,
    }));

    const connectedAccount = accountsRaw.find((a) => a.status === 'CONNECTED');
    const latestSync = syncLogsRaw[0] ?? null;
    const googleAdsStatus = connectedAccount
      ? 'CONNECTED'
      : accountsRaw.length > 0
        ? 'DISCONNECTED'
        : 'PENDING';

    const summary = buildUnifiedMarketingSummary({
      dateFrom: dateCheck.from,
      dateTo: dateCheck.to,
      campaigns,
      leads,
      healthInput: {
        googleAdsStatus,
        googleAdsVerifiedAt: connectedAccount?.lastSyncedAt
          ? connectedAccount.lastSyncedAt.toISOString()
          : null,
        attributionEndpointConfigured: Boolean(
          process.env.MARKETING_ATTRIBUTION_WEBHOOK_SECRET?.trim()
        ),
        attributionWorkspaceConfigured: Boolean(
          process.env.MARKETING_ATTRIBUTION_WORKSPACE_ID?.trim()
        ),
        lastSyncStatus: latestSync?.status ?? null,
        lastSyncAt: (latestSync?.completedAt ?? latestSync?.startedAt)?.toISOString() ?? null,
        lastSyncError: latestSync?.errorSummary ?? null,
      },
    });

    return NextResponse.json(
      { ok: true, data: summary },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    if (isMarketingTableMissingError(err)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Marketing database tables await schema synchronization approval.',
        },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message.slice(0, 220)
            : 'Unable to build unified marketing intelligence.',
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
