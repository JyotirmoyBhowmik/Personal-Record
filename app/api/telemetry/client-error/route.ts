import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import { sanitizeClientErrorPayload } from '../../../../src/lib/client-error-reporter';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const RawClientErrorSchema = z.object({
  name: z.string().max(120).optional(),
  message: z.string().max(600).optional(),
  stackFrames: z.array(z.string().max(240)).max(8).optional(),
  stack: z.string().max(2000).optional(),
  route: z.string().max(200).optional(),
  source: z
    .enum(['window.error', 'unhandledrejection', 'react.error_boundary', 'manual'])
    .optional(),
});

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'telemetry-client-error',
    maxPerMinute: 30,
  });
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid telemetry JSON payload.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const parsed = RawClientErrorSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid telemetry payload.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const sanitised = sanitizeClientErrorPayload({
    name: parsed.data.name,
    message: parsed.data.message,
    stack: parsed.data.stack ?? parsed.data.stackFrames?.join('\n'),
    route: parsed.data.route,
    source: parsed.data.source ?? 'manual',
  });

  await writeDatabaseAuditLog({
    actor: guard.session.role === 'admin' ? 'admin' : 'user',
    action: 'client.error',
    target: sanitised.route,
    meta: {
      name: sanitised.name,
      message: sanitised.message,
      source: sanitised.source,
      stackFrames: sanitised.stackFrames,
    },
    ip: guard.ip,
  });

  return NextResponse.json(
    { ok: true, recorded: sanitised },
    { status: 201, headers: { 'Cache-Control': 'no-store' } },
  );
}
