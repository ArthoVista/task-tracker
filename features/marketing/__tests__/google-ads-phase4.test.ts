import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  clearPhase4Cache,
  fetchGoogleAdsPhase4Data,
} from '../lib/google-ads/phase4-conversion-intelligence';
import {
  aggregateLeadAttribution,
  buildConversionActionsCsv,
  buildConversionReportCsv,
  buildExecutiveConversionReport,
  computeRoas,
  evaluateTrackingHealth,
  generatePhase4Insights,
} from '../lib/google-ads/phase4-engine';

describe('Google Ads Phase 4 — Conversion Intelligence Service', () => {
  it('fetches conversion actions, performance, campaign conversions, daily trend, readiness, and caches', async () => {
    clearPhase4Cache();
    let calls = 0;

    const fakeFetch: typeof fetch = async (_url, init) => {
      calls += 1;
      const q = String(JSON.parse(String(init?.body ?? '{}')).query ?? '');
      if (q.includes('FROM conversion_action')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                conversionAction: {
                  id: '9001',
                  name: 'Submit Lead Form',
                  category: 'SUBMIT_LEAD_FORM',
                  status: 'ENABLED',
                  countingType: 'ONE_PER_CLICK',
                  attributionModelSettings: { attributionModel: 'GOOGLE_SEARCH_ATTRIBUTION_DATA_DRIVEN' },
                  clickThroughLookbackWindowDays: 30,
                  primaryForGoal: true,
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (q.includes('segments.conversion_action')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                campaign: { id: '101', name: 'CGTMSE Leads' },
                segments: {
                  conversionAction: 'customers/9250868231/conversionActions/9001',
                  conversionActionName: 'Submit Lead Form',
                  conversionActionCategory: 'SUBMIT_LEAD_FORM',
                  device: 'MOBILE',
                },
                metrics: { conversions: 3, conversionsValue: 15000 },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (q.includes('FROM customer')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                segments: { date: '2026-12-20' },
                metrics: { costMicros: 500000000, clicks: 20, conversions: 3, conversionsValue: 15000 },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          results: [
            {
              campaign: { id: '101', name: 'CGTMSE Leads' },
              metrics: { impressions: 500, clicks: 20, costMicros: 500000000, conversions: 3, conversionsValue: 15000 },
            },
          ],
        }),
        { status: 200 }
      );
    };

    const first = await fetchGoogleAdsPhase4Data({
      workspaceId: 'ws_1',
      accountId: 'acc_1',
      accessToken: 'tok',
      customerId: '9250868231',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-21',
      env: {
        GOOGLE_ADS_API_VERSION: 'v26',
        MARKETING_ATTRIBUTION_WEBHOOK_SECRET: 'set',
        MARKETING_ATTRIBUTION_WORKSPACE_ID: 'ws_1',
      },
      fetchImpl: fakeFetch,
      attributionLeads: [
        {
          id: 'l1',
          campaignId: 'cmp_1',
          utmSource: 'google',
          utmMedium: 'cpc',
          utmCampaign: 'cgtmse',
          landingPage: 'https://arthovista.com/cgtmse',
          leadStage: 'QUALIFIED',
          attributedRevenuePaise: 500000,
          leadCreatedDate: '2026-12-20',
          hasCrmDeal: false,
        },
      ],
    });

    assert.equal(first.cached, false);
    assert.equal(first.conversionActions[0].name, 'Submit Lead Form');
    assert.equal(first.actionPerformance[0].conversionActionId, '9001');
    assert.equal(first.dailyTrend[0].conversions, 3);
    assert.equal(first.readiness.webhookSecretConfigured, true);
    assert.equal(first.readiness.matchedLeadsInRange, 1);
    assert.ok(first.readiness.missingSchemaFields.some((f) => f.includes('gclid')));

    const before = calls;
    const second = await fetchGoogleAdsPhase4Data({
      workspaceId: 'ws_1',
      accountId: 'acc_1',
      accessToken: 'tok',
      customerId: '9250868231',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-21',
      env: { GOOGLE_ADS_API_VERSION: 'v26' },
      fetchImpl: fakeFetch,
    });
    assert.equal(second.cached, true);
    assert.equal(calls, before);
  });
});

describe('Google Ads Phase 4 — Attribution Engine & CSV Safety', () => {
  it('computes ROAS honestly (null when value is zero) and evaluates tracking health', () => {
    assert.equal(computeRoas(0, 50000), null);
    assert.equal(computeRoas(1500, 50000), 3);

    const warnings = evaluateTrackingHealth({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-21',
      conversionActions: [
        {
          id: '1',
          name: 'Legacy Lead',
          category: 'DEFAULT',
          status: 'HIDDEN',
          countingType: 'ONE_PER_CLICK',
          attributionModel: null,
          clickThroughLookbackDays: 30,
          primaryForGoal: false,
        },
      ],
      actionPerformance: [],
      campaignConversions: [
        {
          campaignId: '101',
          campaignName: 'CGTMSE',
          clicks: 40,
          impressions: 800,
          spendPaise: 50000,
          conversions: 0,
          conversionValue: 0,
        },
      ],
      previousConversions: 6,
    });

    const kinds = new Set(warnings.map((w) => w.kind));
    assert.ok(kinds.has('CONFIG_ISSUE'));
    assert.ok(kinds.has('TRACKING_GAP'));
    assert.ok(kinds.has('PERFORMANCE_DROP'));

    // Also test distinguishing NO_CONVERSIONS when another campaign DOES convert
    const infoWarnings = evaluateTrackingHealth({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-21',
      conversionActions: [],
      actionPerformance: [],
      campaignConversions: [
        {
          campaignId: '1',
          campaignName: 'Converting',
          clicks: 20,
          impressions: 400,
          spendPaise: 20000,
          conversions: 2,
          conversionValue: 0,
        },
        {
          campaignId: '2',
          campaignName: 'Quiet',
          clicks: 16,
          impressions: 300,
          spendPaise: 15000,
          conversions: 0,
          conversionValue: 0,
        },
      ],
    });
    assert.ok(infoWarnings.some((w) => w.kind === 'NO_CONVERSIONS'));
  });

  it('aggregates CRM leads, generates report/insights, and escapes CSV formulas', () => {
    const leads = [
      {
        id: '1',
        campaignId: 'c1',
        utmSource: 'google',
        utmMedium: 'cpc',
        utmCampaign: 'cgtmse',
        landingPage: 'https://arthovista.com/cgtmse',
        leadStage: 'QUALIFIED',
        attributedRevenuePaise: 100000,
        leadCreatedDate: '2026-12-18',
        hasCrmDeal: false,
      },
      {
        id: '2',
        campaignId: null,
        utmSource: 'direct',
        utmMedium: 'none',
        utmCampaign: '',
        landingPage: 'https://arthovista.com/',
        leadStage: 'NEW',
        attributedRevenuePaise: 0,
        leadCreatedDate: '2026-12-19',
        hasCrmDeal: false,
      },
    ];

    const breakdown = aggregateLeadAttribution(leads);
    assert.equal(breakdown.totalLeads, 2);
    assert.equal(breakdown.matchedLeads, 1);
    assert.equal(breakdown.unmatchedLeads, 1);
    assert.equal(breakdown.qualifiedLeads, 1);

    const campaigns = [
      {
        campaignId: '101',
        campaignName: '=Injected',
        clicks: 20,
        impressions: 400,
        spendPaise: 50000,
        conversions: 0,
        conversionValue: 0,
      },
    ];
    const warnings = evaluateTrackingHealth({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-21',
      conversionActions: [],
      actionPerformance: [],
      campaignConversions: campaigns,
    });
    const insights = generatePhase4Insights({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-21',
      campaignConversions: campaigns,
      trackingWarnings: warnings,
      leads,
    });
    assert.ok(insights.some((i) => i.title.includes('lack CRM deal outcome')));

    const report = buildExecutiveConversionReport({
      campaignConversions: campaigns,
      trackingWarnings: warnings,
      leads,
    });
    assert.equal(report.totalConversionValue, null);
    assert.equal(report.roas, null);

    const csv = buildConversionReportCsv({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-21',
      report,
      campaigns,
    });
    assert.ok(csv.includes(`"'=Injected"`));

    const actionsCsv = buildConversionActionsCsv(
      [
        {
          id: '1',
          name: '+Action',
          category: 'DEFAULT',
          status: 'ENABLED',
          countingType: 'ONE_PER_CLICK',
          attributionModel: null,
          clickThroughLookbackDays: null,
          primaryForGoal: true,
        },
      ],
      []
    );
    assert.ok(actionsCsv.includes(`"'+Action"`));
  });

  it('enforces RBAC, workspace isolation, and no-store caching on Phase 4 API route', () => {
    const routePath = path.join(
      process.cwd(),
      'app/api/marketing/google-ads/phase4/route.ts'
    );
    const source = fs.readFileSync(routePath, 'utf8');
    assert.ok(source.includes("requireMarketingPermission('marketing.integrations.manage')"));
    assert.ok(source.includes('resolveAuthorizedGoogleAdsSession'));
    assert.ok(source.includes('workspaceId: context.workspaceId'));
    assert.ok(source.includes("'Cache-Control': 'no-store'"));
  });
});
