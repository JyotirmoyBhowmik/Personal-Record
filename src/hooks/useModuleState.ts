import { useCallback, useEffect, useState } from 'react';
import { db, saveModuleData } from '../lib/db';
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

export function useModuleState<T>(moduleId: string, initialValue: T) {
  const [data, setData] = useState<T>(initialValue);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    db.moduleStates
      .get(moduleId)
      .then((record) => {
        if (!active) return;
        if (record && record.data !== undefined) {
          setData(record.data as T);
        } else {
          setData(initialValue);
        }
        setLoaded(true);
      })
      .catch(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleId]);

  const update = useCallback(
    (next: T | ((prev: T) => T)) => {
      setData((prev) => {
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        void saveModuleData(moduleId, resolved);
        trackLatestRecord(moduleId, resolved);
        return resolved;
      });
    },
    [moduleId],
  );

  const replace = useCallback(
    async (incoming: T) => {
      setData(incoming);
      await saveModuleData(moduleId, incoming);
      trackLatestRecord(moduleId, incoming);
    },
    [moduleId],
  );

  return { data, setData: update, replace, loaded };
}
