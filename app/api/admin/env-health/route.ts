import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/rbac';
import { buildSafeEnvHealthPayload } from '@/lib/env';

export async function GET() {
  try {
    await requireAdmin();
  } catch (err) {
    const status = err instanceof AuthError ? err.status : 401;
    const message =
      status === 403 ? 'Forbidden: Admin access required.' : 'Unauthorized.';
    return NextResponse.json(
      { ok: false, error: message },
      {
        status,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      }
    );
  }

  const payload = buildSafeEnvHealthPayload();
  return NextResponse.json(payload, {
    status: payload.valid ? 200 : 503,
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}
