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
import { normalizeItemNameKey } from '../shopping/engine';
import {
  mapPgRowToShoppingItem,
  mapPgRowToShoppingList,
  mapPgRowToShoppingTrip,
} from '../shopping/postgresSync';
import type { CompletedTripItem, ShoppingTrip } from '../shopping/types';
import {
  computeKitchenStatus,
  exportKitchenItemsToCsv,
  mapKitchenCategoryToShopping,
  mapKitchenUnitToShopping,
  normalizeKitchenKey,
  parseKitchenItemsFromCsv,
  parseKitchenJson,
  roundQty,
  serializeKitchenJson,
  type RecipeCheckResult,
} from './engine';
import {
  deleteKitchenLogFromPostgres,
  mapPgRowToKitchenItem,
  mapPgRowToKitchenLog,
  mapPgRowToKitchenRecipe,
  mapPgRowToLpgEntry,
  syncKitchenItemToPostgres,
  syncKitchenLogToPostgres,
  syncKitchenRecipeToPostgres,
  syncLpgEntryToPostgres,
} from './postgresSync';
import {
  DEFAULT_KITCHEN_CATEGORIES,
  kitchenItemDraftSchema,
  kitchenRecipeDraftSchema,
  lpgEntryDraftSchema,
  type KitchenItem,
  type KitchenItemDraft,
  type KitchenLog,
  type KitchenLogReason,
  type KitchenRecipe,
  type KitchenRecipeDraft,
  type LpgCylinderEntry,
  type LpgEntryDraft,
} from './types';

const KITCHEN_CATEGORIES_KEY = 'kitchenCategories';
const RESTOCKED_TRIP_IDS_KEY = 'kitchenRestockedTripIds';

function newId(prefix: string): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return `${prefix}-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function normalizeTags(tags?: string[]): string[] {
  return Array.from(new Set((tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean)));
}

async function trackKitchenRecent(recordId: string, title: string, subtitle?: string) {
  try {
    await recordRecentRecord({
      moduleId: 'kitchen',
      recordId,
      title,
      subtitle,
      route: `/personal/kitchen?record=${encodeURIComponent(recordId)}`,
    });
  } catch {
    // Non-blocking
  }
}

const KITCHEN_META_SLUG = 'kitchen-meta';

interface KitchenMetaState extends Record<string, unknown> {
  categories?: string[];
  restockedTripIds?: string[];
}

async function listKitchenItemsSource(): Promise<KitchenItem[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('kitchen');
    return rows ? rows.map(mapPgRowToKitchenItem) : [];
  }
  return db.kitchenItems.toArray();
}

async function listKitchenLogsSource(): Promise<KitchenLog[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('kitchen-logs');
    return rows ? rows.map(mapPgRowToKitchenLog) : [];
  }
  return db.kitchenLogs.toArray();
}

async function listKitchenLpgSource(): Promise<LpgCylinderEntry[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('kitchen-lpg');
    return rows ? rows.map(mapPgRowToLpgEntry) : [];
  }
  return db.kitchenLpgEntries.toArray();
}

async function listKitchenRecipesSource(): Promise<KitchenRecipe[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('kitchen-recipes');
    return rows ? rows.map(mapPgRowToKitchenRecipe) : [];
  }
  return db.kitchenRecipes.toArray();
}

// ---------------------------------------------------------------------------
// Editable Categories
// ---------------------------------------------------------------------------

export async function getKitchenCategories(): Promise<string[]> {
  let saved: string[] | undefined;
  if (canSyncWithServer()) {
    const meta = await fetchModuleMetaState<KitchenMetaState>(KITCHEN_META_SLUG).catch(() => null);
    if (Array.isArray(meta?.categories)) {
      saved = meta.categories;
      await setSetting(KITCHEN_CATEGORIES_KEY, saved).catch(() => {});
    }
  }
  if (!saved) {
    saved = await getSetting<string[]>(KITCHEN_CATEGORIES_KEY, [...DEFAULT_KITCHEN_CATEGORIES]);
  }
  return Array.from(
    new Set([...DEFAULT_KITCHEN_CATEGORIES, ...(Array.isArray(saved) ? saved : [])]),
  );
}

export async function addKitchenCategory(name: string): Promise<string[]> {
  const clean = name.trim();
  if (!clean) return getKitchenCategories();
  const current = await getKitchenCategories();
  if (current.some((c) => c.toLowerCase() === clean.toLowerCase())) return current;
  const next = [...current, clean];
  if (canSyncWithServer()) {
    await patchModuleMetaState<KitchenMetaState>(KITCHEN_META_SLUG, { categories: next });
  }
  await setSetting(KITCHEN_CATEGORIES_KEY, next).catch(() => {});
  return next;
}

// ---------------------------------------------------------------------------
// KitchenItem CRUD + Log-Consistent Quantity Adjustments
// ---------------------------------------------------------------------------

export async function createKitchenItem(draft: KitchenItemDraft): Promise<KitchenItem> {
  const parsed = kitchenItemDraftSchema.parse(draft);
  const now = new Date().toISOString();
  const qty = roundQty(parsed.currentQuantity);

  const item: KitchenItem = {
    id: newId('kitem'),
    type: parsed.type,
    name: parsed.name,
    category: parsed.category,
    unit: parsed.unit,
    currentQuantity: qty,
    baselineQuantity: qty,
    minimumQuantity: roundQty(parsed.minimumQuantity),
    typicalPurchaseQuantity: roundQty(parsed.typicalPurchaseQuantity),
    storageLocation: parsed.storageLocation,
    brand: parsed.brand || undefined,
    preferredShop: parsed.preferredShop || undefined,
    lastPrice: parsed.lastPrice,
    expiryDate: parsed.expiryDate || undefined,
    openedOn: parsed.openedOn || undefined,
    perishable: parsed.perishable,
    notes: parsed.notes || undefined,
    condition: parsed.type === 'equipment' ? (parsed.condition ?? 'Good') : undefined,
    warrantyExpiry: parsed.type === 'equipment' ? parsed.warrantyExpiry || undefined : undefined,
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };

  await syncKitchenItemToPostgres(item);
  await db.kitchenItems.put(item);
  await addKitchenCategory(item.category);
  await trackKitchenRecent(item.id, item.name, `${item.currentQuantity} ${item.unit} · ${item.category}`);
  notifyModuleUpdated('kitchen');
  return item;
}

export async function updateKitchenItem(
  id: string,
  patch: Partial<Omit<KitchenItem, 'id' | 'createdAt' | 'baselineQuantity'>>,
  options?: { reason?: KitchenLogReason; note?: string },
): Promise<KitchenItem> {
  const existing = canSyncWithServer()
    ? (await listKitchenItemsSource()).find((i) => i.id === id)
    : await db.kitchenItems.get(id);
  if (!existing) throw new Error('Kitchen item not found.');

  const now = new Date().toISOString();
  const nextQty =
    patch.currentQuantity !== undefined
      ? roundQty(Math.max(0, patch.currentQuantity))
      : existing.currentQuantity;
  const delta = roundQty(nextQty - existing.currentQuantity);

  const merged: KitchenItem = {
    ...existing,
    ...patch,
    currentQuantity: nextQty,
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
    updatedAt: now,
  };

  let createdLog: KitchenLog | null = null;
  if (Math.abs(delta) >= 0.001) {
    createdLog = {
      id: newId('klog'),
      itemId: id,
      change: delta,
      reason: options?.reason ?? 'corrected',
      date: now,
      price:
        options?.reason === 'purchased' && merged.lastPrice !== undefined
          ? merged.lastPrice
          : undefined,
      note: options?.note,
    };
  }

  await syncKitchenItemToPostgres(merged);
  if (createdLog) await syncKitchenLogToPostgres(createdLog);

  await db.transaction('rw', [db.kitchenItems, db.kitchenLogs], async () => {
    await db.kitchenItems.put(merged);
    if (createdLog) {
      await db.kitchenLogs.put(createdLog);
    }
  });

  if (merged.category !== existing.category) {
    await addKitchenCategory(merged.category);
  }
  await trackKitchenRecent(merged.id, merged.name, `${merged.currentQuantity} ${merged.unit}`);
  notifyModuleUpdated('kitchen');
  return merged;
}

/**
 * Adjusts quantity by a signed delta (+ or -) and writes a matching KitchenLog
 * so `baselineQuantity + sum(logs.change)` always equals `currentQuantity`.
 */
export async function adjustKitchenQuantity(
  id: string,
  delta: number,
  reason: KitchenLogReason,
  options?: { price?: number; note?: string; date?: string },
): Promise<{ item: KitchenItem; log: KitchenLog | null }> {
  const existing = canSyncWithServer()
    ? (await listKitchenItemsSource()).find((i) => i.id === id)
    : await db.kitchenItems.get(id);
  if (!existing) throw new Error('Kitchen item not found.');

  const nextQty = roundQty(Math.max(0, existing.currentQuantity + delta));
  const actualDelta = roundQty(nextQty - existing.currentQuantity);
  if (Math.abs(actualDelta) < 0.001) {
    return { item: existing, log: null };
  }

  const now = options?.date ?? new Date().toISOString();
  const updated: KitchenItem = {
    ...existing,
    currentQuantity: nextQty,
    lastPrice:
      reason === 'purchased' && options?.price !== undefined && options.price >= 0
        ? options.price
        : existing.lastPrice,
    updatedAt: new Date().toISOString(),
  };

  const log: KitchenLog = {
    id: newId('klog'),
    itemId: id,
    change: actualDelta,
    reason,
    date: now,
    price: options?.price,
    note: options?.note,
  };

  await syncKitchenItemToPostgres(updated);
  await syncKitchenLogToPostgres(log);

  await db.transaction('rw', [db.kitchenItems, db.kitchenLogs], async () => {
    await db.kitchenItems.put(updated);
    await db.kitchenLogs.put(log);
  });

  await trackKitchenRecent(updated.id, updated.name, `${updated.currentQuantity} ${updated.unit}`);
  notifyModuleUpdated('kitchen');
  return { item: updated, log };
}

export async function markKitchenItemUsedUp(
  id: string,
  reason: Extract<KitchenLogReason, 'used' | 'wasted' | 'expired'> = 'used',
  note?: string,
): Promise<{ item: KitchenItem; log: KitchenLog | null }> {
  const existing = canSyncWithServer()
    ? (await listKitchenItemsSource()).find((i) => i.id === id)
    : await db.kitchenItems.get(id);
  if (!existing) throw new Error('Kitchen item not found.');
  if (existing.currentQuantity <= 0) return { item: existing, log: null };
  return adjustKitchenQuantity(id, -existing.currentQuantity, reason, {
    note: note ?? (reason === 'used' ? 'Used up' : reason === 'expired' ? 'Marked expired' : 'Marked wasted'),
  });
}

export async function undoKitchenLog(logId: string): Promise<void> {
  const log = canSyncWithServer()
    ? (await listKitchenLogsSource()).find((l) => l.id === logId)
    : await db.kitchenLogs.get(logId);
  if (!log) return;

  const item = canSyncWithServer()
    ? (await listKitchenItemsSource()).find((i) => i.id === log.itemId)
    : await db.kitchenItems.get(log.itemId);
  let updatedItem: KitchenItem | null = null;
  if (item) {
    const allLogs = canSyncWithServer()
      ? (await listKitchenLogsSource()).filter((r) => r.itemId === item.id)
      : await db.kitchenLogs.where('itemId').equals(item.id).toArray();
    const remaining = allLogs.filter((r) => r.id !== logId);
    const sum = remaining.reduce((acc, r) => acc + r.change, 0);
    updatedItem = {
      ...item,
      currentQuantity: roundQty(Math.max(0, item.baselineQuantity + sum)),
      updatedAt: new Date().toISOString(),
    };
  }

  await deleteKitchenLogFromPostgres(logId);
  if (updatedItem) await syncKitchenItemToPostgres(updatedItem);

  await db.transaction('rw', [db.kitchenItems, db.kitchenLogs], async () => {
    await db.kitchenLogs.delete(logId);
    if (updatedItem) {
      await db.kitchenItems.put(updatedItem);
    }
  });
  notifyModuleUpdated('kitchen');
}

export async function archiveKitchenItem(id: string): Promise<KitchenItem> {
  return updateKitchenItem(id, { archived: true });
}

export async function restoreKitchenItem(id: string): Promise<KitchenItem> {
  return updateKitchenItem(id, { archived: false });
}

// ---------------------------------------------------------------------------
// Starter Pack Seeder
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Shopping Integration (source: 'kitchen-low-stock' + Duplicate Skip Across Active Lists)
// ---------------------------------------------------------------------------

export async function getActiveShoppingItemKeys(): Promise<Set<string>> {
  const [lists, items] = canSyncWithServer()
    ? await Promise.all([
        fetchCollectionFromPostgresApi('shopping-lists').then((rows) =>
          (rows ?? []).map(mapPgRowToShoppingList),
        ),
        fetchCollectionFromPostgresApi('shopping-items').then((rows) =>
          (rows ?? [])
            .filter((r) => !(r.isWishlist ?? r.is_wishlist))
            .map(mapPgRowToShoppingItem),
        ),
      ])
    : await Promise.all([db.shoppingLists.toArray(), db.shoppingItems.toArray()]);
  const activeListIds = new Set(
    lists.filter((l) => !l.archived && l.status === 'active').map((l) => l.id),
  );
  const keys = new Set<string>();
  for (const item of items) {
    if (item.archived || item.checked) continue;
    if (activeListIds.size === 0 || activeListIds.has(item.listId)) {
      keys.add(normalizeItemNameKey(item.name));
    }
  }
  return keys;
}

export interface AddKitchenToShoppingSummary {
  added: string[];
  skipped: string[];
  listName: string;
}

/**
 * Adds one or more KitchenItems to Shopping via `addToShopping()` with
 * `source: 'kitchen-low-stock'`, skipping any item already unchecked on an
 * active Shopping list.
 */
export async function addKitchenItemsToShopping(
  items: readonly KitchenItem[],
  now: Date = new Date(),
): Promise<AddKitchenToShoppingSummary> {
  const activeKeys = await getActiveShoppingItemKeys();
  const added: string[] = [];
  const skipped: string[] = [];
  let listName = 'Quick list';

  for (const item of items) {
    const key = normalizeItemNameKey(item.name);
    if (activeKeys.has(key)) {
      skipped.push(item.name);
      continue;
    }

    const statusInfo = computeKitchenStatus(item, now);
    const { unit, customUnit } = mapKitchenUnitToShopping(item.unit);
    const shoppingCategory = mapKitchenCategoryToShopping(item.category);
    const qty = item.typicalPurchaseQuantity > 0 ? item.typicalPurchaseQuantity : 1;

    const res = await addToShopping({
      name: item.name,
      quantity: qty,
      unit,
      customUnit,
      category: shoppingCategory,
      estimatedPrice: item.lastPrice,
      priority: statusInfo.status === 'Out' || statusInfo.status === 'Expired' ? 'urgent' : 'normal',
      brandPreference: item.brand,
      notes: item.preferredShop
        ? `Kitchen (${statusInfo.status}) · ${item.preferredShop}`
        : `Kitchen (${statusInfo.status})`,
      source: 'kitchen-low-stock',
      mergeDuplicate: false,
      tags: item.tags,
    });

    if (res.listName) listName = res.listName;
    activeKeys.add(key);
    added.push(item.name);
  }

  return { added, skipped, listName };
}

export async function addMissingRecipeIngredientsToShopping(
  check: RecipeCheckResult,
): Promise<AddKitchenToShoppingSummary> {
  const activeKeys = await getActiveShoppingItemKeys();
  const added: string[] = [];
  const skipped: string[] = [];
  let listName = 'Quick list';

  const missing = check.ingredients.filter((i) => i.state !== 'have');
  for (const ing of missing) {
    const targetName = ing.matchedItem?.name ?? ing.ingredientName;
    const key = normalizeItemNameKey(targetName);
    if (activeKeys.has(key)) {
      skipped.push(targetName);
      continue;
    }

    const qty = ing.matchedItem
      ? ing.matchedItem.typicalPurchaseQuantity
      : ing.shortfallQuantity > 0
        ? ing.shortfallQuantity
        : ing.requiredQuantity;
    const unitRaw = ing.matchedItem ? ing.matchedItem.unit : ing.requiredUnit;
    const { unit, customUnit } = mapKitchenUnitToShopping(unitRaw);
    const category = ing.matchedItem
      ? mapKitchenCategoryToShopping(ing.matchedItem.category)
      : 'Grocery';

    const res = await addToShopping({
      name: targetName,
      quantity: qty,
      unit,
      customUnit,
      category,
      estimatedPrice: ing.matchedItem?.lastPrice,
      priority: 'normal',
      notes: `For recipe: ${check.recipe.name}`,
      source: 'kitchen-low-stock',
      mergeDuplicate: false,
    });

    if (res.listName) listName = res.listName;
    activeKeys.add(key);
    added.push(targetName);
  }

  return { added, skipped, listName };
}

// ---------------------------------------------------------------------------
// Bulk Restock Flow After Completed Shopping Trip
// ---------------------------------------------------------------------------

export interface PendingRestockMatch {
  kitchenItem: KitchenItem;
  tripItem: CompletedTripItem;
  suggestedQuantity: number;
  paidPrice?: number;
}

export interface PendingRestockTrip {
  trip: ShoppingTrip;
  matches: PendingRestockMatch[];
}

async function getRestockedTripIds(): Promise<string[]> {
  if (canSyncWithServer()) {
    const meta = await fetchModuleMetaState<KitchenMetaState>(KITCHEN_META_SLUG).catch(() => null);
    if (Array.isArray(meta?.restockedTripIds)) {
      return meta.restockedTripIds;
    }
  }
  return getSetting<string[]>(RESTOCKED_TRIP_IDS_KEY, []);
}

export async function getPendingRestockTrips(): Promise<PendingRestockTrip[]> {
  const [trips, allKitchenItems, restockedIds] = canSyncWithServer()
    ? await Promise.all([
        fetchCollectionFromPostgresApi('shopping-trips').then((rows) =>
          (rows ?? [])
            .map(mapPgRowToShoppingTrip)
            .sort((a, b) => b.completedAt.localeCompare(a.completedAt)),
        ),
        listKitchenItemsSource(),
        getRestockedTripIds(),
      ])
    : await Promise.all([
        db.shoppingTrips.orderBy('completedAt').reverse().toArray(),
        db.kitchenItems.filter((i) => !i.archived).toArray(),
        getSetting<string[]>(RESTOCKED_TRIP_IDS_KEY, []),
      ]);
  const kitchenItems = allKitchenItems.filter((i) => !i.archived);

  const handled = new Set(Array.isArray(restockedIds) ? restockedIds : []);
  const byKey = new Map(kitchenItems.map((k) => [normalizeKitchenKey(k.name), k]));

  const pending: PendingRestockTrip[] = [];
  for (const trip of trips.slice(0, 10)) {
    if (handled.has(trip.id)) continue;
    const matches: PendingRestockMatch[] = [];
    const seenKitchenIds = new Set<string>();

    for (const ti of trip.items) {
      const key = normalizeKitchenKey(ti.name);
      const matched =
        byKey.get(key) ??
        kitchenItems.find((k) => {
          const kKey = normalizeKitchenKey(k.name);
          return kKey === key || (kKey.length >= 4 && key.includes(kKey)) || (key.length >= 4 && kKey.includes(key));
        });
      if (!matched || seenKitchenIds.has(matched.id)) continue;
      seenKitchenIds.add(matched.id);
      matches.push({
        kitchenItem: matched,
        tripItem: ti,
        suggestedQuantity: ti.quantity > 0 ? ti.quantity : matched.typicalPurchaseQuantity,
        paidPrice: ti.lineTotal > 0 ? ti.lineTotal : ti.actualPrice > 0 ? ti.actualPrice : undefined,
      });
    }

    if (matches.length > 0) {
      pending.push({ trip, matches });
    }
  }

  return pending;
}

export async function markTripRestockHandled(tripId: string): Promise<void> {
  const existing = await getRestockedTripIds();
  const next = Array.from(new Set([...(Array.isArray(existing) ? existing : []), tripId])).slice(-50);
  if (canSyncWithServer()) {
    await patchModuleMetaState<KitchenMetaState>(KITCHEN_META_SLUG, { restockedTripIds: next });
  }
  await setSetting(RESTOCKED_TRIP_IDS_KEY, next).catch(() => {});
  notifyModuleUpdated('kitchen');
}

export async function applyBulkRestockFromTrip(
  tripId: string,
  selections: { itemId: string; quantity: number; price?: number }[],
): Promise<number> {
  let count = 0;
  for (const sel of selections) {
    if (!Number.isFinite(sel.quantity) || sel.quantity <= 0) continue;
    await adjustKitchenQuantity(sel.itemId, sel.quantity, 'purchased', {
      price: sel.price,
      note: 'Restocked from Shopping trip',
    });
    count += 1;
  }
  await markTripRestockHandled(tripId);
  return count;
}

// ---------------------------------------------------------------------------
// LPG Cylinder Tracker CRUD
// ---------------------------------------------------------------------------

export async function createLpgEntry(draft: LpgEntryDraft): Promise<LpgCylinderEntry> {
  const parsed = lpgEntryDraftSchema.parse(draft);
  const now = new Date().toISOString();
  const entry: LpgCylinderEntry = {
    id: newId('klpg'),
    changedDate: parsed.changedDate,
    price: parsed.price,
    provider: parsed.provider || undefined,
    cylinderWeightKg: parsed.cylinderWeightKg,
    notes: parsed.notes || undefined,
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  await syncLpgEntryToPostgres(entry);
  await db.kitchenLpgEntries.put(entry);
  notifyModuleUpdated('kitchen');
  return entry;
}

export async function archiveLpgEntry(id: string): Promise<void> {
  const row = canSyncWithServer()
    ? (await listKitchenLpgSource()).find((e) => e.id === id)
    : await db.kitchenLpgEntries.get(id);
  if (!row) return;
  const updated = { ...row, archived: true, updatedAt: new Date().toISOString() };
  await syncLpgEntryToPostgres(updated);
  await db.kitchenLpgEntries.put(updated);
  notifyModuleUpdated('kitchen');
}

export async function restoreLpgEntry(id: string): Promise<void> {
  const row = canSyncWithServer()
    ? (await listKitchenLpgSource()).find((e) => e.id === id)
    : await db.kitchenLpgEntries.get(id);
  if (!row) return;
  const updated = { ...row, archived: false, updatedAt: new Date().toISOString() };
  await syncLpgEntryToPostgres(updated);
  await db.kitchenLpgEntries.put(updated);
  notifyModuleUpdated('kitchen');
}

// ---------------------------------------------------------------------------
// Recipes CRUD
// ---------------------------------------------------------------------------

export async function createKitchenRecipe(draft: KitchenRecipeDraft): Promise<KitchenRecipe> {
  const parsed = kitchenRecipeDraftSchema.parse(draft);
  const now = new Date().toISOString();
  const recipe: KitchenRecipe = {
    id: newId('krec'),
    name: parsed.name,
    servings: parsed.servings,
    ingredients: parsed.ingredients,
    notes: parsed.notes || undefined,
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  await syncKitchenRecipeToPostgres(recipe);
  await db.kitchenRecipes.put(recipe);
  notifyModuleUpdated('kitchen');
  return recipe;
}

export async function updateKitchenRecipe(
  id: string,
  draft: KitchenRecipeDraft,
): Promise<KitchenRecipe> {
  const existing = canSyncWithServer()
    ? (await listKitchenRecipesSource()).find((r) => r.id === id)
    : await db.kitchenRecipes.get(id);
  if (!existing) throw new Error('Recipe not found.');
  const parsed = kitchenRecipeDraftSchema.parse(draft);
  const updated: KitchenRecipe = {
    ...existing,
    name: parsed.name,
    servings: parsed.servings,
    ingredients: parsed.ingredients,
    notes: parsed.notes || undefined,
    tags: normalizeTags(parsed.tags),
    updatedAt: new Date().toISOString(),
  };
  await syncKitchenRecipeToPostgres(updated);
  await db.kitchenRecipes.put(updated);
  notifyModuleUpdated('kitchen');
  return updated;
}

export async function archiveKitchenRecipe(id: string): Promise<void> {
  const row = canSyncWithServer()
    ? (await listKitchenRecipesSource()).find((r) => r.id === id)
    : await db.kitchenRecipes.get(id);
  if (!row) return;
  const updated = { ...row, archived: true, updatedAt: new Date().toISOString() };
  await syncKitchenRecipeToPostgres(updated);
  await db.kitchenRecipes.put(updated);
  notifyModuleUpdated('kitchen');
}

export async function restoreKitchenRecipe(id: string): Promise<void> {
  const row = canSyncWithServer()
    ? (await listKitchenRecipesSource()).find((r) => r.id === id)
    : await db.kitchenRecipes.get(id);
  if (!row) return;
  const updated = { ...row, archived: false, updatedAt: new Date().toISOString() };
  await syncKitchenRecipeToPostgres(updated);
  await db.kitchenRecipes.put(updated);
  notifyModuleUpdated('kitchen');
}

// ---------------------------------------------------------------------------
// Versioned JSON & CSV Export / Import
// ---------------------------------------------------------------------------

export async function exportKitchenJson(): Promise<string> {
  const [items, logs, lpgEntries, recipes, categories] = await Promise.all([
    listKitchenItemsSource(),
    listKitchenLogsSource(),
    listKitchenLpgSource(),
    listKitchenRecipesSource(),
    getKitchenCategories(),
  ]);
  return serializeKitchenJson({ items, logs, lpgEntries, recipes, categories });
}

export async function importKitchenJson(rawJson: string): Promise<{
  items: number;
  logs: number;
  lpgEntries: number;
  recipes: number;
}> {
  const parsed = parseKitchenJson(rawJson);

  for (const item of parsed.items) await syncKitchenItemToPostgres(item);
  for (const log of parsed.logs) await syncKitchenLogToPostgres(log);
  for (const entry of parsed.lpgEntries) await syncLpgEntryToPostgres(entry);
  for (const recipe of parsed.recipes) await syncKitchenRecipeToPostgres(recipe);

  await db.transaction(
    'rw',
    [db.kitchenItems, db.kitchenLogs, db.kitchenLpgEntries, db.kitchenRecipes],
    async () => {
      if (parsed.items.length) await db.kitchenItems.bulkPut(parsed.items);
      if (parsed.logs.length) await db.kitchenLogs.bulkPut(parsed.logs);
      if (parsed.lpgEntries.length) await db.kitchenLpgEntries.bulkPut(parsed.lpgEntries);
      if (parsed.recipes.length) await db.kitchenRecipes.bulkPut(parsed.recipes);
    },
  );

  if (parsed.categories?.length) {
    const current = await getKitchenCategories();
    const mergedCats = Array.from(new Set([...current, ...parsed.categories]));
    if (canSyncWithServer()) {
      await patchModuleMetaState<KitchenMetaState>(KITCHEN_META_SLUG, { categories: mergedCats });
    }
    await setSetting(KITCHEN_CATEGORIES_KEY, mergedCats).catch(() => {});
  }
  notifyModuleUpdated('kitchen');

  return {
    items: parsed.items.length,
    logs: parsed.logs.length,
    lpgEntries: parsed.lpgEntries.length,
    recipes: parsed.recipes.length,
  };
}

export async function exportKitchenCsv(): Promise<string> {
  const items = await listKitchenItemsSource();
  return exportKitchenItemsToCsv(items);
}

export async function importKitchenCsv(rawCsv: string): Promise<{ added: number; updated: number }> {
  const parsedRows = parseKitchenItemsFromCsv(rawCsv);
  const existing = (await listKitchenItemsSource()).filter((i) => !i.archived);
  const byKey = new Map(existing.map((i) => [normalizeKitchenKey(i.name), i]));

  let added = 0;
  let updated = 0;

  for (const row of parsedRows) {
    const match = byKey.get(normalizeKitchenKey(row.name));
    if (match) {
      await updateKitchenItem(
        match.id,
        {
          category: row.category,
          unit: row.unit,
          currentQuantity: row.currentQuantity,
          minimumQuantity: row.minimumQuantity,
          typicalPurchaseQuantity: row.typicalPurchaseQuantity,
          storageLocation: row.storageLocation,
          brand: row.brand,
          preferredShop: row.preferredShop,
          lastPrice: row.lastPrice,
          expiryDate: row.expiryDate,
          openedOn: row.openedOn,
          perishable: row.perishable,
          condition: row.condition,
          warrantyExpiry: row.warrantyExpiry,
          notes: row.notes,
        },
        { reason: 'corrected', note: 'Updated via CSV import' },
      );
      updated += 1;
    } else {
      await createKitchenItem({
        type: row.type,
        name: row.name,
        category: row.category,
        unit: row.unit,
        currentQuantity: row.currentQuantity,
        minimumQuantity: row.minimumQuantity,
        typicalPurchaseQuantity: row.typicalPurchaseQuantity,
        storageLocation: row.storageLocation,
        brand: row.brand ?? '',
        preferredShop: row.preferredShop ?? '',
        lastPrice: row.lastPrice,
        expiryDate: row.expiryDate ?? '',
        openedOn: row.openedOn ?? '',
        perishable: row.perishable,
        condition: row.condition,
        warrantyExpiry: row.warrantyExpiry ?? '',
        notes: row.notes ?? '',
      });
      added += 1;
    }
  }

  return { added, updated };
}
