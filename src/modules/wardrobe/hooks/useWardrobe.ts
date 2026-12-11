import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { db } from '../../../lib/db';
import { useDbModuleCollection } from '../../../hooks/useDbModuleCollection';
import { computeCareReminders, computeWardrobeInsights } from '../engine';
import {
  mapOutfitToPgPayload,
  mapPgRowToOutfit,
  mapPgRowToWardrobeItem,
  mapPgRowToWardrobeWishlist,
  mapPgRowToWearLog,
  mapWardrobeItemToPgPayload,
  mapWardrobeWishlistToPgPayload,
  mapWearLogToPgPayload,
} from '../postgresSync';
import {
  addWardrobeCategory,
  archiveOutfit,
  archiveWardrobeItem,
  archiveWardrobeWishlistItem,
  bulkUpdateWardrobeStatus,
  createOutfit,
  createWardrobeItem,
  createWardrobeWishlistItem,
  deleteWearLog,
  donateOrDiscardItem,
  getWardrobeCategories,
  markItemDryCleaned,
  markItemWornToday,
  markLaundryItemsBack,
  markOutfitWornToday,
  restoreOutfit,
  restoreWardrobeItem,
  restoreWardrobeStatuses,
  restoreWardrobeWishlistItem,
  sendWardrobeWishToShopping,
  updateOutfit,
  updateWardrobeItem,
} from '../storage';
import {
  DEFAULT_WARDROBE_CATEGORIES,
  type Outfit,
  type OutfitDraft,
  type WardrobeItem,
  type WardrobeItemDraft,
  type WardrobeStatus,
  type WardrobeWishlistDraft,
  type WardrobeWishlistItem,
  type WearLog,
} from '../types';

export function useWardrobe() {
  const itemsCol = useDbModuleCollection<WardrobeItem>({
    moduleId: 'wardrobe',
    apiSlug: 'wardrobe',
    toApiPayload: mapWardrobeItemToPgPayload,
    fromApiRow: mapPgRowToWardrobeItem,
    mirrorToDexie: true,
    dexieCacheTable: db.wardrobeItems,
    includeArchived: true,
  });
  const outfitsCol = useDbModuleCollection<Outfit>({
    moduleId: 'wardrobe-outfits',
    apiSlug: 'wardrobe-outfits',
    toApiPayload: mapOutfitToPgPayload,
    fromApiRow: mapPgRowToOutfit,
    mirrorToDexie: true,
    dexieCacheTable: db.wardrobeOutfits,
    includeArchived: true,
  });
  const wearLogsCol = useDbModuleCollection<WearLog>({
    moduleId: 'wardrobe-wear-logs',
    apiSlug: 'wardrobe-wear-logs',
    toApiPayload: mapWearLogToPgPayload,
    fromApiRow: mapPgRowToWearLog,
    mirrorToDexie: true,
    dexieCacheTable: db.wardrobeWearLogs,
    includeArchived: true,
  });
  const wishlistCol = useDbModuleCollection<WardrobeWishlistItem>({
    moduleId: 'wardrobe-wishlist',
    apiSlug: 'wardrobe-wishlist',
    toApiPayload: mapWardrobeWishlistToPgPayload,
    fromApiRow: mapPgRowToWardrobeWishlist,
    mirrorToDexie: true,
    dexieCacheTable: db.wardrobeWishlist,
    includeArchived: true,
  });

  const [categories, setCategories] = useState<string[]>([...DEFAULT_WARDROBE_CATEGORIES]);

  useEffect(() => {
    void getWardrobeCategories().then(setCategories).catch(() => {});
  }, []);

  const items = itemsCol.items;
  const outfits = outfitsCol.items;
  const wearLogs = wearLogsCol.items;
  const wishlist = wishlistCol.items;
  const dbError = itemsCol.dbError || outfitsCol.dbError || wearLogsCol.dbError || wishlistCol.dbError;

  const itemsById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const knownLocations = useMemo(() => {
    const locs = new Set<string>();
    for (const i of items) {
      if (i.location && i.location.trim()) locs.add(i.location.trim());
    }
    return Array.from(locs).sort((a, b) => a.localeCompare(b));
  }, [items]);

  const knownColors = useMemo(() => {
    const map = new Map<string, string>();
    for (const i of items) {
      if (!i.archived && i.colorName) {
        map.set(i.colorName, i.colorHex);
      }
    }
    return Array.from(map.entries())
      .map(([name, hex]) => ({ name, hex }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);

  const insights = useMemo(() => computeWardrobeInsights(items), [items]);
  const careReminders = useMemo(() => computeCareReminders(items), [items]);

  const laundryItems = useMemo(
    () => items.filter((i) => !i.archived && i.status === 'In laundry'),
    [items],
  );

  const handleAddItem = useCallback(
    async (draft: WardrobeItemDraft, photoFile?: Blob) => {
      const created = await createWardrobeItem(draft, { photoFile });
      toast.success(`Added "${created.name}" to Wardrobe`);
      return created;
    },
    [],
  );

  const handleUpdateItem = useCallback(
    async (
      id: string,
      patch: Partial<WardrobeItemDraft> & { removePhoto?: boolean },
      photoFile?: Blob,
    ) => {
      const updated = await updateWardrobeItem(id, patch, { photoFile });
      toast.success(`Saved "${updated.name}"`);
      return updated;
    },
    [],
  );

  const handleArchiveItem = useCallback(async (id: string, name: string) => {
    await archiveWardrobeItem(id);
    toast.success(`Archived "${name}"`, {
      action: {
        label: 'Undo',
        onClick: () => {
          void restoreWardrobeItem(id).then(() => toast.info(`Restored "${name}"`));
        },
      },
    });
  }, []);

  const handleRestoreItem = useCallback(async (id: string, name: string) => {
    await restoreWardrobeItem(id);
    toast.success(`Restored "${name}"`);
  }, []);

  const handleWoreItemToday = useCallback(async (itemId: string, dateIso?: string, notes?: string) => {
    const { item, log } = await markItemWornToday(itemId, dateIso, notes);
    toast.success(`Logged wear for "${item.name}" (${item.wearCount}× total)`, {
      action: {
        label: 'Undo',
        onClick: () => {
          void deleteWearLog(log.id).then(() => toast.info(`Undid wear log for "${item.name}"`));
        },
      },
    });
    return item;
  }, []);

  const handleBulkStatus = useCallback(
    async (itemIds: string[], status: WardrobeStatus, note?: string) => {
      const { updated, previousStatuses } = await bulkUpdateWardrobeStatus(itemIds, status, note);
      if (!updated.length) return;
      toast.success(`Marked ${updated.length} ${updated.length === 1 ? 'item' : 'items'} as "${status}"`, {
        action: {
          label: 'Undo',
          onClick: () => {
            void restoreWardrobeStatuses(previousStatuses).then(() =>
              toast.info('Reverted status change'),
            );
          },
        },
      });
    },
    [],
  );

  const handleBackFromLaundry = useCallback(async (itemIds?: string[]) => {
    const { updated, previousStatuses } = await markLaundryItemsBack(itemIds);
    if (!updated.length) {
      toast.info('No items in laundry to return.');
      return;
    }
    toast.success(
      `${updated.length} ${updated.length === 1 ? 'item' : 'items'} back from laundry`,
      {
        action: {
          label: 'Undo',
          onClick: () => {
            void restoreWardrobeStatuses(previousStatuses).then(() =>
              toast.info('Moved items back to laundry'),
            );
          },
        },
      },
    );
  }, []);

  const handleMarkDryCleaned = useCallback(async (id: string, name: string) => {
    await markItemDryCleaned(id);
    toast.success(`Marked "${name}" as freshly dry-cleaned`);
  }, []);

  const handleDonateOrDiscard = useCallback(
    async (id: string, name: string, outcome: 'Donated' | 'Discarded', note?: string) => {
      const prev = itemsById.get(id)?.status ?? 'In use';
      await donateOrDiscardItem(id, outcome, note);
      toast.success(`Recorded "${name}" as ${outcome} (kept in history)`, {
        action: {
          label: 'Undo',
          onClick: () => {
            void updateWardrobeItem(id, { status: prev, statusNote: '' }).then(() =>
              toast.info(`Restored "${name}" to ${prev}`),
            );
          },
        },
      });
    },
    [itemsById],
  );

  const handleCreateOutfit = useCallback(async (draft: OutfitDraft, photoFile?: Blob) => {
    const created = await createOutfit(draft, { photoFile });
    toast.success(`Saved outfit "${created.name}"`);
    return created;
  }, []);

  const handleUpdateOutfit = useCallback(
    async (id: string, patch: Partial<OutfitDraft> & { removePhoto?: boolean }, photoFile?: Blob) => {
      const updated = await updateOutfit(id, patch, { photoFile });
      toast.success(`Updated outfit "${updated.name}"`);
      return updated;
    },
    [],
  );

  const handleArchiveOutfit = useCallback(async (id: string, name: string) => {
    await archiveOutfit(id);
    toast.success(`Archived outfit "${name}"`, {
      action: {
        label: 'Undo',
        onClick: () => {
          void restoreOutfit(id).then(() => toast.info(`Restored outfit "${name}"`));
        },
      },
    });
  }, []);

  const handleWoreOutfitToday = useCallback(async (outfitId: string) => {
    const { outfit, updatedItems } = await markOutfitWornToday(outfitId);
    toast.success(
      `Logged outfit "${outfit.name}" (${updatedItems.length} pieces updated)`,
    );
  }, []);

  const handleAddWishlist = useCallback(async (draft: WardrobeWishlistDraft) => {
    const created = await createWardrobeWishlistItem(draft);
    toast.success(`Added "${created.name}" to Wardrobe Wishlist`);
    return created;
  }, []);

  const handleArchiveWishlist = useCallback(async (id: string, name: string) => {
    await archiveWardrobeWishlistItem(id);
    toast.success(`Archived "${name}"`, {
      action: {
        label: 'Undo',
        onClick: () => {
          void restoreWardrobeWishlistItem(id).then(() => toast.info(`Restored "${name}"`));
        },
      },
    });
  }, []);

  const handleSendWishToShopping = useCallback(
    async (wishId: string, toWishlist = false) => {
      const res = await sendWardrobeWishToShopping(wishId, { toWishlist });
      if (res.kind === 'wishlist-item') {
        toast.success(`Added "${res.wishlistItem?.name}" to Shopping Wishlist`);
      } else {
        toast.success(
          res.duplicateMerged
            ? `Updated "${res.item?.name}" on ${res.listName}`
            : `Added "${res.item?.name}" to ${res.listName}`,
        );
      }
    },
    [],
  );

  const handleAddCategory = useCallback(async (cat: string) => {
    const next = await addWardrobeCategory(cat);
    setCategories(next);
  }, []);

  return {
    items,
    itemsById,
    dbError,
    outfits,
    wearLogs,
    wishlist,
    categories,
    knownLocations,
    knownColors,
    insights,
    careReminders,
    laundryItems,
    handleAddItem,
    handleUpdateItem,
    handleArchiveItem,
    handleRestoreItem,
    handleWoreItemToday,
    handleBulkStatus,
    handleBackFromLaundry,
    handleMarkDryCleaned,
    handleDonateOrDiscard,
    handleCreateOutfit,
    handleUpdateOutfit,
    handleArchiveOutfit,
    handleWoreOutfitToday,
    handleAddWishlist,
    handleArchiveWishlist,
    handleSendWishToShopping,
    handleAddCategory,
  };
}
