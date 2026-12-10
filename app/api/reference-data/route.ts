import { NextResponse, type NextRequest } from 'next/server';
import { loadAllResolvedSettings } from '../../../src/lib/admin-settings';
import { requireApiAccess } from '../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Level 3 endpoint exposing admin-managed reference tables
 * (tax slabs, GST rates, price tables, surcharge, 87A rebate, cess).
 */
export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: false,
    routeKey: 'reference-data-get',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  try {
    const { referenceData, clientMap } = await loadAllResolvedSettings();
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'admin.reference_data_viewed',
      target: 'reference_data',
      meta: { sessionId: guard.session.sid },
      ip: guard.ip,
    });
    return NextResponse.json(
      {
        ok: true,
        source: clientMap['reference.data_json']?.source ?? 'default',
        verificationNotice:
          referenceData.verificationNotice ??
          'Verify with the Income Tax Department (incometaxindia.gov.in)',
        referenceData,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return NextResponse.json(
      { error: 'Could not load reference tables.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
