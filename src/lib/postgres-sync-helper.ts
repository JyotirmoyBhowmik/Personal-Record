import type { Table } from 'dexie';
import { apiFetch, reportClientDbError } from './csrf-client';

export function canSyncWithServer(): boolean {
  return typeof window !== 'undefined' && typeof fetch === 'function';
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function syncRecordToPostgresApi(
  slug: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  if (!canSyncWithServer()) return null;

  const rawId = payload.id ? String(payload.id) : '';
  if (rawId && UUID_RE.test(rawId)) {
    const patchRes = await apiFetch(`/api/${slug}/${encodeURIComponent(rawId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (patchRes.ok) {
      const json = (await patchRes.json().catch(() => ({}))) as { data?: Record<string, unknown> };
      return json.data ?? null;
    }
    if (patchRes.status !== 404) {
      const errBody = (await patchRes.clone().json().catch(() => ({}))) as {
        error?: string | { message?: string };
      };
      const rawErr =
        typeof errBody.error === 'string' ? errBody.error : errBody.error?.message;
      const msg = rawErr || `Database update refused for ${slug} (${patchRes.status}).`;
      if (patchRes.status === 503) reportClientDbError(msg);
      throw new Error(msg);
    }
  }

  const postRes = await apiFetch(`/api/${slug}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!postRes.ok) {
    const errBody = (await postRes.clone().json().catch(() => ({}))) as {
      error?: string | { message?: string };
    };
    const rawErr =
      typeof errBody.error === 'string' ? errBody.error : errBody.error?.message;
    const msg = rawErr || `Database write refused for ${slug} (${postRes.status}).`;
    if (postRes.status === 503) reportClientDbError(msg);
    throw new Error(msg);
  }
  const postJson = (await postRes.json().catch(() => ({}))) as { data?: Record<string, unknown> };
  return postJson.data ?? null;
}

export async function deleteRecordFromPostgresApi(
  slug: string,
  id: string,
  hard = true,
): Promise<void> {
  if (!canSyncWithServer() || !id) return;
  const res = await apiFetch(
    `/api/${slug}/${encodeURIComponent(id)}${hard ? '?hard=true' : ''}`,
    { method: 'DELETE' },
  );
  if (!res.ok && res.status !== 404) {
    const errBody = (await res.clone().json().catch(() => ({}))) as {
      error?: string | { message?: string };
    };
    const rawErr =
      typeof errBody.error === 'string' ? errBody.error : errBody.error?.message;
    const msg = rawErr || `Database delete refused for ${slug} (${res.status}).`;
    if (res.status === 503) reportClientDbError(msg);
    throw new Error(msg);
  }
}

export async function fetchCollectionFromPostgresApi(
  slug: string,
  queryString = 'pageSize=200&includeArchived=true',
): Promise<Record<string, unknown>[] | null> {
  if (!canSyncWithServer()) return null;
  const res = await apiFetch(`/api/${slug}?${queryString}`, { method: 'GET' });
  if (res.status === 403) {
    // Expected when Level 2 / Level 3 unlock is pending
    return null;
  }
  if (!res.ok) {
    const errBody = (await res.clone().json().catch(() => ({}))) as {
      error?: string | { message?: string };
    };
    const rawErr =
      typeof errBody.error === 'string' ? errBody.error : errBody.error?.message;
    const msg = rawErr || `Database load failed for ${slug} (${res.status}).`;
    if (res.status === 503) reportClientDbError(msg);
    throw new Error(msg);
  }
  const json = (await res.json()) as { items?: Record<string, unknown>[] };
  return Array.isArray(json.items) ? json.items : [];
}

/**
 * Replaces a non-sensitive Dexie read-through cache table cleanly with the authoritative
 * Postgres dataset (including clearing stale rows when Postgres returns `[]`).
 */
export async function replaceDexieCache<T extends { id: string }>(
  table: Table<T, string>,
  items: T[],
): Promise<void> {
  await table.clear();
  if (items.length > 0) {
    await table.bulkPut(items);
  }
}
