import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireApiAccess } from '../../../src/lib/api-guard';
import { verifyLevel2Access, writeDatabaseAuditLog } from '../../../src/lib/auth-server';
import {
  createRecordLink,
  deleteRecordLink,
  listRecordLinks,
} from '../../../src/lib/links-tags-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createLinkSchema = z.object({
  fromModule: z.string().min(1).max(64),
  fromId: z.string().min(1).max(128),
  toModule: z.string().min(1).max(64),
  toId: z.string().min(1).max(128),
  kind: z.string().min(1).max(40).optional(),
  note: z.string().max(300).nullable().optional(),
});

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: false,
    routeKey: 'record-links-get',
    maxPerMinute: 120,
  });
  if (!guard.ok) return guard.response;

  const { searchParams } = new URL(request.url);
  const moduleId = searchParams.get('module') || undefined;
  const recordId = searchParams.get('recordId') || undefined;
  const limit = Number(searchParams.get('limit') || 100);

  const level2 = await verifyLevel2Access(guard.session.sid, { touchActivity: false });
  const links = await listRecordLinks({
    moduleId,
    recordId,
    level2Unlocked: level2.unlocked,
    limit: Number.isFinite(limit) ? limit : 100,
  });

  return NextResponse.json(
    { ok: true, links, level2Unlocked: level2.unlocked },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'record-links-post',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = createLinkSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid link payload.', details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  if (
    parsed.data.fromModule === parsed.data.toModule &&
    parsed.data.fromId === parsed.data.toId
  ) {
    return NextResponse.json({ error: 'Cannot link a record to itself.' }, { status: 400 });
  }

  const created = await createRecordLink(parsed.data);
  await writeDatabaseAuditLog({
    actor: guard.session.role === 'admin' ? 'admin' : 'user',
    action: 'links.create',
    target: `${parsed.data.fromModule}:${parsed.data.fromId}->${parsed.data.toModule}:${parsed.data.toId}`,
    meta: { kind: parsed.data.kind || 'related' },
    ip: guard.ip,
  });

  return NextResponse.json(
    { ok: true, id: created.id },
    { status: 201, headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function DELETE(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'record-links-delete',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id') || '';
  if (!id) {
    return NextResponse.json({ error: 'Link id is required.' }, { status: 400 });
  }

  const deleted = await deleteRecordLink(id);
  if (!deleted) {
    return NextResponse.json({ error: 'Link not found.' }, { status: 404 });
  }

  await writeDatabaseAuditLog({
    actor: guard.session.role === 'admin' ? 'admin' : 'user',
    action: 'links.delete',
    target: id,
    ip: guard.ip,
  });

  return NextResponse.json({ ok: true, id }, { headers: { 'Cache-Control': 'no-store' } });
}
