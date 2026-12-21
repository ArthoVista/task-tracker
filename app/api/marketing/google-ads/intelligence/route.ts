import { NextRequest, NextResponse } from 'next/server';
import { requireMarketingPermission } from '@/features/marketing/lib/authorization';
import { resolveAuthorizedGoogleAdsSession } from '@/features/marketing/lib/google-ads/auth-session';
import {
  fetchGoogleAdsIntelligence,
  normalizeCampaignIdFilter,
  validateDateRangeInput,
} from '@/features/marketing/lib/google-ads/intelligence';

/**
 * Read-only, workspace-scoped Google Ads Phase 2 Intelligence endpoint.
 * Serves device segmentation, geographic view, ad performance, quality score,
 * ad groups, and campaign-level breakdowns.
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

    const intelligence = await fetchGoogleAdsIntelligence({
      workspaceId: context.workspaceId,
      accountId: session.accountId,
      accessToken: session.accessToken,
      customerId: session.customerId,
      managerCustomerId: session.managerCustomerId,
      dateFrom: dateCheck.from,
      dateTo: dateCheck.to,
      campaignId,
      bypassCache: refresh,
    });

    return NextResponse.json(
      { ok: true, data: intelligence },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message.slice(0, 220)
            : 'Unable to fetch Google Ads intelligence.',
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
