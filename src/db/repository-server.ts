import crypto from 'node:crypto';
import { getTableColumns } from 'drizzle-orm';
import { executeSql } from './index';
import { ensureDatabaseMigrated } from './migrate';
import { MODULE_TABLE_REGISTRY, resolveModuleTable, type ModuleTableMeta } from './schema';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Deterministically converts any legacy non-UUID string ID (e.g. `notes_170000_abc`)
 * into a valid RFC 4122 v5-style UUID so legacy exports and IndexedDB records map
 * 1:1 into Postgres `uuid` primary keys idempotently.
 */
export function toDeterministicUuid(rawId?: string | null): string {
  if (!rawId || typeof rawId !== 'string' || !rawId.trim()) {
    return crypto.randomUUID();
  }
  const trimmed = rawId.trim();
  if (UUID_REGEX.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  const hash = crypto.createHash('sha256').update(`personal-record:${trimmed}`).digest('hex');
  const p1 = hash.slice(0, 8);
  const p2 = hash.slice(8, 12);
  const p3 = `4${hash.slice(13, 16)}`;
  const variantNibble = ((parseInt(hash[16], 16) & 0x3) | 0x8).toString(16);
  const p4 = `${variantNibble}${hash.slice(17, 20)}`;
  const p5 = hash.slice(20, 32);
  return `${p1}-${p2}-${p3}-${p4}-${p5}`;
}

function camelToSnake(key: string): string {
  return key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

function snakeToCamel(key: string): string {
  return key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

interface ColumnDescriptor {
  sqlName: string;
  dataType: string;
  notNull: boolean;
  hasDefault: boolean;
}

function getColumnMap(meta: ModuleTableMeta): Map<string, ColumnDescriptor> {
  const columns = getTableColumns(meta.table);
  const map = new Map<string, ColumnDescriptor>();
  for (const [, col] of Object.entries(columns)) {
    const c = col as {
      name: string;
      dataType: string;
      notNull: boolean;
      hasDefault: boolean;
    };
    map.set(c.name, {
      sqlName: c.name,
      dataType: c.dataType,
      notNull: Boolean(c.notNull),
      hasDefault: Boolean(c.hasDefault),
    });
  }
  return map;
}

/**
 * Normalizes a raw row from Postgres into a unified record containing both snake_case
 * and camelCase properties plus BaseEntity fields (`id`, `createdAt`, `updatedAt`, `archived`, `deletedAt`).
 */
export function normalizeDbRowToRecord(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const metaObj =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : null;

  if (metaObj) {
    for (const [k, v] of Object.entries(metaObj)) {
      if (k !== 'id' && k !== 'created_at' && k !== 'updated_at') {
        out[k] = v;
      }
    }
  }

  for (const [k, v] of Object.entries(row)) {
    if (k === 'search_vector') continue;
    if (k === 'ingest_token_hash') {
      out.hasIngestToken = Boolean(v);
      continue;
    }
    out[k] = v;
    const camel = snakeToCamel(k);
    if (camel !== k) {
      out[camel] = v;
    }
  }

  const archivedAt = row.archived_at ?? null;
  out.archivedAt = archivedAt;
  out.deletedAt = archivedAt;
  out.archived = Boolean(archivedAt);

  if (typeof metaObj?.legacyId === 'string') {
    out.legacyId = metaObj.legacyId;
  }

  return out;
}

const DEFAULT_FALLBACK_BY_COL: Record<string, unknown> = {
  fiscal_year: '2025-26',
  deductor_name: 'Deductor',
  institution: 'Bank',
  name: 'Untitled Record',
  title: 'Untitled Record',
  symbol: 'INDEX',
  bank_name: 'Bank',
  card_name: 'Card',
  paid_by: 'Owner',
  dish_name: 'Planned Meal',
  day_of_week: 'monday',
  meal_slot: 'lunch',
  front_text: 'Prompt',
  back_text: 'Answer',
  subject: 'Inbox Item',
  ruleset_name: 'Firewall Ruleset',
  hostname: 'example.com',
  rfc_number: 'RFC-001',
  target_url: 'https://example.com',
  scan_label: 'Secret Scan',
  resource_address: 'aws_instance.main',
  resource_type: 'aws_instance',
  slug: 'runbook-default',
  service_name: 'Core Service',
  node_name: 'pve-node-01',
  owner_name: 'Owner',
  exam_code: 'EXAM-01',
  exam_title: 'Certification Track',
  question: 'Question',
  answer: 'Answer',
  invoice_number: 'INV-0001',
  seller_name: 'Personal Record Consulting',
  buyer_name: 'Client',
  client_name: 'Client',
  service_title: 'Architecture Review',
  sku_code: 'SKU-001',
  movement_type: 'stock_in',
  quantity_delta: 0,
  encrypted_payload: 'encrypted',
  iv: '000000000000',
  salt: '0000000000000000',
  file_name: 'attachment.bin',
  blob_path: 'memory://blob',
  module_id: 'document-vault',
};

/**
 * Maps an incoming client/import JSON object into validated column values for a module table.
 */
function prepareColumnValues(
  meta: ModuleTableMeta,
  input: Record<string, unknown>,
  isCreate: boolean,
): { id: string; columns: Record<string, unknown>; colMap: Map<string, ColumnDescriptor> } {
  const colMap = getColumnMap(meta);
  const rawId = typeof input.id === 'string' ? input.id : undefined;
  const id = toDeterministicUuid(rawId);

  const columns: Record<string, unknown> = {};
  const extraMeta: Record<string, unknown> = {};

  if (rawId && rawId !== id) {
    extraMeta.legacyId = rawId;
  }

  for (const [rawKey, rawVal] of Object.entries(input)) {
    if (rawVal === undefined) continue;
    if (
      rawKey === 'id' ||
      rawKey === 'search_vector' ||
      rawKey === 'searchVector' ||
      rawKey === 'ingest_token_hash' ||
      rawKey === 'ingestTokenHash' ||
      rawKey === 'hasIngestToken'
    ) {
      continue;
    }

    if (rawKey === 'archived' || rawKey === 'deletedAt' || rawKey === 'archivedAt' || rawKey === 'archived_at') {
      if (rawKey === 'archived') {
        columns.archived_at = rawVal ? new Date().toISOString() : null;
      } else {
        columns.archived_at = typeof rawVal === 'string' && rawVal ? rawVal : null;
      }
      continue;
    }

    const snakeKey = camelToSnake(rawKey);
    if (colMap.has(rawKey)) {
      columns[rawKey] = coerceValueForColumn(rawKey, rawVal);
    } else if (colMap.has(snakeKey)) {
      columns[snakeKey] = coerceValueForColumn(snakeKey, rawVal);
    } else {
      extraMeta[rawKey] = rawVal;
    }
  }

  // Handle common alias mappings across legacy modules
  if (colMap.has(meta.primaryTextColumn) && columns[meta.primaryTextColumn] === undefined) {
    const fallbackTitle =
      input.title ??
      input.name ??
      input.subject ??
      input.hostname ??
      input.dishName ??
      input.clientName ??
      input.invoiceNumber ??
      input.rulesetName ??
      input.scanLabel ??
      input.serviceName ??
      input.nodeName ??
      input.front ??
      input.word;
    if (typeof fallbackTitle === 'string' && fallbackTitle.trim()) {
      columns[meta.primaryTextColumn] = fallbackTitle.trim();
    }
  }

  if (colMap.has('meta')) {
    const existingMeta =
      columns.meta && typeof columns.meta === 'object' && !Array.isArray(columns.meta)
        ? (columns.meta as Record<string, unknown>)
        : {};
    columns.meta = { ...extraMeta, ...existingMeta };
  }

  if (isCreate) {
    columns.id = id;
    for (const [colName, colDesc] of colMap.entries()) {
      if (colName === 'id' || colName === 'search_vector') continue;
      if (columns[colName] === undefined && colDesc.notNull && !colDesc.hasDefault) {
        if (colName === 'starts_at') {
          columns[colName] = new Date().toISOString();
        } else if (colName === 'ends_at') {
          columns[colName] = new Date(Date.now() + 3600_000).toISOString();
        } else if (colName in DEFAULT_FALLBACK_BY_COL) {
          columns[colName] = DEFAULT_FALLBACK_BY_COL[colName];
        } else if (colDesc.dataType === 'number') {
          columns[colName] = 0;
        } else if (colDesc.dataType === 'boolean') {
          columns[colName] = false;
        } else {
          columns[colName] = '';
        }
      }
    }
  }

  return { id, columns, colMap };
}

function isJsonColumn(colName: string, colMap: Map<string, ColumnDescriptor>): boolean {
  return colName === 'meta' || colMap.get(colName)?.dataType === 'json';
}

function serializeSqlColumnValue(
  colName: string,
  value: unknown,
  colMap: Map<string, ColumnDescriptor>,
): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (
    isJsonColumn(colName, colMap) ||
    (typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date))
  ) {
    return JSON.stringify(value);
  }
  return value;
}

function coerceValueForColumn(colName: string, val: unknown): unknown {
  if (val === null) return null;
  if (colName === 'tags' || colName === 'attendees' || colName === 'allowlist_patterns' || colName === 'item_ids') {
    if (Array.isArray(val)) return val.map((v) => String(v));
    return [];
  }
  if (
    colName.endsWith('_id') &&
    typeof val === 'string' &&
    val.trim() &&
    !UUID_REGEX.test(val.trim())
  ) {
    return toDeterministicUuid(val);
  }
  return val;
}

export interface PaginatedListResult {
  items: Record<string, unknown>[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface ServerListParams {
  page?: number;
  pageSize?: number;
  q?: string;
  tag?: string;
  includeArchived?: boolean;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  filters?: Record<string, string>;
}

/**
 * Lists rows from a module's Postgres table with server-side filtering, full-text search,
 * sorting, and pagination.
 */
export async function listModuleRecordsServer(
  moduleSlug: string,
  params: ServerListParams = {},
): Promise<PaginatedListResult> {
  await ensureDatabaseMigrated();
  const meta = resolveModuleTable(moduleSlug);
  if (!meta) {
    throw new Error(`Unknown module "${moduleSlug}".`);
  }

  const colMap = getColumnMap(meta);
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 50));
  const offset = (page - 1) * pageSize;

  const whereClauses: string[] = [];
  const values: unknown[] = [];

  if (!params.includeArchived && colMap.has('archived_at')) {
    whereClauses.push('archived_at is null');
  }

  if (params.tag && colMap.has('tags')) {
    values.push(params.tag);
    whereClauses.push(`$${values.length} = any(tags)`);
  }

  if (params.filters) {
    for (const [col, filterVal] of Object.entries(params.filters)) {
      const snakeCol = camelToSnake(col);
      const targetCol = meta.filterableColumns.includes(col)
        ? col
        : meta.filterableColumns.includes(snakeCol)
          ? snakeCol
          : null;
      if (targetCol && colMap.has(targetCol) && filterVal !== undefined && filterVal !== '') {
        values.push(filterVal);
        whereClauses.push(`"${targetCol}"::text = $${values.length}`);
      }
    }
  }

  if (params.q && params.q.trim()) {
    const q = params.q.trim();
    if (meta.hasFullTextSearch && colMap.has('search_vector')) {
      values.push(q);
      const qIdx = values.length;
      values.push(`%${q}%`);
      const likeIdx = values.length;
      whereClauses.push(
        `(search_vector @@ plainto_tsquery('english', $${qIdx}) or "${meta.primaryTextColumn}"::text ilike $${likeIdx})`,
      );
    } else if (colMap.has(meta.primaryTextColumn)) {
      values.push(`%${q}%`);
      whereClauses.push(`"${meta.primaryTextColumn}"::text ilike $${values.length}`);
    }
  }

  const whereSql = whereClauses.length > 0 ? `where ${whereClauses.join(' and ')}` : '';

  const requestedSort = params.sortBy ? camelToSnake(params.sortBy) : 'created_at';
  const safeSortCol =
    meta.sortableColumns.includes(requestedSort) && colMap.has(requestedSort)
      ? requestedSort
      : colMap.has('created_at')
        ? 'created_at'
        : meta.primaryTextColumn;
  const safeSortDir = params.sortDir === 'asc' ? 'asc' : 'desc';

  const countRes = await executeSql<{ total: string | number }>(
    `select count(*)::int as total from "${meta.tableName}" ${whereSql}`,
    values,
  );
  const total = Number(countRes.rows[0]?.total ?? 0);

  const listValues = [...values, pageSize, offset];
  const rowsRes = await executeSql<Record<string, unknown>>(
    `select * from "${meta.tableName}"
     ${whereSql}
     order by "${safeSortCol}" ${safeSortDir} nulls last
     limit $${listValues.length - 1} offset $${listValues.length}`,
    listValues,
  );

  return {
    items: rowsRes.rows.map(normalizeDbRowToRecord),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function getModuleRecordServer(
  moduleSlug: string,
  rawId: string,
): Promise<Record<string, unknown> | null> {
  await ensureDatabaseMigrated();
  const meta = resolveModuleTable(moduleSlug);
  if (!meta) {
    throw new Error(`Unknown module "${moduleSlug}".`);
  }
  const id = toDeterministicUuid(rawId);
  const res = await executeSql<Record<string, unknown>>(
    `select * from "${meta.tableName}" where id = $1::uuid limit 1`,
    [id],
  );
  return res.rows[0] ? normalizeDbRowToRecord(res.rows[0]) : null;
}

export async function createOrUpsertModuleRecordServer(
  moduleSlug: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  await ensureDatabaseMigrated();
  const meta = resolveModuleTable(moduleSlug);
  if (!meta) {
    throw new Error(`Unknown module "${moduleSlug}".`);
  }

  const { id, columns, colMap } = prepareColumnValues(meta, payload, true);
  const colNames = Object.keys(columns);
  const colIdentifiers = colNames.map((c) => `"${c}"`).join(', ');
  const placeholders = colNames
    .map((c, idx) => (isJsonColumn(c, colMap) ? `$${idx + 1}::jsonb` : `$${idx + 1}`))
    .join(', ');
  const updateSet = colNames
    .filter((c) => c !== 'id' && c !== 'created_at' && c !== 'updated_at')
    .map((c) => `"${c}" = excluded."${c}"`)
    .join(', ');

  const paramValues = colNames.map((c) => serializeSqlColumnValue(c, columns[c], colMap));

  const sql = updateSet
    ? `insert into "${meta.tableName}" (${colIdentifiers})
       values (${placeholders})
       on conflict (id) do update set ${updateSet}, updated_at = now()
       returning *`
    : `insert into "${meta.tableName}" (${colIdentifiers})
       values (${placeholders})
       on conflict (id) do update set updated_at = now()
       returning *`;

  const res = await executeSql<Record<string, unknown>>(sql, paramValues);
  return normalizeDbRowToRecord(res.rows[0] ?? { id, ...columns });
}

export async function updateModuleRecordServer(
  moduleSlug: string,
  rawId: string,
  patch: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  await ensureDatabaseMigrated();
  const meta = resolveModuleTable(moduleSlug);
  if (!meta) {
    throw new Error(`Unknown module "${moduleSlug}".`);
  }

  const existing = await getModuleRecordServer(moduleSlug, rawId);
  if (!existing) return null;

  const id = String(existing.id);
  const { columns, colMap } = prepareColumnValues(meta, patch, false);
  delete columns.id;
  delete columns.created_at;
  delete columns.updated_at;

  const colNames = Object.keys(columns);
  if (colNames.length === 0) {
    return existing;
  }

  const assignments = colNames.map((c, idx) =>
    isJsonColumn(c, colMap) ? `"${c}" = $${idx + 2}::jsonb` : `"${c}" = $${idx + 2}`,
  );
  assignments.push('updated_at = now()');

  const paramValues = [
    id,
    ...colNames.map((c) => serializeSqlColumnValue(c, columns[c], colMap)),
  ];

  const res = await executeSql<Record<string, unknown>>(
    `update "${meta.tableName}"
     set ${assignments.join(', ')}
     where id = $1::uuid
     returning *`,
    paramValues,
  );
  return res.rows[0] ? normalizeDbRowToRecord(res.rows[0]) : null;
}

export async function deleteModuleRecordServer(
  moduleSlug: string,
  rawId: string,
  options?: { hard?: boolean },
): Promise<boolean> {
  await ensureDatabaseMigrated();
  const meta = resolveModuleTable(moduleSlug);
  if (!meta) {
    throw new Error(`Unknown module "${moduleSlug}".`);
  }
  const id = toDeterministicUuid(rawId);

  if (options?.hard) {
    const res = await executeSql(
      `delete from "${meta.tableName}" where id = $1::uuid`,
      [id],
    );
    return res.rowCount > 0;
  }

  const res = await executeSql(
    `update "${meta.tableName}"
     set archived_at = now(), updated_at = now()
     where id = $1::uuid`,
    [id],
  );
  return res.rowCount > 0;
}

export function listRegisteredModuleSlugs(): string[] {
  return Object.keys(MODULE_TABLE_REGISTRY);
}
