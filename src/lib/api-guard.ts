import { NextResponse, type NextRequest } from 'next/server';
import { checkRateLimit } from '../../api/_lib/security';
import { verifyDatabaseSession, verifySameOriginRequest } from './auth-server';
import { getSessionVersion, type SessionPayload } from './auth-token';
import { getTrustedClientIp } from './ip-subnet';

export function getNextClientIp(request: NextRequest): string {
  return getTrustedClientIp(request.headers);
}

export interface GuardResult {
  ok: true;
  session: SessionPayload;
  ip: string;
}

export interface GuardFailure {
  ok: false;
  response: NextResponse;
}

/**
 * Defense-in-depth guard for all protected mutating /api/* routes (Requirement 4):
 * 1. Re-verifies the session against the Postgres `sessions` table (`revoked_at is null and expires_at > now()`)
 * 2. Verifies same-origin Origin/Host (or X-Requested-With) to prevent CSRF
 * 3. Enforces per-IP sliding-window rate limiting using the platform-trusted client IP
 */
export async function requireAuthenticatedApiPost(
  request: NextRequest,
  routeKey: string,
  maxPerMinute: number,
): Promise<GuardResult | GuardFailure> {
  const ip = getNextClientIp(request);
  const dbSession = await verifyDatabaseSession(request.headers, ip);

  if (!dbSession) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Authentication required. Please sign in.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      ),
    };
  }

  if (!verifySameOriginRequest(request.headers)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Cross-origin request blocked.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      ),
    };
  }

  const rl = checkRateLimit(ip, routeKey, maxPerMinute, 60_000);
  if (!rl.allowed) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Rate limit exceeded. Please try again shortly.' },
        {
          status: 429,
          headers: {
            'Retry-After': String(rl.retryAfterSec),
            'Cache-Control': 'no-store',
          },
        },
      ),
    };
  }

  const now = Math.floor(Date.now() / 1000);
  return {
    ok: true,
    session: {
      role: dbSession.role,
      sid: dbSession.id,
      v: getSessionVersion(),
      iat: now,
      exp: now + 3600,
    },
    ip,
  };
}
