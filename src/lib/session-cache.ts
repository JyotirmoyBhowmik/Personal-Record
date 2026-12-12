import type { SessionRole } from './auth-token';

/**
 * In-memory TTL cache strictly for **Level 1** active session validity
 * (30–60s window; 45s default).
 *
 * SECURITY BOUNDARY:
 * - Level 2 (`verifyLevel2Access`) MUST NEVER use this cache.
 * - Level 3 (`verifyAdminElevation`) and Step-Up (`verifyAdminStepUp`) MUST NEVER use this cache.
 * - Cryptographic JWT verification (`verifySessionToken`) always runs BEFORE consulting this cache.
 * - Invalidated immediately on logout, `revokeDatabaseSession`, `revokeAllSessionsServer`,
 *   admin elevation promotion/drop, and `/api/admin/security` session revocation.
 */
export const SESSION_CACHE_TTL_MS = 45_000;
const MAX_CACHED_SESSIONS = 500;

export interface CachedLevel1Session {
  id: string;
  role: SessionRole;
  isAdmin: boolean;
  csrfToken: string;
  expiresAtMs: number;
  cachedAtMs: number;
}

const globalForCache = globalThis as typeof globalThis & {
  __PR_L1_SESSION_CACHE__?: Map<string, CachedLevel1Session>;
};

function getCacheStore(): Map<string, CachedLevel1Session> {
  if (!globalForCache.__PR_L1_SESSION_CACHE__) {
    globalForCache.__PR_L1_SESSION_CACHE__ = new Map();
  }
  return globalForCache.__PR_L1_SESSION_CACHE__;
}

export function getCachedValidSession(
  sessionId: string,
  nowMs = Date.now(),
): CachedLevel1Session | null {
  if (!sessionId) return null;
  const store = getCacheStore();
  const entry = store.get(sessionId);
  if (!entry) return null;

  if (nowMs >= entry.expiresAtMs || nowMs - entry.cachedAtMs >= SESSION_CACHE_TTL_MS) {
    store.delete(sessionId);
    return null;
  }

  return entry;
}

export function setCachedValidSession(
  entry: Omit<CachedLevel1Session, 'cachedAtMs'>,
  nowMs = Date.now(),
): void {
  if (!entry.id || nowMs >= entry.expiresAtMs) return;
  const store = getCacheStore();

  if (store.size >= MAX_CACHED_SESSIONS && !store.has(entry.id)) {
    const oldestKey = store.keys().next().value;
    if (oldestKey) store.delete(oldestKey);
  }

  store.set(entry.id, {
    ...entry,
    cachedAtMs: nowMs,
  });
}

export function invalidateCachedSession(sessionId: string | undefined | null): void {
  if (!sessionId) return;
  getCacheStore().delete(sessionId);
}

export function clearAllCachedSessions(): void {
  getCacheStore().clear();
}

export function getSessionCacheSize(): number {
  return getCacheStore().size;
}
