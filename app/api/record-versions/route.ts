import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireApiAccess } from '../../../src/lib/api-guard';
import { verifyAdminStepUp, writeDatabaseAuditLog } from '../../../src/lib/auth-server';
import {
  getRecordVersionByIdServer,
  listRecordVersionsServer,
  purgeRecordVersionsServer,
  restoreRecordVersionServer,
} from '../../../src/lib/record-history';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const RestoreSchema = z.object({
  versionId: z.string().uuid(),
});

const PurgeSchema = z.object({
  olderThanDays: z.number().int().min(0).max(3650).default(90),
  stepUpPassword: z.string().min(1),
});

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const moduleSlug = sp.get('module')?.trim() || undefined;
  const recordId = sp.get('recordId')?.trim() || undefined;
  const limit = Number(sp.get('limit') || '30');

  // If no module is specified (admin overview across all modules), require Level 3;
  // otherwise require Level 1 + Level 2 if the requested module is sensitive.
  const guard = await requireApiAccess(request, {
    level: moduleSlug ? 1 : 3,
    sensitiveSlug: moduleSlug,
    requireCsrf: false,
    routeKey: 'record-versions-read',
    maxPerMinute: 90,
  });
  if (!guard.ok) return guard.response;

  try {
    const data = await listRecordVersionsServer({
      moduleSlug,
      recordId,
      limit: Number.isFinite(limit) ? limit : 30,
    });
    return NextResponse.json(
      { ok: true, ...data },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Could not load record history.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Invalid JSON body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const parsed = RestoreSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: 'Valid versionId (UUID) is required.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // First enforce Level 1 + CSRF before reading version metadata
  const baseGuard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'record-versions-restore',
    maxPerMinute: 30,
  });
  if (!baseGuard.ok) return baseGuard.response;

  const targetVersion = await getRecordVersionByIdServer(parsed.data.versionId);
  if (!targetVersion) {
    return NextResponse.json(
      { ok: false, error: 'Version snapshot not found.' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // Enforce Level 2 check if target module is sensitive
  const sensitiveGuard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: targetVersion.moduleSlug,
    requireCsrf: true,
    routeKey: 'record-versions-restore-l2',
    maxPerMinute: 30,
  });
  if (!sensitiveGuard.ok) return sensitiveGuard.response;

  const result = await restoreRecordVersionServer({
    versionId: parsed.data.versionId,
    actor: sensitiveGuard.session.role,
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error || 'Could not restore record version.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  await writeDatabaseAuditLog({
    actor: sensitiveGuard.session.role,
    action: `${targetVersion.moduleSlug}.version.restore`,
    target: targetVersion.recordId,
    meta: {
      versionId: targetVersion.id,
      tableName: targetVersion.tableName,
      sessionId: sensitiveGuard.session.sid,
    },
    ip: sensitiveGuard.ip,
  });

  return NextResponse.json(
    {
      ok: true,
      moduleSlug: targetVersion.moduleSlug,
      recordId: targetVersion.recordId,
      restored: result.restored,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function DELETE(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: true,
    routeKey: 'record-versions-purge',
    maxPerMinute: 10,
  });
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Invalid JSON body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const parsed = PurgeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: 'Provide olderThanDays (0-3650) and stepUpPassword.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const stepUp = await verifyAdminStepUp({
    sessionId: guard.session.sid,
    password: parsed.data.stepUpPassword,
    rawIp: guard.ip,
    userAgent: request.headers.get('user-agent'),
    action: 'admin.record_versions.purge',
    target: 'record_versions',
  });

  if (!stepUp.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: stepUp.error || 'Step-up re-authentication required to purge record history.',
        code: stepUp.code || 'STEP_UP_REQUIRED',
        requiresStepUp: true,
      },
      { status: stepUp.status ?? 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const out = await purgeRecordVersionsServer({ olderThanDays: parsed.data.olderThanDays });
  await writeDatabaseAuditLog({
    actor: guard.session.role,
    action: 'admin.record_versions.purge',
    target: 'record_versions',
    meta: {
      olderThanDays: out.olderThanDays,
      deletedCount: out.deletedCount,
      remainingCount: out.remainingCount,
      sessionId: guard.session.sid,
    },
    ip: guard.ip,
  });

  return NextResponse.json(
    { ok: true, ...out },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
