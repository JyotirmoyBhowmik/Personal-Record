import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { executeSql } from '../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../src/db/migrate';
import { toDeterministicUuid } from '../../../src/db/repository-server';
import { requireAuthenticatedApiPost } from '../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const tokenRequestSchema = z.object({
  target: z.enum(['dr', 'homelab']),
  recordId: z.string().min(1).max(120),
});

function hashTokenSha256(rawToken: string): string {
  const hex = crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
  return `sha256$${hex}`;
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthenticatedApiPost(request, 'ingest-token-mint', 20);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const parsed = tokenRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid token mint request.', details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  await ensureDatabaseMigrated();
  const { target, recordId } = parsed.data;
  const uuid = toDeterministicUuid(recordId);
  const tableName = target === 'dr' ? 'dr_services' : 'homelab_nodes';
  const endpointPath = target === 'dr' ? '/api/ingest/dr' : '/api/ingest/homelab';

  const rawToken = `pr_${target}_${crypto.randomBytes(24).toString('hex')}`;
  const tokenHash = hashTokenSha256(rawToken);

  const res = await executeSql<{ id: string }>(
    `update "${tableName}"
     set ingest_token_hash = $2, updated_at = now()
     where id = $1::uuid and archived_at is null
     returning id`,
    [uuid, tokenHash],
  );

  if (res.rowCount === 0) {
    return NextResponse.json(
      { error: `Target ${target} record not found. Save the record first before minting a token.` },
      { status: 404 },
    );
  }

  await writeDatabaseAuditLog({
    actor: auth.session.role === 'admin' ? 'admin' : 'user',
    action: `ingest_token.mint.${target}`,
    target: uuid,
    meta: { target, tableName },
    ip: auth.ip,
  });

  return NextResponse.json(
    {
      ok: true,
      recordId: uuid,
      target,
      endpointPath,
      token: rawToken,
      note: 'Store this token safely now — only its SHA-256 hash is persisted in Postgres and it cannot be viewed again.',
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAuthenticatedApiPost(request, 'ingest-token-revoke', 20);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const parsed = tokenRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid token revoke request.' }, { status: 400 });
  }

  await ensureDatabaseMigrated();
  const { target, recordId } = parsed.data;
  const uuid = toDeterministicUuid(recordId);
  const tableName = target === 'dr' ? 'dr_services' : 'homelab_nodes';

  await executeSql(
    `update "${tableName}"
     set ingest_token_hash = null, updated_at = now()
     where id = $1::uuid`,
    [uuid],
  );

  await writeDatabaseAuditLog({
    actor: auth.session.role === 'admin' ? 'admin' : 'user',
    action: `ingest_token.revoke.${target}`,
    target: uuid,
    meta: { target, tableName },
    ip: auth.ip,
  });

  return NextResponse.json(
    { ok: true, revoked: true, recordId: uuid },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
