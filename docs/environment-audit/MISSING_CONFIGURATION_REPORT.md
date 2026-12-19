# Missing Configuration & Remediation Plan — `task-tracker`

> **Read-Only Audit:** No changes were made to `.env`, `.env.example`, or source code.

---

## 1. Critical / Immediate Fixes (`.env` Hygiene & Core Runtime)

1. **Remove malformed lines in `.env` (lines 3 and 5)** — neither line contains `=`.
2. **Replace unused `SESSION_SECRET` in `.env.example`** with `AUTH_SECRET`.
3. **Deduplicate `GOOGLE_DRIVE_*` in `.env.example`** — lines 5–11 are duplicated at lines 17–25.
4. **Set `CRON_SECRET`** in Staging & Production to protect `/api/cron/*` endpoints.

---

## 2. High-Priority Missing / Empty Variables

| Variable | Current Status | Action Required |
|---|---|---|
| `DRIVE_PRIVATE_STORAGE_DIR` | `MISSING` in `.env` | Set absolute path outside `public/` (for local/VPS storage) |
| `GOOGLE_DRIVE_CLIENT_ID` | `EMPTY` in `.env` | Populate from Google Cloud Console |
| `GOOGLE_DRIVE_CLIENT_SECRET` | `EMPTY` in `.env` | Populate from Google Cloud Console |
| `GOOGLE_DRIVE_REDIRECT_URI` | `EMPTY` in `.env` | Set `/api/drive/google/callback` URL |
| `GOOGLE_DRIVE_ENCRYPTION_KEY` | `EMPTY` in `.env` | Generate 32-byte hex key |
| `RAZORPAY_KEY_ID` | `EMPTY` in `.env` | Populate Test/Live Key ID |
| `RAZORPAY_KEY_SECRET` | `EMPTY` in `.env` | Populate Test/Live Key Secret |
| `RAZORPAY_WEBHOOK_SECRET` | `EMPTY` in `.env` | Populate from Razorpay Webhooks |
| `VAULT_ENCRYPTION_KEY` | `MISSING` in `.env` | Recommended dedicated 32-byte key (currently falls back to `AUTH_SECRET`) |
| `HRMS_BIOMETRIC_ENCRYPTION_KEY` | `MISSING` in `.env` | Recommended dedicated 32-byte key (currently falls back to other keys) |

---

## 3. Medium-Priority Missing Variables (Feature-Specific)

- **Email Delivery:** `FINANCE_EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME`, `EMAIL_RELAY_WEBHOOK_URL`, `APP_URL`, `NEXT_PUBLIC_APP_URL`
- **WhatsApp Cloud API:** `WHATSAPP_CLOUD_API_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`
- **Marketing Security:** `MARKETING_ENCRYPTION_KEY`, `MARKETING_ATTRIBUTION_WEBHOOK_SECRET`

---

## 4. Optional / Low-Priority Missing Variables

- **Google Drive Service Account:** `GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_DRIVE_CLIENT_EMAIL`, `GOOGLE_DRIVE_PRIVATE_KEY`, `GOOGLE_DRIVE_ADMIN_EMAIL`, `GOOGLE_DRIVE_REFRESH_TOKEN`
- **Google Ads:** `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`, `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_REDIRECT_URI`, `GOOGLE_ADS_LOGIN_CUSTOMER_ID`, `GOOGLE_ADS_CUSTOMER_ID`
- **Meta Ads:** `META_ADS_APP_ID`, `META_APP_ID`, `META_ADS_APP_SECRET`, `META_APP_SECRET`, `META_ADS_ACCESS_TOKEN`, `META_ADS_REDIRECT_URI`, `META_AD_ACCOUNT_ID`
- **CRM Connector:** `SALES_CRM_API_URL`, `SALES_CRM_API_KEY`
- **GA4 Analytics:** `GA4_PROPERTY_ID`, `NEXT_PUBLIC_GA_MEASUREMENT_ID`
- **Seeding (local only):** `SEED_ADMIN_EMAIL`, `SEED_ADMIN_NAME`, `SEED_ADMIN_PASSWORD`
- **Performance Diagnostics:** `PERF_LOGS`, `PERF_SLOW_ACTION_MS`, `PERF_SLOW_QUERY_MS`

---

## 5. Recommended Implementation Order (When Approved)

1. Clean `.env` malformed lines (L3, L5) and update `.env.example` (remove duplicates, swap `SESSION_SECRET` → `AUTH_SECRET`, add all missing documented vars with safe empty/placeholder values).
2. Generate local cryptographic keys (`GOOGLE_DRIVE_ENCRYPTION_KEY`, `VAULT_ENCRYPTION_KEY`, `HRMS_BIOMETRIC_ENCRYPTION_KEY`, `CRON_SECRET`, `MARKETING_ENCRYPTION_KEY`).
3. Configure `DRIVE_PRIVATE_STORAGE_DIR` (outside `public/`) for local/VPS environments.
4. Populate external API credentials for **Google Drive OAuth**, **Razorpay**, **Email (Resend/Relay)**, and **WhatsApp Cloud API** as needed.
5. Add a centralized Zod startup validator (`lib/env.ts`) that fails fast on missing critical production variables.
6. Run `npm run test:drive`, `npm run test:passwords`, and `npx tsc --noEmit` after configuration changes.
