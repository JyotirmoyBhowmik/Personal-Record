import { NextResponse, type NextRequest } from 'next/server';
import { checkRateLimit } from '../../../../api/_lib/security';
import { getNextClientIp } from '../../../../src/lib/api-guard';
import {
  claimFirstRunPassword,
  createDatabaseSessionOnLogin,
  verifySameOriginRequest,
} from '../../../../src/lib/auth-server';
import {
  buildSessionSetCookieHeader,
  signSessionToken,
} from '../../../../src/lib/auth-token';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  if (!verifySameOriginRequest(request.headers, request.url)) {
    return NextResponse.json(
      { error: 'Cross-origin request blocked.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const ip = getNextClientIp(request);
  const rl = checkRateLimit(ip, 'auth-setup', 5, 5 * 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many setup attempts. Please wait and try again.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(rl.retryAfterSec),
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  let body: { password?: unknown; confirmPassword?: unknown };
  try {
    body = (await request.json()) as { password?: unknown; confirmPassword?: unknown };
  } catch {
    return NextResponse.json(
      { error: 'Invalid request body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const password = typeof body.password === 'string' ? body.password : '';
  const confirmPassword =
    typeof body.confirmPassword === 'string' ? body.confirmPassword : password;

  if (password.length < 8 || password.length > 256) {
    return NextResponse.json(
      { error: 'Password must be at least 8 characters long.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  if (password !== confirmPassword) {
    return NextResponse.json(
      { error: 'Passwords do not match.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const claim = await claimFirstRunPassword(password);
  if (!claim.ok) {
    return NextResponse.json(
      { error: claim.error || 'Setup is no longer available.' },
      { status: 409, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const { sid, maxAgeSeconds, csrfToken } = await createDatabaseSessionOnLogin({
    role: 'admin',
    rawIp: ip,
    userAgent: request.headers.get('user-agent'),
    scope: 'setup',
  });
  const token = await signSessionToken('admin', { sid, maxAgeSeconds });
  const res = NextResponse.json(
    { ok: true, role: 'admin', sessionId: sid, csrfToken },
    { status: 201, headers: { 'Cache-Control': 'no-store' } },
  );
  res.headers.set(
    'Set-Cookie',
    buildSessionSetCookieHeader(token, { maxAgeSeconds, sameSite: 'Strict' }),
  );
  return res;
}
