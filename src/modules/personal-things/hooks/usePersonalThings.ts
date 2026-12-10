import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { toast } from 'sonner';
import { db } from '../../../lib/db';
import {
  computeValueSummary,
  getActiveLends,
  getDueMaintenanceAlerts,
  getOverdueLends,
  getWarrantyBuckets,
} from '../engine';
import {
  addMaintenanceTask,
  addPersonalThingCategory,
  addPhotoToPersonalThing,
  addStarterCarryChecklists,
  archiveLendRecord,
  archivePersonalThing,
  archivePersonalThingWishlistItem,
  completeMaintenanceTask,
  createCarryChecklist,
  createLendRecord,
  createPersonalThing,
  createPersonalThingWishlistItem,
  decryptSerialNumber,
  duplicateCarryChecklist,
  getPersonalThingCategories,
  hasSerialVaultPassphrase,
  markLendReturned,
  removeInvoiceFromPersonalThing,
  removeMaintenanceTask,
  removePhotoFromPersonalThing,
  resetCarryChecklist,
  restoreLendRecord,
  restorePersonalThing,
  restorePersonalThingWishlistItem,
  sendPersonalThingWishToShopping,
  setInvoiceForPersonalThing,
  toggleCarryChecklistItem,
  undoMarkLendReturned,
  updateCarryChecklist,
  updatePersonalThing,
  verifySerialVaultPassphrase,
} from '../storage';
import { hydratePersonalThingsFromPostgres } from '../postgresSync';
import {
  DEFAULT_PERSONAL_THING_CATEGORIES,
  type CarryChecklistDraft,
  type LendRecordDraft,
  type PersonalThing,
  type PersonalThingAttachment,
  type PersonalThingDraft,
  type PersonalThingWishlistDraft,
} from '../types';

const SERIAL_AUTO_LOCK_MS = 10 * 60 * 1000; // 10 minutes idle auto-lock

export function usePersonalThings() {
  useEffect(() => {
    void hydratePersonalThingsFromPostgres();
  }, []);

  const things = useLiveQuery(
    () => db.personalThings.orderBy('updatedAt').reverse().toArray(),
    [],
    [],
  );
  const lends = useLiveQuery(
    () => db.personalThingLends.orderBy('updatedAt').reverse().toArray(),
    [],
    [],
  );
  const checklists = useLiveQuery(
    () => db.personalThingChecklists.orderBy('updatedAt').reverse().toArray(),
    [],
    [],
  );
  const wishlist = useLiveQuery(
    () => db.personalThingWishlist.orderBy('updatedAt').reverse().toArray(),
    [],
    [],
  );
  const attachments = useLiveQuery(() => db.personalThingAttachments.toArray(), [], []);

  const [categories, setCategories] = useState<string[]>([...DEFAULT_PERSONAL_THING_CATEGORIES]);
  const [hasVaultPassphrase, setHasVaultPassphrase] = useState(false);
  const [vaultPassphrase, setVaultPassphrase] = useState<string | null>(null);
  const lockTimerRef = useRef<number | null>(null);

  const refreshMeta = useCallback(async () => {
    const [cats, hasPass] = await Promise.all([
      getPersonalThingCategories(),
      hasSerialVaultPassphrase(),
    ]);
    setCategories(cats);
    setHasVaultPassphrase(hasPass);
  }, []);

  useEffect(() => {
    void refreshMeta();
  }, [refreshMeta]);

  const lockSerialVault = useCallback(() => {
    setVaultPassphrase(null);
    if (lockTimerRef.current) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }
  }, []);

  const unlockSerialVault = useCallback(
    async (candidate: string): Promise<boolean> => {
      const ok = await verifySerialVaultPassphrase(candidate);
      if (!ok) return false;
      setVaultPassphrase(candidate);
      setHasVaultPassphrase(true);
      if (lockTimerRef.current) window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = window.setTimeout(() => {
        setVaultPassphrase(null);
      }, SERIAL_AUTO_LOCK_MS);
      return true;
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (lockTimerRef.current) window.clearTimeout(lockTimerRef.current);
    };
  }, []);

  const attachmentMap = useMemo(() => {
    const map = new Map<string, PersonalThingAttachment>();
    for (const att of attachments) map.set(att.id, att);
    return map;
  }, [attachments]);

  const knownLocations = useMemo(() => {
    const set = new Set<string>();
    for (const t of things) {
      if (t.currentLocation?.trim()) set.add(t.currentLocation.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [things]);

  const warrantyBuckets = useMemo(() => getWarrantyBuckets(things), [things]);
  const activeLends = useMemo(() => getActiveLends(lends), [lends]);
  const overdueLends = useMemo(() => getOverdueLends(lends), [lends]);
  const dueMaintenance = useMemo(() => getDueMaintenanceAlerts(things), [things]);
  const valueSummary = useMemo(() => computeValueSummary(things), [things]);

  // Actions with soft-delete + Undo toasts
  const handleCreateThing = useCallback(
    async (
      draft: PersonalThingDraft,
      options?: {
        passphrase?: string;
        photoFiles?: Array<{ blob: Blob; name?: string }>;
        invoiceFile?: { blob: Blob; name?: string };
      },
    ) => {
      const effectivePass = options?.passphrase ?? vaultPassphrase ?? undefined;
      const created = await createPersonalThing(draft, {
        ...options,
        passphrase: effectivePass,
      });
      await refreshMeta();
      toast.success(`Saved "${created.name}"`);
      return created;
    },
    [refreshMeta, vaultPassphrase],
  );

  const handleUpdateThing = useCallback(
    async (
      id: string,
      patch: Partial<PersonalThingDraft>,
      options?: { passphrase?: string },
    ) => {
      const effectivePass = options?.passphrase ?? vaultPassphrase ?? undefined;
      const updated = await updatePersonalThing(id, patch, { passphrase: effectivePass });
      await refreshMeta();
      toast.success(`Updated "${updated.name}"`);
      return updated;
    },
    [refreshMeta, vaultPassphrase],
  );

  const handleArchiveThing = useCallback(async (thing: PersonalThing) => {
    await archivePersonalThing(thing.id);
    toast(`Archived "${thing.name}"`, {
      action: {
        label: 'Undo',
        onClick: () => {
          void restorePersonalThing(thing.id);
        },
      },
    });
  }, []);

  const handleRestoreThing = useCallback(async (thing: PersonalThing) => {
    await restorePersonalThing(thing.id);
    toast.success(`Restored "${thing.name}"`);
  }, []);

  const handleAddCategory = useCallback(async (name: string) => {
    const next = await addPersonalThingCategory(name);
    setCategories(next);
    return next;
  }, []);

  const handleAddPhoto = useCallback(async (thingId: string, file: File) => {
    const res = await addPhotoToPersonalThing(thingId, file, file.name);
    toast.success('Photo attached & compressed locally');
    return res;
  }, []);

  const handleRemovePhoto = useCallback(async (thingId: string, attachmentId: string) => {
    await removePhotoFromPersonalThing(thingId, attachmentId);
    toast.success('Photo removed');
  }, []);

  const handleSetInvoice = useCallback(async (thingId: string, file: File) => {
    const res = await setInvoiceForPersonalThing(thingId, file, file.name);
    toast.success(`Invoice "${file.name}" attached`);
    return res;
  }, []);

  const handleRemoveInvoice = useCallback(async (thingId: string) => {
    await removeInvoiceFromPersonalThing(thingId);
    toast.success('Invoice removed');
  }, []);

  const handleDecryptSerial = useCallback(
    async (thing: PersonalThing, explicitPassphrase?: string): Promise<string> => {
      if (!thing.encryptedSerial) {
        return thing.serialNumber ?? '';
      }
      const pass = explicitPassphrase ?? vaultPassphrase;
      if (!pass) throw new Error('Unlock your serial vault passphrase first.');
      return decryptSerialNumber(thing.encryptedSerial, pass);
    },
    [vaultPassphrase],
  );

  const handleCreateLend = useCallback(async (draft: LendRecordDraft) => {
    const rec = await createLendRecord(draft);
    toast.success(
      rec.direction === 'lent-out'
        ? `Marked lent to ${rec.person}`
        : `Logged borrowed from ${rec.person}`,
    );
    return rec;
  }, []);

  const handleMarkReturned = useCallback(async (lendId: string, person: string) => {
    await markLendReturned(lendId);
    toast.success(`Marked returned (${person})`, {
      action: {
        label: 'Undo',
        onClick: () => {
          void undoMarkLendReturned(lendId);
        },
      },
    });
  }, []);

  const handleArchiveLend = useCallback(async (lendId: string) => {
    await archiveLendRecord(lendId);
    toast('Lend record archived', {
      action: {
        label: 'Undo',
        onClick: () => {
          void restoreLendRecord(lendId);
        },
      },
    });
  }, []);

  const handleAddMaintenanceTask = useCallback(
    async (
      thingId: string,
      input: { title: string; intervalMonths: number; nextDueDate?: string; notes?: string },
    ) => {
      const updated = await addMaintenanceTask(thingId, input);
      toast.success(`Added reminder "${input.title}"`);
      return updated;
    },
    [],
  );

  const handleCompleteMaintenanceTask = useCallback(
    async (thingId: string, taskId: string, notes?: string) => {
      const updated = await completeMaintenanceTask(thingId, taskId, undefined, notes);
      toast.success('Maintenance logged & next due date updated');
      return updated;
    },
    [],
  );

  const handleRemoveMaintenanceTask = useCallback(async (thingId: string, taskId: string) => {
    await removeMaintenanceTask(thingId, taskId);
    toast.success('Maintenance reminder removed');
  }, []);

  const handleCreateChecklist = useCallback(async (draft: CarryChecklistDraft) => {
    const created = await createCarryChecklist(draft);
    toast.success(`Created checklist "${created.name}"`);
    return created;
  }, []);

  const handleUpdateChecklist = useCallback(
    async (id: string, patch: Partial<CarryChecklistDraft> & { archived?: boolean }) => {
      return updateCarryChecklist(id, patch);
    },
    [],
  );

  const handleToggleChecklistItem = useCallback(async (checklistId: string, itemId: string) => {
    return toggleCarryChecklistItem(checklistId, itemId);
  }, []);

  const handleResetChecklist = useCallback(async (checklistId: string, name: string) => {
    await resetCarryChecklist(checklistId);
    toast.success(`Reset "${name}" — ready for next run`);
  }, []);

  const handleDuplicateChecklist = useCallback(async (checklistId: string, newName?: string) => {
    const copy = await duplicateCarryChecklist(checklistId, newName);
    toast.success(`Duplicated as "${copy.name}"`);
    return copy;
  }, []);

  const handleArchiveChecklist = useCallback(async (checklistId: string, name: string) => {
    await updateCarryChecklist(checklistId, { archived: true });
    toast(`Archived "${name}"`, {
      action: {
        label: 'Undo',
        onClick: () => {
          void updateCarryChecklist(checklistId, { archived: false });
        },
      },
    });
  }, []);

  const handleAddStarterChecklists = useCallback(async () => {
    await addStarterCarryChecklists();
    toast.success('Added Office bag, Travel bag, and Gym bag checklists');
  }, []);

  const handleCreateWishlistItem = useCallback(async (draft: PersonalThingWishlistDraft) => {
    const item = await createPersonalThingWishlistItem(draft);
    toast.success(`Added "${item.name}" to wishlist`);
    return item;
  }, []);

  const handleArchiveWishlistItem = useCallback(async (id: string, name: string) => {
    await archivePersonalThingWishlistItem(id);
    toast(`Removed "${name}" from wishlist`, {
      action: {
        label: 'Undo',
        onClick: () => {
          void restorePersonalThingWishlistItem(id);
        },
      },
    });
  }, []);

  const handleSendWishToShopping = useCallback(async (wishId: string, name: string) => {
    const res = await sendPersonalThingWishToShopping(wishId);
    toast.success(
      res.duplicateMerged
        ? `Updated quantity for "${name}" in Shopping (${res.listName})`
        : `Added "${name}" to Shopping (${res.listName})`,
    );
    return res;
  }, []);

  return {
    things,
    lends,
    checklists,
    wishlist,
    attachments,
    attachmentMap,
    categories,
    knownLocations,
    warrantyBuckets,
    activeLends,
    overdueLends,
    dueMaintenance,
    valueSummary,
    hasVaultPassphrase,
    isVaultUnlocked: Boolean(vaultPassphrase),
    vaultPassphrase,
    unlockSerialVault,
    lockSerialVault,
    handleCreateThing,
    handleUpdateThing,
    handleArchiveThing,
    handleRestoreThing,
    handleAddCategory,
    handleAddPhoto,
    handleRemovePhoto,
    handleSetInvoice,
    handleRemoveInvoice,
    handleDecryptSerial,
    handleCreateLend,
    handleMarkReturned,
    handleArchiveLend,
    handleAddMaintenanceTask,
    handleCompleteMaintenanceTask,
    handleRemoveMaintenanceTask,
    handleCreateChecklist,
    handleUpdateChecklist,
    handleToggleChecklistItem,
    handleResetChecklist,
    handleDuplicateChecklist,
    handleArchiveChecklist,
    handleAddStarterChecklists,
    handleCreateWishlistItem,
    handleArchiveWishlistItem,
    handleSendWishToShopping,
  };
}
