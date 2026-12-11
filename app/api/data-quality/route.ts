import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireApiAccess } from '../../../src/lib/api-guard';
import { verifyLevel2Access, writeDatabaseAuditLog } from '../../../src/lib/auth-server';
import {
  applyDataQualityFixServer,
  buildDataQualityReportServer,
  type DataQualityFixAction,
} from '../../../src/lib/data-quality';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FixBodySchema = z.object({
  action: z.enum([
    'delete_orphan_links',
    'archive_unreferenced_attachments',
    'archive_duplicate_assets',
    'archive_duplicate_clients',
    'archive_duplicate_contacts',
  ]),
  ids: z.array(z.string().uuid()).min(1).max(200),
});

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: false,
    routeKey: 'data-quality-read',
    maxPerMinute: 45,
  });
  if (!guard.ok) return guard.response;

  const l2 = await verifyLevel2Access(guard.session.sid);
  try {
    const report = await buildDataQualityReportServer({ level2Unlocked: l2.unlocked });
    return NextResponse.json(
      { ok: true, report },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Could not generate data quality report.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'data-quality-fix',
    maxPerMinute: 30,
  });
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Invalid JSON body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const parsed = FixBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: 'Provide a valid fix action and UUID list.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const l2 = await verifyLevel2Access(guard.session.sid);
  const result = await applyDataQualityFixServer({
    action: parsed.data.action as DataQualityFixAction,
    ids: parsed.data.ids,
    level2Unlocked: l2.unlocked,
    actor: guard.session.role,
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error || 'Could not apply fix.' },
      { status: result.status ?? 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  await writeDatabaseAuditLog({
    actor: guard.session.role,
    action: `data_quality.${parsed.data.action}`,
    target: 'data-quality',
    meta: {
      affectedCount: result.affectedCount,
      idsCount: parsed.data.ids.length,
      sessionId: guard.session.sid,
    },
    ip: guard.ip,
  });

  return NextResponse.json(
    { ok: true, affectedCount: result.affectedCount },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
