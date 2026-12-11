import JSZip from 'jszip';
import { db, getSetting, setSetting } from '../../lib/db';
import {
  canSyncWithServer,
  fetchCollectionFromPostgresApi,
  fetchModuleMetaState,
  notifyModuleUpdated,
  patchModuleMetaState,
} from '../../lib/postgres-sync-helper';
import { recordRecentRecord } from '../../core/moduleRegistry';
import { addToShopping } from '../../core/shoppingIntegration';
import {
  checkPassphraseVerifier,
  createPassphraseVerifier,
  decryptNotePayload,
  encryptNotePayload,
} from '../notes-vault/crypto';
import type { NotesEncryptedEnvelope } from '../notes-vault/types';
import {
  compressImageToBlob,
  type ImageCompressionDeps,
} from '../wardrobe/imageUtils';
import {
  addDaysToDateString,
  applyMaintenanceCompletion,
  buildMoveLogEntry,
  getDefaultStudyMaintenanceSpecs,
  parseHomeInventoryBundle,
  serializeHomeInventoryBundle,
  toDateString,
} from './engine';
import {
  mapPgRowToItem,
  mapPgRowToMaintenanceTask,
  mapPgRowToRoom,
  mapPgRowToWishlist,
  syncHomeItemToPostgres,
  syncHomeRoomToPostgres,
  syncHomeTaskToPostgres,
  syncHomeWishlistToPostgres,
} from './postgresSync';
import {
  DEFAULT_HOME_CATEGORIES,
  DEFAULT_HOME_ROOMS,
  homeItemDraftSchema,
  homeMaintenanceTaskDraftSchema,
  homeRoomDraftSchema,
  homeWishlistDraftSchema,
  type HomeAttachment,
  type HomeAttachmentManifestEntry,
  type HomeItem,
  type HomeItemDraft,
  type HomeMaintenanceTask,
  type HomeMaintenanceTaskDraft,
  type HomeMoveLog,
  type HomeRoom,
  type HomeRoomDraft,
  type HomeWishlistDraft,
  type HomeWishlistItem,
  type HomeZone,
  type RoomChecklistAuditState,
} from './types';

const SEEDED_KEY = 'homeInventorySeededV1';
const CATEGORIES_KEY = 'homeInventoryCategories';
const SECURE_NOTE_VERIFIER_KEY = 'homeInventorySecureNoteVerifier';
const AUDIT_STATE_KEY = 'homeInventoryRoomAudits';
const HOME_META_SLUG = 'home-inventory-meta';
const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB

interface HomeInventoryMetaState extends Record<string, unknown> {
  seeded?: boolean;
  categories?: string[];
  secureNoteVerifier?: NotesEncryptedEnvelope | null;
  roomAudits?: Record<string, RoomChecklistAuditState>;
  moveLogs?: HomeMoveLog[];
}

async function listHomeRoomsSource(): Promise<HomeRoom[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('home-rooms');
    return rows ? rows.map(mapPgRowToRoom) : [];
  }
  return db.homeRooms.toArray();
}

async function listHomeItemsSource(): Promise<HomeItem[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('home-items');
    return (rows ?? [])
      .filter((r) => !(r.isWishlist ?? r.is_wishlist))
      .map(mapPgRowToItem);
  }
  return db.homeItems.toArray();
}

async function listHomeWishlistsSource(): Promise<HomeWishlistItem[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('home-items');
    return (rows ?? [])
      .filter((r) => Boolean(r.isWishlist ?? r.is_wishlist))
      .map(mapPgRowToWishlist);
  }
  return db.homeWishlists.toArray();
}

async function listHomeMaintenanceSource(): Promise<HomeMaintenanceTask[]> {
  if (canSyncWithServer()) {
    const rows = await fetchCollectionFromPostgresApi('home-maintenance');
    return (rows ?? [])
      .map(mapPgRowToMaintenanceTask)
      .filter((t): t is HomeMaintenanceTask => t !== null);
  }
  return db.homeMaintenanceTasks.toArray();
}

export async function listHomeMoveLogsSource(): Promise<HomeMoveLog[]> {
  if (canSyncWithServer()) {
    const meta = await fetchModuleMetaState<HomeInventoryMetaState>(HOME_META_SLUG).catch(() => null);
    return Array.isArray(meta?.moveLogs) ? meta.moveLogs : [];
  }
  return db.homeMoveLogs.orderBy('movedAt').reverse().toArray();
}

function newId(prefix: string): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return `${prefix}-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function normalizeTags(tags?: string[]): string[] {
  return Array.from(new Set((tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean)));
}

function extensionForAttachment(mimeType: string, fallbackName?: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('pdf')) return 'pdf';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('png')) return 'png';
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  const extFromName = fallbackName?.split('.').pop()?.toLowerCase();
  if (extFromName && /^[a-z0-9]{2,5}$/.test(extFromName)) return extFromName;
  return 'bin';
}

function mimeTypeForPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

async function trackRecentHomeItem(recordId: string, title: string, subtitle?: string) {
  try {
    await recordRecentRecord({
      moduleId: 'home-inventory',
      recordId,
      title,
      subtitle,
      route: `/personal/home-inventory?record=${encodeURIComponent(recordId)}`,
    });
  } catch {
    // Non-blocking
  }
}

// ---------------------------------------------------------------------------
// Default Rooms Seeding & Editable Categories
// ---------------------------------------------------------------------------

export async function ensureDefaultHomeRooms(): Promise<HomeRoom[]> {
  if (canSyncWithServer()) {
    const remoteRooms = await listHomeRoomsSource();
    return remoteRooms.sort((a, b) => a.order - b.order);
  }

  const existing = await db.homeRooms.toArray();
  const alreadySeeded = await getSetting<boolean>(SEEDED_KEY, false);
  if (existing.length > 0 || alreadySeeded) {
    return existing.sort((a, b) => a.order - b.order);
  }

  const now = new Date().toISOString();
  const seeded: HomeRoom[] = DEFAULT_HOME_ROOMS.map((tpl) => ({
    id: tpl.id,
    name: tpl.name,
    type: tpl.type,
    floor: tpl.floor,
    notes: tpl.notes,
    order: tpl.order,
    linkedModuleRoute: tpl.linkedModuleRoute,
    zones: tpl.zones.map((z) => ({ id: z.id, name: z.name })),
    tags: [],
    archived: false,
    createdAt: now,
    updatedAt: now,
  }));

  await db.homeRooms.bulkPut(seeded);
  await setSetting(SEEDED_KEY, true);
  return seeded;
}

export async function getHomeCategories(): Promise<string[]> {
  let saved: string[] | undefined;
  if (canSyncWithServer()) {
    const meta = await fetchModuleMetaState<HomeInventoryMetaState>(HOME_META_SLUG).catch(() => null);
    if (Array.isArray(meta?.categories)) saved = meta.categories;
  } else {
    saved = await getSetting<string[]>(CATEGORIES_KEY, [...DEFAULT_HOME_CATEGORIES]);
  }
  return Array.from(
    new Set([...DEFAULT_HOME_CATEGORIES, ...(Array.isArray(saved) ? saved : [])]),
  );
}

export async function addHomeCategory(name: string): Promise<string[]> {
  const clean = name.trim();
  if (!clean) return getHomeCategories();
  const current = await getHomeCategories();
  if (current.some((c) => c.toLowerCase() === clean.toLowerCase())) return current;
  const next = [...current, clean];
  if (canSyncWithServer()) {
    await patchModuleMetaState<HomeInventoryMetaState>(HOME_META_SLUG, { categories: next });
    return next;
  }
  await setSetting(CATEGORIES_KEY, next);
  return next;
}

// ---------------------------------------------------------------------------
// Secure Note Encryption (Reuses Notes Vault AES-256-GCM + PBKDF2 310k)
// Network gear credentials are NEVER stored in plain text.
// ---------------------------------------------------------------------------

async function getHomeSecureVerifier(): Promise<NotesEncryptedEnvelope | null> {
  if (canSyncWithServer()) {
    const meta = await fetchModuleMetaState<HomeInventoryMetaState>(HOME_META_SLUG).catch(() => null);
    return meta?.secureNoteVerifier ?? null;
  }
  return getSetting<NotesEncryptedEnvelope | null>(SECURE_NOTE_VERIFIER_KEY, null);
}

export async function hasHomeSecureNotePassphrase(): Promise<boolean> {
  const verifier = await getHomeSecureVerifier();
  return Boolean(verifier);
}

export async function setupHomeSecureNotePassphrase(passphrase: string): Promise<void> {
  const verifier = await createPassphraseVerifier(passphrase);
  if (canSyncWithServer()) {
    await patchModuleMetaState<HomeInventoryMetaState>(HOME_META_SLUG, {
      secureNoteVerifier: verifier,
    });
    return;
  }
  await setSetting(SECURE_NOTE_VERIFIER_KEY, verifier);
}

export async function verifyHomeSecureNotePassphrase(passphrase: string): Promise<boolean> {
  const verifier = await getHomeSecureVerifier();
  if (!verifier) {
    if (!passphrase || passphrase.length < 6) return false;
    await setupHomeSecureNotePassphrase(passphrase);
    return true;
  }
  return checkPassphraseVerifier(verifier, passphrase);
}

export async function encryptNetworkSecureNote(
  plaintext: string,
  passphrase: string,
): Promise<NotesEncryptedEnvelope> {
  const clean = plaintext.trim();
  if (!clean) throw new Error('Secure note cannot be empty.');
  const verifier = await getHomeSecureVerifier();
  if (!verifier) {
    await setupHomeSecureNotePassphrase(passphrase);
  } else {
    const ok = await checkPassphraseVerifier(verifier, passphrase);
    if (!ok) {
      throw new Error('Passphrase does not match your Home Inventory secure note passphrase.');
    }
  }
  return encryptNotePayload<{ text: string }>({ text: clean }, passphrase);
}

export async function decryptNetworkSecureNote(
  envelope: NotesEncryptedEnvelope,
  passphrase: string,
): Promise<string> {
  const decoded = await decryptNotePayload<{ text: string }>(envelope, passphrase);
  if (!decoded || typeof decoded.text !== 'string') {
    throw new Error('Could not decrypt secure note.');
  }
  return decoded.text;
}

// ---------------------------------------------------------------------------
// Local Attachments (Photos <=1024px, PDF/Image Invoices <=10MB)
// ---------------------------------------------------------------------------

export async function saveHomeAttachment(
  ownerId: string,
  ownerType: 'room' | 'item',
  kind: 'photo' | 'invoice',
  file: Blob,
  fileName?: string,
  compressionDeps?: ImageCompressionDeps,
): Promise<HomeAttachment> {
  if (file.size === 0) throw new Error('Selected file is empty.');

  const now = new Date().toISOString();
  const mime = (file.type || mimeTypeForPath(fileName ?? '')).toLowerCase();
  const isPdf = mime === 'application/pdf' || (fileName ?? '').toLowerCase().endsWith('.pdf');

  let finalBlob: Blob = file;
  let finalMime = mime || 'application/octet-stream';
  let width: number | undefined;
  let height: number | undefined;

  if (kind === 'photo') {
    const compressed = await compressImageToBlob(
      file,
      { maxDimension: 1024, quality: 0.82 },
      compressionDeps,
    );
    finalBlob = compressed.blob;
    finalMime = compressed.mimeType;
    width = compressed.width;
    height = compressed.height;
  } else if (isPdf) {
    if (file.size > MAX_PDF_BYTES) throw new Error('PDF invoice must be 10 MB or smaller.');
    finalBlob = file;
    finalMime = 'application/pdf';
  } else if (mime.startsWith('image/')) {
    const compressed = await compressImageToBlob(
      file,
      { maxDimension: 1600, quality: 0.86 },
      compressionDeps,
    );
    finalBlob = compressed.blob;
    finalMime = compressed.mimeType;
    width = compressed.width;
    height = compressed.height;
  } else {
    throw new Error('Invoice must be a PDF or an image file (JPG, PNG, WebP).');
  }

  const ext = extensionForAttachment(finalMime, fileName);
  const record: HomeAttachment = {
    id: newId(kind === 'photo' ? 'hphoto' : 'hinv'),
    ownerId,
    ownerType,
    kind,
    fileName: fileName?.trim() || `${kind}-${Date.now()}.${ext}`,
    mimeType: finalMime,
    blob: finalBlob,
    sizeBytes: finalBlob.size,
    width,
    height,
    createdAt: now,
    updatedAt: now,
  };
  await db.homeAttachments.put(record);
  return record;
}

// ---------------------------------------------------------------------------
// Rooms & Zones CRUD
// ---------------------------------------------------------------------------

export async function createHomeRoom(
  draft: HomeRoomDraft,
  options?: { photoFile?: { blob: Blob; name?: string }; compressionDeps?: ImageCompressionDeps },
): Promise<HomeRoom> {
  const parsed = homeRoomDraftSchema.parse(draft);
  const existing = await listHomeRoomsSource();
  const nextOrder =
    parsed.order !== undefined
      ? parsed.order
      : existing.reduce((max, r) => Math.max(max, r.order), -1) + 1;

  const id = newId('room');
  const now = new Date().toISOString();

  let photoAttachmentId: string | undefined;
  if (options?.photoFile) {
    const att = await saveHomeAttachment(
      id,
      'room',
      'photo',
      options.photoFile.blob,
      options.photoFile.name,
      options.compressionDeps,
    );
    photoAttachmentId = att.id;
  }

  const room: HomeRoom = {
    id,
    name: parsed.name,
    type: parsed.type,
    floor: parsed.floor || undefined,
    photoAttachmentId,
    notes: parsed.notes || undefined,
    order: nextOrder,
    zones: parsed.zones,
    linkedModuleRoute: parsed.linkedModuleRoute || undefined,
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };

  await syncHomeRoomToPostgres(room);
  if (canSyncWithServer()) {
    await patchModuleMetaState<HomeInventoryMetaState>(HOME_META_SLUG, { seeded: true });
  } else {
    await db.homeRooms.put(room);
    await setSetting(SEEDED_KEY, true);
  }
  notifyModuleUpdated('home-inventory');
  return room;
}

export async function updateHomeRoom(
  id: string,
  patch: Partial<HomeRoomDraft> & { archived?: boolean; photoAttachmentId?: string | null },
  options?: { photoFile?: { blob: Blob; name?: string }; compressionDeps?: ImageCompressionDeps },
): Promise<HomeRoom> {
  const existing = canSyncWithServer()
    ? (await listHomeRoomsSource()).find((r) => r.id === id)
    : await db.homeRooms.get(id);
  if (!existing) throw new Error('Room not found.');

  let photoAttachmentId = existing.photoAttachmentId;
  if (options?.photoFile) {
    const att = await saveHomeAttachment(
      id,
      'room',
      'photo',
      options.photoFile.blob,
      options.photoFile.name,
      options.compressionDeps,
    );
    if (existing.photoAttachmentId && existing.photoAttachmentId !== att.id) {
      await db.homeAttachments.delete(existing.photoAttachmentId);
    }
    photoAttachmentId = att.id;
  } else if (patch.photoAttachmentId === null) {
    if (existing.photoAttachmentId) await db.homeAttachments.delete(existing.photoAttachmentId);
    photoAttachmentId = undefined;
  }

  const updated: HomeRoom = {
    ...existing,
    name: patch.name !== undefined ? patch.name.trim() : existing.name,
    type: patch.type ?? existing.type,
    floor: patch.floor !== undefined ? (patch.floor.trim() || undefined) : existing.floor,
    notes: patch.notes !== undefined ? (patch.notes.trim() || undefined) : existing.notes,
    order: patch.order !== undefined ? patch.order : existing.order,
    zones: patch.zones !== undefined ? patch.zones : existing.zones,
    linkedModuleRoute:
      patch.linkedModuleRoute !== undefined
        ? (patch.linkedModuleRoute.trim() || undefined)
        : existing.linkedModuleRoute,
    photoAttachmentId,
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
    archived: patch.archived !== undefined ? patch.archived : existing.archived,
    updatedAt: new Date().toISOString(),
  };

  await syncHomeRoomToPostgres(updated);
  if (!canSyncWithServer()) {
    await db.homeRooms.put(updated);
  }
  notifyModuleUpdated('home-inventory');
  return updated;
}

export async function archiveHomeRoom(id: string): Promise<HomeRoom> {
  return updateHomeRoom(id, { archived: true });
}

export async function restoreHomeRoom(id: string): Promise<HomeRoom> {
  return updateHomeRoom(id, { archived: false });
}

export async function addZoneToRoom(roomId: string, name: string, notes?: string): Promise<HomeRoom> {
  const room = canSyncWithServer()
    ? (await listHomeRoomsSource()).find((r) => r.id === roomId)
    : await db.homeRooms.get(roomId);
  if (!room) throw new Error('Room not found.');
  const clean = name.trim();
  if (!clean) throw new Error('Zone name is required.');
  const zone: HomeZone = { id: newId('zone'), name: clean, notes: notes?.trim() || undefined };
  return updateHomeRoom(roomId, { zones: [...room.zones, zone] });
}

export async function removeZoneFromRoom(roomId: string, zoneId: string): Promise<HomeRoom> {
  const useRemote = canSyncWithServer();
  const room = useRemote
    ? (await listHomeRoomsSource()).find((r) => r.id === roomId)
    : await db.homeRooms.get(roomId);
  if (!room) throw new Error('Room not found.');
  const nextZones = room.zones.filter((z) => z.id !== zoneId);
  const updatedRoom: HomeRoom = { ...room, zones: nextZones, updatedAt: new Date().toISOString() };
  const affectedItems = useRemote
    ? (await listHomeItemsSource()).filter((i) => i.zoneId === zoneId)
    : await db.homeItems.where('zoneId').equals(zoneId).toArray();

  await syncHomeRoomToPostgres(updatedRoom);
  for (const item of affectedItems) {
    await syncHomeItemToPostgres({ ...item, zoneId: undefined, updatedAt: new Date().toISOString() });
  }
  if (!useRemote) {
    await db.transaction('rw', [db.homeRooms, db.homeItems], async () => {
      await db.homeRooms.put(updatedRoom);
      for (const item of affectedItems) {
        await db.homeItems.put({ ...item, zoneId: undefined, updatedAt: new Date().toISOString() });
      }
    });
  }
  notifyModuleUpdated('home-inventory');
  return updatedRoom;
}

// ---------------------------------------------------------------------------
// Home Items CRUD, Attachments & Move Between Rooms
// ---------------------------------------------------------------------------

export async function createHomeItem(
  draft: HomeItemDraft,
  options?: {
    photoFiles?: Array<{ blob: Blob; name?: string }>;
    invoiceFile?: { blob: Blob; name?: string };
    compressionDeps?: ImageCompressionDeps;
    applyStudyDefaults?: boolean;
  },
): Promise<HomeItem> {
  const parsed = homeItemDraftSchema.parse(draft);
  const now = new Date().toISOString();
  const id = newId('hitem');

  const photoIds: string[] = [];
  if (options?.photoFiles?.length) {
    for (const pf of options.photoFiles) {
      const att = await saveHomeAttachment(
        id,
        'item',
        'photo',
        pf.blob,
        pf.name,
        options.compressionDeps,
      );
      photoIds.push(att.id);
    }
  }

  let invoiceAttachmentId: string | undefined;
  if (options?.invoiceFile) {
    const inv = await saveHomeAttachment(
      id,
      'item',
      'invoice',
      options.invoiceFile.blob,
      options.invoiceFile.name,
      options.compressionDeps,
    );
    invoiceAttachmentId = inv.id;
  }

  const item: HomeItem = {
    id,
    roomId: parsed.roomId,
    zoneId: parsed.zoneId || undefined,
    name: parsed.name,
    category: parsed.category,
    brand: parsed.brand || undefined,
    model: parsed.model || undefined,
    serialNumber: parsed.serialNumber || undefined,
    quantity: parsed.quantity,
    condition: parsed.condition,
    purchaseDate: parsed.purchaseDate || undefined,
    purchasePrice: parsed.purchasePrice,
    warrantyExpiry: parsed.warrantyExpiry || undefined,
    invoiceAttachmentId,
    photoIds,
    manualUrl: parsed.manualUrl || undefined,
    notes: parsed.notes || undefined,
    status: parsed.status,
    bedroomDetails: parsed.bedroomDetails,
    drawingDetails: parsed.drawingDetails,
    itDetails: parsed.itDetails,
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };

  await syncHomeItemToPostgres(item);
  if (!canSyncWithServer()) {
    await db.homeItems.put(item);
  }
  await addHomeCategory(item.category);

  // Optional auto-create Study Room IT maintenance defaults
  if (options?.applyStudyDefaults && item.itDetails?.deviceType) {
    const defaults = getDefaultStudyMaintenanceSpecs(item.itDetails.deviceType);
    const today = toDateString();
    for (const spec of defaults) {
      await createHomeMaintenanceTask({
        itemId: item.id,
        title: spec.title,
        intervalDays: spec.intervalDays,
        nextDue: addDaysToDateString(today, spec.intervalDays),
        notes: spec.notes,
        tags: ['study-it'],
      });
    }
  }

  const room = canSyncWithServer()
    ? (await listHomeRoomsSource()).find((r) => r.id === item.roomId)
    : await db.homeRooms.get(item.roomId);
  await trackRecentHomeItem(item.id, item.name, `${room?.name ?? 'Home'} · ${item.category}`);
  notifyModuleUpdated('home-inventory');
  return item;
}

export async function updateHomeItem(
  id: string,
  patch: Partial<HomeItemDraft> & { archived?: boolean },
): Promise<HomeItem> {
  const existing = canSyncWithServer()
    ? (await listHomeItemsSource()).find((i) => i.id === id)
    : await db.homeItems.get(id);
  if (!existing) throw new Error('Item not found.');

  const merged: HomeItem = {
    ...existing,
    roomId: patch.roomId ?? existing.roomId,
    zoneId: patch.zoneId !== undefined ? (patch.zoneId || undefined) : existing.zoneId,
    name: patch.name !== undefined ? patch.name.trim() : existing.name,
    category: patch.category !== undefined ? patch.category.trim() : existing.category,
    brand: patch.brand !== undefined ? (patch.brand.trim() || undefined) : existing.brand,
    model: patch.model !== undefined ? (patch.model.trim() || undefined) : existing.model,
    serialNumber:
      patch.serialNumber !== undefined ? (patch.serialNumber.trim() || undefined) : existing.serialNumber,
    quantity: patch.quantity !== undefined ? Math.max(1, patch.quantity) : existing.quantity,
    condition: patch.condition ?? existing.condition,
    purchaseDate:
      patch.purchaseDate !== undefined ? (patch.purchaseDate.trim() || undefined) : existing.purchaseDate,
    purchasePrice: patch.purchasePrice !== undefined ? patch.purchasePrice : existing.purchasePrice,
    warrantyExpiry:
      patch.warrantyExpiry !== undefined ? (patch.warrantyExpiry.trim() || undefined) : existing.warrantyExpiry,
    manualUrl: patch.manualUrl !== undefined ? (patch.manualUrl.trim() || undefined) : existing.manualUrl,
    notes: patch.notes !== undefined ? (patch.notes.trim() || undefined) : existing.notes,
    status: patch.status ?? existing.status,
    bedroomDetails: patch.bedroomDetails !== undefined ? patch.bedroomDetails : existing.bedroomDetails,
    drawingDetails: patch.drawingDetails !== undefined ? patch.drawingDetails : existing.drawingDetails,
    itDetails: patch.itDetails !== undefined ? patch.itDetails : existing.itDetails,
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
    archived: patch.archived !== undefined ? patch.archived : existing.archived,
    updatedAt: new Date().toISOString(),
  };

  await syncHomeItemToPostgres(merged);
  if (!canSyncWithServer()) {
    await db.homeItems.put(merged);
  }
  if (patch.category) await addHomeCategory(merged.category);
  notifyModuleUpdated('home-inventory');
  return merged;
}

export async function archiveHomeItem(id: string): Promise<HomeItem> {
  return updateHomeItem(id, { archived: true });
}

export async function restoreHomeItem(id: string): Promise<HomeItem> {
  return updateHomeItem(id, { archived: false });
}

export async function addPhotoToHomeItem(
  itemId: string,
  file: Blob,
  fileName?: string,
  compressionDeps?: ImageCompressionDeps,
): Promise<{ item: HomeItem; attachment: HomeAttachment }> {
  const existing = canSyncWithServer()
    ? (await listHomeItemsSource()).find((i) => i.id === itemId)
    : await db.homeItems.get(itemId);
  if (!existing) throw new Error('Item not found.');
  const attachment = await saveHomeAttachment(
    itemId,
    'item',
    'photo',
    file,
    fileName,
    compressionDeps,
  );
  const updated: HomeItem = {
    ...existing,
    photoIds: [...existing.photoIds, attachment.id],
    updatedAt: new Date().toISOString(),
  };
  await syncHomeItemToPostgres(updated);
  if (!canSyncWithServer()) await db.homeItems.put(updated);
  notifyModuleUpdated('home-inventory');
  return { item: updated, attachment };
}

export async function removePhotoFromHomeItem(
  itemId: string,
  attachmentId: string,
): Promise<HomeItem> {
  const existing = canSyncWithServer()
    ? (await listHomeItemsSource()).find((i) => i.id === itemId)
    : await db.homeItems.get(itemId);
  if (!existing) throw new Error('Item not found.');
  const updated: HomeItem = {
    ...existing,
    photoIds: existing.photoIds.filter((pid) => pid !== attachmentId),
    updatedAt: new Date().toISOString(),
  };
  await syncHomeItemToPostgres(updated);
  if (canSyncWithServer()) {
    await db.homeAttachments.delete(attachmentId).catch(() => {});
  } else {
    await db.transaction('rw', [db.homeItems, db.homeAttachments], async () => {
      await db.homeItems.put(updated);
      await db.homeAttachments.delete(attachmentId);
    });
  }
  notifyModuleUpdated('home-inventory');
  return updated;
}

export async function setInvoiceForHomeItem(
  itemId: string,
  file: Blob,
  fileName?: string,
  compressionDeps?: ImageCompressionDeps,
): Promise<{ item: HomeItem; attachment: HomeAttachment }> {
  const existing = canSyncWithServer()
    ? (await listHomeItemsSource()).find((i) => i.id === itemId)
    : await db.homeItems.get(itemId);
  if (!existing) throw new Error('Item not found.');
  const attachment = await saveHomeAttachment(
    itemId,
    'item',
    'invoice',
    file,
    fileName,
    compressionDeps,
  );
  const prevId = existing.invoiceAttachmentId;
  const updated: HomeItem = {
    ...existing,
    invoiceAttachmentId: attachment.id,
    updatedAt: new Date().toISOString(),
  };
  await syncHomeItemToPostgres(updated);
  if (canSyncWithServer()) {
    if (prevId && prevId !== attachment.id) await db.homeAttachments.delete(prevId).catch(() => {});
  } else {
    await db.transaction('rw', [db.homeItems, db.homeAttachments], async () => {
      await db.homeItems.put(updated);
      if (prevId && prevId !== attachment.id) await db.homeAttachments.delete(prevId);
    });
  }
  notifyModuleUpdated('home-inventory');
  return { item: updated, attachment };
}

export async function removeInvoiceFromHomeItem(itemId: string): Promise<HomeItem> {
  const existing = canSyncWithServer()
    ? (await listHomeItemsSource()).find((i) => i.id === itemId)
    : await db.homeItems.get(itemId);
  if (!existing) throw new Error('Item not found.');
  const prevId = existing.invoiceAttachmentId;
  const updated: HomeItem = {
    ...existing,
    invoiceAttachmentId: undefined,
    updatedAt: new Date().toISOString(),
  };
  await syncHomeItemToPostgres(updated);
  if (canSyncWithServer()) {
    if (prevId) await db.homeAttachments.delete(prevId).catch(() => {});
  } else {
    await db.transaction('rw', [db.homeItems, db.homeAttachments], async () => {
      await db.homeItems.put(updated);
      if (prevId) await db.homeAttachments.delete(prevId);
    });
  }
  notifyModuleUpdated('home-inventory');
  return updated;
}

export async function moveHomeItemToRoom(params: {
  itemId: string;
  toRoomId: string;
  toZoneId?: string;
  notes?: string;
}): Promise<{ item: HomeItem; log: HomeMoveLog }> {
  const useRemote = canSyncWithServer();
  const item = useRemote
    ? (await listHomeItemsSource()).find((i) => i.id === params.itemId)
    : await db.homeItems.get(params.itemId);
  if (!item) throw new Error('Item not found.');
  const rooms = useRemote ? await listHomeRoomsSource() : [];
  const [fromRoom, toRoom] = useRemote
    ? [rooms.find((r) => r.id === item.roomId), rooms.find((r) => r.id === params.toRoomId)]
    : await Promise.all([db.homeRooms.get(item.roomId), db.homeRooms.get(params.toRoomId)]);
  if (!toRoom) throw new Error('Destination room not found.');

  const now = new Date().toISOString();
  const log = buildMoveLogEntry({
    id: newId('hmove'),
    item,
    fromRoom: fromRoom ?? { id: item.roomId, name: 'Previous room', zones: [] },
    fromZoneId: item.zoneId,
    toRoom,
    toZoneId: params.toZoneId,
    movedAt: now,
    notes: params.notes,
  });

  const updated: HomeItem = {
    ...item,
    roomId: toRoom.id,
    zoneId: params.toZoneId || undefined,
    updatedAt: now,
  };

  await syncHomeItemToPostgres(updated);
  if (useRemote) {
    const existingLogs = await listHomeMoveLogsSource();
    await patchModuleMetaState<HomeInventoryMetaState>(HOME_META_SLUG, {
      moveLogs: [log, ...existingLogs].slice(0, 200),
    });
  } else {
    await db.transaction('rw', [db.homeItems, db.homeMoveLogs], async () => {
      await db.homeItems.put(updated);
      await db.homeMoveLogs.put(log);
    });
  }

  await trackRecentHomeItem(updated.id, updated.name, `Moved to ${toRoom.name}`);
  notifyModuleUpdated('home-inventory');
  return { item: updated, log };
}

// ---------------------------------------------------------------------------
// Maintenance Tasks CRUD
// ---------------------------------------------------------------------------

export async function createHomeMaintenanceTask(
  draft: HomeMaintenanceTaskDraft,
): Promise<HomeMaintenanceTask> {
  const parsed = homeMaintenanceTaskDraftSchema.parse(draft);
  const now = new Date().toISOString();
  const task: HomeMaintenanceTask = {
    id: newId('hmaint'),
    itemId: parsed.itemId,
    title: parsed.title,
    intervalDays: parsed.intervalDays,
    lastDone: parsed.lastDone || undefined,
    nextDue: parsed.nextDue,
    notes: parsed.notes || undefined,
    history: [],
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  await syncHomeTaskToPostgres(task);
  if (!canSyncWithServer()) await db.homeMaintenanceTasks.put(task);
  notifyModuleUpdated('home-inventory');
  return task;
}

export async function completeHomeMaintenanceTask(
  taskId: string,
  completedDate: string = toDateString(),
  notes?: string,
): Promise<HomeMaintenanceTask> {
  const existing = canSyncWithServer()
    ? (await listHomeMaintenanceSource()).find((t) => t.id === taskId)
    : await db.homeMaintenanceTasks.get(taskId);
  if (!existing) throw new Error('Maintenance task not found.');
  const transition = applyMaintenanceCompletion(existing, completedDate, notes);
  const updated: HomeMaintenanceTask = {
    ...existing,
    lastDone: transition.lastDone,
    nextDue: transition.nextDue,
    history: transition.history,
    updatedAt: new Date().toISOString(),
  };
  await syncHomeTaskToPostgres(updated);
  if (!canSyncWithServer()) await db.homeMaintenanceTasks.put(updated);
  notifyModuleUpdated('home-inventory');
  return updated;
}

export async function archiveHomeMaintenanceTask(taskId: string): Promise<void> {
  const current = canSyncWithServer()
    ? (await listHomeMaintenanceSource()).find((t) => t.id === taskId)
    : await db.homeMaintenanceTasks.get(taskId);
  if (!current) return;
  const updated: HomeMaintenanceTask = {
    ...current,
    archived: true,
    updatedAt: new Date().toISOString(),
  };
  await syncHomeTaskToPostgres(updated);
  if (!canSyncWithServer()) await db.homeMaintenanceTasks.put(updated);
  notifyModuleUpdated('home-inventory');
}

export async function restoreHomeMaintenanceTask(taskId: string): Promise<void> {
  const current = canSyncWithServer()
    ? (await listHomeMaintenanceSource()).find((t) => t.id === taskId)
    : await db.homeMaintenanceTasks.get(taskId);
  if (!current) return;
  const updated: HomeMaintenanceTask = {
    ...current,
    archived: false,
    updatedAt: new Date().toISOString(),
  };
  await syncHomeTaskToPostgres(updated);
  if (!canSyncWithServer()) await db.homeMaintenanceTasks.put(updated);
  notifyModuleUpdated('home-inventory');
}

export async function applyStudyDefaultsToItem(itemId: string): Promise<HomeMaintenanceTask[]> {
  const useRemote = canSyncWithServer();
  const item = useRemote
    ? (await listHomeItemsSource()).find((i) => i.id === itemId)
    : await db.homeItems.get(itemId);
  if (!item || !item.itDetails?.deviceType) return [];
  const specs = getDefaultStudyMaintenanceSpecs(item.itDetails.deviceType);
  const existing = useRemote
    ? (await listHomeMaintenanceSource()).filter((t) => t.itemId === itemId && !t.archived)
    : (await db.homeMaintenanceTasks.where('itemId').equals(itemId).toArray()).filter(
        (t) => !t.archived,
      );
  const existingTitles = new Set(existing.map((t) => t.title.toLowerCase()));
  const today = toDateString();
  const created: HomeMaintenanceTask[] = [];
  for (const spec of specs) {
    if (existingTitles.has(spec.title.toLowerCase())) continue;
    const task = await createHomeMaintenanceTask({
      itemId,
      title: spec.title,
      intervalDays: spec.intervalDays,
      nextDue: addDaysToDateString(today, spec.intervalDays),
      notes: spec.notes,
      tags: ['study-it'],
    });
    created.push(task);
  }
  return created;
}

// ---------------------------------------------------------------------------
// Room Inventory Checklist Audit Mode (Persisted per room)
// ---------------------------------------------------------------------------

async function getAllRoomAudits(): Promise<Record<string, RoomChecklistAuditState>> {
  if (canSyncWithServer()) {
    const meta = await fetchModuleMetaState<HomeInventoryMetaState>(HOME_META_SLUG).catch(() => null);
    return meta?.roomAudits ?? {};
  }
  return getSetting<Record<string, RoomChecklistAuditState>>(AUDIT_STATE_KEY, {});
}

export async function getRoomAuditState(roomId: string): Promise<RoomChecklistAuditState | null> {
  const all = await getAllRoomAudits();
  return all[roomId] ?? null;
}

export async function saveRoomAuditState(state: RoomChecklistAuditState): Promise<void> {
  const all = await getAllRoomAudits();
  const next = { ...all, [state.roomId]: state };
  if (canSyncWithServer()) {
    await patchModuleMetaState<HomeInventoryMetaState>(HOME_META_SLUG, { roomAudits: next });
    return;
  }
  await setSetting(AUDIT_STATE_KEY, next);
}

export async function clearRoomAuditState(roomId: string): Promise<void> {
  const all = await getAllRoomAudits();
  const next = { ...all };
  delete next[roomId];
  if (canSyncWithServer()) {
    await patchModuleMetaState<HomeInventoryMetaState>(HOME_META_SLUG, { roomAudits: next });
    return;
  }
  await setSetting(AUDIT_STATE_KEY, next);
}

// ---------------------------------------------------------------------------
// Room Wishlist & Needed Items + One-Tap Add to Shopping
// ---------------------------------------------------------------------------

export async function createHomeWishlistItem(draft: HomeWishlistDraft): Promise<HomeWishlistItem> {
  const parsed = homeWishlistDraftSchema.parse(draft);
  const now = new Date().toISOString();
  const wish: HomeWishlistItem = {
    id: newId('hwish'),
    roomId: parsed.roomId,
    name: parsed.name,
    category: parsed.category,
    estimatedPrice: parsed.estimatedPrice,
    notes: parsed.notes || undefined,
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  await syncHomeWishlistToPostgres(wish);
  if (!canSyncWithServer()) await db.homeWishlists.put(wish);
  notifyModuleUpdated('home-inventory');
  return wish;
}

export async function archiveHomeWishlistItem(id: string): Promise<void> {
  const existing = canSyncWithServer()
    ? (await listHomeWishlistsSource()).find((w) => w.id === id)
    : await db.homeWishlists.get(id);
  if (!existing) return;
  const updated = { ...existing, archived: true, updatedAt: new Date().toISOString() };
  await syncHomeWishlistToPostgres(updated);
  if (!canSyncWithServer()) await db.homeWishlists.put(updated);
  notifyModuleUpdated('home-inventory');
}

export async function restoreHomeWishlistItem(id: string): Promise<void> {
  const existing = canSyncWithServer()
    ? (await listHomeWishlistsSource()).find((w) => w.id === id)
    : await db.homeWishlists.get(id);
  if (!existing) return;
  const updated = { ...existing, archived: false, updatedAt: new Date().toISOString() };
  await syncHomeWishlistToPostgres(updated);
  if (!canSyncWithServer()) await db.homeWishlists.put(updated);
  notifyModuleUpdated('home-inventory');
}

function mapHomeCategoryToShopping(category: string): string {
  const lower = category.toLowerCase();
  if (lower.includes('electronic') || lower.includes('network') || lower.includes('it')) {
    return 'Electronics';
  }
  return 'Household';
}

export async function sendHomeWishToShopping(
  wishId: string,
  options?: { toWishlist?: boolean },
) {
  const useRemote = canSyncWithServer();
  const wish = useRemote
    ? (await listHomeWishlistsSource()).find((w) => w.id === wishId)
    : await db.homeWishlists.get(wishId);
  if (!wish) throw new Error('Needed item not found.');
  const room = useRemote
    ? (await listHomeRoomsSource()).find((r) => r.id === wish.roomId)
    : await db.homeRooms.get(wish.roomId);

  const result = await addToShopping({
    name: wish.name,
    quantity: 1,
    unit: 'pcs',
    category: mapHomeCategoryToShopping(wish.category),
    estimatedPrice: wish.estimatedPrice,
    targetPrice: wish.estimatedPrice,
    notes: [room?.name ? `Room: ${room.name}` : '', wish.notes].filter(Boolean).join(' · '),
    source: 'home-wishlist',
    toWishlist: options?.toWishlist ?? false,
    tags: wish.tags,
  });

  const updatedWish: HomeWishlistItem = {
    ...wish,
    addedToShoppingAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await syncHomeWishlistToPostgres(updatedWish);
  if (!useRemote) {
    await db.homeWishlists.put(updatedWish);
  }
  notifyModuleUpdated('home-inventory');

  return result;
}

// ---------------------------------------------------------------------------
// Export & Import: Versioned JSON + ZIP (with Photos & Invoices)
// ---------------------------------------------------------------------------

export async function exportHomeInventoryJson(): Promise<string> {
  const [rooms, items, maintenanceTasks, moveLogs, wishlists, categories] = await Promise.all([
    listHomeRoomsSource(),
    listHomeItemsSource(),
    listHomeMaintenanceSource(),
    listHomeMoveLogsSource(),
    listHomeWishlistsSource(),
    getHomeCategories(),
  ]);

  return serializeHomeInventoryBundle({
    rooms,
    items,
    maintenanceTasks,
    moveLogs,
    wishlists,
    categories,
  });
}

export async function importHomeInventoryJson(rawJson: string): Promise<{
  rooms: number;
  items: number;
  maintenanceTasks: number;
  moveLogs: number;
  wishlists: number;
  attachments: number;
}> {
  const parsed = parseHomeInventoryBundle(rawJson);

  for (const r of parsed.rooms) await syncHomeRoomToPostgres(r);
  for (const it of parsed.items) await syncHomeItemToPostgres(it);
  for (const t of parsed.maintenanceTasks) await syncHomeTaskToPostgres(t);
  for (const w of parsed.wishlists) await syncHomeWishlistToPostgres(w);

  if (canSyncWithServer()) {
    const patchMeta: Partial<HomeInventoryMetaState> = {};
    if (parsed.rooms.length > 0) patchMeta.seeded = true;
    if (parsed.moveLogs.length > 0) {
      const existingLogs = await listHomeMoveLogsSource();
      const map = new Map(existingLogs.map((l) => [l.id, l]));
      for (const l of parsed.moveLogs) map.set(l.id, l);
      patchMeta.moveLogs = Array.from(map.values()).slice(0, 200);
    }
    if (parsed.categories?.length) {
      const existing = await getHomeCategories();
      patchMeta.categories = Array.from(new Set([...existing, ...parsed.categories]));
    }
    if (Object.keys(patchMeta).length > 0) {
      await patchModuleMetaState<HomeInventoryMetaState>(HOME_META_SLUG, patchMeta);
    }
  } else {
    await db.transaction(
      'rw',
      [db.homeRooms, db.homeItems, db.homeMaintenanceTasks, db.homeMoveLogs, db.homeWishlists],
      async () => {
        if (parsed.rooms.length) await db.homeRooms.bulkPut(parsed.rooms);
        if (parsed.items.length) await db.homeItems.bulkPut(parsed.items);
        if (parsed.maintenanceTasks.length) await db.homeMaintenanceTasks.bulkPut(parsed.maintenanceTasks);
        if (parsed.moveLogs.length) await db.homeMoveLogs.bulkPut(parsed.moveLogs);
        if (parsed.wishlists.length) await db.homeWishlists.bulkPut(parsed.wishlists);
      },
    );

    if (parsed.rooms.length > 0) await setSetting(SEEDED_KEY, true);
    if (parsed.categories?.length) {
      const existing = await getHomeCategories();
      await setSetting(CATEGORIES_KEY, Array.from(new Set([...existing, ...parsed.categories])));
    }
  }
  notifyModuleUpdated('home-inventory');

  return {
    rooms: parsed.rooms.length,
    items: parsed.items.length,
    maintenanceTasks: parsed.maintenanceTasks.length,
    moveLogs: parsed.moveLogs.length,
    wishlists: parsed.wishlists.length,
    attachments: 0,
  };
}

export async function exportHomeInventoryZip(): Promise<Blob> {
  const [rooms, items, maintenanceTasks, moveLogs, wishlists, attachments, categories] =
    await Promise.all([
      listHomeRoomsSource(),
      listHomeItemsSource(),
      listHomeMaintenanceSource(),
      listHomeMoveLogsSource(),
      listHomeWishlistsSource(),
      db.homeAttachments.toArray(),
      getHomeCategories(),
    ]);

  const zip = new JSZip();
  const folder = zip.folder('attachments');
  const attachmentManifest: HomeAttachmentManifestEntry[] = [];

  for (const att of attachments) {
    const ext = extensionForAttachment(att.mimeType, att.fileName);
    const archiveFile = `${att.id}.${ext}`;
    attachmentManifest.push({
      id: att.id,
      ownerId: att.ownerId,
      ownerType: att.ownerType,
      kind: att.kind,
      fileName: att.fileName,
      archivePath: `attachments/${archiveFile}`,
      mimeType: att.mimeType,
      width: att.width,
      height: att.height,
    });
    const buffer = await att.blob.arrayBuffer();
    folder?.file(archiveFile, new Uint8Array(buffer));
  }

  const manifestJson = serializeHomeInventoryBundle({
    rooms,
    items,
    maintenanceTasks,
    moveLogs,
    wishlists,
    categories,
    attachmentManifest,
  });

  zip.file('home-inventory.json', manifestJson);
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' });
}

export async function importHomeInventoryZip(
  zipInput: Blob | ArrayBuffer | Uint8Array,
): Promise<{
  rooms: number;
  items: number;
  maintenanceTasks: number;
  moveLogs: number;
  wishlists: number;
  attachments: number;
}> {
  const data = zipInput instanceof Blob ? await zipInput.arrayBuffer() : zipInput;
  const zip = await JSZip.loadAsync(data);

  const jsonFile = zip.file('home-inventory.json');
  if (!jsonFile) {
    throw new Error('Invalid Home Inventory ZIP archive: missing home-inventory.json.');
  }

  const rawJson = await jsonFile.async('string');
  const parsed = parseHomeInventoryBundle(rawJson);

  const attachmentsToStore: HomeAttachment[] = [];
  const now = new Date().toISOString();

  if (parsed.attachmentManifest && parsed.attachmentManifest.length > 0) {
    for (const meta of parsed.attachmentManifest) {
      const entry =
        zip.file(meta.archivePath) ??
        zip.file(meta.archivePath.replace(/^attachments\//, ''));
      if (!entry) continue;
      const bytes = await entry.async('uint8array');
      const mimeType = meta.mimeType || mimeTypeForPath(meta.archivePath);
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType });
      attachmentsToStore.push({
        id: meta.id,
        ownerId: meta.ownerId,
        ownerType: meta.ownerType,
        kind: meta.kind,
        fileName: meta.fileName,
        mimeType,
        blob,
        sizeBytes: blob.size,
        width: meta.width,
        height: meta.height,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  for (const r of parsed.rooms) await syncHomeRoomToPostgres(r);
  for (const it of parsed.items) await syncHomeItemToPostgres(it);
  for (const t of parsed.maintenanceTasks) await syncHomeTaskToPostgres(t);
  for (const w of parsed.wishlists) await syncHomeWishlistToPostgres(w);

  if (canSyncWithServer()) {
    const patchMeta: Partial<HomeInventoryMetaState> = {};
    if (parsed.rooms.length > 0) patchMeta.seeded = true;
    if (parsed.moveLogs.length > 0) {
      const existingLogs = await listHomeMoveLogsSource();
      const map = new Map(existingLogs.map((l) => [l.id, l]));
      for (const l of parsed.moveLogs) map.set(l.id, l);
      patchMeta.moveLogs = Array.from(map.values()).slice(0, 200);
    }
    if (parsed.categories?.length) {
      const existing = await getHomeCategories();
      patchMeta.categories = Array.from(new Set([...existing, ...parsed.categories]));
    }
    if (Object.keys(patchMeta).length > 0) {
      await patchModuleMetaState<HomeInventoryMetaState>(HOME_META_SLUG, patchMeta);
    }
    if (attachmentsToStore.length) await db.homeAttachments.bulkPut(attachmentsToStore);
  } else {
    await db.transaction(
      'rw',
      [
        db.homeRooms,
        db.homeItems,
        db.homeMaintenanceTasks,
        db.homeMoveLogs,
        db.homeWishlists,
        db.homeAttachments,
      ],
      async () => {
        if (parsed.rooms.length) await db.homeRooms.bulkPut(parsed.rooms);
        if (parsed.items.length) await db.homeItems.bulkPut(parsed.items);
        if (parsed.maintenanceTasks.length) await db.homeMaintenanceTasks.bulkPut(parsed.maintenanceTasks);
        if (parsed.moveLogs.length) await db.homeMoveLogs.bulkPut(parsed.moveLogs);
        if (parsed.wishlists.length) await db.homeWishlists.bulkPut(parsed.wishlists);
        if (attachmentsToStore.length) await db.homeAttachments.bulkPut(attachmentsToStore);
      },
    );

    if (parsed.rooms.length > 0) await setSetting(SEEDED_KEY, true);
    if (parsed.categories?.length) {
      const existing = await getHomeCategories();
      await setSetting(CATEGORIES_KEY, Array.from(new Set([...existing, ...parsed.categories])));
    }
  }
  notifyModuleUpdated('home-inventory');

  return {
    rooms: parsed.rooms.length,
    items: parsed.items.length,
    maintenanceTasks: parsed.maintenanceTasks.length,
    moveLogs: parsed.moveLogs.length,
    wishlists: parsed.wishlists.length,
    attachments: attachmentsToStore.length,
  };
}
