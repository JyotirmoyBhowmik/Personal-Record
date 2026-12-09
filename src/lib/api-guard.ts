import { NextResponse, type NextRequest } from 'next/server';
import { checkRateLimit } from '../../api/_lib/security';
import { isPasswordGateEnforced } from '../../proxy';
import { verifyRequestSession, verifySameOriginRequest } from './auth-server';
import type { SessionPayload } from './auth-token';

export function getNextClientIp(request: NextRequest): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff && xff.trim()) return xff.split(',')[0].trim();
  const realIp = request.headers.get('x-real-ip');
  if (realIp && realIp.trim()) return realIp.trim();
  return 'unknown';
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
 * Defense-in-depth guard for all protected mutating /api/* routes:
 * 1. Verifies signed HttpOnly session cookie when password gate is enforced
 * 2. Verifies same-origin Origin/Host (or X-Requested-With) to prevent CSRF
 * 3. Enforces per-IP sliding-window rate limiting
 */
export async function requireAuthenticatedApiPost(
  request: NextRequest,
  routeKey: string,
  maxPerMinute: number,
): Promise<GuardResult | GuardFailure> {
  const enforceGate = isPasswordGateEnforced();
  let session = await verifyRequestSession(request.headers);

  if (enforceGate && !session) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Authentication required. Please sign in.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      ),
    };
  }

  if (!session) {
    const now = Math.floor(Date.now() / 1000);
    session = {
      role: 'admin',
      v: '1',
      iat: now,
      exp: now + 3600,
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

  const ip = getNextClientIp(request);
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

  return { ok: true, session, ip };
}
