export interface ConflictCheckResult {
  conflict: boolean;
  strategy: 'last_write_wins' | 'conflict';
  conflictedFields: string[];
  serverUpdatedAt: string | null;
}

const IGNORED_CONFLICT_KEYS = new Set([
  'id',
  'createdAt',
  'updatedAt',
  'created_at',
  'updated_at',
  'archivedAt',
  'archived_at',
]);

function stableSerialize(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

/**
 * Evaluates last-write-wins vs conflict when an offline edit is replayed against the server.
 * - If server `updatedAt` <= `expectedUpdatedAt`, last-write-wins applies cleanly.
 * - If server `updatedAt` > `expectedUpdatedAt` AND submitted fields diverge from the current server row,
 *   flags a conflict so the user can choose Keep Server, Keep Mine, or Merge.
 */
export function evaluateConflictPolicy(params: {
  serverRecord: Record<string, unknown>;
  clientPayload: Record<string, unknown>;
  expectedUpdatedAt?: string | null;
}): ConflictCheckResult {
  const rawServerUpdated =
    params.serverRecord.updatedAt ?? params.serverRecord.updated_at ?? null;
  const serverUpdatedAt = rawServerUpdated ? String(rawServerUpdated) : null;

  if (!params.expectedUpdatedAt || !serverUpdatedAt) {
    return {
      conflict: false,
      strategy: 'last_write_wins',
      conflictedFields: [],
      serverUpdatedAt,
    };
  }

  const serverMs = Date.parse(serverUpdatedAt);
  const expectedMs = Date.parse(params.expectedUpdatedAt);
  if (!Number.isFinite(serverMs) || !Number.isFinite(expectedMs) || serverMs <= expectedMs) {
    return {
      conflict: false,
      strategy: 'last_write_wins',
      conflictedFields: [],
      serverUpdatedAt,
    };
  }

  const conflictedFields: string[] = [];
  for (const [key, clientVal] of Object.entries(params.clientPayload)) {
    if (IGNORED_CONFLICT_KEYS.has(key)) continue;
    const serverVal = params.serverRecord[key];
    if (stableSerialize(serverVal) !== stableSerialize(clientVal)) {
      conflictedFields.push(key);
    }
  }

  if (conflictedFields.length === 0) {
    return {
      conflict: false,
      strategy: 'last_write_wins',
      conflictedFields: [],
      serverUpdatedAt,
    };
  }

  return {
    conflict: true,
    strategy: 'conflict',
    conflictedFields,
    serverUpdatedAt,
  };
}
