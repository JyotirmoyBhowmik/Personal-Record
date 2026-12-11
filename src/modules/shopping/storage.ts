import { db, getSetting, setSetting } from '../../lib/db';
import {
  canSyncWithServer,
  fetchCollectionFromPostgresApi,
  fetchModuleMetaState,
  notifyModuleUpdated,
  patchModuleMetaState,
} from '../../lib/postgres-sync-helper';
import { recordRecentRecord } from '../../core/moduleRegistry';
import {
  buildCompletedTripRecord,
  exportShoppingAsCsv,
  exportShoppingAsJson,
  learnCatalogueFromItems,
  normalizeItemNameKey,
  parseShoppingCsvImport,
  parseShoppingJsonImport,
} from './engine';
import {
  deleteCatalogueItemFromPostgres,
  deleteShoppingItemFromPostgres,
  mapPgRowToCatalogueItem,
  mapPgRowToShoppingItem,
  mapPgRowToShoppingList,
  mapPgRowToShoppingTrip,
  mapPgRowToWishlistItem,
  syncCatalogueItemToPostgres,
  syncShoppingItemToPostgres,
  syncShoppingListToPostgres,
  syncShoppingTripToPostgres,
  syncWishlistItemToPostgres,
} from './postgresSync';
import {
  DEFAULT_SHOPPING_CATEGORIES,
  QUICK_LIST_ID,
  SHOPPING_TEMPLATES,
  shoppingItemDraftSchema,
  shoppingListDraftSchema,
  wishlistItemDraftSchema,
  type CatalogueItem,
  type ShoppingItem,
  type ShoppingItemDraft,
  type ShoppingList,
  type ShoppingListDraft,
  type ShoppingTrip,
  type WishlistItem,
  type WishlistItemDraft,
} from './types';

const CATEGORIES_KEY = 'shoppingCategories';
const AISLE_ORDER_KEY = 'shoppingAisleOrder';
const SHOPPING_META_SLUG = 'shopping-meta';

interface ShoppingMetaState extends Record<string, unknown> {
  categories?: string[];
  aisleOrder?: string[];
}

async function listShoppingListsSource(): Promise<ShoppingList[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('shopping-lists');
    return rows ? rows.map(mapPgRowToShoppingList) : [];
  }
  return db.shoppingLists.toArray();
}

async function listShoppingItemsSource(): Promise<ShoppingItem[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('shopping-items');
    return (rows ?? [])
      .filter((r) => !(r.isWishlist ?? r.is_wishlist))
      .map(mapPgRowToShoppingItem);
  }
  return db.shoppingItems.toArray();
}

async function listShoppingWishlistSource(): Promise<WishlistItem[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('shopping-items');
    return (rows ?? [])
      .filter((r) => Boolean(r.isWishlist ?? r.is_wishlist))
      .map(mapPgRowToWishlistItem);
  }
  return db.shoppingWishlist.toArray();
}

async function listShoppingCatalogueSource(): Promise<CatalogueItem[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('shopping-catalogue');
    return rows ? rows.map(mapPgRowToCatalogueItem) : [];
  }
  return db.shoppingCatalogue.toArray();
}

async function listShoppingTripsSource(): Promise<ShoppingTrip[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('shopping-trips');
    return (rows ?? [])
      .map(mapPgRowToShoppingTrip)
      .sort((a, b) => b.completedAt.localeCompare(a.completedAt));
  }
  return db.shoppingTrips.orderBy('completedAt').reverse().toArray();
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

async function trackShoppingRecent(recordId: string, title: string, subtitle?: string) {
  try {
    await recordRecentRecord({
      moduleId: 'shopping',
      recordId,
      title,
      subtitle,
      route: `/personal/shopping?record=${encodeURIComponent(recordId)}`,
    });
  } catch {
    // Non-blocking
  }
}

// ---------------------------------------------------------------------------
// Quick List Guarantee
// ---------------------------------------------------------------------------

export async function ensureQuickList(): Promise<ShoppingList> {
  const existing = canSyncWithServer()
    ? (await listShoppingListsSource()).find((l) => l.id === QUICK_LIST_ID)
    : await db.shoppingLists.get(QUICK_LIST_ID);
  if (existing) {
    if (existing.archived || existing.status !== 'active') {
      const restored: ShoppingList = {
        ...existing,
        archived: false,
        status: 'active',
        isQuickList: true,
        updatedAt: new Date().toISOString(),
      };
      await syncShoppingListToPostgres(restored);
      await db.shoppingLists.put(restored);
      notifyModuleUpdated('shopping');
      return restored;
    }
    return existing;
  }

  const now = new Date().toISOString();
  const quick: ShoppingList = {
    id: QUICK_LIST_ID,
    name: 'Quick list',
    store: '',
    color: 'emerald',
    status: 'active',
    isQuickList: true,
    notes: 'Always-ready list for fast everyday adds and cross-module items.',
    tags: [],
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  await syncShoppingListToPostgres(quick);
  await db.shoppingLists.put(quick);
  notifyModuleUpdated('shopping');
  return quick;
}

// ---------------------------------------------------------------------------
// User-Editable Categories & Store Aisle Order
// ---------------------------------------------------------------------------

export async function getShoppingCategories(): Promise<string[]> {
  let saved: string[] | undefined;
  if (canSyncWithServer()) {
    const meta = await fetchModuleMetaState<ShoppingMetaState>(SHOPPING_META_SLUG).catch(() => null);
    if (Array.isArray(meta?.categories)) {
      saved = meta.categories;
      await setSetting(CATEGORIES_KEY, saved).catch(() => {});
    }
  }
  if (!saved) {
    saved = await getSetting<string[]>(CATEGORIES_KEY, [...DEFAULT_SHOPPING_CATEGORIES]);
  }
  return Array.from(new Set([...DEFAULT_SHOPPING_CATEGORIES, ...(Array.isArray(saved) ? saved : [])]));
}

export async function addShoppingCategory(name: string): Promise<string[]> {
  const clean = name.trim();
  if (!clean) return getShoppingCategories();
  const current = await getShoppingCategories();
  if (current.some((c) => c.toLowerCase() === clean.toLowerCase())) return current;
  const next = [...current, clean];
  const currentOrder = await getAisleOrder();
  const nextOrder = currentOrder.some((c) => c.toLowerCase() === clean.toLowerCase())
    ? currentOrder
    : [...currentOrder, clean];
  if (canSyncWithServer()) {
    await patchModuleMetaState<ShoppingMetaState>(SHOPPING_META_SLUG, {
      categories: next,
      aisleOrder: nextOrder,
    });
  }
  await setSetting(CATEGORIES_KEY, next).catch(() => {});
  await setSetting(AISLE_ORDER_KEY, nextOrder).catch(() => {});
  return next;
}

export async function getAisleOrder(): Promise<string[]> {
  const cats = await getShoppingCategories();
  let saved: string[] | undefined;
  if (canSyncWithServer()) {
    const meta = await fetchModuleMetaState<ShoppingMetaState>(SHOPPING_META_SLUG).catch(() => null);
    if (Array.isArray(meta?.aisleOrder)) {
      saved = meta.aisleOrder;
      await setSetting(AISLE_ORDER_KEY, saved).catch(() => {});
    }
  }
  if (!saved) {
    saved = await getSetting<string[]>(AISLE_ORDER_KEY, [...DEFAULT_SHOPPING_CATEGORIES]);
  }
  const validSaved = Array.isArray(saved) ? saved : [...DEFAULT_SHOPPING_CATEGORIES];
  return Array.from(new Set([...validSaved, ...cats]));
}

export async function saveAisleOrder(order: string[]): Promise<void> {
  if (canSyncWithServer()) {
    await patchModuleMetaState<ShoppingMetaState>(SHOPPING_META_SLUG, { aisleOrder: order });
  }
  await setSetting(AISLE_ORDER_KEY, order).catch(() => {});
}

// ---------------------------------------------------------------------------
// Shopping Lists CRUD + Templates + Clone Last Completed
// ---------------------------------------------------------------------------

export async function createShoppingList(draft: ShoppingListDraft): Promise<ShoppingList> {
  const parsed = shoppingListDraftSchema.parse(draft);
  const now = new Date().toISOString();
  const list: ShoppingList = {
    id: newId('list'),
    name: parsed.name,
    store: parsed.store || undefined,
    plannedDate: parsed.plannedDate || undefined,
    color: parsed.color,
    status: parsed.status,
    budget: parsed.budget,
    notes: parsed.notes || undefined,
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  await syncShoppingListToPostgres(list);
  await db.shoppingLists.put(list);
  await trackShoppingRecent(list.id, list.name, list.store || 'Shopping list');
  notifyModuleUpdated('shopping');
  return list;
}

export async function updateShoppingList(
  id: string,
  patch: Partial<ShoppingListDraft> & { archived?: boolean },
): Promise<ShoppingList> {
  const existing = canSyncWithServer()
    ? (await listShoppingListsSource()).find((l) => l.id === id)
    : await db.shoppingLists.get(id);
  if (!existing) throw new Error('Shopping list not found.');

  const merged: ShoppingList = {
    ...existing,
    ...patch,
    id: existing.id,
    isQuickList: existing.isQuickList,
    // Quick list cannot be archived or renamed away from active
    archived: existing.isQuickList ? false : (patch.archived ?? existing.archived),
    status: existing.isQuickList ? 'active' : (patch.status ?? existing.status),
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
    updatedAt: new Date().toISOString(),
  };

  await syncShoppingListToPostgres(merged);
  await db.shoppingLists.put(merged);
  notifyModuleUpdated('shopping');
  return merged;
}

export async function archiveShoppingList(id: string): Promise<ShoppingList> {
  if (id === QUICK_LIST_ID) {
    throw new Error('Quick list cannot be archived.');
  }
  return updateShoppingList(id, { archived: true, status: 'archived' });
}

export async function restoreShoppingList(id: string): Promise<ShoppingList> {
  return updateShoppingList(id, { archived: false, status: 'active' });
}

export async function createListFromTemplate(templateId: string): Promise<ShoppingList> {
  const tpl = SHOPPING_TEMPLATES.find((t) => t.id === templateId);
  if (!tpl) throw new Error('Template not found.');

  const list = await createShoppingList({
    name: tpl.name,
    store: tpl.store,
    budget: tpl.budget,
    color: tpl.color,
    notes: tpl.description,
  });

  const catalogue = await listShoppingCatalogueSource();
  const catByKey = new Map(catalogue.map((c) => [c.nameKey, c]));

  for (const item of tpl.items) {
    const known = catByKey.get(normalizeItemNameKey(item.name));
    await createShoppingItem({
      listId: list.id,
      name: item.name,
      quantity: item.quantity,
      unit: known?.usualUnit ?? item.unit,
      customUnit: known?.customUnit,
      category: known?.category ?? item.category,
      estimatedPrice: known?.lastPrice ?? item.estimatedPrice,
      priority: item.priority ?? 'normal',
      brandPreference: item.brandPreference ?? '',
      source: 'manual',
    });
  }

  return list;
}

export async function createListFromLastCompleted(): Promise<ShoppingList> {
  const trips = await listShoppingTripsSource();
  const lastTrip = trips[0];
  if (!lastTrip) {
    throw new Error('No completed trips yet. Complete a list first to repeat it.');
  }

  const list = await createShoppingList({
    name: `${lastTrip.listName} (Repeat)`,
    store: lastTrip.store ?? '',
    budget: lastTrip.budget,
    color: 'teal',
    notes: `Created from completed trip on ${lastTrip.completedAt.slice(0, 10)}.`,
  });

  const catalogue = await listShoppingCatalogueSource();
  const catByKey = new Map(catalogue.map((c) => [c.nameKey, c]));

  for (const item of lastTrip.items) {
    const known = catByKey.get(normalizeItemNameKey(item.name));
    await createShoppingItem({
      listId: list.id,
      name: item.name,
      quantity: item.quantity,
      unit: known?.usualUnit ?? 'pcs',
      customUnit: known?.customUnit,
      category: item.category,
      estimatedPrice: known?.lastPrice ?? item.actualPrice ?? item.estimatedPrice,
      priority: 'normal',
      source: 'manual',
    });
  }

  return list;
}

// ---------------------------------------------------------------------------
// Shopping Items CRUD + Bulk Actions
// ---------------------------------------------------------------------------

export async function createShoppingItem(draft: ShoppingItemDraft): Promise<ShoppingItem> {
  const parsed = shoppingItemDraftSchema.parse(draft);
  const now = new Date().toISOString();

  // Remember item unit/category/price in catalogue gently (without incrementing timesBought until bought)
  const item: ShoppingItem = {
    id: newId('item'),
    listId: parsed.listId,
    name: parsed.name,
    quantity: parsed.quantity,
    unit: parsed.unit,
    customUnit: parsed.unit === 'custom' ? parsed.customUnit : undefined,
    category: parsed.category,
    estimatedPrice: parsed.estimatedPrice,
    actualPrice: parsed.actualPrice,
    priority: parsed.priority,
    brandPreference: parsed.brandPreference || undefined,
    checked: parsed.checked ?? false,
    boughtAt: parsed.checked ? (parsed.boughtAt ?? now) : null,
    notes: parsed.notes || undefined,
    source: parsed.source,
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };

  await syncShoppingItemToPostgres(item);
  await db.shoppingItems.put(item);
  await addShoppingCategory(item.category);
  await db.shoppingLists.update(item.listId, { updatedAt: now }).catch(() => {});
  await trackShoppingRecent(item.id, item.name, `${item.quantity} ${item.unit} · ${item.category}`);
  notifyModuleUpdated('shopping');
  return item;
}

export async function updateShoppingItem(
  id: string,
  patch: Partial<ShoppingItemDraft> & { archived?: boolean },
): Promise<ShoppingItem> {
  const existing = canSyncWithServer()
    ? (await listShoppingItemsSource()).find((i) => i.id === id)
    : await db.shoppingItems.get(id);
  if (!existing) throw new Error('Shopping item not found.');

  const now = new Date().toISOString();
  const nextChecked = patch.checked !== undefined ? patch.checked : existing.checked;
  const nextBoughtAt =
    patch.checked !== undefined
      ? patch.checked
        ? now
        : null
      : existing.boughtAt;

  const merged: ShoppingItem = {
    ...existing,
    ...patch,
    id: existing.id,
    checked: nextChecked,
    boughtAt: nextBoughtAt,
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
    archived: patch.archived ?? existing.archived,
    updatedAt: now,
  };

  if (patch.name !== undefined || patch.quantity !== undefined) {
    shoppingItemDraftSchema.parse({
      listId: merged.listId,
      name: merged.name,
      quantity: merged.quantity,
      unit: merged.unit,
      customUnit: merged.customUnit ?? '',
      category: merged.category,
      estimatedPrice: merged.estimatedPrice,
      actualPrice: merged.actualPrice,
      priority: merged.priority,
      brandPreference: merged.brandPreference ?? '',
      checked: merged.checked,
      boughtAt: merged.boughtAt,
      notes: merged.notes ?? '',
      source: merged.source,
      tags: merged.tags,
    });
  }

  await syncShoppingItemToPostgres(merged);
  await db.shoppingItems.put(merged);
  if (patch.category) await addShoppingCategory(patch.category);
  await db.shoppingLists.update(merged.listId, { updatedAt: now }).catch(() => {});
  notifyModuleUpdated('shopping');
  return merged;
}

export async function archiveShoppingItem(id: string): Promise<ShoppingItem> {
  return updateShoppingItem(id, { archived: true });
}

export async function restoreShoppingItem(id: string): Promise<ShoppingItem> {
  return updateShoppingItem(id, { archived: false });
}

export async function permanentlyDeleteShoppingItem(id: string): Promise<void> {
  await deleteShoppingItemFromPostgres(id);
  await db.shoppingItems.delete(id);
  notifyModuleUpdated('shopping');
}

export async function bulkCheckAllItems(listId: string, checked: boolean): Promise<number> {
  const now = new Date().toISOString();
  const items = canSyncWithServer()
    ? (await listShoppingItemsSource()).filter(
        (i) => i.listId === listId && !i.archived && i.checked !== checked,
      )
    : await db.shoppingItems
        .where('listId')
        .equals(listId)
        .filter((i) => !i.archived && i.checked !== checked)
        .toArray();
  if (!items.length) return 0;

  const updated = items.map((i) => ({
    ...i,
    checked,
    boughtAt: checked ? now : null,
    updatedAt: now,
  }));
  for (const row of updated) await syncShoppingItemToPostgres(row);
  await db.shoppingItems.bulkPut(updated);
  notifyModuleUpdated('shopping');
  return items.length;
}

export async function bulkArchiveCheckedItems(listId: string): Promise<ShoppingItem[]> {
  const now = new Date().toISOString();
  const checkedItems = canSyncWithServer()
    ? (await listShoppingItemsSource()).filter(
        (i) => i.listId === listId && !i.archived && i.checked,
      )
    : await db.shoppingItems
        .where('listId')
        .equals(listId)
        .filter((i) => !i.archived && i.checked)
        .toArray();
  if (!checkedItems.length) return [];

  const updated = checkedItems.map((i) => ({ ...i, archived: true, updatedAt: now }));
  for (const row of updated) await syncShoppingItemToPostgres(row);
  await db.shoppingItems.bulkPut(updated);
  notifyModuleUpdated('shopping');
  return checkedItems;
}

export async function bulkRestoreItems(itemIds: string[]): Promise<void> {
  const now = new Date().toISOString();
  const idSet = new Set(itemIds);
  const rows = canSyncWithServer()
    ? (await listShoppingItemsSource()).filter((i) => idSet.has(i.id))
    : (await db.shoppingItems.bulkGet(itemIds)).filter((x): x is ShoppingItem => Boolean(x));
  const restored = rows.map((i) => ({ ...i, archived: false, updatedAt: now }));
  for (const row of restored) await syncShoppingItemToPostgres(row);
  await db.shoppingItems.bulkPut(restored);
  notifyModuleUpdated('shopping');
}

export async function moveItemsToList(itemIds: string[], targetListId: string): Promise<number> {
  const now = new Date().toISOString();
  const idSet = new Set(itemIds);
  const rows = canSyncWithServer()
    ? (await listShoppingItemsSource()).filter((i) => idSet.has(i.id))
    : (await db.shoppingItems.bulkGet(itemIds)).filter((x): x is ShoppingItem => Boolean(x));
  if (!rows.length) return 0;
  const moved = rows.map((i) => ({ ...i, listId: targetListId, updatedAt: now }));
  for (const row of moved) await syncShoppingItemToPostgres(row);
  await db.shoppingItems.bulkPut(moved);
  await db.shoppingLists.update(targetListId, { updatedAt: now }).catch(() => {});
  notifyModuleUpdated('shopping');
  return rows.length;
}

// ---------------------------------------------------------------------------
// Complete a List -> Save Actual Prices, Update Catalogue, Store Trip History
// ---------------------------------------------------------------------------

export interface CompleteListItemUpdate {
  id: string;
  checked: boolean;
  actualPrice?: number;
}

export async function completeShoppingList(
  listId: string,
  itemUpdates: CompleteListItemUpdate[],
  options?: { markAllAsBought?: boolean; keepQuickListActive?: boolean },
): Promise<{ trip: ShoppingTrip; updatedCatalogueCount: number }> {
  const list = canSyncWithServer()
    ? (await listShoppingListsSource()).find((l) => l.id === listId)
    : await db.shoppingLists.get(listId);
  if (!list) throw new Error('Shopping list not found.');

  const now = new Date().toISOString();
  const allListItems = canSyncWithServer()
    ? (await listShoppingItemsSource()).filter((i) => i.listId === listId && !i.archived)
    : await db.shoppingItems
        .where('listId')
        .equals(listId)
        .filter((i) => !i.archived)
        .toArray();

  const updateMap = new Map(itemUpdates.map((u) => [u.id, u]));
  const updatedItems: ShoppingItem[] = allListItems.map((item) => {
    const upd = updateMap.get(item.id);
    const isBought = options?.markAllAsBought ? true : (upd?.checked ?? item.checked);
    const nextActual =
      upd?.actualPrice !== undefined
        ? upd.actualPrice
        : item.actualPrice ?? (isBought ? item.estimatedPrice : undefined);
    return {
      ...item,
      checked: isBought,
      actualPrice: nextActual,
      boughtAt: isBought ? (item.boughtAt ?? now) : null,
      updatedAt: now,
    };
  });

  const boughtItems = updatedItems.filter((i) => i.checked);
  if (boughtItems.length === 0) {
    throw new Error('Select at least one bought item to complete this shopping trip.');
  }

  const existingCatalogue = await listShoppingCatalogueSource();
  const nextCatalogue = learnCatalogueFromItems(existingCatalogue, boughtItems, {
    store: list.store,
    completedAt: now,
  });

  const trip = buildCompletedTripRecord(list, boughtItems, now);

  const finalItems =
    list.isQuickList || options?.keepQuickListActive
      ? updatedItems.map((i) => (i.checked ? { ...i, archived: true } : i))
      : updatedItems;
  const finalList: ShoppingList = {
    ...list,
    status: list.isQuickList || options?.keepQuickListActive ? 'active' : 'done',
    updatedAt: now,
  };

  await syncShoppingListToPostgres(finalList);
  for (const row of finalItems) await syncShoppingItemToPostgres(row);
  for (const cat of nextCatalogue) await syncCatalogueItemToPostgres(cat);
  await syncShoppingTripToPostgres(trip);

  await db.transaction(
    'rw',
    [db.shoppingLists, db.shoppingItems, db.shoppingCatalogue, db.shoppingTrips],
    async () => {
      await db.shoppingItems.bulkPut(finalItems);
      await db.shoppingLists.put(finalList);
      await db.shoppingCatalogue.bulkPut(nextCatalogue);
      await db.shoppingTrips.put(trip);
    },
  );

  await trackShoppingRecent(trip.id, `Completed: ${list.name}`, `₹${Math.round(trip.actualTotal).toLocaleString('en-IN')}`);
  notifyModuleUpdated('shopping');

  return { trip, updatedCatalogueCount: boughtItems.length };
}

// ---------------------------------------------------------------------------
// Catalogue Management
// ---------------------------------------------------------------------------

export async function deleteCatalogueEntry(id: string): Promise<void> {
  await deleteCatalogueItemFromPostgres(id);
  await db.shoppingCatalogue.delete(id);
  notifyModuleUpdated('shopping');
}

// ---------------------------------------------------------------------------
// Wishlist CRUD + Move to List
// ---------------------------------------------------------------------------

export async function createWishlistItem(draft: WishlistItemDraft): Promise<WishlistItem> {
  const parsed = wishlistItemDraftSchema.parse(draft);
  const now = new Date().toISOString();
  const item: WishlistItem = {
    id: newId('wish'),
    name: parsed.name,
    category: parsed.category,
    targetPrice: parsed.targetPrice,
    currentPrice: parsed.currentPrice,
    link: parsed.link || undefined,
    brandPreference: parsed.brandPreference || undefined,
    notes: parsed.notes || undefined,
    source: parsed.source,
    priceHistory:
      parsed.currentPrice !== undefined
        ? [{ date: now, price: parsed.currentPrice }]
        : [],
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  await syncWishlistItemToPostgres(item);
  await db.shoppingWishlist.put(item);
  await trackShoppingRecent(item.id, item.name, 'Shopping Wishlist');
  notifyModuleUpdated('shopping');
  return item;
}

export async function updateWishlistItem(
  id: string,
  patch: Partial<WishlistItemDraft> & { archived?: boolean },
): Promise<WishlistItem> {
  const existing = canSyncWithServer()
    ? (await listShoppingWishlistSource()).find((w) => w.id === id)
    : await db.shoppingWishlist.get(id);
  if (!existing) throw new Error('Wishlist item not found.');
  const now = new Date().toISOString();

  const nextHistory = [...existing.priceHistory];
  if (
    patch.currentPrice !== undefined &&
    Number.isFinite(patch.currentPrice) &&
    patch.currentPrice !== existing.currentPrice
  ) {
    nextHistory.push({ date: now, price: patch.currentPrice });
  }

  const merged: WishlistItem = {
    ...existing,
    ...patch,
    id: existing.id,
    priceHistory: nextHistory.slice(-25),
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
    archived: patch.archived ?? existing.archived,
    updatedAt: now,
  };
  await syncWishlistItemToPostgres(merged);
  await db.shoppingWishlist.put(merged);
  notifyModuleUpdated('shopping');
  return merged;
}

export async function moveWishlistItemToList(
  wishlistId: string,
  targetListId: string,
): Promise<ShoppingItem> {
  const wish = canSyncWithServer()
    ? (await listShoppingWishlistSource()).find((w) => w.id === wishlistId)
    : await db.shoppingWishlist.get(wishlistId);
  if (!wish) throw new Error('Wishlist item not found.');

  const created = await createShoppingItem({
    listId: targetListId,
    name: wish.name,
    quantity: 1,
    unit: 'pcs',
    category: wish.category,
    estimatedPrice: wish.currentPrice ?? wish.targetPrice,
    priority: 'normal',
    brandPreference: wish.brandPreference ?? '',
    notes: [wish.notes, wish.link ? `Link: ${wish.link}` : ''].filter(Boolean).join(' | '),
    source: wish.source,
    tags: wish.tags,
  });

  await updateWishlistItem(wishlistId, { archived: true });
  return created;
}

// ---------------------------------------------------------------------------
// Export & Import (JSON + CSV)
// ---------------------------------------------------------------------------

export async function exportFullShoppingJson(): Promise<string> {
  const [lists, items, catalogue, trips, wishlist, categories, aisleOrder] = await Promise.all([
    listShoppingListsSource(),
    listShoppingItemsSource(),
    listShoppingCatalogueSource(),
    listShoppingTripsSource(),
    listShoppingWishlistSource(),
    getShoppingCategories(),
    getAisleOrder(),
  ]);

  return exportShoppingAsJson({
    lists,
    items,
    catalogue,
    trips,
    wishlist,
    categories,
    aisleOrder,
  });
}

export async function exportShoppingListCsv(listId?: string): Promise<string> {
  const [lists, allItems] = await Promise.all([
    listShoppingListsSource(),
    listShoppingItemsSource(),
  ]);
  const items = listId ? allItems.filter((i) => i.listId === listId) : allItems;
  const listsById = Object.fromEntries(lists.map((l) => [l.id, l]));
  return exportShoppingAsCsv(items, listsById);
}

export async function importShoppingJson(rawJson: string): Promise<{
  lists: number;
  items: number;
  catalogue: number;
  trips: number;
  wishlist: number;
}> {
  const parsed = parseShoppingJsonImport(rawJson);

  await ensureQuickList();
  for (const list of parsed.lists) await syncShoppingListToPostgres(list);
  for (const item of parsed.items) await syncShoppingItemToPostgres(item);
  for (const cat of parsed.catalogue) await syncCatalogueItemToPostgres(cat);
  for (const trip of parsed.trips) await syncShoppingTripToPostgres(trip);
  for (const wish of parsed.wishlist) await syncWishlistItemToPostgres(wish);

  await db.transaction(
    'rw',
    [db.shoppingLists, db.shoppingItems, db.shoppingCatalogue, db.shoppingTrips, db.shoppingWishlist],
    async () => {
      if (parsed.lists.length) await db.shoppingLists.bulkPut(parsed.lists);
      if (parsed.items.length) await db.shoppingItems.bulkPut(parsed.items);
      if (parsed.catalogue.length) await db.shoppingCatalogue.bulkPut(parsed.catalogue);
      if (parsed.trips.length) await db.shoppingTrips.bulkPut(parsed.trips);
      if (parsed.wishlist.length) await db.shoppingWishlist.bulkPut(parsed.wishlist);
    },
  );

  if (parsed.categories?.length) {
    const existing = await getShoppingCategories();
    const mergedCats = Array.from(new Set([...existing, ...parsed.categories]));
    if (canSyncWithServer()) {
      await patchModuleMetaState<ShoppingMetaState>(SHOPPING_META_SLUG, { categories: mergedCats });
    }
    await setSetting(CATEGORIES_KEY, mergedCats).catch(() => {});
  }
  if (parsed.aisleOrder?.length) {
    await saveAisleOrder(parsed.aisleOrder);
  }
  notifyModuleUpdated('shopping');

  return {
    lists: parsed.lists.length,
    items: parsed.items.length,
    catalogue: parsed.catalogue.length,
    trips: parsed.trips.length,
    wishlist: parsed.wishlist.length,
  };
}

export async function importShoppingCsv(
  csvText: string,
  targetListId: string,
): Promise<number> {
  const drafts = parseShoppingCsvImport(csvText, targetListId);
  let count = 0;
  for (const draft of drafts) {
    await createShoppingItem(draft);
    count += 1;
  }
  return count;
}
