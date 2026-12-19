# Google Drive OAuth 2.0 & Private Storage Setup Guide

This guide covers server-side configuration for the **Drive Management** module in `/Users/lalit-m4/arthovista/task-tracker`.

> **Security Rule:** Never commit real credentials, OAuth secrets, refresh tokens, or private keys to Git, frontend code (`NEXT_PUBLIC_*`), or logs.

---

## 1. Environment Variables Required

Add these variables to your server environment (`.env` locally, or Vercel/server secrets in production):

### Private Local Document Storage (Mandatory for Local Vault Uploads)
```env
DRIVE_PRIVATE_STORAGE_DIR=/absolute/path/outside/public
```
- Must be an absolute directory **outside** `public/`.
- Server process must have read/write permissions (`0700` directory, `0600` files).
- If unset or pointing inside `public/`, uploads fail safely and `checkPrivateStorageHealth()` reports unhealthy without exposing filesystem paths.

### Google Drive OAuth 2.0 (Workspace-Level Connection)
```env
GOOGLE_DRIVE_CLIENT_ID=<your-google-oauth-client-id>
GOOGLE_DRIVE_CLIENT_SECRET=<your-google-oauth-client-secret>
GOOGLE_DRIVE_REDIRECT_URI=https://your-domain.com/api/drive/google/callback
GOOGLE_DRIVE_ENCRYPTION_KEY=<64-hex-chars-or-32-byte-base64-secret>
```

Generate a strong `GOOGLE_DRIVE_ENCRYPTION_KEY` (32 bytes for AES-256-GCM):
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Optional: Google Service Account (Domain-Wide Delegation)
```env
GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL=<service-account>@<project>.iam.gserviceaccount.com
GOOGLE_DRIVE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
GOOGLE_DRIVE_ADMIN_EMAIL=<delegated-workspace-admin>@yourdomain.com
```

---

## 2. Google Cloud Console Setup

1. Open [Google Cloud Console](https://console.cloud.google.com/).
2. Create or select a dedicated project for ArthoVista Drive Management.
3. Navigate to **APIs & Services → Library** and enable **Google Drive API**.
4. Navigate to **APIs & Services → OAuth consent screen**:
   - Select **Internal** (for Google Workspace orgs) or **External** (add test users before verification).
   - Add app name, support email, and developer contact email.
   - Add the minimum required scope:
     - `https://www.googleapis.com/auth/drive`
5. Navigate to **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - Authorized redirect URIs:
     - Local dev: `http://localhost:3000/api/drive/google/callback`
     - Production: `https://<your-domain>/api/drive/google/callback`
6. Copy the **Client ID** and **Client Secret** into your server environment variables.

---

## 3. Token Security & Lifecycle

- OAuth `state` tokens are verified with timing-safe hash comparisons and expiry checks inside `/api/drive/google/callback`.
- Access and refresh tokens are encrypted at rest using **AES-256-GCM** with `workspaceId` bound as Additional Authenticated Data (AAD), preventing cross-workspace ciphertext reuse.
- `getValidWorkspaceGoogleToken(workspaceId)` uses **per-workspace single-flight locking** so concurrent API calls never trigger racing refresh requests.
- Revoked or expired refresh tokens transition the workspace integration status to `TOKEN_EXPIRED` / `REAUTH_REQUIRED`.

---

## 4. Shared Drives Support

- Shared Drive API queries include `supportsAllDrives=true` and `includeItemsFromAllDrives=true`.
- Permissions respect Google Workspace Shared Drive roles alongside ArthoVista's internal folder RBAC layer.

---

## 5. Manual Live-Testing Checklist (After Credentials Are Configured)

Only run these after explicit authorization and completing the environment setup above:

1. Open `/admin/drive-management/shared-drives` as a Workspace Admin.
2. Verify connection status shows `NOT_CONNECTED` before OAuth (never falsely `CONNECTED`).
3. Click **Connect Google Drive** and complete consent in Google.
4. Confirm redirect back succeeds and connection status becomes `CONNECTED` with the connected email.
5. Verify **My Drive** and **Shared Drives** list properly.
6. Run a read-only **Health Check** and confirm tokens are never returned in network responses or console logs.
7. Test a single non-sensitive test file upload/download inside a dedicated test folder.
8. Test **Disconnect** and confirm tokens are cleared and status returns to `DISCONNECTED` / `NOT_CONNECTED`.
