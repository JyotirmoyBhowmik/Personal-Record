import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { toast } from 'sonner';
import { db } from '../../../lib/db';
import { hydrateShoppingFromPostgres } from '../postgresSync';
import {
  DEFAULT_SHOPPING_CATEGORIES,
  QUICK_LIST_ID,
  type ShoppingItem,
  type ShoppingItemDraft,
  type ShoppingListDraft,
  type WishlistItemDraft,
} from '../types';
import {
  addShoppingCategory,
  archiveShoppingItem,
  archiveShoppingList,
  bulkArchiveCheckedItems,
  bulkCheckAllItems,
  bulkRestoreItems,
  completeShoppingList,
  createListFromLastCompleted,
  createListFromTemplate,
  createShoppingItem,
  createShoppingList,
  createWishlistItem,
  deleteCatalogueEntry,
  ensureQuickList,
  getAisleOrder,
  getShoppingCategories,
  moveItemsToList,
  moveWishlistItemToList,
  permanentlyDeleteShoppingItem,
  restoreShoppingItem,
  restoreShoppingList,
  saveAisleOrder,
  updateShoppingItem,
  updateShoppingList,
  updateWishlistItem,
  type CompleteListItemUpdate,
} from '../storage';

export function useShopping() {
  const [selectedListId, setSelectedListId] = useState<string>(QUICK_LIST_ID);
  const [categories, setCategories] = useState<string[]>([...DEFAULT_SHOPPING_CATEGORIES]);
  const [aisleOrder, setAisleOrder] = useState<string[]>([...DEFAULT_SHOPPING_CATEGORIES]);

  // Hydrate lists/items strictly from Postgres and load category settings
  useEffect(() => {
    void hydrateShoppingFromPostgres().catch((err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to load Shopping lists from database.');
    });
    void getShoppingCategories().then(setCategories);
    void getAisleOrder().then(setAisleOrder);
  }, []);

  const rawLists = useLiveQuery(() => db.shoppingLists.toArray(), [], []);
  const rawItems = useLiveQuery(() => db.shoppingItems.toArray(), [], []);
  const catalogue = useLiveQuery(
    () => db.shoppingCatalogue.orderBy('timesBought').reverse().toArray(),
    [],
    [],
  );
  const trips = useLiveQuery(
    () => db.shoppingTrips.orderBy('completedAt').reverse().toArray(),
    [],
    [],
  );
  const wishlist = useLiveQuery(() => db.shoppingWishlist.toArray(), [], []);

  // Sort lists: Quick list always first, then active lists by updatedAt desc, then done/archived
  const lists = useMemo(() => {
    const copy = [...rawLists];
    copy.sort((a, b) => {
      if (a.id === QUICK_LIST_ID) return -1;
      if (b.id === QUICK_LIST_ID) return 1;
      if (a.archived !== b.archived) return a.archived ? 1 : -1;
      if (a.status !== b.status) {
        const order = { active: 0, done: 1, archived: 2 };
        return order[a.status] - order[b.status];
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    });
    return copy;
  }, [rawLists]);

  const activeList = useMemo(
    () => lists.find((l) => l.id === selectedListId) ?? lists.find((l) => l.id === QUICK_LIST_ID) ?? lists[0] ?? null,
    [lists, selectedListId],
  );

  const itemsForActiveList = useMemo(
    () => rawItems.filter((i) => i.listId === (activeList?.id ?? QUICK_LIST_ID)),
    [rawItems, activeList?.id],
  );

  const activeItemCountsByList = useMemo(() => {
    const counts: Record<string, { unchecked: number; checked: number; urgent: number }> = {};
    for (const item of rawItems) {
      if (item.archived) continue;
      const bucket = counts[item.listId] ?? { unchecked: 0, checked: 0, urgent: 0 };
      if (item.checked) bucket.checked += 1;
      else {
        bucket.unchecked += 1;
        if (item.priority === 'urgent') bucket.urgent += 1;
      }
      counts[item.listId] = bucket;
    }
    return counts;
  }, [rawItems]);

  const refreshCategories = useCallback(async () => {
    const [cats, order] = await Promise.all([getShoppingCategories(), getAisleOrder()]);
    setCategories(cats);
    setAisleOrder(order);
  }, []);

  const handleAddCategory = useCallback(async (name: string) => {
    const next = await addShoppingCategory(name);
    setCategories(next);
    const order = await getAisleOrder();
    setAisleOrder(order);
    return next;
  }, []);

  const handleSaveAisleOrder = useCallback(async (order: string[]) => {
    await saveAisleOrder(order);
    setAisleOrder(order);
    toast.success('Store aisle order saved.');
  }, []);

  // List actions
  const handleCreateList = useCallback(async (draft: ShoppingListDraft) => {
    const created = await createShoppingList(draft);
    setSelectedListId(created.id);
    toast.success(`Created list "${created.name}"`);
    return created;
  }, []);

  const handleUpdateList = useCallback(async (id: string, patch: Partial<ShoppingListDraft>) => {
    const updated = await updateShoppingList(id, patch);
    toast.success(`Updated "${updated.name}"`);
    return updated;
  }, []);

  const handleArchiveList = useCallback(async (id: string) => {
    const archived = await archiveShoppingList(id);
    if (selectedListId === id) setSelectedListId(QUICK_LIST_ID);
    toast.info(`Archived "${archived.name}"`, {
      action: {
        label: 'Undo',
        onClick: () => {
          void restoreShoppingList(id).then(() => {
            setSelectedListId(id);
            toast.success(`Restored "${archived.name}"`);
          });
        },
      },
    });
  }, [selectedListId]);

  const handleRestoreList = useCallback(async (id: string) => {
    const restored = await restoreShoppingList(id);
    setSelectedListId(restored.id);
    toast.success(`Restored "${restored.name}"`);
  }, []);

  const handleCreateFromTemplate = useCallback(async (templateId: string) => {
    const list = await createListFromTemplate(templateId);
    setSelectedListId(list.id);
    toast.success(`Created "${list.name}" from template`);
    return list;
  }, []);

  const handleCreateFromLastCompleted = useCallback(async () => {
    const list = await createListFromLastCompleted();
    setSelectedListId(list.id);
    toast.success(`Created "${list.name}" from last completed trip`);
    return list;
  }, []);

  // Item actions
  const handleAddItem = useCallback(async (draft: ShoppingItemDraft) => {
    const created = await createShoppingItem(draft);
    await refreshCategories();
    return created;
  }, [refreshCategories]);

  const handleUpdateItem = useCallback(async (id: string, patch: Partial<ShoppingItemDraft>) => {
    const updated = await updateShoppingItem(id, patch);
    if (patch.category) await refreshCategories();
    return updated;
  }, [refreshCategories]);

  const handleToggleItemChecked = useCallback(async (item: ShoppingItem) => {
    await updateShoppingItem(item.id, { checked: !item.checked });
  }, []);

  const handleStepQuantity = useCallback(async (item: ShoppingItem, delta: number) => {
    const step = item.unit === 'kg' || item.unit === 'L' ? 0.5 : 1;
    const nextQty = Math.round((item.quantity + delta * step) * 100) / 100;
    if (nextQty <= 0) return;
    await updateShoppingItem(item.id, { quantity: nextQty });
  }, []);

  const handleArchiveItem = useCallback(async (item: ShoppingItem) => {
    await archiveShoppingItem(item.id);
    toast.info(`Removed "${item.name}"`, {
      action: {
        label: 'Undo',
        onClick: () => {
          void restoreShoppingItem(item.id).then(() => toast.success(`Restored "${item.name}"`));
        },
      },
    });
  }, []);

  const handleRestoreItem = useCallback(async (id: string) => {
    await restoreShoppingItem(id);
    toast.success('Item restored');
  }, []);

  const handlePurgeItem = useCallback(async (id: string) => {
    await permanentlyDeleteShoppingItem(id);
    toast.success('Item permanently deleted');
  }, []);

  // Bulk actions
  const handleBulkCheckAll = useCallback(async (listId: string, checked: boolean) => {
    const n = await bulkCheckAllItems(listId, checked);
    if (n > 0) toast.success(checked ? `Checked ${n} items` : `Unchecked ${n} items`);
  }, []);

  const handleBulkDeleteChecked = useCallback(async (listId: string) => {
    const removed = await bulkArchiveCheckedItems(listId);
    if (!removed.length) {
      toast.info('No checked items in cart to clear.');
      return;
    }
    const ids = removed.map((i) => i.id);
    toast.info(`Removed ${removed.length} checked item${removed.length === 1 ? '' : 's'}`, {
      action: {
        label: 'Undo',
        onClick: () => {
          void bulkRestoreItems(ids).then(() => toast.success('Restored removed items'));
        },
      },
    });
  }, []);

  const handleMoveItems = useCallback(async (itemIds: string[], targetListId: string) => {
    const n = await moveItemsToList(itemIds, targetListId);
    const targetName = lists.find((l) => l.id === targetListId)?.name ?? 'target list';
    if (n > 0) toast.success(`Moved ${n} item${n === 1 ? '' : 's'} to "${targetName}"`);
  }, [lists]);

  const handleCompleteList = useCallback(
    async (
      listId: string,
      updates: CompleteListItemUpdate[],
      markAllAsBought: boolean,
    ) => {
      const res = await completeShoppingList(listId, updates, { markAllAsBought });
      toast.success(
        `Trip saved (${res.trip.itemCount} items · ₹${Math.round(res.trip.actualTotal).toLocaleString('en-IN')}). Catalogue updated.`,
      );
      return res;
    },
    [],
  );

  // Wishlist actions
  const handleAddWishlist = useCallback(async (draft: WishlistItemDraft) => {
    const item = await createWishlistItem(draft);
    toast.success(`Added "${item.name}" to Wishlist`);
    return item;
  }, []);

  const handleUpdateWishlist = useCallback(async (id: string, patch: Partial<WishlistItemDraft> & { archived?: boolean }) => {
    const updated = await updateWishlistItem(id, patch);
    return updated;
  }, []);

  const handleArchiveWishlist = useCallback(async (id: string, name: string) => {
    await updateWishlistItem(id, { archived: true });
    toast.info(`Archived "${name}"`, {
      action: {
        label: 'Undo',
        onClick: () => {
          void updateWishlistItem(id, { archived: false }).then(() => toast.success(`Restored "${name}"`));
        },
      },
    });
  }, []);

  const handleMoveWishlistToList = useCallback(async (wishlistId: string, targetListId: string) => {
    const moved = await moveWishlistItemToList(wishlistId, targetListId);
    const targetName = lists.find((l) => l.id === targetListId)?.name ?? 'list';
    toast.success(`Moved "${moved.name}" to "${targetName}"`);
    setSelectedListId(targetListId);
    return moved;
  }, [lists]);

  const handleDeleteCatalogueItem = useCallback(async (id: string) => {
    await deleteCatalogueEntry(id);
    toast.success('Removed item from Catalogue');
  }, []);

  return {
    lists,
    activeList,
    selectedListId,
    setSelectedListId,
    allItems: rawItems,
    itemsForActiveList,
    activeItemCountsByList,
    catalogue,
    trips,
    wishlist,
    categories,
    aisleOrder,
    refreshCategories,
    handleAddCategory,
    handleSaveAisleOrder,
    handleCreateList,
    handleUpdateList,
    handleArchiveList,
    handleRestoreList,
    handleCreateFromTemplate,
    handleCreateFromLastCompleted,
    handleAddItem,
    handleUpdateItem,
    handleToggleItemChecked,
    handleStepQuantity,
    handleArchiveItem,
    handleRestoreItem,
    handlePurgeItem,
    handleBulkCheckAll,
    handleBulkDeleteChecked,
    handleMoveItems,
    handleCompleteList,
    handleAddWishlist,
    handleUpdateWishlist,
    handleArchiveWishlist,
    handleMoveWishlistToList,
    handleDeleteCatalogueItem,
  };
}
