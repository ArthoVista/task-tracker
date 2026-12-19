# Complete Environment Variable Audit — `task-tracker`

**Project Directory:** `/Users/lalit-m4/arthovista/task-tracker`  
**Audit Type:** Read-Only (No files, `.env`, `.env.example`, or integrations modified)  
**Audit Date:** 2026-12-19

---

## 1. Executive Summary

| Metric | Count |
|---|---:|
| Distinct environment variables discovered in codebase + Prisma | **58** (57 in code + `DATABASE_URL` in Prisma) |
| Variables present with non-empty values in `.env` | **4** (`DATABASE_URL`, `AUTH_SECRET`, `TOTP_ENCRYPTION_KEY`, `HRMS_INTEGRATION_SECRET`) |
| Variables present in `.env` but **EMPTY** | **10** |
| Malformed lines in `.env` (no `=`) | **2** (lines 3, 5) |
| Variables referenced in code but **MISSING** from `.env` | **44** |
| Variables in `.env.example` (unique keys) | **26** (33 lines; **7 duplicates**) |
| Variables in `.env.example` that are **UNUSED** in code | **1** (`SESSION_SECRET`) |
| Variables referenced in code but **MISSING** from `.env.example` | **33** |
| External API / third-party service hosts discovered in code | **10** real external hosts |
| Hardcoded live API keys / secrets found | **0** |

> **Security Note:** Actual secret values were **never** printed, copied, or transmitted during this audit. Only variable names, status flags, and string lengths were inspected.

---

## 2. Actual `.env` File Audit (Redacted Status Only)

| Line | Variable | Status | Length | Notes |
|---:|---|---|---:|---|
| 1 | `DATABASE_URL` | `PRESENT` | 143 | PostgreSQL connection string for Prisma |
| 2 | `AUTH_SECRET` | `PRESENT` | 41 | Session/JWT signing secret (length >= 32) |
| 3 | *(line without `=`)* | `MALFORMED_LINE` | — | Remove or comment out line 3 |
| 5 | *(line without `=`)* | `MALFORMED_LINE` | — | Remove or comment out line 5 |
| 8 | `GOOGLE_DRIVE_CLIENT_ID` | `EMPTY` | 0 | OAuth Client ID unset |
| 9 | `GOOGLE_DRIVE_CLIENT_SECRET` | `EMPTY` | 0 | OAuth Client Secret unset |
| 10 | `GOOGLE_DRIVE_REDIRECT_URI` | `EMPTY` | 0 | OAuth Redirect URI unset |
| 11 | `GOOGLE_DRIVE_ENCRYPTION_KEY` | `EMPTY` | 0 | AES-256-GCM token encryption key unset |
| 12 | `GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL` | `EMPTY` | 0 | Optional service account email unset |
| 13 | `GOOGLE_DRIVE_PRIVATE_KEY` | `EMPTY` | 0 | Optional service account PEM key unset |
| 14 | `GOOGLE_DRIVE_ADMIN_EMAIL` | `EMPTY` | 0 | Optional delegated admin email unset |
| 28 | `RAZORPAY_KEY_ID` | `EMPTY` | 0 | Razorpay Key ID unset |
| 29 | `RAZORPAY_KEY_SECRET` | `EMPTY` | 0 | Razorpay Key Secret unset |
| 30 | `RAZORPAY_WEBHOOK_SECRET` | `EMPTY` | 0 | Razorpay webhook secret unset |
| 32 | `TOTP_ENCRYPTION_KEY` | `PRESENT` | 64 | 32-byte hex key for TOTP encryption |
| 33 | `HRMS_INTEGRATION_SECRET` | `PRESENT` | 64 | HMAC secret for CRM ↔ HRMS integration |

---

## 3. `.env.example` Audit

### Issues Found
1. **7 Duplicate Keys** — All 7 `GOOGLE_DRIVE_*` variables appear **twice** (lines 5–11 and lines 17–25):
   - `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET`, `GOOGLE_DRIVE_REDIRECT_URI`, `GOOGLE_DRIVE_ENCRYPTION_KEY`, `GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_DRIVE_PRIVATE_KEY`, `GOOGLE_DRIVE_ADMIN_EMAIL`
2. **Unused Variable in `.env.example`:**
   - `SESSION_SECRET` (line 3, placeholder) — **not referenced anywhere in code**. Code uses `AUTH_SECRET`, which is **missing** from `.env.example`.
3. **33 Variables Referenced in Code but Missing from `.env.example`:**
   - `AUTH_SECRET`, `VAULT_ENCRYPTION_KEY`, `HRMS_BIOMETRIC_ENCRYPTION_KEY`, `MARKETING_ENCRYPTION_KEY`, `MARKETING_ATTRIBUTION_WEBHOOK_SECRET`
   - `APP_URL`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_GA_MEASUREMENT_ID`, `GA4_PROPERTY_ID`
   - `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`, `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_LOGIN_CUSTOMER_ID`, `GOOGLE_ADS_REDIRECT_URI`, `GOOGLE_ADS_CUSTOMER_ID`
   - `META_ADS_ACCESS_TOKEN`, `META_ADS_APP_ID`, `META_ADS_APP_SECRET`, `META_ADS_REDIRECT_URI`, `META_AD_ACCOUNT_ID`, `META_APP_ID`, `META_APP_SECRET`
   - `SALES_CRM_API_URL`, `SALES_CRM_API_KEY`
   - `GOOGLE_DRIVE_CLIENT_EMAIL`, `GOOGLE_DRIVE_REFRESH_TOKEN`
   - `SEED_ADMIN_EMAIL`, `SEED_ADMIN_NAME`, `SEED_ADMIN_PASSWORD`
   - `PERF_LOGS`, `PERF_SLOW_ACTION_MS`, `PERF_SLOW_QUERY_MS`
   - `NODE_ENV` (runtime standard — optional in `.env.example`)

---

## 4. Full Environment Variable Inventory (58 Variables)

| Variable | Category | Used By | Required | `.env` Status | `.env.example` | External Setup | Source | Purpose | Exposure | Priority |
|---|---|---|---|---|---|---|---|---|---|---|
| `DATABASE_URL` | Database | `prisma/schema.prisma` | Yes | `PRESENT` | `PRESENT` | Required | Neon / PostgreSQL | Primary DB connection | Server-only | Critical |
| `AUTH_SECRET` | Auth | `lib/vault.ts`, `passwords/lib/session.ts`, `biometricCrypto.ts` | Yes | `PRESENT` | `MISSING` | Generate locally | `crypto.randomBytes(32)` | Session & HMAC signing | Server-only | Critical |
| `TOTP_ENCRYPTION_KEY` | Security | `features/passwords/lib/totp-server.ts` | Yes (Password Mgr) | `PRESENT` | `EMPTY` | Generate locally | 32-byte hex | Encrypts TOTP secrets | Server-only | High |
| `HRMS_INTEGRATION_SECRET` | Integration | `features/hr/hrms/services/integration/crm-auth.ts` | Yes (CRM↔HRMS) | `PRESENT` | `EMPTY` | Generate shared | Shared HMAC secret | Authenticates CRM↔HRMS requests | Server-only | High |
| `VAULT_ENCRYPTION_KEY` | Security | `lib/vault.ts`, `biometricCrypto.ts` | Conditional | `MISSING` | `MISSING` | Generate locally | 32-byte hex | Dedicated vault cookie/key secret (falls back to `AUTH_SECRET`) | Server-only | High |
| `HRMS_BIOMETRIC_ENCRYPTION_KEY` | Security | `features/hr/hrms/utils/biometricCrypto.ts` | Conditional | `MISSING` | `MISSING` | Generate locally | 32-byte hex | Encrypts face biometric descriptors | Server-only | High |
| `DRIVE_PRIVATE_STORAGE_DIR` | Storage | `features/drive-management/lib/storage.ts` | Yes (Local Drive) | `MISSING` | `PRESENT` | Server path | Ops / disk path | Private file storage root outside `public/` | Server-only | High |
| `GOOGLE_DRIVE_CLIENT_ID` | Google Drive | `drive-management/lib/google-drive/auth.ts` | Conditional | `EMPTY` | `DUPLICATE` | Required | Google Cloud Console | OAuth 2.0 Client ID | Server-only | High |
| `GOOGLE_DRIVE_CLIENT_SECRET` | Google Drive | `drive-management/lib/google-drive/auth.ts` | Conditional | `EMPTY` | `DUPLICATE` | Required | Google Cloud Console | OAuth 2.0 Client Secret | Server-only | High |
| `GOOGLE_DRIVE_REDIRECT_URI` | Google Drive | `drive-management/lib/google-drive/auth.ts` | Conditional | `EMPTY` | `DUPLICATE` | Required | App callback URL | `/api/drive/google/callback` | Server-only | High |
| `GOOGLE_DRIVE_ENCRYPTION_KEY` | Google Drive | `drive-management/lib/google-drive/tokens.ts` | Conditional | `EMPTY` | `DUPLICATE` | Generate locally | 32-byte hex | AES-256-GCM OAuth token encryption | Server-only | High |
| `GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL` | Google Drive | `drive-management/lib/google-drive/auth.ts` | Optional | `EMPTY` | `DUPLICATE` | Optional | GCP Service Account | Service account auth email | Server-only | Medium |
| `GOOGLE_DRIVE_CLIENT_EMAIL` | Google Drive | `drive-management/lib/google-drive/auth.ts` | Optional | `MISSING` | `MISSING` | Optional | GCP Service Account | Legacy alias for service account email | Server-only | Low |
| `GOOGLE_DRIVE_PRIVATE_KEY` | Google Drive | `drive-management/lib/google-drive/auth.ts` | Optional | `EMPTY` | `DUPLICATE` | Optional | GCP Service Account | Service account PEM private key | Server-only | Medium |
| `GOOGLE_DRIVE_ADMIN_EMAIL` | Google Drive | `drive-management/lib/google-drive/auth.ts` | Optional | `EMPTY` | `DUPLICATE` | Optional | Google Workspace | Delegated admin email | Server-only | Low |
| `GOOGLE_DRIVE_REFRESH_TOKEN` | Google Drive | `drive-management/lib/integration.ts` | Optional | `MISSING` | `MISSING` | Optional | OAuth consent | Env-level OAuth status check fallback | Server-only | Low |
| `RAZORPAY_KEY_ID` | Payments | `features/finance/services/razorpay.service.ts` | Conditional | `EMPTY` | `EMPTY` | Required | Razorpay Dashboard | Payment gateway Key ID | Server-only | High |
| `RAZORPAY_KEY_SECRET` | Payments | `features/finance/services/razorpay.service.ts` | Conditional | `EMPTY` | `EMPTY` | Required | Razorpay Dashboard | Payment gateway Key Secret | Server-only | High |
| `RAZORPAY_WEBHOOK_SECRET` | Payments | `features/finance/services/razorpay.service.ts` | Conditional | `EMPTY` | `EMPTY` | Required | Razorpay Webhooks | Webhook HMAC verification | Server-only | High |
| `WHATSAPP_CLOUD_API_TOKEN` | Messaging | `features/finance/services/whatsapp.service.ts` | Conditional | `MISSING` | `EMPTY` | Required | Meta Developers | WhatsApp Cloud API bearer token | Server-only | Medium |
| `WHATSAPP_PHONE_NUMBER_ID` | Messaging | `features/finance/services/whatsapp.service.ts` | Conditional | `MISSING` | `EMPTY` | Required | Meta Developers | WhatsApp sender phone ID | Server-only | Medium |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | Messaging | `features/finance/services/whatsapp.service.ts` | Conditional | `MISSING` | `EMPTY` | Required | Meta Developers | WhatsApp Business Account ID | Server-only | Medium |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Messaging | `app/api/webhooks/whatsapp/route.ts` | Conditional | `MISSING` | `EMPTY` | Generate locally | Meta Webhook config | GET webhook verification challenge | Server-only | Medium |
| `WHATSAPP_APP_SECRET` | Messaging | `features/finance/services/whatsapp.service.ts` | Conditional | `MISSING` | `EMPTY` | Required | Meta Developers | POST webhook signature verification | Server-only | Medium |
| `FINANCE_EMAIL_PROVIDER` | Email | `features/finance/services/email.service.ts` | Conditional | `MISSING` | `EMPTY` | Config choice | `resend` / `relay` | Selects email provider | Server-only | Medium |
| `EMAIL_API_KEY` | Email | `email.service.ts`, `scheduled-report-delivery.service.ts` | Conditional | `MISSING` | `EMPTY` | Required | Resend / Relay | Email provider API key | Server-only | Medium |
| `EMAIL_FROM_ADDRESS` | Email | `email.service.ts`, `notification-email.service.ts` | Conditional | `MISSING` | `EMPTY` | Required | Verified domain | Sender email address | Server-only | Medium |
| `EMAIL_FROM_NAME` | Email | `email.service.ts`, `notification-email.service.ts` | Optional | `MISSING` | `PRESENT` | Not required | App branding | Sender display name | Server-only | Low |
| `EMAIL_RELAY_WEBHOOK_URL` | Email | `email.service.ts`, `scheduled-report-delivery.service.ts` | Optional | `MISSING` | `EMPTY` | Optional | Relay endpoint | Custom email relay webhook URL | Server-only | Low |
| `CRON_SECRET` | Scheduler | `app/api/cron/finance-reminders/route.ts` (+ other cron routes) | Yes (Prod Cron) | `MISSING` | `EMPTY` | Generate locally | Vercel Cron secret | Authenticates cron HTTP triggers | Server-only | High |
| `APP_URL` | App Config | `notification-email.service.ts` | Optional | `MISSING` | `MISSING` | Config | Deployed URL | Server-side base URL for email links | Server-only | Medium |
| `NEXT_PUBLIC_APP_URL` | App Config | `notification-email.service.ts` | Optional | `MISSING` | `MISSING` | Config | Deployed URL | Public base URL fallback | Public frontend | Medium |
| `MARKETING_ENCRYPTION_KEY` | Security | `features/marketing/lib/token-crypto.ts` | Conditional | `MISSING` | `MISSING` | Generate locally | 32-byte hex | Encrypts Marketing OAuth tokens | Server-only | Medium |
| `MARKETING_ATTRIBUTION_WEBHOOK_SECRET` | Marketing | `app/api/marketing/attribution/ingest/route.ts` | Conditional | `MISSING` | `MISSING` | Generate shared | Shared webhook secret | Validates attribution ingest webhook | Server-only | Medium |
| `GOOGLE_ADS_CLIENT_ID` | Marketing | `features/marketing/lib/google-ads/client.ts` | Optional | `MISSING` | `MISSING` | Required for Ads | Google Cloud Console | Google Ads OAuth Client ID | Server-only | Low |
| `GOOGLE_ADS_CLIENT_SECRET` | Marketing | `features/marketing/lib/google-ads/client.ts` | Optional | `MISSING` | `MISSING` | Required for Ads | Google Cloud Console | Google Ads OAuth Client Secret | Server-only | Low |
| `GOOGLE_ADS_DEVELOPER_TOKEN` | Marketing | `features/marketing/lib/google-ads/client.ts` | Optional | `MISSING` | `MISSING` | Required for Ads | Google Ads API Center | Google Ads Developer Token | Server-only | Low |
| `GOOGLE_ADS_REDIRECT_URI` | Marketing | `features/marketing/lib/google-ads/client.ts` | Optional | `MISSING` | `MISSING` | Required for Ads | App callback URL | Google Ads OAuth redirect URI | Server-only | Low |
| `GOOGLE_ADS_LOGIN_CUSTOMER_ID` | Marketing | `features/marketing/lib/google-ads/client.ts` | Optional | `MISSING` | `MISSING` | Optional | Google Ads MCC | Manager account ID | Server-only | Low |
| `GOOGLE_ADS_CUSTOMER_ID` | Marketing | `integration-readiness.service.ts` | Optional | `MISSING` | `MISSING` | Optional | Google Ads | Target Ads customer ID | Server-only | Low |
| `META_ADS_APP_ID` / `META_APP_ID` | Marketing | `features/marketing/lib/meta-ads/client.ts` | Optional | `MISSING` | `MISSING` | Required for Meta | Meta Developers | Meta App ID | Server-only | Low |
| `META_ADS_APP_SECRET` / `META_APP_SECRET` | Marketing | `features/marketing/lib/meta-ads/client.ts` | Optional | `MISSING` | `MISSING` | Required for Meta | Meta Developers | Meta App Secret | Server-only | Low |
| `META_ADS_ACCESS_TOKEN` | Marketing | `features/marketing/lib/meta-ads/client.ts` | Optional | `MISSING` | `MISSING` | Required for Meta | Meta Marketing API | Meta Ads API access token | Server-only | Low |
| `META_ADS_REDIRECT_URI` | Marketing | `features/marketing/lib/meta-ads/client.ts` | Optional | `MISSING` | `MISSING` | Required for Meta | App callback URL | Meta Ads OAuth redirect URI | Server-only | Low |
| `META_AD_ACCOUNT_ID` | Marketing | `features/marketing/lib/meta-ads/client.ts` | Optional | `MISSING` | `MISSING` | Required for Meta | Meta Business Manager | Ad Account ID | Server-only | Low |
| `SALES_CRM_API_URL` | CRM Sync | `features/marketing/lib/crm-connector/client.ts` | Optional | `MISSING` | `MISSING` | Optional | `arthoVista_Crm` URL | External CRM connector endpoint | Server-only | Low |
| `SALES_CRM_API_KEY` | CRM Sync | `features/marketing/lib/crm-connector/client.ts` | Optional | `MISSING` | `MISSING` | Optional | `arthoVista_Crm` key | External CRM connector API key | Server-only | Low |
| `GA4_PROPERTY_ID` | Analytics | `integration-readiness.service.ts` | Optional | `MISSING` | `MISSING` | Optional | Google Analytics 4 | GA4 Property ID | Server-only | Low |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | Analytics | `integration-readiness.service.ts` | Optional | `MISSING` | `MISSING` | Optional | Google Analytics 4 | GA4 Measurement ID | Public frontend | Low |
| `SEED_ADMIN_EMAIL` | Seeding | `prisma/seed.ts` | Dev/Init | `MISSING` | `MISSING` | Local only | Operator | Initial admin seed email | Server-only | Low |
| `SEED_ADMIN_NAME` | Seeding | `prisma/seed.ts` | Dev/Init | `MISSING` | `MISSING` | Local only | Operator | Initial admin seed name | Server-only | Low |
| `SEED_ADMIN_PASSWORD` | Seeding | `prisma/seed.ts` | Dev/Init | `MISSING` | `MISSING` | Local only | Operator | Initial admin seed password | Server-only | Low |
| `PERF_LOGS` | Diagnostics | `lib/perf.ts` | Optional | `MISSING` | `MISSING` | Not required | Flag (`true`/`false`) | Enables slow query/action logs | Server-only | Low |
| `PERF_SLOW_ACTION_MS` | Diagnostics | `lib/perf.ts` | Optional | `MISSING` | `MISSING` | Not required | Threshold (ms) | Slow server action threshold | Server-only | Low |
| `PERF_SLOW_QUERY_MS` | Diagnostics | `lib/perf.ts` | Optional | `MISSING` | `MISSING` | Not required | Threshold (ms) | Slow Prisma query threshold | Server-only | Low |
| `NODE_ENV` | Runtime | Next.js & 21 files | System | Runtime | N/A | Not required | Node / Vercel | Environment mode | Server-only | System |

*(Note: `META_ADS_APP_ID` / `META_APP_ID` and `META_ADS_APP_SECRET` / `META_APP_SECRET` are 4 distinct env keys counted individually in the total of 58.)*

---

## 5. External API Integrations Classification

| Service / API | Classification | External Host(s) | Status |
|---|---|---|---|
| PostgreSQL / Neon (Prisma) | **1. Actively used** | `DATABASE_URL` | `PRESENT` in `.env` |
| Google Drive API (OAuth 2.0 / SA) | **1. Actively used** | `accounts.google.com`, `oauth2.googleapis.com`, `www.googleapis.com` | **Unconfigured** (empty in `.env`) |
| Razorpay Payment Gateway | **1. Actively used** (`razorpay` SDK installed) | Razorpay SDK | **Unconfigured** (empty in `.env`) |
| WhatsApp Business Cloud API | **1. Actively used** | `graph.facebook.com` | **Missing** from `.env` |
| Resend / Custom Email Relay | **1. Actively used** | `api.resend.com` | **Missing** from `.env` |
| Have I Been Pwned (k-anonymity) | **1. Actively used** (no API key needed) | `api.pwnedpasswords.com` | Active (public prefix API) |
| OpenStreetMap Nominatim | **1. Actively used** (no API key needed) | `nominatim.openstreetmap.org` | Active (reverse geocoding) |
| jsDelivr CDN (face-api models) | **1. Actively used** (no API key needed) | `cdn.jsdelivr.net` | Active (client model load) |
| Google Ads API | **2. Configured / optional integration** | `accounts.google.com`, `googleads.googleapis.com` | **Missing** from `.env` |
| Meta Ads / Marketing API | **2. Configured / optional integration** | `www.facebook.com`, `graph.facebook.com` | **Missing** from `.env` |
| ArthoVista Sales CRM Connector | **2. Configured / optional integration** | `SALES_CRM_API_URL` | **Missing** from `.env` |
| GA4 Analytics | **4. Readiness check only** | None wired for ingestion | **Missing** from `.env` |

---

## 6. Security Audit Findings

| Severity | Finding | Location | Recommendation |
|---|---|---|---|
| **HIGH** | **Malformed lines in `.env`** (lines 3 and 5 have no `=`) | `.env:3, 5` | Inspect locally and remove/comment stray text |
| **MEDIUM** | **Dev-only fallback secret** `'local-dev-only-session-key'` when `VAULT_ENCRYPTION_KEY` & `AUTH_SECRET` are unset outside production | `lib/vault.ts:14-23` | Ensure `AUTH_SECRET` / `VAULT_ENCRYPTION_KEY` is always set; consider removing fallback |
| **MEDIUM** | **Shared key fallback chain for biometrics** (`HRMS_BIOMETRIC_ENCRYPTION_KEY` → `VAULT_ENCRYPTION_KEY` → `AUTH_SECRET` → `TOTP_ENCRYPTION_KEY`) | `features/hr/hrms/utils/biometricCrypto.ts:23-41` | Set a dedicated `HRMS_BIOMETRIC_ENCRYPTION_KEY` in production |
| **MEDIUM** | **No centralized startup env validation** (each module validates lazily at call time) | Global (no `lib/env.ts`) | Add a Zod startup validator failing fast on missing required prod vars |
| **LOW** | **Key name mismatch in `.env.example`** (`SESSION_SECRET` unused vs `AUTH_SECRET` required) | `.env.example:3` | Replace `SESSION_SECRET` with `AUTH_SECRET` and deduplicate `GOOGLE_DRIVE_*` |
| **INFO** | **Zero `process.env` references in `'use client'` files** | Verified across repo | Good boundary |
| **INFO** | **Zero real hardcoded API keys found** (`sk_live_...` in `VaultItemFormModal.tsx:624` is a UI placeholder; `rzp_test_`/`rzp_live_` in `razorpay.service.ts` are prefix checks) | Verified | Clean |
| **INFO** | **Only 2 `NEXT_PUBLIC_` variables** (`NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_GA_MEASUREMENT_ID`) — no secrets leaked | Verified | Clean |

---

## 7. Configuration Validation Audit

- There is **no centralized boot-time environment schema** (e.g., `lib/env.ts`).
- `next.config.ts` does not enforce required production variables during build/start.
- Individual modules (`drive-management/lib/google-drive/auth.ts`, `finance/services/razorpay.service.ts`, `hr/hrms/services/integration/crm-auth.ts`, `lib/vault.ts`) validate their own keys cleanly at runtime.
