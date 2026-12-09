import { NextResponse, type NextRequest } from 'next/server';
import { handleAnalyzeUrlRequest } from '../../../api/_lib/handlers';
import { requireAuthenticatedApiPost } from '../../../src/lib/api-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const guard = await requireAuthenticatedApiPost(request, 'analyze-url', 20);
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

  const out = await handleAnalyzeUrlRequest(body);
  return NextResponse.json(out.json, {
    status: out.status,
    headers: { 'Cache-Control': 'no-store' },
  });
}
