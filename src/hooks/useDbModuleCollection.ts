import { useCallback, useEffect, useState } from 'react';
import { db, saveModuleData } from '../lib/db';
import { MODULE_REGISTRY_BY_ID, recordRecentRecord } from '../core/moduleRegistry';
import { generateId } from '../lib/utils';

export interface DbCollectionItem {
  id: string;
  createdAt?: string;
  updatedAt?: string;
}

interface UseDbModuleCollectionOptions<T extends DbCollectionItem> {
  moduleId: string;
  apiSlug?: string;
  toApiPayload?: (item: T) => Record<string, unknown>;
  fromApiRow?: (row: Record<string, unknown>) => T;
  initialFallback?: T[];
  mirrorToDexie?: boolean;
}

function trackRecent(moduleId: string, items: unknown[]) {
  const mod = MODULE_REGISTRY_BY_ID[moduleId];
  if (!mod?.extractRecords) return;
  try {
    const records = mod.extractRecords(items);
    const latest = records[0] || records[records.length - 1];
    if (latest) {
      void recordRecentRecord({
        moduleId,
        recordId: latest.recordId,
        title: latest.title,
        subtitle: latest.subtitle ?? mod.title,
        route: latest.route,
      });
    }
  } catch {
    // Non-critical tracking
  }
}

/**
 * Postgres-backed collection hook for Personal-Record modules.
 * Reads from /api/<slug> (Neon Postgres) on mount with Dexie read-through cache,
 * writes every create/update/delete directly to Postgres so data survives page reloads.
 */
export function useDbModuleCollection<T extends DbCollectionItem>({
  moduleId,
  apiSlug,
  toApiPayload,
  fromApiRow,
  initialFallback = [],
  mirrorToDexie = true,
}: UseDbModuleCollectionOptions<T>) {
  const slug = apiSlug || moduleId;
  const [items, setItems] = useState<T[]>(initialFallback);
  const [loaded, setLoaded] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const persistLocal = useCallback(
    (next: T[]) => {
      if (mirrorToDexie) {
        void saveModuleData(moduleId, next);
      }
      trackRecent(moduleId, next);
    },
    [mirrorToDexie, moduleId],
  );

  const reload = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await fetch(`/api/${encodeURIComponent(slug)}?pageSize=200`, {
        headers: { 'X-Requested-With': 'fetch' },
      });
      if (res.ok) {
        const json = (await res.json()) as { items?: Record<string, unknown>[] };
        if (Array.isArray(json.items)) {
          const mapped = fromApiRow
            ? json.items.map((r) => fromApiRow(r))
            : (json.items as unknown as T[]);
          setItems(mapped);
          persistLocal(mapped);
          setLoaded(true);
          setSyncing(false);
          return;
        }
      }
    } catch {
      // Fall back to local cache when offline
    }

    try {
      const cached = await db.moduleStates.get(moduleId);
      if (cached && Array.isArray(cached.data)) {
        setItems(cached.data as T[]);
      }
    } catch {
      // Ignore cache read failure
    }
    setLoaded(true);
    setSyncing(false);
  }, [fromApiRow, moduleId, persistLocal, slug]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const createItem = useCallback(
    async (draft: Omit<T, 'id'> & { id?: string }): Promise<T> => {
      const now = new Date().toISOString();
      const optimistic: T = {
        ...(draft as T),
        id: draft.id || generateId(),
        createdAt: draft.createdAt || now,
        updatedAt: now,
      };
      const payload = toApiPayload ? toApiPayload(optimistic) : optimistic;

      try {
        const res = await fetch(`/api/${encodeURIComponent(slug)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
          body: JSON.stringify(payload),
        });
        if (res.ok) {
          const json = (await res.json()) as { data?: Record<string, unknown> };
          const saved =
            json.data && fromApiRow
              ? fromApiRow(json.data)
              : (json.data as unknown as T) || optimistic;
          setItems((prev) => {
            const next = [saved, ...prev.filter((x) => x.id !== saved.id)];
            persistLocal(next);
            return next;
          });
          return saved;
        }
      } catch {
        // Optimistic local fallback if network temporarily fails
      }

      setItems((prev) => {
        const next = [optimistic, ...prev];
        persistLocal(next);
        return next;
      });
      return optimistic;
    },
    [fromApiRow, persistLocal, slug, toApiPayload],
  );

  const updateItem = useCallback(
    async (id: string, patch: Partial<T>): Promise<T | null> => {
      let merged: T | null = null;
      setItems((prev) => {
        const next = prev.map((item) => {
          if (item.id !== id) return item;
          merged = { ...item, ...patch, id, updatedAt: new Date().toISOString() };
          return merged;
        });
        persistLocal(next);
        return next;
      });

      if (!merged) return null;
      const payload = toApiPayload ? toApiPayload(merged) : merged;

      try {
        const res = await fetch(`/api/${encodeURIComponent(slug)}/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
          body: JSON.stringify(payload),
        });
        if (res.status === 404) {
          await fetch(`/api/${encodeURIComponent(slug)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
            body: JSON.stringify(payload),
          });
        }
      } catch {
        // Keep local optimistic update
      }
      return merged;
    },
    [persistLocal, slug, toApiPayload],
  );

  const deleteItem = useCallback(
    async (id: string): Promise<void> => {
      setItems((prev) => {
        const next = prev.filter((item) => item.id !== id);
        persistLocal(next);
        return next;
      });
      try {
        await fetch(`/api/${encodeURIComponent(slug)}/${encodeURIComponent(id)}?hard=true`, {
          method: 'DELETE',
          headers: { 'X-Requested-With': 'fetch' },
        });
      } catch {
        // Ignore network error
      }
    },
    [persistLocal, slug],
  );

  const importItems = useCallback(
    async (incoming: T[]): Promise<number> => {
      let count = 0;
      for (const item of incoming) {
        await createItem(item);
        count++;
      }
      return count;
    },
    [createItem],
  );

  return {
    items,
    setItems,
    loaded,
    syncing,
    reload,
    createItem,
    updateItem,
    deleteItem,
    importItems,
  };
}
