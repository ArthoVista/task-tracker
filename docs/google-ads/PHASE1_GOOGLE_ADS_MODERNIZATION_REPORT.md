# Phase 1 — Google Ads API Modernization & Security Remediation Report

**Repository:** `/Users/lalit-m4/arthovista/task-tracker`  
**Date:** 2026-12-19  
**Live Status:** **NOT YET LIVE** *(Code, tests & security remediated; awaiting Google Cloud Ads OAuth credentials and real account connection)*

---

## 1. Files Changed / Created

| File | Action | Summary |
|---|---|---|
| `features/marketing/lib/google-ads/client.ts` | Modified | Upgraded default API version **`v18` → `v26`**, added `resolveGoogleAdsApiVersion()`, `getGoogleAdsApiBaseUrl()`, `normalizeGoogleAdsCustomerId()` (10 digits), made `GOOGLE_ADS_DEVELOPER_TOKEN` optional legacy header, sends `login-customer-id` only when MCC differs from target Customer ID |
| `app/api/marketing/google-ads/callback/route.ts` | Modified | Uses `getGoogleAdsApiBaseUrl()` (`v26`), calls `customers:listAccessibleCustomers` with OAuth Bearer token even without `GOOGLE_ADS_DEVELOPER_TOKEN` |
| `app/api/marketing/attribution/ingest/route.ts` | Modified | Removed hardcoded `const workspaceId = 'default';`, requires server-side `MARKETING_ATTRIBUTION_WORKSPACE_ID` (`503` if unset), preserves constant-time `timingSafeEqual` Bearer secret auth |
| `features/business-analytics/services/integration-readiness.service.ts` | Modified | Replaced outdated `NOT_IMPLEMENTED` status with honest `CONFIGURATION_REQUIRED` based on OAuth credentials (never falsely reports `LIVE` / `CONNECTED` from env vars alone) |
| `features/marketing/__tests__/phase1-google-ads-modernization.test.ts` | Created | 7 new unit tests covering `v26`, optional developer token, 10-digit Customer/MCC ID normalization, MCC header omission when equal, OAuth state & AES-256-GCM encryption, and attribution webhook workspace isolation |

---

## 2. API Version Selected & Official Evidence

- Selected **`v26`** (overridable via `GOOGLE_ADS_API_VERSION`).
- Per Google Ads API sunset dates (`https://developers.google.com/google-ads/api/docs/sunset-dates`):
  - `v18` / `v20` / `v21` / `v22`: **Sunsetted**
  - `v23`: Sunsets Feb 2027
  - `v24`: Sunsets May 2027
  - `v25`: Sunsets Aug 2027
  - **`v26`** (Oct 2026): **Current stable release** (projected sunset Nov 2027)

---

## 3. Developer Token Transition

- `GOOGLE_ADS_DEVELOPER_TOKEN` is now **optional** in `inspectGoogleAdsConfig()`, `fetchGoogleAdsCampaignMetrics()`, and `callback/route.ts`.
- Uses OAuth 2.0 Bearer auth tied to the owning Google Cloud project's API access level; attaches legacy `developer-token` header **only** if explicitly configured.

---

## 4. Workspace Security Remediation

- Removed hardcoded `workspaceId = 'default'` from `app/api/marketing/attribution/ingest/route.ts`.
- Never accepts an untrusted `workspaceId` from request body; requires server-side `MARKETING_ATTRIBUTION_WORKSPACE_ID`.
- Preserved `timingSafeEqual` authentication on `MARKETING_ATTRIBUTION_WEBHOOK_SECRET`.

---

## 5. Encryption Compatibility

- `features/marketing/lib/token-crypto.ts` was **not modified** (existing fallback order and AES-256-GCM encryption preserved, zero keys rotated).
- Dedicated `MARKETING_ENCRYPTION_KEY` (64-hex chars) is supported and recommended.

---

## 6. Verification Results

| Suite / Command | Result |
|---|---|
| `phase1-google-ads-modernization.test.ts` + `db-optimization-marketing-sync.test.ts` + `marketing-portal.test.ts` | **14 / 14 PASS** |
| `npm run test:drive` | **41 / 41 PASS** |
| `npm run test:passwords` | **30 / 30 PASS** |
| `npx tsc --noEmit` | **0 errors (EXIT 0)** |

---

## 7. Remaining Manual Configuration & Live Blockers

1. Create a **separate OAuth 2.0 Web Client** for Google Ads in Google Cloud Console (`ArthoVista Task Tracker`) with redirect URI `http://localhost:3000/api/marketing/google-ads/callback` and scope `https://www.googleapis.com/auth/adwords`.
2. Add `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`, `GOOGLE_ADS_REDIRECT_URI` to `.env` / Vercel Settings.
3. Generate & add locally: `MARKETING_ENCRYPTION_KEY` (`openssl rand -hex 32`), and if using CRM attribution webhook: `MARKETING_ATTRIBUTION_WEBHOOK_SECRET` + `MARKETING_ATTRIBUTION_WORKSPACE_ID`.
4. Leave `GOOGLE_ADS_DEVELOPER_TOKEN` blank unless using a legacy integration.
5. Perform live OAuth authorization & verify real GAQL response from a test/authorized Ads account.
