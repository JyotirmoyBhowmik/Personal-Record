import JSZip from 'jszip';
import { db, getSetting, setSetting } from '../../lib/db';
import {
  canSyncWithServer,
  fetchCollectionFromPostgresApi,
  fetchModuleMetaState,
  notifyModuleUpdated,
  patchModuleMetaState,
} from '../../lib/postgres-sync-helper';
import { recordRecentRecord } from '../../core/moduleRegistry';
import { addToShopping } from '../../core/shoppingIntegration';
import { createNoteEntry } from '../notes-vault/storage';
import {
  parseWardrobeJsonBundle,
  serializeWardrobeBundle,
  type PackingChecklistEntry,
  type WardrobePhotoManifestEntry,
} from './engine';
import {
  compressImageToBlob,
  extensionForMimeType,
  mimeTypeForFilename,
  type ImageCompressionDeps,
} from './imageUtils';
import {
  DEFAULT_WARDROBE_CATEGORIES,
  outfitDraftSchema,
  wardrobeItemDraftSchema,
  wardrobeWishlistDraftSchema,
  type Outfit,
  type OutfitDraft,
  type WardrobeItem,
  type WardrobeItemDraft,
  type WardrobePhotoRecord,
  type WardrobeStatus,
  type WardrobeWishlistDraft,
  type WardrobeWishlistItem,
  type WearLog,
  WARDROBE_SEASONS,
  WARDROBE_STATUSES,
  WARDROBE_OCCASIONS,
} from './types';
import {
  deleteWardrobeItemFromPostgres,
  deleteWearLogFromPostgres,
  mapPgRowToOutfit,
  mapPgRowToWardrobeItem,
  mapPgRowToWardrobeWishlist,
  mapPgRowToWearLog,
  syncOutfitToPostgres,
  syncWardrobeItemToPostgres,
  syncWardrobeWishlistToPostgres,
  syncWearLogToPostgres,
} from './postgresSync';

const CATEGORIES_KEY = 'wardrobeCategories';
const WARDROBE_META_SLUG = 'wardrobe-meta';

interface WardrobeMetaState extends Record<string, unknown> {
  categories?: string[];
}

async function listWardrobeItemsSource(): Promise<WardrobeItem[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('wardrobe');
    return rows ? rows.map(mapPgRowToWardrobeItem) : [];
  }
  return db.wardrobeItems.toArray();
}

async function listWardrobeOutfitsSource(): Promise<Outfit[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('wardrobe-outfits');
    return rows ? rows.map(mapPgRowToOutfit) : [];
  }
  return db.wardrobeOutfits.toArray();
}

async function listWardrobeWearLogsSource(): Promise<WearLog[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('wardrobe-wear-logs');
    return rows ? rows.map(mapPgRowToWearLog) : [];
  }
  return db.wardrobeWearLogs.toArray();
}

async function listWardrobeWishlistSource(): Promise<WardrobeWishlistItem[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('wardrobe-wishlist');
    return rows ? rows.map(mapPgRowToWardrobeWishlist) : [];
  }
  return db.wardrobeWishlist.toArray();
}

function newId(prefix: string): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return `${prefix}-${Date.now()}-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function normalizeTags(tags?: string[]): string[] {
  return Array.from(new Set((tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean)));
}

async function trackWardrobeRecent(recordId: string, title: string, subtitle?: string) {
  try {
    await recordRecentRecord({
      moduleId: 'wardrobe',
      recordId,
      title,
      subtitle,
      route: `/personal/wardrobe?record=${encodeURIComponent(recordId)}`,
    });
  } catch {
    // Non-blocking
  }
}

// ---------------------------------------------------------------------------
// User-Editable Categories
// ---------------------------------------------------------------------------

export async function getWardrobeCategories(): Promise<string[]> {
  let saved: string[] | undefined;
  if (canSyncWithServer()) {
    const meta = await fetchModuleMetaState<WardrobeMetaState>(WARDROBE_META_SLUG).catch(() => null);
    if (Array.isArray(meta?.categories)) {
      saved = meta.categories;
      await setSetting(CATEGORIES_KEY, saved).catch(() => {});
    }
  }
  if (!saved) {
    saved = await getSetting<string[]>(CATEGORIES_KEY, [...DEFAULT_WARDROBE_CATEGORIES]);
  }
  return Array.from(
    new Set([...DEFAULT_WARDROBE_CATEGORIES, ...(Array.isArray(saved) ? saved : [])]),
  );
}

export async function addWardrobeCategory(name: string): Promise<string[]> {
  const clean = name.trim();
  if (!clean) return getWardrobeCategories();
  const current = await getWardrobeCategories();
  if (current.some((c) => c.toLowerCase() === clean.toLowerCase())) return current;
  const next = [...current, clean];
  if (canSyncWithServer()) {
    await patchModuleMetaState<WardrobeMetaState>(WARDROBE_META_SLUG, { categories: next });
  }
  await setSetting(CATEGORIES_KEY, next).catch(() => {});
  return next;
}

// ---------------------------------------------------------------------------
// Local Compressed Photo Storage (IndexedDB Blob)
// ---------------------------------------------------------------------------

export async function saveWardrobePhoto(
  ownerId: string,
  ownerType: 'item' | 'outfit',
  file: Blob,
  deps?: ImageCompressionDeps,
): Promise<WardrobePhotoRecord> {
  const compressed = await compressImageToBlob(file, { maxDimension: 1024, quality: 0.82 }, deps);
  const now = new Date().toISOString();
  const record: WardrobePhotoRecord = {
    id: newId('wphoto'),
    ownerId,
    ownerType,
    blob: compressed.blob,
    mimeType: compressed.mimeType,
    width: compressed.width,
    height: compressed.height,
    sizeBytes: compressed.sizeBytes,
    updatedAt: now,
  };
  await db.wardrobePhotos.put(record);
  return record;
}

export async function getWardrobePhoto(photoId: string): Promise<WardrobePhotoRecord | undefined> {
  return db.wardrobePhotos.get(photoId);
}

export async function deleteWardrobePhoto(photoId?: string): Promise<void> {
  if (!photoId) return;
  await db.wardrobePhotos.delete(photoId);
}

// ---------------------------------------------------------------------------
// WardrobeItem CRUD
// ---------------------------------------------------------------------------

export async function createWardrobeItem(
  draft: WardrobeItemDraft,
  options?: { photoFile?: Blob; compressionDeps?: ImageCompressionDeps },
): Promise<WardrobeItem> {
  const parsed = wardrobeItemDraftSchema.parse(draft);
  const now = new Date().toISOString();
  const id = newId('witem');

  let photoId: string | undefined;
  if (options?.photoFile) {
    const photoRec = await saveWardrobePhoto(id, 'item', options.photoFile, options.compressionDeps);
    photoId = photoRec.id;
  }

  const item: WardrobeItem = {
    id,
    name: parsed.name,
    category: parsed.category,
    colorName: parsed.colorName,
    colorHex: parsed.colorHex,
    pattern: parsed.pattern || undefined,
    material: parsed.material || undefined,
    brand: parsed.brand || undefined,
    size: parsed.size || undefined,
    fitNote: parsed.fitNote || undefined,
    season: parsed.season,
    occasions: parsed.occasions,
    purchaseDate: parsed.purchaseDate || undefined,
    purchasePrice: parsed.purchasePrice,
    purchasedFrom: parsed.purchasedFrom || undefined,
    careInstructions: parsed.careInstructions,
    status: parsed.status,
    statusNote: parsed.statusNote || undefined,
    statusChangedAt: now,
    location: parsed.location || undefined,
    photoId,
    wearCount: 0,
    lastWornAt: null,
    lastDryCleanedAt: null,
    careReminderDate: parsed.careReminderDate || undefined,
    careReminderNote: parsed.careReminderNote || undefined,
    rating: parsed.rating,
    notes: parsed.notes || undefined,
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };

  await syncWardrobeItemToPostgres(item);
  await db.wardrobeItems.put(item);
  await addWardrobeCategory(item.category);
  await trackWardrobeRecent(item.id, item.name, `${item.category} · ${item.colorName}`);
  notifyModuleUpdated('wardrobe');
  return item;
}

export async function updateWardrobeItem(
  id: string,
  patch: Partial<WardrobeItemDraft> & {
    archived?: boolean;
    lastDryCleanedAt?: string | null;
    statusChangedAt?: string;
    removePhoto?: boolean;
  },
  options?: { photoFile?: Blob; compressionDeps?: ImageCompressionDeps },
): Promise<WardrobeItem> {
  const existing = canSyncWithServer()
    ? (await listWardrobeItemsSource()).find((i) => i.id === id)
    : await db.wardrobeItems.get(id);
  if (!existing) throw new Error('Wardrobe item not found.');

  const now = new Date().toISOString();
  let nextPhotoId = existing.photoId;

  if (patch.removePhoto && existing.photoId) {
    await deleteWardrobePhoto(existing.photoId);
    nextPhotoId = undefined;
  }
  if (options?.photoFile) {
    if (existing.photoId) await deleteWardrobePhoto(existing.photoId);
    const photoRec = await saveWardrobePhoto(id, 'item', options.photoFile, options.compressionDeps);
    nextPhotoId = photoRec.id;
  }

  const statusChanged = patch.status !== undefined && patch.status !== existing.status;

  const merged: WardrobeItem = {
    ...existing,
    ...patch,
    id: existing.id,
    photoId: nextPhotoId,
    careInstructions: patch.careInstructions
      ? { ...existing.careInstructions, ...patch.careInstructions }
      : existing.careInstructions,
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
    archived: patch.archived ?? existing.archived,
    statusChangedAt: statusChanged ? now : (patch.statusChangedAt ?? existing.statusChangedAt),
    updatedAt: now,
  };
  delete (merged as unknown as Record<string, unknown>).removePhoto;

  await syncWardrobeItemToPostgres(merged);
  await db.wardrobeItems.put(merged);
  if (patch.category) await addWardrobeCategory(patch.category);
  notifyModuleUpdated('wardrobe');
  return merged;
}

export async function archiveWardrobeItem(id: string): Promise<WardrobeItem> {
  return updateWardrobeItem(id, { archived: true });
}

export async function restoreWardrobeItem(id: string): Promise<WardrobeItem> {
  return updateWardrobeItem(id, { archived: false });
}

export async function permanentlyDeleteWardrobeItem(id: string): Promise<void> {
  const existing = canSyncWithServer()
    ? (await listWardrobeItemsSource()).find((i) => i.id === id)
    : await db.wardrobeItems.get(id);
  await deleteWardrobeItemFromPostgres(id);
  await db.transaction('rw', [db.wardrobeItems, db.wardrobePhotos, db.wardrobeWearLogs], async () => {
    if (existing?.photoId) await db.wardrobePhotos.delete(existing.photoId);
    await db.wardrobeItems.delete(id);
    await db.wardrobeWearLogs.where('itemId').equals(id).delete();
  });
  notifyModuleUpdated('wardrobe');
}

// ---------------------------------------------------------------------------
// Laundry, Care, & Declutter Flows
// ---------------------------------------------------------------------------

export async function bulkUpdateWardrobeStatus(
  itemIds: string[],
  status: WardrobeStatus,
  statusNote?: string,
): Promise<{ updated: WardrobeItem[]; previousStatuses: Record<string, WardrobeStatus> }> {
  const now = new Date().toISOString();
  const idSet = new Set(itemIds);
  const rows = canSyncWithServer()
    ? (await listWardrobeItemsSource()).filter((i) => idSet.has(i.id))
    : (await db.wardrobeItems.bulkGet(itemIds)).filter((x): x is WardrobeItem => Boolean(x));
  if (!rows.length) return { updated: [], previousStatuses: {} };

  const previousStatuses: Record<string, WardrobeStatus> = {};
  const nextRows: WardrobeItem[] = rows.map((item) => {
    previousStatuses[item.id] = item.status;
    return {
      ...item,
      status,
      statusNote: statusNote !== undefined ? statusNote : item.statusNote,
      statusChangedAt: now,
      updatedAt: now,
    };
  });

  for (const row of nextRows) await syncWardrobeItemToPostgres(row);
  await db.wardrobeItems.bulkPut(nextRows);
  notifyModuleUpdated('wardrobe');
  return { updated: nextRows, previousStatuses };
}

export async function restoreWardrobeStatuses(
  previousStatuses: Record<string, WardrobeStatus>,
): Promise<void> {
  const now = new Date().toISOString();
  const ids = Object.keys(previousStatuses);
  const idSet = new Set(ids);
  const rows = canSyncWithServer()
    ? (await listWardrobeItemsSource()).filter((i) => idSet.has(i.id))
    : (await db.wardrobeItems.bulkGet(ids)).filter((x): x is WardrobeItem => Boolean(x));
  const reverted = rows.map((item) => ({
    ...item,
    status: previousStatuses[item.id] ?? item.status,
    updatedAt: now,
  }));
  for (const row of reverted) await syncWardrobeItemToPostgres(row);
  await db.wardrobeItems.bulkPut(reverted);
  notifyModuleUpdated('wardrobe');
}

/**
 * Moves selected (or all) items currently marked "In laundry" back to "In use" in bulk.
 */
export async function markLaundryItemsBack(
  itemIds?: string[],
): Promise<{ updated: WardrobeItem[]; previousStatuses: Record<string, WardrobeStatus> }> {
  let targetIds = itemIds;
  if (!targetIds || targetIds.length === 0) {
    const laundryRows = canSyncWithServer()
      ? (await listWardrobeItemsSource()).filter((i) => !i.archived && i.status === 'In laundry')
      : await db.wardrobeItems
          .where('status')
          .equals('In laundry')
          .filter((i) => !i.archived)
          .toArray();
    targetIds = laundryRows.map((i) => i.id);
  }
  return bulkUpdateWardrobeStatus(targetIds, 'In use', '');
}

export async function markItemDryCleaned(id: string): Promise<WardrobeItem> {
  const now = new Date().toISOString();
  return updateWardrobeItem(id, {
    lastDryCleanedAt: now,
    status: 'In use',
    careReminderDate: '',
    careReminderNote: '',
  });
}

export async function donateOrDiscardItem(
  id: string,
  outcome: 'Donated' | 'Discarded',
  note?: string,
): Promise<WardrobeItem> {
  return updateWardrobeItem(id, {
    status: outcome,
    statusNote: note?.trim() || `${outcome} on ${new Date().toISOString().slice(0, 10)}`,
  });
}

// ---------------------------------------------------------------------------
// "Wore Today" & WearLog Tracking
// ---------------------------------------------------------------------------

export async function markItemWornToday(
  itemId: string,
  dateIso: string = new Date().toISOString(),
  notes?: string,
): Promise<{ item: WardrobeItem; log: WearLog }> {
  const item = canSyncWithServer()
    ? (await listWardrobeItemsSource()).find((i) => i.id === itemId)
    : await db.wardrobeItems.get(itemId);
  if (!item) throw new Error('Wardrobe item not found.');

  const now = new Date().toISOString();
  const nextLastWorn =
    !item.lastWornAt || dateIso > item.lastWornAt ? dateIso : item.lastWornAt;

  const updated: WardrobeItem = {
    ...item,
    wearCount: item.wearCount + 1,
    lastWornAt: nextLastWorn,
    updatedAt: now,
  };

  const log: WearLog = {
    id: newId('wlog'),
    itemId: item.id,
    date: dateIso,
    notes: notes?.trim() || undefined,
    createdAt: now,
  };

  await syncWardrobeItemToPostgres(updated);
  await syncWearLogToPostgres(log);
  await db.transaction('rw', [db.wardrobeItems, db.wardrobeWearLogs], async () => {
    await db.wardrobeItems.put(updated);
    await db.wardrobeWearLogs.put(log);
  });

  await trackWardrobeRecent(updated.id, updated.name, `Worn ${updated.wearCount}×`);
  notifyModuleUpdated('wardrobe');
  return { item: updated, log };
}

export async function markOutfitWornToday(
  outfitId: string,
  dateIso: string = new Date().toISOString(),
  notes?: string,
): Promise<{ outfit: Outfit; log: WearLog; updatedItems: WardrobeItem[] }> {
  const outfit = canSyncWithServer()
    ? (await listWardrobeOutfitsSource()).find((o) => o.id === outfitId)
    : await db.wardrobeOutfits.get(outfitId);
  if (!outfit) throw new Error('Outfit not found.');

  const now = new Date().toISOString();
  const nextOutfitLastWorn =
    !outfit.lastWornAt || dateIso > outfit.lastWornAt ? dateIso : outfit.lastWornAt;

  const updatedOutfit: Outfit = {
    ...outfit,
    wearCount: outfit.wearCount + 1,
    lastWornAt: nextOutfitLastWorn,
    updatedAt: now,
  };

  const log: WearLog = {
    id: newId('wlog'),
    outfitId: outfit.id,
    date: dateIso,
    notes: notes?.trim() || undefined,
    createdAt: now,
  };

  const outfitItemIds = new Set(outfit.items);
  const rawItems = canSyncWithServer()
    ? (await listWardrobeItemsSource()).filter((x) => outfitItemIds.has(x.id) && !x.archived)
    : (await db.wardrobeItems.bulkGet(outfit.items)).filter(
        (x): x is WardrobeItem => Boolean(x && !x.archived),
      );

  const updatedItems: WardrobeItem[] = [];
  const itemLogs: WearLog[] = [];

  for (const item of rawItems) {
    const nextItemLastWorn =
      !item.lastWornAt || dateIso > item.lastWornAt ? dateIso : item.lastWornAt;
    updatedItems.push({
      ...item,
      wearCount: item.wearCount + 1,
      lastWornAt: nextItemLastWorn,
      updatedAt: now,
    });
    itemLogs.push({
      id: newId('wlog'),
      itemId: item.id,
      outfitId: outfit.id,
      date: dateIso,
      notes: `Worn as part of "${outfit.name}"`,
      createdAt: now,
    });
  }

  await syncOutfitToPostgres(updatedOutfit);
  for (const it of updatedItems) await syncWardrobeItemToPostgres(it);
  for (const wl of [log, ...itemLogs]) await syncWearLogToPostgres(wl);
  await db.transaction(
    'rw',
    [db.wardrobeOutfits, db.wardrobeItems, db.wardrobeWearLogs],
    async () => {
      await db.wardrobeOutfits.put(updatedOutfit);
      if (updatedItems.length) await db.wardrobeItems.bulkPut(updatedItems);
      await db.wardrobeWearLogs.bulkPut([log, ...itemLogs]);
    },
  );

  await trackWardrobeRecent(updatedOutfit.id, updatedOutfit.name, `Outfit worn ${updatedOutfit.wearCount}×`);
  notifyModuleUpdated('wardrobe');
  return { outfit: updatedOutfit, log, updatedItems };
}

export async function deleteWearLog(logId: string): Promise<void> {
  const useRemote = canSyncWithServer();
  const allLogs = useRemote ? await listWardrobeWearLogsSource() : [];
  const log = useRemote
    ? allLogs.find((r) => r.id === logId)
    : await db.wardrobeWearLogs.get(logId);
  if (!log) return;

  let syncedItem: WardrobeItem | undefined;
  let syncedOutfit: Outfit | undefined;

  if (log.itemId) {
    const item = useRemote
      ? (await listWardrobeItemsSource()).find((i) => i.id === log.itemId)
      : await db.wardrobeItems.get(log.itemId);
    if (item) {
      const remaining = useRemote
        ? allLogs.filter((r) => r.itemId === log.itemId && r.id !== logId)
        : (await db.wardrobeWearLogs.where('itemId').equals(log.itemId).toArray()).filter((r) => r.id !== logId);
      const latest = remaining
        .map((r) => r.date)
        .sort((a, b) => b.localeCompare(a))[0] ?? null;
      syncedItem = {
        ...item,
        wearCount: Math.max(0, item.wearCount - 1),
        lastWornAt: latest,
        updatedAt: new Date().toISOString(),
      };
    }
  } else if (log.outfitId) {
    const outfit = useRemote
      ? (await listWardrobeOutfitsSource()).find((o) => o.id === log.outfitId)
      : await db.wardrobeOutfits.get(log.outfitId);
    if (outfit) {
      const remaining = useRemote
        ? allLogs.filter((r) => r.outfitId === log.outfitId && !r.itemId && r.id !== logId)
        : await db.wardrobeWearLogs
            .where('outfitId')
            .equals(log.outfitId)
            .filter((r) => !r.itemId && r.id !== logId)
            .toArray();
      const latest = remaining
        .map((r) => r.date)
        .sort((a, b) => b.localeCompare(a))[0] ?? null;
      syncedOutfit = {
        ...outfit,
        wearCount: Math.max(0, outfit.wearCount - 1),
        lastWornAt: latest,
        updatedAt: new Date().toISOString(),
      };
    }
  }

  await deleteWearLogFromPostgres(logId);
  if (syncedItem) await syncWardrobeItemToPostgres(syncedItem);
  if (syncedOutfit) await syncOutfitToPostgres(syncedOutfit);

  await db.transaction('rw', [db.wardrobeWearLogs, db.wardrobeItems, db.wardrobeOutfits], async () => {
    await db.wardrobeWearLogs.delete(logId);
    if (syncedItem) await db.wardrobeItems.put(syncedItem);
    if (syncedOutfit) await db.wardrobeOutfits.put(syncedOutfit);
  });
  notifyModuleUpdated('wardrobe');
}

// ---------------------------------------------------------------------------
// Outfits CRUD
// ---------------------------------------------------------------------------

export async function createOutfit(
  draft: OutfitDraft,
  options?: { photoFile?: Blob; compressionDeps?: ImageCompressionDeps },
): Promise<Outfit> {
  const parsed = outfitDraftSchema.parse(draft);
  const now = new Date().toISOString();
  const id = newId('outfit');

  let photoId: string | undefined;
  if (options?.photoFile) {
    const photoRec = await saveWardrobePhoto(id, 'outfit', options.photoFile, options.compressionDeps);
    photoId = photoRec.id;
  }

  const outfit: Outfit = {
    id,
    name: parsed.name,
    items: Array.from(new Set(parsed.items)),
    occasion: parsed.occasion,
    season: parsed.season,
    photoId,
    wearCount: 0,
    lastWornAt: null,
    notes: parsed.notes || undefined,
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };

  await syncOutfitToPostgres(outfit);
  await db.wardrobeOutfits.put(outfit);
  await trackWardrobeRecent(outfit.id, outfit.name, `Outfit · ${outfit.items.length} pieces`);
  notifyModuleUpdated('wardrobe');
  return outfit;
}

export async function updateOutfit(
  id: string,
  patch: Partial<OutfitDraft> & { archived?: boolean; removePhoto?: boolean },
  options?: { photoFile?: Blob; compressionDeps?: ImageCompressionDeps },
): Promise<Outfit> {
  const existing = canSyncWithServer()
    ? (await listWardrobeOutfitsSource()).find((o) => o.id === id)
    : await db.wardrobeOutfits.get(id);
  if (!existing) throw new Error('Outfit not found.');

  let nextPhotoId = existing.photoId;
  if (patch.removePhoto && existing.photoId) {
    await deleteWardrobePhoto(existing.photoId);
    nextPhotoId = undefined;
  }
  if (options?.photoFile) {
    if (existing.photoId) await deleteWardrobePhoto(existing.photoId);
    const photoRec = await saveWardrobePhoto(id, 'outfit', options.photoFile, options.compressionDeps);
    nextPhotoId = photoRec.id;
  }

  const merged: Outfit = {
    ...existing,
    ...patch,
    id: existing.id,
    items: patch.items ? Array.from(new Set(patch.items)) : existing.items,
    photoId: nextPhotoId,
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
    archived: patch.archived ?? existing.archived,
    updatedAt: new Date().toISOString(),
  };
  delete (merged as unknown as Record<string, unknown>).removePhoto;

  await syncOutfitToPostgres(merged);
  await db.wardrobeOutfits.put(merged);
  notifyModuleUpdated('wardrobe');
  return merged;
}

export async function archiveOutfit(id: string): Promise<Outfit> {
  return updateOutfit(id, { archived: true });
}

export async function restoreOutfit(id: string): Promise<Outfit> {
  return updateOutfit(id, { archived: false });
}

// ---------------------------------------------------------------------------
// Packing Helper -> Save as List in Notes Vault
// ---------------------------------------------------------------------------

export async function savePackingChecklistToNotesVault(
  title: string,
  entries: PackingChecklistEntry[],
  subtitleNote?: string,
) {
  const cleanTitle = title.trim() || 'Trip Packing List';
  return createNoteEntry({
    type: 'list',
    title: cleanTitle,
    body: subtitleNote ?? 'Generated from Wardrobe Packing Helper',
    category: 'Travel',
    tags: ['packing', 'wardrobe', 'travel'],
    colorLabel: 'violet',
    pinned: false,
    sensitive: false,
    listData: {
      ordered: false,
      items: entries.map((e, idx) => ({
        id: e.id || `pack-item-${idx}`,
        text: e.quantity > 1 && !e.label.includes(`×${e.quantity}`) ? `${e.label} (×${e.quantity})` : e.label,
        checked: e.checked,
        note: [
          e.category,
          e.location ? `Location: ${e.location}` : '',
          e.statusWarning ? `Warning: ${e.statusWarning}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      })),
    },
  });
}

// ---------------------------------------------------------------------------
// Wishlist CRUD + Send to Shopping via addToShopping()
// ---------------------------------------------------------------------------

export async function createWardrobeWishlistItem(
  draft: WardrobeWishlistDraft,
): Promise<WardrobeWishlistItem> {
  const parsed = wardrobeWishlistDraftSchema.parse(draft);
  const now = new Date().toISOString();
  const wish: WardrobeWishlistItem = {
    id: newId('wwish'),
    name: parsed.name,
    category: parsed.category,
    colorName: parsed.colorName || undefined,
    colorHex: parsed.colorHex || undefined,
    brand: parsed.brand || undefined,
    targetPrice: parsed.targetPrice,
    notes: parsed.notes || undefined,
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  await syncWardrobeWishlistToPostgres(wish);
  await db.wardrobeWishlist.put(wish);
  notifyModuleUpdated('wardrobe');
  return wish;
}

export async function archiveWardrobeWishlistItem(id: string): Promise<void> {
  const existing = canSyncWithServer()
    ? (await listWardrobeWishlistSource()).find((w) => w.id === id)
    : await db.wardrobeWishlist.get(id);
  if (!existing) return;
  const updated: WardrobeWishlistItem = { ...existing, archived: true, updatedAt: new Date().toISOString() };
  await syncWardrobeWishlistToPostgres(updated);
  await db.wardrobeWishlist.put(updated);
  notifyModuleUpdated('wardrobe');
}

export async function restoreWardrobeWishlistItem(id: string): Promise<void> {
  const existing = canSyncWithServer()
    ? (await listWardrobeWishlistSource()).find((w) => w.id === id)
    : await db.wardrobeWishlist.get(id);
  if (!existing) return;
  const updated: WardrobeWishlistItem = { ...existing, archived: false, updatedAt: new Date().toISOString() };
  await syncWardrobeWishlistToPostgres(updated);
  await db.wardrobeWishlist.put(updated);
  notifyModuleUpdated('wardrobe');
}

export async function sendWardrobeWishToShopping(
  wishId: string,
  options?: { toWishlist?: boolean },
) {
  const wish = canSyncWithServer()
    ? (await listWardrobeWishlistSource()).find((w) => w.id === wishId)
    : await db.wardrobeWishlist.get(wishId);
  if (!wish) throw new Error('Wishlist item not found.');

  const res = await addToShopping({
    name: wish.colorName ? `${wish.name} (${wish.colorName})` : wish.name,
    quantity: 1,
    unit: 'pcs',
    category: 'Clothing',
    estimatedPrice: wish.targetPrice,
    targetPrice: wish.targetPrice,
    brandPreference: wish.brand,
    notes: [wish.category, wish.notes].filter(Boolean).join(' · '),
    source: 'wardrobe-wishlist',
    toWishlist: options?.toWishlist ?? false,
    tags: wish.tags,
  });

  const now = new Date().toISOString();
  const updated: WardrobeWishlistItem = {
    ...wish,
    addedToShoppingAt: now,
    updatedAt: now,
  };
  await syncWardrobeWishlistToPostgres(updated);
  await db.wardrobeWishlist.put(updated);
  notifyModuleUpdated('wardrobe');

  return res;
}

// ---------------------------------------------------------------------------
// Export & Import: JSON + ZIP (with Photos as Separate Files in `photos/`)
// ---------------------------------------------------------------------------

export async function exportWardrobeJson(): Promise<string> {
  const [items, outfits, wearLogs, wishlist, categories] = await Promise.all([
    listWardrobeItemsSource(),
    listWardrobeOutfitsSource(),
    listWardrobeWearLogsSource(),
    listWardrobeWishlistSource(),
    getWardrobeCategories(),
  ]);

  return serializeWardrobeBundle({
    items,
    outfits,
    wearLogs,
    wishlist,
    categories,
  });
}

export async function exportWardrobeZip(): Promise<Blob> {
  const [items, outfits, wearLogs, wishlist, photos, categories] = await Promise.all([
    listWardrobeItemsSource(),
    listWardrobeOutfitsSource(),
    listWardrobeWearLogsSource(),
    listWardrobeWishlistSource(),
    db.wardrobePhotos.toArray(),
    getWardrobeCategories(),
  ]);

  const zip = new JSZip();
  const photosFolder = zip.folder('photos');
  const photoManifest: WardrobePhotoManifestEntry[] = [];

  for (const photo of photos) {
    const ext = extensionForMimeType(photo.mimeType);
    const fileName = `${photo.id}.${ext}`;
    photoManifest.push({
      id: photo.id,
      ownerId: photo.ownerId,
      ownerType: photo.ownerType,
      fileName: `photos/${fileName}`,
      mimeType: photo.mimeType,
      width: photo.width,
      height: photo.height,
    });
    const buffer = await photo.blob.arrayBuffer();
    photosFolder?.file(fileName, new Uint8Array(buffer));
  }

  const manifestJson = serializeWardrobeBundle({
    items,
    outfits,
    wearLogs,
    wishlist,
    categories,
    photoManifest,
  });

  zip.file('wardrobe.json', manifestJson);
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' });
}

export async function importWardrobeJson(rawJson: string): Promise<{
  items: number;
  outfits: number;
  wearLogs: number;
  wishlist: number;
  photos: number;
}> {
  const parsed = parseWardrobeJsonBundle(rawJson);

  for (const it of parsed.items) await syncWardrobeItemToPostgres(it);
  for (const o of parsed.outfits) await syncOutfitToPostgres(o);
  for (const wl of parsed.wearLogs) await syncWearLogToPostgres(wl);
  for (const w of parsed.wishlist) await syncWardrobeWishlistToPostgres(w);

  await db.transaction(
    'rw',
    [db.wardrobeItems, db.wardrobeOutfits, db.wardrobeWearLogs, db.wardrobeWishlist],
    async () => {
      if (parsed.items.length) await db.wardrobeItems.bulkPut(parsed.items);
      if (parsed.outfits.length) await db.wardrobeOutfits.bulkPut(parsed.outfits);
      if (parsed.wearLogs.length) await db.wardrobeWearLogs.bulkPut(parsed.wearLogs);
      if (parsed.wishlist.length) await db.wardrobeWishlist.bulkPut(parsed.wishlist);
    },
  );

  if (parsed.categories?.length) {
    const existing = await getWardrobeCategories();
    const mergedCats = Array.from(new Set([...existing, ...parsed.categories]));
    if (canSyncWithServer()) {
      await patchModuleMetaState<WardrobeMetaState>(WARDROBE_META_SLUG, { categories: mergedCats });
    }
    await setSetting(CATEGORIES_KEY, mergedCats).catch(() => {});
  }
  notifyModuleUpdated('wardrobe');

  return {
    items: parsed.items.length,
    outfits: parsed.outfits.length,
    wearLogs: parsed.wearLogs.length,
    wishlist: parsed.wishlist.length,
    photos: 0,
  };
}

export async function importWardrobeZip(
  zipInput: Blob | ArrayBuffer | Uint8Array,
): Promise<{
  items: number;
  outfits: number;
  wearLogs: number;
  wishlist: number;
  photos: number;
}> {
  const data = zipInput instanceof Blob ? await zipInput.arrayBuffer() : zipInput;
  const zip = await JSZip.loadAsync(data);

  const jsonFile = zip.file('wardrobe.json');
  if (!jsonFile) {
    throw new Error('Invalid Wardrobe ZIP archive: missing wardrobe.json.');
  }

  const rawJson = await jsonFile.async('string');
  const parsed = parseWardrobeJsonBundle(rawJson);

  const photosToStore: WardrobePhotoRecord[] = [];
  const now = new Date().toISOString();

  if (parsed.photoManifest && parsed.photoManifest.length > 0) {
    for (const meta of parsed.photoManifest) {
      const entry = zip.file(meta.fileName) ?? zip.file(meta.fileName.replace(/^photos\//, ''));
      if (!entry) continue;
      const bytes = await entry.async('uint8array');
      const mimeType = meta.mimeType || mimeTypeForFilename(meta.fileName);
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType });
      photosToStore.push({
        id: meta.id,
        ownerId: meta.ownerId,
        ownerType: meta.ownerType,
        blob,
        mimeType,
        width: meta.width ?? 0,
        height: meta.height ?? 0,
        sizeBytes: blob.size,
        updatedAt: now,
      });
    }
  } else {
    // Fallback: match any image file in `photos/` by filename prefix matching photoId
    const photoEntries = Object.values(zip.files).filter(
      (f) => !f.dir && f.name.startsWith('photos/'),
    );
    for (const entry of photoEntries) {
      const baseName = entry.name.split('/').pop() ?? '';
      const id = baseName.replace(/\.[^.]+$/, '');
      if (!id) continue;
      const ownerItem = parsed.items.find((i) => i.photoId === id);
      const ownerOutfit = parsed.outfits.find((o) => o.photoId === id);
      const bytes = await entry.async('uint8array');
      const mimeType = mimeTypeForFilename(baseName);
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType });
      photosToStore.push({
        id,
        ownerId: ownerItem?.id ?? ownerOutfit?.id ?? id,
        ownerType: ownerOutfit ? 'outfit' : 'item',
        blob,
        mimeType,
        width: 0,
        height: 0,
        sizeBytes: blob.size,
        updatedAt: now,
      });
    }
  }

  for (const it of parsed.items) await syncWardrobeItemToPostgres(it);
  for (const o of parsed.outfits) await syncOutfitToPostgres(o);
  for (const wl of parsed.wearLogs) await syncWearLogToPostgres(wl);
  for (const w of parsed.wishlist) await syncWardrobeWishlistToPostgres(w);

  await db.transaction(
    'rw',
    [
      db.wardrobeItems,
      db.wardrobeOutfits,
      db.wardrobeWearLogs,
      db.wardrobeWishlist,
      db.wardrobePhotos,
    ],
    async () => {
      if (parsed.items.length) await db.wardrobeItems.bulkPut(parsed.items);
      if (parsed.outfits.length) await db.wardrobeOutfits.bulkPut(parsed.outfits);
      if (parsed.wearLogs.length) await db.wardrobeWearLogs.bulkPut(parsed.wearLogs);
      if (parsed.wishlist.length) await db.wardrobeWishlist.bulkPut(parsed.wishlist);
      if (photosToStore.length) await db.wardrobePhotos.bulkPut(photosToStore);
    },
  );

  if (parsed.categories?.length) {
    const existing = await getWardrobeCategories();
    const mergedCats = Array.from(new Set([...existing, ...parsed.categories]));
    if (canSyncWithServer()) {
      await patchModuleMetaState<WardrobeMetaState>(WARDROBE_META_SLUG, { categories: mergedCats });
    }
    await setSetting(CATEGORIES_KEY, mergedCats).catch(() => {});
  }
  notifyModuleUpdated('wardrobe');

  return {
    items: parsed.items.length,
    outfits: parsed.outfits.length,
    wearLogs: parsed.wearLogs.length,
    wishlist: parsed.wishlist.length,
    photos: photosToStore.length,
  };
}

// ---------------------------------------------------------------------------
// CSV Export & Import (Garment Catalog)
// ---------------------------------------------------------------------------

function csvCell(val: unknown): string {
  const raw = val === null || val === undefined ? '' : String(val);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

export async function exportWardrobeCsv(): Promise<string> {
  const items = await listWardrobeItemsSource();
  const headers = [
    'id',
    'name',
    'category',
    'colorName',
    'colorHex',
    'brand',
    'size',
    'season',
    'occasions',
    'status',
    'location',
    'purchaseDate',
    'purchasePrice',
    'wearCount',
    'lastWornAt',
    'careReminderDate',
    'notes',
    'tags',
  ];
  const lines = [
    headers.join(','),
    ...items
      .filter((i) => !i.archived)
      .map((i) =>
        [
          i.id,
          i.name,
          i.category,
          i.colorName,
          i.colorHex,
          i.brand ?? '',
          i.size ?? '',
          i.season,
          i.occasions.join('; '),
          i.status,
          i.location ?? '',
          i.purchaseDate ?? '',
          i.purchasePrice ?? '',
          i.wearCount,
          i.lastWornAt ?? '',
          i.careReminderDate ?? '',
          i.notes ?? '',
          i.tags.join('; '),
        ]
          .map(csvCell)
          .join(','),
      ),
  ];
  return lines.join('\n');
}

export async function importWardrobeCsv(rawCsv: string): Promise<{ items: number }> {
  const rows = parseCsvRows(rawCsv);
  if (rows.length < 2) {
    throw new Error('CSV must include a header row and at least one item row.');
  }
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (names: string[]) => headers.findIndex((h) => names.includes(h));

  const nameIdx = idx(['name', 'item', 'title']);
  if (nameIdx < 0) throw new Error('CSV missing required "name" column.');

  const idIdx = idx(['id']);
  const catIdx = idx(['category']);
  const colorNameIdx = idx(['colorname', 'color', 'colour']);
  const colorHexIdx = idx(['colorhex', 'hex']);
  const brandIdx = idx(['brand']);
  const sizeIdx = idx(['size']);
  const seasonIdx = idx(['season']);
  const occasionsIdx = idx(['occasions', 'occasion']);
  const statusIdx = idx(['status']);
  const locationIdx = idx(['location']);
  const purchaseDateIdx = idx(['purchasedate', 'purchase_date']);
  const priceIdx = idx(['purchaseprice', 'purchase_price', 'price']);
  const wearIdx = idx(['wearcount', 'wear_count']);
  const lastWornIdx = idx(['lastwornat', 'last_worn_at']);
  const careDateIdx = idx(['carereminderdate', 'care_reminder_date']);
  const notesIdx = idx(['notes']);
  const tagsIdx = idx(['tags']);

  const now = new Date().toISOString();
  const imported: WardrobeItem[] = [];

  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r];
    const clean = (i: number) => (i >= 0 ? (cols[i] ?? '').replace(/^'/, '').trim() : '');
    const name = clean(nameIdx);
    if (!name) continue;

    const rawSeason = clean(seasonIdx);
    const season =
      WARDROBE_SEASONS.find((s) => s.toLowerCase() === rawSeason.toLowerCase()) ?? 'All';
    const rawStatus = clean(statusIdx);
    const status =
      WARDROBE_STATUSES.find((s) => s.toLowerCase() === rawStatus.toLowerCase()) ?? 'In use';
    const rawOcc = clean(occasionsIdx)
      .split(/[;|]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const occasions = rawOcc
      .map((o) => WARDROBE_OCCASIONS.find((v) => v.toLowerCase() === o.toLowerCase()))
      .filter((v): v is (typeof WARDROBE_OCCASIONS)[number] => Boolean(v));
    const priceRaw = Number(clean(priceIdx));
    const wearRaw = Number(clean(wearIdx));
    const rawHex = clean(colorHexIdx);

    imported.push({
      id: clean(idIdx) || newId('witem'),
      name,
      category: clean(catIdx) || 'Shirt',
      colorName: clean(colorNameIdx) || 'Navy',
      colorHex: /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(rawHex) ? rawHex : '#1E3A5F',
      brand: clean(brandIdx) || undefined,
      size: clean(sizeIdx) || undefined,
      season,
      occasions: occasions.length > 0 ? occasions : ['Casual'],
      status,
      location: clean(locationIdx) || undefined,
      purchaseDate: clean(purchaseDateIdx) || undefined,
      purchasePrice: Number.isFinite(priceRaw) && priceRaw > 0 ? priceRaw : undefined,
      careInstructions: {
        wash: 'Machine wash cold',
        dryClean: false,
        ironTemp: 'Medium',
        notes: '',
      },
      wearCount: Number.isFinite(wearRaw) && wearRaw >= 0 ? Math.round(wearRaw) : 0,
      lastWornAt: clean(lastWornIdx) || null,
      lastDryCleanedAt: null,
      careReminderDate: clean(careDateIdx) || undefined,
      notes: clean(notesIdx) || undefined,
      tags: normalizeTags(clean(tagsIdx).split(/[;|]/)),
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
  }

  if (imported.length > 0) {
    for (const item of imported) await syncWardrobeItemToPostgres(item);
    await db.wardrobeItems.bulkPut(imported);
    notifyModuleUpdated('wardrobe');
  }

  return { items: imported.length };
}
