import { useCallback, useEffect, useState } from 'react';
import { db, saveModuleData } from '../lib/db';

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
        return resolved;
      });
    },
    [moduleId],
  );

  const replace = useCallback(
    async (incoming: T) => {
      setData(incoming);
      await saveModuleData(moduleId, incoming);
    },
    [moduleId],
  );

  return { data, setData: update, replace, loaded };
}
