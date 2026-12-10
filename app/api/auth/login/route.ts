import { NextResponse, type NextRequest } from 'next/server';
import { getNextClientIp } from '../../../../src/lib/api-guard';
import {
  authenticateGatePassword,
  createDatabaseSessionOnLogin,
  getPasswordGateStatus,
  isDatabaseIpBlocked,
  recordDatabaseLoginFailure,
  verifySameOriginRequest,
} from '../../../../src/lib/auth-server';
import {
  buildSessionSetCookieHeader,
  signSessionToken,
} from '../../../../src/lib/auth-token';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_LOGIN_DELAY_MS = 400;
const GENERIC_AUTH_ERROR = 'Invalid credentials.';
const LOCKED_SUBNET_ERROR =
  'Access from this network subnet is temporarily locked due to repeated failed attempts.';

async function enforceFixedAttemptDelay(startedAtMs: number): Promise<void> {
  const configured = Number(process.env.LOGIN_FIXED_DELAY_MS);
  const targetMs =
    Number.isFinite(configured) && configured >= 0 ? configured : DEFAULT_LOGIN_DELAY_MS;
  const elapsed = Date.now() - startedAtMs;
  const remaining = targetMs - elapsed;
  if (remaining > 0) {
    await new Promise((resolve) => setTimeout(resolve, remaining));
  }
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now();

  if (!verifySameOriginRequest(request.headers)) {
    await enforceFixedAttemptDelay(startedAt);
    return NextResponse.json(
      { ok: false, error: GENERIC_AUTH_ERROR },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const ip = getNextClientIp(request);
  const userAgent = request.headers.get('user-agent');

  // 1. Check is_ip_blocked first
  if (await isDatabaseIpBlocked(ip)) {
    await enforceFixedAttemptDelay(startedAt);
    return NextResponse.json(
      {
        ok: false,
        locked: true,
        code: 'SUBNET_LOCKED',
        error: LOCKED_SUBNET_ERROR,
      },
      { status: 423, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const gate = await getPasswordGateStatus();
  if (gate.needsFirstRunSetup) {
    await enforceFixedAttemptDelay(startedAt);
    return NextResponse.json(
      { ok: false, error: GENERIC_AUTH_ERROR },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let body: { password?: unknown };
  try {
    body = (await request.json()) as { password?: unknown };
  } catch {
    await enforceFixedAttemptDelay(startedAt);
    return NextResponse.json(
      { ok: false, error: GENERIC_AUTH_ERROR },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const password = typeof body.password === 'string' ? body.password : '';
  if (!password || password.length > 256) {
    const failure = await recordDatabaseLoginFailure(ip, userAgent, 'site');
    await enforceFixedAttemptDelay(startedAt);
    return NextResponse.json(
      {
        ok: false,
        locked: failure.isLocked,
        attemptsLeft: failure.attemptsLeft,
        error: failure.isLocked ? LOCKED_SUBNET_ERROR : GENERIC_AUTH_ERROR,
      },
      { status: failure.isLocked ? 423 : 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // 2. Verify password with constant-time comparison
  const result = await authenticateGatePassword(password);
  if (!result.ok) {
    const failure = await recordDatabaseLoginFailure(ip, userAgent, 'site');
    await enforceFixedAttemptDelay(startedAt);
    return NextResponse.json(
      {
        ok: false,
        locked: failure.isLocked,
        attemptsLeft: failure.attemptsLeft,
        error: failure.isLocked ? LOCKED_SUBNET_ERROR : GENERIC_AUTH_ERROR,
      },
      { status: failure.isLocked ? 423 : 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // 3. On success: register_login_success(ip), create sessions row, issue __Host-session JWT, write audit_log
  const { sid, maxAgeSeconds } = await createDatabaseSessionOnLogin({
    role: result.role,
    rawIp: ip,
    userAgent,
    scope: 'site',
  });
  const token = await signSessionToken(result.role, { sid, maxAgeSeconds });
  await enforceFixedAttemptDelay(startedAt);

  const res = NextResponse.json(
    { ok: true, role: result.role, sessionId: sid },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  res.headers.set(
    'Set-Cookie',
    buildSessionSetCookieHeader(token, { maxAgeSeconds, sameSite: 'Strict' }),
  );
  return res;
}
