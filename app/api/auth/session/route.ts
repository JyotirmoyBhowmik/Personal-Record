import { NextResponse, type NextRequest } from 'next/server';
import { isDatabaseUnavailableError } from '../../../../src/db/index';
import { getResolvedSiteBranding } from '../../../../src/lib/admin-settings';
import { getNextClientIp } from '../../../../src/lib/api-guard';
import { checkDatabaseRateLimit } from '../../../../src/lib/rate-limit';
import {
  getPasswordGateStatus,
  getSecurityGateConfig,
  verifyAdminElevation,
  verifyDatabaseSession,
  verifyLevel2Access,
} from '../../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const ip = getNextClientIp(request);
  const rl = await checkDatabaseRateLimit(ip, 'auth-session', 120, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded.', code: 'RATE_LIMITED' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec), 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const [session, gate, branding, gateConfig] = await Promise.all([
      verifyDatabaseSession(request.headers, ip),
      getPasswordGateStatus(),
      getResolvedSiteBranding(request.headers),
      getSecurityGateConfig(),
    ]);

    if (!session && gate.gateConfigured) {
      return NextResponse.json(
        {
          authenticated: false,
          dbConnected: true,
          role: null,
          siteName: branding.siteName,
          siteDomain: branding.siteDomain,
          gateConfigured: gate.gateConfigured,
          envConfigured: gate.envConfigured,
          source: gate.envConfigured ? 'vercel-env' : 'none',
        },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    let level2 = null;
    let level3 = null;
    if (session?.id) {
      [level2, level3] = await Promise.all([
        verifyLevel2Access(session.id, { touchActivity: false }),
        verifyAdminElevation(session.id, { touchActivity: false }),
      ]);
    }

    return NextResponse.json(
      {
        authenticated: Boolean(session),
        dbConnected: true,
        role: session?.role ?? null,
        sessionId: session?.id ?? null,
        csrfToken: session?.csrfToken ?? null,
        siteName: branding.siteName,
        siteDomain: branding.siteDomain,
        idleLockMinutes: gateConfig.idleLockMinutes,
        level: level3?.elevated ? 3 : level2?.unlocked ? 2 : session ? 1 : 0,
        level2,
        level3,
        gateConfigured: gate.gateConfigured,
        envConfigured: gate.envConfigured,
        source: gate.envConfigured ? 'vercel-env' : 'none',
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    const unavailable = isDatabaseUnavailableError(err);
    return NextResponse.json(
      {
        authenticated: false,
        dbConnected: false,
        code: unavailable ? 'DB_UNAVAILABLE' : 'SESSION_CHECK_FAILED',
        error: unavailable
          ? 'Database unavailable or DATABASE_URL missing. Writes are disabled.'
          : 'Failed to verify session state.',
      },
      { status: unavailable ? 503 : 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
