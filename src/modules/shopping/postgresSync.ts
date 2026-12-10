import { db } from '../../lib/db';
import type {
  CatalogueItem,
  CataloguePricePoint,
  CompletedTripItem,
  ShoppingItem,
  ShoppingItemSource,
  ShoppingList,
  ShoppingListColor,
  ShoppingListStatus,
  ShoppingPriority,
  ShoppingTrip,
  ShoppingUnit,
  WishlistItem,
  WishlistPriceLog,
} from './types';

function canSyncWithServer(): boolean {
  return typeof window !== 'undefined' && typeof fetch === 'function';
}

function toIsoTimestamp(val: unknown): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val.toISOString();
  if (typeof val === 'string' && val.trim()) {
    const parsed = new Date(val);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
}

const VALID_COLORS: ShoppingListColor[] = ['emerald', 'blue', 'amber', 'violet', 'rose', 'teal', 'slate'];
const VALID_UNITS: ShoppingUnit[] = ['pcs', 'kg', 'g', 'L', 'ml', 'pack', 'dozen', 'custom'];
const VALID_SOURCES: ShoppingItemSource[] = [
  'manual',
  'kitchen-low-stock',
  'wardrobe-wishlist',
  'home-wishlist',
];

function mapListStatusToPg(status: ShoppingListStatus): 'active' | 'completed' | 'archived' {
  if (status === 'done') return 'completed';
  if (status === 'archived') return 'archived';
  return 'active';
}

function mapPgStatusToListStatus(status: unknown): ShoppingListStatus {
  if (status === 'completed' || status === 'done') return 'done';
  if (status === 'archived') return 'archived';
  return 'active';
}

export function mapShoppingListToPgPayload(list: ShoppingList): Record<string, unknown> {
  return {
    id: list.id,
    name: list.name,
    listType: 'groceries',
    storeName: list.store ?? null,
    budgetAmount: list.budget ?? 0,
    status: mapListStatusToPg(list.status),
    tags: list.tags,
    archivedAt: list.archived ? list.updatedAt : null,
    meta: {
      legacyId: list.id,
      color: list.color,
      plannedDate: list.plannedDate,
      notes: list.notes,
      isQuickList: Boolean(list.isQuickList),
    },
  };
}

export function mapPgRowToShoppingList(row: Record<string, unknown>): ShoppingList {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const rawColor = String(meta.color ?? 'emerald') as ShoppingListColor;
  const budgetNum = Number(row.budgetAmount ?? row.budget_amount ?? 0);

  return {
    id,
    name: String(row.name ?? 'Shopping List'),
    store:
      typeof row.storeName === 'string' && row.storeName
        ? row.storeName
        : typeof row.store_name === 'string' && row.store_name
          ? row.store_name
          : undefined,
    plannedDate: typeof meta.plannedDate === 'string' && meta.plannedDate ? meta.plannedDate : undefined,
    color: VALID_COLORS.includes(rawColor) ? rawColor : 'emerald',
    status: mapPgStatusToListStatus(row.status),
    budget: Number.isFinite(budgetNum) && budgetNum > 0 ? budgetNum : undefined,
    notes: typeof meta.notes === 'string' && meta.notes ? meta.notes : undefined,
    isQuickList: Boolean(meta.isQuickList) || id === 'quick-list',
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archived ?? row.archivedAt ?? row.archived_at),
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
  };
}

export function mapShoppingItemToPgPayload(item: ShoppingItem): Record<string, unknown> {
  return {
    id: item.id,
    listId: item.listId,
    name: item.name,
    category: item.category,
    quantity: item.quantity,
    unit: item.unit,
    estimatedPrice: item.estimatedPrice ?? 0,
    actualPrice: item.actualPrice ?? 0,
    sourceModule: item.source,
    priority: item.priority,
    status: item.checked ? 'checked' : 'pending',
    isWishlist: false,
    tags: item.tags,
    archivedAt: item.archived ? item.updatedAt : null,
    meta: {
      legacyId: item.id,
      legacyListId: item.listId,
      customUnit: item.customUnit,
      brandPreference: item.brandPreference,
      notes: item.notes,
      boughtAt: item.boughtAt ?? null,
    },
  };
}

export function mapPgRowToShoppingItem(row: Record<string, unknown>): ShoppingItem {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const listId =
    typeof meta.legacyListId === 'string' && meta.legacyListId
      ? meta.legacyListId
      : String(row.listId ?? row.list_id ?? 'quick-list');
  const rawUnit = String(row.unit ?? 'pcs') as ShoppingUnit;
  const rawPriority = String(row.priority ?? 'normal');
  const priority: ShoppingPriority =
    rawPriority === 'low' || rawPriority === 'urgent' ? rawPriority : 'normal';
  const rawSource = String(row.sourceModule ?? row.source_module ?? 'manual') as ShoppingItemSource;
  const est = Number(row.estimatedPrice ?? row.estimated_price ?? 0);
  const act = Number(row.actualPrice ?? row.actual_price ?? 0);
  const checked = String(row.status ?? 'pending') === 'checked';

  return {
    id,
    listId,
    name: String(row.name ?? 'Shopping Item'),
    quantity: Number(row.quantity ?? 1) || 1,
    unit: VALID_UNITS.includes(rawUnit) ? rawUnit : 'pcs',
    customUnit: typeof meta.customUnit === 'string' && meta.customUnit ? meta.customUnit : undefined,
    category: String(row.category ?? 'Grocery'),
    estimatedPrice: Number.isFinite(est) && est > 0 ? est : undefined,
    actualPrice: Number.isFinite(act) && act > 0 ? act : undefined,
    priority,
    brandPreference:
      typeof meta.brandPreference === 'string' && meta.brandPreference
        ? meta.brandPreference
        : undefined,
    checked,
    boughtAt: typeof meta.boughtAt === 'string' ? meta.boughtAt : null,
    notes: typeof meta.notes === 'string' && meta.notes ? meta.notes : undefined,
    source: VALID_SOURCES.includes(rawSource) ? rawSource : 'manual',
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archived ?? row.archivedAt ?? row.archived_at),
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
  };
}

export function mapWishlistItemToPgPayload(item: WishlistItem): Record<string, unknown> {
  return {
    id: item.id,
    listId: null,
    name: item.name,
    category: item.category,
    quantity: 1,
    unit: 'pcs',
    estimatedPrice: item.targetPrice ?? 0,
    actualPrice: item.currentPrice ?? 0,
    sourceModule: item.source,
    priority: 'normal',
    status: 'pending',
    isWishlist: true,
    tags: item.tags,
    archivedAt: item.archived ? item.updatedAt : null,
    meta: {
      legacyId: item.id,
      link: item.link,
      brandPreference: item.brandPreference,
      notes: item.notes,
      priceHistory: item.priceHistory,
    },
  };
}

export function mapPgRowToWishlistItem(row: Record<string, unknown>): WishlistItem {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const rawSource = String(row.sourceModule ?? row.source_module ?? 'manual') as ShoppingItemSource;
  const targetNum = Number(row.estimatedPrice ?? row.estimated_price ?? 0);
  const currentNum = Number(row.actualPrice ?? row.actual_price ?? 0);
  const rawHistory = Array.isArray(meta.priceHistory) ? (meta.priceHistory as WishlistPriceLog[]) : [];

  return {
    id,
    name: String(row.name ?? 'Wishlist Item'),
    category: String(row.category ?? 'Other'),
    targetPrice: Number.isFinite(targetNum) && targetNum > 0 ? targetNum : undefined,
    currentPrice: Number.isFinite(currentNum) && currentNum > 0 ? currentNum : undefined,
    link: typeof meta.link === 'string' && meta.link ? meta.link : undefined,
    brandPreference:
      typeof meta.brandPreference === 'string' && meta.brandPreference
        ? meta.brandPreference
        : undefined,
    notes: typeof meta.notes === 'string' && meta.notes ? meta.notes : undefined,
    source: VALID_SOURCES.includes(rawSource) ? rawSource : 'manual',
    priceHistory: rawHistory,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archived ?? row.archivedAt ?? row.archived_at),
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
  };
}

export function mapCatalogueItemToPgPayload(item: CatalogueItem): Record<string, unknown> {
  return {
    id: item.id,
    name: item.name,
    nameKey: item.nameKey,
    usualUnit: item.usualUnit,
    customUnit: item.customUnit ?? null,
    category: item.category,
    lastPrice: item.lastPrice ?? null,
    timesBought: item.timesBought,
    priceHistory: item.priceHistory,
    meta: { legacyId: item.id },
  };
}

export function mapPgRowToCatalogueItem(row: Record<string, unknown>): CatalogueItem {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const rawUnit = String(row.usualUnit ?? row.usual_unit ?? 'pcs') as ShoppingUnit;
  const lastPriceRaw = row.lastPrice ?? row.last_price;
  const rawHistory = Array.isArray(row.priceHistory ?? row.price_history)
    ? ((row.priceHistory ?? row.price_history) as CataloguePricePoint[])
    : [];

  return {
    id,
    name: String(row.name ?? 'Item'),
    nameKey: String(row.nameKey ?? row.name_key ?? String(row.name ?? '').toLowerCase()),
    usualUnit: VALID_UNITS.includes(rawUnit) ? rawUnit : 'pcs',
    customUnit:
      typeof row.customUnit === 'string' && row.customUnit
        ? row.customUnit
        : typeof row.custom_unit === 'string' && row.custom_unit
          ? row.custom_unit
          : undefined,
    category: String(row.category ?? 'Grocery'),
    lastPrice:
      lastPriceRaw !== null && lastPriceRaw !== undefined && Number.isFinite(Number(lastPriceRaw))
        ? Number(lastPriceRaw)
        : undefined,
    timesBought: Number(row.timesBought ?? row.times_bought ?? 1) || 1,
    priceHistory: rawHistory,
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
  };
}

export function mapShoppingTripToPgPayload(trip: ShoppingTrip): Record<string, unknown> {
  return {
    id: trip.id,
    listId: trip.listId,
    listName: trip.listName,
    storeName: trip.store ?? null,
    budgetAmount: trip.budget ?? null,
    estimatedTotal: trip.estimatedTotal,
    actualTotal: trip.actualTotal,
    itemCount: trip.itemCount,
    completedAt: trip.completedAt,
    items: trip.items,
    meta: {
      legacyId: trip.id,
      legacyListId: trip.listId,
    },
  };
}

export function mapPgRowToShoppingTrip(row: Record<string, unknown>): ShoppingTrip {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const listId =
    typeof meta.legacyListId === 'string' && meta.legacyListId
      ? meta.legacyListId
      : String(row.listId ?? row.list_id ?? 'quick-list');
  const budgetRaw = row.budgetAmount ?? row.budget_amount;

  return {
    id,
    listId,
    listName: String(row.listName ?? row.list_name ?? 'Shopping Trip'),
    store:
      typeof row.storeName === 'string' && row.storeName
        ? row.storeName
        : typeof row.store_name === 'string' && row.store_name
          ? row.store_name
          : undefined,
    budget:
      budgetRaw !== null && budgetRaw !== undefined && Number.isFinite(Number(budgetRaw))
        ? Number(budgetRaw)
        : undefined,
    estimatedTotal: Number(row.estimatedTotal ?? row.estimated_total ?? 0) || 0,
    actualTotal: Number(row.actualTotal ?? row.actual_total ?? 0) || 0,
    itemCount: Number(row.itemCount ?? row.item_count ?? 0) || 0,
    completedAt: toIsoTimestamp(row.completedAt ?? row.completed_at),
    items: Array.isArray(row.items) ? (row.items as CompletedTripItem[]) : [],
  };
}

async function upsertPgRecord(slug: string, payload: Record<string, unknown>): Promise<void> {
  if (!canSyncWithServer()) return;
  try {
    const id = encodeURIComponent(String(payload.id ?? ''));
    const patchRes = await fetch(`/api/${slug}/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
    if (patchRes.ok) return;
    if (patchRes.status === 404) {
      await fetch(`/api/${slug}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
    }
  } catch {
    // Offline-safe non-blocking sync
  }
}

async function deletePgRecord(slug: string, id: string): Promise<void> {
  if (!canSyncWithServer()) return;
  try {
    await fetch(`/api/${slug}/${encodeURIComponent(id)}?hard=true`, {
      method: 'DELETE',
      credentials: 'include',
    });
  } catch {
    // Offline-safe
  }
}

export async function syncShoppingListToPostgres(list: ShoppingList): Promise<void> {
  await upsertPgRecord('shopping-lists', mapShoppingListToPgPayload(list));
}

export async function syncShoppingItemToPostgres(item: ShoppingItem): Promise<void> {
  await upsertPgRecord('shopping-items', mapShoppingItemToPgPayload(item));
}

export async function deleteShoppingItemFromPostgres(id: string): Promise<void> {
  await deletePgRecord('shopping-items', id);
}

export async function syncWishlistItemToPostgres(item: WishlistItem): Promise<void> {
  await upsertPgRecord('shopping-items', mapWishlistItemToPgPayload(item));
}

export async function syncCatalogueItemToPostgres(item: CatalogueItem): Promise<void> {
  await upsertPgRecord('shopping-catalogue', mapCatalogueItemToPgPayload(item));
}

export async function deleteCatalogueItemFromPostgres(id: string): Promise<void> {
  await deletePgRecord('shopping-catalogue', id);
}

export async function syncShoppingTripToPostgres(trip: ShoppingTrip): Promise<void> {
  await upsertPgRecord('shopping-trips', mapShoppingTripToPgPayload(trip));
}

async function fetchPgCollection(slug: string): Promise<Record<string, unknown>[] | null> {
  if (!canSyncWithServer()) return null;
  try {
    const res = await fetch(`/api/${slug}?limit=500&includeArchived=true`, {
      credentials: 'include',
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { items?: Record<string, unknown>[] };
    return Array.isArray(json.items) ? json.items : [];
  } catch {
    return null;
  }
}

export async function hydrateShoppingFromPostgres(): Promise<void> {
  if (!canSyncWithServer()) return;
  const [pgLists, pgItems, pgCatalogue, pgTrips] = await Promise.all([
    fetchPgCollection('shopping-lists'),
    fetchPgCollection('shopping-items'),
    fetchPgCollection('shopping-catalogue'),
    fetchPgCollection('shopping-trips'),
  ]);

  if (pgLists && pgLists.length > 0) {
    await db.shoppingLists.bulkPut(pgLists.map(mapPgRowToShoppingList));
  }
  if (pgItems && pgItems.length > 0) {
    const regularItems: ShoppingItem[] = [];
    const wishlistItems: WishlistItem[] = [];
    for (const row of pgItems) {
      if (Boolean(row.isWishlist ?? row.is_wishlist)) {
        wishlistItems.push(mapPgRowToWishlistItem(row));
      } else {
        regularItems.push(mapPgRowToShoppingItem(row));
      }
    }
    if (regularItems.length > 0) await db.shoppingItems.bulkPut(regularItems);
    if (wishlistItems.length > 0) await db.shoppingWishlist.bulkPut(wishlistItems);
  }
  if (pgCatalogue && pgCatalogue.length > 0) {
    await db.shoppingCatalogue.bulkPut(pgCatalogue.map(mapPgRowToCatalogueItem));
  }
  if (pgTrips && pgTrips.length > 0) {
    await db.shoppingTrips.bulkPut(pgTrips.map(mapPgRowToShoppingTrip));
  }
}
