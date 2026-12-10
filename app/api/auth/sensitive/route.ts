import { NextResponse, type NextRequest } from 'next/server';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import {
  lockSensitiveModules,
  verifyAndUnlockSensitiveModules,
  verifyLevel2Access,
} from '../../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: false,
    routeKey: 'auth-sensitive-status',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  const status = await verifyLevel2Access(guard.session.sid, { touchActivity: false });
  return NextResponse.json(
    {
      ok: true,
      sessionId: guard.session.sid,
      ...status,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'auth-sensitive-unlock',
    maxPerMinute: 20,
  });
  if (!guard.ok) return guard.response;

  let body: { code?: unknown };
  try {
    body = (await request.json()) as { code?: unknown };
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Invalid JSON body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const code = typeof body.code === 'string' ? body.code : '';
  const result = await verifyAndUnlockSensitiveModules({
    sessionId: guard.session.sid,
    code,
    rawIp: guard.ip,
    userAgent: request.headers.get('user-agent'),
  });

  if (!result.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: result.error || 'Sensitive module unlock failed.',
        code: result.code,
        retryAfterSeconds: result.retryAfterSeconds,
      },
      {
        status: result.status ?? 401,
        headers: {
          'Cache-Control': 'no-store',
          ...(result.retryAfterSeconds ? { 'Retry-After': String(result.retryAfterSeconds) } : {}),
        },
      },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      unlocked: true,
      expiresAt: result.expiresAt,
      remainingSeconds: result.remainingSeconds,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function DELETE(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'auth-sensitive-lock',
    maxPerMinute: 30,
  });
  if (!guard.ok) return guard.response;

  await lockSensitiveModules(guard.session.sid, guard.ip);
  return NextResponse.json(
    { ok: true, unlocked: false },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
