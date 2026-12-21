import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildUnifiedMarketingCsv,
  buildUnifiedMarketingSummary,
  deduplicateLeads,
  matchLeadToCampaign,
  type UnifiedCampaignInputDTO,
  type UnifiedLeadRecordDTO,
} from '../lib/google-ads/phase5-unified-engine';

const CAMPAIGNS: UnifiedCampaignInputDTO[] = [
  {
    id: 'cmp_1',
    code: 'CGTMSE-IND',
    name: 'Search | CGTMSE | India',
    externalCampaignId: '9250868231',
    utmCampaign: 'cgtmse_india_leads',
    status: 'ACTIVE',
    impressions: 1000,
    clicks: 50,
    spendPaise: 100000,
    googleAdsConversions: 5,
  },
  {
    id: 'cmp_2',
    code: 'MSME-A',
    name: 'MSME Loan Campaign A',
    externalCampaignId: '2000000001',
    utmCampaign: 'dup_utm',
    status: 'ACTIVE',
    impressions: 500,
    clicks: 20,
    spendPaise: 80000,
    googleAdsConversions: 1,
  },
  {
    id: 'cmp_3',
    code: 'MSME-B',
    name: 'MSME Loan Campaign B',
    externalCampaignId: '2000000002',
    utmCampaign: 'dup_utm',
    status: 'ACTIVE',
    impressions: 200,
    clicks: 10,
    spendPaise: 40000,
    googleAdsConversions: 0,
  },
];

function makeLead(overrides: Partial<UnifiedLeadRecordDTO>): UnifiedLeadRecordDTO {
  return {
    id: 'lead_1',
    workspaceId: 'ws_1',
    campaignId: null,
    utmSource: 'google',
    utmMedium: 'cpc',
    utmCampaign: '',
    utmTerm: '',
    utmContent: '',
    landingPage: 'https://arthovista.com/cgtmse',
    referrer: '',
    attributionModel: 'LAST_TOUCH',
    leadStage: 'NEW',
    externalLeadId: null,
    crmDealId: null,
    attributedRevenuePaise: 0,
    leadCreatedDate: '2026-12-20',
    ...overrides,
  };
}

describe('Google Ads Phase 5 — Unified Marketing Engine', () => {
  it('deduplicates duplicate leads by workspace + externalLeadId + model', () => {
    const { unique, duplicatesRemoved } = deduplicateLeads([
      makeLead({ id: '1', externalLeadId: 'ext_100' }),
      makeLead({ id: '2', externalLeadId: 'ext_100' }),
      makeLead({ id: '3', externalLeadId: 'ext_101' }),
    ]);
    assert.equal(unique.length, 2);
    assert.equal(duplicatesRemoved, 1);
  });

  it('matches deterministically and flags ambiguous/unmatched separately without fuzzy matching', () => {
    const direct = matchLeadToCampaign(makeLead({ id: '1', campaignId: 'cmp_1' }), CAMPAIGNS);
    assert.equal(direct.status, 'MATCHED');
    assert.equal(direct.matchMethod, 'DIRECT_CAMPAIGN_ID');

    const byExtId = matchLeadToCampaign(makeLead({ id: '2', utmCampaign: '9250868231' }), CAMPAIGNS);
    assert.equal(byExtId.status, 'MATCHED');
    assert.equal(byExtId.matchMethod, 'EXTERNAL_CAMPAIGN_ID');

    const byUtm = matchLeadToCampaign(makeLead({ id: '3', utmCampaign: 'cgtmse_india_leads' }), CAMPAIGNS);
    assert.equal(byUtm.status, 'MATCHED');
    assert.equal(byUtm.matchMethod, 'EXACT_UTM_CAMPAIGN');

    const ambiguous = matchLeadToCampaign(makeLead({ id: '4', utmCampaign: 'dup_utm' }), CAMPAIGNS);
    assert.equal(ambiguous.status, 'AMBIGUOUS');
    assert.equal(ambiguous.matchedCampaignId, null);

    // Similar name must NOT fuzzy match
    const unmatched = matchLeadToCampaign(makeLead({ id: '5', utmCampaign: 'cgtmse_india_lead' }), CAMPAIGNS);
    assert.equal(unmatched.status, 'UNMATCHED');
    assert.equal(unmatched.matchedCampaignId, null);
  });

  it('builds unified funnel, keeps Ads conversions separate from CRM leads, and escapes CSVs', () => {
    const summary = buildUnifiedMarketingSummary({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-21',
      campaigns: [
        ...CAMPAIGNS,
        {
          id: 'cmp_inj',
          code: 'INJ',
          name: '=FormulaCampaign',
          externalCampaignId: null,
          utmCampaign: 'inj',
          status: 'ACTIVE',
          impressions: 0,
          clicks: 0,
          spendPaise: 5000,
          googleAdsConversions: 0,
        },
      ],
      leads: [
        makeLead({
          id: 'l1',
          externalLeadId: 'e1',
          utmCampaign: 'cgtmse_india_leads',
          leadStage: 'CONVERTED',
          crmDealId: 'deal_1',
          attributedRevenuePaise: 500000,
        }),
        makeLead({
          id: 'l2',
          externalLeadId: 'e1', // duplicate
          utmCampaign: 'cgtmse_india_leads',
        }),
        makeLead({
          id: 'l3',
          externalLeadId: 'e2',
          utmCampaign: 'dup_utm', // ambiguous
          leadStage: 'QUALIFIED',
        }),
        makeLead({
          id: 'l4',
          externalLeadId: 'e3',
          utmCampaign: '', // missing identifier -> unmatched
          leadStage: 'LOST',
        }),
      ],
      healthInput: {
        googleAdsStatus: 'CONNECTED',
        googleAdsVerifiedAt: '2026-12-21T08:00:00Z',
        attributionEndpointConfigured: true,
        attributionWorkspaceConfigured: true,
        lastSyncStatus: 'COMPLETED',
        lastSyncAt: '2026-12-21T08:00:00Z',
        lastSyncError: null,
      },
    });

    assert.equal(summary.totals.duplicateLeadsRemoved, 1);
    assert.equal(summary.totals.totalLeads, 3);
    assert.equal(summary.totals.matchedLeads, 1);
    assert.equal(summary.totals.ambiguousLeads, 1);
    assert.equal(summary.totals.unmatchedLeads, 1);
    assert.equal(summary.totals.qualifiedLeads, 2); // CONVERTED + QUALIFIED
    assert.equal(summary.totals.unqualifiedLeads, 1); // LOST
    assert.equal(summary.totals.dealsCreated, 1);
    assert.equal(summary.totals.googleAdsConversions, 6);
    assert.equal(summary.health.missingIdentifierCount, 1);
    assert.ok(summary.totals.roas !== null && summary.totals.roas > 0);
    assert.ok(summary.highSpendZeroLeadCampaigns.some((c) => c.campaignId === 'cmp_2'));

    const csv = buildUnifiedMarketingCsv(summary);
    assert.ok(csv.includes(`"'=FormulaCampaign"`));
  });

  it('enforces RBAC, workspace isolation, no-store, and zero GA4/GTM leakage in Phase 5 API route', () => {
    const routePath = path.join(
      process.cwd(),
      'app/api/marketing/google-ads/unified/route.ts'
    );
    const source = fs.readFileSync(routePath, 'utf8');
    assert.ok(source.includes("requireMarketingPermission('marketing.integrations.manage')"));
    assert.ok(source.includes('workspaceId: context.workspaceId'));
    assert.ok(source.includes("'Cache-Control': 'no-store'"));
    assert.equal(/gaClientId|GA4_|GTM_|gtag/i.test(source), false);
  });
});
