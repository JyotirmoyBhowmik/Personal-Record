import type { Table } from 'dexie';
import { db } from './db';
import { apiFetch, reportClientDbError } from './csrf-client';
import {
  canSyncWithServer,
  fetchModuleMetaState,
  patchModuleMetaState,
  syncRecordToPostgresApi,
} from './postgres-sync-helper';
import {
  mapKitchenItemToPgPayload,
  mapKitchenLogToPgPayload,
  mapKitchenRecipeToPgPayload,
  mapLpgEntryToPgPayload,
} from '../modules/kitchen/postgresSync';
import {
  mapCatalogueItemToPgPayload,
  mapShoppingItemToPgPayload,
  mapShoppingListToPgPayload,
  mapShoppingTripToPgPayload,
  mapWishlistItemToPgPayload,
} from '../modules/shopping/postgresSync';
import {
  mapOutfitToPgPayload,
  mapWardrobeItemToPgPayload,
  mapWardrobeWishlistToPgPayload,
  mapWearLogToPgPayload,
} from '../modules/wardrobe/postgresSync';
import { mapNoteEntryToPgPayload } from '../modules/notes-vault/postgresSync';
import {
  mapCarryChecklistToPgPayload,
  mapLendRecordToPgPayload,
  mapPersonalThingToPgPayload,
  mapPersonalThingWishlistToPgPayload,
} from '../modules/personal-things/postgresSync';
import {
  mapItemToPgPayload,
  mapMaintenanceTaskToPgPayload,
  mapRoomToPgPayload,
  mapWishlistToPgPayload,
} from '../modules/home-inventory/postgresSync';

export interface DexieImportCollectionResult {
  collection: string;
  moduleId: string;
  sensitive: boolean;
  localCount: number;
  uploaded: number;
  updated: number;
  skipped: number;
  failed: number;
  lockedSkipped: boolean;
  errors: string[];
}

export interface DexieImportSummary {
  ranAt: string;
  totalLocalScanned: number;
  totalUploaded: number;
  totalUpdated: number;
  totalSkipped: number;
  totalFailed: number;
  lockedCollections: string[];
  collections: DexieImportCollectionResult[];
  hasChangesOrErrors: boolean;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Matches server `toDeterministicUuid` using WebCrypto SHA-256 so client diffing
 * maps legacy Dexie IDs (e.g. `kitem-...`, `quick-list`) 1:1 with Postgres UUIDs.
 */
export async function toDeterministicUuidClient(rawId?: string | null): Promise<string | null> {
  if (!rawId || typeof rawId !== 'string' || !rawId.trim()) return null;
  const trimmed = rawId.trim();
  if (UUID_REGEX.test(trimmed)) return trimmed.toLowerCase();

  if (!globalThis.crypto?.subtle) return trimmed;
  const data = new TextEncoder().encode(`personal-record:${trimmed}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  const p1 = hash.slice(0, 8);
  const p2 = hash.slice(8, 12);
  const p3 = `4${hash.slice(13, 16)}`;
  const variantNibble = ((parseInt(hash[16], 16) & 0x3) | 0x8).toString(16);
  const p4 = `${variantNibble}${hash.slice(17, 20)}`;
  const p5 = hash.slice(20, 32);
  return `${p1}-${p2}-${p3}-${p4}-${p5}`;
}

function parseTimestampMs(raw: unknown): number {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw.getTime();
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

function extractRecordUpdatedMs(rec: Record<string, unknown>): number {
  return parseTimestampMs(
    rec.updatedAt ??
      rec.updated_at ??
      rec.completedAt ??
      rec.completed_at ??
      rec.movedAt ??
      rec.date ??
      rec.createdAt ??
      rec.created_at,
  );
}

interface CollectionImportSpec<T extends { id: string }> {
  collection: string;
  moduleId: string;
  apiSlug: string;
  sensitive: boolean;
  getTable: () => Table<T, string>;
  toPayload: (item: T) => Record<string, unknown>;
  serverRowFilter?: (row: Record<string, unknown>) => boolean;
}

const COLLECTION_SPECS: Array<CollectionImportSpec<any>> = [
  // Non-sensitive: Kitchen
  {
    collection: 'kitchenItems',
    moduleId: 'kitchen',
    apiSlug: 'kitchen',
    sensitive: false,
    getTable: () => db.kitchenItems,
    toPayload: mapKitchenItemToPgPayload,
  },
  {
    collection: 'kitchenLogs',
    moduleId: 'kitchen',
    apiSlug: 'kitchen-logs',
    sensitive: false,
    getTable: () => db.kitchenLogs,
    toPayload: mapKitchenLogToPgPayload,
  },
  {
    collection: 'kitchenLpgEntries',
    moduleId: 'kitchen',
    apiSlug: 'kitchen-lpg',
    sensitive: false,
    getTable: () => db.kitchenLpgEntries,
    toPayload: mapLpgEntryToPgPayload,
  },
  {
    collection: 'kitchenRecipes',
    moduleId: 'kitchen',
    apiSlug: 'kitchen-recipes',
    sensitive: false,
    getTable: () => db.kitchenRecipes,
    toPayload: mapKitchenRecipeToPgPayload,
  },
  // Non-sensitive: Shopping
  {
    collection: 'shoppingLists',
    moduleId: 'shopping',
    apiSlug: 'shopping-lists',
    sensitive: false,
    getTable: () => db.shoppingLists,
    toPayload: mapShoppingListToPgPayload,
  },
  {
    collection: 'shoppingItems',
    moduleId: 'shopping',
    apiSlug: 'shopping-items',
    sensitive: false,
    getTable: () => db.shoppingItems,
    toPayload: mapShoppingItemToPgPayload,
    serverRowFilter: (row) => !Boolean(row.isWishlist ?? row.is_wishlist),
  },
  {
    collection: 'shoppingWishlist',
    moduleId: 'shopping',
    apiSlug: 'shopping-items',
    sensitive: false,
    getTable: () => db.shoppingWishlist,
    toPayload: mapWishlistItemToPgPayload,
    serverRowFilter: (row) => Boolean(row.isWishlist ?? row.is_wishlist),
  },
  {
    collection: 'shoppingCatalogue',
    moduleId: 'shopping',
    apiSlug: 'shopping-catalogue',
    sensitive: false,
    getTable: () => db.shoppingCatalogue,
    toPayload: mapCatalogueItemToPgPayload,
  },
  {
    collection: 'shoppingTrips',
    moduleId: 'shopping',
    apiSlug: 'shopping-trips',
    sensitive: false,
    getTable: () => db.shoppingTrips,
    toPayload: mapShoppingTripToPgPayload,
  },
  // Non-sensitive: Wardrobe
  {
    collection: 'wardrobeItems',
    moduleId: 'wardrobe',
    apiSlug: 'wardrobe',
    sensitive: false,
    getTable: () => db.wardrobeItems,
    toPayload: mapWardrobeItemToPgPayload,
  },
  {
    collection: 'wardrobeOutfits',
    moduleId: 'wardrobe',
    apiSlug: 'wardrobe-outfits',
    sensitive: false,
    getTable: () => db.wardrobeOutfits,
    toPayload: mapOutfitToPgPayload,
  },
  {
    collection: 'wardrobeWearLogs',
    moduleId: 'wardrobe',
    apiSlug: 'wardrobe-wear-logs',
    sensitive: false,
    getTable: () => db.wardrobeWearLogs,
    toPayload: mapWearLogToPgPayload,
  },
  {
    collection: 'wardrobeWishlist',
    moduleId: 'wardrobe',
    apiSlug: 'wardrobe-wishlist',
    sensitive: false,
    getTable: () => db.wardrobeWishlist,
    toPayload: mapWardrobeWishlistToPgPayload,
  },
  // Level 2 Sensitive: Notes Vault
  {
    collection: 'notesEntries',
    moduleId: 'notes-vault',
    apiSlug: 'notes-vault',
    sensitive: true,
    getTable: () => db.notesEntries,
    toPayload: mapNoteEntryToPgPayload,
  },
  // Level 2 Sensitive: Personal Things
  {
    collection: 'personalThings',
    moduleId: 'personal-things',
    apiSlug: 'personal-things',
    sensitive: true,
    getTable: () => db.personalThings,
    toPayload: mapPersonalThingToPgPayload,
  },
  {
    collection: 'personalThingLends',
    moduleId: 'personal-things',
    apiSlug: 'personal-thing-lends',
    sensitive: true,
    getTable: () => db.personalThingLends,
    toPayload: mapLendRecordToPgPayload,
  },
  {
    collection: 'personalThingChecklists',
    moduleId: 'personal-things',
    apiSlug: 'personal-thing-checklists',
    sensitive: true,
    getTable: () => db.personalThingChecklists,
    toPayload: mapCarryChecklistToPgPayload,
  },
  {
    collection: 'personalThingWishlist',
    moduleId: 'personal-things',
    apiSlug: 'personal-thing-wishlist',
    sensitive: true,
    getTable: () => db.personalThingWishlist,
    toPayload: mapPersonalThingWishlistToPgPayload,
  },
  // Level 2 Sensitive: Home Inventory
  {
    collection: 'homeRooms',
    moduleId: 'home-inventory',
    apiSlug: 'home-rooms',
    sensitive: true,
    getTable: () => db.homeRooms,
    toPayload: mapRoomToPgPayload,
  },
  {
    collection: 'homeItems',
    moduleId: 'home-inventory',
    apiSlug: 'home-items',
    sensitive: true,
    getTable: () => db.homeItems,
    toPayload: mapItemToPgPayload,
    serverRowFilter: (row) => !Boolean(row.isWishlist ?? row.is_wishlist),
  },
  {
    collection: 'homeWishlists',
    moduleId: 'home-inventory',
    apiSlug: 'home-items',
    sensitive: true,
    getTable: () => db.homeWishlists,
    toPayload: mapWishlistToPgPayload,
    serverRowFilter: (row) => Boolean(row.isWishlist ?? row.is_wishlist),
  },
  {
    collection: 'homeMaintenanceTasks',
    moduleId: 'home-inventory',
    apiSlug: 'home-maintenance',
    sensitive: true,
    getTable: () => db.homeMaintenanceTasks,
    toPayload: mapMaintenanceTaskToPgPayload,
  },
];

interface MetaMigrationSpec {
  metaSlug: string;
  sensitive: boolean;
  keys: Array<{ settingKey: string; metaField: string }>;
}

const META_MIGRATION_SPECS: MetaMigrationSpec[] = [
  {
    metaSlug: 'kitchen-meta',
    sensitive: false,
    keys: [
      { settingKey: 'kitchenCategories', metaField: 'categories' },
      { settingKey: 'kitchenRestockedTripIds', metaField: 'restockedTripIds' },
    ],
  },
  {
    metaSlug: 'shopping-meta',
    sensitive: false,
    keys: [
      { settingKey: 'shoppingCategories', metaField: 'categories' },
      { settingKey: 'shoppingAisleOrder', metaField: 'aisleOrder' },
    ],
  },
  {
    metaSlug: 'wardrobe-meta',
    sensitive: false,
    keys: [{ settingKey: 'wardrobeCategories', metaField: 'categories' }],
  },
  {
    metaSlug: 'notes-vault-meta',
    sensitive: true,
    keys: [
      { settingKey: 'notesVaultVerifier', metaField: 'verifier' },
      { settingKey: 'notesVaultCategories', metaField: 'categories' },
    ],
  },
  {
    metaSlug: 'personal-things-meta',
    sensitive: true,
    keys: [
      { settingKey: 'personalThingCategories', metaField: 'categories' },
      { settingKey: 'personalThingsSerialVerifier', metaField: 'serialVerifier' },
    ],
  },
  {
    metaSlug: 'home-inventory-meta',
    sensitive: true,
    keys: [
      { settingKey: 'homeInventoryCategories', metaField: 'categories' },
      { settingKey: 'homeInventorySecureNoteVerifier', metaField: 'secureNoteVerifier' },
      { settingKey: 'homeInventoryRoomAudits', metaField: 'roomAudits' },
      { settingKey: 'homeInventorySeededV1', metaField: 'seeded' },
    ],
  },
];

async function migrateLegacyModuleMeta(includeSensitive: boolean): Promise<{
  uploaded: number;
  failed: number;
  errors: string[];
}> {
  let uploaded = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const spec of META_MIGRATION_SPECS) {
    if (spec.sensitive && !includeSensitive) continue;
    const localEntries: Array<{ settingKey: string; metaField: string; value: unknown }> = [];
    for (const k of spec.keys) {
      const rec = await db.settings.get(k.settingKey);
      if (rec && rec.value !== undefined && rec.value !== null) {
        localEntries.push({ ...k, value: rec.value });
      }
    }
    const localMoveLogs =
      spec.metaSlug === 'home-inventory-meta' ? await db.homeMoveLogs.toArray() : [];

    if (localEntries.length === 0 && localMoveLogs.length === 0) continue;

    try {
      const remote = (await fetchModuleMetaState<Record<string, unknown>>(spec.metaSlug)) ?? {};
      const patch: Record<string, unknown> = {};
      for (const entry of localEntries) {
        if (remote[entry.metaField] === undefined || remote[entry.metaField] === null) {
          patch[entry.metaField] = entry.value;
        }
      }
      if (spec.metaSlug === 'home-inventory-meta' && localMoveLogs.length > 0) {
        const remoteLogs = Array.isArray(remote.moveLogs)
          ? (remote.moveLogs as Array<{ id: string }>)
          : [];
        const byId = new Map(remoteLogs.map((l) => [l.id, l]));
        let addedLog = false;
        for (const l of localMoveLogs) {
          if (!byId.has(l.id)) {
            byId.set(l.id, l);
            addedLog = true;
          }
        }
        if (addedLog) {
          patch.moveLogs = Array.from(byId.values()).slice(0, 200);
        }
      }

      if (Object.keys(patch).length > 0) {
        await patchModuleMetaState(spec.metaSlug, patch);
        uploaded += Object.keys(patch).length;
      }

      // Only remove local sensitive settings AFTER server confirms persistence
      if (spec.sensitive) {
        for (const entry of localEntries) {
          await db.settings.delete(entry.settingKey);
        }
        if (spec.metaSlug === 'home-inventory-meta' && localMoveLogs.length > 0) {
          await db.homeMoveLogs.clear();
        }
      }
    } catch (err) {
      failed += 1;
      errors.push(`${spec.metaSlug}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { uploaded, failed, errors };
}

let inFlightImportPromise: Promise<DexieImportSummary> | null = null;

/**
 * One-time, idempotent importer that reconciles any unsynced local Dexie records into Postgres
 * on login or Level 2 unlock.
 * - Compares local records against Postgres by `id` (including deterministic UUIDs) and `updated_at`.
 * - Uploads only missing or strictly newer local records.
 * - Never deletes local records unless and until Postgres confirms the write (2xx).
 */
export async function runDexieToPostgresImport(options?: {
  includeSensitive?: boolean;
}): Promise<DexieImportSummary> {
  if (inFlightImportPromise) {
    return inFlightImportPromise;
  }

  inFlightImportPromise = (async (): Promise<DexieImportSummary> => {
    const includeSensitive = Boolean(options?.includeSensitive);
    const ranAt = new Date().toISOString();

    if (!canSyncWithServer()) {
      return {
        ranAt,
        totalLocalScanned: 0,
        totalUploaded: 0,
        totalUpdated: 0,
        totalSkipped: 0,
        totalFailed: 0,
        lockedCollections: [],
        collections: [],
        hasChangesOrErrors: false,
      };
    }

    const collections: DexieImportCollectionResult[] = [];
    const lockedCollections: string[] = [];
    let totalLocalScanned = 0;
    let totalUploaded = 0;
    let totalUpdated = 0;
    let totalSkipped = 0;
    let totalFailed = 0;

    for (const spec of COLLECTION_SPECS) {
      const table = spec.getTable();
      const localRows = (await table.toArray()) as Array<Record<string, unknown> & { id: string }>;
      if (localRows.length === 0) continue;

      totalLocalScanned += localRows.length;

      if (spec.sensitive && !includeSensitive) {
        lockedCollections.push(spec.collection);
        collections.push({
          collection: spec.collection,
          moduleId: spec.moduleId,
          sensitive: true,
          localCount: localRows.length,
          uploaded: 0,
          updated: 0,
          skipped: 0,
          failed: 0,
          lockedSkipped: true,
          errors: [],
        });
        continue;
      }

      let serverRows: Record<string, unknown>[] = [];
      try {
        const res = await apiFetch(
          `/api/${encodeURIComponent(spec.apiSlug)}?pageSize=200&includeArchived=true`,
          { method: 'GET' },
        );
        if (res.status === 403) {
          lockedCollections.push(spec.collection);
          collections.push({
            collection: spec.collection,
            moduleId: spec.moduleId,
            sensitive: spec.sensitive,
            localCount: localRows.length,
            uploaded: 0,
            updated: 0,
            skipped: 0,
            failed: 0,
            lockedSkipped: true,
            errors: [],
          });
          continue;
        }
        if (!res.ok) {
          const errBody = (await res.clone().json().catch(() => ({}))) as { error?: string };
          const msg = errBody.error || `HTTP ${res.status} loading ${spec.apiSlug}`;
          if (res.status === 503) reportClientDbError(msg);
          totalFailed += localRows.length;
          collections.push({
            collection: spec.collection,
            moduleId: spec.moduleId,
            sensitive: spec.sensitive,
            localCount: localRows.length,
            uploaded: 0,
            updated: 0,
            skipped: 0,
            failed: localRows.length,
            lockedSkipped: false,
            errors: [msg],
          });
          continue;
        }
        const json = (await res.json()) as { items?: Record<string, unknown>[] };
        const rawList = Array.isArray(json.items) ? json.items : [];
        serverRows = spec.serverRowFilter ? rawList.filter(spec.serverRowFilter) : rawList;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Network error reading server state.';
        reportClientDbError(msg);
        totalFailed += localRows.length;
        collections.push({
          collection: spec.collection,
          moduleId: spec.moduleId,
          sensitive: spec.sensitive,
          localCount: localRows.length,
          uploaded: 0,
          updated: 0,
          skipped: 0,
          failed: localRows.length,
          lockedSkipped: false,
          errors: [msg],
        });
        continue;
      }

      const serverByKey = new Map<string, number>();
      for (const sRow of serverRows) {
        const updatedMs = extractRecordUpdatedMs(sRow);
        const sId = typeof sRow.id === 'string' ? sRow.id.trim() : '';
        if (sId) {
          serverByKey.set(sId, updatedMs);
          serverByKey.set(sId.toLowerCase(), updatedMs);
        }
        const sMeta =
          sRow.meta && typeof sRow.meta === 'object' && !Array.isArray(sRow.meta)
            ? (sRow.meta as Record<string, unknown>)
            : null;
        const legacyId =
          typeof sRow.legacyId === 'string'
            ? sRow.legacyId.trim()
            : typeof sMeta?.legacyId === 'string'
              ? sMeta.legacyId.trim()
              : '';
        if (legacyId) {
          serverByKey.set(legacyId, updatedMs);
          serverByKey.set(legacyId.toLowerCase(), updatedMs);
        }
      }

      let uploaded = 0;
      let updated = 0;
      let skipped = 0;
      let failed = 0;
      const errors: string[] = [];
      const confirmedDeleteIds: string[] = [];

      for (const localRow of localRows) {
        const localId = String(localRow.id ?? '').trim();
        if (!localId) continue;

        const detUuid = await toDeterministicUuidClient(localId);
        let serverUpdatedMs = serverByKey.get(localId) ?? serverByKey.get(localId.toLowerCase());
        if (serverUpdatedMs === undefined && detUuid) {
          serverUpdatedMs = serverByKey.get(detUuid);
        }

        const localUpdatedMs = extractRecordUpdatedMs(localRow);
        const existsOnServer = serverUpdatedMs !== undefined;
        const localIsNewer = serverUpdatedMs !== undefined && localUpdatedMs > serverUpdatedMs;

        if (!existsOnServer || localIsNewer) {
          try {
            const payload = spec.toPayload(localRow);
            const confirmed = await syncRecordToPostgresApi(spec.apiSlug, payload);
            if (!confirmed && canSyncWithServer()) {
              throw new Error(`No confirmation payload returned for ${spec.apiSlug}:${localId}`);
            }
            if (existsOnServer) {
              updated += 1;
              totalUpdated += 1;
            } else {
              uploaded += 1;
              totalUploaded += 1;
            }
            if (spec.sensitive) {
              confirmedDeleteIds.push(localId);
            }
          } catch (err) {
            failed += 1;
            totalFailed += 1;
            errors.push(`${localId}: ${err instanceof Error ? err.message : String(err)}`);
            // Never delete local record on failed upload so retry recovers it
          }
        } else {
          skipped += 1;
          totalSkipped += 1;
          if (spec.sensitive) {
            // Safe to purge legacy local copy only because server already holds equal or newer version
            confirmedDeleteIds.push(localId);
          }
        }
      }

      if (spec.sensitive && confirmedDeleteIds.length > 0) {
        await table.bulkDelete(confirmedDeleteIds);
      }

      collections.push({
        collection: spec.collection,
        moduleId: spec.moduleId,
        sensitive: spec.sensitive,
        localCount: localRows.length,
        uploaded,
        updated,
        skipped,
        failed,
        lockedSkipped: false,
        errors,
      });
    }

    const metaRes = await migrateLegacyModuleMeta(includeSensitive);
    totalUploaded += metaRes.uploaded;
    totalFailed += metaRes.failed;

    const hasChangesOrErrors =
      totalUploaded > 0 || totalUpdated > 0 || totalFailed > 0 || metaRes.errors.length > 0;

    const summary: DexieImportSummary = {
      ranAt,
      totalLocalScanned,
      totalUploaded,
      totalUpdated,
      totalSkipped,
      totalFailed,
      lockedCollections,
      collections,
      hasChangesOrErrors,
    };

    if ((totalUploaded > 0 || totalUpdated > 0) && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('pr:dexie-import-completed', { detail: summary }));
      } catch {
        // ignore
      }
    }

    return summary;
  })();

  try {
    return await inFlightImportPromise;
  } finally {
    inFlightImportPromise = null;
  }
}

export function __resetDexieImporterLockForTests(): void {
  inFlightImportPromise = null;
}
