import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_ADMIN_PERMISSION_KEYS,
  MARKETING_PERMISSION_KEYS,
  PERMISSION_CATALOG,
  SYSTEM_ROLE_SPECS,
} from '@/lib/permissions-catalog';
import {
  buildMarketingCsv,
  buildUtmTrackingUrl,
  computeBudgetUtilizationPct,
  computeConversionRatePct,
  computeCostPerAcquisitionPaise,
  computeCostPerLeadPaise,
  computeRoasRatio,
  computeRoiPct,
} from '../lib/formulas';
import { NextRequest } from 'next/server';
import { AuthError, type AuthUser } from '@/lib/rbac';
import { proxy, config as proxyConfig } from '@/proxy';
import {
  resolveMarketingAuthorizationForUser,
  resolveMarketingContextWithDeps,
} from '../lib/authorization';
import {
  createSignedMarketingOAuthState,
  decryptMarketingOAuthToken,
  encryptMarketingOAuthToken,
  verifySignedMarketingOAuthState,
} from '../lib/token-crypto';
import {
  evaluateGoogleAdsReadiness,
  fetchGoogleAdsCampaignMetrics,
} from '../lib/google-ads/client';
import {
  evaluateMetaAdsReadiness,
  fetchMetaCampaignInsights,
} from '../lib/meta-ads/client';
import {
  createMarketingCampaignSchema,
  recordCampaignMetricSchema,
  updateMarketingCampaignSchema,
  upsertAttributionSchema,
  upsertBudgetSchema,
} from '../schemas';
import { buildEnrichedCampaigns } from '../services/marketing-dashboard.service';
import { serializeMarketingReportCsv } from '../services/reports.service';

const ROOT = process.cwd();
const TEST_ENV = {
  AUTH_SECRET: 'test-auth-secret-minimum-32-characters-long',
  MARKETING_ENCRYPTION_KEY:
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  GOOGLE_ADS_CLIENT_ID: 'gads-client-id',
  GOOGLE_ADS_CLIENT_SECRET: 'gads-client-secret',
  GOOGLE_ADS_REDIRECT_URI: 'https://example.com/api/marketing/google-ads/callback',
  GOOGLE_ADS_DEVELOPER_TOKEN: 'gads-dev-token',
  META_APP_ID: 'meta-app-id',
  META_APP_SECRET: 'meta-app-secret',
  META_ADS_REDIRECT_URI: 'https://example.com/api/marketing/meta-ads/callback',
};

test('Campaign CRUD, metrics, attribution, and budget Zod schemas validate strictly', () => {
  const validCampaign = createMarketingCampaignSchema.safeParse({
    name: 'Q1 Search Lead Gen',
    platform: 'GOOGLE_ADS',
    budgetAmount: 75000,
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    landingPageUrl: 'https://arthovista.com/demo',
  });
  assert.equal(validCampaign.success, true);

  const invertedDates = createMarketingCampaignSchema.safeParse({
    name: 'Bad Dates',
    platform: 'META_ADS',
    budgetAmount: 5000,
    startDate: '2026-12-31',
    endDate: '2026-12-01',
  });
  assert.equal(invertedDates.success, false);

  const badUrl = createMarketingCampaignSchema.safeParse({
    name: 'XSS Link',
    platform: 'OTHER',
    budgetAmount: 1000,
    startDate: '2026-12-01',
    landingPageUrl: 'javascript:alert(1)',
  });
  assert.equal(badUrl.success, false);

  assert.equal(
    updateMarketingCampaignSchema.safeParse({
      campaignId: 'cmp_1',
      status: 'ACTIVE',
    }).success,
    true
  );

  assert.equal(
    recordCampaignMetricSchema.safeParse({
      campaignId: 'cmp_1',
      metricDate: '2026-12-09',
      impressions: 1200,
      reach: 900,
      clicks: 45,
      spendAmount: 1500,
      leadsCount: 6,
      conversionsCount: 2,
      revenueAmount: 12000,
    }).success,
    true
  );

  assert.equal(
    upsertAttributionSchema.safeParse({
      externalLeadName: 'Acme Corp',
      attributionModel: 'FIRST_TOUCH',
      leadStage: 'QUALIFIED',
      attributedRevenueAmount: 25000,
    }).success,
    true
  );

  assert.equal(
    upsertBudgetSchema.safeParse({
      campaignId: 'cmp_1',
      periodMonth: '2026-12',
      plannedBudgetAmount: 50000,
      actualSpendAmount: 12000,
      attributedRevenueAmount: 36000,
    }).success,
    true
  );
});

test('Dynamic RBAC grants Marketing permissions cleanly and enforces workspace/status isolation', () => {
  for (const key of MARKETING_PERMISSION_KEYS) {
    assert.ok(
      PERMISSION_CATALOG.some((p) => p.key === key),
      `Missing permission ${key} in catalog`
    );
    assert.ok(DEFAULT_ADMIN_PERMISSION_KEYS.includes(key));
  }

  for (const role of SYSTEM_ROLE_SPECS.filter((r) => !r.isAdmin)) {
    for (const perm of role.permissions) {
      assert.equal(
        perm.startsWith('marketing.'),
        false,
        `Non-admin system role ${role.name} must not auto-receive ${perm}`
      );
    }
  }

  const adminDecision = resolveMarketingAuthorizationForUser(
    {
      id: 'u-admin',
      workspaceId: 'ws-a',
      status: 'ACTIVE',
      deletedAt: null,
      isAdmin: true,
      roleName: 'ADMIN',
      permissions: [],
    },
    'ws-a'
  );
  assert.equal(adminDecision.authorized, true);

  const employeeDenied = resolveMarketingAuthorizationForUser(
    {
      id: 'u-emp',
      workspaceId: 'ws-a',
      status: 'ACTIVE',
      deletedAt: null,
      isAdmin: false,
      roleName: 'EMPLOYEE',
      permissions: ['projects.view', 'tasks.view'],
    },
    'ws-a'
  );
  assert.equal(employeeDenied.authorized, false);
  if (!employeeDenied.authorized) {
    assert.equal(employeeDenied.reason, 'NO_MARKETING_ACCESS');
  }

  const crossWsDenied = resolveMarketingAuthorizationForUser(
    {
      id: 'u-mkt',
      workspaceId: 'ws-a',
      status: 'ACTIVE',
      deletedAt: null,
      isAdmin: false,
      roleName: 'Marketing Specialist',
      permissions: ['marketing.portal.view', 'marketing.campaigns.view'],
    },
    'ws-b'
  );
  assert.equal(crossWsDenied.authorized, false);

  const delegatedDecision = resolveMarketingAuthorizationForUser(
    {
      id: 'u-mkt',
      workspaceId: 'ws-a',
      status: 'ACTIVE',
      deletedAt: null,
      isAdmin: false,
      roleName: 'Marketing Specialist',
      permissions: ['marketing.portal.view', 'marketing.campaigns.view'],
    },
    'ws-a'
  );
  assert.equal(delegatedDecision.authorized, true);
  if (delegatedDecision.authorized) {
    assert.deepEqual(delegatedDecision.grantedPermissions, [
      'marketing.portal.view',
      'marketing.campaigns.view',
    ]);
  }
});

test('Budget, CPL, CPA, ROAS vs ROI separation, UTM builder, and CSV export behave accurately', () => {
  // Spend = 10,000 INR (1,000,000 paise), Revenue = 32,000 INR (3,200,000 paise), 10 leads, 2 conversions
  assert.equal(computeCostPerLeadPaise(1_000_000, 10), 100_000);
  assert.equal(computeCostPerAcquisitionPaise(1_000_000, 2), 500_000);
  assert.equal(computeConversionRatePct(2, 10), 20);
  assert.equal(computeRoasRatio(3_200_000, 1_000_000), 3.2);
  assert.equal(computeRoiPct(3_200_000, 1_000_000), 220);
  assert.notEqual(
    computeRoasRatio(3_200_000, 1_000_000),
    computeRoiPct(3_200_000, 1_000_000)
  );
  assert.equal(computeBudgetUtilizationPct(1_000_000, 2_000_000), 50);

  // Zero-denominator safety
  assert.equal(computeCostPerLeadPaise(1_000_000, 0), null);
  assert.equal(computeRoasRatio(1_000_000, 0), null);
  assert.equal(computeRoiPct(1_000_000, 0), null);

  // Enriched campaigns aggregation
  const enriched = buildEnrichedCampaigns({
    campaigns: [
      {
        id: 'c1',
        workspaceId: 'ws1',
        code: 'MKT-101',
        name: 'Google Search',
        description: '',
        platform: 'GOOGLE_ADS',
        objective: 'LEAD_GENERATION',
        status: 'ACTIVE',
        externalCampaignId: null,
        platformAccountId: null,
        platformAccount: null,
        budgetAmount: '50000.00' as unknown as import('@prisma/client').Prisma.Decimal,
        currency: 'INR',
        startDate: '2026-12-01',
        endDate: null,
        targetAudience: '',
        landingPageUrl: 'https://arthovista.com',
        utmSource: 'google',
        utmMedium: 'cpc',
        utmCampaign: 'mkt-101',
        utmTerm: '',
        utmContent: '',
        managerId: null,
        manager: null,
        notes: '',
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-02T00:00:00Z'),
      },
    ],
    metrics: [
      {
        id: 'm1',
        workspaceId: 'ws1',
        campaignId: 'c1',
        platformAccountId: null,
        metricDate: '2026-12-05',
        impressions: 10000,
        reach: 8000,
        clicks: 250,
        spendAmount: '10000.00' as unknown as import('@prisma/client').Prisma.Decimal,
        leadsCount: 20,
        conversionsCount: 4,
        revenueAmount: '32000.00' as unknown as import('@prisma/client').Prisma.Decimal,
        sourceType: 'MANUAL',
        adExternalId: 'CAMPAIGN_AGGREGATE',
        adName: '',
        createdAt: new Date(),
        updatedAt: new Date(),
        campaign: { code: 'MKT-101', name: 'Google Search', platform: 'GOOGLE_ADS' },
      },
    ],
    attributions: [],
  });
  assert.equal(enriched[0].actualSpendPaise, 1_000_000);
  assert.equal(enriched[0].roasRatio, 3.2);
  assert.equal(enriched[0].roiPct, 220);

  // UTM builder & formula-safe CSV
  const utmRes = buildUtmTrackingUrl({
    baseUrl: 'https://arthovista.com/demo',
    utmSource: 'google',
    utmMedium: 'cpc',
    utmCampaign: 'mkt-101',
    utmTerm: 'task tracker',
    utmContent: 'hero_btn',
  });
  assert.equal(utmRes.ok, true);
  if (utmRes.ok) {
    assert.ok(utmRes.url.includes('utm_source=google'));
    assert.ok(utmRes.url.includes('utm_campaign=mkt-101'));
  }
  assert.equal(
    buildUtmTrackingUrl({
      baseUrl: 'javascript:alert(1)',
      utmSource: 'x',
      utmMedium: 'y',
      utmCampaign: 'z',
    }).ok,
    false
  );

  const csv = buildMarketingCsv(['Name', 'Spend'], [['=CMD()', 100]]);
  assert.ok(csv.includes("'=CMD()"));

  const reportCsv = serializeMarketingReportCsv({
    context: {
      workspaceId: 'ws1',
      workspaceName: 'ArthoVista',
      userId: 'u1',
      userName: 'Admin',
      userEmail: 'admin@arthovista.com',
      userInitials: 'AD',
      avatarColor: '#635BDB',
      roleName: 'ADMIN',
      isAdmin: true,
      grantedPermissions: MARKETING_PERMISSION_KEYS as never,
      currency: 'INR',
    },
    reportType: 'CAMPAIGN_PERFORMANCE',
    dateFrom: '2026-12-01',
    dateTo: '2026-12-31',
    platform: 'ALL',
    campaigns: enriched,
    attributions: [],
    monthlySummary: [],
  });
  assert.ok(reportCsv.filename.startsWith('marketing-campaign_performance-'));
  assert.ok(reportCsv.content.includes('MKT-101'));
});

test('Google Ads & Meta Ads OAuth crypto, state validation, readiness, and error handling work cleanly', async () => {
  assert.equal(evaluateGoogleAdsReadiness(0, {}).status, 'CONFIGURATION_REQUIRED');
  assert.equal(evaluateGoogleAdsReadiness(0, TEST_ENV).status, 'PENDING_OAUTH');
  assert.equal(evaluateGoogleAdsReadiness(1, TEST_ENV).status, 'CONNECTED');

  assert.equal(evaluateMetaAdsReadiness(0, {}).status, 'CONFIGURATION_REQUIRED');
  assert.equal(evaluateMetaAdsReadiness(0, TEST_ENV).status, 'PENDING_OAUTH');
  assert.equal(evaluateMetaAdsReadiness(1, TEST_ENV).status, 'CONNECTED');

  // AES-256-GCM token encryption bound to workspace + platform
  const enc = encryptMarketingOAuthToken('secret-access-token', 'ws-1', 'GOOGLE_ADS', TEST_ENV);
  assert.notEqual(enc.ciphertext, 'secret-access-token');
  assert.equal(
    decryptMarketingOAuthToken(enc, 'ws-1', 'GOOGLE_ADS', TEST_ENV),
    'secret-access-token'
  );
  assert.throws(() =>
    decryptMarketingOAuthToken(enc, 'ws-other', 'GOOGLE_ADS', TEST_ENV)
  );
  assert.throws(() =>
    decryptMarketingOAuthToken(enc, 'ws-1', 'META_ADS', TEST_ENV)
  );

  // Signed CSRF state verification
  const gState = createSignedMarketingOAuthState(
    { workspaceId: 'ws-1', userId: 'u-1', platform: 'GOOGLE_ADS' },
    TEST_ENV
  );
  const parsedG = verifySignedMarketingOAuthState(gState, 'GOOGLE_ADS', TEST_ENV);
  assert.equal(parsedG?.workspaceId, 'ws-1');
  assert.equal(verifySignedMarketingOAuthState(gState, 'META_ADS', TEST_ENV), null);
  assert.equal(verifySignedMarketingOAuthState(`${gState}tamper`, 'GOOGLE_ADS', TEST_ENV), null);

  // Mocked Google Ads API success & 429 rate-limit failure
  const gOk = await fetchGoogleAdsCampaignMetrics({
    accessToken: 'tok',
    customerId: '123-456-7890',
    dateFrom: '2026-12-01',
    dateTo: '2026-12-09',
    env: TEST_ENV,
    transport: {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            results: [
              {
                campaign: { id: '9001', name: 'Brand Search', status: 'ENABLED' },
                segments: { date: '2026-12-08' },
                metrics: {
                  impressions: '5000',
                  clicks: '120',
                  costMicros: '2500000000', // 2500 units -> 250000 paise
                  conversions: 5,
                  conversionsValue: 15000,
                },
              },
            ],
          }),
          { status: 200 }
        ),
    },
  });
  assert.equal(gOk.ok, true);
  if (gOk.ok) {
    assert.equal(gOk.rows[0].spendPaise, 250_000);
    assert.equal(gOk.rows[0].revenuePaise, 1_500_000);
  }

  const gRateLimited = await fetchGoogleAdsCampaignMetrics({
    accessToken: 'tok',
    customerId: '123-456-7890',
    dateFrom: '2026-12-01',
    dateTo: '2026-12-09',
    env: TEST_ENV,
    transport: { fetchImpl: async () => new Response('Rate limited', { status: 429 }) },
  });
  assert.equal(gRateLimited.ok, false);
  if (!gRateLimited.ok) {
    assert.equal(gRateLimited.rateLimited, true);
  }

  // Mocked Meta Marketing API success & failure
  const mOk = await fetchMetaCampaignInsights({
    accessToken: 'meta-tok',
    adAccountId: 'act_999111',
    dateFrom: '2026-12-01',
    dateTo: '2026-12-09',
    transport: {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                campaign_id: 'mcmp-1',
                campaign_name: 'Meta Retargeting',
                ad_id: 'ad-1',
                ad_name: 'Carousel v1',
                impressions: '8000',
                reach: '6500',
                clicks: '160',
                spend: '1250.50',
                date_start: '2026-12-08',
                actions: [{ action_type: 'lead', value: '8' }],
                action_values: [{ action_type: 'purchase', value: '8000' }],
              },
            ],
          }),
          {
            status: 200,
            headers: { 'x-app-usage': '{"call_count":10}' },
          }
        ),
    },
  });
  assert.equal(mOk.ok, true);
  if (mOk.ok) {
    assert.equal(mOk.rows[0].spendPaise, 125_050);
    assert.equal(mOk.rows[0].leadsCount, 8);
    assert.equal(mOk.rows[0].revenuePaise, 800_000);
  }

  const mFail = await fetchMetaCampaignInsights({
    accessToken: 'meta-tok',
    adAccountId: 'act_999111',
    dateFrom: '2026-12-01',
    dateTo: '2026-12-09',
    transport: { fetchImpl: async () => new Response('Error', { status: 429 }) },
  });
  assert.equal(mFail.ok, false);
});

test('Marketing architecture preserves WorkspaceProvider isolation, zero token exposure, and PAUSED cron jobs', () => {
  const actionsSrc = fs.readFileSync(
    path.join(ROOT, 'features/marketing/actions/marketing.actions.ts'),
    'utf8'
  );
  assert.ok(actionsSrc.includes("'use server'"));
  assert.equal(actionsSrc.includes('export const '), false);

  for (const rel of [
    'features/marketing/components/MarketingPortalLayout.tsx',
    'features/marketing/components/MarketingOverviewClient.tsx',
    'features/marketing/components/CampaignsClient.tsx',
    'features/marketing/components/PlatformIntegrationClient.tsx',
    'features/marketing/components/LeadsAttributionClient.tsx',
    'features/marketing/components/UtmBuilderClient.tsx',
    'features/marketing/components/BudgetRoiClient.tsx',
    'features/marketing/components/MarketingReportsClient.tsx',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(src.includes('@/features/providers'), false, `${rel} must not pull WorkspaceProvider`);
    assert.equal(src.includes('encryptedAccessToken'), false, `${rel} must never reference encrypted tokens`);
  }

  for (const cronPath of [
    'app/api/cron/finance-reminders/route.ts',
    'app/api/cron/analytics-reports/route.ts',
  ]) {
    const cronSrc = fs.readFileSync(path.join(ROOT, cronPath), 'utf8');
    assert.ok(cronSrc.includes("status: 'PAUSED'"), `${cronPath} must remain PAUSED`);
  }
});

test('Marketing unauthenticated flow redirects cleanly in proxy and resolves { user: null } without throwing', async () => {
  assert.ok(proxyConfig.matcher.includes('/marketing'));
  assert.ok(proxyConfig.matcher.includes('/marketing/:path*'));

  for (const targetPath of ['/marketing', '/marketing/campaigns']) {
    const req = new NextRequest(`https://example.com${targetPath}`);
    const res = await proxy(req);
    assert.equal(res.status, 307);
    const location = res.headers.get('location') ?? '';
    const redirectUrl = new URL(location);
    assert.equal(redirectUrl.pathname, '/login');
    assert.equal(redirectUrl.searchParams.get('next'), targetPath);
  }

  // Unauthenticated 401 from requireAuth() must not crash MarketingLayoutGuard
  const unauthRes = await resolveMarketingContextWithDeps({
    getAuthUser: async () => {
      throw new AuthError('Authentication required.', 401);
    },
    getWorkspaceName: async () => 'Should Not Run',
  });
  assert.deepEqual(unauthRes, { user: null, context: null, deniedReason: null });

  // Unexpected non-401 errors still propagate loudly
  await assert.rejects(
    () =>
      resolveMarketingContextWithDeps({
        getAuthUser: async () => {
          throw new Error('DB connection failed');
        },
        getWorkspaceName: async () => null,
      }),
    /DB connection failed/
  );

  // Authenticated but unauthorized user gets access-denied payload instead of crash
  const unauthorizedUser = {
    id: 'u-no-mkt',
    workspaceId: 'ws-a',
    name: 'No Marketing',
    email: 'emp@arthovista.in',
    initials: 'NM',
    avatarColor: '#635BDB',
    status: 'ACTIVE',
    deletedAt: null,
    isAdmin: false,
    roleName: 'EMPLOYEE',
    permissions: ['tasks.view'],
  } as unknown as AuthUser;

  const deniedRes = await resolveMarketingContextWithDeps({
    getAuthUser: async () => unauthorizedUser,
    getWorkspaceName: async () => 'ArthoVista',
  });
  assert.equal(deniedRes.user?.id, 'u-no-mkt');
  assert.equal(deniedRes.context, null);
  assert.ok(deniedRes.deniedReason?.includes('marketing.portal.view'));

  // Authorized user resolves full MarketingPortalContextDTO
  const authorizedUser = {
    ...unauthorizedUser,
    id: 'u-mkt',
    permissions: ['marketing.portal.view', 'marketing.campaigns.view'],
  } as unknown as AuthUser;
  const okRes = await resolveMarketingContextWithDeps({
    getAuthUser: async () => authorizedUser,
    getWorkspaceName: async () => 'ArthoVista Growth',
  });
  assert.equal(okRes.deniedReason, null);
  assert.equal(okRes.context?.workspaceName, 'ArthoVista Growth');
  assert.deepEqual(okRes.context?.grantedPermissions, [
    'marketing.portal.view',
    'marketing.campaigns.view',
  ]);
});
