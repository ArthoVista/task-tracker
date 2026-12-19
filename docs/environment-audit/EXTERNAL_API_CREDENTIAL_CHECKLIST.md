# External API & Credential Checklist — `task-tracker`

Use this checklist to obtain and configure external credentials manually. **No credentials have been created, added, or modified.**

---

## 1. Local Generated Cryptographic Secrets (No External Account Needed)

Generate each secret using `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`:

| Env Variable | Module | Currently in `.env`? | Environments Needed |
|---|---|---|---|
| `AUTH_SECRET` | Auth / Sessions | `PRESENT` | Local, Staging, Prod |
| `TOTP_ENCRYPTION_KEY` | Password Manager (TOTP) | `PRESENT` | Local, Staging, Prod |
| `HRMS_INTEGRATION_SECRET` | CRM ↔ HRMS HMAC Auth | `PRESENT` (must match CRM) | Local, Staging, Prod |
| `VAULT_ENCRYPTION_KEY` | Vault Cookie / Encryption | `MISSING` (falls back to `AUTH_SECRET`) | Staging, Prod (recommended) |
| `HRMS_BIOMETRIC_ENCRYPTION_KEY` | HRMS Face Biometrics | `MISSING` (falls back to other keys) | Staging, Prod (recommended) |
| `GOOGLE_DRIVE_ENCRYPTION_KEY` | Drive OAuth Token AES-256-GCM | `EMPTY` | Local, Staging, Prod (if Drive OAuth enabled) |
| `MARKETING_ENCRYPTION_KEY` | Marketing OAuth Token AES-256-GCM | `MISSING` | Local, Staging, Prod (if Marketing OAuth enabled) |
| `MARKETING_ATTRIBUTION_WEBHOOK_SECRET` | Marketing Attribution Ingest | `MISSING` | Staging, Prod (if CRM attribution webhook enabled) |
| `CRON_SECRET` | Scheduled Cron Routes | `MISSING` | Staging, Prod |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | WhatsApp Webhook GET verify | `MISSING` | Staging, Prod (if WhatsApp enabled) |

---

## 2. Database & Private Storage

1. **PostgreSQL (Neon / Self-hosted)**
   - **Env Var:** `DATABASE_URL` (`PRESENT`)
   - **Source:** Neon Console → Connection String (with SSL)
   - **Environments:** Local, Staging, Prod
2. **Private Local Disk Storage (Drive Vault)**
   - **Env Var:** `DRIVE_PRIVATE_STORAGE_DIR` (`MISSING`)
   - **Source:** Absolute path **outside** `public/` with `0700` permissions
   - **Environments:** Local / VPS / Dedicated Storage (Note: serverless Vercel disk is ephemeral; use Google Drive or object storage in production)

---

## 3. Google Drive API (OAuth 2.0 + Optional Service Account)

- **Why:** Workspace Drive sync, Shared Drives browsing, secure file operations.
- **Module:** `features/drive-management/lib/google-drive/`
- **Current Status:** All `GOOGLE_DRIVE_*` vars are `EMPTY` in `.env`.
- **Where to Obtain:** Google Cloud Console → Enable **Google Drive API** → OAuth Consent Screen → Credentials → OAuth Client ID (Web App).
- **Env Vars:**
  - `GOOGLE_DRIVE_CLIENT_ID`
  - `GOOGLE_DRIVE_CLIENT_SECRET`
  - `GOOGLE_DRIVE_REDIRECT_URI` (e.g. `https://<domain>/api/drive/google/callback`)
  - `GOOGLE_DRIVE_ENCRYPTION_KEY` (32-byte hex generated locally)
- **Optional Service Account:** `GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_DRIVE_PRIVATE_KEY`, `GOOGLE_DRIVE_ADMIN_EMAIL`.
- **Environments:** Local, Staging, Prod.

---

## 4. Razorpay Payment Gateway

- **Why:** Finance invoices, payment links, order creation, and webhook verification.
- **Module:** `features/finance/services/razorpay.service.ts`
- **Current Status:** All 3 vars are `EMPTY` in `.env`.
- **Where to Obtain:** Razorpay Dashboard → Settings → API Keys & Webhooks.
- **Env Vars:**
  - `RAZORPAY_KEY_ID` (`rzp_test_...` for dev/staging, `rzp_live_...` for prod)
  - `RAZORPAY_KEY_SECRET`
  - `RAZORPAY_WEBHOOK_SECRET`
- **Environments:** Local (Test Mode), Staging (Test Mode), Prod (Live Mode).

---

## 5. WhatsApp Business Cloud API (Meta)

- **Why:** Automated finance reminders & notifications via WhatsApp + webhook verification.
- **Module:** `features/finance/services/whatsapp.service.ts`, `app/api/webhooks/whatsapp/route.ts`
- **Current Status:** All 5 vars are `MISSING` from `.env`.
- **Where to Obtain:** Meta for Developers → WhatsApp Business App → API Setup & Webhooks.
- **Env Vars:**
  - `WHATSAPP_CLOUD_API_TOKEN`
  - `WHATSAPP_PHONE_NUMBER_ID`
  - `WHATSAPP_BUSINESS_ACCOUNT_ID`
  - `WHATSAPP_WEBHOOK_VERIFY_TOKEN` (custom secret matched in Meta webhook config)
  - `WHATSAPP_APP_SECRET`
- **Environments:** Staging, Prod (optional locally).

---

## 6. Email Delivery (Resend / Relay)

- **Why:** Finance invoice emails, notification emails, and scheduled analytics reports.
- **Module:** `features/finance/services/email.service.ts`, `features/notifications/services/notification-email.service.ts`, `features/business-analytics/services/scheduled-report-delivery.service.ts`
- **Current Status:** All email vars are `MISSING` from `.env`.
- **Where to Obtain:** [Resend](https://resend.com/) dashboard (API key + verified domain), or your custom relay webhook.
- **Env Vars:**
  - `FINANCE_EMAIL_PROVIDER` (`resend` or `relay`)
  - `EMAIL_API_KEY`
  - `EMAIL_FROM_ADDRESS`
  - `EMAIL_FROM_NAME`
  - `EMAIL_RELAY_WEBHOOK_URL` (only if using custom relay)
  - `APP_URL` / `NEXT_PUBLIC_APP_URL` (base URL for links in emails)
- **Environments:** Staging, Prod (optional locally).

---

## 7. Optional Marketing & Analytics Integrations

Only needed if you activate the Marketing / Analytics modules:

- **Google Ads API:** `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`, `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_REDIRECT_URI`, `GOOGLE_ADS_LOGIN_CUSTOMER_ID`, `GOOGLE_ADS_CUSTOMER_ID` (from Google Cloud Console + Google Ads API Center).
- **Meta Ads API:** `META_ADS_APP_ID` / `META_APP_ID`, `META_ADS_APP_SECRET` / `META_APP_SECRET`, `META_ADS_ACCESS_TOKEN`, `META_ADS_REDIRECT_URI`, `META_AD_ACCOUNT_ID` (from Meta for Developers).
- **External Sales CRM Connector:** `SALES_CRM_API_URL`, `SALES_CRM_API_KEY` (from `arthoVista_Crm`).
- **Google Analytics 4:** `GA4_PROPERTY_ID`, `NEXT_PUBLIC_GA_MEASUREMENT_ID` (from GA4 Admin).

---

## 8. Public APIs Used Without Credentials (No Setup Needed)

- **Have I Been Pwned k-anonymity API** (`api.pwnedpasswords.com`) — Password Watchtower breach prefix check.
- **OpenStreetMap Nominatim** (`nominatim.openstreetmap.org`) — HRMS attendance reverse geocoding.
- **jsDelivr CDN** (`cdn.jsdelivr.net`) — `face-api` model assets.
