import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { getNextClientIp } from '../../../../src/lib/api-guard';
import {
  getSecurityGateConfig,
  writeDatabaseAuditLog,
} from '../../../../src/lib/auth-server';
import { runDailyAlertScanAndDigest } from '../../../../src/lib/outbox-worker';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function verifyCronBearerHeader(authHeader: string | null): boolean {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret || cronSecret.length < 16) return false;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const supplied = authHeader.slice('Bearer '.length).trim();
  if (!supplied) return false;

  const a = crypto.createHash('sha256').update(supplied, 'utf8').digest();
  const b = crypto.createHash('sha256').update(cronSecret, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

async function handleCronRequest(
  request: NextRequest,
  context: { params: Promise<{ task?: string[] }> },
) {
  const ip = getNextClientIp(request);
  const cfg = await getSecurityGateConfig();

  if (!cfg.cronExceptionEnabled) {
    return NextResponse.json(
      { error: 'Cron endpoint exception is disabled in security settings.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (!verifyCronBearerHeader(request.headers.get('authorization'))) {
    return NextResponse.json(
      { error: 'Unauthorized cron request.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  await ensureDatabaseMigrated();
  const { task } = await context.params;
  const taskName = (task?.[0] || 'daily').toLowerCase();

  // Prune expired sessions
  const expiredSessions = await executeSql(
    `update sessions
     set revoked_at = now()
     where revoked_at is null and expires_at <= now()`,
  );

  if (taskName === 'daily') {
    const digestResult = await runDailyAlertScanAndDigest({ ip });
    return NextResponse.json(
      {
        ok: true,
        task: 'daily',
        expiredSessionsRevoked: expiredSessions.rowCount,
        ...digestResult,
        executedAt: digestResult.scannedAt,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  await writeDatabaseAuditLog({
    actor: 'cron',
    action: `cron.${taskName}`,
    target: taskName,
    meta: { expiredSessionsRevoked: expiredSessions.rowCount },
    ip,
  });

  return NextResponse.json(
    {
      ok: true,
      task: taskName,
      expiredSessionsRevoked: expiredSessions.rowCount,
      executedAt: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ task?: string[] }> },
) {
  return handleCronRequest(request, context);
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ task?: string[] }> },
) {
  return handleCronRequest(request, context);
}
