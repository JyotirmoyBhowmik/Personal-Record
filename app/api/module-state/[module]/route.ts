import { NextResponse, type NextRequest } from 'next/server';
import { executeSql, isDatabaseUnavailableError } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { isModuleSensitiveOnServer, writeDatabaseAuditLog } from '../../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = {
  params: Promise<{ module: string }>;
};

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,80}$/i;

function normalizeSlug(raw: string): string {
  return decodeURIComponent(raw).trim().toLowerCase();
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { module: rawModule } = await context.params;
  const moduleId = normalizeSlug(rawModule);
  if (!SLUG_RE.test(moduleId)) {
    return NextResponse.json(
      { error: 'Invalid module identifier.', code: 'INVALID_MODULE' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: moduleId,
    requireCsrf: false,
    routeKey: 'module-state-read',
    maxPerMinute: 120,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    const res = await executeSql<{ module_id: string; data: unknown; updated_at: string }>(
      `select module_id, data, updated_at from module_states where module_id = $1 limit 1`,
      [moduleId],
    );
    const row = res.rows[0];
    return NextResponse.json(
      {
        ok: true,
        moduleId,
        hasState: Boolean(row),
        data: row ? row.data : null,
        updatedAt: row?.updated_at ?? null,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    const unavailable = isDatabaseUnavailableError(err);
    return NextResponse.json(
      {
        error: unavailable
          ? 'Database unavailable or DATABASE_URL missing. Cannot load module state.'
          : 'Failed to load module state from database.',
        code: unavailable ? 'DB_UNAVAILABLE' : 'INTERNAL_ERROR',
      },
      { status: unavailable ? 503 : 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

async function handleSave(request: NextRequest, context: RouteContext) {
  const { module: rawModule } = await context.params;
  const moduleId = normalizeSlug(rawModule);
  if (!SLUG_RE.test(moduleId)) {
    return NextResponse.json(
      { error: 'Invalid module identifier.', code: 'INVALID_MODULE' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: moduleId,
    requireCsrf: true,
    routeKey: 'module-state-write',
    maxPerMinute: 120,
  });
  if (!guard.ok) return guard.response;

  let body: { data?: unknown };
  try {
    body = (await request.json()) as { data?: unknown };
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request body.', code: 'INVALID_JSON' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (body?.data === undefined) {
    return NextResponse.json(
      { error: 'Missing `data` payload.', code: 'VALIDATION_ERROR' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    await ensureDatabaseMigrated();
    const res = await executeSql<{ module_id: string; updated_at: string }>(
      `insert into module_states (module_id, data, updated_at)
       values ($1, $2::jsonb, now())
       on conflict (module_id) do update set
         data = excluded.data,
         updated_at = now()
       returning module_id, updated_at`,
      [moduleId, JSON.stringify(body.data)],
    );

    if (await isModuleSensitiveOnServer(moduleId)) {
      await writeDatabaseAuditLog({
        actor: guard.session.role,
        action: `level2.${moduleId}.state_saved`,
        target: 'module_states',
        meta: { moduleId, sessionId: guard.session.sid },
        ip: guard.ip,
      });
    }

    return NextResponse.json(
      {
        ok: true,
        moduleId,
        updatedAt: res.rows[0]?.updated_at ?? new Date().toISOString(),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    const unavailable = isDatabaseUnavailableError(err);
    return NextResponse.json(
      {
        error: unavailable
          ? 'Database unavailable or DATABASE_URL missing. Write refused.'
          : 'Failed to save module state to database.',
        code: unavailable ? 'DB_UNAVAILABLE' : 'INTERNAL_ERROR',
      },
      { status: unavailable ? 503 : 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function PUT(request: NextRequest, context: RouteContext) {
  return handleSave(request, context);
}

export async function POST(request: NextRequest, context: RouteContext) {
  return handleSave(request, context);
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const { module: rawModule } = await context.params;
  const moduleId = normalizeSlug(rawModule);
  if (!SLUG_RE.test(moduleId)) {
    return NextResponse.json(
      { error: 'Invalid module identifier.', code: 'INVALID_MODULE' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: moduleId,
    requireCsrf: true,
    routeKey: 'module-state-write',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    await executeSql(`delete from module_states where module_id = $1`, [moduleId]);
    return NextResponse.json(
      { ok: true, moduleId, deleted: true },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    const unavailable = isDatabaseUnavailableError(err);
    return NextResponse.json(
      {
        error: unavailable
          ? 'Database unavailable or DATABASE_URL missing. Delete refused.'
          : 'Failed to delete module state.',
        code: unavailable ? 'DB_UNAVAILABLE' : 'INTERNAL_ERROR',
      },
      { status: unavailable ? 503 : 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
