# Google Drive Authentication Audit — OAuth 2.0 vs Service Account

**Repository:** `/Users/lalit-m4/arthovista/task-tracker`  
**Date:** 2026-12-19  
**Org Policy Context:** `iam.managed.disableServiceAccountKeyCreation` blocks Service Account JSON key creation.

---

## 1. Verdict

**Service Account credentials are NOT required.**  
The existing **Google OAuth 2.0 Web Client** flow (`GOOGLE_DRIVE_CLIENT_ID` + `GOOGLE_DRIVE_CLIENT_SECRET` + `GOOGLE_DRIVE_REDIRECT_URI` + `GOOGLE_DRIVE_ENCRYPTION_KEY`) is completely self-sufficient for both **My Drive** and **Shared Drives**.

---

## 2. Complete Audit of Service Account Variable Usages

| Variable | Exact Code Usages | Required for OAuth? |
|---|---|---|
| `GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL` | `lib/integration.ts:17`, `lib/google-drive/auth.ts:45,52`, `lib/google-drive/sync.ts:274` | **No** (optional fallback only) |
| `GOOGLE_DRIVE_CLIENT_EMAIL` *(legacy alias)* | `lib/integration.ts:17`, `lib/google-drive/auth.ts:46`, `lib/google-drive/sync.ts:275` | **No** (optional fallback only) |
| `GOOGLE_DRIVE_PRIVATE_KEY` | `lib/integration.ts:18`, `lib/google-drive/auth.ts:48,53`, `lib/google-drive/sync.ts:276` | **No** (optional fallback only) |
| `GOOGLE_DRIVE_ADMIN_EMAIL` | `lib/google-drive/auth.ts:49`, `lib/integration.ts:148` (info message) | **No** (optional delegation only) |

---

## 3. Confirmation of Key Requirements

1. **OAuth works without Service Account credentials:**  
   - In `features/drive-management/lib/google-drive/auth.ts`, `getValidWorkspaceGoogleToken()` checks **Path 1 (OAuth in PostgreSQL)** first. Service Account (**Path 2**) is only evaluated when no OAuth connection exists.
   - `inspectGoogleDriveEnvConfig()` computes `anyConfigured = oauthConfigured || serviceAccountConfigured`.
2. **Shared Drive access uses the authenticated user's OAuth permissions:**  
   - `files.ts`, `folders.ts`, `permissions.ts`, and `documents.actions.ts` pass `supportsAllDrives=true` and `includeItemsFromAllDrives=true` using the workspace's encrypted OAuth Bearer token — strictly respecting the connected Google user's membership and permissions.
3. **Startup / Environment Validation (`lib/env.ts`):**  
   - `lib/env.ts` does **not** require `GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_DRIVE_PRIVATE_KEY`, or `GOOGLE_DRIVE_ADMIN_EMAIL` at startup or in production health checks.
4. **Org Policy Compliance:**  
   - Do **not** disable or bypass `iam.managed.disableServiceAccountKeyCreation`. Leave the 3 Service Account variables blank in `.env` and Vercel settings.

---

## 4. Verification Results

- `npx tsc --noEmit` → **0 errors (EXIT 0)**
- `npm run test:drive` → **41 / 41 PASS**
- No encryption keys, OAuth token storage, DB schema, or production data modified.

---

## 5. Remaining Blockers for Live OAuth Testing

1. Populate the **4 OAuth variables** in `.env` / Vercel Settings:
   - `GOOGLE_DRIVE_CLIENT_ID`
   - `GOOGLE_DRIVE_CLIENT_SECRET`
   - `GOOGLE_DRIVE_REDIRECT_URI` (`<origin>/api/drive/google/callback`)
   - `GOOGLE_DRIVE_ENCRYPTION_KEY` (64-hex / 32-byte key generated locally)
2. Ensure the Google account completing OAuth is a member of the target Shared Drive(s).
3. Leave `GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_DRIVE_PRIVATE_KEY`, and `GOOGLE_DRIVE_ADMIN_EMAIL` **empty**.
