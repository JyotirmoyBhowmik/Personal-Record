import { NextResponse, type NextRequest } from 'next/server';
import { checkRateLimit } from '../../../../api/_lib/security';
import { getNextClientIp } from '../../../../src/lib/api-guard';
import {
  authenticateGatePassword,
  getPasswordGateStatus,
  verifySameOriginRequest,
} from '../../../../src/lib/auth-server';
import {
  buildSessionSetCookieHeader,
  isHttpsRequest,
  signSessionToken,
} from '../../../../src/lib/auth-token';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  if (!verifySameOriginRequest(request.headers)) {
    return NextResponse.json(
      { error: 'Cross-origin request blocked.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const ip = getNextClientIp(request);
  const rl = checkRateLimit(ip, 'auth-login', 8, 5 * 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many sign-in attempts. Please wait a few minutes and try again.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(rl.retryAfterSec),
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  const gate = await getPasswordGateStatus();
  if (gate.needsFirstRunSetup) {
    return NextResponse.json(
      { error: 'Password gate is not set up yet. Complete first-run setup first.' },
      { status: 409, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let body: { password?: unknown };
  try {
    body = (await request.json()) as { password?: unknown };
  } catch {
    return NextResponse.json(
      { error: 'Invalid request body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const password = typeof body.password === 'string' ? body.password : '';
  if (!password || password.length > 256) {
    return NextResponse.json(
      { error: 'Please enter a valid password.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const result = await authenticateGatePassword(password);
  if (!result.ok) {
    return NextResponse.json(
      { error: 'Incorrect password.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const token = await signSessionToken(result.role);
  const secure = isHttpsRequest(request.headers, request.url);
  const res = NextResponse.json(
    { ok: true, role: result.role },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  res.headers.set('Set-Cookie', buildSessionSetCookieHeader(token, { secure }));
  return res;
}
