import crypto from 'node:crypto';
import type { Table } from 'dexie';
import { db, getModuleData, saveModuleData } from '../lib/db';
import { apiFetch, reportClientDbError } from '../lib/csrf-client';
import { isSensitiveModuleSlug } from '../lib/sensitive-modules';

export interface BaseEntity {
  id: string;
  createdAt?: string;
  updatedAt?: string;
  archived?: boolean;
  deletedAt?: string | null;
  tags?: string[];
}

export interface RepositoryListOptions {
  includeArchived?: boolean;
  includeDeleted?: boolean;
  page?: number;
  pageSize?: number;
  q?: string;
  tag?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  filters?: Record<string, string>;
}

/**
 * Standard repository contract across Personal-Record modules.
 * Backed by Neon Postgres (`/api/<module>`) with read-through IndexedDB caching strictly
 * for non-sensitive modules, cleared on logout. Refuses writes whenever Postgres is unreachable.
 */
export interface RecordRepository<
  T extends BaseEntity,
  Draft = Omit<T, 'id' | 'createdAt' | 'updatedAt'>,
> {
  readonly name: string;
  list(options?: RepositoryListOptions): Promise<T[]>;
  get(id: string): Promise<T | null>;
  create(draft: Draft & Partial<BaseEntity>): Promise<T>;
  update(id: string, patch: Partial<T>): Promise<T | null>;
  archive(id: string, archived?: boolean): Promise<T | null>;
  delete(id: string, options?: { hard?: boolean }): Promise<boolean>;
  search(query: string, fields?: Array<keyof T>): Promise<T[]>;
}

function makeId(prefix: string): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}_${crypto.randomUUID()}`;
}

function normalizeModuleSlug(collection: string): string {
  return collection.replace(/^module:/, '').trim().toLowerCase();
}

function filterActive<T extends BaseEntity>(items: T[], options?: RepositoryListOptions): T[] {
  return items.filter((item) => {
    if (!options?.includeDeleted && item.deletedAt) return false;
    if (!options?.includeArchived && item.archived) return false;
    return true;
  });
}

function matchesSearch<T extends BaseEntity>(
  item: T,
  query: string,
  fields?: Array<keyof T>,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const keys = fields && fields.length > 0 ? fields : (Object.keys(item) as Array<keyof T>);
  for (const key of keys) {
    const val = item[key];
    if (typeof val === 'string' && val.toLowerCase().includes(q)) return true;
    if (typeof val === 'number' && String(val).includes(q)) return true;
    if (Array.isArray(val) && val.some((v) => String(v).toLowerCase().includes(q))) return true;
  }
  return false;
}

function isBrowserFetchEnvironment(): boolean {
  return typeof window !== 'undefined' && typeof fetch === 'function';
}

async function performRemoteMutation(params: {
  op: 'create' | 'update' | 'delete';
  slug: string;
  recordId: string;
  payload?: unknown;
  hard?: boolean;
}): Promise<unknown> {
  if (!isBrowserFetchEnvironment()) return null;

  let res: Response;
  if (params.op === 'create') {
    res = await apiFetch(`/api/${encodeURIComponent(params.slug)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params.payload ?? {}),
    });
  } else if (params.op === 'update') {
    res = await apiFetch(
      `/api/${encodeURIComponent(params.slug)}/${encodeURIComponent(params.recordId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params.payload ?? {}),
      },
    );
  } else {
    const hardQuery = params.hard ? '?hard=true' : '';
    res = await apiFetch(
      `/api/${encodeURIComponent(params.slug)}/${encodeURIComponent(params.recordId)}${hardQuery}`,
      { method: 'DELETE' },
    );
  }

  if (!res.ok) {
    const errBody = (await res.clone().json().catch(() => ({}))) as { error?: string };
    const msg = errBody.error || `Database ${params.op} refused (${res.status}).`;
    if (res.status === 503) reportClientDbError(msg);
    throw new Error(msg);
  }

  const json = (await res.json().catch(() => ({}))) as { data?: unknown };
  return json.data ?? null;
}

/**
 * Clears all local IndexedDB read-through caches, non-sensitive localStorage keys,
 * and Service Worker Cache Storage on logout.
 */
export async function clearOfflineCacheOnLogout(): Promise<void> {
  try {
    await Promise.all([
      db.moduleStates.clear(),
      db.settings.clear(),
      db.recents.clear(),
      db.favorites.clear(),
      db.vaultItems.clear(),
      db.notesEntries.clear(),
      db.shoppingLists.clear(),
      db.shoppingItems.clear(),
      db.shoppingCatalogue.clear(),
      db.shoppingTrips.clear(),
      db.shoppingWishlist.clear(),
      db.wardrobeItems.clear(),
      db.wardrobeOutfits.clear(),
      db.wardrobeWearLogs.clear(),
      db.wardrobeWishlist.clear(),
      db.wardrobePhotos.clear(),
      db.kitchenItems.clear(),
      db.kitchenLogs.clear(),
      db.kitchenLpgEntries.clear(),
      db.kitchenRecipes.clear(),
      db.personalThings.clear(),
      db.personalThingLends.clear(),
      db.personalThingChecklists.clear(),
      db.personalThingWishlist.clear(),
      db.personalThingAttachments.clear(),
      db.homeRooms.clear(),
      db.homeItems.clear(),
      db.homeMaintenanceTasks.clear(),
      db.homeMoveLogs.clear(),
      db.homeWishlists.clear(),
      db.homeAttachments.clear(),
      db.offlineWriteQueue.clear(),
      db.offlineConflicts.clear(),
    ]);
  } catch {
    // Ignore errors when clearing IndexedDB
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('pr_collapsed_groups');
      localStorage.removeItem('pr_secrets_scanner_suppressions_v1');
      localStorage.removeItem('pr_recent_searches_v2');
    }
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem('pr_session_booted');
    }
  } catch {
    // Ignore Web Storage cleanup errors
  }

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.controller?.postMessage({ type: 'LOGOUT_PURGE' });
    }
    if (typeof window !== 'undefined' && 'caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k)));
    }
  } catch {
    // Ignore errors when clearing Cache Storage
  }
}

/**
 * Postgres-first RecordRepository with optional read-through Dexie cache for non-sensitive collections.
 * In Node/Vitest (no window), operates directly on the supplied Dexie table for unit isolation.
 */
export function createDexieTableRepository<
  T extends BaseEntity,
  Draft = Omit<T, 'id' | 'createdAt' | 'updatedAt'>,
>(name: string, table: Table<T, string>): RecordRepository<T, Draft> {
  const slug = normalizeModuleSlug(name);
  const isSensitive = isSensitiveModuleSlug(slug);

  return {
    name,
    async list(options) {
      if (isBrowserFetchEnvironment()) {
        const qs = new URLSearchParams();
        if (options?.includeArchived || options?.includeDeleted) {
          qs.set('includeArchived', 'true');
        }
        if (options?.q) qs.set('q', options.q);
        if (options?.tag) qs.set('tag', options.tag);
        if (options?.sortBy) qs.set('sortBy', options.sortBy);
        if (options?.sortDir) qs.set('sortDir', options.sortDir);

        const res = await apiFetch(
          `/api/${encodeURIComponent(slug)}${qs.toString() ? `?${qs.toString()}` : ''}`,
        );
        if (!res.ok) {
          const errBody = (await res.clone().json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || `Failed to load ${slug} from database (${res.status}).`);
        }
        const body = (await res.json()) as { items?: T[] };
        const items = Array.isArray(body.items) ? body.items : [];
        if (!isSensitive) {
          await table.clear().catch(() => {});
          if (items.length > 0) await table.bulkPut(items).catch(() => {});
        }
        return filterActive(items, options);
      }

      const all = await table.toArray();
      return filterActive(all, options);
    },
    async get(id) {
      if (isBrowserFetchEnvironment()) {
        const res = await apiFetch(`/api/${encodeURIComponent(slug)}/${encodeURIComponent(id)}`);
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`Failed to fetch ${slug}/${id}`);
        const json = (await res.json()) as { data?: T };
        return json.data ?? null;
      }
      const row = await table.get(id);
      return row ?? null;
    },
    async create(draft) {
      const now = new Date().toISOString();
      const entity = {
        ...draft,
        id: draft.id || makeId(name),
        archived: draft.archived ?? false,
        deletedAt: draft.deletedAt ?? null,
        createdAt: draft.createdAt || now,
        updatedAt: now,
      } as unknown as T;
      const remote = await performRemoteMutation({
        op: 'create',
        slug,
        recordId: entity.id,
        payload: entity,
      });
      const saved = (remote as T) || entity;
      if (!isSensitive || !isBrowserFetchEnvironment()) {
        await table.put(saved);
      }
      return saved;
    },
    async update(id, patch) {
      if (isBrowserFetchEnvironment()) {
        const remote = await performRemoteMutation({
          op: 'update',
          slug,
          recordId: id,
          payload: { ...patch, id },
        });
        const saved = (remote as T) || null;
        if (saved && !isSensitive) {
          await table.put(saved);
        }
        return saved;
      }
      const existing = await table.get(id);
      if (!existing) return null;
      const updated: T = { ...existing, ...patch, id, updatedAt: new Date().toISOString() };
      await table.put(updated);
      return updated;
    },
    async archive(id, archived = true) {
      return this.update(id, { archived, archivedAt: archived ? new Date().toISOString() : null } as unknown as Partial<T>);
    },
    async delete(id, options) {
      if (isBrowserFetchEnvironment()) {
        await performRemoteMutation({
          op: 'delete',
          slug,
          recordId: id,
          hard: Boolean(options?.hard),
        });
        if (!isSensitive) {
          await table.delete(id).catch(() => {});
        }
        return true;
      }
      const existing = await table.get(id);
      if (!existing) return false;
      if (options?.hard) {
        await table.delete(id);
        return true;
      }
      await table.put({
        ...existing,
        deletedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      return true;
    },
    async search(query, fields) {
      const active = await this.list({ q: query });
      return active.filter((item) => matchesSearch(item, query, fields));
    },
  };
}

/**
 * Postgres-first RecordRepository for module_states collections with non-sensitive read-through cache.
 */
export function createModuleStateRepository<
  T extends BaseEntity,
  Draft = Omit<T, 'id' | 'createdAt' | 'updatedAt'>,
>(moduleId: string, fallback: T[] = []): RecordRepository<T, Draft> {
  const slug = normalizeModuleSlug(moduleId);
  const isSensitive = isSensitiveModuleSlug(slug);

  const readAll = async (): Promise<T[]> => {
    const raw = await getModuleData<T[]>(moduleId, fallback);
    return Array.isArray(raw) ? raw : fallback;
  };

  const writeAll = async (items: T[]): Promise<void> => {
    if (!isSensitive) {
      await saveModuleData(moduleId, items);
    }
  };

  return {
    name: moduleId,
    async list(options) {
      if (isBrowserFetchEnvironment()) {
        const qs = new URLSearchParams();
        if (options?.includeArchived || options?.includeDeleted) {
          qs.set('includeArchived', 'true');
        }
        if (options?.q) qs.set('q', options.q);
        const res = await apiFetch(
          `/api/${encodeURIComponent(slug)}${qs.toString() ? `?${qs.toString()}` : ''}`,
        );
        if (!res.ok) {
          throw new Error(`Failed to fetch ${slug} from database (${res.status}).`);
        }
        const body = (await res.json()) as { items?: T[] };
        const items = Array.isArray(body.items) ? body.items : [];
        await writeAll(items);
        return filterActive(items, options);
      }
      const all = await readAll();
      return filterActive(all, options);
    },
    async get(id) {
      if (isBrowserFetchEnvironment()) {
        const res = await apiFetch(`/api/${encodeURIComponent(slug)}/${encodeURIComponent(id)}`);
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`Failed to fetch ${slug}/${id}`);
        const json = (await res.json()) as { data?: T };
        return json.data ?? null;
      }
      const all = await readAll();
      return all.find((item) => item.id === id) ?? null;
    },
    async create(draft) {
      const now = new Date().toISOString();
      const entity = {
        ...draft,
        id: draft.id || makeId(moduleId),
        archived: draft.archived ?? false,
        deletedAt: draft.deletedAt ?? null,
        createdAt: draft.createdAt || now,
        updatedAt: now,
      } as unknown as T;
      const remote = await performRemoteMutation({
        op: 'create',
        slug,
        recordId: entity.id,
        payload: entity,
      });
      const saved = (remote as T) || entity;
      const all = await readAll();
      await writeAll([...all.filter((x) => x.id !== saved.id), saved]);
      return saved;
    },
    async update(id, patch) {
      if (isBrowserFetchEnvironment()) {
        const remote = await performRemoteMutation({
          op: 'update',
          slug,
          recordId: id,
          payload: { ...patch, id },
        });
        return (remote as T) || null;
      }
      const all = await readAll();
      const idx = all.findIndex((item) => item.id === id);
      if (idx === -1) return null;
      const updated: T = { ...all[idx], ...patch, id, updatedAt: new Date().toISOString() };
      const next = [...all];
      next[idx] = updated;
      await writeAll(next);
      return updated;
    },
    async archive(id, archived = true) {
      return this.update(id, { archived, archivedAt: archived ? new Date().toISOString() : null } as unknown as Partial<T>);
    },
    async delete(id, options) {
      if (isBrowserFetchEnvironment()) {
        await performRemoteMutation({
          op: 'delete',
          slug,
          recordId: id,
          hard: Boolean(options?.hard),
        });
        return true;
      }
      const all = await readAll();
      const idx = all.findIndex((item) => item.id === id);
      if (idx === -1) return false;
      if (options?.hard) {
        await writeAll(all.filter((item) => item.id !== id));
        return true;
      }
      const next = [...all];
      next[idx] = { ...next[idx], deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      await writeAll(next);
      return true;
    },
    async search(query, fields) {
      const active = await this.list({ q: query });
      return active.filter((item) => matchesSearch(item, query, fields));
    },
  };
}

/**
 * Legacy helper kept for explicit admin migration uploads (`syncLocalDatabaseToPostgres`).
 */
export async function syncLocalDatabaseToPostgres(): Promise<{
  ok: boolean;
  configured: boolean;
  syncedCount: number;
}> {
  const [
    moduleStates,
    vaultItems,
    notesEntries,
    shoppingLists,
    shoppingItems,
    wardrobeItems,
    wardrobeOutfits,
    kitchenItems,
    kitchenRecipes,
    personalThings,
    homeRooms,
    homeItems,
  ] = await Promise.all([
    db.moduleStates.toArray(),
    db.vaultItems.toArray(),
    db.notesEntries.toArray(),
    db.shoppingLists.toArray(),
    db.shoppingItems.toArray(),
    db.wardrobeItems.toArray(),
    db.wardrobeOutfits.toArray(),
    db.kitchenItems.toArray(),
    db.kitchenRecipes.toArray(),
    db.personalThings.toArray(),
    db.homeRooms.toArray(),
    db.homeItems.toArray(),
  ]);

  const res = await apiFetch('/api/records', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      op: 'sync-snapshot',
      snapshot: {
        moduleStates,
        vaultItems,
        notesEntries,
        shoppingLists,
        shoppingItems,
        wardrobeItems,
        wardrobeOutfits,
        kitchenItems,
        kitchenRecipes,
        personalThings,
        homeRooms,
        homeItems,
      },
    }),
  });

  if (!res.ok) {
    return { ok: false, configured: false, syncedCount: 0 };
  }
  const data = (await res.json()) as {
    ok?: boolean;
    configured?: boolean;
    syncedCount?: number;
  };
  return {
    ok: Boolean(data.ok),
    configured: Boolean(data.configured),
    syncedCount: data.syncedCount ?? 0,
  };
}

export const repositories = {
  notesVault: () => createDexieTableRepository('notes-vault', db.notesEntries),
  shoppingLists: () => createDexieTableRepository('shopping-lists', db.shoppingLists),
  shoppingItems: () => createDexieTableRepository('shopping-items', db.shoppingItems),
  wardrobeItems: () => createDexieTableRepository('wardrobe', db.wardrobeItems),
  kitchenItems: () => createDexieTableRepository('kitchen', db.kitchenItems),
  personalThings: () => createDexieTableRepository('personal-things', db.personalThings),
  homeRooms: () => createDexieTableRepository('home-rooms', db.homeRooms),
  homeItems: () => createDexieTableRepository('home-items', db.homeItems),
  moduleState: <T extends BaseEntity>(moduleId: string, fallback: T[] = []) =>
    createModuleStateRepository<T>(moduleId, fallback),
};
