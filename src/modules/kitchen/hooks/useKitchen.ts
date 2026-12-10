import { useCallback, useEffect, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { toast } from 'sonner';
import { db } from '../../../lib/db';
import { hydrateKitchenFromPostgres } from '../postgresSync';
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
  addStarterPackItems,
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
  seedSampleKitchenRecipes,
  undoKitchenLog,
  updateKitchenItem,
  updateKitchenRecipe,
} from '../storage';
import {
  DEFAULT_KITCHEN_CATEGORIES,
  type KitchenItem,
  type KitchenItemDraft,
  type KitchenLogReason,
  type KitchenRecipeDraft,
  type LpgEntryDraft,
} from '../types';
import type { RecipeCheckResult } from '../engine';

export function useKitchen() {
  useEffect(() => {
    void hydrateKitchenFromPostgres();
  }, []);

  const items = useLiveQuery(() => db.kitchenItems.toArray(), [], []) ?? [];
  const logs = useLiveQuery(() => db.kitchenLogs.orderBy('date').reverse().toArray(), [], []) ?? [];
  const lpgEntries = useLiveQuery(() => db.kitchenLpgEntries.toArray(), [], []) ?? [];
  const recipes = useLiveQuery(() => db.kitchenRecipes.toArray(), [], []) ?? [];
  const categories =
    useLiveQuery(() => getKitchenCategories(), [], [...DEFAULT_KITCHEN_CATEGORIES]) ?? [
      ...DEFAULT_KITCHEN_CATEGORIES,
    ];
  const activeShoppingKeys =
    useLiveQuery(() => getActiveShoppingItemKeys(), [], new Set<string>()) ?? new Set<string>();
  const pendingRestockTrips = useLiveQuery(() => getPendingRestockTrips(), [], []) ?? [];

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

  const handleAddStarterPack = useCallback(async (selectedNames?: string[]) => {
    const res = await addStarterPackItems(selectedNames);
    if (res.added === 0) {
      toast.info('All selected starter items are already in your Kitchen.');
    } else {
      toast.success(
        `Added ${res.added} starter ${res.added === 1 ? 'item' : 'items'}${res.skipped > 0 ? ` (${res.skipped} already present)` : ''}.`,
      );
    }
    return res;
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

  const handleSeedRecipes = useCallback(async () => {
    const added = await seedSampleKitchenRecipes();
    if (added > 0) toast.success(`Added ${added} sample Indian recipes.`);
    else toast.info('Sample recipes are already added.');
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
    handleAddStarterPack,
    handleApplyRestock,
    handleDismissRestock,
    handleCreateLpg,
    handleArchiveLpg,
    handleCreateRecipe,
    handleUpdateRecipe,
    handleArchiveRecipe,
    handleSeedRecipes,
    handleAddMissingRecipeItems,
    handleAddCategory,
  };
}
