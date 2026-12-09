import { NextResponse, type NextRequest } from 'next/server';
import { verifySameOriginRequest } from '../../../../src/lib/auth-server';
import {
  buildClearSessionCookieHeader,
  isHttpsRequest,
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

  const secure = isHttpsRequest(request.headers, request.url);
  const res = NextResponse.json(
    { ok: true },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  res.headers.set('Set-Cookie', buildClearSessionCookieHeader(secure));
  return res;
}
