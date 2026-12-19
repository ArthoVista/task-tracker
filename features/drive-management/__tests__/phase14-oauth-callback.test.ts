import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildGoogleOAuthAuthorizeUrl,
  parseGoogleOAuthCallbackParams,
} from '../lib/google-drive/auth';
import {
  createOAuthStateToken,
  verifyOAuthStateToken,
} from '../lib/google-drive/tokens';

describe('Phase 14: Google Drive OAuth Callback & State Validation Regression', () => {
  it('builds OAuth authorization URL with exact localhost redirect URI, offline consent, and state', () => {
    const { rawState } = createOAuthStateToken();
    const urlStr = buildGoogleOAuthAuthorizeUrl({
      clientId: 'test-client-id.apps.googleusercontent.com',
      redirectUri: 'http://localhost:3000/api/drive/google/callback',
      state: rawState,
      loginHint: 'admin@example.com',
    });

    const parsed = new URL(urlStr);
    assert.equal(parsed.origin, 'https://accounts.google.com');
    assert.equal(
      parsed.searchParams.get('redirect_uri'),
      'http://localhost:3000/api/drive/google/callback'
    );
    assert.equal(parsed.searchParams.get('response_type'), 'code');
    assert.equal(parsed.searchParams.get('access_type'), 'offline');
    assert.equal(parsed.searchParams.get('prompt'), 'consent');
    assert.equal(parsed.searchParams.get('state'), rawState);
  });

  it('parses valid callback code and state (primary and fallback requestUrl)', () => {
    const primary = new URLSearchParams({ code: '  auth-code-123  ', state: ' state-xyz ' });
    const ok1 = parseGoogleOAuthCallbackParams(primary);
    assert.equal(ok1.ok, true);
    if (ok1.ok) {
      assert.equal(ok1.code, 'auth-code-123');
      assert.equal(ok1.state, 'state-xyz');
    }

    // Fallback when proxy/rewrite leaves primary searchParams empty
    const ok2 = parseGoogleOAuthCallbackParams(
      new URLSearchParams(),
      'http://localhost:3000/api/drive/google/callback?code=fb-code&state=fb-state'
    );
    assert.equal(ok2.ok, true);
    if (ok2.ok) {
      assert.equal(ok2.code, 'fb-code');
      assert.equal(ok2.state, 'fb-state');
    }
  });

  it('reports clear non-sensitive errors for missing both, missing code, missing state, and OAuth error', () => {
    const missingBoth = parseGoogleOAuthCallbackParams(
      new URLSearchParams(),
      'http://localhost:3000/api/drive/google/callback'
    );
    assert.equal(missingBoth.ok, false);
    if (!missingBoth.ok) {
      assert.equal(missingBoth.errorType, 'MISSING_BOTH');
      assert.match(missingBoth.message, /Connect Google Drive/i);
    }

    const missingCode = parseGoogleOAuthCallbackParams(new URLSearchParams({ state: 'only-state' }));
    assert.equal(missingCode.ok, false);
    if (!missingCode.ok) assert.equal(missingCode.errorType, 'MISSING_CODE');

    const missingState = parseGoogleOAuthCallbackParams(new URLSearchParams({ code: 'only-code' }));
    assert.equal(missingState.ok, false);
    if (!missingState.ok) assert.equal(missingState.errorType, 'MISSING_STATE');

    const denied = parseGoogleOAuthCallbackParams(
      new URLSearchParams({ error: 'access_denied' })
    );
    assert.equal(denied.ok, false);
    if (!denied.ok) {
      assert.equal(denied.errorType, 'OAUTH_ERROR');
      assert.match(denied.message, /access_denied/);
    }
  });

  it('verifies matching OAuth state hash and rejects invalid/tampered state', () => {
    const { rawState, stateHash } = createOAuthStateToken();
    assert.equal(verifyOAuthStateToken(rawState, stateHash), true);
    assert.equal(verifyOAuthStateToken(`${rawState}tampered`, stateHash), false);
    assert.equal(verifyOAuthStateToken('', stateHash), false);
  });
});
