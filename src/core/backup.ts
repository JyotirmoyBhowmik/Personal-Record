import { z } from 'zod';
import {
  db,
  type AppSettingRecord,
  type FavoriteRecord,
  type ModuleStateRecord,
  type RecentVisitRecord,
  type VaultItemRecord,
} from '../lib/db';
import { decryptString, encryptString, type EncryptedEnvelope } from '../lib/crypto';
import { isSensitiveModuleSlug, resolveCanonicalModuleId } from '../lib/sensitive-modules';
import { MODULE_REGISTRY_BY_ID } from './moduleRegistry';
import { storedNoteEntrySchema, type NoteEntry } from '../modules/notes-vault/types';
import {
  storedCatalogueItemSchema,
  storedShoppingItemSchema,
  storedShoppingListSchema,
  storedShoppingTripSchema,
  storedWishlistItemSchema,
  type CatalogueItem,
  type ShoppingItem,
  type ShoppingList,
  type ShoppingTrip,
  type WishlistItem,
} from '../modules/shopping/types';
import {
  storedOutfitSchema,
  storedWardrobeItemSchema,
  storedWardrobeWishlistSchema,
  storedWearLogSchema,
  type Outfit,
  type WardrobeItem,
  type WardrobeWishlistItem,
  type WearLog,
} from '../modules/wardrobe/types';
import {
  storedKitchenItemSchema,
  storedKitchenLogSchema,
  storedKitchenRecipeSchema,
  storedLpgEntrySchema,
  type KitchenItem,
  type KitchenLog,
  type KitchenRecipe,
  type LpgCylinderEntry,
} from '../modules/kitchen/types';
import {
  storedCarryChecklistSchema,
  storedLendRecordSchema,
  storedPersonalThingSchema,
  storedPersonalThingWishlistSchema,
  type CarryChecklist,
  type LendRecord,
  type PersonalThing,
  type PersonalThingWishlistItem,
} from '../modules/personal-things/types';
import {
  storedHomeItemSchema,
  storedHomeMaintenanceTaskSchema,
  storedHomeMoveLogSchema,
  storedHomeRoomSchema,
  storedHomeWishlistSchema,
  type HomeItem,
  type HomeMaintenanceTask,
  type HomeMoveLog,
  type HomeRoom,
  type HomeWishlistItem,
} from '../modules/home-inventory/types';

export const BACKUP_SCHEMA_VERSION = 3;

export interface VersionedBackupPayload {
  schemaVersion: number;
  app?: string;
  exportedAt: string;
  origin: string;
  moduleStates: ModuleStateRecord[];
  settings: AppSettingRecord[];
  favorites: FavoriteRecord[];
  recents: RecentVisitRecord[];
  vaultItems: VaultItemRecord[];
  notesEntries?: NoteEntry[];
  shoppingLists?: ShoppingList[];
  shoppingItems?: ShoppingItem[];
  shoppingCatalogue?: CatalogueItem[];
  shoppingTrips?: ShoppingTrip[];
  shoppingWishlist?: WishlistItem[];
  wardrobeItems?: WardrobeItem[];
  wardrobeOutfits?: Outfit[];
  wardrobeWearLogs?: WearLog[];
  wardrobeWishlist?: WardrobeWishlistItem[];
  kitchenItems?: KitchenItem[];
  kitchenLogs?: KitchenLog[];
  kitchenLpgEntries?: LpgCylinderEntry[];
  kitchenRecipes?: KitchenRecipe[];
  personalThings?: PersonalThing[];
  personalThingLends?: LendRecord[];
  personalThingChecklists?: CarryChecklist[];
  personalThingWishlist?: PersonalThingWishlistItem[];
  homeRooms?: HomeRoom[];
  homeItems?: HomeItem[];
  homeMaintenanceTasks?: HomeMaintenanceTask[];
  homeMoveLogs?: HomeMoveLog[];
  homeWishlists?: HomeWishlistItem[];
}

export type DiffStatus = 'added' | 'updated' | 'skipped';

export interface BackupDiffItem {
  id: string;
  label: string;
  status: DiffStatus;
  detail: string;
}

export interface BackupImportPreview {
  schemaVersion: number;
  exportedAt: string;
  encrypted: boolean;
  modules: BackupDiffItem[];
  vaultItems: BackupDiffItem[];
  notesEntries: BackupDiffItem[];
  shoppingRecords: BackupDiffItem[];
  wardrobeRecords: BackupDiffItem[];
  kitchenRecords: BackupDiffItem[];
  personalThingsRecords: BackupDiffItem[];
  homeInventoryRecords: BackupDiffItem[];
  settings: BackupDiffItem[];
  favorites: { added: number; skipped: number };
  recents: { added: number; updated: number; skipped: number };
  totals: {
    added: number;
    updated: number;
    skipped: number;
  };
  payload: VersionedBackupPayload;
}

export type BackupImportStrategy = 'merge' | 'add-only';

export interface BackupApplyResult {
  added: number;
  updated: number;
  skipped: number;
}

const moduleStateSchema = z.object({
  moduleId: z.string().min(1),
  data: z.unknown(),
  updatedAt: z.string(),
});

const settingSchema = z.object({
  key: z.string().min(1),
  value: z.unknown(),
});

const favoriteSchema = z.object({
  moduleId: z.string().min(1),
  addedAt: z.string(),
});

const recentSchema = z.object({
  moduleId: z.string().min(1),
  visitedAt: z.string(),
});

const vaultItemSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  category: z.enum(['Passport', 'Insurance', 'Warranty', 'PAN / Aadhaar', 'Vehicle', 'Other']),
  expiryDate: z.string(),
  reminderDays: z.number(),
  envelope: z.object({
    v: z.literal(1),
    alg: z.literal('AES-256-GCM'),
    kdf: z.literal('PBKDF2-SHA256'),
    iter: z.number(),
    salt: z.string(),
    iv: z.string(),
    ciphertext: z.string(),
  }),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const backupPayloadSchema = z.object({
  schemaVersion: z.number().int().min(1).max(BACKUP_SCHEMA_VERSION),
  app: z.string().optional(),
  exportedAt: z.string(),
  origin: z.string().optional().default('localhost'),
  moduleStates: z.array(moduleStateSchema).optional().default([]),
  settings: z.array(settingSchema).optional().default([]),
  favorites: z.array(favoriteSchema).optional().default([]),
  recents: z.array(recentSchema).optional().default([]),
  vaultItems: z.array(vaultItemSchema).optional().default([]),
  notesEntries: z.array(storedNoteEntrySchema).optional().default([]),
  shoppingLists: z.array(storedShoppingListSchema).optional().default([]),
  shoppingItems: z.array(storedShoppingItemSchema).optional().default([]),
  shoppingCatalogue: z.array(storedCatalogueItemSchema).optional().default([]),
  shoppingTrips: z.array(storedShoppingTripSchema).optional().default([]),
  shoppingWishlist: z.array(storedWishlistItemSchema).optional().default([]),
  wardrobeItems: z.array(storedWardrobeItemSchema).optional().default([]),
  wardrobeOutfits: z.array(storedOutfitSchema).optional().default([]),
  wardrobeWearLogs: z.array(storedWearLogSchema).optional().default([]),
  wardrobeWishlist: z.array(storedWardrobeWishlistSchema).optional().default([]),
  kitchenItems: z.array(storedKitchenItemSchema).optional().default([]),
  kitchenLogs: z.array(storedKitchenLogSchema).optional().default([]),
  kitchenLpgEntries: z.array(storedLpgEntrySchema).optional().default([]),
  kitchenRecipes: z.array(storedKitchenRecipeSchema).optional().default([]),
  personalThings: z.array(storedPersonalThingSchema).optional().default([]),
  personalThingLends: z.array(storedLendRecordSchema).optional().default([]),
  personalThingChecklists: z.array(storedCarryChecklistSchema).optional().default([]),
  personalThingWishlist: z.array(storedPersonalThingWishlistSchema).optional().default([]),
  homeRooms: z.array(storedHomeRoomSchema).optional().default([]),
  homeItems: z.array(storedHomeItemSchema).optional().default([]),
  homeMaintenanceTasks: z.array(storedHomeMaintenanceTaskSchema).optional().default([]),
  homeMoveLogs: z.array(storedHomeMoveLogSchema).optional().default([]),
  homeWishlists: z.array(storedHomeWishlistSchema).optional().default([]),
});

function stableStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

export async function exportVersionedBackup(
  passphrase?: string,
  options?: { requireEncrypted?: boolean },
): Promise<string> {
  const [
    moduleStates,
    settings,
    favorites,
    recents,
    vaultItems,
    notesEntries,
    shoppingLists,
    shoppingItems,
    shoppingCatalogue,
    shoppingTrips,
    shoppingWishlist,
    wardrobeItems,
    wardrobeOutfits,
    wardrobeWearLogs,
    wardrobeWishlist,
    kitchenItems,
    kitchenLogs,
    kitchenLpgEntries,
    kitchenRecipes,
    personalThings,
    personalThingLends,
    personalThingChecklists,
    personalThingWishlist,
    homeRooms,
    homeItems,
    homeMaintenanceTasks,
    homeMoveLogs,
    homeWishlists,
  ] = await Promise.all([
    db.moduleStates.toArray(),
    db.settings.toArray(),
    db.favorites.toArray(),
    db.recents.toArray(),
    db.vaultItems.toArray(),
    db.notesEntries.toArray(),
    db.shoppingLists.toArray(),
    db.shoppingItems.toArray(),
    db.shoppingCatalogue.toArray(),
    db.shoppingTrips.toArray(),
    db.shoppingWishlist.toArray(),
    db.wardrobeItems.toArray(),
    db.wardrobeOutfits.toArray(),
    db.wardrobeWearLogs.toArray(),
    db.wardrobeWishlist.toArray(),
    db.kitchenItems.toArray(),
    db.kitchenLogs.toArray(),
    db.kitchenLpgEntries.toArray(),
    db.kitchenRecipes.toArray(),
    db.personalThings.toArray(),
    db.personalThingLends.toArray(),
    db.personalThingChecklists.toArray(),
    db.personalThingWishlist.toArray(),
    db.homeRooms.toArray(),
    db.homeItems.toArray(),
    db.homeMaintenanceTasks.toArray(),
    db.homeMoveLogs.toArray(),
    db.homeWishlists.toArray(),
  ]);

  const payload: VersionedBackupPayload = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    app: 'personal-record',
    exportedAt: new Date().toISOString(),
    origin: typeof window !== 'undefined' ? window.location.hostname || 'localhost' : 'localhost',
    moduleStates,
    settings,
    favorites,
    recents,
    vaultItems,
    notesEntries,
    shoppingLists,
    shoppingItems,
    shoppingCatalogue,
    shoppingTrips,
    shoppingWishlist,
    wardrobeItems,
    wardrobeOutfits,
    wardrobeWearLogs,
    wardrobeWishlist,
    kitchenItems,
    kitchenLogs,
    kitchenLpgEntries,
    kitchenRecipes,
    personalThings,
    personalThingLends,
    personalThingChecklists,
    personalThingWishlist,
    homeRooms,
    homeItems,
    homeMaintenanceTasks,
    homeMoveLogs,
    homeWishlists,
  };

  const cleanPassphrase = passphrase?.trim() || '';
  const hasSensitiveData =
    vaultItems.length > 0 ||
    notesEntries.length > 0 ||
    moduleStates.some((m) => isSensitiveModuleSlug(m.moduleId));

  if ((hasSensitiveData || options?.requireEncrypted) && !cleanPassphrase) {
    throw new Error(
      'Encryption passphrase is required when exporting sensitive modules (vault, notes, secrets). Plain JSON export is blocked.',
    );
  }

  if (cleanPassphrase.length > 0) {
    if (cleanPassphrase.length < 4) {
      throw new Error('Encryption passphrase must be at least 4 characters.');
    }
    const envelope = await encryptString(JSON.stringify(payload), cleanPassphrase);
    return JSON.stringify(
      {
        schemaVersion: BACKUP_SCHEMA_VERSION,
        encrypted: true,
        envelope,
      },
      null,
      2,
    );
  }

  return JSON.stringify(
    {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      encrypted: false,
      payload,
    },
    null,
    2,
  );
}

/**
 * Parses and validates an incoming backup file, comparing every item against
 * local IndexedDB state WITHOUT modifying anything.
 */
export async function previewBackupImport(
  rawJson: string,
  passphrase?: string,
): Promise<BackupImportPreview> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Invalid JSON file. Please select a valid backup export.');
  }

  const root = parsed as Record<string, unknown>;
  let encrypted = false;
  let candidatePayload: unknown;

  if (root?.encrypted && root?.envelope) {
    encrypted = true;
    if (!passphrase || !passphrase.trim()) {
      throw new Error('This backup is encrypted. Enter the decryption passphrase first.');
    }
    try {
      const decrypted = await decryptString(root.envelope as EncryptedEnvelope, passphrase.trim());
      candidatePayload = JSON.parse(decrypted);
    } catch {
      throw new Error('Could not decrypt backup. Verify the passphrase and try again.');
    }
  } else if (root?.payload && typeof root.payload === 'object') {
    candidatePayload = root.payload;
  } else {
    candidatePayload = root;
  }

  const validated = backupPayloadSchema.safeParse(candidatePayload);
  if (!validated.success) {
    throw new Error('Backup format is invalid or unsupported.');
  }
  const payload = validated.data as VersionedBackupPayload;

  // Normalize favorites & recents module IDs from v1/v2 exports through the canonical alias map
  payload.favorites = payload.favorites.map((f) => ({
    ...f,
    moduleId: resolveCanonicalModuleId(f.moduleId),
  }));
  payload.recents = payload.recents.map((r) => ({
    ...r,
    moduleId: resolveCanonicalModuleId(r.moduleId),
  }));

  const [
    existingModules,
    existingVault,
    existingNotes,
    existingSettings,
    existingFavs,
    existingRecents,
    existingShopLists,
    existingShopItems,
    existingShopCat,
    existingShopTrips,
    existingShopWish,
    existingWardrobeItems,
    existingWardrobeOutfits,
    existingWardrobeLogs,
    existingWardrobeWish,
    existingKitchenItems,
    existingKitchenLogs,
    existingKitchenLpg,
    existingKitchenRecipes,
    existingPersonalThings,
    existingPersonalLends,
    existingPersonalChecklists,
    existingPersonalWishlist,
    existingHomeRooms,
    existingHomeItems,
    existingHomeTasks,
    existingHomeMoves,
    existingHomeWishlists,
  ] = await Promise.all([
    db.moduleStates.toArray(),
    db.vaultItems.toArray(),
    db.notesEntries.toArray(),
    db.settings.toArray(),
    db.favorites.toArray(),
    db.recents.toArray(),
    db.shoppingLists.toArray(),
    db.shoppingItems.toArray(),
    db.shoppingCatalogue.toArray(),
    db.shoppingTrips.toArray(),
    db.shoppingWishlist.toArray(),
    db.wardrobeItems.toArray(),
    db.wardrobeOutfits.toArray(),
    db.wardrobeWearLogs.toArray(),
    db.wardrobeWishlist.toArray(),
    db.kitchenItems.toArray(),
    db.kitchenLogs.toArray(),
    db.kitchenLpgEntries.toArray(),
    db.kitchenRecipes.toArray(),
    db.personalThings.toArray(),
    db.personalThingLends.toArray(),
    db.personalThingChecklists.toArray(),
    db.personalThingWishlist.toArray(),
    db.homeRooms.toArray(),
    db.homeItems.toArray(),
    db.homeMaintenanceTasks.toArray(),
    db.homeMoveLogs.toArray(),
    db.homeWishlists.toArray(),
  ]);

  const modMap = new Map(existingModules.map((m) => [m.moduleId, m]));
  const vaultMap = new Map(existingVault.map((v) => [v.id, v]));
  const noteMap = new Map(existingNotes.map((n) => [n.id, n]));
  const settingMap = new Map(existingSettings.map((s) => [s.key, s]));
  const favSet = new Set(existingFavs.map((f) => f.moduleId));
  const recentMap = new Map(existingRecents.map((r) => [r.moduleId, r]));
  const shopListMap = new Map(existingShopLists.map((r) => [r.id, r]));
  const shopItemMap = new Map(existingShopItems.map((r) => [r.id, r]));
  const shopCatMap = new Map(existingShopCat.map((r) => [r.id, r]));
  const shopTripMap = new Map(existingShopTrips.map((r) => [r.id, r]));
  const shopWishMap = new Map(existingShopWish.map((r) => [r.id, r]));
  const wardrobeItemMap = new Map(existingWardrobeItems.map((r) => [r.id, r]));
  const wardrobeOutfitMap = new Map(existingWardrobeOutfits.map((r) => [r.id, r]));
  const wardrobeLogMap = new Map(existingWardrobeLogs.map((r) => [r.id, r]));
  const wardrobeWishMap = new Map(existingWardrobeWish.map((r) => [r.id, r]));
  const kitchenItemMap = new Map(existingKitchenItems.map((r) => [r.id, r]));
  const kitchenLogMap = new Map(existingKitchenLogs.map((r) => [r.id, r]));
  const kitchenLpgMap = new Map(existingKitchenLpg.map((r) => [r.id, r]));
  const kitchenRecipeMap = new Map(existingKitchenRecipes.map((r) => [r.id, r]));
  const ptThingMap = new Map(existingPersonalThings.map((r) => [r.id, r]));
  const ptLendMap = new Map(existingPersonalLends.map((r) => [r.id, r]));
  const ptChecklistMap = new Map(existingPersonalChecklists.map((r) => [r.id, r]));
  const ptWishMap = new Map(existingPersonalWishlist.map((r) => [r.id, r]));
  const homeRoomMap = new Map(existingHomeRooms.map((r) => [r.id, r]));
  const homeItemMap = new Map(existingHomeItems.map((r) => [r.id, r]));
  const homeTaskMap = new Map(existingHomeTasks.map((r) => [r.id, r]));
  const homeMoveMap = new Map(existingHomeMoves.map((r) => [r.id, r]));
  const homeWishMap = new Map(existingHomeWishlists.map((r) => [r.id, r]));

  const modules: BackupDiffItem[] = payload.moduleStates.map((incoming) => {
    const label = MODULE_REGISTRY_BY_ID[incoming.moduleId]?.title ?? incoming.moduleId;
    const existing = modMap.get(incoming.moduleId);
    if (!existing) {
      return { id: incoming.moduleId, label, status: 'added', detail: 'New module dataset' };
    }
    if (stableStringify(existing.data) === stableStringify(incoming.data)) {
      return { id: incoming.moduleId, label, status: 'skipped', detail: 'Identical to local data' };
    }
    return {
      id: incoming.moduleId,
      label,
      status: 'updated',
      detail: `Local updated ${existing.updatedAt.slice(0, 10)} → Backup ${incoming.updatedAt.slice(0, 10)}`,
    };
  });

  const vaultItems: BackupDiffItem[] = payload.vaultItems.map((incoming) => {
    const existing = vaultMap.get(incoming.id);
    if (!existing) {
      return { id: incoming.id, label: incoming.title, status: 'added', detail: incoming.category };
    }
    if (
      existing.updatedAt === incoming.updatedAt &&
      existing.envelope.ciphertext === incoming.envelope.ciphertext
    ) {
      return { id: incoming.id, label: incoming.title, status: 'skipped', detail: 'Unchanged' };
    }
    return { id: incoming.id, label: incoming.title, status: 'updated', detail: 'Modified vault document' };
  });

  const notesEntries: BackupDiffItem[] = (payload.notesEntries ?? []).map((incoming) => {
    const existing = noteMap.get(incoming.id);
    if (!existing) {
      return {
        id: incoming.id,
        label: incoming.title,
        status: 'added',
        detail: `${incoming.type}${incoming.sensitive ? ' · Encrypted' : ''}`,
      };
    }
    if (stableStringify(existing) === stableStringify(incoming)) {
      return { id: incoming.id, label: incoming.title, status: 'skipped', detail: 'Unchanged' };
    }
    return { id: incoming.id, label: incoming.title, status: 'updated', detail: 'Modified note' };
  });

  const diffGeneric = <T extends { id: string }>(
    prefix: string,
    detail: string,
    incomingArr: T[] | undefined,
    existingMap: Map<string, T>,
    getLabel: (row: T) => string,
  ): BackupDiffItem[] =>
    (incomingArr ?? []).map((incoming) => {
      const existing = existingMap.get(incoming.id);
      if (!existing) {
        return { id: `${prefix}:${incoming.id}`, label: getLabel(incoming), status: 'added', detail };
      }
      if (stableStringify(existing) === stableStringify(incoming)) {
        return { id: `${prefix}:${incoming.id}`, label: getLabel(incoming), status: 'skipped', detail: 'Unchanged' };
      }
      return { id: `${prefix}:${incoming.id}`, label: getLabel(incoming), status: 'updated', detail: `Modified ${detail}` };
    });

  const shoppingRecords: BackupDiffItem[] = [
    ...diffGeneric('list', 'Shopping List', payload.shoppingLists, shopListMap, (r) => r.name),
    ...diffGeneric('item', 'Shopping Item', payload.shoppingItems, shopItemMap, (r) => r.name),
    ...diffGeneric('cat', 'Catalogue Entry', payload.shoppingCatalogue, shopCatMap, (r) => r.name),
    ...diffGeneric('trip', 'Shopping Trip', payload.shoppingTrips, shopTripMap, (r) => r.listName),
    ...diffGeneric('wish', 'Wishlist Item', payload.shoppingWishlist, shopWishMap, (r) => r.name),
  ];

  const wardrobeRecords: BackupDiffItem[] = [
    ...diffGeneric('w-item', 'Wardrobe Item', payload.wardrobeItems, wardrobeItemMap, (r) => r.name),
    ...diffGeneric('w-outfit', 'Wardrobe Outfit', payload.wardrobeOutfits, wardrobeOutfitMap, (r) => r.name),
    ...diffGeneric('w-log', 'Wear Log', payload.wardrobeWearLogs, wardrobeLogMap, (r) => r.date),
    ...diffGeneric('w-wish', 'Wardrobe Wishlist', payload.wardrobeWishlist, wardrobeWishMap, (r) => r.name),
  ];

  const kitchenRecords: BackupDiffItem[] = [
    ...diffGeneric('k-item', 'Kitchen Item', payload.kitchenItems, kitchenItemMap, (r) => r.name),
    ...diffGeneric('k-log', 'Kitchen Log', payload.kitchenLogs, kitchenLogMap, (r) => r.reason),
    ...diffGeneric('k-lpg', 'LPG Entry', payload.kitchenLpgEntries, kitchenLpgMap, (r) => r.changedDate),
    ...diffGeneric('k-recipe', 'Kitchen Recipe', payload.kitchenRecipes, kitchenRecipeMap, (r) => r.name),
  ];

  const personalThingsRecords: BackupDiffItem[] = [
    ...diffGeneric('pt-thing', 'Personal Thing', payload.personalThings, ptThingMap, (r) => r.name),
    ...diffGeneric('pt-lend', 'Lend Record', payload.personalThingLends, ptLendMap, (r) => r.person),
    ...diffGeneric('pt-chk', 'Carry Checklist', payload.personalThingChecklists, ptChecklistMap, (r) => r.name),
    ...diffGeneric('pt-wish', 'Personal Thing Wishlist', payload.personalThingWishlist, ptWishMap, (r) => r.name),
  ];

  const homeInventoryRecords: BackupDiffItem[] = [
    ...diffGeneric('hi-room', 'Home Room', payload.homeRooms, homeRoomMap, (r) => r.name),
    ...diffGeneric('hi-item', 'Home Item', payload.homeItems, homeItemMap, (r) => r.name),
    ...diffGeneric('hi-task', 'Maintenance Task', payload.homeMaintenanceTasks, homeTaskMap, (r) => r.title),
    ...diffGeneric('hi-move', 'Move Log', payload.homeMoveLogs, homeMoveMap, (r) => r.itemName),
    ...diffGeneric('hi-wish', 'Home Wishlist', payload.homeWishlists, homeWishMap, (r) => r.name),
  ];

  const settings: BackupDiffItem[] = payload.settings.map((incoming) => {
    const existing = settingMap.get(incoming.key);
    if (!existing) {
      return { id: incoming.key, label: incoming.key, status: 'added', detail: 'New preference' };
    }
    if (stableStringify(existing.value) === stableStringify(incoming.value)) {
      return { id: incoming.key, label: incoming.key, status: 'skipped', detail: 'Unchanged' };
    }
    return { id: incoming.key, label: incoming.key, status: 'updated', detail: 'Preference changed' };
  });

  const favAdded = payload.favorites.filter((f) => !favSet.has(f.moduleId)).length;
  const favSkipped = payload.favorites.length - favAdded;

  let recAdded = 0;
  let recUpdated = 0;
  let recSkipped = 0;
  for (const r of payload.recents) {
    const ex = recentMap.get(r.moduleId);
    if (!ex) recAdded += 1;
    else if (ex.visitedAt === r.visitedAt) recSkipped += 1;
    else recUpdated += 1;
  }

  const countStatus = (list: BackupDiffItem[], status: DiffStatus) =>
    list.filter((i) => i.status === status).length;

  const totals = {
    added:
      countStatus(modules, 'added') +
      countStatus(vaultItems, 'added') +
      countStatus(notesEntries, 'added') +
      countStatus(shoppingRecords, 'added') +
      countStatus(wardrobeRecords, 'added') +
      countStatus(kitchenRecords, 'added') +
      countStatus(personalThingsRecords, 'added') +
      countStatus(homeInventoryRecords, 'added') +
      countStatus(settings, 'added') +
      favAdded +
      recAdded,
    updated:
      countStatus(modules, 'updated') +
      countStatus(vaultItems, 'updated') +
      countStatus(notesEntries, 'updated') +
      countStatus(shoppingRecords, 'updated') +
      countStatus(wardrobeRecords, 'updated') +
      countStatus(kitchenRecords, 'updated') +
      countStatus(personalThingsRecords, 'updated') +
      countStatus(homeInventoryRecords, 'updated') +
      countStatus(settings, 'updated') +
      recUpdated,
    skipped:
      countStatus(modules, 'skipped') +
      countStatus(vaultItems, 'skipped') +
      countStatus(notesEntries, 'skipped') +
      countStatus(shoppingRecords, 'skipped') +
      countStatus(wardrobeRecords, 'skipped') +
      countStatus(kitchenRecords, 'skipped') +
      countStatus(personalThingsRecords, 'skipped') +
      countStatus(homeInventoryRecords, 'skipped') +
      countStatus(settings, 'skipped') +
      favSkipped +
      recSkipped,
  };

  return {
    schemaVersion: payload.schemaVersion,
    exportedAt: payload.exportedAt,
    encrypted,
    modules,
    vaultItems,
    notesEntries,
    shoppingRecords,
    wardrobeRecords,
    kitchenRecords,
    personalThingsRecords,
    homeInventoryRecords,
    settings,
    favorites: { added: favAdded, skipped: favSkipped },
    recents: { added: recAdded, updated: recUpdated, skipped: recSkipped },
    totals,
    payload,
  };
}

/**
 * Applies a previously previewed import according to the user's explicit strategy.
 * - `merge`: writes both `added` and `updated` items, skipping identical items.
 * - `add-only`: writes ONLY `added` items; never overwrites existing records.
 */
export async function applyBackupImport(
  preview: BackupImportPreview,
  strategy: BackupImportStrategy = 'merge',
): Promise<BackupApplyResult> {
  const { payload } = preview;
  const modStatus = new Map(preview.modules.map((m) => [m.id, m.status]));
  const vaultStatus = new Map(preview.vaultItems.map((v) => [v.id, v.status]));
  const noteStatus = new Map(preview.notesEntries.map((n) => [n.id, n.status]));
  const shopStatus = new Map(preview.shoppingRecords.map((s) => [s.id, s.status]));
  const wardrobeStatus = new Map(preview.wardrobeRecords.map((w) => [w.id, w.status]));
  const kitchenStatus = new Map(preview.kitchenRecords.map((k) => [k.id, k.status]));
  const ptStatus = new Map(preview.personalThingsRecords.map((p) => [p.id, p.status]));
  const hiStatus = new Map(preview.homeInventoryRecords.map((h) => [h.id, h.status]));
  const settingStatus = new Map(preview.settings.map((s) => [s.id, s.status]));

  const shouldWrite = (status: DiffStatus | undefined): boolean => {
    if (status === 'added') return true;
    if (status === 'updated') return strategy === 'merge';
    return false;
  };

  let added = 0;
  let updated = 0;
  let skipped = 0;

  await db.transaction(
    'rw',
    [
      db.moduleStates,
      db.settings,
      db.favorites,
      db.recents,
      db.vaultItems,
      db.notesEntries,
      db.shoppingLists,
      db.shoppingItems,
      db.shoppingCatalogue,
      db.shoppingTrips,
      db.shoppingWishlist,
      db.wardrobeItems,
      db.wardrobeOutfits,
      db.wardrobeWearLogs,
      db.wardrobeWishlist,
      db.kitchenItems,
      db.kitchenLogs,
      db.kitchenLpgEntries,
      db.kitchenRecipes,
      db.personalThings,
      db.personalThingLends,
      db.personalThingChecklists,
      db.personalThingWishlist,
      db.homeRooms,
      db.homeItems,
      db.homeMaintenanceTasks,
      db.homeMoveLogs,
      db.homeWishlists,
    ],
    async () => {
      for (const m of payload.moduleStates) {
        const st = modStatus.get(m.moduleId);
        if (shouldWrite(st)) {
          await db.moduleStates.put(m);
          if (st === 'added') added += 1;
          else updated += 1;
        } else {
          skipped += 1;
        }
      }

      for (const v of payload.vaultItems) {
        const st = vaultStatus.get(v.id);
        if (shouldWrite(st)) {
          await db.vaultItems.put(v);
          if (st === 'added') added += 1;
          else updated += 1;
        } else {
          skipped += 1;
        }
      }

      for (const n of payload.notesEntries ?? []) {
        const st = noteStatus.get(n.id);
        if (shouldWrite(st)) {
          await db.notesEntries.put(n);
          if (st === 'added') added += 1;
          else updated += 1;
        } else {
          skipped += 1;
        }
      }

      const writeShopTable = async <T extends { id: string }>(
        prefix: string,
        rows: T[] | undefined,
        putFn: (row: T) => Promise<unknown>,
      ) => {
        for (const row of rows ?? []) {
          const st = shopStatus.get(`${prefix}:${row.id}`);
          if (shouldWrite(st)) {
            await putFn(row);
            if (st === 'added') added += 1;
            else updated += 1;
          } else {
            skipped += 1;
          }
        }
      };

      await writeShopTable('list', payload.shoppingLists, (r) => db.shoppingLists.put(r));
      await writeShopTable('item', payload.shoppingItems, (r) => db.shoppingItems.put(r));
      await writeShopTable('cat', payload.shoppingCatalogue, (r) => db.shoppingCatalogue.put(r));
      await writeShopTable('trip', payload.shoppingTrips, (r) => db.shoppingTrips.put(r));
      await writeShopTable('wish', payload.shoppingWishlist, (r) => db.shoppingWishlist.put(r));

      const writeWardrobeTable = async <T extends { id: string }>(
        prefix: string,
        rows: T[] | undefined,
        putFn: (row: T) => Promise<unknown>,
      ) => {
        for (const row of rows ?? []) {
          const st = wardrobeStatus.get(`${prefix}:${row.id}`);
          if (shouldWrite(st)) {
            await putFn(row);
            if (st === 'added') added += 1;
            else updated += 1;
          } else {
            skipped += 1;
          }
        }
      };

      await writeWardrobeTable('w-item', payload.wardrobeItems, (r) => db.wardrobeItems.put(r));
      await writeWardrobeTable('w-outfit', payload.wardrobeOutfits, (r) => db.wardrobeOutfits.put(r));
      await writeWardrobeTable('w-log', payload.wardrobeWearLogs, (r) => db.wardrobeWearLogs.put(r));
      await writeWardrobeTable('w-wish', payload.wardrobeWishlist, (r) => db.wardrobeWishlist.put(r));

      const writeKitchenTable = async <T extends { id: string }>(
        prefix: string,
        rows: T[] | undefined,
        putFn: (row: T) => Promise<unknown>,
      ) => {
        for (const row of rows ?? []) {
          const st = kitchenStatus.get(`${prefix}:${row.id}`);
          if (shouldWrite(st)) {
            await putFn(row);
            if (st === 'added') added += 1;
            else updated += 1;
          } else {
            skipped += 1;
          }
        }
      };

      await writeKitchenTable('k-item', payload.kitchenItems, (r) =>
        db.kitchenItems.put({
          ...r,
          baselineQuantity:
            r.baselineQuantity !== undefined ? r.baselineQuantity : r.currentQuantity,
        }),
      );
      await writeKitchenTable('k-log', payload.kitchenLogs, (r) => db.kitchenLogs.put(r));
      await writeKitchenTable('k-lpg', payload.kitchenLpgEntries, (r) => db.kitchenLpgEntries.put(r));
      await writeKitchenTable('k-recipe', payload.kitchenRecipes, (r) => db.kitchenRecipes.put(r));

      const writePersonalThingsTable = async <T extends { id: string }>(
        prefix: string,
        rows: T[] | undefined,
        putFn: (row: T) => Promise<unknown>,
      ) => {
        for (const row of rows ?? []) {
          const st = ptStatus.get(`${prefix}:${row.id}`);
          if (shouldWrite(st)) {
            await putFn(row);
            if (st === 'added') added += 1;
            else updated += 1;
          } else {
            skipped += 1;
          }
        }
      };

      await writePersonalThingsTable('pt-thing', payload.personalThings, (r) =>
        db.personalThings.put(r),
      );
      await writePersonalThingsTable('pt-lend', payload.personalThingLends, (r) =>
        db.personalThingLends.put(r),
      );
      await writePersonalThingsTable('pt-chk', payload.personalThingChecklists, (r) =>
        db.personalThingChecklists.put(r),
      );
      await writePersonalThingsTable('pt-wish', payload.personalThingWishlist, (r) =>
        db.personalThingWishlist.put(r),
      );

      const writeHomeInventoryTable = async <T extends { id: string }>(
        prefix: string,
        rows: T[] | undefined,
        putFn: (row: T) => Promise<unknown>,
      ) => {
        for (const row of rows ?? []) {
          const st = hiStatus.get(`${prefix}:${row.id}`);
          if (shouldWrite(st)) {
            await putFn(row);
            if (st === 'added') added += 1;
            else updated += 1;
          } else {
            skipped += 1;
          }
        }
      };

      await writeHomeInventoryTable('hi-room', payload.homeRooms, (r) => db.homeRooms.put(r));
      await writeHomeInventoryTable('hi-item', payload.homeItems, (r) => db.homeItems.put(r));
      await writeHomeInventoryTable('hi-task', payload.homeMaintenanceTasks, (r) =>
        db.homeMaintenanceTasks.put(r),
      );
      await writeHomeInventoryTable('hi-move', payload.homeMoveLogs, (r) => db.homeMoveLogs.put(r));
      await writeHomeInventoryTable('hi-wish', payload.homeWishlists, (r) =>
        db.homeWishlists.put(r),
      );

      for (const s of payload.settings) {
        const st = settingStatus.get(s.key);
        if (shouldWrite(st)) {
          await db.settings.put(s);
          if (st === 'added') added += 1;
          else updated += 1;
        } else {
          skipped += 1;
        }
      }

      const existingFavs = new Set((await db.favorites.toArray()).map((f) => f.moduleId));
      for (const f of payload.favorites) {
        if (!existingFavs.has(f.moduleId)) {
          await db.favorites.put(f);
          added += 1;
        } else {
          skipped += 1;
        }
      }

      const existingRecents = new Map((await db.recents.toArray()).map((r) => [r.moduleId, r]));
      for (const r of payload.recents) {
        const ex = existingRecents.get(r.moduleId);
        if (!ex) {
          await db.recents.put(r);
          added += 1;
        } else if (strategy === 'merge' && ex.visitedAt !== r.visitedAt) {
          await db.recents.put(r);
          updated += 1;
        } else {
          skipped += 1;
        }
      }
    },
  );

  return { added, updated, skipped };
}
