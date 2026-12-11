import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { db } from '../../../lib/db';
import { useDbModuleCollection } from '../../../hooks/useDbModuleCollection';
import {
  mapKitchenItemToPgPayload,
  mapKitchenLogToPgPayload,
  mapKitchenRecipeToPgPayload,
  mapLpgEntryToPgPayload,
  mapPgRowToKitchenItem,
  mapPgRowToKitchenLog,
  mapPgRowToKitchenRecipe,
  mapPgRowToLpgEntry,
} from '../postgresSync';
import {
  computeKitchenInsights,
  estimateLpgCylinder,
  evaluateRecipeReadiness,
  formatQty,
  getExpiringSoonItems,
  getNeededKitchenItems,
} from '../engine';
import {
  addKitchenCategory,
  addKitchenItemsToShopping,
  addMissingRecipeIngredientsToShopping,
  adjustKitchenQuantity,
  applyBulkRestockFromTrip,
  archiveKitchenItem,
  archiveKitchenRecipe,
  archiveLpgEntry,
  createKitchenItem,
  createKitchenRecipe,
  createLpgEntry,
  getActiveShoppingItemKeys,
  getKitchenCategories,
  getPendingRestockTrips,
  markKitchenItemUsedUp,
  markTripRestockHandled,
  restoreKitchenItem,
  restoreKitchenRecipe,
  restoreLpgEntry,
  undoKitchenLog,
  updateKitchenItem,
  updateKitchenRecipe,
  type PendingRestockTrip,
} from '../storage';
import {
  DEFAULT_KITCHEN_CATEGORIES,
  type KitchenItem,
  type KitchenItemDraft,
  type KitchenLog,
  type KitchenLogReason,
  type KitchenRecipe,
  type KitchenRecipeDraft,
  type LpgCylinderEntry,
  type LpgEntryDraft,
} from '../types';
import type { RecipeCheckResult } from '../engine';

export function useKitchen() {
  const itemsCol = useDbModuleCollection<KitchenItem>({
    moduleId: 'kitchen',
    apiSlug: 'kitchen',
    toApiPayload: mapKitchenItemToPgPayload,
    fromApiRow: mapPgRowToKitchenItem,
    mirrorToDexie: true,
    dexieCacheTable: db.kitchenItems,
    includeArchived: true,
  });
  const logsCol = useDbModuleCollection<KitchenLog>({
    moduleId: 'kitchen-logs',
    apiSlug: 'kitchen-logs',
    toApiPayload: mapKitchenLogToPgPayload,
    fromApiRow: mapPgRowToKitchenLog,
    mirrorToDexie: true,
    dexieCacheTable: db.kitchenLogs,
    includeArchived: true,
  });
  const lpgCol = useDbModuleCollection<LpgCylinderEntry>({
    moduleId: 'kitchen-lpg',
    apiSlug: 'kitchen-lpg',
    toApiPayload: mapLpgEntryToPgPayload,
    fromApiRow: mapPgRowToLpgEntry,
    mirrorToDexie: true,
    dexieCacheTable: db.kitchenLpgEntries,
    includeArchived: true,
  });
  const recipesCol = useDbModuleCollection<KitchenRecipe>({
    moduleId: 'kitchen-recipes',
    apiSlug: 'kitchen-recipes',
    toApiPayload: mapKitchenRecipeToPgPayload,
    fromApiRow: mapPgRowToKitchenRecipe,
    mirrorToDexie: true,
    dexieCacheTable: db.kitchenRecipes,
    includeArchived: true,
  });

  const [categories, setCategories] = useState<string[]>([...DEFAULT_KITCHEN_CATEGORIES]);
  const [activeShoppingKeys, setActiveShoppingKeys] = useState<Set<string>>(new Set());
  const [pendingRestockTrips, setPendingRestockTrips] = useState<PendingRestockTrip[]>([]);

  const reloadLinked = useCallback(async () => {
    const [cats, keys, restock] = await Promise.all([
      getKitchenCategories().catch(() => [...DEFAULT_KITCHEN_CATEGORIES]),
      getActiveShoppingItemKeys().catch(() => new Set<string>()),
      getPendingRestockTrips().catch(() => []),
    ]);
    setCategories(cats);
    setActiveShoppingKeys(keys);
    setPendingRestockTrips(restock);
  }, []);

  useEffect(() => {
    void reloadLinked();
    const onRefresh = () => void reloadLinked();
    window.addEventListener('pr:module-updated', onRefresh);
    window.addEventListener('pr:dexie-import-completed', onRefresh);
    return () => {
      window.removeEventListener('pr:module-updated', onRefresh);
      window.removeEventListener('pr:dexie-import-completed', onRefresh);
    };
  }, [reloadLinked]);

  const items = itemsCol.items;
  const logs = useMemo(
    () => [...logsCol.items].sort((a, b) => b.date.localeCompare(a.date)),
    [logsCol.items],
  );
  const lpgEntries = lpgCol.items;
  const recipes = recipesCol.items;
  const dbError = itemsCol.dbError || logsCol.dbError || lpgCol.dbError || recipesCol.dbError;

  const activeItems = useMemo(() => items.filter((i) => !i.archived), [items]);
  const itemsById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const neededEntries = useMemo(() => getNeededKitchenItems(activeItems), [activeItems]);
  const expiringEntries = useMemo(() => getExpiringSoonItems(activeItems), [activeItems]);
  const lpgEstimate = useMemo(() => estimateLpgCylinder(lpgEntries), [lpgEntries]);
  const insights = useMemo(() => computeKitchenInsights(items, logs), [items, logs]);

  const recipeChecks = useMemo(
    () =>
      recipes
        .filter((r) => !r.archived)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((r) => evaluateRecipeReadiness(r, activeItems)),
    [recipes, activeItems],
  );

  const handleAdjustQuantity = useCallback(
    async (
      item: KitchenItem,
      delta: number,
      reason: KitchenLogReason,
      options?: { price?: number; note?: string },
    ) => {
      const { item: updated, log } = await adjustKitchenQuantity(item.id, delta, reason, options);
      if (!log) return;
      const sign = log.change > 0 ? `+${formatQty(log.change)}` : formatQty(log.change);
      toast.success(`${updated.name}: ${sign} ${updated.unit} (now ${formatQty(updated.currentQuantity)})`, {
        action: {
          label: 'Undo',
          onClick: () => {
            void undoKitchenLog(log.id).then(() => toast.info(`Reverted ${updated.name}`));
          },
        },
      });
    },
    [],
  );

  const handleUsedUp = useCallback(
    async (item: KitchenItem, reason: 'used' | 'wasted' | 'expired' = 'used') => {
      const { item: updated, log } = await markKitchenItemUsedUp(item.id, reason);
      if (!log) {
        toast.info(`${item.name} is already at 0.`);
        return;
      }
      const verb = reason === 'expired' ? 'Marked expired' : reason === 'wasted' ? 'Marked wasted' : 'Used up';
      toast.success(`${verb}: ${updated.name}`, {
        action: {
          label: 'Undo',
          onClick: () => {
            void undoKitchenLog(log.id).then(() => toast.info(`Restored ${updated.name} quantity`));
          },
        },
      });
    },
    [],
  );

  const handleCreateItem = useCallback(async (draft: KitchenItemDraft) => {
    const created = await createKitchenItem(draft);
    toast.success(`Added "${created.name}" to Kitchen.`);
    return created;
  }, []);

  const handleUpdateItem = useCallback(
    async (id: string, patch: Partial<Omit<KitchenItem, 'id' | 'createdAt' | 'baselineQuantity'>>) => {
      const updated = await updateKitchenItem(id, patch);
      toast.success(`Updated "${updated.name}".`);
      return updated;
    },
    [],
  );

  const handleArchiveItem = useCallback(async (item: KitchenItem) => {
    await archiveKitchenItem(item.id);
    toast.success(`Archived "${item.name}"`, {
      action: {
        label: 'Undo',
        onClick: () => {
          void restoreKitchenItem(item.id).then(() => toast.info(`Restored "${item.name}"`));
        },
      },
    });
  }, []);

  const handleRestoreItem = useCallback(async (item: KitchenItem) => {
    await restoreKitchenItem(item.id);
    toast.success(`Restored "${item.name}".`);
  }, []);

  const handleAddToShopping = useCallback(async (targetItems: KitchenItem[]) => {
    if (targetItems.length === 0) {
      toast.info('No items to send to Shopping.');
      return;
    }
    const res = await addKitchenItemsToShopping(targetItems);
    if (res.added.length === 0 && res.skipped.length > 0) {
      toast.info(
        `All ${res.skipped.length} ${res.skipped.length === 1 ? 'item is' : 'items are'} already on an active Shopping list.`,
      );
      return;
    }
    const skipNote = res.skipped.length > 0 ? ` · ${res.skipped.length} already on list (skipped)` : '';
    toast.success(
      `Added ${res.added.length} ${res.added.length === 1 ? 'item' : 'items'} to ${res.listName}${skipNote}`,
    );
  }, []);

  const handleApplyRestock = useCallback(
    async (tripId: string, selections: { itemId: string; quantity: number; price?: number }[]) => {
      const count = await applyBulkRestockFromTrip(tripId, selections);
      toast.success(`Restocked ${count} kitchen ${count === 1 ? 'item' : 'items'} from Shopping.`);
    },
    [],
  );

  const handleDismissRestock = useCallback(async (tripId: string) => {
    await markTripRestockHandled(tripId);
    toast.info('Restock prompt dismissed.');
  }, []);

  const handleCreateLpg = useCallback(async (draft: LpgEntryDraft) => {
    const created = await createLpgEntry(draft);
    toast.success(`Logged LPG cylinder change on ${created.changedDate}.`);
    return created;
  }, []);

  const handleArchiveLpg = useCallback(async (id: string) => {
    await archiveLpgEntry(id);
    toast.success('Archived LPG entry', {
      action: {
        label: 'Undo',
        onClick: () => {
          void restoreLpgEntry(id).then(() => toast.info('Restored LPG entry'));
        },
      },
    });
  }, []);

  const handleCreateRecipe = useCallback(async (draft: KitchenRecipeDraft) => {
    const created = await createKitchenRecipe(draft);
    toast.success(`Saved recipe "${created.name}".`);
    return created;
  }, []);

  const handleUpdateRecipe = useCallback(async (id: string, draft: KitchenRecipeDraft) => {
    const updated = await updateKitchenRecipe(id, draft);
    toast.success(`Updated recipe "${updated.name}".`);
    return updated;
  }, []);

  const handleArchiveRecipe = useCallback(async (id: string, name: string) => {
    await archiveKitchenRecipe(id);
    toast.success(`Archived "${name}"`, {
      action: {
        label: 'Undo',
        onClick: () => {
          void restoreKitchenRecipe(id).then(() => toast.info(`Restored "${name}"`));
        },
      },
    });
  }, []);

  const handleAddMissingRecipeItems = useCallback(async (check: RecipeCheckResult) => {
    const res = await addMissingRecipeIngredientsToShopping(check);
    if (res.added.length === 0 && res.skipped.length > 0) {
      toast.info('All missing ingredients are already on an active Shopping list.');
      return;
    }
    const skipNote = res.skipped.length > 0 ? ` · ${res.skipped.length} already on list` : '';
    toast.success(`Added ${res.added.length} missing ingredients to ${res.listName}${skipNote}`);
  }, []);

  const handleAddCategory = useCallback(async (name: string) => {
    const next = await addKitchenCategory(name);
    toast.success(`Category "${name.trim()}" ready.`);
    return next;
  }, []);

  return {
    items,
    activeItems,
    itemsById,
    logs,
    dbError,
    lpgEntries: lpgEntries.filter((e) => !e.archived).sort((a, b) => b.changedDate.localeCompare(a.changedDate)),
    recipes: recipes.filter((r) => !r.archived),
    recipeChecks,
    categories,
    activeShoppingKeys,
    pendingRestockTrips,
    neededEntries,
    expiringEntries,
    lpgEstimate,
    insights,
    handleAdjustQuantity,
    handleUsedUp,
    handleCreateItem,
    handleUpdateItem,
    handleArchiveItem,
    handleRestoreItem,
    handleAddToShopping,
    handleApplyRestock,
    handleDismissRestock,
    handleCreateLpg,
    handleArchiveLpg,
    handleCreateRecipe,
    handleUpdateRecipe,
    handleArchiveRecipe,
    handleAddMissingRecipeItems,
    handleAddCategory,
  };
}
