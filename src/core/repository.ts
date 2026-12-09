import type { Table } from 'dexie';
import { db, getModuleData, saveModuleData } from '../lib/db';

export interface BaseEntity {
  id: string;
  createdAt?: string;
  updatedAt?: string;
  archived?: boolean;
  deletedAt?: string | null;
}

export interface RepositoryListOptions {
  includeArchived?: boolean;
  includeDeleted?: boolean;
}

/**
 * Standard repository contract across Personal-Record modules.
 * Abstracts the underlying storage engine (currently IndexedDB via Dexie)
 * so a future server database adapter can be swapped in transparently.
 */
export interface RecordRepository<T extends BaseEntity, Draft = Omit<T, 'id' | 'createdAt' | 'updatedAt'>> {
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
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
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

/**
 * Creates a RecordRepository backed by a dedicated Dexie IndexedDB table.
 */
export function createDexieTableRepository<
  T extends BaseEntity,
  Draft = Omit<T, 'id' | 'createdAt' | 'updatedAt'>,
>(name: string, table: Table<T, string>): RecordRepository<T, Draft> {
  return {
    name,
    async list(options) {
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
      const active = await this.list();
      return active.filter((item) => matchesSearch(item, query, fields));
    },
  };
}

/**
 * Creates a RecordRepository backed by a JSON array in `db.moduleStates` (key-value store
 * used by lightweight personal & professional modules).
 */
export function createModuleStateRepository<
  T extends BaseEntity,
  Draft = Omit<T, 'id' | 'createdAt' | 'updatedAt'>,
>(moduleId: string, fallback: T[] = []): RecordRepository<T, Draft> {
  const readAll = async (): Promise<T[]> => {
    const raw = await getModuleData<T[]>(moduleId, fallback);
    return Array.isArray(raw) ? raw : fallback;
  };

  const writeAll = async (items: T[]): Promise<void> => {
    await saveModuleData(moduleId, items);
  };

  return {
    name: moduleId,
    async list(options) {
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
        return true;
      }
      const next = [...all];
      next[idx] = {
        ...next[idx],
        deletedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await writeAll(next);
      return true;
    },
    async search(query, fields) {
      const active = await this.list();
      return active.filter((item) => matchesSearch(item, query, fields));
    },
  };
}

export const repositories = {
  notesVault: () => createDexieTableRepository('notes', db.notesEntries),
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
