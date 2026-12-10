import { db, getSetting, setSetting } from '../lib/db';
import { apiFetch } from '../lib/csrf-client';

export type AuditCategory =
  | 'auth'
  | 'module'
  | 'backup'
  | 'security'
  | 'alerts'
  | 'database'
  | 'system';

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  category: AuditCategory;
  action: string;
  detail: string;
  actor: 'admin' | 'user' | 'system';
}

const AUDIT_LOG_KEY = 'admin:auditLogEntries';
const MAX_AUDIT_ENTRIES = 250;

function makeAuditId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `aud_${globalThis.crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return `aud_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export async function listAuditEvents(limit = 100): Promise<AuditLogEntry[]> {
  try {
    const entries = await getSetting<AuditLogEntry[]>(AUDIT_LOG_KEY, []);
    const list = Array.isArray(entries) ? entries : [];
    return list
      .slice()
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, limit);
  } catch {
    return [];
  }
}

export async function recordAuditEvent(input: {
  category: AuditCategory;
  action: string;
  detail: string;
  actor?: 'admin' | 'user' | 'system';
}): Promise<AuditLogEntry> {
  const entry: AuditLogEntry = {
    id: makeAuditId(),
    timestamp: new Date().toISOString(),
    category: input.category,
    action: input.action,
    detail: input.detail,
    actor: input.actor ?? 'admin',
  };

  try {
    const existing = await getSetting<AuditLogEntry[]>(AUDIT_LOG_KEY, []);
    const list = Array.isArray(existing) ? existing : [];
    const next = [entry, ...list].slice(0, MAX_AUDIT_ENTRIES);
    await setSetting(AUDIT_LOG_KEY, next);
  } catch {
    // Non-blocking in read-only or SSR contexts
  }

  // Best-effort sync to server Postgres audit log if running in browser
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    void apiFetch('/api/records', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        op: 'audit',
        entry,
      }),
    }).catch(() => {
      // Offline or DB not configured; local IndexedDB copy is authoritative
    });
  }

  return entry;
}

export async function clearAuditEvents(): Promise<void> {
  await setSetting(AUDIT_LOG_KEY, []);
}

export async function getStorageDiagnostics(): Promise<{
  totalTables: number;
  tableCounts: Record<string, number>;
  totalRecords: number;
}> {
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
    settings,
  ] = await Promise.all([
    db.moduleStates.count(),
    db.vaultItems.count(),
    db.notesEntries.count(),
    db.shoppingLists.count(),
    db.shoppingItems.count(),
    db.wardrobeItems.count(),
    db.wardrobeOutfits.count(),
    db.kitchenItems.count(),
    db.kitchenRecipes.count(),
    db.personalThings.count(),
    db.homeRooms.count(),
    db.homeItems.count(),
    db.settings.count(),
  ]);

  const tableCounts: Record<string, number> = {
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
    settings,
  };

  const totalRecords = Object.values(tableCounts).reduce((sum, n) => sum + n, 0);

  return {
    totalTables: Object.keys(tableCounts).length,
    tableCounts,
    totalRecords,
  };
}
