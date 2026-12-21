import { NextRequest, NextResponse } from 'next/server';
import { requireMarketingPermission } from '@/features/marketing/lib/authorization';
import { resolveAuthorizedGoogleAdsSession } from '@/features/marketing/lib/google-ads/auth-session';
import { fetchGoogleAdsOverviewSnapshot } from '@/features/marketing/lib/google-ads/overview';

/**
 * Read-only, workspace-scoped Google Ads Command Center overview endpoint.
 * Never returns OAuth tokens, secrets, or sensitive billing/payment credentials.
 */
export async function GET(request: NextRequest) {
  try {
    const { context } = await requireMarketingPermission('marketing.integrations.manage');
    const accountId = request.nextUrl.searchParams.get('accountId')?.trim() || '';
    if (!accountId) {
      return NextResponse.json(
        { ok: false, error: 'accountId query parameter is required.' },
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

    const snapshot = await fetchGoogleAdsOverviewSnapshot({
      accessToken: session.accessToken,
      customerId: session.customerId,
      managerCustomerId: session.managerCustomerId,
    });

    return NextResponse.json(
      { ok: true, data: snapshot },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message.slice(0, 220)
            : 'Unable to fetch Google Ads overview.',
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
