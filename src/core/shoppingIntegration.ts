import { db } from '../lib/db';
import { canSyncWithServer, fetchCollectionFromPostgresApi } from '../lib/postgres-sync-helper';
import { findDuplicateItem, normalizeItemNameKey } from '../modules/shopping/engine';
import {
  mapPgRowToCatalogueItem,
  mapPgRowToShoppingItem,
  mapPgRowToShoppingList,
  mapPgRowToWishlistItem,
} from '../modules/shopping/postgresSync';
import {
  createShoppingItem,
  createWishlistItem,
  ensureQuickList,
  updateShoppingItem,
  updateWishlistItem,
} from '../modules/shopping/storage';
import {
  QUICK_LIST_ID,
  type ShoppingItem,
  type ShoppingItemSource,
  type ShoppingPriority,
  type ShoppingUnit,
  type WishlistItem,
} from '../modules/shopping/types';

export interface AddToShoppingInput {
  name: string;
  quantity?: number;
  unit?: ShoppingUnit;
  customUnit?: string;
  category?: string;
  estimatedPrice?: number;
  priority?: ShoppingPriority;
  brandPreference?: string;
  notes?: string;
  source: ShoppingItemSource;
  listId?: string;
  /** If true, increment quantity when an identical unchecked item already exists in the target list. Default: true. */
  mergeDuplicate?: boolean;
  /** Optional wishlist fields (e.g. from Wardrobe or Home Inventory) */
  toWishlist?: boolean;
  targetPrice?: number;
  link?: string;
  tags?: string[];
}

export interface AddToShoppingResult {
  kind: 'shopping-item' | 'wishlist-item';
  item?: ShoppingItem;
  wishlistItem?: WishlistItem;
  listId?: string;
  listName?: string;
  duplicateMerged: boolean;
}

/**
 * Shared cross-module integration entry point in `src/core/`.
 *
 * Called by:
 * - Kitchen module (`source: 'kitchen-low-stock'`) when an item hits or falls below min stock
 * - Wardrobe module (`source: 'wardrobe-wishlist'`) for clothing wishlist / replacements
 * - Home Inventory / Maintenance (`source: 'home-wishlist'`) for needed household items
 * - Meal Planner / Quick Add actions
 *
 * Automatically ensures the Quick list exists, enriches defaults from the learned Catalogue,
 * and handles duplicate merging cleanly offline in IndexedDB.
 */
export async function addToShopping(input: AddToShoppingInput): Promise<AddToShoppingResult> {
  const cleanName = input.name.trim();
  if (!cleanName) {
    throw new Error('Item name is required to add to Shopping.');
  }

  // Enrich unit/category/estimated price from learned Catalogue if caller omitted them
  const nameKey = normalizeItemNameKey(cleanName);
  const useRemote = canSyncWithServer();
  const catalogueList = useRemote
    ? (await fetchCollectionFromPostgresApi('shopping-catalogue') ?? []).map(mapPgRowToCatalogueItem)
    : await db.shoppingCatalogue.where('nameKey').equals(nameKey).toArray();
  const catalogueMatch = catalogueList.find((c) => c.nameKey === nameKey);

  const defaultCategoryBySource: Record<ShoppingItemSource, string> = {
    manual: 'Grocery',
    'kitchen-low-stock': 'Grocery',
    'wardrobe-wishlist': 'Clothing',
    'home-wishlist': 'Household',
  };

  const resolvedCategory =
    input.category?.trim() || catalogueMatch?.category || defaultCategoryBySource[input.source];
  const resolvedUnit: ShoppingUnit = input.unit ?? catalogueMatch?.usualUnit ?? 'pcs';
  const resolvedPrice =
    input.estimatedPrice !== undefined ? input.estimatedPrice : catalogueMatch?.lastPrice;

  if (input.toWishlist) {
    const mergeDuplicate = input.mergeDuplicate ?? true;
    if (mergeDuplicate) {
      const existingWishlist = useRemote
        ? (await fetchCollectionFromPostgresApi('shopping-items') ?? [])
            .filter((r) => Boolean(r.isWishlist ?? r.is_wishlist))
            .map(mapPgRowToWishlistItem)
        : await db.shoppingWishlist.toArray();
      const dupWish = existingWishlist.find(
        (w) => !w.archived && normalizeItemNameKey(w.name) === nameKey,
      );
      if (dupWish) {
        const mergedNotes =
          input.notes && !dupWish.notes?.includes(input.notes)
            ? [dupWish.notes, input.notes].filter(Boolean).join(' · ')
            : dupWish.notes;
        const updatedWish = await updateWishlistItem(dupWish.id, {
          targetPrice: input.targetPrice ?? dupWish.targetPrice,
          currentPrice: resolvedPrice ?? dupWish.currentPrice,
          notes: mergedNotes,
        });
        return {
          kind: 'wishlist-item',
          wishlistItem: updatedWish,
          duplicateMerged: true,
        };
      }
    }

    const wishlistItem = await createWishlistItem({
      name: cleanName,
      category: resolvedCategory,
      targetPrice: input.targetPrice ?? resolvedPrice,
      currentPrice: resolvedPrice,
      link: input.link ?? '',
      brandPreference: input.brandPreference ?? '',
      notes: input.notes ?? '',
      source: input.source,
      tags: input.tags ?? [],
    });
    return {
      kind: 'wishlist-item',
      wishlistItem,
      duplicateMerged: false,
    };
  }

  // Resolve target list (defaulting to always-available Quick list)
  const quickList = await ensureQuickList();
  const targetList =
    input.listId && input.listId !== QUICK_LIST_ID
      ? (useRemote
          ? (await fetchCollectionFromPostgresApi('shopping-lists') ?? [])
              .map(mapPgRowToShoppingList)
              .find((l) => l.id === input.listId)
          : await db.shoppingLists.get(input.listId)) ?? quickList
      : quickList;

  const qty = input.quantity && Number.isFinite(input.quantity) && input.quantity > 0 ? input.quantity : 1;
  const mergeDuplicate = input.mergeDuplicate ?? true;

  if (mergeDuplicate) {
    const existingItems = useRemote
      ? (await fetchCollectionFromPostgresApi('shopping-items') ?? [])
          .filter((r) => !(r.isWishlist ?? r.is_wishlist))
          .map(mapPgRowToShoppingItem)
          .filter((i) => i.listId === targetList.id)
      : await db.shoppingItems.where('listId').equals(targetList.id).toArray();
    const duplicate = findDuplicateItem(existingItems, cleanName, targetList.id);
    if (duplicate && !duplicate.checked) {
      const mergedNotes =
        input.notes && !duplicate.notes?.includes(input.notes)
          ? [duplicate.notes, input.notes].filter(Boolean).join(' · ')
          : duplicate.notes;
      const updated = await updateShoppingItem(duplicate.id, {
        quantity: Math.round((duplicate.quantity + qty) * 100) / 100,
        priority:
          input.priority === 'urgent' || duplicate.priority === 'urgent'
            ? 'urgent'
            : duplicate.priority,
        notes: mergedNotes,
      });
      return {
        kind: 'shopping-item',
        item: updated,
        listId: targetList.id,
        listName: targetList.name,
        duplicateMerged: true,
      };
    }
  }

  const created = await createShoppingItem({
    listId: targetList.id,
    name: cleanName,
    quantity: qty,
    unit: resolvedUnit,
    customUnit: input.customUnit ?? catalogueMatch?.customUnit,
    category: resolvedCategory,
    estimatedPrice: resolvedPrice,
    priority: input.priority ?? (input.source === 'kitchen-low-stock' ? 'urgent' : 'normal'),
    brandPreference: input.brandPreference ?? '',
    notes: input.notes ?? '',
    source: input.source,
    tags: input.tags ?? [],
  });

  return {
    kind: 'shopping-item',
    item: created,
    listId: targetList.id,
    listName: targetList.name,
    duplicateMerged: false,
  };
}
