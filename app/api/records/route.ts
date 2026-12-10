import { NextResponse, type NextRequest } from 'next/server';
import { checkRateLimit } from '../../../api/_lib/security';
import {
  createOrUpsertModuleRecordServer,
  deleteModuleRecordServer,
  listModuleRecordsServer,
} from '../../../src/db/repository-server';
import { resolveModuleTable } from '../../../src/db/schema';
import { buildApiError } from '../../../src/db/validation';
import { getNextClientIp } from '../../../src/lib/api-guard';
import {
  verifyDatabaseSession,
  verifySameOriginRequest,
  writeDatabaseAuditLog,
} from '../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const ip = getNextClientIp(request);
  const rl = checkRateLimit(ip, 'records-read', 90, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      buildApiError('RATE_LIMITED', 'Rate limit exceeded.'),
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

  const collection = request.nextUrl.searchParams.get('collection')?.trim() || '';
  const meta = resolveModuleTable(collection);
  if (!meta) {
    return NextResponse.json(
      { ok: true, configured: true, records: [] },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const page = await listModuleRecordsServer(meta.slug, { page: 1, pageSize: 200 });
  return NextResponse.json(
    {
      ok: true,
      configured: true,
      collection: meta.slug,
      records: page.items,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: NextRequest) {
  if (!verifySameOriginRequest(request.headers)) {
    return NextResponse.json(
      buildApiError('FORBIDDEN_ORIGIN', 'Cross-origin request blocked.'),
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const ip = getNextClientIp(request);
  const rl = checkRateLimit(ip, 'records-write', 90, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      buildApiError('RATE_LIMITED', 'Rate limit exceeded.'),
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

  let body: {
    op?: 'upsert' | 'delete' | 'sync-snapshot';
    collection?: string;
    recordId?: string;
    payload?: Record<string, unknown>;
    hard?: boolean;
    snapshot?: Record<string, unknown[]>;
  };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      buildApiError('INVALID_JSON', 'Invalid JSON body.'),
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    if (body.op === 'upsert' && body.collection && body.recordId) {
      const meta = resolveModuleTable(body.collection);
      if (!meta) {
        return NextResponse.json(
          buildApiError('MODULE_NOT_FOUND', `Unknown collection "${body.collection}".`),
          { status: 404, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      const record = await createOrUpsertModuleRecordServer(meta.slug, {
        ...(body.payload ?? {}),
        id: body.recordId,
      });
      await writeDatabaseAuditLog({
        actor: session.role,
        action: `${meta.slug}.update`,
        target: String(record.id),
        meta: { via: 'records-sync', sessionId: session.id },
        ip,
      });
      return NextResponse.json(
        { ok: true, configured: true, record },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (body.op === 'delete' && body.collection && body.recordId) {
      const meta = resolveModuleTable(body.collection);
      if (!meta) {
        return NextResponse.json(
          buildApiError('MODULE_NOT_FOUND', `Unknown collection "${body.collection}".`),
          { status: 404, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      await deleteModuleRecordServer(meta.slug, body.recordId, { hard: Boolean(body.hard) });
      await writeDatabaseAuditLog({
        actor: session.role,
        action: `${meta.slug}.delete`,
        target: body.recordId,
        meta: { hard: Boolean(body.hard), via: 'records-sync', sessionId: session.id },
        ip,
      });
      return NextResponse.json(
        { ok: true, configured: true },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (body.op === 'sync-snapshot' && body.snapshot && typeof body.snapshot === 'object') {
      const COLLECTION_ALIAS: Record<string, string> = {
        vaultItems: 'document-vault',
        notesEntries: 'notes-vault',
        shoppingLists: 'shopping-lists',
        shoppingItems: 'shopping-items',
        wardrobeItems: 'wardrobe',
        wardrobeOutfits: 'wardrobe-outfits',
        kitchenItems: 'kitchen',
        kitchenRecipes: 'kitchen-recipes',
        personalThings: 'personal-things',
        homeRooms: 'home-rooms',
        homeItems: 'home-items',
      };

      let syncedCount = 0;
      for (const [key, items] of Object.entries(body.snapshot)) {
        if (!Array.isArray(items)) continue;
        if (key === 'moduleStates') {
          for (const stateRow of items) {
            if (!stateRow || typeof stateRow !== 'object') continue;
            const s = stateRow as { id?: string; data?: unknown };
            if (!s.id) continue;
            const targetMeta = resolveModuleTable(s.id);
            if (!targetMeta) continue;
            const records = Array.isArray(s.data)
              ? (s.data as Record<string, unknown>[])
              : s.data && typeof s.data === 'object'
                ? [{ ...(s.data as Record<string, unknown>), id: s.id }]
                : [];
            for (const rec of records) {
              await createOrUpsertModuleRecordServer(targetMeta.slug, rec);
              syncedCount++;
            }
          }
          continue;
        }
        const mappedSlug = COLLECTION_ALIAS[key] ?? key;
        const targetMeta = resolveModuleTable(mappedSlug);
        if (!targetMeta) continue;
        for (const rawItem of items) {
          if (!rawItem || typeof rawItem !== 'object') continue;
          await createOrUpsertModuleRecordServer(
            targetMeta.slug,
            rawItem as Record<string, unknown>,
          );
          syncedCount++;
        }
      }

      await writeDatabaseAuditLog({
        actor: session.role,
        action: 'database.sync_snapshot',
        target: 'all_modules',
        meta: { syncedCount, sessionId: session.id },
        ip,
      });

      return NextResponse.json(
        { ok: true, configured: true, syncedCount },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    return NextResponse.json(
      buildApiError('INVALID_OPERATION', 'Unsupported records operation.'),
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Database sync operation failed.'),
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
