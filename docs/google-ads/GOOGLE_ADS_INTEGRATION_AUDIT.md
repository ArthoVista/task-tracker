# Google Ads API Integration — Complete Audit & Setup Guide

**Repository:** `/Users/lalit-m4/arthovista/task-tracker`  
**Audit Type:** Read-Only (No `.env`, `.env.example`, source code, DB schema, or GCP resources modified)  
**Audit Date:** 2026-12-19

---

## 1. Executive Summary & Existing Implementation Status

The Google Ads module **already exists** in `task-tracker`, with:
- OAuth URL builder & GAQL campaign metrics client: [client.ts](file:///Users/lalit-m4/arthovista/task-tracker/features/marketing/lib/google-ads/client.ts)
- OAuth callback route: [route.ts](file:///Users/lalit-m4/arthovista/task-tracker/app/api/marketing/google-ads/callback/route.ts) (`http://localhost:3000/api/marketing/google-ads/callback` — **matches your proposed URL**)
- Attribution ingest webhook: [route.ts](file:///Users/lalit-m4/arthovista/task-tracker/app/api/marketing/attribution/ingest/route.ts) (`POST /api/marketing/attribution/ingest`)
- AES-256-GCM encrypted token storage: [token-crypto.ts](file:///Users/lalit-m4/arthovista/task-tracker/features/marketing/lib/token-crypto.ts)

### Critical Findings (Must Fix Before Live Sync)
1. **Sunsetted API Version (`v18`):** Both `client.ts:315` and `callback/route.ts:79` hardcode **`https://googleads.googleapis.com/v18/...`**. Google Ads API **v20, v21, and v22 have already sunsetted**; upgrade to **v23 or newer** before live calls will succeed.
2. **Developer Token Transition:** Official Google Ads API documentation transitioned API access management from the legacy MCC API Center to the **Google Ads API Overview page in Google Cloud Console** (the `developer-token` header is optional/ignored on newer versions). However, **existing code** in `client.ts:34, 38, 271` still **hard-requires** `GOOGLE_ADS_DEVELOPER_TOKEN`.
3. **Hardcoded `'default'` Workspace in Attribution Webhook:** `app/api/marketing/attribution/ingest/route.ts:53` hardcodes `const workspaceId = 'default';` instead of resolving workspace dynamically.
4. **Outdated Readiness Notice:** `features/business-analytics/services/integration-readiness.service.ts:28-60` checks `GOOGLE_ADS_DEVELOPER_TOKEN` + `GOOGLE_ADS_CUSTOMER_ID` and still says `NOT_IMPLEMENTED`.

---

## 2. Environment Variable Audit (7 Variables)

### A. Credentials You Must Obtain Manually from Google
| Variable | Purpose | Required? | Format | Referenced In Code? |
|---|---|---|---|---|
| `GOOGLE_ADS_CLIENT_ID` | OAuth 2.0 Web Client ID | **Yes** | `*.apps.googleusercontent.com` | Yes (`client.ts:23`) |
| `GOOGLE_ADS_CLIENT_SECRET` | OAuth 2.0 Web Client Secret | **Yes** | Google OAuth secret string | Yes (`client.ts:24`) |
| `GOOGLE_ADS_REDIRECT_URI` | Registered OAuth callback URI | **Yes** | `http://localhost:3000/api/marketing/google-ads/callback` | Yes (`client.ts:26`) |
| `GOOGLE_ADS_LOGIN_CUSTOMER_ID` | Manager Account (MCC) ID (if accessing child accounts via MCC) | **Optional** (MCC only) | 10 digits (no dashes preferred) | Yes (`client.ts:27,304`) |
| `GOOGLE_ADS_CUSTOMER_ID` | Target Google Ads Customer ID | **Optional** (readiness check only) | 10 digits | Only `integration-readiness.service.ts:29` |

### B. Values You Must Generate Locally
| Variable | Purpose | Required? | Safe Generation Command |
|---|---|---|---|
| `MARKETING_ENCRYPTION_KEY` | Dedicated 32-byte AES-256-GCM key for Marketing OAuth tokens (currently falls back to `GOOGLE_DRIVE_ENCRYPTION_KEY` / `TOTP_ENCRYPTION_KEY`) | **Recommended** | `openssl rand -hex 32` |
| `MARKETING_ATTRIBUTION_WEBHOOK_SECRET` | Bearer secret validating `POST /api/marketing/attribution/ingest` (`timingSafeEqual`) | **Conditional** (only for CRM attribution webhook) | `openssl rand -hex 32` |

### C. Legacy / Transitioning Variable
| Variable | Status | Notes |
|---|---|---|
| `GOOGLE_ADS_DEVELOPER_TOKEN` | **Legacy in Google Ads API · Still required by current `client.ts`** | Newer Google Ads API versions manage access via Google Cloud Console and ignore the `developer-token` header. Current code (`client.ts:34,271`) still blocks without it until upgraded to v23+. |

---

## 3. Reuse Existing OAuth Client vs Create Separate OAuth Client?

**Recommendation: Create a SEPARATE OAuth 2.0 Web Client inside the same Google Cloud Project (`ArthoVista Task Tracker`).**

- **Why:** Google Drive (`https://www.googleapis.com/auth/drive`) and Google Ads (`https://www.googleapis.com/auth/adwords`) have separate scopes, callback routes, and revocation/rotation lifecycles.
- Reusing the same client technically works with a second Authorized Redirect URI, **but** separate Web Clients inside the same project allow independent secret rotation, cleaner audit logging, and safer least-privilege isolation.
- **Zero impact** on existing Google Drive OAuth configuration.

---

## 4. Exact Credential Acquisition Instructions

1. **Google Cloud Console** → https://console.cloud.google.com/
   - Select project **ArthoVista Task Tracker**.
   - **APIs & Services → Library** → Enable **Google Ads API**.
   - **APIs & Services → OAuth consent screen** → Add scope `https://www.googleapis.com/auth/adwords` (add test users if External/Testing).
   - **APIs & Services → Credentials → Create Credentials → OAuth client ID** (Web application):
     - Authorized redirect URI (local): `http://localhost:3000/api/marketing/google-ads/callback`
     - Copy **Client ID** → `GOOGLE_ADS_CLIENT_ID`
     - Copy **Client Secret** → `GOOGLE_ADS_CLIENT_SECRET`
2. **Google Ads API Overview / Official Docs:**
   - API Docs: https://developers.google.com/google-ads/api/docs/start
   - OAuth Overview: https://developers.google.com/google-ads/api/docs/oauth/overview
3. **Google Ads Account & Manager Account (MCC):**
   - Google Ads: https://ads.google.com/
   - Google Ads Manager Accounts: https://ads.google.com/home/tools/manager-accounts/
   - **Customer ID** (`GOOGLE_ADS_CUSTOMER_ID`): 10-digit ID shown in the top-right corner next to your account name (e.g. `123-456-7890`).
   - **Manager Customer ID** (`GOOGLE_ADS_LOGIN_CUSTOMER_ID`): 10-digit ID of the **top-level MCC** that manages the target client account (only needed if the OAuth user accesses the child account through an MCC).

---

## 5. Security Findings

| Severity | Finding | Location |
|---|---|---|
| **HIGH** | Hardcoded `const workspaceId = 'default';` in attribution webhook | `app/api/marketing/attribution/ingest/route.ts:53` |
| **HIGH** | Sunsetted Google Ads API `v18` endpoint | `client.ts:315`, `callback/route.ts:79` |
| **MEDIUM** | `client.ts` still hard-requires `GOOGLE_ADS_DEVELOPER_TOKEN` despite Google Cloud transition | `client.ts:34, 38, 271` |
| **MEDIUM** | `MARKETING_ENCRYPTION_KEY` is missing in `.env` (falls back to Drive/TOTP encryption key) | `token-crypto.ts:19-22` |
| **GOOD** | Signed HMAC OAuth state binds `userId`, `workspaceId`, and `platform: 'GOOGLE_ADS'` | `client.ts:116`, `callback/route.ts:23-29` |
| **GOOD** | `MARKETING_ATTRIBUTION_WEBHOOK_SECRET` checked via constant-time `timingSafeEqual` | `ingest/route.ts:27` |

---

## 6. Recommended Implementation Phases

1. **Phase 1 (Code Upgrade):** Upgrade `v18` → **`v23`** (or current GA) in `client.ts` and `callback/route.ts`; make `GOOGLE_ADS_DEVELOPER_TOKEN` optional in `client.ts` to match Google Cloud project-based access; replace hardcoded `'default'` workspace in `ingest/route.ts`.
2. **Phase 2 (Credentials & Local OAuth):** Create separate Google Ads OAuth Web Client in GCP, generate `MARKETING_ENCRYPTION_KEY` & `MARKETING_ATTRIBUTION_WEBHOOK_SECRET` locally with `openssl rand -hex 32`, add to `.env`.
3. **Phase 3 (Live Verification):** Test OAuth callback on a test/read-only Ads account, verify encrypted token storage, test `listAccessibleCustomers` + GAQL campaign query.
4. **Phase 4 (CRM Attribution):** Wire `arthoVista_Crm` lead webhook with `Authorization: Bearer <MARKETING_ATTRIBUTION_WEBHOOK_SECRET>` and explicit workspace routing.
