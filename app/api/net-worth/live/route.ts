import { NextResponse, type NextRequest } from 'next/server';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { NetWorthSnapshotActionSchema, buildApiError } from '../../../../src/db/validation';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import {
  captureNetWorthSnapshot,
  computeLiveNetWorthBreakdown,
} from '../../../../src/lib/net-worth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/net-worth/live
 * Level 2 protected live Net Worth breakdown (Investments + Assets & Items + Manual Bank/Gold/Property
 * minus Loans + Card Dues) + historical monthly snapshots.
 */
export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'net-worth',
    requireCsrf: false,
    routeKey: 'net-worth-live',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  await ensureDatabaseMigrated();
  const [live, snapshotsRes] = await Promise.all([
    computeLiveNetWorthBreakdown(),
    executeSql<{
      id: string;
      snapshot_date: string;
      snapshot_month: string | null;
      source: string;
      total_assets: string;
      total_liabilities: string;
      net_worth: string;
      breakdown: Record<string, unknown>;
      notes: string | null;
    }>(
      `select id::text, snapshot_date::text, snapshot_month, source,
              total_assets::text, total_liabilities::text, net_worth::text,
              breakdown, notes
       from net_worth_snapshots
       where archived_at is null
       order by snapshot_date asc
       limit 60`,
    ),
  ]);

  return NextResponse.json(
    {
      live,
      snapshots: snapshotsRes.rows.map((r) => ({
        id: r.id,
        snapshotDate: r.snapshot_date.slice(0, 10),
        snapshotMonth: r.snapshot_month || r.snapshot_date.slice(0, 7),
        source: r.source,
        totalAssets: Number(r.total_assets) || 0,
        totalLiabilities: Number(r.total_liabilities) || 0,
        netWorth: Number(r.net_worth) || 0,
        breakdown: r.breakdown || {},
        notes: r.notes || '',
      })),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

/**
 * POST /api/net-worth/live
 * Level 2 + CSRF protected manual snapshot capture.
 */
export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'net-worth',
    requireCsrf: true,
    routeKey: 'net-worth-snapshot',
    maxPerMinute: 20,
  });
  if (!guard.ok) return guard.response;

  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const parsed = NetWorthSnapshotActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      buildApiError('VALIDATION_ERROR', 'Invalid snapshot payload.'),
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const result = await captureNetWorthSnapshot({
    source: 'manual',
    snapshotDate: parsed.data.snapshotDate,
    notes: parsed.data.notes,
  });

  await writeDatabaseAuditLog({
    actor: guard.session.role === 'admin' ? 'admin' : 'user',
    action: 'net_worth.snapshot_captured',
    target: `net_worth_snapshots:${result.id}`,
    meta: { snapshotMonth: result.snapshotMonth, updatedExisting: result.updatedExisting },
    ip: guard.ip,
  });

  return NextResponse.json(
    { ok: true, ...result },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
