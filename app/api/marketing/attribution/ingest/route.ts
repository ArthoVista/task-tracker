import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { upsertAttributionSchema } from '@/features/marketing/schemas';
import { paiseToDecimalString } from '@/features/marketing/lib/formulas';
import { isMarketingTableMissingError } from '@/features/marketing/repositories/marketing.repository';
import { todayYmdLocal } from '@/lib/domain-helpers';

export async function POST(request: NextRequest) {
  const configuredSecret =
    process.env.MARKETING_ATTRIBUTION_WEBHOOK_SECRET?.trim() || '';
  if (!configuredSecret) {
    return NextResponse.json(
      {
        ok: false,
        error:
          'MARKETING_ATTRIBUTION_WEBHOOK_SECRET is not configured on the server.',
      },
      { status: 503 }
    );
  }

  const authHeader = request.headers.get('authorization')?.trim() || '';
  const expected = `Bearer ${configuredSecret}`;
  const a = Buffer.from(authHeader, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Invalid JSON request body.' },
      { status: 400 }
    );
  }

  const parsed = upsertAttributionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid attribution payload.',
      },
      { status: 400 }
    );
  }

  const workspaceId = process.env.MARKETING_ATTRIBUTION_WORKSPACE_ID?.trim() || '';
  if (!workspaceId) {
    return NextResponse.json(
      {
        ok: false,
        error:
          'MARKETING_ATTRIBUTION_WORKSPACE_ID is not configured on the server.',
      },
      { status: 503 }
    );
  }

  try {
    let campaignId: string | null = null;

    if (parsed.data.utmCampaign) {
      const matched = await prisma.marketingCampaign.findFirst({
        where: {
          workspaceId,
          OR: [
            { utmCampaign: parsed.data.utmCampaign },
            { code: parsed.data.utmCampaign.toUpperCase() },
          ],
        },
        select: { id: true },
      });
      campaignId = matched?.id ?? null;
    }

    const rowData = {
      workspaceId,
      campaignId,
      utmSource: parsed.data.utmSource,
      utmMedium: parsed.data.utmMedium,
      utmCampaign: parsed.data.utmCampaign,
      utmTerm: parsed.data.utmTerm,
      utmContent: parsed.data.utmContent,
      landingPage: parsed.data.landingPage,
      referrer: parsed.data.referrer,
      attributionModel: parsed.data.attributionModel,
      leadStage: parsed.data.leadStage,
      externalLeadId: parsed.data.externalLeadId ?? null,
      externalLeadName: parsed.data.externalLeadName,
      crmDealId: parsed.data.crmDealId ?? null,
      driveClientId: null,
      ownerId: null,
      attributedRevenue: paiseToDecimalString(
        Math.round(parsed.data.attributedRevenueAmount * 100)
      ),
      leadCreatedDate: parsed.data.leadCreatedDate ?? todayYmdLocal(),
    };

    const record = rowData.externalLeadId
      ? await prisma.marketingAttribution.upsert({
          where: {
            workspaceId_externalLeadId_attributionModel: {
              workspaceId,
              externalLeadId: rowData.externalLeadId,
              attributionModel: rowData.attributionModel,
            },
          },
          update: rowData,
          create: rowData,
          select: { id: true, campaignId: true },
        })
      : await prisma.marketingAttribution.create({
          data: rowData,
          select: { id: true, campaignId: true },
        });

    return NextResponse.json({ ok: true, data: record });
  } catch (err) {
    if (isMarketingTableMissingError(err)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Marketing database tables await schema synchronization approval.',
        },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { ok: false, error: 'Failed to ingest attribution record.' },
      { status: 500 }
    );
  }
}
