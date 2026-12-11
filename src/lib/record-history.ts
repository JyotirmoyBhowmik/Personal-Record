import { executeSql } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';
import {
  createOrUpsertModuleRecordServer,
  getModuleRecordServer,
} from '../db/repository-server';
import { resolveModuleTable } from '../db/schema';

export const RECORD_HISTORY_RETENTION_DAYS = 90;

export interface RecordVersionEntry {
  id: string;
  moduleSlug: string;
  tableName: string;
  recordId: string;
  action: 'update' | 'delete' | 'restore';
  previousJson: Record<string, unknown>;
  changedBy: string;
  changedAt: string;
}

export async function captureRecordVersionServer(params: {
  moduleSlug: string;
  tableName: string;
  recordId: string;
  action: 'update' | 'delete' | 'restore';
  previousJson: Record<string, unknown>;
  changedBy: string;
}): Promise<RecordVersionEntry> {
  await ensureDatabaseMigrated();
  const res = await executeSql<{
    id: string;
    module_slug: string;
    table_name: string;
    record_id: string;
    action: 'update' | 'delete' | 'restore';
    previous_json: Record<string, unknown>;
    changed_by: string;
    changed_at: string;
  }>(
    `insert into record_versions (module_slug, table_name, record_id, action, previous_json, changed_by)
     values ($1, $2, $3, $4, $5::jsonb, $6)
     returning id::text, module_slug, table_name, record_id, action, previous_json, changed_by, changed_at::text`,
    [
      params.moduleSlug,
      params.tableName,
      params.recordId,
      params.action,
      JSON.stringify(params.previousJson),
      params.changedBy || 'user',
    ],
  );
  const row = res.rows[0];
  return {
    id: row.id,
    moduleSlug: row.module_slug,
    tableName: row.table_name,
    recordId: row.record_id,
    action: row.action,
    previousJson: row.previous_json,
    changedBy: row.changed_by,
    changedAt: row.changed_at,
  };
}

export async function getRecordVersionByIdServer(versionId: string): Promise<RecordVersionEntry | null> {
  await ensureDatabaseMigrated();
  const res = await executeSql<{
    id: string;
    module_slug: string;
    table_name: string;
    record_id: string;
    action: 'update' | 'delete' | 'restore';
    previous_json: Record<string, unknown>;
    changed_by: string;
    changed_at: string;
  }>(
    `select id::text, module_slug, table_name, record_id, action, previous_json, changed_by, changed_at::text
     from record_versions
     where id = $1::uuid
     limit 1`,
    [versionId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    moduleSlug: row.module_slug,
    tableName: row.table_name,
    recordId: row.record_id,
    action: row.action,
    previousJson: row.previous_json,
    changedBy: row.changed_by,
    changedAt: row.changed_at,
  };
}

export async function listRecordVersionsServer(params: {
  moduleSlug?: string;
  recordId?: string;
  limit?: number;
}): Promise<{
  versions: RecordVersionEntry[];
  stats: {
    totalVersions: number;
    expiredBeyond90Days: number;
    retentionDays: number;
  };
}> {
  await ensureDatabaseMigrated();
  const limit = Math.min(Math.max(params.limit ?? 30, 1), 100);

  const conditions: string[] = [];
  const values: unknown[] = [];

  if (params.moduleSlug) {
    values.push(params.moduleSlug);
    conditions.push(`module_slug = $${values.length}`);
  }
  if (params.recordId) {
    values.push(params.recordId);
    conditions.push(`record_id = $${values.length}`);
  }

  const whereClause = conditions.length > 0 ? `where ${conditions.join(' and ')}` : '';
  values.push(limit);

  const [listRes, statsRes] = await Promise.all([
    executeSql<{
      id: string;
      module_slug: string;
      table_name: string;
      record_id: string;
      action: 'update' | 'delete' | 'restore';
      previous_json: Record<string, unknown>;
      changed_by: string;
      changed_at: string;
    }>(
      `select id::text, module_slug, table_name, record_id, action, previous_json, changed_by, changed_at::text
       from record_versions
       ${whereClause}
       order by changed_at desc
       limit $${values.length}`,
      values,
    ),
    executeSql<{ total: string; expired: string }>(
      `select
         count(*)::text as total,
         count(*) filter (where changed_at < now() - interval '90 days')::text as expired
       from record_versions`,
    ),
  ]);

  return {
    versions: listRes.rows.map((row) => ({
      id: row.id,
      moduleSlug: row.module_slug,
      tableName: row.table_name,
      recordId: row.record_id,
      action: row.action,
      previousJson: row.previous_json,
      changedBy: row.changed_by,
      changedAt: row.changed_at,
    })),
    stats: {
      totalVersions: Number(statsRes.rows[0]?.total ?? 0),
      expiredBeyond90Days: Number(statsRes.rows[0]?.expired ?? 0),
      retentionDays: RECORD_HISTORY_RETENTION_DAYS,
    },
  };
}

/**
 * Restores a prior snapshot from `record_versions`.
 * Snapshots the current state (if present) first so the restore itself can be undone.
 */
export async function restoreRecordVersionServer(params: {
  versionId: string;
  actor: string;
}): Promise<{
  ok: boolean;
  error?: string;
  version?: RecordVersionEntry;
  restored?: Record<string, unknown>;
}> {
  await ensureDatabaseMigrated();
  const version = await getRecordVersionByIdServer(params.versionId);
  if (!version) {
    return { ok: false, error: 'Version snapshot not found.' };
  }

  const meta = resolveModuleTable(version.moduleSlug);
  if (!meta) {
    return { ok: false, error: `Module "${version.moduleSlug}" is not registered.` };
  }

  const current = await getModuleRecordServer(version.moduleSlug, version.recordId);
  if (current) {
    await captureRecordVersionServer({
      moduleSlug: meta.slug,
      tableName: meta.tableName,
      recordId: version.recordId,
      action: 'restore',
      previousJson: current,
      changedBy: params.actor,
    });
  }

  const payload: Record<string, unknown> = {
    ...version.previousJson,
    id: version.recordId,
    archivedAt: null,
  };
  delete payload.createdAt;
  delete payload.updatedAt;
  delete payload.created_at;
  delete payload.updated_at;

  const restored = await createOrUpsertModuleRecordServer(version.moduleSlug, payload);
  return {
    ok: true,
    version,
    restored,
  };
}

export async function purgeRecordVersionsServer(params: {
  olderThanDays?: number;
}): Promise<{ deletedCount: number; remainingCount: number; olderThanDays: number }> {
  await ensureDatabaseMigrated();
  const olderThanDays = Math.max(
    0,
    Math.min(3650, Math.round(params.olderThanDays ?? RECORD_HISTORY_RETENTION_DAYS)),
  );

  let deletedCount = 0;
  if (olderThanDays === 0) {
    const del = await executeSql<{ id: string }>(
      `delete from record_versions returning id::text`,
    );
    deletedCount = del.rows.length;
  } else {
    const del = await executeSql<{ id: string }>(
      `delete from record_versions
       where changed_at < now() - ($1::int || ' days')::interval
       returning id::text`,
      [olderThanDays],
    );
    deletedCount = del.rows.length;
  }

  const rem = await executeSql<{ cnt: string }>(`select count(*)::text as cnt from record_versions`);
  return {
    deletedCount,
    remainingCount: Number(rem.rows[0]?.cnt ?? 0),
    olderThanDays,
  };
}
