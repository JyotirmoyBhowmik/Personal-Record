import { executeSql } from '../db';
import { ensureDatabaseMigrated } from '../db/migrate';
import { resolveModuleTable } from '../db/schema';
import { isSensitiveModuleSlug } from './sensitive-modules';

/**
 * Server-side Record Links & Global Tags service with strict Level 2 enforcement.
 *
 * Security rule:
 * When returning a linked target or tagged record whose module is sensitive
 * (`isSensitiveModuleSlug(moduleId)`) and `level2Unlocked === false`,
 * ONLY `{ moduleId, recordId, title, locked: true }` is exposed — never notes,
 * amounts, serials, or extra fields.
 */

export interface ResolvedRecordLink {
  id: string;
  direction: 'outgoing' | 'incoming';
  fromModule: string;
  fromId: string;
  toModule: string;
  toId: string;
  targetModule: string;
  targetId: string;
  targetTitle: string;
  targetLocked: boolean;
  kind: string;
  note: string | null;
  createdAt: string;
}

export interface GlobalTagRecord {
  id: string;
  name: string;
  slug: string;
  color: string;
  description: string | null;
  usageCount: number;
  createdAt: string;
}

export interface TaggedRecordEntry {
  assignmentId: string;
  tagId: string;
  tagName: string;
  tagSlug: string;
  tagColor: string;
  moduleId: string;
  recordId: string;
  title: string;
  locked: boolean;
  createdAt: string;
}

const VALID_COL_RE = /^[a-z_][a-z0-9_]*$/;

export function slugifyTagName(name: string): string {
  return (
    String(name || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'tag'
  );
}

/**
 * Safely resolves a single record's display title from its Postgres table.
 * Only selects the primary text column (never dumps sensitive payloads).
 */
export async function resolveRecordTitle(moduleId: string, recordId: string): Promise<string> {
  const meta = resolveModuleTable(moduleId);
  if (!meta) {
    return `${moduleId} #${recordId.slice(0, 8)}`;
  }
  const tableName = meta.tableName;
  const col = meta.primaryTextColumn;
  if (!VALID_COL_RE.test(tableName) || !VALID_COL_RE.test(col)) {
    return `${moduleId} #${recordId.slice(0, 8)}`;
  }
  if (!/^[0-9a-f-]{36}$/i.test(recordId)) {
    return `${moduleId} (${recordId.slice(0, 24)})`;
  }
  try {
    const res = await executeSql<{ title: string | null }>(
      `select ${col}::text as title from ${tableName} where id = $1::uuid limit 1`,
      [recordId],
    );
    const found = res.rows[0]?.title?.trim();
    return found || `${moduleId} #${recordId.slice(0, 8)}`;
  } catch {
    return `${moduleId} #${recordId.slice(0, 8)}`;
  }
}

export async function listRecordLinks(params: {
  moduleId?: string;
  recordId?: string;
  level2Unlocked: boolean;
  limit?: number;
}): Promise<ResolvedRecordLink[]> {
  await ensureDatabaseMigrated();
  const limit = Math.min(Math.max(params.limit ?? 100, 1), 200);

  let rows: Array<{
    id: string;
    from_module: string;
    from_id: string;
    to_module: string;
    to_id: string;
    kind: string;
    note: string | null;
    created_at: string;
  }> = [];

  if (params.moduleId && params.recordId) {
    const res = await executeSql<(typeof rows)[number]>(
      `select id::text, from_module, from_id, to_module, to_id, kind, note, created_at::text
       from record_links
       where (from_module = $1 and from_id = $2)
          or (to_module = $1 and to_id = $2)
       order by created_at desc
       limit $3`,
      [params.moduleId, params.recordId, limit],
    );
    rows = res.rows;
  } else if (params.moduleId) {
    const res = await executeSql<(typeof rows)[number]>(
      `select id::text, from_module, from_id, to_module, to_id, kind, note, created_at::text
       from record_links
       where from_module = $1 or to_module = $1
       order by created_at desc
       limit $2`,
      [params.moduleId, limit],
    );
    rows = res.rows;
  } else {
    const res = await executeSql<(typeof rows)[number]>(
      `select id::text, from_module, from_id, to_module, to_id, kind, note, created_at::text
       from record_links
       order by created_at desc
       limit $1`,
      [limit],
    );
    rows = res.rows;
  }

  return Promise.all(
    rows.map(async (row) => {
      const isOutgoing =
        !params.moduleId ||
        (row.from_module === params.moduleId &&
          (!params.recordId || row.from_id === params.recordId));
      const targetModule = isOutgoing ? row.to_module : row.from_module;
      const targetId = isOutgoing ? row.to_id : row.from_id;

      const targetSensitive = isSensitiveModuleSlug(targetModule);
      const targetLocked = targetSensitive && !params.level2Unlocked;

      // Always resolve only the safe title (never dumps sensitive payloads).
      // If locked, strip note as well so zero sensitive context leaks across links.
      const targetTitle = await resolveRecordTitle(targetModule, targetId);

      return {
        id: row.id,
        direction: isOutgoing ? 'outgoing' : 'incoming',
        fromModule: row.from_module,
        fromId: row.from_id,
        toModule: row.to_module,
        toId: row.to_id,
        targetModule,
        targetId,
        targetTitle,
        targetLocked,
        kind: row.kind,
        note: targetLocked ? null : row.note,
        createdAt: row.created_at,
      };
    }),
  );
}

export async function createRecordLink(input: {
  fromModule: string;
  fromId: string;
  toModule: string;
  toId: string;
  kind?: string;
  note?: string | null;
}): Promise<{ id: string }> {
  await ensureDatabaseMigrated();
  const kind = (input.kind || 'related').trim().slice(0, 40) || 'related';
  const note = input.note ? input.note.trim().slice(0, 300) : null;
  const res = await executeSql<{ id: string }>(
    `insert into record_links (from_module, from_id, to_module, to_id, kind, note)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (from_module, from_id, to_module, to_id, kind)
     do update set note = excluded.note, updated_at = now()
     returning id::text`,
    [input.fromModule.trim(), input.fromId.trim(), input.toModule.trim(), input.toId.trim(), kind, note],
  );
  return { id: res.rows[0].id };
}

export async function deleteRecordLink(id: string): Promise<boolean> {
  await ensureDatabaseMigrated();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  const res = await executeSql(`delete from record_links where id = $1::uuid`, [id]);
  return res.rowCount > 0;
}

export async function listGlobalTags(): Promise<GlobalTagRecord[]> {
  await ensureDatabaseMigrated();
  const res = await executeSql<{
    id: string;
    name: string;
    slug: string;
    color: string;
    description: string | null;
    usage_count: string;
    created_at: string;
  }>(
    `select t.id::text, t.name, t.slug, t.color, t.description, t.created_at::text,
            count(rt.id)::text as usage_count
     from global_tags t
     left join record_tags rt on rt.tag_id = t.id
     where t.archived_at is null
     group by t.id
     order by count(rt.id) desc, t.name asc`,
  );
  return res.rows.map((r) => ({
    id: r.id,
    name: r.name,
    slug: r.slug,
    color: r.color,
    description: r.description,
    usageCount: Number(r.usage_count || 0),
    createdAt: r.created_at,
  }));
}

export async function upsertGlobalTag(input: {
  name: string;
  color?: string;
  description?: string | null;
}): Promise<GlobalTagRecord> {
  await ensureDatabaseMigrated();
  const name = input.name.trim().slice(0, 64);
  const slug = slugifyTagName(name);
  const color = /^#[0-9a-f]{6}$/i.test(input.color || '') ? input.color! : '#3b82f6';
  const description = input.description ? input.description.trim().slice(0, 240) : null;

  const res = await executeSql<{
    id: string;
    name: string;
    slug: string;
    color: string;
    description: string | null;
    created_at: string;
  }>(
    `insert into global_tags (name, slug, color, description)
     values ($1, $2, $3, $4)
     on conflict (slug) do update set
       name = excluded.name,
       color = excluded.color,
       description = coalesce(excluded.description, global_tags.description),
       archived_at = null,
       updated_at = now()
     returning id::text, name, slug, color, description, created_at::text`,
    [name, slug, color, description],
  );
  const row = res.rows[0];
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    color: row.color,
    description: row.description,
    usageCount: 0,
    createdAt: row.created_at,
  };
}

export async function assignTagToRecord(input: {
  tagId: string;
  moduleId: string;
  recordId: string;
  recordTitle?: string;
}): Promise<{ id: string }> {
  await ensureDatabaseMigrated();
  const resolvedTitle =
    input.recordTitle?.trim().slice(0, 140) ||
    (await resolveRecordTitle(input.moduleId, input.recordId));

  const res = await executeSql<{ id: string }>(
    `insert into record_tags (tag_id, module_id, record_id, record_title)
     values ($1::uuid, $2, $3, $4)
     on conflict (tag_id, module_id, record_id)
     do update set record_title = coalesce(excluded.record_title, record_tags.record_title)
     returning id::text`,
    [input.tagId, input.moduleId.trim(), input.recordId.trim(), resolvedTitle],
  );
  return { id: res.rows[0].id };
}

export async function listTaggedRecords(params: {
  tagId?: string;
  tagSlug?: string;
  moduleId?: string;
  recordId?: string;
  level2Unlocked: boolean;
  limit?: number;
}): Promise<TaggedRecordEntry[]> {
  await ensureDatabaseMigrated();
  const limit = Math.min(Math.max(params.limit ?? 100, 1), 200);
  const conditions: string[] = ['t.archived_at is null'];
  const values: unknown[] = [];

  if (params.tagId && /^[0-9a-f-]{36}$/i.test(params.tagId)) {
    values.push(params.tagId);
    conditions.push(`t.id = $${values.length}::uuid`);
  }
  if (params.tagSlug) {
    values.push(params.tagSlug.trim().toLowerCase());
    conditions.push(`t.slug = $${values.length}`);
  }
  if (params.moduleId) {
    values.push(params.moduleId.trim());
    conditions.push(`rt.module_id = $${values.length}`);
  }
  if (params.recordId) {
    values.push(params.recordId.trim());
    conditions.push(`rt.record_id = $${values.length}`);
  }
  values.push(limit);

  const res = await executeSql<{
    assignment_id: string;
    tag_id: string;
    tag_name: string;
    tag_slug: string;
    tag_color: string;
    module_id: string;
    record_id: string;
    record_title: string | null;
    created_at: string;
  }>(
    `select rt.id::text as assignment_id, t.id::text as tag_id, t.name as tag_name,
            t.slug as tag_slug, t.color as tag_color, rt.module_id, rt.record_id,
            rt.record_title, rt.created_at::text
     from record_tags rt
     inner join global_tags t on t.id = rt.tag_id
     where ${conditions.join(' and ')}
     order by rt.created_at desc
     limit $${values.length}`,
    values,
  );

  return Promise.all(
    res.rows.map(async (row) => {
      const sensitive = isSensitiveModuleSlug(row.module_id);
      const locked = sensitive && !params.level2Unlocked;
      const title =
        row.record_title?.trim() || (await resolveRecordTitle(row.module_id, row.record_id));
      return {
        assignmentId: row.assignment_id,
        tagId: row.tag_id,
        tagName: row.tag_name,
        tagSlug: row.tag_slug,
        tagColor: row.tag_color,
        moduleId: row.module_id,
        recordId: row.record_id,
        title,
        locked,
        createdAt: row.created_at,
      };
    }),
  );
}
