import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { inspectGoogleDriveEnvConfig } from '@/features/drive-management/lib/google-drive/auth';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export function isAuthorizedDriveCronRequest(
  authHeader: string | null,
  configuredSecret?: string
): boolean {
  const secret = (configuredSecret ?? process.env.CRON_SECRET ?? '').trim();
  if (!secret) return false;

  const header = (authHeader ?? '').trim();
  if (!header.startsWith('Bearer ')) return false;

  const provided = header.slice('Bearer '.length);
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(secret, 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;

  return timingSafeEqual(a, b);
}

async function handleDriveSyncCron(request: NextRequest) {
  const configuredSecret = process.env.CRON_SECRET?.trim() ?? '';
  if (!configuredSecret) {
    return NextResponse.json(
      {
        ok: false,
        status: 'CONFIGURATION_REQUIRED',
        message: 'CRON_SECRET is not configured on the server.',
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (!isAuthorizedDriveCronRequest(request.headers.get('authorization'), configuredSecret)) {
    return NextResponse.json(
      { ok: false, status: 'UNAUTHORIZED', message: 'Invalid cron authorization.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const googleCfg = inspectGoogleDriveEnvConfig();
  if (!googleCfg.anyConfigured) {
    return NextResponse.json(
      {
        ok: true,
        status: 'WAITING_FOR_CREDENTIALS',
        claimedCount: 0,
        succeededCount: 0,
        retriedCount: 0,
        deadLetterCount: 0,
        message: 'Google Drive credentials are not configured yet; sync batch skipped safely.',
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  // Distributed PostgreSQL `DriveSyncJob` queue migration is staged for review in
  // docs/drive-management/migrations/drive_sync_job_proposal.sql and NOT yet applied.
  return NextResponse.json(
    {
      ok: true,
      status: 'STAGED_PENDING_MIGRATION',
      claimedCount: 0,
      succeededCount: 0,
      retriedCount: 0,
      deadLetterCount: 0,
      message:
        'DriveSyncJob migration is staged for review. Apply migration before enabling live cron batch execution.',
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}

// Supports GET (Vercel Cron default) and POST (manual/external trigger)
export async function GET(request: NextRequest) {
  return handleDriveSyncCron(request);
}

export async function POST(request: NextRequest) {
  return handleDriveSyncCron(request);
}
