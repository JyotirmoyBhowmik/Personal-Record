import { NextResponse, type NextRequest } from 'next/server';
import { isDatabaseUnavailableError } from '../../../../src/db/index';
import {
  createOrUpsertModuleRecordServer,
  deleteModuleRecordServer,
  getModuleRecordServer,
  listModuleRecordsServer,
  toDeterministicUuid,
  updateModuleRecordServer,
} from '../../../../src/db/repository-server';
import { resolveModuleTable } from '../../../../src/db/schema';
import {
  BulkImportPayloadSchema,
  buildApiError,
  ListQuerySchema,
  RecordMutationSchema,
  UuidOrSlugIdSchema,
  VaultEncryptedRecordSchema,
} from '../../../../src/db/validation';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import {
  isModuleSensitiveOnServer,
  verifyAdminStepUp,
  writeDatabaseAuditLog,
} from '../../../../src/lib/auth-server';
import { captureRecordVersionServer } from '../../../../src/lib/record-history';
import { evaluateConflictPolicy } from '../../../../src/lib/offline-sync-policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = {
  params: Promise<{ module: string; rest?: string[] }>;
};

const RESERVED_FILTER_KEYS = new Set([
  'page',
  'pageSize',
  'q',
  'tag',
  'includeArchived',
  'sortBy',
  'sortDir',
]);

export async function GET(request: NextRequest, context: RouteContext) {
  const { module: moduleSlug, rest = [] } = await context.params;
  const isExport = rest.length === 1 && rest[0] === 'export';

  const guard = await requireApiAccess(request, {
    level: isExport ? 3 : 1,
    sensitiveSlug: moduleSlug,
    requireCsrf: false,
    routeKey: isExport ? 'module-export' : `module-read:${moduleSlug}`,
    maxPerMinute: isExport ? 30 : 120,
  });
  if (!guard.ok) return guard.response;

  const { ip, session } = guard;
  const meta = resolveModuleTable(moduleSlug);
  if (!meta) {
    return NextResponse.json(
      buildApiError('MODULE_NOT_FOUND', `Module "${moduleSlug}" is not registered.`),
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const isSensitive = await isModuleSensitiveOnServer(meta.slug);

  try {
    // GET /api/<module>/export (requires Level 3 + Level 2 if sensitive)
    if (isExport) {
      const exported = await listModuleRecordsServer(moduleSlug, {
        page: 1,
        pageSize: 200,
        includeArchived: true,
      });
      await writeDatabaseAuditLog({
        actor: session.role,
        action: isSensitive ? `level2.${meta.slug}.export` : `admin.${meta.slug}.export`,
        target: meta.tableName,
        meta: { count: exported.items.length, sessionId: session.sid },
        ip,
      });
      return NextResponse.json(
        {
          ok: true,
          module: meta.slug,
          exportedAt: new Date().toISOString(),
          total: exported.total,
          records: exported.items,
        },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    // GET /api/<module>/<id>
    if (rest.length === 1) {
      const parsedId = UuidOrSlugIdSchema.safeParse(rest[0]);
      if (!parsedId.success) {
        return NextResponse.json(
          buildApiError('INVALID_ID', 'Invalid record identifier.'),
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      const record = await getModuleRecordServer(moduleSlug, parsedId.data);
      if (!record) {
        return NextResponse.json(
          buildApiError('NOT_FOUND', 'Record not found.'),
          { status: 404, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      if (isSensitive) {
        await writeDatabaseAuditLog({
          actor: 'user',
          action: `level2.${meta.slug}.read`,
          target: parsedId.data,
          meta: { tableName: meta.tableName, sessionId: session.sid },
          ip,
        });
      }
      return NextResponse.json(
        { ok: true, data: record },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    // GET /api/<module> (paginated list with filtering and sorting)
    const rawParams = Object.fromEntries(request.nextUrl.searchParams.entries());
    const parsedQuery = ListQuerySchema.safeParse(rawParams);
    if (!parsedQuery.success) {
      return NextResponse.json(
        buildApiError(
          'VALIDATION_ERROR',
          'Invalid query parameters.',
          parsedQuery.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        ),
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const customFilters: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawParams)) {
      if (!RESERVED_FILTER_KEYS.has(k) && v !== '') {
        customFilters[k] = v;
      }
    }

    const listResult = await listModuleRecordsServer(moduleSlug, {
      ...parsedQuery.data,
      filters: customFilters,
    });

    if (isSensitive) {
      await writeDatabaseAuditLog({
        actor: 'user',
        action: `level2.${meta.slug}.list`,
        target: meta.tableName,
        meta: { count: listResult.items.length, sessionId: session.sid },
        ip,
      });
    }

    return NextResponse.json(
      {
        ok: true,
        module: meta.slug,
        ...listResult,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return NextResponse.json(
        buildApiError('DB_UNAVAILABLE', 'Database unavailable or DATABASE_URL missing.'),
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Could not complete module query.'),
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  const { module: moduleSlug, rest = [] } = await context.params;
  const isImport = rest.length === 1 && rest[0] === 'import';

  const guard = await requireApiAccess(request, {
    level: isImport ? 3 : 1,
    sensitiveSlug: moduleSlug,
    requireCsrf: true,
    routeKey: isImport ? 'module-import' : 'module-write',
    maxPerMinute: isImport ? 20 : 80,
  });
  if (!guard.ok) return guard.response;

  const { ip, session } = guard;
  const meta = resolveModuleTable(moduleSlug);
  if (!meta) {
    return NextResponse.json(
      buildApiError('MODULE_NOT_FOUND', `Module "${moduleSlug}" is not registered.`),
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const isSensitive = await isModuleSensitiveOnServer(meta.slug);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      buildApiError('INVALID_JSON', 'Request body must be valid JSON.'),
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    // POST /api/<module>/import (Level 3 preview + Step-Up commit)
    if (isImport) {
      const parsedImport = BulkImportPayloadSchema.safeParse(body);
      if (!parsedImport.success) {
        return NextResponse.json(
          buildApiError(
            'VALIDATION_ERROR',
            'Invalid import payload.',
            parsedImport.error.issues.map((i) => ({
              path: i.path.join('.'),
              message: i.message,
            })),
          ),
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const { mode, strategy, records } = parsedImport.data;
      if (mode === 'commit') {
        const rawStepUp =
          body && typeof body === 'object' && 'stepUpPassword' in body
            ? String((body as { stepUpPassword?: unknown }).stepUpPassword ?? '')
            : '';
        const stepUp = await verifyAdminStepUp({
          sessionId: session.sid,
          password: rawStepUp,
          rawIp: ip,
          userAgent: request.headers.get('user-agent'),
          action: `${meta.slug}.import_commit`,
          target: meta.tableName,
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
      const adds: Record<string, unknown>[] = [];
      const updates: Record<string, unknown>[] = [];
      const skips: Record<string, unknown>[] = [];

      for (const rec of records) {
        const rawId = typeof rec.id === 'string' ? rec.id : undefined;
        const targetUuid = toDeterministicUuid(rawId);
        const existing = rawId ? await getModuleRecordServer(moduleSlug, targetUuid) : null;

        if (!existing) {
          adds.push({ ...rec, id: targetUuid });
          if (mode === 'commit') {
            await createOrUpsertModuleRecordServer(moduleSlug, { ...rec, id: targetUuid });
          }
        } else if (strategy === 'update_existing') {
          updates.push({ ...rec, id: targetUuid });
          if (mode === 'commit') {
            await updateModuleRecordServer(moduleSlug, targetUuid, rec);
          }
        } else {
          skips.push({ ...rec, id: targetUuid });
        }
      }

      if (mode === 'commit') {
        await writeDatabaseAuditLog({
          actor: session.role,
          action: `${meta.slug}.import`,
          target: meta.tableName,
          meta: {
            strategy,
            addedCount: adds.length,
            updatedCount: updates.length,
            skippedCount: skips.length,
            sessionId: session.sid,
          },
          ip,
        });
      }

      return NextResponse.json(
        {
          ok: true,
          mode,
          strategy,
          summary: {
            adds: adds.length,
            updates: updates.length,
            skips: skips.length,
          },
          preview: {
            adds: adds.slice(0, 50),
            updates: updates.slice(0, 50),
            skips: skips.slice(0, 50),
          },
        },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    // POST /api/<module> (create record)
    const parsedMutation = RecordMutationSchema.safeParse(body);
    if (!parsedMutation.success) {
      return NextResponse.json(
        buildApiError(
          'VALIDATION_ERROR',
          'Invalid record payload.',
          parsedMutation.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        ),
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (meta.slug === 'document-vault') {
      const vaultCheck = VaultEncryptedRecordSchema.safeParse(parsedMutation.data);
      if (!vaultCheck.success) {
        return NextResponse.json(
          buildApiError(
            'ENCRYPTION_REQUIRED',
            'Vault documents must be encrypted in the browser with AES-GCM before sending to the server.',
            vaultCheck.error.issues.map((i) => ({
              path: i.path.join('.'),
              message: i.message,
            })),
          ),
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    }

    const created = await createOrUpsertModuleRecordServer(moduleSlug, parsedMutation.data);
    await writeDatabaseAuditLog({
      actor: session.role,
      action: isSensitive ? `level2.${meta.slug}.create` : `${meta.slug}.create`,
      target: String(created.id),
      meta: { tableName: meta.tableName, sessionId: session.sid },
      ip,
    });

    return NextResponse.json(
      { ok: true, data: created },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return NextResponse.json(
        buildApiError('DB_UNAVAILABLE', 'Database unavailable or DATABASE_URL missing. Write refused.'),
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Could not save module record.'),
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const { module: moduleSlug, rest = [] } = await context.params;
  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: moduleSlug,
    requireCsrf: true,
    routeKey: 'module-write',
    maxPerMinute: 80,
  });
  if (!guard.ok) return guard.response;

  const { ip, session } = guard;
  const meta = resolveModuleTable(moduleSlug);
  if (!meta) {
    return NextResponse.json(
      buildApiError('MODULE_NOT_FOUND', `Module "${moduleSlug}" is not registered.`),
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const isSensitive = await isModuleSensitiveOnServer(meta.slug);

  const targetId = rest[0];
  const parsedId = UuidOrSlugIdSchema.safeParse(targetId);
  if (!parsedId.success) {
    return NextResponse.json(
      buildApiError('INVALID_ID', 'Record ID is required for update.'),
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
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

  const parsedPatch = RecordMutationSchema.safeParse(body);
  if (!parsedPatch.success) {
    return NextResponse.json(
      buildApiError('VALIDATION_ERROR', 'Invalid update payload.'),
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const previousRecord = await getModuleRecordServer(moduleSlug, parsedId.data);
    const expectedUpdatedAt = request.headers.get('x-expected-updated-at');
    const conflictResolution = request.headers.get('x-conflict-resolution');
    if (previousRecord && expectedUpdatedAt && conflictResolution !== 'force_client') {
      const check = evaluateConflictPolicy({
        serverRecord: previousRecord,
        clientPayload: parsedPatch.data,
        expectedUpdatedAt,
      });
      if (check.conflict) {
        return NextResponse.json(
          {
            ok: false,
            code: 'SYNC_CONFLICT',
            error: 'Record was modified on the server while offline. Choose how to resolve.',
            serverRecord: previousRecord,
            clientPayload: parsedPatch.data,
            conflictedFields: check.conflictedFields,
          },
          { status: 409, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    }
    const updated = await updateModuleRecordServer(moduleSlug, parsedId.data, parsedPatch.data);
    if (!updated) {
      return NextResponse.json(
        buildApiError('NOT_FOUND', 'Record not found.'),
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (previousRecord) {
      await captureRecordVersionServer({
        moduleSlug: meta.slug,
        tableName: meta.tableName,
        recordId: String(updated.id),
        action: 'update',
        previousJson: previousRecord,
        changedBy: session.role,
      }).catch(() => {
        // Non-blocking snapshot capture should never fail the primary write
      });
    }

    await writeDatabaseAuditLog({
      actor: session.role,
      action: isSensitive ? `level2.${meta.slug}.update` : `${meta.slug}.update`,
      target: String(updated.id),
      meta: {
        tableName: meta.tableName,
        fields: Object.keys(parsedPatch.data),
        sessionId: session.sid,
      },
      ip,
    });

    return NextResponse.json(
      { ok: true, data: updated },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return NextResponse.json(
        buildApiError('DB_UNAVAILABLE', 'Database unavailable or DATABASE_URL missing. Update refused.'),
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Could not update module record.'),
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function PUT(request: NextRequest, context: RouteContext) {
  return PATCH(request, context);
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const { module: moduleSlug, rest = [] } = await context.params;
  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: moduleSlug,
    requireCsrf: true,
    routeKey: 'module-write',
    maxPerMinute: 80,
  });
  if (!guard.ok) return guard.response;

  const { ip, session } = guard;
  const meta = resolveModuleTable(moduleSlug);
  if (!meta) {
    return NextResponse.json(
      buildApiError('MODULE_NOT_FOUND', `Module "${moduleSlug}" is not registered.`),
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const isSensitive = await isModuleSensitiveOnServer(meta.slug);

  const targetId = rest[0] || request.nextUrl.searchParams.get('id') || '';
  const parsedId = UuidOrSlugIdSchema.safeParse(targetId);
  if (!parsedId.success) {
    return NextResponse.json(
      buildApiError('INVALID_ID', 'Record ID is required for deletion.'),
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const hard = request.nextUrl.searchParams.get('hard') === 'true';

  try {
    const previousRecord = await getModuleRecordServer(moduleSlug, parsedId.data);
    const deleted = await deleteModuleRecordServer(moduleSlug, parsedId.data, { hard });
    if (!deleted) {
      return NextResponse.json(
        buildApiError('NOT_FOUND', 'Record not found.'),
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (previousRecord) {
      await captureRecordVersionServer({
        moduleSlug: meta.slug,
        tableName: meta.tableName,
        recordId: String(previousRecord.id ?? parsedId.data),
        action: 'delete',
        previousJson: previousRecord,
        changedBy: session.role,
      }).catch(() => {
        // Non-blocking snapshot capture
      });
    }

    await writeDatabaseAuditLog({
      actor: session.role,
      action: isSensitive ? `level2.${meta.slug}.delete` : `${meta.slug}.delete`,
      target: parsedId.data,
      meta: { tableName: meta.tableName, hard, sessionId: session.sid },
      ip,
    });

    return NextResponse.json(
      { ok: true, id: parsedId.data, hard },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return NextResponse.json(
        buildApiError('DB_UNAVAILABLE', 'Database unavailable or DATABASE_URL missing. Delete refused.'),
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Could not delete module record.'),
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
