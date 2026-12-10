import { NextResponse, type NextRequest } from 'next/server';
import { loadAllResolvedSettings } from '../../../src/lib/admin-settings';
import { getNextClientIp } from '../../../src/lib/api-guard';
import { verifyDatabaseSession } from '../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Authenticated read-only endpoint exposing admin-managed reference tables
 * (Indian tax slabs, surcharge, 87A rebate, cess, GST rates) to client calculators.
 */
export async function GET(request: NextRequest) {
  const ip = getNextClientIp(request);
  const session = await verifyDatabaseSession(request.headers, ip);
  if (!session) {
    return NextResponse.json(
      { error: 'Valid active session required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const { referenceData, clientMap } = await loadAllResolvedSettings();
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
