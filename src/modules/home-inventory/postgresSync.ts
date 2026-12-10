import { db } from '../../lib/db';
import type {
  BedroomItemDetails,
  DrawingRoomItemDetails,
  HomeItem,
  HomeItemCondition,
  HomeItemStatus,
  HomeMaintenanceTask,
  HomeRoom,
  HomeRoomType,
  HomeWishlistItem,
  HomeZone,
  MaintenanceCompletionEntry,
  StudyItDetails,
} from './types';

function canUseApi(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof fetch === 'function' &&
    Boolean(window.location?.origin) &&
    !window.location.origin.startsWith('null')
  );
}

export function mapHomeConditionToPg(
  condition: HomeItemCondition,
  status: HomeItemStatus,
): 'excellent' | 'good' | 'fair' | 'needs_repair' | 'retired' {
  if (status === 'Sold' || status === 'Discarded') return 'retired';
  if (status === 'Needs repair' || condition === 'Faulty' || condition === 'Worn') {
    return 'needs_repair';
  }
  if (condition === 'New') return 'excellent';
  if (condition === 'Fair') return 'fair';
  return 'good';
}

export function mapPgConditionToHome(
  pgCondition: string,
  metaCondition?: unknown,
): HomeItemCondition {
  if (
    metaCondition === 'New' ||
    metaCondition === 'Good' ||
    metaCondition === 'Fair' ||
    metaCondition === 'Worn' ||
    metaCondition === 'Faulty'
  ) {
    return metaCondition;
  }
  if (pgCondition === 'excellent') return 'New';
  if (pgCondition === 'fair') return 'Fair';
  if (pgCondition === 'needs_repair') return 'Faulty';
  if (pgCondition === 'retired') return 'Worn';
  return 'Good';
}

export function mapRoomToPgPayload(room: HomeRoom): Record<string, unknown> {
  return {
    id: room.id,
    name: room.name,
    floorLevel: room.floor || 'Ground',
    roomType: room.type || 'custom',
    notes: room.notes || null,
    sortOrder: room.order ?? 0,
    tags: room.tags || [],
    archivedAt: room.archived ? room.updatedAt || new Date().toISOString() : null,
    meta: {
      legacyId: room.id,
      zones: room.zones || [],
      linkedModuleRoute: room.linkedModuleRoute || null,
      photoAttachmentId: room.photoAttachmentId || null,
    },
  };
}

export function mapPgRowToRoom(row: Record<string, unknown>): HomeRoom {
  const meta = (row.meta && typeof row.meta === 'object' ? row.meta : {}) as Record<string, unknown>;
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const now = new Date().toISOString();
  return {
    id,
    name: String(row.name || 'Room'),
    type: (String(row.roomType || row.room_type || 'custom') as HomeRoomType),
    floor: String(row.floorLevel || row.floor_level || '') || undefined,
    notes: row.notes ? String(row.notes) : undefined,
    order: Number(row.sortOrder ?? row.sort_order ?? 0) || 0,
    zones: Array.isArray(meta.zones) ? (meta.zones as HomeZone[]) : [],
    linkedModuleRoute:
      typeof meta.linkedModuleRoute === 'string' && meta.linkedModuleRoute
        ? meta.linkedModuleRoute
        : undefined,
    photoAttachmentId:
      typeof meta.photoAttachmentId === 'string' && meta.photoAttachmentId
        ? meta.photoAttachmentId
        : undefined,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archivedAt || row.archived_at),
    createdAt: String(row.createdAt || row.created_at || now),
    updatedAt: String(row.updatedAt || row.updated_at || now),
  };
}

export function mapItemToPgPayload(item: HomeItem): Record<string, unknown> {
  return {
    id: item.id,
    roomId: item.roomId || null,
    name: item.name,
    category: item.category || 'Other',
    brand: item.brand || null,
    modelNumber: item.model || null,
    purchaseDate: item.purchaseDate || null,
    purchasePrice: Number(item.purchasePrice || 0),
    currentValue: Number(item.purchasePrice || 0),
    warrantyExpiryDate: item.warrantyExpiry || null,
    quantity: Math.max(1, Number(item.quantity || 1)),
    conditionStatus: mapHomeConditionToPg(item.condition, item.status),
    isWishlist: false,
    tags: item.tags || [],
    archivedAt: item.archived ? item.updatedAt || new Date().toISOString() : null,
    meta: {
      legacyId: item.id,
      legacyRoomId: item.roomId,
      zoneId: item.zoneId || null,
      serialNumber: item.serialNumber || null,
      condition: item.condition,
      status: item.status,
      manualUrl: item.manualUrl || null,
      notes: item.notes || null,
      photoIds: item.photoIds || [],
      invoiceAttachmentId: item.invoiceAttachmentId || null,
      bedroomDetails: item.bedroomDetails || null,
      drawingDetails: item.drawingDetails || null,
      // `itDetails.network.encryptedSecureNote` contains AES-256-GCM ciphertext only, never plaintext
      itDetails: item.itDetails || null,
    },
  };
}

export function mapPgRowToItem(row: Record<string, unknown>): HomeItem {
  const meta = (row.meta && typeof row.meta === 'object' ? row.meta : {}) as Record<string, unknown>;
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const roomId =
    typeof meta.legacyRoomId === 'string' && meta.legacyRoomId
      ? meta.legacyRoomId
      : String(row.roomId || row.room_id || '');
  const now = new Date().toISOString();
  const pgCond = String(row.conditionStatus || row.condition_status || 'good');
  const status: HomeItemStatus =
    meta.status === 'In use' ||
    meta.status === 'Stored' ||
    meta.status === 'Needs repair' ||
    meta.status === 'Replace soon' ||
    meta.status === 'Sold' ||
    meta.status === 'Discarded'
      ? meta.status
      : pgCond === 'retired'
        ? 'Discarded'
        : pgCond === 'needs_repair'
          ? 'Needs repair'
          : 'In use';

  return {
    id,
    roomId,
    zoneId: typeof meta.zoneId === 'string' && meta.zoneId ? meta.zoneId : undefined,
    name: String(row.name || 'Item'),
    category: String(row.category || 'Other'),
    brand: row.brand ? String(row.brand) : undefined,
    model: row.modelNumber || row.model_number ? String(row.modelNumber || row.model_number) : undefined,
    serialNumber: typeof meta.serialNumber === 'string' && meta.serialNumber ? meta.serialNumber : undefined,
    quantity: Math.max(1, Number(row.quantity || 1)),
    condition: mapPgConditionToHome(pgCond, meta.condition),
    purchaseDate:
      row.purchaseDate || row.purchase_date
        ? String(row.purchaseDate || row.purchase_date).slice(0, 10)
        : undefined,
    purchasePrice: Number(row.purchasePrice ?? row.purchase_price ?? 0) || undefined,
    warrantyExpiry:
      row.warrantyExpiryDate || row.warranty_expiry_date
        ? String(row.warrantyExpiryDate || row.warranty_expiry_date).slice(0, 10)
        : undefined,
    invoiceAttachmentId:
      typeof meta.invoiceAttachmentId === 'string' && meta.invoiceAttachmentId
        ? meta.invoiceAttachmentId
        : undefined,
    photoIds: Array.isArray(meta.photoIds) ? meta.photoIds.map(String) : [],
    manualUrl: typeof meta.manualUrl === 'string' && meta.manualUrl ? meta.manualUrl : undefined,
    notes: typeof meta.notes === 'string' && meta.notes ? meta.notes : undefined,
    status,
    bedroomDetails: (meta.bedroomDetails as BedroomItemDetails | undefined) || undefined,
    drawingDetails: (meta.drawingDetails as DrawingRoomItemDetails | undefined) || undefined,
    itDetails: (meta.itDetails as StudyItDetails | undefined) || undefined,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archivedAt || row.archived_at),
    createdAt: String(row.createdAt || row.created_at || now),
    updatedAt: String(row.updatedAt || row.updated_at || now),
  };
}

export function mapWishlistToPgPayload(wish: HomeWishlistItem): Record<string, unknown> {
  return {
    id: wish.id,
    roomId: wish.roomId || null,
    name: wish.name,
    category: wish.category || 'Other',
    purchasePrice: Number(wish.estimatedPrice || 0),
    currentValue: Number(wish.estimatedPrice || 0),
    quantity: 1,
    conditionStatus: 'good',
    isWishlist: true,
    tags: wish.tags || [],
    archivedAt: wish.archived ? wish.updatedAt || new Date().toISOString() : null,
    meta: {
      legacyId: wish.id,
      legacyRoomId: wish.roomId,
      notes: wish.notes || null,
      addedToShoppingAt: wish.addedToShoppingAt || null,
    },
  };
}

export function mapPgRowToWishlist(row: Record<string, unknown>): HomeWishlistItem {
  const meta = (row.meta && typeof row.meta === 'object' ? row.meta : {}) as Record<string, unknown>;
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const roomId =
    typeof meta.legacyRoomId === 'string' && meta.legacyRoomId
      ? meta.legacyRoomId
      : String(row.roomId || row.room_id || '');
  const now = new Date().toISOString();
  return {
    id,
    roomId,
    name: String(row.name || 'Needed item'),
    category: String(row.category || 'Other'),
    estimatedPrice: Number(row.purchasePrice ?? row.purchase_price ?? 0) || undefined,
    notes: typeof meta.notes === 'string' && meta.notes ? meta.notes : undefined,
    addedToShoppingAt:
      typeof meta.addedToShoppingAt === 'string' && meta.addedToShoppingAt
        ? meta.addedToShoppingAt
        : undefined,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archivedAt || row.archived_at),
    createdAt: String(row.createdAt || row.created_at || now),
    updatedAt: String(row.updatedAt || row.updated_at || now),
  };
}

export function mapMaintenanceTaskToPgPayload(task: HomeMaintenanceTask): Record<string, unknown> {
  return {
    id: task.id,
    itemId: task.itemId || null,
    title: task.title,
    category: 'Home Inventory',
    frequencyDays: Math.max(1, Number(task.intervalDays || 90)),
    lastCompletedDate: task.lastDone || null,
    nextDueDate: task.nextDue,
    priority: 'medium',
    status: 'scheduled',
    notes: task.notes || null,
    serviceHistory: task.history || [],
    tags: task.tags || [],
    archivedAt: task.archived ? task.updatedAt || new Date().toISOString() : null,
    meta: {
      legacyId: task.id,
      legacyItemId: task.itemId,
      source: 'home-inventory',
    },
  };
}

export function mapPgRowToMaintenanceTask(row: Record<string, unknown>): HomeMaintenanceTask | null {
  const meta = (row.meta && typeof row.meta === 'object' ? row.meta : {}) as Record<string, unknown>;
  const itemId =
    typeof meta.legacyItemId === 'string' && meta.legacyItemId
      ? meta.legacyItemId
      : String(row.itemId || row.item_id || '');
  if (!itemId) return null;
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const now = new Date().toISOString();
  const rawHistory = Array.isArray(row.serviceHistory || row.service_history)
    ? ((row.serviceHistory || row.service_history) as Array<Record<string, unknown>>)
    : [];

  return {
    id,
    itemId,
    title: String(row.title || 'Maintenance Task'),
    intervalDays: Math.max(1, Number(row.frequencyDays ?? row.frequency_days ?? 90)),
    lastDone:
      row.lastCompletedDate || row.last_completed_date
        ? String(row.lastCompletedDate || row.last_completed_date).slice(0, 10)
        : undefined,
    nextDue: String(row.nextDueDate || row.next_due_date || now).slice(0, 10),
    notes: row.notes ? String(row.notes) : undefined,
    history: rawHistory.map((h) => ({
      date: String(h.date || now).slice(0, 10),
      notes: h.notes ? String(h.notes) : undefined,
    })) as MaintenanceCompletionEntry[],
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archivedAt || row.archived_at),
    createdAt: String(row.createdAt || row.created_at || now),
    updatedAt: String(row.updatedAt || row.updated_at || now),
  };
}

async function postRecord(slug: string, payload: Record<string, unknown>): Promise<void> {
  if (!canUseApi()) return;
  try {
    await fetch(`/api/${slug}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
  } catch {
    // Offline-first fallback: Dexie retains state until next online sync
  }
}

export async function syncHomeRoomToPostgres(room: HomeRoom): Promise<void> {
  await postRecord('home-rooms', mapRoomToPgPayload(room));
}

export async function syncHomeItemToPostgres(item: HomeItem): Promise<void> {
  await postRecord('home-items', mapItemToPgPayload(item));
}

export async function syncHomeWishlistToPostgres(wish: HomeWishlistItem): Promise<void> {
  await postRecord('home-items', mapWishlistToPgPayload(wish));
}

export async function syncHomeTaskToPostgres(task: HomeMaintenanceTask): Promise<void> {
  await postRecord('home-maintenance', mapMaintenanceTaskToPgPayload(task));
}

/**
 * Hydrates Home Inventory Dexie cache from Postgres `/api/home-rooms`, `/api/home-items`,
 * and `/api/home-maintenance` on mount so records survive browser resets and sync across devices.
 * Also pushes default seeded rooms to Postgres if the server table is empty.
 */
export async function hydrateHomeInventoryFromPostgres(): Promise<void> {
  if (!canUseApi()) return;
  try {
    const [roomsRes, itemsRes, tasksRes] = await Promise.all([
      fetch('/api/home-rooms?pageSize=200&includeArchived=true', { credentials: 'include' }),
      fetch('/api/home-items?pageSize=200&includeArchived=true', { credentials: 'include' }),
      fetch('/api/home-maintenance?pageSize=200&includeArchived=true', { credentials: 'include' }),
    ]);

    if (roomsRes.ok) {
      const data = (await roomsRes.json()) as { items?: Record<string, unknown>[] };
      const pgRooms = Array.isArray(data.items) ? data.items.map(mapPgRowToRoom) : [];
      if (pgRooms.length > 0) {
        await db.homeRooms.bulkPut(pgRooms);
      } else {
        const localRooms = await db.homeRooms.toArray();
        for (const r of localRooms) {
          await syncHomeRoomToPostgres(r);
        }
      }
    }

    if (itemsRes.ok) {
      const data = (await itemsRes.json()) as { items?: Record<string, unknown>[] };
      const rows = Array.isArray(data.items) ? data.items : [];
      const pgItems: HomeItem[] = [];
      const pgWishlists: HomeWishlistItem[] = [];
      for (const row of rows) {
        const isWish = Boolean(row.isWishlist ?? row.is_wishlist);
        if (isWish) pgWishlists.push(mapPgRowToWishlist(row));
        else pgItems.push(mapPgRowToItem(row));
      }
      if (pgItems.length > 0) await db.homeItems.bulkPut(pgItems);
      if (pgWishlists.length > 0) await db.homeWishlists.bulkPut(pgWishlists);
    }

    if (tasksRes.ok) {
      const data = (await tasksRes.json()) as { items?: Record<string, unknown>[] };
      const rows = Array.isArray(data.items) ? data.items : [];
      const pgTasks = rows
        .map(mapPgRowToMaintenanceTask)
        .filter((t): t is HomeMaintenanceTask => t !== null);
      if (pgTasks.length > 0) await db.homeMaintenanceTasks.bulkPut(pgTasks);
    }
  } catch {
    // Silent offline fallback
  }
}
