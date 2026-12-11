import { db, type OfflineConflictEntry, type OfflineWriteQueueEntry } from './db';
import { apiFetch } from './csrf-client';
import { isSensitiveModuleSlug } from './sensitive-modules';
import { generateId } from './utils';

export { evaluateConflictPolicy, type ConflictCheckResult } from './offline-sync-policy';

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function emitOfflineSyncChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('pr:offline-sync-changed'));
  }
}

export function isOfflineWriteAllowed(moduleSlug: string): boolean {
  return !isSensitiveModuleSlug(moduleSlug);
}

/**
 * Enqueues a write for a NON-SENSITIVE module into IndexedDB when offline.
 * Strictly refuses any Level 2 / sensitive module so sensitive data is never queued offline.
 */
export async function enqueueOfflineWrite(params: {
  moduleSlug: string;
  recordId: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  endpoint: string;
  payload?: Record<string, unknown>;
  expectedUpdatedAt?: string | null;
}): Promise<OfflineWriteQueueEntry> {
  if (!isOfflineWriteAllowed(params.moduleSlug)) {
    throw new Error(
      `Offline writes are disabled for sensitive module "${params.moduleSlug}". Reconnect to save securely.`,
    );
  }

  const entry: OfflineWriteQueueEntry = {
    id: generateId(),
    moduleSlug: params.moduleSlug,
    recordId: params.recordId,
    method: params.method,
    endpoint: params.endpoint,
    payload: params.payload,
    expectedUpdatedAt: params.expectedUpdatedAt ?? null,
    createdAt: new Date().toISOString(),
    status: 'pending',
    lastError: null,
  };

  await db.offlineWriteQueue.put(entry);
  emitOfflineSyncChanged();
  return entry;
}

export async function listOfflineQueue(): Promise<OfflineWriteQueueEntry[]> {
  try {
    return await db.offlineWriteQueue.orderBy('createdAt').toArray();
  } catch {
    return [];
  }
}

export async function listOfflineConflicts(): Promise<OfflineConflictEntry[]> {
  try {
    return await db.offlineConflicts.orderBy('detectedAt').reverse().toArray();
  } catch {
    return [];
  }
}

export async function clearOfflineSyncQueueOnLogout(): Promise<void> {
  try {
    await Promise.all([db.offlineWriteQueue.clear(), db.offlineConflicts.clear()]);
  } catch {
    // Ignore IDB errors during logout wipe
  }
  emitOfflineSyncChanged();
}

export async function flushOfflineWriteQueue(fetcher: FetchLike = apiFetch): Promise<{
  synced: number;
  conflicts: number;
  remaining: number;
}> {
  const queue = await listOfflineQueue();
  let synced = 0;
  let conflicts = 0;

  for (const item of queue) {
    // Defense in depth: drop any sensitive item if ever encountered
    if (!isOfflineWriteAllowed(item.moduleSlug)) {
      await db.offlineWriteQueue.delete(item.id);
      continue;
    }

    await db.offlineWriteQueue.update(item.id, { status: 'syncing', lastError: null });

    try {
      const headers: Record<string, string> = {};
      if (item.payload !== undefined) headers['Content-Type'] = 'application/json';
      if (item.method === 'PATCH' && item.expectedUpdatedAt) {
        headers['X-Expected-Updated-At'] = item.expectedUpdatedAt;
      }

      const res = await fetcher(item.endpoint, {
        method: item.method,
        headers,
        body: item.payload !== undefined ? JSON.stringify(item.payload) : undefined,
      });

      if (res.status === 409) {
        const body = (await res.json().catch(() => ({}))) as {
          code?: string;
          serverRecord?: Record<string, unknown>;
          conflictedFields?: string[];
        };
        await db.offlineConflicts.put({
          id: generateId(),
          queueItemId: item.id,
          moduleSlug: item.moduleSlug,
          recordId: item.recordId,
          endpoint: item.endpoint,
          clientPayload: item.payload ?? {},
          serverRecord: body.serverRecord ?? {},
          expectedUpdatedAt: item.expectedUpdatedAt ?? null,
          conflictedFields: Array.isArray(body.conflictedFields) ? body.conflictedFields : [],
          detectedAt: new Date().toISOString(),
        });
        await db.offlineWriteQueue.delete(item.id);
        conflicts += 1;
        continue;
      }

      if (res.ok || (item.method === 'DELETE' && res.status === 404)) {
        await db.offlineWriteQueue.delete(item.id);
        synced += 1;
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('pr:module-updated', { detail: { moduleId: item.moduleSlug } }),
          );
        }
        continue;
      }

      // Server rejected with 4xx/5xx (keep queued if 5xx, mark failed if 4xx)
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      await db.offlineWriteQueue.update(item.id, {
        status: 'failed',
        lastError: errBody.error || `HTTP ${res.status}`,
      });
      if (res.status >= 500) break;
    } catch {
      // Network still down: restore pending status and stop flushing
      await db.offlineWriteQueue.update(item.id, {
        status: 'pending',
        lastError: 'Waiting for connection',
      });
      break;
    }
  }

  const remaining = await db.offlineWriteQueue.count();
  emitOfflineSyncChanged();
  return { synced, conflicts, remaining };
}

export async function resolveOfflineConflict(
  conflictId: string,
  strategy: 'keep_server' | 'keep_mine' | 'merge',
  mergedPayload?: Record<string, unknown>,
  fetcher: FetchLike = apiFetch,
): Promise<{ ok: boolean; error?: string }> {
  const conflict = await db.offlineConflicts.get(conflictId);
  if (!conflict) {
    return { ok: false, error: 'Conflict entry not found.' };
  }

  if (strategy === 'keep_server') {
    await db.offlineConflicts.delete(conflictId);
    emitOfflineSyncChanged();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('pr:module-updated', { detail: { moduleId: conflict.moduleSlug } }),
      );
    }
    return { ok: true };
  }

  const payload = strategy === 'merge' && mergedPayload ? mergedPayload : conflict.clientPayload;
  const res = await fetcher(conflict.endpoint, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'X-Conflict-Resolution': 'force_client',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: errBody.error || `Server rejected resolution (HTTP ${res.status}).` };
  }

  await db.offlineConflicts.delete(conflictId);
  emitOfflineSyncChanged();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('pr:module-updated', { detail: { moduleId: conflict.moduleSlug } }),
    );
  }
  return { ok: true };
}
