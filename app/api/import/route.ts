import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { previewOrCommitLegacyImport } from '../../../src/db/import-tool';
import { buildApiError } from '../../../src/db/validation';
import { requireApiAccess } from '../../../src/lib/api-guard';
import { verifyAdminStepUp, writeDatabaseAuditLog } from '../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ImportRequestSchema = z.object({
  mode: z.enum(['preview', 'commit']).default('preview'),
  strategy: z.enum(['skip_existing', 'update_existing']).default('skip_existing'),
  stepUpPassword: z.string().optional(),
  data: z.record(z.string(), z.unknown()),
});

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: true,
    routeKey: 'database-import',
    maxPerMinute: 20,
  });
  if (!guard.ok) return guard.response;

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

  if (parsed.data.mode === 'commit') {
    const stepUp = await verifyAdminStepUp({
      sessionId: guard.session.sid,
      password: parsed.data.stepUpPassword ?? '',
      rawIp: guard.ip,
      userAgent: request.headers.get('user-agent'),
      action: 'admin.import_commit',
      target: 'all_modules',
    });
    if (!stepUp.ok) {
      return NextResponse.json(
        {
          error: stepUp.error || 'Step-up re-authentication required for import restore.',
          code: stepUp.code || 'STEP_UP_REQUIRED',
          requiresStepUp: true,
          isLocked: stepUp.isLocked,
          attemptsLeft: stepUp.attemptsLeft,
        },
        { status: stepUp.status ?? 403, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  try {
    const report = await previewOrCommitLegacyImport({
      rawExport: parsed.data.data,
      mode: parsed.data.mode,
      strategy: parsed.data.strategy,
    });

    await writeDatabaseAuditLog({
      actor: 'admin',
      action: parsed.data.mode === 'commit' ? 'database.import_commit' : 'database.import_preview',
      target: 'all_modules',
      meta: {
        strategy: report.strategy,
        totals: report.totals,
        modulesCount: report.byModule.length,
        sessionId: guard.session.sid,
      },
      ip: guard.ip,
    });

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
