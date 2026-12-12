import { useCallback, useEffect, useRef, useState } from 'react';
import type { Table } from 'dexie';
import { toast } from 'sonner';
import { db, saveModuleData } from '../lib/db';
import { apiFetch, reportClientDbError } from '../lib/csrf-client';
import { replaceDexieCache } from '../lib/postgres-sync-helper';
import { isSensitiveModuleSlug } from '../lib/sensitive-modules';
import { MODULE_REGISTRY_BY_ID, recordRecentRecord } from '../core/moduleRegistry';
import { enqueueOfflineWrite } from '../lib/offline-sync';
import { generateId } from '../lib/utils';

export interface DbCollectionItem {
  id: string;
  archived?: boolean;
  archivedAt?: string | null;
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
  dexieCacheTable?: Table<T, string>;
  includeArchived?: boolean;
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
 * Strict Postgres-backed collection hook for Personal-Record modules.
 * Reads from `/api/<slug>` (Neon Postgres); awaits Postgres response on every create/update/archive/restore/delete.
 * Never silently saves local writes when DB is unreachable; exposes `dbError` and refuses writes cleanly.
 */
export function useDbModuleCollection<T extends DbCollectionItem>({
  moduleId,
  apiSlug,
  toApiPayload,
  fromApiRow,
  initialFallback = [],
  mirrorToDexie = true,
  dexieCacheTable,
  includeArchived = false,
}: UseDbModuleCollectionOptions<T>) {
  const slug = apiSlug || moduleId;
  const isSensitive = isSensitiveModuleSlug(slug) || isSensitiveModuleSlug(moduleId);
  const allowCache = mirrorToDexie && !isSensitive;

  const [items, setItems] = useState<T[]>(initialFallback);
  const [loaded, setLoaded] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);

  const fromApiRowRef = useRef(fromApiRow);
  fromApiRowRef.current = fromApiRow;
  const toApiPayloadRef = useRef(toApiPayload);
  toApiPayloadRef.current = toApiPayload;

  const persistLocal = useCallback(
    (next: T[]) => {
      if (allowCache) {
        if (dexieCacheTable) {
          void replaceDexieCache(dexieCacheTable, next).catch(() => {});
        } else {
          void saveModuleData(moduleId, next).catch(() => {});
        }
      }
      trackRecent(moduleId, next);
    },
    [allowCache, dexieCacheTable, moduleId],
  );

  const reload = useCallback(
    async (opts?: { includeArchived?: boolean; q?: string }) => {
      setSyncing(true);
      const wantArchived = opts?.includeArchived ?? includeArchived;
      const qs = new URLSearchParams({ pageSize: '200' });
      if (wantArchived) qs.set('includeArchived', 'true');
      if (opts?.q?.trim()) qs.set('q', opts.q.trim());

      try {
        const res = await apiFetch(`/api/${encodeURIComponent(slug)}?${qs.toString()}`);
        if (res.ok) {
          const json = (await res.json()) as { items?: Record<string, unknown>[] };
          setDbError(null);
          if (Array.isArray(json.items)) {
            const mapper = fromApiRowRef.current;
            const mapped = mapper
              ? json.items.map((r) => mapper(r))
              : (json.items as unknown as T[]);
            setItems(mapped);
            persistLocal(mapped);
            setLoaded(true);
            setSyncing(false);
            return;
          }
        } else if (res.status === 403 && isSensitive) {
          setItems([]);
          setDbError(null);
          setLoaded(true);
          setSyncing(false);
          return;
        } else {
          const errBody = (await res.clone().json().catch(() => ({}))) as { error?: string };
          const msg = errBody.error || `Database query failed (${res.status}).`;
          if (res.status === 503) {
            reportClientDbError(msg);
          }
          setDbError(msg);
          setLoaded(true);
          setSyncing(false);
          return;
        }
      } catch {
        const msg = 'Cannot reach server/database. Showing cached data (writes disabled).';
        reportClientDbError(msg);
        setDbError(msg);
        if (allowCache && typeof navigator !== 'undefined' && navigator.onLine === false) {
          try {
            if (dexieCacheTable) {
              const cachedRows = await dexieCacheTable.toArray();
              if (cachedRows.length > 0) {
                setItems(cachedRows);
              }
            } else {
              const cached = await db.moduleStates.get(moduleId);
              if (cached && Array.isArray(cached.data)) {
                setItems(cached.data as T[]);
              }
            }
          } catch {
            // Ignore cache read failure
          }
        }
      }
      setLoaded(true);
      setSyncing(false);
    },
    [allowCache, dexieCacheTable, includeArchived, isSensitive, moduleId, persistLocal, slug],
  );

  useEffect(() => {
    void reload();
    if (typeof window === 'undefined') return;
    const onImported = () => void reload();
    const onModuleUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ moduleId?: string }>).detail;
      if (!detail?.moduleId || detail.moduleId === moduleId || detail.moduleId === slug) {
        void reload();
      }
    };
    const onLevel2Unlocked = () => {
      if (isSensitive) void reload();
    };
    const onRecordRestored = (ev: Event) => {
      const detail = (ev as CustomEvent<{ moduleSlug?: string }>).detail;
      if (!detail?.moduleSlug || detail.moduleSlug === moduleId || detail.moduleSlug === slug) {
        void reload();
      }
    };
    window.addEventListener('pr:dexie-import-completed', onImported);
    window.addEventListener('pr:module-updated', onModuleUpdated);
    window.addEventListener('pr:level2-unlocked', onLevel2Unlocked);
    window.addEventListener('pr:record-restored', onRecordRestored);
    return () => {
      window.removeEventListener('pr:dexie-import-completed', onImported);
      window.removeEventListener('pr:module-updated', onModuleUpdated);
      window.removeEventListener('pr:level2-unlocked', onLevel2Unlocked);
      window.removeEventListener('pr:record-restored', onRecordRestored);
    };
  }, [isSensitive, moduleId, reload, slug]);

  const createItem = useCallback(
    async (draft: Omit<T, 'id'> & { id?: string }): Promise<T> => {
      const now = new Date().toISOString();
      const candidate: T = {
        ...(draft as T),
        id: draft.id || generateId(),
        createdAt: draft.createdAt || now,
        updatedAt: now,
      };
      const payload = toApiPayloadRef.current ? toApiPayloadRef.current(candidate) : candidate;

      const endpoint = `/api/${encodeURIComponent(slug)}`;
      try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          throw new TypeError('Offline');
        }
        const res = await apiFetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const errBody = (await res.clone().json().catch(() => ({}))) as { error?: string };
          const msg = errBody.error || `Database write refused (${res.status}).`;
          if (res.status === 503) reportClientDbError(msg);
          setDbError(msg);
          toast.error(msg);
          throw new Error(msg);
        }

        const json = (await res.json()) as { data?: Record<string, unknown> };
        const mapper = fromApiRowRef.current;
        const saved =
          json.data && mapper
            ? mapper(json.data)
            : (json.data as unknown as T) || candidate;
        setDbError(null);
        setItems((prev) => {
          const next = [saved, ...prev.filter((x) => x.id !== saved.id)];
          persistLocal(next);
          return next;
        });
        return saved;
      } catch (err) {
        const isNetworkError =
          err instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false);
        if (isNetworkError && !isSensitive) {
          await enqueueOfflineWrite({
            moduleSlug: slug,
            recordId: candidate.id,
            method: 'POST',
            endpoint,
            payload: payload as Record<string, unknown>,
          });
          setItems((prev) => {
            const next = [candidate, ...prev.filter((x) => x.id !== candidate.id)];
            persistLocal(next);
            return next;
          });
          toast.info('Saved offline — queued to sync when back online.');
          return candidate;
        }
        if (isNetworkError && isSensitive) {
          const msg = 'Offline writes are disabled for sensitive modules.';
          toast.error(msg);
          throw new Error(msg);
        }
        throw err;
      }
    },
    [isSensitive, persistLocal, slug],
  );

  const updateItem = useCallback(
    async (id: string, patch: Partial<T>): Promise<T | null> => {
      const existing = items.find((item) => item.id === id);
      const merged: T = existing
        ? { ...existing, ...patch, id, updatedAt: new Date().toISOString() }
        : ({ ...patch, id, updatedAt: new Date().toISOString() } as T);
      const payload = toApiPayloadRef.current ? toApiPayloadRef.current(merged) : { ...patch, id };
      const endpoint = `/api/${encodeURIComponent(slug)}/${encodeURIComponent(id)}`;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (existing?.updatedAt) {
        headers['X-Expected-Updated-At'] = existing.updatedAt;
      }

      try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          throw new TypeError('Offline');
        }
        const res = await apiFetch(endpoint, {
          method: 'PATCH',
          headers,
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const errBody = (await res.clone().json().catch(() => ({}))) as { error?: string };
          const msg = errBody.error || `Database update refused (${res.status}).`;
          if (res.status === 503) reportClientDbError(msg);
          setDbError(msg);
          toast.error(msg);
          throw new Error(msg);
        }

        const json = (await res.json()) as { data?: Record<string, unknown> };
        const mapper = fromApiRowRef.current;
        const saved =
          json.data && mapper ? mapper(json.data) : (json.data as unknown as T) || merged;
        setDbError(null);
        setItems((prev) => {
          const next = prev.map((item) => (item.id === id ? saved : item));
          persistLocal(next);
          return next;
        });
        return saved;
      } catch (err) {
        const isNetworkError =
          err instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false);
        if (isNetworkError && !isSensitive) {
          await enqueueOfflineWrite({
            moduleSlug: slug,
            recordId: id,
            method: 'PATCH',
            endpoint,
            payload: payload as Record<string, unknown>,
            expectedUpdatedAt: existing?.updatedAt ?? null,
          });
          setItems((prev) => {
            const next = prev.map((item) => (item.id === id ? merged : item));
            persistLocal(next);
            return next;
          });
          toast.info('Update queued offline — will sync when back online.');
          return merged;
        }
        if (isNetworkError && isSensitive) {
          const msg = 'Offline writes are disabled for sensitive modules.';
          toast.error(msg);
          throw new Error(msg);
        }
        throw err;
      }
    },
    [isSensitive, items, persistLocal, slug],
  );

  const archiveItem = useCallback(
    async (id: string, archived = true): Promise<T | null> => {
      const res = await apiFetch(`/api/${encodeURIComponent(slug)}/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          archivedAt: archived ? new Date().toISOString() : null,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.clone().json().catch(() => ({}))) as { error?: string };
        const msg = errBody.error || `Database archive/restore refused (${res.status}).`;
        toast.error(msg);
        throw new Error(msg);
      }
      const json = (await res.json()) as { data?: Record<string, unknown> };
      const mapper = fromApiRowRef.current;
      const saved = json.data && mapper ? mapper(json.data) : (json.data as unknown as T);
      setItems((prev) => {
        const next = wantFilterArchived(prev, id, saved, archived, includeArchived);
        persistLocal(next);
        return next;
      });
      return saved ?? null;
    },
    [includeArchived, persistLocal, slug],
  );

  const deleteItem = useCallback(
    async (id: string, hard = true): Promise<void> => {
      const endpoint = `/api/${encodeURIComponent(slug)}/${encodeURIComponent(id)}${hard ? '?hard=true' : ''}`;
      try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          throw new TypeError('Offline');
        }
        const res = await apiFetch(endpoint, { method: 'DELETE' });
        if (!res.ok && res.status !== 404) {
          const errBody = (await res.clone().json().catch(() => ({}))) as { error?: string };
          const msg = errBody.error || `Database delete refused (${res.status}).`;
          if (res.status === 503) reportClientDbError(msg);
          setDbError(msg);
          toast.error(msg);
          throw new Error(msg);
        }
        setDbError(null);
        setItems((prev) => {
          const next = prev.filter((item) => item.id !== id);
          persistLocal(next);
          return next;
        });
      } catch (err) {
        const isNetworkError =
          err instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false);
        if (isNetworkError && !isSensitive) {
          await enqueueOfflineWrite({
            moduleSlug: slug,
            recordId: id,
            method: 'DELETE',
            endpoint,
          });
          setItems((prev) => {
            const next = prev.filter((item) => item.id !== id);
            persistLocal(next);
            return next;
          });
          toast.info('Delete queued offline — will sync when back online.');
          return;
        }
        if (isNetworkError && isSensitive) {
          const msg = 'Offline writes are disabled for sensitive modules.';
          toast.error(msg);
          throw new Error(msg);
        }
        throw err;
      }
    },
    [isSensitive, persistLocal, slug],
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
    dbError,
    reload,
    createItem,
    updateItem,
    archiveItem,
    deleteItem,
    importItems,
  };
}

function wantFilterArchived<T extends DbCollectionItem>(
  prev: T[],
  id: string,
  saved: T | undefined,
  archived: boolean,
  includeArchived: boolean,
): T[] {
  if (archived && !includeArchived) {
    return prev.filter((item) => item.id !== id);
  }
  if (!saved) return prev;
  const exists = prev.some((x) => x.id === id);
  return exists ? prev.map((item) => (item.id === id ? saved : item)) : [saved, ...prev];
}
