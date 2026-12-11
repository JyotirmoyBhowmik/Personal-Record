import { NextResponse, type NextRequest } from 'next/server';
import { requireAuthenticatedApiPost } from '../../../../src/lib/api-guard';
import { revokeAllSessionsServer, revokeDatabaseSession } from '../../../../src/lib/auth-server';
import {
  buildClearSessionCookieHeader,
  isHttpsRequest,
} from '../../../../src/lib/auth-token';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const guard = await requireAuthenticatedApiPost(request, 'auth-logout', 30);
  if (!guard.ok) {
    return guard.response;
  }

  let revokeAll = false;
  try {
    const contentType = request.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const body = (await request.json().catch(() => ({}))) as { revokeAll?: boolean };
      revokeAll = body?.revokeAll === true;
    }
  } catch {
    revokeAll = false;
  }

  let revokedCount = 1;
  if (revokeAll) {
    revokedCount = await revokeAllSessionsServer(guard.ip, 'user');
  } else {
    await revokeDatabaseSession(guard.session.sid, guard.ip);
  }

  const secure = isHttpsRequest(request.headers, request.url);
  const res = NextResponse.json(
    { ok: true, revokedAll: revokeAll, revokedCount, clearLocalCache: true },
    {
      headers: {
        'Cache-Control': 'no-store',
        'Clear-Site-Data': '"cache", "storage"',
      },
    },
  );
  res.headers.set('Set-Cookie', buildClearSessionCookieHeader(secure));
  return res;
}
