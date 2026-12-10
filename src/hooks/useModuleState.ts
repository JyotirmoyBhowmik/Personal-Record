import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { db, saveModuleData } from '../lib/db';
import { apiFetch, reportClientDbError } from '../lib/csrf-client';
import { isSensitiveModuleSlug } from '../lib/sensitive-modules';
import { MODULE_REGISTRY_BY_ID, recordRecentRecord } from '../core/moduleRegistry';

function trackLatestRecord(moduleId: string, data: unknown) {
  const mod = MODULE_REGISTRY_BY_ID[moduleId];
  if (!mod?.extractRecords) return;
  try {
    const records = mod.extractRecords(data);
    const latest = records[records.length - 1];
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
    // Non-critical tracking; never disrupt module edits
  }
}

/**
 * Server-authoritative module state hook backed by Neon Postgres (`/api/module-state/<moduleId>`).
 * - Always hydrates from Postgres first.
 * - Non-sensitive modules mirror into IndexedDB strictly as a read-through cache (cleared on logout).
 * - Sensitive modules never touch browser IndexedDB / localStorage.
 * - If the database is unreachable or returns 503, surfaces an explicit error banner and refuses writes.
 */
export function useModuleState<T>(moduleId: string, initialValue: T) {
  const [data, setDataState] = useState<T>(initialValue);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const dataRef = useRef<T>(initialValue);
  dataRef.current = data;
  const isSensitive = isSensitiveModuleSlug(moduleId);

  const persistRemote = useCallback(
    async (value: T): Promise<boolean> => {
      setSaving(true);
      try {
        const res = await apiFetch(`/api/module-state/${encodeURIComponent(moduleId)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: value }),
        });
        if (!res.ok) {
          const errJson = (await res.clone().json().catch(() => ({}))) as { error?: string };
          const msg =
            errJson.error || `Database write refused (${res.status}). Changes were not saved.`;
          if (res.status === 503) {
            reportClientDbError(msg);
          }
          setDbError(msg);
          toast.error(msg);
          return false;
        }
        setDbError(null);
        if (!isSensitive) {
          await saveModuleData(moduleId, value).catch(() => {});
        }
        trackLatestRecord(moduleId, value);
        return true;
      } catch {
        const msg = 'Cannot reach database. Write refused.';
        reportClientDbError(msg);
        setDbError(msg);
        toast.error(msg);
        return false;
      } finally {
        setSaving(false);
      }
    },
    [isSensitive, moduleId],
  );

  const reload = useCallback(async () => {
    try {
      const res = await apiFetch(`/api/module-state/${encodeURIComponent(moduleId)}`, {
        method: 'GET',
      });
      if (res.ok) {
        const json = (await res.json()) as { hasState?: boolean; data?: unknown };
        setDbError(null);
        if (json.hasState && json.data !== undefined && json.data !== null) {
          const serverValue = json.data as T;
          dataRef.current = serverValue;
          setDataState(serverValue);
          if (!isSensitive) {
            await saveModuleData(moduleId, serverValue).catch(() => {});
          }
        } else {
          dataRef.current = initialValue;
          setDataState(initialValue);
        }
        setLoaded(true);
        return;
      }

      const errJson = (await res.clone().json().catch(() => ({}))) as { error?: string };
      const msg = errJson.error || `Failed to load module state from database (${res.status}).`;
      if (res.status === 503) {
        reportClientDbError(msg);
      }
      setDbError(msg);
      setLoaded(true);
    } catch {
      const msg = 'Database unreachable or offline — writes are disabled.';
      reportClientDbError(msg);
      setDbError(msg);
      // Only use read-through IndexedDB cache for non-sensitive modules when offline (never when 503 DB_UNAVAILABLE)
      if (!isSensitive && typeof navigator !== 'undefined' && navigator.onLine === false) {
        try {
          const cached = await db.moduleStates.get(moduleId);
          if (cached && cached.data !== undefined) {
            setDataState(cached.data as T);
          }
        } catch {
          // Ignore cache error
        }
      }
      setLoaded(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSensitive, moduleId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const update = useCallback(
    (next: T | ((prev: T) => T)) => {
      const prev = dataRef.current;
      const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      dataRef.current = resolved;
      setDataState(resolved);
      void persistRemote(resolved).then((ok) => {
        if (!ok) {
          // Revert UI state so UI never pretends an unpersisted write succeeded
          dataRef.current = prev;
          setDataState(prev);
        }
      });
    },
    [persistRemote],
  );

  const replace = useCallback(
    async (incoming: T): Promise<boolean> => {
      const prev = dataRef.current;
      const ok = await persistRemote(incoming);
      if (!ok) {
        dataRef.current = prev;
        setDataState(prev);
        throw new Error('Database write refused.');
      }
      dataRef.current = incoming;
      setDataState(incoming);
      return true;
    },
    [persistRemote],
  );

  return { data, setData: update, replace, loaded, saving, dbError, reload };
}
