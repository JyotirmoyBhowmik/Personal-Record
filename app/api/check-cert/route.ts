import { NextResponse, type NextRequest } from 'next/server';
import { handleCheckCertRequest } from '../../../api/_lib/handlers';
import { requireAuthenticatedApiPost } from '../../../src/lib/api-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const guard = await requireAuthenticatedApiPost(request, 'check-cert', 25);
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

  const out = await handleCheckCertRequest(body);
  return NextResponse.json(out.json, {
    status: out.status,
    headers: { 'Cache-Control': 'no-store' },
  });
}
