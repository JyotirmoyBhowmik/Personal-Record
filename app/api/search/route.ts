import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAccess } from '@/src/lib/api-guard';
import { verifyLevel2Access } from '@/src/lib/auth-server';
import { buildApiError } from '@/src/db/validation';
import { executeServerSearchV2 } from '@/src/lib/search-v2';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const SearchQuerySchema = z.object({
  q: z.string().max(240).default(''),
  module: z.string().max(80).optional(),
  type: z.enum(['all', 'record', 'module', 'action']).default('all'),
  tag: z.string().max(60).optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(60).default(30),
});

export async function GET(req: NextRequest) {
  const guard = await requireApiAccess(req, {
    level: 1,
    routeKey: 'search:v2',
    maxPerMinute: 120,
  });
  if (!guard.ok) return guard.response;

  try {
    const sp = req.nextUrl.searchParams;
    const parsed = SearchQuerySchema.safeParse({
      q: sp.get('q') ?? '',
      module: sp.get('module') || undefined,
      type: sp.get('type') || 'all',
      tag: sp.get('tag') || undefined,
      dateFrom: sp.get('dateFrom') || undefined,
      dateTo: sp.get('dateTo') || undefined,
      limit: sp.get('limit') || 30,
    });
    if (!parsed.success) {
      return NextResponse.json(
        buildApiError('VALIDATION_ERROR', 'Invalid search query parameters.'),
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const level2 = await verifyLevel2Access(guard.session.sid, { touchActivity: false });
    const result = await executeServerSearchV2({
      rawQuery: parsed.data.q,
      module: parsed.data.module,
      type: parsed.data.type,
      tag: parsed.data.tag,
      dateFrom: parsed.data.dateFrom,
      dateTo: parsed.data.dateTo,
      limit: parsed.data.limit,
      level2Unlocked: level2.unlocked,
    });

    return NextResponse.json(
      { ok: true, level2Unlocked: level2.unlocked, ...result },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[api/search] GET error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Search request failed.'),
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
