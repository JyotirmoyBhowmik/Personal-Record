import { NextResponse, type NextRequest } from 'next/server';
import { handleAiRequest, handleAiUsageSummary } from '../../../api/_lib/handlers';
import { requireApiAccess, requireAuthenticatedApiPost } from '../../../src/lib/api-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: false,
    routeKey: 'ai-usage',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  const out = await handleAiUsageSummary();
  return NextResponse.json(out.json, {
    status: out.status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function POST(request: NextRequest) {
  const guard = await requireAuthenticatedApiPost(request, 'ai', 20);
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const out = await handleAiRequest(body);
  return NextResponse.json(out.json, {
    status: out.status,
    headers: { 'Cache-Control': 'no-store' },
  });
}
