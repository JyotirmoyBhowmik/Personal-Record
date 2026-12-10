import { NextResponse, type NextRequest } from 'next/server';
import { checkRateLimit } from '../../../api/_lib/security';
import { executeSql, isNeonConfigured } from '../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../src/db/migrate';
import { getNextClientIp } from '../../../src/lib/api-guard';
import { verifyDatabaseSession } from '../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const ip = getNextClientIp(request);
  const rl = checkRateLimit(ip, 'health-check', 30, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded.' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const session = await verifyDatabaseSession(request.headers, ip);
  if (!session) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const startedAt = Date.now();
  let dbConnected = false;
  let schemaVersion = '0020_professional_business_ext.sql';
  try {
    await ensureDatabaseMigrated();
    const res = await executeSql<{ filename: string }>(
      `select filename from schema_migrations order by filename desc limit 1`,
    );
    dbConnected = true;
    if (res.rows[0]?.filename) {
      schemaVersion = res.rows[0].filename;
    }
  } catch {
    dbConnected = false;
  }
  const dbLatencyMs = Math.max(1, Date.now() - startedAt);

  return NextResponse.json(
    {
      status: dbConnected ? 'ok' : 'degraded',
      sessionId: session.id,
      role: session.role,
      dbConnected,
      dbDriver: isNeonConfigured() ? 'neon-postgres' : 'pglite-postgres',
      dbLatencyMs,
      schemaVersion,
      timestamp: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
