import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { checkRateLimit } from '../../../api/_lib/security';
import { previewOrCommitLegacyImport } from '../../../src/db/import-tool';
import { buildApiError } from '../../../src/db/validation';
import { getNextClientIp } from '../../../src/lib/api-guard';
import {
  verifyDatabaseSession,
  verifySameOriginRequest,
  writeDatabaseAuditLog,
} from '../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ImportRequestSchema = z.object({
  mode: z.enum(['preview', 'commit']).default('preview'),
  strategy: z.enum(['skip_existing', 'update_existing']).default('skip_existing'),
  data: z.record(z.string(), z.unknown()),
});

export async function POST(request: NextRequest) {
  if (!verifySameOriginRequest(request.headers)) {
    return NextResponse.json(
      buildApiError('FORBIDDEN_ORIGIN', 'Cross-origin import request blocked.'),
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const ip = getNextClientIp(request);
  const rl = checkRateLimit(ip, 'database-import', 20, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      buildApiError('RATE_LIMITED', 'Import rate limit exceeded.'),
      { status: 429, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const session = await verifyDatabaseSession(request.headers, ip);
  if (!session) {
    return NextResponse.json(
      buildApiError('UNAUTHORIZED', 'Valid active session required.'),
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      buildApiError('INVALID_JSON', 'Request body must be valid JSON.'),
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const parsed = ImportRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      buildApiError(
        'VALIDATION_ERROR',
        'Invalid import request payload.',
        parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      ),
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const report = await previewOrCommitLegacyImport({
      rawExport: parsed.data.data,
      mode: parsed.data.mode,
      strategy: parsed.data.strategy,
    });

    if (parsed.data.mode === 'commit') {
      await writeDatabaseAuditLog({
        actor: session.role,
        action: 'database.import',
        target: 'all_modules',
        meta: {
          strategy: report.strategy,
          totals: report.totals,
          modulesCount: report.byModule.length,
          sessionId: session.id,
        },
        ip,
      });
    }

    return NextResponse.json(
      {
        ok: true,
        ...report,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Failed to process import payload.'),
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
