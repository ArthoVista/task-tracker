import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  clampChangeEventWindow,
  clearPhase3Cache,
  fetchGoogleAdsPhase3Data,
} from '../lib/google-ads/phase3-intelligence';
import {
  buildExecutiveSummary,
  buildLandingPagesCsv,
  buildNegativeKeywordSuggestions,
  buildSearchTermsCsv,
  generatePhase3AdvancedInsights,
} from '../lib/google-ads/phase3-engine';
import type { MarketingCampaignDTO } from '../types';

const CAMP_A = {
  id: 'cmp_a',
  code: 'A',
  externalCampaignId: '101',
  name: 'CGTMSE Leads',
  status: 'ACTIVE',
  currency: 'INR',
  impressions: 1000,
  clicks: 40,
  actualSpendPaise: 100000,
  conversionsCount: 4,
} as MarketingCampaignDTO;

const CAMP_B = {
  id: 'cmp_b',
  code: 'B',
  externalCampaignId: '102',
  name: 'Brand Awareness',
  status: 'ACTIVE',
  currency: 'INR',
  impressions: 500,
  clicks: 15,
  actualSpendPaise: 150000,
  conversionsCount: 0,
} as MarketingCampaignDTO;

describe('Google Ads Phase 3 — Intelligence Service', () => {
  it('clamps change_event query window to last 29 days', () => {
    const now = new Date('2026-12-21T12:00:00Z');
    const clamped = clampChangeEventWindow('2026-09-01', '2026-12-25', now);
    assert.equal(clamped.from, '2026-11-22');
    assert.equal(clamped.to, '2026-12-21');
  });

  it('fetches search terms, landing pages, auction share, change events, and caches cleanly', async () => {
    clearPhase3Cache();
    let calls = 0;

    const fakeFetch: typeof fetch = async (_url, init) => {
      calls += 1;
      const q = String(JSON.parse(String(init?.body ?? '{}')).query ?? '');

      if (q.includes('FROM search_term_view')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                searchTermView: { searchTerm: 'free business loan' },
                campaign: { name: 'CGTMSE Leads' },
                adGroup: { name: 'General' },
                metrics: {
                  impressions: 200,
                  clicks: 12,
                  ctr: 0.06,
                  averageCpc: 25000000,
                  costMicros: 300000000,
                  conversions: 0,
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (q.includes('FROM landing_page_view')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                landingPageView: { unexpandedFinalUrl: 'https://arthovista.com/cgtmse' },
                campaign: { name: 'CGTMSE Leads' },
                metrics: { impressions: 400, clicks: 20, costMicros: 500000000, conversions: 0 },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (q.includes('search_top_impression_share')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                campaign: { id: '101', name: 'CGTMSE Leads' },
                metrics: {
                  searchImpressionShare: 0.48,
                  searchTopImpressionShare: 0.31,
                  searchAbsoluteTopImpressionShare: 0.12,
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (q.includes('FROM change_event')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                changeEvent: {
                  changeDateTime: '2026-12-20 10:15:00',
                  changeResourceType: 'CAMPAIGN_BUDGET',
                  resourceChangeOperation: 'UPDATE',
                  changedFields: ['amount_micros'],
                  userEmail: 'admin@arthovista.com',
                  oldResource: { amountMicros: 500000000 },
                  newResource: { amountMicros: 700000000 },
                },
                campaign: { name: 'CGTMSE Leads' },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    };

    const first = await fetchGoogleAdsPhase3Data({
      workspaceId: 'ws_1',
      accountId: 'acc_1',
      accessToken: 'tok',
      customerId: '9250868231',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-21',
      env: { GOOGLE_ADS_API_VERSION: 'v26' },
      fetchImpl: fakeFetch,
    });

    assert.equal(first.cached, false);
    assert.equal(first.searchTerms[0].searchTerm, 'free business loan');
    assert.equal(first.searchTerms[0].spendPaise, 30000);
    assert.equal(first.landingPages[0].url, 'https://arthovista.com/cgtmse');
    assert.equal(first.auctionMetrics[0].searchImpressionShare, 0.48);
    assert.equal(first.changeEvents[0].userEmail, 'admin@arthovista.com');
    assert.ok(first.auctionCompetitorLimitation.includes('does not expose competitor domains'));

    const callsAfterFirst = calls;
    const second = await fetchGoogleAdsPhase3Data({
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
    assert.equal(calls, callsAfterFirst);
  });
});

describe('Google Ads Phase 3 — Engines & CSV Exports', () => {
  it('builds negative keyword suggestions, insights, executive summary, and safe CSVs', () => {
    const terms = [
      {
        searchTerm: '=free loan',
        campaignName: 'CGTMSE Leads',
        adGroupName: 'General',
        impressions: 200,
        clicks: 10,
        ctr: 0.05,
        avgCpcPaise: 3000,
        spendPaise: 30000,
        conversions: 0,
      },
    ];
    const pages = [
      {
        url: 'https://arthovista.com/lp',
        campaignName: 'CGTMSE Leads',
        impressions: 300,
        clicks: 20,
        spendPaise: 40000,
        conversions: 0,
      },
    ];

    const neg = buildNegativeKeywordSuggestions(terms);
    assert.equal(neg.length, 1);
    assert.equal(neg[0].searchTerm, '=free loan');

    const insights = generatePhase3AdvancedInsights({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-21',
      currentPeriod: { spendPaise: 250000, impressions: 1500, clicks: 55, conversions: 4 },
      previousPeriod: { spendPaise: 150000, impressions: 1500, clicks: 75, conversions: 6 },
      campaigns: [CAMP_A, CAMP_B],
      searchTerms: terms,
      landingPages: pages,
    });

    const cats = new Set(insights.map((i) => i.category));
    assert.ok(cats.has('SPEND_WITHOUT_CONVERSIONS'));
    assert.ok(cats.has('DECLINING_CTR'));
    assert.ok(cats.has('RISING_CPC'));
    assert.ok(cats.has('ZERO_CONVERSION_CAMPAIGN'));
    assert.ok(cats.has('WASTED_SEARCH_TERM'));
    assert.ok(cats.has('POOR_LANDING_PAGE'));

    const summary = buildExecutiveSummary({
      currentPeriod: { spendPaise: 250000, impressions: 1500, clicks: 55, conversions: 4 },
      campaigns: [CAMP_A, CAMP_B],
      insights,
    });
    assert.ok(summary.bestPerformingCampaign.includes('CGTMSE Leads'));
    assert.ok(summary.highestSpendingCampaign.includes('Brand Awareness'));
    assert.ok(summary.mostEfficientCampaign.includes('CGTMSE Leads'));

    const stCsv = buildSearchTermsCsv(terms);
    assert.ok(stCsv.includes(`"'=free loan"`));

    const lpCsv = buildLandingPagesCsv(pages);
    assert.ok(lpCsv.includes('"https://arthovista.com/lp"'));
  });

  it('enforces RBAC and workspace scoping in Phase 3 API route', () => {
    const routePath = path.join(
      process.cwd(),
      'app/api/marketing/google-ads/phase3/route.ts'
    );
    const source = fs.readFileSync(routePath, 'utf8');
    assert.ok(source.includes("requireMarketingPermission('marketing.integrations.manage')"));
    assert.ok(source.includes('resolveAuthorizedGoogleAdsSession'));
    assert.ok(source.includes('workspaceId: context.workspaceId'));
    assert.ok(source.includes("'Cache-Control': 'no-store'"));
  });
});
