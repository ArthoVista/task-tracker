import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  clearGa4Phase2Cache,
  fetchGa4Phase2Report,
  resolveGa4Phase2DateRange,
} from '../lib/ga4/phase2-client';
import {
  buildGa4AcquisitionCsv,
  buildGa4EventsCsv,
  buildGa4ExecutiveCsv,
  buildGa4ExecutiveSummary,
  buildGa4GeoCsv,
  buildGa4PagesCsv,
  computeGa4PctDelta,
  generateGa4Insights,
} from '../lib/ga4/phase2-engine';

describe('GA4 Phase 2 — Date Range & Client', () => {
  it('resolves all presets with exact equivalent previous periods', () => {
    const now = new Date('2026-12-21T10:00:00Z');
    const r7 = resolveGa4Phase2DateRange({ preset: '7d', now });
    assert.equal(r7.startDate, '2026-12-15');
    assert.equal(r7.endDate, '2026-12-21');
    assert.equal(r7.prevStartDate, '2026-12-08');
    assert.equal(r7.prevEndDate, '2026-12-14');
    assert.equal(r7.days, 7);

    const ry = resolveGa4Phase2DateRange({ preset: 'yesterday', now });
    assert.equal(ry.startDate, '2026-12-20');
    assert.equal(ry.prevStartDate, '2026-12-19');

    const rtm = resolveGa4Phase2DateRange({ preset: 'this_month', now });
    assert.equal(rtm.startDate, '2026-12-01');
    assert.equal(rtm.endDate, '2026-12-21');

    const rlm = resolveGa4Phase2DateRange({ preset: 'last_month', now });
    assert.equal(rlm.startDate, '2026-11-01');
    assert.equal(rlm.endDate, '2026-11-30');

    assert.throws(() =>
      resolveGa4Phase2DateRange({ preset: 'custom', startDate: '2026-12-20', endDate: '2026-12-10' })
    );
  });

  it('fetches GA4 Phase 2 datasets, computes returningUsers, caches, and handles errors gracefully', async () => {
    clearGa4Phase2Cache();
    let calls = 0;

    const fakeFetch: typeof fetch = async (_url, init) => {
      calls += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        dimensions?: Array<{ name: string }>;
        metrics?: Array<{ name: string }>;
      };
      const dim = body.dimensions?.[0]?.name;
      const metrics = body.metrics ?? [];
      // Regression guard: GA4 Data API v1beta rejects any runReport with >10 metrics.
      assert.ok(metrics.length <= 10, `GA4 query exceeded 10 metrics (${metrics.length})`);

      if (!dim) {
        if (metrics[0]?.name === 'totalUsers') {
          return new Response(
            JSON.stringify({
              rows: [
                {
                  metricValues: [
                    { value: '100' }, // totalUsers
                    { value: '80' },  // activeUsers
                    { value: '60' },  // newUsers
                    { value: '120' }, // sessions
                    { value: '72' },  // engagedSessions
                    { value: '0.6' }, // engagementRate
                    { value: '4800' },// userEngagementDuration
                    { value: '300' }, // screenPageViews
                  ],
                },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            rows: [
              {
                metricValues: [
                  { value: '900' }, // eventCount
                  { value: '5' },   // keyEvents
                  { value: '1.2' }, // sessionsPerUser
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (dim === 'newVsReturning') {
        return new Response(
          JSON.stringify({
            rows: [
              { dimensionValues: [{ value: 'new' }], metricValues: [{ value: '60' }] },
              { dimensionValues: [{ value: 'returning' }], metricValues: [{ value: '35' }] },
            ],
          }),
          { status: 200 }
        );
      }
      if (dim === 'date') {
        return new Response(
          JSON.stringify({
            rows: [
              {
                dimensionValues: [{ value: '20261220' }],
                metricValues: [
                  { value: '20' }, { value: '10' }, { value: '25' }, { value: '15' },
                  { value: '0.6' }, { value: '1200' }, { value: '60' }, { value: '1' },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (dim === 'sessionDefaultChannelGroup') {
        return new Response(
          JSON.stringify({
            rows: [
              {
                dimensionValues: [
                  { value: 'Organic Search' },
                  { value: 'google' },
                  { value: 'organic' },
                  { value: '(not set)' },
                ],
                metricValues: [
                  { value: '50' }, { value: '60' }, { value: '40' },
                  { value: '0.66' }, { value: '150' }, { value: '3' }, { value: '0.05' },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (dim === 'pagePath') {
        return new Response(
          JSON.stringify({
            rows: [
              {
                dimensionValues: [{ value: '/cgtmse' }, { value: 'CGTMSE Loans' }],
                metricValues: [
                  { value: '120' }, { value: '40' }, { value: '50' },
                  { value: '0.25' }, { value: '1200' }, { value: '0' },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (dim === 'deviceCategory') {
        return new Response(
          JSON.stringify({
            rows: [
              {
                dimensionValues: [{ value: 'desktop' }],
                metricValues: [{ value: '30' }, { value: '40' }, { value: '30' }, { value: '0.75' }, { value: '3' }],
              },
              {
                dimensionValues: [{ value: 'mobile' }],
                metricValues: [{ value: '50' }, { value: '60' }, { value: '24' }, { value: '0.40' }, { value: '2' }],
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (dim === 'eventName') {
        return new Response(
          JSON.stringify({
            rows: [
              {
                dimensionValues: [{ value: 'page_view' }],
                metricValues: [{ value: '300' }, { value: '80' }, { value: '3.75' }, { value: '0' }],
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ rows: [] }), { status: 200 });
    };

    const dateRange = resolveGa4Phase2DateRange({
      preset: '7d',
      now: new Date('2026-12-21T00:00:00Z'),
    });

    const first = await fetchGa4Phase2Report({
      propertyId: '552263336',
      accessToken: 'tok',
      dateRange,
      fetchImpl: fakeFetch,
    });

    assert.equal(first.cached, false);
    assert.equal(first.overviewAvailable, true);
    assert.equal(first.overview.totalUsers, 100);
    assert.equal(first.overview.events, 900);
    assert.equal(first.overview.keyEvents, 5);
    assert.equal(first.overview.sessionsPerUser, 1.2);
    assert.equal(first.overview.returningUsers, 35); // from newVsReturning dim
    assert.equal(first.daily[0].date, '2026-12-20');
    assert.equal(first.acquisition[0].channel, 'Organic Search');
    assert.equal(first.pages[0].path, '/cgtmse');

    const before = calls;
    const second = await fetchGa4Phase2Report({
      propertyId: '552263336',
      accessToken: 'tok',
      dateRange,
      fetchImpl: fakeFetch,
    });
    assert.equal(second.cached, true);
    assert.equal(calls, before);

    // Insights & Executive Summary
    const insights = generateGa4Insights(first);
    assert.ok(insights.some((i) => i.title.includes('/cgtmse')));
    assert.ok(insights.some((i) => i.title.includes('Mobile engagement trails')));
    assert.ok(insights.some((i) => i.title.includes('Lead conversion events not detected')));

    const summary = buildGa4ExecutiveSummary(first, insights);
    assert.equal(summary.organicPct, 100);
    assert.ok(summary.bestChannel.includes('Organic Search'));

    // Formula-safe CSV exports
    assert.equal(computeGa4PctDelta(100, 0), null);
    assert.ok(buildGa4PagesCsv([{ ...first.pages[0], path: '=evil' }]).includes(`"'=evil"`));
    assert.ok(buildGa4AcquisitionCsv(first.acquisition).includes('"Organic Search"'));
    assert.ok(buildGa4EventsCsv(first.events).includes('"page_view"'));
    assert.ok(buildGa4GeoCsv([{ country: 'India', city: 'Delhi', activeUsers: 1, sessions: 1, views: 1, engagementRate: 0.5, keyEvents: 0 }]).includes('"India"'));
    assert.ok(buildGa4ExecutiveCsv(summary, dateRange).includes('"Organic Traffic (%)"'));
  });

  it('sets overviewAvailable=false on HTTP error instead of silently zeroing KPIs', async () => {
    clearGa4Phase2Cache();
    const dateRange = resolveGa4Phase2DateRange({
      preset: '7d',
      now: new Date('2026-12-21T00:00:00Z'),
    });
    const res = await fetchGa4Phase2Report({
      propertyId: '552263336',
      accessToken: 'tok',
      dateRange,
      bypassCache: true,
      fetchImpl: async () => new Response('Bad Request', { status: 400 }),
    });
    assert.equal(res.overviewAvailable, false);
    assert.equal(res.previousOverviewAvailable, false);
    assert.ok(res.sectionErrors.overview?.includes('400'));
  });

  it('enforces requireAdmin() and Cache-Control: no-store on GA4 Phase 2 route', () => {
    const routePath = path.join(process.cwd(), 'app/api/analytics/ga4/phase2/route.ts');
    const source = fs.readFileSync(routePath, 'utf8');
    assert.ok(source.includes('requireAdmin()'));
    assert.ok(source.includes("'Cache-Control': 'no-store'"));
    assert.equal(/GTM_|gtag\.js/i.test(source), false);
  });
});
