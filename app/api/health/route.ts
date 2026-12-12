import { NextResponse, type NextRequest } from 'next/server';
import { executeSql, isDatabaseUnavailableError, isNeonConfigured } from '../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../src/db/migrate';
import { requireApiAccess } from '../../../src/lib/api-guard';
import { getDbObservabilitySnapshot } from '../../../src/lib/observability';
import { diagnoseDatabaseAndAppRegions } from '../../../src/lib/region-diagnostics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: false,
    routeKey: 'health-check',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  const { session } = guard;
  const startedAt = Date.now();

  try {
    await ensureDatabaseMigrated();

    const [migrationRes, outboxRes, cronRes] = await Promise.all([
      executeSql<{ filename: string; applied_at: string }>(
        `select filename, applied_at from schema_migrations order by filename desc limit 1`,
      ),
      executeSql<{ status: string; cnt: number }>(
        `select status, count(*)::int as cnt from notifications_outbox group by status`,
      ),
      executeSql<{ value: string | null }>(
        `select value from app_settings where key = 'cron.last_daily_run' limit 1`,
      ),
    ]);

    const schemaVersion = migrationRes.rows[0]?.filename ?? 'unknown';
    const counts = new Map(outboxRes.rows.map((r) => [r.status, Number(r.cnt)]));
    const pending = counts.get('pending') ?? 0;
    const sending = counts.get('sending') ?? 0;
    const failed = counts.get('failed') ?? 0;
    const sent = counts.get('sent') ?? 0;

    let lastCronRun: {
      ranAt: string | null;
      alertsFound?: number;
      outboxQueued?: number;
      sent?: number;
      failed?: number;
    } = { ranAt: null };
    try {
      const rawCron = cronRes.rows[0]?.value;
      if (rawCron) lastCronRun = JSON.parse(rawCron);
    } catch {
      lastCronRun = { ranAt: null };
    }

    const dbLatencyMs = Math.max(1, Math.round(Date.now() - startedAt));
    const regionDiag = diagnoseDatabaseAndAppRegions();

    return NextResponse.json(
      {
        status: 'ok',
        sessionId: session.sid,
        role: session.role,
        dbConnected: true,
        dbDriver: isNeonConfigured() ? 'neon-postgres' : 'pglite-test',
        dbLatencyMs,
        appRegion: regionDiag.appRegion,
        neonRegion: regionDiag.neonRegion,
        expectedVercelRegion: regionDiag.expectedVercelRegion,
        regionStatus: regionDiag.status,
        regionWarning: regionDiag.warning,
        latencyMetrics: getDbObservabilitySnapshot(),
        schemaVersion,
        lastCronRun,
        outboxBacklog: {
          pending,
          sending,
          failed,
          sent,
          totalPending: pending + sending,
        },
        timestamp: new Date().toISOString(),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    const unavailable = isDatabaseUnavailableError(err);
    const dbLatencyMs = Math.max(1, Date.now() - startedAt);
    return NextResponse.json(
      {
        status: 'error',
        error: unavailable
          ? 'Database unavailable or DATABASE_URL missing.'
          : 'Database health check failed.',
        code: unavailable ? 'DB_UNAVAILABLE' : 'HEALTH_CHECK_FAILED',
        sessionId: session.sid,
        role: session.role,
        dbConnected: false,
        dbDriver: isNeonConfigured() ? 'neon-postgres' : 'unconfigured',
        dbLatencyMs,
        schemaVersion: null,
        lastCronRun: { ranAt: null },
        outboxBacklog: { pending: 0, sending: 0, failed: 0, sent: 0, totalPending: 0 },
        timestamp: new Date().toISOString(),
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
