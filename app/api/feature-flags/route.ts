import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireApiAccess } from '../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../src/lib/auth-server';
import {
  FeatureFlagUpsertSchema,
  deleteFeatureFlagServer,
  getFeatureFlagsMapServer,
  listFeatureFlagsServer,
  upsertFeatureFlagServer,
} from '../../../src/lib/feature-flags';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BatchSchema = z.object({
  items: z.array(FeatureFlagUpsertSchema).min(1).max(100),
});

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: false,
    routeKey: 'feature-flags-get',
    maxPerMinute: 120,
  });
  if (!guard.ok) return guard.response;

  const [items, flags] = await Promise.all([
    listFeatureFlagsServer(),
    getFeatureFlagsMapServer(),
  ]);

  return NextResponse.json(
    { ok: true, flags, items },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: true,
    routeKey: 'feature-flags-post',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (Array.isArray(body.items)) {
    const parsedBatch = BatchSchema.safeParse(body);
    if (!parsedBatch.success) {
      return NextResponse.json(
        { error: parsedBatch.error.issues[0]?.message || 'Invalid feature flags batch payload.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    for (const item of parsedBatch.data.items) {
      await upsertFeatureFlagServer({
        ...item,
        updatedBy: 'admin',
      });
    }
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'admin.feature_flags_batch_updated',
      target: 'feature_flags',
      meta: { count: parsedBatch.data.items.length },
      ip: guard.ip,
    });
  } else {
    const parsed = FeatureFlagUpsertSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid feature flag payload.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    await upsertFeatureFlagServer({
      ...parsed.data,
      updatedBy: 'admin',
    });
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'admin.feature_flag_updated',
      target: parsed.data.flagKey,
      meta: { moduleId: parsed.data.moduleId ?? null, state: parsed.data.state },
      ip: guard.ip,
    });
  }

  const [items, flags] = await Promise.all([
    listFeatureFlagsServer(),
    getFeatureFlagsMapServer(),
  ]);

  return NextResponse.json(
    { ok: true, flags, items },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function DELETE(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: true,
    routeKey: 'feature-flags-delete',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  const flagKey = url.searchParams.get('flagKey')?.trim() || '';
  if (!flagKey) {
    return NextResponse.json(
      { error: 'flagKey query parameter is required.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const deleted = await deleteFeatureFlagServer(flagKey);
  await writeDatabaseAuditLog({
    actor: 'admin',
    action: 'admin.feature_flag_deleted',
    target: flagKey,
    meta: { deleted },
    ip: guard.ip,
  });

  const [items, flags] = await Promise.all([
    listFeatureFlagsServer(),
    getFeatureFlagsMapServer(),
  ]);
  return NextResponse.json(
    { ok: true, deleted, flags, items },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
