import Dexie, { type Table } from 'dexie';
import { decryptString, encryptString, type EncryptedEnvelope } from './crypto';
import type { NoteEntry } from '../modules/notes-vault/types';
import type {
  CatalogueItem,
  ShoppingItem,
  ShoppingList,
  ShoppingTrip,
  WishlistItem,
} from '../modules/shopping/types';
import type {
  Outfit,
  WardrobeItem,
  WardrobePhotoRecord,
  WardrobeWishlistItem,
  WearLog,
} from '../modules/wardrobe/types';
import type {
  KitchenItem,
  KitchenLog,
  KitchenRecipe,
  LpgCylinderEntry,
} from '../modules/kitchen/types';
import type {
  CarryChecklist,
  LendRecord,
  PersonalThing,
  PersonalThingAttachment,
  PersonalThingWishlistItem,
} from '../modules/personal-things/types';
import type {
  HomeAttachment,
  HomeItem,
  HomeMaintenanceTask,
  HomeMoveLog,
  HomeRoom,
  HomeWishlistItem,
} from '../modules/home-inventory/types';

export interface ModuleStateRecord {
  moduleId: string;
  data: unknown;
  updatedAt: string;
}

export interface AppSettingRecord {
  key: string;
  value: unknown;
}

export interface RecentVisitRecord {
  moduleId: string;
  visitedAt: string;
}

export interface FavoriteRecord {
  moduleId: string;
  addedAt: string;
}

export interface VaultItemRecord {
  id: string;
  title: string;
  category: 'Passport' | 'Insurance' | 'Warranty' | 'PAN / Aadhaar' | 'Vehicle' | 'Other';
  expiryDate: string;
  reminderDays: number;
  envelope: EncryptedEnvelope;
  holderName?: string;
  issueDate?: string;
  packs?: string[];
  hasAttachment?: boolean;
  attachmentName?: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface OfflineWriteQueueEntry {
  id: string;
  moduleSlug: string;
  recordId: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  endpoint: string;
  payload?: Record<string, unknown>;
  expectedUpdatedAt?: string | null;
  createdAt: string;
  status: 'pending' | 'syncing' | 'failed';
  lastError?: string | null;
}

export interface OfflineConflictEntry {
  id: string;
  queueItemId: string;
  moduleSlug: string;
  recordId: string;
  endpoint: string;
  clientPayload: Record<string, unknown>;
  serverRecord: Record<string, unknown>;
  expectedUpdatedAt?: string | null;
  conflictedFields: string[];
  detectedAt: string;
}

class HubDatabase extends Dexie {
  moduleStates!: Table<ModuleStateRecord, string>;
  settings!: Table<AppSettingRecord, string>;
  recents!: Table<RecentVisitRecord, string>;
  favorites!: Table<FavoriteRecord, string>;
  vaultItems!: Table<VaultItemRecord, string>;
  notesEntries!: Table<NoteEntry, string>;
  shoppingLists!: Table<ShoppingList, string>;
  shoppingItems!: Table<ShoppingItem, string>;
  shoppingCatalogue!: Table<CatalogueItem, string>;
  shoppingTrips!: Table<ShoppingTrip, string>;
  shoppingWishlist!: Table<WishlistItem, string>;
  wardrobeItems!: Table<WardrobeItem, string>;
  wardrobeOutfits!: Table<Outfit, string>;
  wardrobeWearLogs!: Table<WearLog, string>;
  wardrobeWishlist!: Table<WardrobeWishlistItem, string>;
  wardrobePhotos!: Table<WardrobePhotoRecord, string>;
  kitchenItems!: Table<KitchenItem, string>;
  kitchenLogs!: Table<KitchenLog, string>;
  kitchenLpgEntries!: Table<LpgCylinderEntry, string>;
  kitchenRecipes!: Table<KitchenRecipe, string>;
  personalThings!: Table<PersonalThing, string>;
  personalThingLends!: Table<LendRecord, string>;
  personalThingChecklists!: Table<CarryChecklist, string>;
  personalThingWishlist!: Table<PersonalThingWishlistItem, string>;
  personalThingAttachments!: Table<PersonalThingAttachment, string>;
  homeRooms!: Table<HomeRoom, string>;
  homeItems!: Table<HomeItem, string>;
  homeMaintenanceTasks!: Table<HomeMaintenanceTask, string>;
  homeMoveLogs!: Table<HomeMoveLog, string>;
  homeWishlists!: Table<HomeWishlistItem, string>;
  homeAttachments!: Table<HomeAttachment, string>;
  offlineWriteQueue!: Table<OfflineWriteQueueEntry, string>;
  offlineConflicts!: Table<OfflineConflictEntry, string>;

  constructor() {
    super('PersonalRecordCacheDB');
    this.version(1).stores({
      moduleStates: 'moduleId, updatedAt',
      settings: 'key',
      recents: 'moduleId, visitedAt',
      favorites: 'moduleId, addedAt',
      vaultItems: 'id, category, expiryDate, updatedAt',
    });
    this.version(2).stores({
      moduleStates: 'moduleId, updatedAt',
      settings: 'key',
      recents: 'moduleId, visitedAt',
      favorites: 'moduleId, addedAt',
      vaultItems: 'id, category, expiryDate, updatedAt',
      notesEntries: 'id, type, *tags, pinned, updatedAt, archived, deletedAt',
    });
    this.version(3).stores({
      moduleStates: 'moduleId, updatedAt',
      settings: 'key',
      recents: 'moduleId, visitedAt',
      favorites: 'moduleId, addedAt',
      vaultItems: 'id, category, expiryDate, updatedAt',
      notesEntries: 'id, type, *tags, pinned, updatedAt, archived, deletedAt',
      shoppingLists: 'id, status, updatedAt, archived',
      shoppingItems: 'id, listId, category, priority, checked, source, updatedAt, archived',
      shoppingCatalogue: 'id, nameKey, category, timesBought, updatedAt',
      shoppingTrips: 'id, listId, completedAt',
      shoppingWishlist: 'id, category, updatedAt, archived',
    });
    this.version(4).stores({
      moduleStates: 'moduleId, updatedAt',
      settings: 'key',
      recents: 'moduleId, visitedAt',
      favorites: 'moduleId, addedAt',
      vaultItems: 'id, category, expiryDate, updatedAt',
      notesEntries: 'id, type, *tags, pinned, updatedAt, archived, deletedAt',
      shoppingLists: 'id, status, updatedAt, archived',
      shoppingItems: 'id, listId, category, priority, checked, source, updatedAt, archived',
      shoppingCatalogue: 'id, nameKey, category, timesBought, updatedAt',
      shoppingTrips: 'id, listId, completedAt',
      shoppingWishlist: 'id, category, updatedAt, archived',
      wardrobeItems: 'id, category, status, season, location, *tags, updatedAt, archived',
      wardrobeOutfits: 'id, occasion, season, updatedAt, archived',
      wardrobeWearLogs: 'id, itemId, outfitId, date',
      wardrobeWishlist: 'id, category, updatedAt, archived',
      wardrobePhotos: 'id, ownerId, ownerType, updatedAt',
    });
    this.version(5).stores({
      moduleStates: 'moduleId, updatedAt',
      settings: 'key',
      recents: 'moduleId, visitedAt',
      favorites: 'moduleId, addedAt',
      vaultItems: 'id, category, expiryDate, updatedAt',
      notesEntries: 'id, type, *tags, pinned, updatedAt, archived, deletedAt',
      shoppingLists: 'id, status, updatedAt, archived',
      shoppingItems: 'id, listId, category, priority, checked, source, updatedAt, archived',
      shoppingCatalogue: 'id, nameKey, category, timesBought, updatedAt',
      shoppingTrips: 'id, listId, completedAt',
      shoppingWishlist: 'id, category, updatedAt, archived',
      wardrobeItems: 'id, category, status, season, location, *tags, updatedAt, archived',
      wardrobeOutfits: 'id, occasion, season, updatedAt, archived',
      wardrobeWearLogs: 'id, itemId, outfitId, date',
      wardrobeWishlist: 'id, category, updatedAt, archived',
      wardrobePhotos: 'id, ownerId, ownerType, updatedAt',
      kitchenItems: 'id, type, category, storageLocation, expiryDate, *tags, updatedAt, archived',
      kitchenLogs: 'id, itemId, reason, date',
      kitchenLpgEntries: 'id, changedDate, updatedAt, archived',
      kitchenRecipes: 'id, *tags, updatedAt, archived',
    });
    this.version(6).stores({
      moduleStates: 'moduleId, updatedAt',
      settings: 'key',
      recents: 'moduleId, visitedAt',
      favorites: 'moduleId, addedAt',
      vaultItems: 'id, category, expiryDate, updatedAt',
      notesEntries: 'id, type, *tags, pinned, updatedAt, archived, deletedAt',
      shoppingLists: 'id, status, updatedAt, archived',
      shoppingItems: 'id, listId, category, priority, checked, source, updatedAt, archived',
      shoppingCatalogue: 'id, nameKey, category, timesBought, updatedAt',
      shoppingTrips: 'id, listId, completedAt',
      shoppingWishlist: 'id, category, updatedAt, archived',
      wardrobeItems: 'id, category, status, season, location, *tags, updatedAt, archived',
      wardrobeOutfits: 'id, occasion, season, updatedAt, archived',
      wardrobeWearLogs: 'id, itemId, outfitId, date',
      wardrobeWishlist: 'id, category, updatedAt, archived',
      wardrobePhotos: 'id, ownerId, ownerType, updatedAt',
      kitchenItems: 'id, type, category, storageLocation, expiryDate, *tags, updatedAt, archived',
      kitchenLogs: 'id, itemId, reason, date',
      kitchenLpgEntries: 'id, changedDate, updatedAt, archived',
      kitchenRecipes: 'id, *tags, updatedAt, archived',
      personalThings: 'id, category, status, currentLocation, carryItem, warrantyExpiry, *tags, updatedAt, archived',
      personalThingLends: 'id, thingId, direction, expectedReturn, returnedOn, updatedAt, archived',
      personalThingChecklists: 'id, *tags, updatedAt, archived',
      personalThingWishlist: 'id, category, updatedAt, archived',
      personalThingAttachments: 'id, thingId, kind, updatedAt',
    });
    this.version(7).stores({
      moduleStates: 'moduleId, updatedAt',
      settings: 'key',
      recents: 'moduleId, visitedAt',
      favorites: 'moduleId, addedAt',
      vaultItems: 'id, category, expiryDate, updatedAt',
      notesEntries: 'id, type, *tags, pinned, updatedAt, archived, deletedAt',
      shoppingLists: 'id, status, updatedAt, archived',
      shoppingItems: 'id, listId, category, priority, checked, source, updatedAt, archived',
      shoppingCatalogue: 'id, nameKey, category, timesBought, updatedAt',
      shoppingTrips: 'id, listId, completedAt',
      shoppingWishlist: 'id, category, updatedAt, archived',
      wardrobeItems: 'id, category, status, season, location, *tags, updatedAt, archived',
      wardrobeOutfits: 'id, occasion, season, updatedAt, archived',
      wardrobeWearLogs: 'id, itemId, outfitId, date',
      wardrobeWishlist: 'id, category, updatedAt, archived',
      wardrobePhotos: 'id, ownerId, ownerType, updatedAt',
      kitchenItems: 'id, type, category, storageLocation, expiryDate, *tags, updatedAt, archived',
      kitchenLogs: 'id, itemId, reason, date',
      kitchenLpgEntries: 'id, changedDate, updatedAt, archived',
      kitchenRecipes: 'id, *tags, updatedAt, archived',
      personalThings: 'id, category, status, currentLocation, carryItem, warrantyExpiry, *tags, updatedAt, archived',
      personalThingLends: 'id, thingId, direction, expectedReturn, returnedOn, updatedAt, archived',
      personalThingChecklists: 'id, *tags, updatedAt, archived',
      personalThingWishlist: 'id, category, updatedAt, archived',
      personalThingAttachments: 'id, thingId, kind, updatedAt',
      homeRooms: 'id, type, order, updatedAt, archived',
      homeItems: 'id, roomId, zoneId, category, status, warrantyExpiry, *tags, updatedAt, archived',
      homeMaintenanceTasks: 'id, itemId, nextDue, updatedAt, archived',
      homeMoveLogs: 'id, itemId, fromRoomId, toRoomId, movedAt',
      homeWishlists: 'id, roomId, updatedAt, archived',
      homeAttachments: 'id, ownerId, ownerType, kind, updatedAt',
    });
    this.version(8).stores({
      moduleStates: 'moduleId, updatedAt',
      settings: 'key',
      recents: 'moduleId, visitedAt',
      favorites: 'moduleId, addedAt',
      vaultItems: 'id, category, expiryDate, updatedAt',
      notesEntries: 'id, type, *tags, pinned, updatedAt, archived, deletedAt',
      shoppingLists: 'id, status, updatedAt, archived',
      shoppingItems: 'id, listId, category, priority, checked, source, updatedAt, archived',
      shoppingCatalogue: 'id, nameKey, category, timesBought, updatedAt',
      shoppingTrips: 'id, listId, completedAt',
      shoppingWishlist: 'id, category, updatedAt, archived',
      wardrobeItems: 'id, category, status, season, location, *tags, updatedAt, archived',
      wardrobeOutfits: 'id, occasion, season, updatedAt, archived',
      wardrobeWearLogs: 'id, itemId, outfitId, date',
      wardrobeWishlist: 'id, category, updatedAt, archived',
      wardrobePhotos: 'id, ownerId, ownerType, updatedAt',
      kitchenItems: 'id, type, category, storageLocation, expiryDate, *tags, updatedAt, archived',
      kitchenLogs: 'id, itemId, reason, date',
      kitchenLpgEntries: 'id, changedDate, updatedAt, archived',
      kitchenRecipes: 'id, *tags, updatedAt, archived',
      personalThings: 'id, category, status, currentLocation, carryItem, warrantyExpiry, *tags, updatedAt, archived',
      personalThingLends: 'id, thingId, direction, expectedReturn, returnedOn, updatedAt, archived',
      personalThingChecklists: 'id, *tags, updatedAt, archived',
      personalThingWishlist: 'id, category, updatedAt, archived',
      personalThingAttachments: 'id, thingId, kind, updatedAt',
      homeRooms: 'id, type, order, updatedAt, archived',
      homeItems: 'id, roomId, zoneId, category, status, warrantyExpiry, *tags, updatedAt, archived',
      homeMaintenanceTasks: 'id, itemId, nextDue, updatedAt, archived',
      homeMoveLogs: 'id, itemId, fromRoomId, toRoomId, movedAt',
      homeWishlists: 'id, roomId, updatedAt, archived',
      homeAttachments: 'id, ownerId, ownerType, kind, updatedAt',
      offlineWriteQueue: 'id, moduleSlug, recordId, method, createdAt, status',
      offlineConflicts: 'id, moduleSlug, recordId, detectedAt',
    });
  }
}

export const db = new HubDatabase();

export async function getModuleData<T>(moduleId: string, fallback: T): Promise<T> {
  const record = await db.moduleStates.get(moduleId);
  if (!record) return fallback;
  return record.data as T;
}

export async function saveModuleData<T>(moduleId: string, data: T): Promise<void> {
  await db.moduleStates.put({
    moduleId,
    data,
    updatedAt: new Date().toISOString(),
  });
}

export async function recordModuleVisit(moduleId: string): Promise<void> {
  await db.recents.put({
    moduleId,
    visitedAt: new Date().toISOString(),
  });
}

export async function toggleFavoriteModule(moduleId: string): Promise<boolean> {
  const existing = await db.favorites.get(moduleId);
  if (existing) {
    await db.favorites.delete(moduleId);
    return false;
  }
  await db.favorites.put({ moduleId, addedAt: new Date().toISOString() });
  return true;
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const rec = await db.settings.get(key);
  return rec ? (rec.value as T) : fallback;
}

export async function setSetting<T>(key: string, value: T): Promise<void> {
  await db.settings.put({ key, value });
}

export interface FullBackupPayload {
  schemaVersion: 1;
  exportedAt: string;
  origin: string;
  moduleStates: ModuleStateRecord[];
  settings: AppSettingRecord[];
  favorites: FavoriteRecord[];
  recents: RecentVisitRecord[];
  vaultItems: VaultItemRecord[];
}

export async function exportAllData(passphrase?: string): Promise<string> {
  const payload: FullBackupPayload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    origin: typeof window !== 'undefined' ? window.location.hostname || 'localhost' : 'localhost',
    moduleStates: await db.moduleStates.toArray(),
    settings: await db.settings.toArray(),
    favorites: await db.favorites.toArray(),
    recents: await db.recents.toArray(),
    vaultItems: await db.vaultItems.toArray(),
  };

  if (passphrase && passphrase.trim().length >= 4) {
    const encrypted = await encryptString(JSON.stringify(payload), passphrase.trim());
    return JSON.stringify({ encrypted: true, envelope: encrypted }, null, 2);
  }
  return JSON.stringify({ encrypted: false, payload }, null, 2);
}

export async function importAllData(rawJson: string, passphrase?: string): Promise<{ importedModules: number; importedVault: number }> {
  const parsed = JSON.parse(rawJson);
  let payload: FullBackupPayload;

  if (parsed?.encrypted && parsed?.envelope) {
    if (!passphrase) {
      throw new Error('This backup is encrypted. Please enter the passphrase to decrypt it.');
    }
    const decrypted = await decryptString(parsed.envelope as EncryptedEnvelope, passphrase);
    payload = JSON.parse(decrypted) as FullBackupPayload;
  } else if (parsed?.payload?.schemaVersion === 1) {
    payload = parsed.payload as FullBackupPayload;
  } else if (parsed?.schemaVersion === 1) {
    payload = parsed as FullBackupPayload;
  } else {
    throw new Error('Unrecognized backup format.');
  }

  await db.transaction('rw', [db.moduleStates, db.settings, db.favorites, db.recents, db.vaultItems], async () => {
    if (Array.isArray(payload.moduleStates)) await db.moduleStates.bulkPut(payload.moduleStates);
    if (Array.isArray(payload.settings)) await db.settings.bulkPut(payload.settings);
    if (Array.isArray(payload.favorites)) await db.favorites.bulkPut(payload.favorites);
    if (Array.isArray(payload.recents)) await db.recents.bulkPut(payload.recents);
    if (Array.isArray(payload.vaultItems)) await db.vaultItems.bulkPut(payload.vaultItems);
  });

  return {
    importedModules: payload.moduleStates?.length ?? 0,
    importedVault: payload.vaultItems?.length ?? 0,
  };
}
