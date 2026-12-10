import type { Table } from 'dexie';
import { db, getModuleData, saveModuleData } from '../lib/db';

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
 * Backed by Neon Postgres (/api/<module>) with a read-through IndexedDB cache
 * for non-sensitive modules and an offline write queue that replays on reconnect.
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

export interface QueuedOfflineMutation {
  id: string;
  moduleSlug: string;
  op: 'create' | 'update' | 'delete';
  recordId: string;
  payload?: unknown;
  hard?: boolean;
  queuedAt: string;
}

const OFFLINE_QUEUE_KEY = 'pr_offline_write_queue_v1';
const SENSITIVE_MODULES = new Set([
  'document-vault',
  'notes-vault',
  'notes',
  'secrets-scanner',
  'file-attachments',
]);

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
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

export async function getOfflineWriteQueue(): Promise<QueuedOfflineMutation[]> {
  try {
    const raw = await getModuleData<QueuedOfflineMutation[]>(OFFLINE_QUEUE_KEY, []);
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

async function saveOfflineWriteQueue(queue: QueuedOfflineMutation[]): Promise<void> {
  try {
    await saveModuleData(OFFLINE_QUEUE_KEY, queue);
  } catch {
    // Ignore IndexedDB quota/closed errors
  }
}

export async function enqueueOfflineMutation(
  mutation: Omit<QueuedOfflineMutation, 'id' | 'queuedAt'>,
): Promise<void> {
  const queue = await getOfflineWriteQueue();
  queue.push({
    ...mutation,
    id: makeId('outbox'),
    queuedAt: new Date().toISOString(),
  });
  await saveOfflineWriteQueue(queue);
}

/**
 * Replays queued offline mutations against /api/<module> in FIFO order on reconnect.
 */
export async function replayOfflineWriteQueue(): Promise<{
  replayed: number;
  remaining: number;
}> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { replayed: 0, remaining: 0 };
  }
  const queue = await getOfflineWriteQueue();
  if (queue.length === 0) return { replayed: 0, remaining: 0 };

  const remaining: QueuedOfflineMutation[] = [];
  let replayed = 0;

  for (const item of queue) {
    const slug = normalizeModuleSlug(item.moduleSlug);
    try {
      let res: Response;
      if (item.op === 'create') {
        res = await fetch(`/api/${encodeURIComponent(slug)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
          body: JSON.stringify(item.payload ?? {}),
        });
      } else if (item.op === 'update') {
        res = await fetch(
          `/api/${encodeURIComponent(slug)}/${encodeURIComponent(item.recordId)}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
            body: JSON.stringify(item.payload ?? {}),
          },
        );
      } else {
        const hardParam = item.hard ? '?hard=true' : '';
        res = await fetch(
          `/api/${encodeURIComponent(slug)}/${encodeURIComponent(item.recordId)}${hardParam}`,
          {
            method: 'DELETE',
            headers: { 'X-Requested-With': 'fetch' },
          },
        );
      }
      if (res.ok || res.status === 404) {
        replayed++;
      } else {
        remaining.push(item);
      }
    } catch {
      remaining.push(item);
    }
  }

  await saveOfflineWriteQueue(remaining);
  return { replayed, remaining: remaining.length };
}

// Automatically attach browser reconnect listener once
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('online', () => {
    void replayOfflineWriteQueue();
  });
}

/**
 * Clears the local IndexedDB read-through cache and offline queue on logout.
 */
export async function clearOfflineCacheOnLogout(): Promise<void> {
  try {
    await Promise.all([
      db.moduleStates.clear(),
      db.vaultItems.clear(),
      db.notesEntries.clear(),
      db.shoppingLists.clear(),
      db.shoppingItems.clear(),
      db.shoppingWishlist.clear(),
      db.wardrobeItems.clear(),
      db.wardrobeOutfits.clear(),
      db.kitchenItems.clear(),
      db.kitchenRecipes.clear(),
      db.kitchenLpgEntries.clear(),
      db.personalThings.clear(),
      db.personalThingLends.clear(),
      db.personalThingChecklists.clear(),
      db.homeRooms.clear(),
      db.homeItems.clear(),
      db.homeMaintenanceTasks.clear(),
      db.homeWishlists.clear(),
    ]);
  } catch {
    // Ignore errors when clearing IndexedDB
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
 * Dispatches a mutation to /api/<module> and queues it into the offline outbox
 * if the network is unreachable so it replays automatically on reconnect.
 */
function dispatchToModuleApi(params: {
  op: 'create' | 'update' | 'delete';
  collection: string;
  recordId: string;
  payload?: unknown;
  hard?: boolean;
}): void {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return;
  const slug = normalizeModuleSlug(params.collection);

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    void enqueueOfflineMutation({
      moduleSlug: slug,
      op: params.op,
      recordId: params.recordId,
      payload: params.payload,
      hard: params.hard,
    });
    return;
  }

  const runFetch = async () => {
    if (params.op === 'create') {
      const res = await fetch(`/api/${encodeURIComponent(slug)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify(params.payload ?? {}),
      });
      if (!res.ok) throw new Error('API create failed');
    } else if (params.op === 'update') {
      const res = await fetch(
        `/api/${encodeURIComponent(slug)}/${encodeURIComponent(params.recordId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
          body: JSON.stringify(params.payload ?? {}),
        },
      );
      if (res.status === 404 && params.payload) {
        await fetch(`/api/${encodeURIComponent(slug)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
          body: JSON.stringify(params.payload),
        });
      } else if (!res.ok) {
        throw new Error('API update failed');
      }
    } else {
      const hardQuery = params.hard ? '?hard=true' : '';
      const res = await fetch(
        `/api/${encodeURIComponent(slug)}/${encodeURIComponent(params.recordId)}${hardQuery}`,
        {
          method: 'DELETE',
          headers: { 'X-Requested-With': 'fetch' },
        },
      );
      if (!res.ok && res.status !== 404) throw new Error('API delete failed');
    }
  };

  void runFetch().catch(() => {
    void enqueueOfflineMutation({
      moduleSlug: slug,
      op: params.op,
      recordId: params.recordId,
      payload: params.payload,
      hard: params.hard,
    });
  });
}

/**
 * Creates a RecordRepository backed by a dedicated Dexie IndexedDB table
 * (read-through cache for non-sensitive modules) with automatic write-through
 * and offline queueing to /api/<module>.
 */
export function createDexieTableRepository<
  T extends BaseEntity,
  Draft = Omit<T, 'id' | 'createdAt' | 'updatedAt'>,
>(name: string, table: Table<T, string>): RecordRepository<T, Draft> {
  const slug = normalizeModuleSlug(name);
  const isSensitive = SENSITIVE_MODULES.has(slug);

  return {
    name,
    async list(options) {
      if (
        typeof window !== 'undefined' &&
        typeof fetch === 'function' &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      ) {
        try {
          const qs = new URLSearchParams();
          if (options?.includeArchived || options?.includeDeleted) {
            qs.set('includeArchived', 'true');
          }
          if (options?.q) qs.set('q', options.q);
          if (options?.tag) qs.set('tag', options.tag);
          if (options?.sortBy) qs.set('sortBy', options.sortBy);
          if (options?.sortDir) qs.set('sortDir', options.sortDir);
          const res = await fetch(
            `/api/${encodeURIComponent(slug)}${qs.toString() ? `?${qs.toString()}` : ''}`,
          );
          if (res.ok) {
            const body = (await res.json()) as { items?: T[] };
            if (Array.isArray(body.items) && body.items.length > 0) {
              if (!isSensitive) {
                await table.bulkPut(body.items);
              } else {
                return filterActive(body.items, options);
              }
            }
          }
        } catch {
          // Offline fallback to IndexedDB read-through cache
        }
      }
      const all = await table.toArray();
      return filterActive(all, options);
    },
    async get(id) {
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
      await table.put(entity);
      dispatchToModuleApi({
        op: 'create',
        collection: slug,
        recordId: entity.id,
        payload: entity,
      });
      return entity;
    },
    async update(id, patch) {
      const existing = await table.get(id);
      if (!existing) return null;
      const updated: T = {
        ...existing,
        ...patch,
        id,
        updatedAt: new Date().toISOString(),
      };
      await table.put(updated);
      dispatchToModuleApi({
        op: 'update',
        collection: slug,
        recordId: id,
        payload: updated,
      });
      return updated;
    },
    async archive(id, archived = true) {
      return this.update(id, { archived } as Partial<T>);
    },
    async delete(id, options) {
      const existing = await table.get(id);
      if (!existing) return false;
      if (options?.hard) {
        await table.delete(id);
        dispatchToModuleApi({
          op: 'delete',
          collection: slug,
          recordId: id,
          hard: true,
        });
        return true;
      }
      const softDeleted: T = {
        ...existing,
        deletedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await table.put(softDeleted);
      dispatchToModuleApi({
        op: 'delete',
        collection: slug,
        recordId: id,
        hard: false,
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
 * Creates a RecordRepository backed by a read-through IndexedDB cache (`db.moduleStates`)
 * with write-through and offline write queue replay against `/api/<moduleId>`.
 */
export function createModuleStateRepository<
  T extends BaseEntity,
  Draft = Omit<T, 'id' | 'createdAt' | 'updatedAt'>,
>(moduleId: string, fallback: T[] = []): RecordRepository<T, Draft> {
  const slug = normalizeModuleSlug(moduleId);
  const isSensitive = SENSITIVE_MODULES.has(slug);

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
      if (
        typeof window !== 'undefined' &&
        typeof fetch === 'function' &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      ) {
        try {
          const qs = new URLSearchParams();
          if (options?.includeArchived || options?.includeDeleted) {
            qs.set('includeArchived', 'true');
          }
          if (options?.q) qs.set('q', options.q);
          const res = await fetch(
            `/api/${encodeURIComponent(slug)}${qs.toString() ? `?${qs.toString()}` : ''}`,
          );
          if (res.ok) {
            const body = (await res.json()) as { items?: T[] };
            if (Array.isArray(body.items) && body.items.length > 0) {
              await writeAll(body.items);
              if (isSensitive) {
                return filterActive(body.items, options);
              }
            }
          }
        } catch {
          // Offline fallback to IndexedDB read-through cache
        }
      }
      const all = await readAll();
      return filterActive(all, options);
    },
    async get(id) {
      const all = await readAll();
      return all.find((item) => item.id === id) ?? null;
    },
    async create(draft) {
      const all = await readAll();
      const now = new Date().toISOString();
      const entity = {
        ...draft,
        id: draft.id || makeId(moduleId),
        archived: draft.archived ?? false,
        deletedAt: draft.deletedAt ?? null,
        createdAt: draft.createdAt || now,
        updatedAt: now,
      } as unknown as T;
      await writeAll([...all, entity]);
      dispatchToModuleApi({
        op: 'create',
        collection: slug,
        recordId: entity.id,
        payload: entity,
      });
      return entity;
    },
    async update(id, patch) {
      const all = await readAll();
      const idx = all.findIndex((item) => item.id === id);
      if (idx === -1) return null;
      const updated: T = {
        ...all[idx],
        ...patch,
        id,
        updatedAt: new Date().toISOString(),
      };
      const next = [...all];
      next[idx] = updated;
      await writeAll(next);
      dispatchToModuleApi({
        op: 'update',
        collection: slug,
        recordId: id,
        payload: updated,
      });
      return updated;
    },
    async archive(id, archived = true) {
      return this.update(id, { archived } as Partial<T>);
    },
    async delete(id, options) {
      const all = await readAll();
      const idx = all.findIndex((item) => item.id === id);
      if (idx === -1) return false;
      if (options?.hard) {
        await writeAll(all.filter((item) => item.id !== id));
        dispatchToModuleApi({
          op: 'delete',
          collection: slug,
          recordId: id,
          hard: true,
        });
        return true;
      }
      const next = [...all];
      next[idx] = {
        ...next[idx],
        deletedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await writeAll(next);
      dispatchToModuleApi({
        op: 'delete',
        collection: slug,
        recordId: id,
        hard: false,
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
 * Pushes a full snapshot of local IndexedDB tables to Neon Postgres (/api/records)
 * and replays any queued offline writes.
 */
export async function syncLocalDatabaseToPostgres(): Promise<{
  ok: boolean;
  configured: boolean;
  syncedCount: number;
}> {
  await replayOfflineWriteQueue();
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

  const res = await fetch('/api/records', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'fetch',
    },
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
