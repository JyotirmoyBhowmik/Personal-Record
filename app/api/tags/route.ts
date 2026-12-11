import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { executeSql } from '../../../src/db';
import { ensureDatabaseMigrated } from '../../../src/db/migrate';
import { requireApiAccess } from '../../../src/lib/api-guard';
import { verifyLevel2Access, writeDatabaseAuditLog } from '../../../src/lib/auth-server';
import {
  assignTagToRecord,
  listGlobalTags,
  listTaggedRecords,
  slugifyTagName,
  upsertGlobalTag,
} from '../../../src/lib/links-tags-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createTagSchema = z.object({
  action: z.enum(['create', 'assign']).default('create'),
  name: z.string().min(1).max(64).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  description: z.string().max(240).nullable().optional(),
  tagId: z.string().uuid().optional(),
  moduleId: z.string().min(1).max(64).optional(),
  recordId: z.string().min(1).max(128).optional(),
  recordTitle: z.string().max(140).optional(),
});

const patchTagSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(64).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  description: z.string().max(240).nullable().optional(),
});

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: false,
    routeKey: 'global-tags-get',
    maxPerMinute: 120,
  });
  if (!guard.ok) return guard.response;

  const { searchParams } = new URL(request.url);
  const tagId = searchParams.get('tagId') || undefined;
  const tagSlug = searchParams.get('slug') || undefined;
  const moduleId = searchParams.get('module') || undefined;
  const recordId = searchParams.get('recordId') || undefined;

  const level2 = await verifyLevel2Access(guard.session.sid, { touchActivity: false });

  const [tags, records] = await Promise.all([
    listGlobalTags(),
    tagId || tagSlug || moduleId || recordId
      ? listTaggedRecords({
          tagId,
          tagSlug,
          moduleId,
          recordId,
          level2Unlocked: level2.unlocked,
        })
      : Promise.resolve([]),
  ]);

  return NextResponse.json(
    { ok: true, tags, records, level2Unlocked: level2.unlocked },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'global-tags-post',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = createTagSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid tag payload.', details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const data = parsed.data;
  if (data.action === 'assign') {
    let resolvedTagId = data.tagId;
    if (!resolvedTagId && data.name) {
      const tag = await upsertGlobalTag({
        name: data.name,
        color: data.color,
        description: data.description,
      });
      resolvedTagId = tag.id;
    }
    if (!resolvedTagId || !data.moduleId || !data.recordId) {
      return NextResponse.json(
        { error: 'tagId (or name), moduleId, and recordId are required to assign a tag.' },
        { status: 400 },
      );
    }
    const assignment = await assignTagToRecord({
      tagId: resolvedTagId,
      moduleId: data.moduleId,
      recordId: data.recordId,
      recordTitle: data.recordTitle,
    });
    await writeDatabaseAuditLog({
      actor: guard.session.role === 'admin' ? 'admin' : 'user',
      action: 'tags.assign',
      target: `${data.moduleId}:${data.recordId}`,
      meta: { tagId: resolvedTagId },
      ip: guard.ip,
    });
    return NextResponse.json(
      { ok: true, assignmentId: assignment.id, tagId: resolvedTagId },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (!data.name) {
    return NextResponse.json({ error: 'Tag name is required.' }, { status: 400 });
  }

  const tag = await upsertGlobalTag({
    name: data.name,
    color: data.color,
    description: data.description,
  });

  await writeDatabaseAuditLog({
    actor: guard.session.role === 'admin' ? 'admin' : 'user',
    action: 'tags.create',
    target: tag.slug,
    meta: { color: tag.color },
    ip: guard.ip,
  });

  return NextResponse.json(
    { ok: true, tag },
    { status: 201, headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function PATCH(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'global-tags-patch',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = patchTagSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid tag update payload.', details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  await ensureDatabaseMigrated();
  const { id, name, color, description } = parsed.data;
  const slug = name ? slugifyTagName(name) : null;

  const res = await executeSql<{ id: string }>(
    `update global_tags
     set name = coalesce($2, name),
         slug = coalesce($3, slug),
         color = coalesce($4, color),
         description = case when $5::text is not null then $5::text else description end,
         updated_at = now()
     where id = $1::uuid and archived_at is null
     returning id::text`,
    [id, name ?? null, slug, color ?? null, description ?? null],
  );

  if (res.rowCount === 0) {
    return NextResponse.json({ error: 'Tag not found.' }, { status: 404 });
  }

  return NextResponse.json({ ok: true, id }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function DELETE(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'global-tags-delete',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  await ensureDatabaseMigrated();
  const { searchParams } = new URL(request.url);
  const assignmentId = searchParams.get('assignmentId');
  const tagId = searchParams.get('id');

  if (assignmentId && /^[0-9a-f-]{36}$/i.test(assignmentId)) {
    const res = await executeSql(`delete from record_tags where id = $1::uuid`, [assignmentId]);
    return NextResponse.json(
      { ok: res.rowCount > 0, assignmentId },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (tagId && /^[0-9a-f-]{36}$/i.test(tagId)) {
    const res = await executeSql(
      `update global_tags set archived_at = now(), updated_at = now() where id = $1::uuid`,
      [tagId],
    );
    return NextResponse.json(
      { ok: res.rowCount > 0, id: tagId },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return NextResponse.json({ error: 'Specify id or assignmentId.' }, { status: 400 });
}
