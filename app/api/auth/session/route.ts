import { NextResponse, type NextRequest } from 'next/server';
import { getNextClientIp } from '../../../../src/lib/api-guard';
import {
  getPasswordGateStatus,
  verifyDatabaseSession,
} from '../../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const ip = getNextClientIp(request);
  const [session, gate] = await Promise.all([
    verifyDatabaseSession(request.headers, ip),
    getPasswordGateStatus(),
  ]);

  if (!session && gate.gateConfigured) {
    return NextResponse.json(
      {
        authenticated: false,
        role: null,
        gateConfigured: gate.gateConfigured,
        needsFirstRunSetup: gate.needsFirstRunSetup,
        envConfigured: gate.envConfigured,
        source: gate.envConfigured ? 'vercel-env' : gate.claimedConfigured ? 'claimed-db' : 'none',
      },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return NextResponse.json(
    {
      authenticated: Boolean(session),
      role: session?.role ?? null,
      sessionId: session?.id ?? null,
      gateConfigured: gate.gateConfigured,
      needsFirstRunSetup: gate.needsFirstRunSetup,
      envConfigured: gate.envConfigured,
      source: gate.envConfigured ? 'vercel-env' : gate.claimedConfigured ? 'claimed-db' : 'none',
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
