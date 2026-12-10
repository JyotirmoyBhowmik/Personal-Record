import { NextResponse, type NextRequest } from 'next/server';
import { getNextClientIp } from '../../../../src/lib/api-guard';
import {
  elevateSessionToAdmin,
  revokeAdminElevation,
  verifyAdminElevation,
  verifyDatabaseSession,
  verifySameOriginRequest,
} from '../../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const ip = getNextClientIp(request);
  const session = await verifyDatabaseSession(request.headers, ip);
  if (!session) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const elevation = await verifyAdminElevation(session.id, { touchActivity: true });
  return NextResponse.json(
    {
      ok: true,
      sessionId: session.id,
      ...elevation,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: NextRequest) {
  if (!verifySameOriginRequest(request.headers)) {
    return NextResponse.json(
      { error: 'Cross-origin request blocked.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const ip = getNextClientIp(request);
  const session = await verifyDatabaseSession(request.headers, ip);
  if (!session) {
    return NextResponse.json(
      { error: 'Site session required before admin elevation.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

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
    sessionId: session.id,
    password,
    rawIp: ip,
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
  if (!verifySameOriginRequest(request.headers)) {
    return NextResponse.json(
      { error: 'Cross-origin request blocked.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const ip = getNextClientIp(request);
  const session = await verifyDatabaseSession(request.headers, ip);
  if (!session) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  await revokeAdminElevation(session.id, ip);
  return NextResponse.json(
    { ok: true, elevated: false },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
