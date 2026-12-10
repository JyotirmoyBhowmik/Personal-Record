import { NextResponse, type NextRequest } from 'next/server';
import { getNextClientIp } from '../../../src/lib/api-guard';
import { verifyDatabaseSession } from '../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const ip = getNextClientIp(request);
  const session = await verifyDatabaseSession(request.headers, ip);
  if (!session) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return NextResponse.json(
    { status: 'ok', sessionId: session.id },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
