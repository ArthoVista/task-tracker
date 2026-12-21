import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  clearIntelligenceCache,
  fetchGoogleAdsIntelligence,
  normalizeCampaignIdFilter,
  resolveCountryName,
  validateDateRangeInput,
} from '../lib/google-ads/intelligence';
import {
  buildAccountOverviewCsv,
  buildAdPerformanceCsv,
  buildDevicePerformanceCsv,
  buildGeographicPerformanceCsv,
  buildKeywordQualityCsv,
  generateGoogleAdsAlerts,
  generateOptimizationInsights,
} from '../lib/google-ads/insights-engine';
import type { MarketingCampaignDTO, MarketingSyncLogDTO } from '../types';

const SAMPLE_CAMPAIGN = {
  id: 'cmp_1',
  code: 'CMP-1',
  externalCampaignId: '111222333',
  name: 'Search | CGTMSE | India | Leads',
  status: 'ACTIVE',
  currency: 'INR',
  impressions: 1200,
  clicks: 10,
  actualSpendPaise: 150000,
  conversionsCount: 1,
} as MarketingCampaignDTO;

describe('Google Ads Phase 2 — Intelligence Service', () => {
  it('validates date range and campaignId filters safely', () => {
    assert.deepEqual(validateDateRangeInput('2026-12-01', '2026-12-21'), {
      valid: true,
      from: '2026-12-01',
      to: '2026-12-21',
    });
    assert.equal(validateDateRangeInput('2026-12-21', '2026-12-01').valid, false);
    assert.equal(validateDateRangeInput("2026-12-01' OR '1'='1", '2026-12-21').valid, false);

    assert.equal(normalizeCampaignIdFilter('9250868231'), '9250868231');
    assert.equal(normalizeCampaignIdFilter('123; DROP TABLE'), null);
    assert.equal(normalizeCampaignIdFilter(''), null);
  });

  it('resolves known geo criterion IDs and falls back honestly without inventing names', () => {
    assert.equal(resolveCountryName('2356'), 'India');
    assert.equal(resolveCountryName('2840'), 'United States');
    assert.equal(resolveCountryName('9999999'), 'Geo ID 9999999');
  });

  it('aggregates devices, parses ads/QS without fabricating missing fields, and caches cleanly', async () => {
    clearIntelligenceCache();
    let callCount = 0;

    const fakeFetch: typeof fetch = async (_url, init) => {
      callCount += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
      const q = body.query ?? '';

      if (q.includes('segments.device')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                segments: { device: 'MOBILE' },
                metrics: { impressions: 400, clicks: 20, costMicros: 50000000, conversions: 2 },
              },
              {
                segments: { device: 'MOBILE' },
                metrics: { impressions: 200, clicks: 10, costMicros: 25000000, conversions: 1 },
              },
              {
                segments: { device: 'DESKTOP' },
                metrics: { impressions: 100, clicks: 5, costMicros: 15000000, conversions: 0 },
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (q.includes('geographic_view')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                geographicView: { countryCriterionId: '2356', locationType: 'LOCATION_OF_PRESENCE' },
                campaign: { name: 'CGTMSE' },
                metrics: { impressions: 700, clicks: 35, costMicros: 90000000, conversions: 3 },
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (q.includes('FROM ad_group_ad')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                adGroupAd: {
                  status: 'ENABLED',
                  policySummary: { approvalStatus: 'APPROVED' },
                  ad: {
                    id: 'ad_101',
                    type: 'RESPONSIVE_SEARCH_AD',
                    finalUrls: ['https://arthovista.com'],
                    responsiveSearchAd: {
                      headlines: [{ text: 'CGTMSE Collateral-Free Loan' }],
                      descriptions: [{ text: 'Apply online with expert support.' }],
                    },
                  },
                },
                campaign: { id: '111', name: 'CGTMSE' },
                adGroup: { name: 'Core' },
                metrics: { impressions: 300, clicks: 15, ctr: 0.05, costMicros: 40000000, conversions: 1 },
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (q.includes('FROM keyword_view')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                adGroupCriterion: {
                  criterionId: 'kw_1',
                  status: 'ENABLED',
                  keyword: { text: 'cgtmse loan', matchType: 'PHRASE' },
                  qualityInfo: {
                    qualityScore: 4,
                    searchPredictedCtr: 'BELOW_AVERAGE',
                    creativeQualityScore: 'AVERAGE',
                    postClickQualityScore: 'UNKNOWN',
                  },
                },
                campaign: { id: '111', name: 'CGTMSE' },
                adGroup: { name: 'Core' },
                metrics: {
                  impressions: 200,
                  clicks: 12,
                  costMicros: 30000000,
                  conversions: 0,
                  searchImpressionShare: 0.42,
                },
              },
              {
                adGroupCriterion: {
                  criterionId: 'kw_2',
                  status: 'ENABLED',
                  keyword: { text: 'msme loan', matchType: 'BROAD' },
                  qualityInfo: {},
                },
                campaign: { id: '111', name: 'CGTMSE' },
                adGroup: { name: 'Core' },
                metrics: { impressions: 50, clicks: 2, costMicros: 5000000, conversions: 0 },
              },
            ],
          }),
          { status: 200 }
        );
      }

      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    };

    const first = await fetchGoogleAdsIntelligence({
      workspaceId: 'ws_1',
      accountId: 'acc_1',
      accessToken: 'test-token',
      customerId: '9250868231',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-16',
      env: { GOOGLE_ADS_API_VERSION: 'v26' },
      fetchImpl: fakeFetch,
    });

    assert.equal(first.cached, false);
    assert.equal(first.devices.length, 2);
    assert.equal(first.devices[0].device, 'MOBILE');
    assert.equal(first.devices[0].impressions, 600);
    assert.equal(first.devices[0].spendPaise, 7500);
    assert.equal(first.locations[0].countryName, 'India');
    assert.equal(first.ads[0].headlines[0], 'CGTMSE Collateral-Free Loan');
    assert.equal(first.keywords[0].qualityScore, 4);
    assert.equal(first.keywords[0].landingPageExperience, null); // UNKNOWN -> null
    assert.equal(first.keywords[1].qualityScore, null);
    assert.equal(first.keywords[1].searchImpressionShare, null);

    const callsAfterFirst = callCount;
    const second = await fetchGoogleAdsIntelligence({
      workspaceId: 'ws_1',
      accountId: 'acc_1',
      accessToken: 'test-token',
      customerId: '9250868231',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-16',
      env: { GOOGLE_ADS_API_VERSION: 'v26' },
      fetchImpl: fakeFetch,
    });
    assert.equal(second.cached, true);
    assert.equal(callCount, callsAfterFirst);
  });
});

describe('Google Ads Phase 2 — Insights, Alerts & CSV Exports', () => {
  it('generates advisory optimization insights and deduplicated alerts across categories', () => {
    const failedLog = {
      id: 'log_fail_1',
      syncType: 'MANUAL_SYNC',
      status: 'FAILED',
      errorSummary: 'Transient error',
      startedAt: '2026-12-21T07:00:00Z',
    } as MarketingSyncLogDTO;

    const input = {
      customerId: '9250868231',
      isConnected: false,
      dateFrom: '2026-12-10',
      dateTo: '2026-12-16',
      currentPeriod: { spendPaise: 200000, impressions: 1500, clicks: 40, conversions: 2 },
      previousPeriod: { spendPaise: 100000, impressions: 1500, clicks: 40, conversions: 6 },
      campaigns: [SAMPLE_CAMPAIGN],
      keywords: [
        {
          criterionId: 'kw_1',
          text: 'cgtmse loan',
          matchType: 'PHRASE',
          status: 'ENABLED',
          campaignId: '111',
          campaignName: 'CGTMSE',
          adGroupName: 'Core',
          qualityScore: 3,
          expectedCtr: 'BELOW_AVERAGE',
          adRelevance: 'AVERAGE',
          landingPageExperience: 'BELOW_AVERAGE',
          searchImpressionShare: 0.35,
          impressions: 250,
          clicks: 15,
          spendPaise: 45000,
          conversions: 0,
        },
      ],
      dailyBudgets: [{ campaignId: '111222333', campaignName: SAMPLE_CAMPAIGN.name, dailyBudgetPaise: 20000 }],
      recordedDays: 7,
      syncLogs: [failedLog],
    };

    const insights = generateOptimizationInsights(input);
    assert.ok(insights.length >= 4);
    assert.ok(insights.some((i) => i.title.includes('Spend increased')));
    assert.ok(insights.some((i) => i.title.includes('Low CTR')));
    assert.ok(insights.some((i) => i.title.includes('spending without conversions')));
    assert.ok(insights.some((i) => i.title.includes('Low Quality Score')));

    const alerts = generateGoogleAdsAlerts(input);
    const categories = new Set(alerts.map((a) => a.category));
    assert.ok(categories.has('OAUTH_ISSUE'));
    assert.ok(categories.has('SYNC_FAILURE'));
    assert.ok(categories.has('HIGH_CPC'));
    assert.ok(categories.has('INCREASING_SPEND'));
    assert.ok(categories.has('FALLING_CONVERSIONS'));
    assert.ok(categories.has('PERFORMANCE_DETERIORATION'));
    assert.ok(categories.has('LOW_CTR'));
    assert.ok(categories.has('BUDGET_UTILIZATION'));

    // Ensure unique deterministic IDs (no duplicates)
    const uniqueIds = new Set(alerts.map((a) => a.id));
    assert.equal(uniqueIds.size, alerts.length);
  });

  it('produces formula-safe CSV exports for all Phase 2 report types', () => {
    const devCsv = buildDevicePerformanceCsv([
      { device: 'MOBILE', impressions: 100, clicks: 10, spendPaise: 20000, conversions: 2 },
    ]);
    assert.ok(devCsv.includes('"MOBILE"'));

    const geoCsv = buildGeographicPerformanceCsv([
      {
        countryCriterionId: '2356',
        countryName: '=India',
        locationType: 'LOCATION_OF_PRESENCE',
        campaignName: 'CGTMSE',
        impressions: 100,
        clicks: 10,
        spendPaise: 20000,
        conversions: 1,
      },
    ]);
    assert.ok(geoCsv.includes(`"'=India"`));

    const adCsv = buildAdPerformanceCsv([
      {
        id: '1',
        name: '+AdHeadline',
        type: 'RSA',
        status: 'ENABLED',
        approvalStatus: 'APPROVED',
        campaignId: '1',
        campaignName: 'CGTMSE',
        adGroupName: 'AG1',
        headlines: [],
        descriptions: [],
        finalUrls: [],
        impressions: 100,
        clicks: 5,
        ctr: 0.05,
        spendPaise: 10000,
        conversions: 1,
      },
    ]);
    assert.ok(adCsv.includes(`"'+AdHeadline"`));

    const kwCsv = buildKeywordQualityCsv([
      {
        criterionId: '1',
        text: 'cgtmse',
        matchType: 'EXACT',
        status: 'ENABLED',
        campaignId: '1',
        campaignName: 'CGTMSE',
        adGroupName: 'AG1',
        qualityScore: null,
        expectedCtr: null,
        adRelevance: null,
        landingPageExperience: null,
        searchImpressionShare: null,
        impressions: 50,
        clicks: 5,
        spendPaise: 5000,
        conversions: 0,
      },
    ]);
    assert.ok(kwCsv.includes('"Not available"'));

    const ovCsv = buildAccountOverviewCsv({
      customerId: '9250868231',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-16',
      kpi: {
        spendPaise: 100000,
        impressions: 500,
        clicks: 25,
        conversions: 3,
        ctrPct: 5,
        avgCpcPaise: 4000,
        conversionRatePct: 12,
        costPerConversionPaise: 33333,
      },
      campaignCount: 2,
      activeAlertsCount: 1,
      insightsCount: 2,
    });
    assert.ok(ovCsv.includes('"9250868231"'));
  });
});

describe('Google Ads Phase 2 — Authorization & Workspace Isolation', () => {
  it('enforces marketing RBAC and workspace scoping in intelligence API route', () => {
    const routePath = path.join(
      process.cwd(),
      'app/api/marketing/google-ads/intelligence/route.ts'
    );
    const source = fs.readFileSync(routePath, 'utf8');
    assert.ok(source.includes("requireMarketingPermission('marketing.integrations.manage')"));
    assert.ok(source.includes('workspaceId: context.workspaceId'));
    assert.ok(source.includes('resolveAuthorizedGoogleAdsSession'));
    assert.ok(source.includes("'Cache-Control': 'no-store'"));
  });

  it('keeps campaign detail page behind MarketingSectionGate', () => {
    const pagePath = path.join(
      process.cwd(),
      'app/marketing/google-ads/campaigns/[campaignId]/page.tsx'
    );
    const source = fs.readFileSync(pagePath, 'utf8');
    assert.ok(source.includes('MarketingSectionGate'));
    assert.ok(source.includes('requiredPermission="marketing.integrations.manage"'));
  });
});
