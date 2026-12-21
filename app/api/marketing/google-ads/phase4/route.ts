import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireMarketingPermission } from '@/features/marketing/lib/authorization';
import { resolveAuthorizedGoogleAdsSession } from '@/features/marketing/lib/google-ads/auth-session';
import {
  normalizeCampaignIdFilter,
  validateDateRangeInput,
} from '@/features/marketing/lib/google-ads/intelligence';
import {
  fetchGoogleAdsPhase4Data,
  type Phase4AttributionLeadRowDTO,
} from '@/features/marketing/lib/google-ads/phase4-conversion-intelligence';
import { isMarketingTableMissingError } from '@/features/marketing/repositories/marketing.repository';

/**
 * Read-only, workspace-scoped Google Ads Phase 4 Conversion Intelligence & Attribution endpoint.
 * Always returns Cache-Control: no-store. Never exposes OAuth tokens or secrets.
 */
export async function GET(request: NextRequest) {
  try {
    const { context } = await requireMarketingPermission('marketing.integrations.manage');
    const sp = request.nextUrl.searchParams;
    const accountId = sp.get('accountId')?.trim() || '';
    const dateFrom = sp.get('dateFrom')?.trim() || '';
    const dateTo = sp.get('dateTo')?.trim() || '';
    const rawCampaignId = sp.get('campaignId')?.trim() || null;
    const refresh = sp.get('refresh') === '1';

    if (!accountId) {
      return NextResponse.json(
        { ok: false, error: 'accountId query parameter is required.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const dateCheck = validateDateRangeInput(dateFrom, dateTo);
    if (!dateCheck.valid) {
      return NextResponse.json(
        { ok: false, error: 'Valid dateFrom and dateTo (YYYY-MM-DD) are required.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const campaignId = normalizeCampaignIdFilter(rawCampaignId);
    if (rawCampaignId && !campaignId) {
      return NextResponse.json(
        { ok: false, error: 'campaignId must be numeric.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const session = await resolveAuthorizedGoogleAdsSession({
      workspaceId: context.workspaceId,
      accountId,
    });
    if (!session.ok) {
      return NextResponse.json(
        { ok: false, error: session.error },
        { status: session.status, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    let attributionLeads: Phase4AttributionLeadRowDTO[] = [];
    let crmAttributionError: string | null = null;
    try {
      const rows = await prisma.marketingAttribution.findMany({
        where: {
          workspaceId: context.workspaceId,
          leadCreatedDate: { gte: dateCheck.from, lte: dateCheck.to },
        },
        select: {
          id: true,
          campaignId: true,
          utmSource: true,
          utmMedium: true,
          utmCampaign: true,
          landingPage: true,
          leadStage: true,
          attributedRevenue: true,
          leadCreatedDate: true,
          crmDealId: true,
        },
        orderBy: { leadCreatedDate: 'desc' },
        take: 250,
      });

      attributionLeads = rows.map((r) => ({
        id: r.id,
        campaignId: r.campaignId,
        utmSource: r.utmSource,
        utmMedium: r.utmMedium,
        utmCampaign: r.utmCampaign,
        landingPage: r.landingPage,
        leadStage: r.leadStage,
        attributedRevenuePaise: Math.round(Number(r.attributedRevenue ?? 0) * 100),
        leadCreatedDate: r.leadCreatedDate,
        hasCrmDeal: Boolean(r.crmDealId),
      }));
    } catch (err) {
      crmAttributionError = isMarketingTableMissingError(err)
        ? 'MarketingAttribution table awaits schema synchronization approval.'
        : 'Unable to query workspace CRM attribution records.';
    }

    const data = await fetchGoogleAdsPhase4Data({
      workspaceId: context.workspaceId,
      accountId: session.accountId,
      accessToken: session.accessToken,
      customerId: session.customerId,
      managerCustomerId: session.managerCustomerId,
      dateFrom: dateCheck.from,
      dateTo: dateCheck.to,
      campaignId,
      bypassCache: refresh,
      attributionLeads,
      crmAttributionError,
    });

    return NextResponse.json(
      { ok: true, data },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message.slice(0, 220)
            : 'Unable to fetch Phase 4 conversion intelligence.',
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
