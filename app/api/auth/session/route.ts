import { NextResponse, type NextRequest } from 'next/server';
import { getPasswordGateStatus, verifyRequestSession } from '../../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const [session, gate] = await Promise.all([
    verifyRequestSession(request.headers),
    getPasswordGateStatus(),
  ]);

  return NextResponse.json(
    {
      authenticated: Boolean(session),
      role: session?.role ?? null,
      gateConfigured: gate.gateConfigured,
      needsFirstRunSetup: gate.needsFirstRunSetup,
      envConfigured: gate.envConfigured,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
