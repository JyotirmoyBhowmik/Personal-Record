import { NextResponse, type NextRequest } from 'next/server';
import { isDatabaseUnavailableError } from '../../../src/db/index';
import {
  createOrUpsertModuleRecordServer,
  deleteModuleRecordServer,
  listModuleRecordsServer,
} from '../../../src/db/repository-server';
import { resolveModuleTable } from '../../../src/db/schema';
import { buildApiError } from '../../../src/db/validation';
import { requireApiAccess } from '../../../src/lib/api-guard';
import {
  isModuleSensitiveOnServer,
  verifyAdminStepUp,
  verifyLevel2Access,
  writeDatabaseAuditLog,
} from '../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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

function resolveAliasedCollection(raw: string): string {
  return COLLECTION_ALIAS[raw] ?? raw;
}

export async function GET(request: NextRequest) {
  const rawCollection = request.nextUrl.searchParams.get('collection')?.trim() || '';
  const mappedSlug = rawCollection ? resolveAliasedCollection(rawCollection) : '';

  const guard = await requireApiAccess(request, {
    level: rawCollection ? 1 : 3,
    sensitiveSlug: mappedSlug || undefined,
    requireCsrf: false,
    routeKey: 'records-read',
    maxPerMinute: 90,
  });
  if (!guard.ok) return guard.response;

  const meta = resolveModuleTable(mappedSlug);
  if (!meta) {
    return NextResponse.json(
      { ok: true, configured: true, records: [] },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const page = await listModuleRecordsServer(meta.slug, { page: 1, pageSize: 200 });
  if (await isModuleSensitiveOnServer(meta.slug)) {
    await writeDatabaseAuditLog({
      actor: 'user',
      action: `level2.${meta.slug}.records_read`,
      target: meta.tableName,
      meta: { count: page.items.length, sessionId: guard.session.sid },
      ip: guard.ip,
    });
  }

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
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'records-write',
    maxPerMinute: 90,
  });
  if (!guard.ok) return guard.response;

  const { ip, session } = guard;

  let body: {
    op?: 'upsert' | 'delete' | 'sync-snapshot';
    collection?: string;
    recordId?: string;
    payload?: Record<string, unknown>;
    hard?: boolean;
    snapshot?: Record<string, unknown[]>;
    stepUpPassword?: string;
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
    if ((body.op === 'upsert' || body.op === 'delete') && body.collection && body.recordId) {
      const mapped = resolveAliasedCollection(body.collection);
      const meta = resolveModuleTable(mapped);
      if (!meta) {
        return NextResponse.json(
          buildApiError('MODULE_NOT_FOUND', `Unknown collection "${body.collection}".`),
          { status: 404, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const isSensitive = await isModuleSensitiveOnServer(meta.slug);
      if (isSensitive) {
        const lvl2 = await verifyLevel2Access(session.sid, { touchActivity: true });
        if (!lvl2.unlocked) {
          await writeDatabaseAuditLog({
            actor: 'user',
            action: 'level2.records_denied',
            target: meta.slug,
            meta: { op: body.op, sessionId: session.sid },
            ip,
          });
          return NextResponse.json(
            {
              error: 'Sensitive module unlock code required.',
              code: lvl2.expired ? 'SENSITIVE_UNLOCK_EXPIRED' : 'SENSITIVE_UNLOCK_REQUIRED',
              requiresLevel2: true,
            },
            { status: 403, headers: { 'Cache-Control': 'no-store' } },
          );
        }
      }

      if (body.op === 'upsert') {
        const record = await createOrUpsertModuleRecordServer(meta.slug, {
          ...(body.payload ?? {}),
          id: body.recordId,
        });
        await writeDatabaseAuditLog({
          actor: session.role,
          action: isSensitive ? `level2.${meta.slug}.update` : `${meta.slug}.update`,
          target: String(record.id),
          meta: { via: 'records-sync', sessionId: session.sid },
          ip,
        });
        return NextResponse.json(
          { ok: true, configured: true, record },
          { headers: { 'Cache-Control': 'no-store' } },
        );
      }

      await deleteModuleRecordServer(meta.slug, body.recordId, { hard: Boolean(body.hard) });
      await writeDatabaseAuditLog({
        actor: session.role,
        action: isSensitive ? `level2.${meta.slug}.delete` : `${meta.slug}.delete`,
        target: body.recordId,
        meta: { hard: Boolean(body.hard), via: 'records-sync', sessionId: session.sid },
        ip,
      });
      return NextResponse.json(
        { ok: true, configured: true },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (body.op === 'sync-snapshot' && body.snapshot && typeof body.snapshot === 'object') {
      // Bulk snapshot import requires Level 3 + Step-Up re-authentication
      const stepUp = await verifyAdminStepUp({
        sessionId: session.sid,
        password: typeof body.stepUpPassword === 'string' ? body.stepUpPassword : '',
        rawIp: ip,
        userAgent: request.headers.get('user-agent'),
        action: 'database.sync_snapshot',
        target: 'all_modules',
      });
      if (!stepUp.ok) {
        return NextResponse.json(
          {
            error: stepUp.error || 'Admin elevation & step-up re-authentication required for bulk snapshot sync.',
            code: stepUp.code || 'STEP_UP_REQUIRED',
            requiresLevel3: true,
            requiresStepUp: true,
            isLocked: stepUp.isLocked,
            attemptsLeft: stepUp.attemptsLeft,
          },
          { status: stepUp.status ?? 403, headers: { 'Cache-Control': 'no-store' } },
        );
      }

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
        const mappedSlug = resolveAliasedCollection(key);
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
        actor: 'admin',
        action: 'database.sync_snapshot',
        target: 'all_modules',
        meta: { syncedCount, sessionId: session.sid },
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
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return NextResponse.json(
        buildApiError('DB_UNAVAILABLE', 'Database unavailable or DATABASE_URL missing. Sync refused.'),
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Database sync operation failed.'),
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
