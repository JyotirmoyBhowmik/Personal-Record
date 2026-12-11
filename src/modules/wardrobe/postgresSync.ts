import { db } from '../../lib/db';
import {
  canSyncWithServer,
  deleteRecordFromPostgresApi,
  fetchCollectionFromPostgresApi,
  replaceDexieCache,
  syncRecordToPostgresApi,
} from '../../lib/postgres-sync-helper';
import {
  IRON_TEMPERATURES,
  WARDROBE_OCCASIONS,
  WARDROBE_SEASONS,
  WARDROBE_STATUSES,
  type CareInstructions,
  type IronTemperature,
  type Outfit,
  type WardrobeItem,
  type WardrobeOccasion,
  type WardrobeSeason,
  type WardrobeStatus,
  type WardrobeWishlistItem,
  type WearLog,
} from './types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asUuidOrNull(val?: string): string | null {
  if (!val) return null;
  return UUID_RE.test(val) ? val : null;
}

function toIsoDate(val: unknown): string | undefined {
  if (!val) return undefined;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  const str = String(val).trim();
  if (!str) return undefined;
  const isoMatch = str.match(/^\d{4}-\d{2}-\d{2}/);
  if (isoMatch) return isoMatch[0];
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString().slice(0, 10);
}

function toIsoTimestamp(val: unknown): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val.toISOString();
  if (typeof val === 'string' && val.trim()) {
    const parsed = new Date(val);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
}

export function mapWardrobeCategoryToPg(
  category: string,
): 'top' | 'bottom' | 'outerwear' | 'footwear' | 'ethnic' | 'accessory' | 'activewear' | 'formal' {
  const lower = category.trim().toLowerCase();
  if (lower.includes('kurta') || lower.includes('ethnic') || lower.includes('saree') || lower.includes('sherwani')) {
    return 'ethnic';
  }
  if (lower.includes('trouser') || lower.includes('jean') || lower.includes('pant') || lower.includes('short') || lower.includes('bottom')) {
    return 'bottom';
  }
  if (lower.includes('jacket') || lower.includes('sweater') || lower.includes('coat') || lower.includes('hoodie') || lower.includes('outer')) {
    return 'outerwear';
  }
  if (lower.includes('shoe') || lower.includes('footwear') || lower.includes('sneaker') || lower.includes('sandal') || lower.includes('boot')) {
    return 'footwear';
  }
  if (lower.includes('sport') || lower.includes('gym') || lower.includes('active')) {
    return 'activewear';
  }
  if (lower.includes('formal') || lower.includes('suit') || lower.includes('blazer')) {
    return 'formal';
  }
  if (
    lower.includes('belt') ||
    lower.includes('watch') ||
    lower.includes('accessor') ||
    lower.includes('sock') ||
    lower.includes('tie') ||
    lower.includes('cap')
  ) {
    return 'accessory';
  }
  return 'top';
}

export function mapWardrobeSeasonToPg(season: WardrobeSeason): 'all' | 'summer' | 'monsoon' | 'winter' {
  const lower = season.toLowerCase();
  if (lower === 'summer' || lower === 'monsoon' || lower === 'winter') return lower;
  return 'all';
}

function mapPgSeasonToWardrobe(season: unknown): WardrobeSeason {
  const lower = String(season ?? 'all').toLowerCase();
  if (lower === 'summer') return 'Summer';
  if (lower === 'monsoon') return 'Monsoon';
  if (lower === 'winter') return 'Winter';
  return 'All';
}

export function mapWardrobeStatusToPgCare(
  status: WardrobeStatus,
): 'clean' | 'laundry' | 'dry_clean' | 'tailor' | 'archived' {
  switch (status) {
    case 'In laundry':
      return 'laundry';
    case 'Needs repair':
      return 'tailor';
    case 'Donated':
    case 'Discarded':
      return 'archived';
    case 'In use':
    case 'Stored':
    default:
      return 'clean';
  }
}

function mapPgCareToWardrobeStatus(careStatus: unknown, metaStatus?: unknown): WardrobeStatus {
  if (typeof metaStatus === 'string' && (WARDROBE_STATUSES as readonly string[]).includes(metaStatus)) {
    return metaStatus as WardrobeStatus;
  }
  switch (careStatus) {
    case 'laundry':
      return 'In laundry';
    case 'tailor':
      return 'Needs repair';
    case 'archived':
      return 'Donated';
    default:
      return 'In use';
  }
}

function parseOccasion(val: unknown): WardrobeOccasion {
  const str = String(val ?? 'Casual').trim().toLowerCase();
  const match = WARDROBE_OCCASIONS.find((o) => o.toLowerCase() === str);
  return match ?? 'Casual';
}

function parseCareInstructions(raw: unknown): CareInstructions {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const rawIron = String(obj.ironTemp ?? 'Medium');
    const ironTemp: IronTemperature = (IRON_TEMPERATURES as readonly string[]).includes(rawIron)
      ? (rawIron as IronTemperature)
      : 'Medium';
    return {
      wash: typeof obj.wash === 'string' && obj.wash ? obj.wash : 'Machine wash cold',
      dryClean: Boolean(obj.dryClean),
      ironTemp,
      notes: typeof obj.notes === 'string' ? obj.notes : '',
    };
  }
  return {
    wash: 'Machine wash cold',
    dryClean: false,
    ironTemp: 'Medium',
    notes: '',
  };
}

export function mapWardrobeItemToPgPayload(item: WardrobeItem): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: item.name,
    category: mapWardrobeCategoryToPg(item.category),
    brand: item.brand ?? null,
    color: item.colorName,
    sizeLabel: item.size ?? null,
    season: mapWardrobeSeasonToPg(item.season),
    purchaseDate: toIsoDate(item.purchaseDate) ?? null,
    purchasePrice: item.purchasePrice ?? 0,
    wearCount: item.wearCount ?? 0,
    lastWornDate: toIsoDate(item.lastWornAt) ?? null,
    careStatus: mapWardrobeStatusToPgCare(item.status),
    tags: item.tags,
    archivedAt: item.archived ? item.updatedAt : null,
    meta: {
      legacyId: item.id,
      category: item.category,
      colorName: item.colorName,
      colorHex: item.colorHex,
      pattern: item.pattern,
      material: item.material,
      fitNote: item.fitNote,
      occasions: item.occasions,
      purchasedFrom: item.purchasedFrom,
      careInstructions: item.careInstructions,
      status: item.status,
      statusNote: item.statusNote,
      statusChangedAt: item.statusChangedAt,
      location: item.location,
      photoId: item.photoId,
      lastWornAt: item.lastWornAt,
      lastDryCleanedAt: item.lastDryCleanedAt ?? null,
      careReminderDate: item.careReminderDate,
      careReminderNote: item.careReminderNote,
      rating: item.rating,
      notes: item.notes,
    },
  };
  if (UUID_RE.test(item.id)) payload.id = item.id;
  return payload;
}

export function mapPgRowToWardrobeItem(row: Record<string, unknown>): WardrobeItem {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const priceNum = Number(row.purchasePrice ?? row.purchase_price ?? 0);
  const rawOccasions = Array.isArray(meta.occasions) ? meta.occasions : ['Casual'];
  const occasions = rawOccasions.map(parseOccasion);
  const season =
    typeof meta.season === 'string' && (WARDROBE_SEASONS as readonly string[]).includes(meta.season)
      ? (meta.season as WardrobeSeason)
      : mapPgSeasonToWardrobe(row.season);

  const lastWornAt =
    typeof meta.lastWornAt === 'string'
      ? meta.lastWornAt
      : toIsoDate(row.lastWornDate ?? row.last_worn_date) ?? null;

  return {
    id,
    name: String(row.name ?? 'Wardrobe Item'),
    category:
      typeof meta.category === 'string' && meta.category
        ? meta.category
        : String(row.category ?? 'Shirt'),
    colorName:
      typeof meta.colorName === 'string' && meta.colorName
        ? meta.colorName
        : String(row.color ?? 'Navy'),
    colorHex:
      typeof meta.colorHex === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(meta.colorHex)
        ? meta.colorHex
        : '#1E3A5F',
    pattern: typeof meta.pattern === 'string' && meta.pattern ? meta.pattern : undefined,
    material: typeof meta.material === 'string' && meta.material ? meta.material : undefined,
    brand: typeof row.brand === 'string' && row.brand ? row.brand : undefined,
    size:
      typeof row.sizeLabel === 'string' && row.sizeLabel
        ? row.sizeLabel
        : typeof row.size_label === 'string' && row.size_label
          ? row.size_label
          : undefined,
    fitNote: typeof meta.fitNote === 'string' && meta.fitNote ? meta.fitNote : undefined,
    season,
    occasions: occasions.length > 0 ? occasions : ['Casual'],
    purchaseDate: toIsoDate(row.purchaseDate ?? row.purchase_date),
    purchasePrice: Number.isFinite(priceNum) && priceNum > 0 ? priceNum : undefined,
    purchasedFrom:
      typeof meta.purchasedFrom === 'string' && meta.purchasedFrom ? meta.purchasedFrom : undefined,
    careInstructions: parseCareInstructions(meta.careInstructions),
    status: mapPgCareToWardrobeStatus(row.careStatus ?? row.care_status, meta.status),
    statusNote: typeof meta.statusNote === 'string' && meta.statusNote ? meta.statusNote : undefined,
    statusChangedAt:
      typeof meta.statusChangedAt === 'string' && meta.statusChangedAt
        ? meta.statusChangedAt
        : undefined,
    location: typeof meta.location === 'string' && meta.location ? meta.location : undefined,
    photoId: typeof meta.photoId === 'string' && meta.photoId ? meta.photoId : undefined,
    wearCount: Number(row.wearCount ?? row.wear_count ?? 0) || 0,
    lastWornAt,
    lastDryCleanedAt:
      typeof meta.lastDryCleanedAt === 'string' ? meta.lastDryCleanedAt : null,
    careReminderDate: toIsoDate(meta.careReminderDate),
    careReminderNote:
      typeof meta.careReminderNote === 'string' && meta.careReminderNote
        ? meta.careReminderNote
        : undefined,
    rating:
      typeof meta.rating === 'number' && meta.rating >= 1 && meta.rating <= 5
        ? Math.round(meta.rating)
        : undefined,
    notes: typeof meta.notes === 'string' && meta.notes ? meta.notes : undefined,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archived ?? row.archivedAt ?? row.archived_at),
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
  };
}

export function mapOutfitToPgPayload(outfit: Outfit): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: outfit.name,
    occasion: outfit.occasion.toLowerCase(),
    season: mapWardrobeSeasonToPg(outfit.season),
    rating: 5,
    wearCount: outfit.wearCount ?? 0,
    lastWornDate: toIsoDate(outfit.lastWornAt) ?? null,
    itemIds: outfit.items.filter((itemId) => UUID_RE.test(itemId)),
    notes: outfit.notes ?? null,
    tags: outfit.tags,
    archivedAt: outfit.archived ? outfit.updatedAt : null,
    meta: {
      legacyId: outfit.id,
      legacyItemIds: outfit.items,
      occasion: outfit.occasion,
      photoId: outfit.photoId,
      lastWornAt: outfit.lastWornAt,
    },
  };
  if (UUID_RE.test(outfit.id)) payload.id = outfit.id;
  return payload;
}

export function mapPgRowToOutfit(row: Record<string, unknown>): Outfit {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const rawItems = Array.isArray(meta.legacyItemIds)
    ? meta.legacyItemIds
    : Array.isArray(row.itemIds)
      ? row.itemIds
      : Array.isArray(row.item_ids)
        ? row.item_ids
        : [];
  const lastWornAt =
    typeof meta.lastWornAt === 'string'
      ? meta.lastWornAt
      : toIsoDate(row.lastWornDate ?? row.last_worn_date) ?? null;

  return {
    id,
    name: String(row.name ?? 'Saved Outfit'),
    items: rawItems.map(String),
    occasion: parseOccasion(meta.occasion ?? row.occasion),
    season: mapPgSeasonToWardrobe(row.season),
    photoId: typeof meta.photoId === 'string' && meta.photoId ? meta.photoId : undefined,
    wearCount: Number(row.wearCount ?? row.wear_count ?? 0) || 0,
    lastWornAt,
    notes: typeof row.notes === 'string' && row.notes ? row.notes : undefined,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archived ?? row.archivedAt ?? row.archived_at),
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
  };
}

export function mapWearLogToPgPayload(log: WearLog): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    itemId: asUuidOrNull(log.itemId),
    outfitId: asUuidOrNull(log.outfitId),
    wornDate: toIsoTimestamp(log.date),
    notes: log.notes ?? null,
    meta: {
      legacyId: log.id,
      legacyItemId: log.itemId,
      legacyOutfitId: log.outfitId,
    },
  };
  if (UUID_RE.test(log.id)) payload.id = log.id;
  return payload;
}

export function mapPgRowToWearLog(row: Record<string, unknown>): WearLog {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const itemId =
    typeof meta.legacyItemId === 'string' && meta.legacyItemId
      ? meta.legacyItemId
      : typeof (row.itemId ?? row.item_id) === 'string'
        ? String(row.itemId ?? row.item_id)
        : undefined;
  const outfitId =
    typeof meta.legacyOutfitId === 'string' && meta.legacyOutfitId
      ? meta.legacyOutfitId
      : typeof (row.outfitId ?? row.outfit_id) === 'string'
        ? String(row.outfitId ?? row.outfit_id)
        : undefined;

  return {
    id,
    itemId,
    outfitId,
    date: toIsoTimestamp(row.wornDate ?? row.worn_date ?? row.createdAt ?? row.created_at),
    notes: typeof row.notes === 'string' && row.notes ? row.notes : undefined,
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
  };
}

export function mapWardrobeWishlistToPgPayload(wish: WardrobeWishlistItem): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: wish.name,
    category: wish.category,
    colorName: wish.colorName ?? null,
    colorHex: wish.colorHex ?? null,
    brand: wish.brand ?? null,
    targetPrice: wish.targetPrice ?? null,
    notes: wish.notes ?? null,
    addedToShoppingAt: wish.addedToShoppingAt ?? null,
    tags: wish.tags,
    archivedAt: wish.archived ? wish.updatedAt : null,
    meta: {
      legacyId: wish.id,
    },
  };
  if (UUID_RE.test(wish.id)) payload.id = wish.id;
  return payload;
}

export function mapPgRowToWardrobeWishlist(row: Record<string, unknown>): WardrobeWishlistItem {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const priceRaw = row.targetPrice ?? row.target_price;
  const priceNum = priceRaw !== null && priceRaw !== undefined ? Number(priceRaw) : NaN;

  return {
    id,
    name: String(row.name ?? 'Wishlist Item'),
    category: String(row.category ?? 'Shirt'),
    colorName:
      typeof (row.colorName ?? row.color_name) === 'string' && String(row.colorName ?? row.color_name)
        ? String(row.colorName ?? row.color_name)
        : undefined,
    colorHex:
      typeof (row.colorHex ?? row.color_hex) === 'string' && String(row.colorHex ?? row.color_hex)
        ? String(row.colorHex ?? row.color_hex)
        : undefined,
    brand: typeof row.brand === 'string' && row.brand ? row.brand : undefined,
    targetPrice: Number.isFinite(priceNum) && priceNum >= 0 ? priceNum : undefined,
    notes: typeof row.notes === 'string' && row.notes ? row.notes : undefined,
    addedToShoppingAt:
      row.addedToShoppingAt || row.added_to_shopping_at
        ? toIsoTimestamp(row.addedToShoppingAt ?? row.added_to_shopping_at)
        : undefined,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archived ?? row.archivedAt ?? row.archived_at),
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
  };
}

export async function syncWardrobeItemToPostgres(item: WardrobeItem): Promise<void> {
  await syncRecordToPostgresApi('wardrobe', mapWardrobeItemToPgPayload(item));
}

export async function deleteWardrobeItemFromPostgres(id: string): Promise<void> {
  await deleteRecordFromPostgresApi('wardrobe', id, true);
}

export async function syncOutfitToPostgres(outfit: Outfit): Promise<void> {
  await syncRecordToPostgresApi('wardrobe-outfits', mapOutfitToPgPayload(outfit));
}

export async function syncWearLogToPostgres(log: WearLog): Promise<void> {
  await syncRecordToPostgresApi('wardrobe-wear-logs', mapWearLogToPgPayload(log));
}

export async function deleteWearLogFromPostgres(id: string): Promise<void> {
  await deleteRecordFromPostgresApi('wardrobe-wear-logs', id, true);
}

export async function syncWardrobeWishlistToPostgres(wish: WardrobeWishlistItem): Promise<void> {
  await syncRecordToPostgresApi('wardrobe-wishlist', mapWardrobeWishlistToPgPayload(wish));
}

export async function fetchWardrobeCollectionsFromPostgres(): Promise<{
  items: WardrobeItem[] | null;
  outfits: Outfit[] | null;
  wearLogs: WearLog[] | null;
  wishlist: WardrobeWishlistItem[] | null;
}> {
  if (!canSyncWithServer()) {
    return { items: null, outfits: null, wearLogs: null, wishlist: null };
  }
  const [pgItems, pgOutfits, pgWearLogs, pgWishlist] = await Promise.all([
    fetchCollectionFromPostgresApi('wardrobe'),
    fetchCollectionFromPostgresApi('wardrobe-outfits'),
    fetchCollectionFromPostgresApi('wardrobe-wear-logs'),
    fetchCollectionFromPostgresApi('wardrobe-wishlist'),
  ]);
  return {
    items: pgItems ? pgItems.map(mapPgRowToWardrobeItem) : null,
    outfits: pgOutfits ? pgOutfits.map(mapPgRowToOutfit) : null,
    wearLogs: pgWearLogs ? pgWearLogs.map(mapPgRowToWearLog) : null,
    wishlist: pgWishlist ? pgWishlist.map(mapPgRowToWardrobeWishlist) : null,
  };
}

export async function hydrateWardrobeFromPostgres(): Promise<void> {
  const { items, outfits, wearLogs, wishlist } = await fetchWardrobeCollectionsFromPostgres();
  if (items) await replaceDexieCache(db.wardrobeItems, items);
  if (outfits) await replaceDexieCache(db.wardrobeOutfits, outfits);
  if (wearLogs) await replaceDexieCache(db.wardrobeWearLogs, wearLogs);
  if (wishlist) await replaceDexieCache(db.wardrobeWishlist, wishlist);
}
