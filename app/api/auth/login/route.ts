import { NextResponse, type NextRequest } from 'next/server';
import { getNextClientIp } from '../../../../src/lib/api-guard';
import {
  authenticateGatePassword,
  createDatabaseSessionOnLogin,
  elevateSessionToAdmin,
  getPasswordGateStatus,
  isDatabaseIpBlocked,
  recordDatabaseLoginFailure,
  verifyDatabaseSession,
  verifySameOriginRequest,
} from '../../../../src/lib/auth-server';
import {
  buildSessionSetCookieHeader,
  sanitizeRedirectPath,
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

function isFormSubmissionRequest(request: NextRequest): boolean {
  const contentType = (request.headers.get('content-type') || '').toLowerCase();
  if (
    contentType.includes('application/x-www-form-urlencoded') ||
    contentType.includes('multipart/form-data')
  ) {
    return true;
  }
  return false;
}

function buildLockRedirectResponse(
  request: NextRequest,
  params: {
    error: 'invalid' | 'locked';
    attemptsLeft?: number;
    nextPath?: string;
    scope?: 'site' | 'admin';
  },
): NextResponse {
  const nextPath = sanitizeRedirectPath(params.nextPath);
  const scope = params.scope === 'admin' ? 'admin' : 'site';
  const query = new URLSearchParams();
  query.set('error', params.error);
  if (typeof params.attemptsLeft === 'number') {
    query.set('attempts', String(params.attemptsLeft));
  }
  if (scope === 'admin') {
    query.set('scope', 'admin');
  }
  if (nextPath && nextPath !== '/') {
    query.set('next', nextPath);
  }
  const targetUrl = new URL(`/lock?${query.toString()}`, request.url);
  return NextResponse.redirect(targetUrl, {
    status: 303,
    headers: { 'Cache-Control': 'no-store' },
  });
}

function isAllowedLoginOrigin(request: NextRequest, isForm: boolean): boolean {
  if (!isForm) {
    return verifySameOriginRequest(request.headers);
  }
  const secFetchSite = request.headers.get('sec-fetch-site')?.toLowerCase();
  if (secFetchSite === 'cross-site') {
    return false;
  }
  const origin = request.headers.get('origin');
  if (origin && origin !== 'null') {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const expectedHost = (
        request.headers.get('x-forwarded-host') ||
        request.headers.get('host') ||
        request.nextUrl.host ||
        ''
      )
        .split(',')[0]
        .trim()
        .toLowerCase();
      if (expectedHost && originHost !== expectedHost) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const isForm = isFormSubmissionRequest(request);

  if (!isAllowedLoginOrigin(request, isForm)) {
    await enforceFixedAttemptDelay(startedAt);
    if (isForm) {
      return buildLockRedirectResponse(request, { error: 'invalid' });
    }
    return NextResponse.json(
      { ok: false, error: GENERIC_AUTH_ERROR },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const ip = getNextClientIp(request);
  const userAgent = request.headers.get('user-agent');

  // Parse form-urlencoded / multipart OR JSON payload
  let password = '';
  let nextPath = '/';
  let scope: 'site' | 'admin' = 'site';

  try {
    if (isForm) {
      const formData = await request.formData();
      const rawPass = formData.get('password');
      const rawNext = formData.get('next');
      const rawScope = formData.get('scope');
      password = typeof rawPass === 'string' ? rawPass : '';
      nextPath = sanitizeRedirectPath(typeof rawNext === 'string' ? rawNext : '/');
      scope = rawScope === 'admin' ? 'admin' : 'site';
    } else {
      const body = (await request.json()) as {
        password?: unknown;
        next?: unknown;
        scope?: unknown;
      };
      password = typeof body.password === 'string' ? body.password : '';
      nextPath = sanitizeRedirectPath(typeof body.next === 'string' ? body.next : '/');
      scope = body.scope === 'admin' ? 'admin' : 'site';
    }
  } catch {
    await enforceFixedAttemptDelay(startedAt);
    if (isForm) {
      return buildLockRedirectResponse(request, { error: 'invalid', nextPath, scope });
    }
    return NextResponse.json(
      { ok: false, error: GENERIC_AUTH_ERROR },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // 1. Check is_ip_blocked first
  if (await isDatabaseIpBlocked(ip)) {
    await enforceFixedAttemptDelay(startedAt);
    if (isForm) {
      return buildLockRedirectResponse(request, { error: 'locked', nextPath, scope });
    }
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
    if (isForm) {
      return buildLockRedirectResponse(request, { error: 'invalid', nextPath, scope });
    }
    return NextResponse.json(
      { ok: false, error: GENERIC_AUTH_ERROR },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (!password || password.length > 256) {
    const failure = await recordDatabaseLoginFailure(ip, userAgent, scope);
    await enforceFixedAttemptDelay(startedAt);
    if (isForm) {
      return buildLockRedirectResponse(request, {
        error: failure.isLocked ? 'locked' : 'invalid',
        attemptsLeft: failure.attemptsLeft,
        nextPath,
        scope,
      });
    }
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

  // 2. If scope === 'admin' and user already has an active session, support step-up elevation
  if (scope === 'admin') {
    const existingSession = await verifyDatabaseSession(request.headers, ip);
    if (existingSession) {
      const elevated = await elevateSessionToAdmin({
        sessionId: existingSession.id,
        password,
        rawIp: ip,
        userAgent,
      });
      if (elevated.ok) {
        const token = await signSessionToken('admin', { sid: existingSession.id });
        await enforceFixedAttemptDelay(startedAt);
        if (isForm) {
          const redirectRes = NextResponse.redirect(new URL(nextPath || '/admin', request.url), {
            status: 303,
            headers: { 'Cache-Control': 'no-store' },
          });
          redirectRes.headers.set(
            'Set-Cookie',
            buildSessionSetCookieHeader(token, { sameSite: 'Strict' }),
          );
          return redirectRes;
        }
        const jsonRes = NextResponse.json(
          { ok: true, role: 'admin', sessionId: existingSession.id },
          { headers: { 'Cache-Control': 'no-store' } },
        );
        jsonRes.headers.set(
          'Set-Cookie',
          buildSessionSetCookieHeader(token, { sameSite: 'Strict' }),
        );
        return jsonRes;
      }
      await enforceFixedAttemptDelay(startedAt);
      if (isForm) {
        return buildLockRedirectResponse(request, {
          error: elevated.isLocked ? 'locked' : 'invalid',
          attemptsLeft: elevated.attemptsLeft,
          nextPath,
          scope,
        });
      }
      return NextResponse.json(
        {
          ok: false,
          locked: Boolean(elevated.isLocked),
          attemptsLeft: elevated.attemptsLeft,
          error: elevated.isLocked ? LOCKED_SUBNET_ERROR : GENERIC_AUTH_ERROR,
        },
        { status: elevated.isLocked ? 423 : 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  // 3. Verify password with constant-time comparison
  const result = await authenticateGatePassword(password);
  if (!result.ok) {
    const failure = await recordDatabaseLoginFailure(ip, userAgent, scope);
    await enforceFixedAttemptDelay(startedAt);
    if (isForm) {
      return buildLockRedirectResponse(request, {
        error: failure.isLocked ? 'locked' : 'invalid',
        attemptsLeft: failure.attemptsLeft,
        nextPath,
        scope,
      });
    }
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

  // 4. On success: register_login_success(ip), create sessions row, issue __Host-session JWT, write audit_log
  const { sid, maxAgeSeconds } = await createDatabaseSessionOnLogin({
    role: result.role,
    rawIp: ip,
    userAgent,
    scope,
  });
  const token = await signSessionToken(result.role, { sid, maxAgeSeconds });
  await enforceFixedAttemptDelay(startedAt);

  if (isForm) {
    const redirectRes = NextResponse.redirect(new URL(nextPath || '/', request.url), {
      status: 303,
      headers: { 'Cache-Control': 'no-store' },
    });
    redirectRes.headers.set(
      'Set-Cookie',
      buildSessionSetCookieHeader(token, { maxAgeSeconds, sameSite: 'Strict' }),
    );
    return redirectRes;
  }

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
