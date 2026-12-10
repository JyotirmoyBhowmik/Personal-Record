import { NextResponse, type NextRequest } from 'next/server';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import {
  elevateSessionToAdmin,
  revokeAdminElevation,
  verifyAdminElevation,
} from '../../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: false,
    routeKey: 'admin-elevate-status',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  const elevation = await verifyAdminElevation(guard.session.sid, { touchActivity: false });
  return NextResponse.json(
    {
      ok: true,
      sessionId: guard.session.sid,
      ...elevation,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'admin-elevate-post',
    maxPerMinute: 20,
  });
  if (!guard.ok) return guard.response;

  let body: { password?: string };
  try {
    body = (await request.json()) as { password?: string };
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const password = typeof body.password === 'string' ? body.password : '';
  const result = await elevateSessionToAdmin({
    sessionId: guard.session.sid,
    password,
    rawIp: guard.ip,
    userAgent: request.headers.get('user-agent'),
  });

  if (!result.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: result.error || 'Admin elevation failed.',
        isLocked: Boolean(result.isLocked),
        attemptsLeft: result.attemptsLeft,
      },
      {
        status: result.isLocked ? 429 : 401,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      elevated: true,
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
    routeKey: 'admin-elevate-delete',
    maxPerMinute: 30,
  });
  if (!guard.ok) return guard.response;

  await revokeAdminElevation(guard.session.sid, guard.ip);
  return NextResponse.json(
    { ok: true, elevated: false },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
