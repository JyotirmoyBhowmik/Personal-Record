import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { toast } from 'sonner';
import { db } from '../../../lib/db';
import {
  buildHomeWarrantyReport,
  buildNetworkDeviceTable,
  computeInsuranceValueReport,
  computePowerLoadSummary,
  computeRoomSummaries,
  getHomeInventoryAttentionEntries,
} from '../engine';
import { buildNetworkTopologyGraph } from '../topology';
import {
  addHomeCategory,
  addPhotoToHomeItem,
  addZoneToRoom,
  applyStudyDefaultsToItem,
  archiveHomeItem,
  archiveHomeMaintenanceTask,
  archiveHomeRoom,
  archiveHomeWishlistItem,
  completeHomeMaintenanceTask,
  createHomeItem,
  createHomeMaintenanceTask,
  createHomeRoom,
  createHomeWishlistItem,
  ensureDefaultHomeRooms,
  getHomeCategories,
  hasHomeSecureNotePassphrase,
  moveHomeItemToRoom,
  removeInvoiceFromHomeItem,
  removePhotoFromHomeItem,
  removeZoneFromRoom,
  restoreHomeItem,
  restoreHomeMaintenanceTask,
  restoreHomeRoom,
  restoreHomeWishlistItem,
  sendHomeWishToShopping,
  setInvoiceForHomeItem,
  updateHomeItem,
  updateHomeRoom,
  verifyHomeSecureNotePassphrase,
} from '../storage';
import { hydrateHomeInventoryFromPostgres } from '../postgresSync';
import type {
  HomeAttachment,
  HomeItem,
  HomeItemDraft,
  HomeMaintenanceTaskDraft,
  HomeRoom,
  HomeRoomDraft,
  HomeWishlistDraft,
} from '../types';

const AUTO_LOCK_MS = 10 * 60 * 1000; // 10 minutes idle auto-lock

export function useHomeInventory() {
  const [seeded, setSeeded] = useState(false);
  const [categories, setCategories] = useState<string[]>([]);
  const [sessionPassphrase, setSessionPassphrase] = useState<string | null>(null);
  const [hasSecurePassphrase, setHasSecurePassphrase] = useState(false);
  const lockTimerRef = useRef<number | null>(null);

  useEffect(() => {
    void hydrateHomeInventoryFromPostgres()
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : 'Failed to load Home Inventory from database.');
      })
      .finally(() => setSeeded(true));
    void getHomeCategories().then(setCategories);
    void hasHomeSecureNotePassphrase().then(setHasSecurePassphrase);
  }, []);

  const touchSecureSession = useCallback(() => {
    if (lockTimerRef.current !== null) window.clearTimeout(lockTimerRef.current);
    lockTimerRef.current = window.setTimeout(() => {
      setSessionPassphrase(null);
    }, AUTO_LOCK_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (lockTimerRef.current !== null) window.clearTimeout(lockTimerRef.current);
    };
  }, []);

  const unlockSecureNotes = useCallback(
    async (passphrase: string): Promise<boolean> => {
      const ok = await verifyHomeSecureNotePassphrase(passphrase);
      if (ok) {
        setSessionPassphrase(passphrase);
        setHasSecurePassphrase(true);
        touchSecureSession();
      }
      return ok;
    },
    [touchSecureSession],
  );

  const lockSecureNotes = useCallback(() => {
    if (lockTimerRef.current !== null) window.clearTimeout(lockTimerRef.current);
    setSessionPassphrase(null);
    toast.info('Encrypted network notes locked.');
  }, []);

  const rooms = useLiveQuery(
    async () => {
      const list = await db.homeRooms.toArray();
      return list.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    },
    [],
    [] as HomeRoom[],
  );

  const items = useLiveQuery(
    async () => {
      const list = await db.homeItems.toArray();
      return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    [],
    [] as HomeItem[],
  );

  const maintenanceTasks = useLiveQuery(
    async () => {
      const list = await db.homeMaintenanceTasks.toArray();
      return list.sort((a, b) => a.nextDue.localeCompare(b.nextDue));
    },
    [],
    [],
  );

  const moveLogs = useLiveQuery(
    async () => {
      const list = await db.homeMoveLogs.toArray();
      return list.sort((a, b) => b.movedAt.localeCompare(a.movedAt));
    },
    [],
    [],
  );

  const wishlists = useLiveQuery(
    async () => {
      const list = await db.homeWishlists.toArray();
      return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    [],
    [],
  );

  const attachments = useLiveQuery(() => db.homeAttachments.toArray(), [], [] as HomeAttachment[]);

  // Live summaries from linked modules (Kitchen & Wardrobe locations & Notes Vault entries)
  const kitchenLiveSummary = useLiveQuery(async () => {
    const list = (await db.kitchenItems.toArray()).filter((i) => !i.archived);
    const out = list.filter((i) => i.currentQuantity <= 0).length;
    const low = list.filter((i) => i.currentQuantity > 0 && i.currentQuantity <= i.minimumQuantity).length;
    return { total: list.length, attention: out + low };
  }, [], { total: 0, attention: 0 });

  const wardrobeLocations = useLiveQuery(async () => {
    const list = (await db.wardrobeItems.toArray()).filter((i) => !i.archived);
    const counts = new Map<string, number>();
    for (const item of list) {
      const loc = item.location?.trim();
      if (loc) counts.set(loc, (counts.get(loc) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([location, count]) => ({ location, count }))
      .sort((a, b) => b.count - a.count || a.location.localeCompare(b.location));
  }, [], [] as Array<{ location: string; count: number }>);

  const notesVaultEntries = useLiveQuery(async () => {
    const list = (await db.notesEntries.toArray()).filter((n) => !n.archived && !n.deletedAt);
    return list
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((n) => ({ id: n.id, title: n.title, type: n.type, sensitive: n.sensitive }));
  }, [], [] as Array<{ id: string; title: string; type: string; sensitive: boolean }>);

  const attachmentMap = useMemo(() => {
    const m = new Map<string, HomeAttachment>();
    for (const a of attachments) m.set(a.id, a);
    return m;
  }, [attachments]);

  const activeRooms = useMemo(() => rooms.filter((r) => !r.archived), [rooms]);
  const roomSummaries = useMemo(
    () => computeRoomSummaries(activeRooms, items, maintenanceTasks),
    [activeRooms, items, maintenanceTasks],
  );
  const attentionEntries = useMemo(
    () => getHomeInventoryAttentionEntries(items, maintenanceTasks, activeRooms),
    [items, maintenanceTasks, activeRooms],
  );
  const warrantyReport = useMemo(
    () => buildHomeWarrantyReport(items, activeRooms),
    [items, activeRooms],
  );
  const insuranceSummary = useMemo(
    () => computeInsuranceValueReport(items, activeRooms),
    [items, activeRooms],
  );
  const networkTable = useMemo(
    () => buildNetworkDeviceTable(items, activeRooms),
    [items, activeRooms],
  );
  const networkTopology = useMemo(() => buildNetworkTopologyGraph(items), [items]);
  const powerLoadSummary = useMemo(() => computePowerLoadSummary(items), [items]);

  // Actions with undo toasts
  const handleAddCategory = useCallback(async (name: string) => {
    const next = await addHomeCategory(name);
    setCategories(next);
    return next;
  }, []);

  const handleCreateRoom = useCallback(
    async (
      draft: HomeRoomDraft,
      options?: { photoFile?: { blob: Blob; name?: string } },
    ) => {
      const room = await createHomeRoom(draft, options);
      toast.success(`Added room "${room.name}"`);
      return room;
    },
    [],
  );

  const handleUpdateRoom = useCallback(
    async (
      id: string,
      patch: Partial<HomeRoomDraft> & { photoAttachmentId?: string | null },
      options?: { photoFile?: { blob: Blob; name?: string } },
    ) => {
      const room = await updateHomeRoom(id, patch, options);
      toast.success(`Updated "${room.name}"`);
      return room;
    },
    [],
  );

  const handleArchiveRoom = useCallback(async (room: HomeRoom) => {
    await archiveHomeRoom(room.id);
    toast.success(`Archived room "${room.name}"`, {
      action: {
        label: 'Undo',
        onClick: () => void restoreHomeRoom(room.id),
      },
    });
  }, []);

  const handleRestoreRoom = useCallback(async (room: HomeRoom) => {
    await restoreHomeRoom(room.id);
    toast.success(`Restored "${room.name}"`);
  }, []);

  const handleAddZone = useCallback(async (roomId: string, name: string, notes?: string) => {
    const room = await addZoneToRoom(roomId, name, notes);
    toast.success(`Zone "${name.trim()}" added`);
    return room;
  }, []);

  const handleRemoveZone = useCallback(async (roomId: string, zoneId: string) => {
    await removeZoneFromRoom(roomId, zoneId);
    toast.success('Zone removed');
  }, []);

  const handleCreateItem = useCallback(
    async (
      draft: HomeItemDraft,
      options?: {
        photoFiles?: Array<{ blob: Blob; name?: string }>;
        invoiceFile?: { blob: Blob; name?: string };
        applyStudyDefaults?: boolean;
      },
    ) => {
      const item = await createHomeItem(draft, options);
      setCategories(await getHomeCategories());
      toast.success(`Saved "${item.name}"`);
      return item;
    },
    [],
  );

  const handleUpdateItem = useCallback(
    async (id: string, patch: Partial<HomeItemDraft>) => {
      const item = await updateHomeItem(id, patch);
      setCategories(await getHomeCategories());
      toast.success(`Updated "${item.name}"`);
      return item;
    },
    [],
  );

  const handleArchiveItem = useCallback(async (item: HomeItem) => {
    await archiveHomeItem(item.id);
    toast.success(`Archived "${item.name}"`, {
      action: {
        label: 'Undo',
        onClick: () => void restoreHomeItem(item.id),
      },
    });
  }, []);

  const handleRestoreItem = useCallback(async (item: HomeItem) => {
    await restoreHomeItem(item.id);
    toast.success(`Restored "${item.name}"`);
  }, []);

  const handleAddPhoto = useCallback(async (itemId: string, file: File) => {
    await addPhotoToHomeItem(itemId, file, file.name);
    toast.success('Photo attached');
  }, []);

  const handleRemovePhoto = useCallback(async (itemId: string, attachmentId: string) => {
    await removePhotoFromHomeItem(itemId, attachmentId);
    toast.success('Photo removed');
  }, []);

  const handleSetInvoice = useCallback(async (itemId: string, file: File) => {
    await setInvoiceForHomeItem(itemId, file, file.name);
    toast.success('Invoice attached');
  }, []);

  const handleRemoveInvoice = useCallback(async (itemId: string) => {
    await removeInvoiceFromHomeItem(itemId);
    toast.success('Invoice removed');
  }, []);

  const handleMoveItem = useCallback(
    async (itemId: string, toRoomId: string, toZoneId?: string, notes?: string) => {
      const { log } = await moveHomeItemToRoom({ itemId, toRoomId, toZoneId, notes });
      toast.success(`Moved "${log.itemName}" to ${log.toRoomName}`);
      return log;
    },
    [],
  );

  const handleCreateMaintenance = useCallback(async (draft: HomeMaintenanceTaskDraft) => {
    const task = await createHomeMaintenanceTask(draft);
    toast.success(`Scheduled "${task.title}"`);
    return task;
  }, []);

  const handleCompleteMaintenance = useCallback(async (taskId: string, notes?: string) => {
    const task = await completeHomeMaintenanceTask(taskId, undefined, notes);
    toast.success(`Completed "${task.title}" · Next due ${task.nextDue}`);
    return task;
  }, []);

  const handleArchiveMaintenance = useCallback(async (taskId: string, title: string) => {
    await archiveHomeMaintenanceTask(taskId);
    toast.success(`Archived "${title}"`, {
      action: {
        label: 'Undo',
        onClick: () => void restoreHomeMaintenanceTask(taskId),
      },
    });
  }, []);

  const handleApplyStudyDefaults = useCallback(async (itemId: string) => {
    const added = await applyStudyDefaultsToItem(itemId);
    if (added.length === 0) {
      toast.info('All recommended Study IT maintenance tasks are already scheduled.');
    } else {
      toast.success(`Added ${added.length} IT maintenance reminder${added.length > 1 ? 's' : ''}`);
    }
  }, []);

  const handleCreateWishlist = useCallback(async (draft: HomeWishlistDraft) => {
    const w = await createHomeWishlistItem(draft);
    toast.success(`Added "${w.name}" to room wishlist`);
    return w;
  }, []);

  const handleArchiveWishlist = useCallback(async (id: string, name: string) => {
    await archiveHomeWishlistItem(id);
    toast.success(`Removed "${name}"`, {
      action: {
        label: 'Undo',
        onClick: () => void restoreHomeWishlistItem(id),
      },
    });
  }, []);

  const handleSendWishToShopping = useCallback(
    async (wishId: string, toWishlist = false) => {
      await sendHomeWishToShopping(wishId, { toWishlist });
      toast.success(toWishlist ? 'Sent to Shopping Wishlist' : 'Added to Shopping Quick list');
    },
    [],
  );

  return {
    seeded,
    rooms,
    activeRooms,
    items,
    maintenanceTasks,
    moveLogs,
    wishlists,
    attachments,
    attachmentMap,
    categories,
    roomSummaries,
    attentionEntries,
    warrantyReport,
    insuranceSummary,
    networkTable,
    networkTopology,
    powerLoadSummary,
    kitchenLiveSummary,
    wardrobeLocations,
    notesVaultEntries,
    sessionPassphrase,
    hasSecurePassphrase,
    isSecureUnlocked: Boolean(sessionPassphrase),
    unlockSecureNotes,
    lockSecureNotes,
    touchSecureSession,
    handleAddCategory,
    handleCreateRoom,
    handleUpdateRoom,
    handleArchiveRoom,
    handleRestoreRoom,
    handleAddZone,
    handleRemoveZone,
    handleCreateItem,
    handleUpdateItem,
    handleArchiveItem,
    handleRestoreItem,
    handleAddPhoto,
    handleRemovePhoto,
    handleSetInvoice,
    handleRemoveInvoice,
    handleMoveItem,
    handleCreateMaintenance,
    handleCompleteMaintenance,
    handleArchiveMaintenance,
    handleApplyStudyDefaults,
    handleCreateWishlist,
    handleArchiveWishlist,
    handleSendWishToShopping,
  };
}
