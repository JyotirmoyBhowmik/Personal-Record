import { NextResponse, type NextRequest } from 'next/server';
import { requireApiAccess } from '../../../src/lib/api-guard';
import { verifyLevel2Access } from '../../../src/lib/auth-server';
import { buildNeedsAttentionV2 } from '../../../src/lib/needs-attention-v2';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: false,
    routeKey: 'needs-attention-v2',
    maxPerMinute: 90,
  });
  if (!guard.ok) return guard.response;

  const level2 = await verifyLevel2Access(guard.session.sid, { touchActivity: false });
  const data = await buildNeedsAttentionV2({
    level2Unlocked: level2.unlocked,
  });

  return NextResponse.json(
    { ok: true, ...data },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
