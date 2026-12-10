import { db } from '../../lib/db';
import { computeKitchenStatus } from './engine';
import type {
  EquipmentCondition,
  KitchenItem,
  KitchenItemType,
  KitchenLog,
  KitchenLogReason,
  KitchenRecipe,
  KitchenStorageLocation,
  LpgCylinderEntry,
  RecipeIngredient,
} from './types';

function canSyncWithServer(): boolean {
  return typeof window !== 'undefined' && typeof fetch === 'function';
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

function mapStorageLocationToZone(loc: KitchenStorageLocation): string {
  switch (loc) {
    case 'fridge':
      return 'fridge';
    case 'freezer':
      return 'freezer';
    case 'shelf':
      return 'spice_rack';
    case 'cabinet':
    case 'pantry':
    default:
      return 'pantry';
  }
}

function mapZoneToStorageLocation(zone: unknown, metaLoc?: unknown): KitchenStorageLocation {
  if (
    metaLoc === 'shelf' ||
    metaLoc === 'cabinet' ||
    metaLoc === 'fridge' ||
    metaLoc === 'freezer' ||
    metaLoc === 'pantry'
  ) {
    return metaLoc;
  }
  switch (zone) {
    case 'fridge':
      return 'fridge';
    case 'freezer':
      return 'freezer';
    case 'spice_rack':
      return 'shelf';
    default:
      return 'pantry';
  }
}

function mapKitchenStatusToPg(item: KitchenItem): 'in_stock' | 'low' | 'out' | 'expired' {
  const status = computeKitchenStatus(item).status;
  if (status === 'Out') return 'out';
  if (status === 'Expired') return 'expired';
  if (status === 'Low') return 'low';
  return 'in_stock';
}

export function mapKitchenItemToPgPayload(item: KitchenItem): Record<string, unknown> {
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    storageZone: mapStorageLocationToZone(item.storageLocation),
    quantity: item.currentQuantity,
    unit: item.unit,
    minThreshold: item.minimumQuantity,
    unitPrice: item.lastPrice ?? 0,
    expiryDate: item.expiryDate || null,
    stockStatus: mapKitchenStatusToPg(item),
    tags: item.tags,
    archivedAt: item.archived ? item.updatedAt : null,
    meta: {
      legacyId: item.id,
      type: item.type,
      baselineQuantity: item.baselineQuantity,
      typicalPurchaseQuantity: item.typicalPurchaseQuantity,
      storageLocation: item.storageLocation,
      brand: item.brand,
      preferredShop: item.preferredShop,
      openedOn: item.openedOn,
      perishable: item.perishable,
      notes: item.notes,
      condition: item.condition,
      warrantyExpiry: item.warrantyExpiry,
    },
  };
}

export function mapPgRowToKitchenItem(row: Record<string, unknown>): KitchenItem {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const currentQuantity = Number(row.quantity ?? 0) || 0;
  const baselineQuantity =
    meta.baselineQuantity !== undefined ? Number(meta.baselineQuantity) : currentQuantity;
  const minimumQuantity = Number(row.minThreshold ?? row.min_threshold ?? 1) || 0;
  const typicalPurchaseQuantity =
    meta.typicalPurchaseQuantity !== undefined && Number(meta.typicalPurchaseQuantity) > 0
      ? Number(meta.typicalPurchaseQuantity)
      : Math.max(1, minimumQuantity || 1);
  const unitPrice = Number(row.unitPrice ?? row.unit_price ?? 0);
  const type: KitchenItemType = meta.type === 'equipment' ? 'equipment' : 'consumable';

  return {
    id,
    type,
    name: String(row.name ?? 'Pantry Item'),
    category: String(row.category ?? 'Other'),
    unit: String(row.unit ?? 'pcs'),
    currentQuantity,
    baselineQuantity,
    minimumQuantity,
    typicalPurchaseQuantity,
    storageLocation: mapZoneToStorageLocation(row.storageZone ?? row.storage_zone, meta.storageLocation),
    brand: typeof meta.brand === 'string' && meta.brand ? meta.brand : undefined,
    preferredShop:
      typeof meta.preferredShop === 'string' && meta.preferredShop ? meta.preferredShop : undefined,
    lastPrice: Number.isFinite(unitPrice) && unitPrice > 0 ? unitPrice : undefined,
    expiryDate: toIsoDate(row.expiryDate ?? row.expiry_date),
    openedOn: toIsoDate(meta.openedOn),
    perishable: Boolean(meta.perishable),
    notes: typeof meta.notes === 'string' && meta.notes ? meta.notes : undefined,
    condition:
      meta.condition === 'Good' || meta.condition === 'Worn' || meta.condition === 'Needs replacing'
        ? (meta.condition as EquipmentCondition)
        : undefined,
    warrantyExpiry: toIsoDate(meta.warrantyExpiry),
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archived ?? row.archivedAt ?? row.archived_at),
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
  };
}

export function mapKitchenLogToPgPayload(log: KitchenLog): Record<string, unknown> {
  return {
    id: log.id,
    itemId: log.itemId,
    changeQty: log.change,
    reason: log.reason,
    loggedAt: log.date,
    priceInr: log.price ?? null,
    note: log.note ?? null,
    meta: {
      legacyId: log.id,
      legacyItemId: log.itemId,
    },
  };
}

export function mapPgRowToKitchenLog(row: Record<string, unknown>): KitchenLog {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const itemId =
    typeof meta.legacyItemId === 'string' && meta.legacyItemId
      ? meta.legacyItemId
      : String(row.itemId ?? row.item_id ?? '');
  const validReasons: KitchenLogReason[] = ['purchased', 'used', 'wasted', 'expired', 'corrected'];
  const rawReason = String(row.reason ?? 'corrected') as KitchenLogReason;
  const priceRaw = row.priceInr ?? row.price_inr;

  return {
    id,
    itemId,
    change: Number(row.changeQty ?? row.change_qty ?? 0) || 0,
    reason: validReasons.includes(rawReason) ? rawReason : 'corrected',
    date: toIsoTimestamp(row.loggedAt ?? row.logged_at ?? row.createdAt ?? row.created_at),
    price: priceRaw !== null && priceRaw !== undefined && Number.isFinite(Number(priceRaw))
      ? Number(priceRaw)
      : undefined,
    note: typeof row.note === 'string' && row.note ? row.note : undefined,
  };
}

export function mapLpgEntryToPgPayload(entry: LpgCylinderEntry): Record<string, unknown> {
  return {
    id: entry.id,
    cylinderLabel: entry.provider || 'Kitchen LPG',
    connectedDate: entry.changedDate,
    weightKg: entry.cylinderWeightKg ?? 14.2,
    refillCost: entry.price ?? 0,
    provider: entry.provider ?? null,
    status: 'active',
    tags: entry.tags,
    archivedAt: entry.archived ? entry.updatedAt : null,
    meta: {
      legacyId: entry.id,
      notes: entry.notes,
    },
  };
}

export function mapPgRowToLpgEntry(row: Record<string, unknown>): LpgCylinderEntry {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const refillCost = Number(row.refillCost ?? row.refill_cost ?? 0);
  const weightKg = Number(row.weightKg ?? row.weight_kg ?? 14.2);

  return {
    id,
    changedDate: toIsoDate(row.connectedDate ?? row.connected_date) ?? new Date().toISOString().slice(0, 10),
    price: Number.isFinite(refillCost) && refillCost > 0 ? refillCost : undefined,
    provider:
      typeof row.provider === 'string' && row.provider
        ? row.provider
        : typeof row.cylinderLabel === 'string' && row.cylinderLabel
          ? row.cylinderLabel
          : undefined,
    cylinderWeightKg: Number.isFinite(weightKg) && weightKg > 0 ? weightKg : 14.2,
    notes: typeof meta.notes === 'string' && meta.notes ? meta.notes : undefined,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archived ?? row.archivedAt ?? row.archived_at),
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
  };
}

export function mapKitchenRecipeToPgPayload(recipe: KitchenRecipe): Record<string, unknown> {
  return {
    id: recipe.id,
    title: recipe.name,
    cuisine: 'Indian',
    servings: recipe.servings ?? 2,
    instructions: recipe.notes ?? null,
    ingredients: recipe.ingredients,
    tags: recipe.tags,
    archivedAt: recipe.archived ? recipe.updatedAt : null,
    meta: {
      legacyId: recipe.id,
    },
  };
}

export function mapPgRowToKitchenRecipe(row: Record<string, unknown>): KitchenRecipe {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const rawIngredients = Array.isArray(row.ingredients) ? row.ingredients : [];
  const ingredients: RecipeIngredient[] = rawIngredients
    .map((entry): RecipeIngredient | null => {
      if (!entry || typeof entry !== 'object') return null;
      const e = entry as Record<string, unknown>;
      const name = String(e.name ?? e.item ?? '').trim();
      if (!name) return null;
      return {
        name,
        quantity: Number(e.quantity ?? 1) || 1,
        unit: String(e.unit ?? 'pcs'),
        ...(typeof e.kitchenItemId === 'string' ? { kitchenItemId: e.kitchenItemId } : {}),
      };
    })
    .filter((x): x is RecipeIngredient => x !== null);

  return {
    id,
    name: String(row.title ?? row.name ?? 'Untitled Recipe'),
    servings: Number(row.servings ?? 2) || 2,
    ingredients,
    notes: typeof row.instructions === 'string' && row.instructions ? row.instructions : undefined,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archived ?? row.archivedAt ?? row.archived_at),
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
  };
}

async function upsertPgRecord(slug: string, payload: Record<string, unknown>): Promise<void> {
  if (!canSyncWithServer()) return;
  try {
    const id = encodeURIComponent(String(payload.id ?? ''));
    const patchRes = await fetch(`/api/${slug}/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
    if (patchRes.ok) return;
    if (patchRes.status === 404) {
      await fetch(`/api/${slug}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
    }
  } catch {
    // Offline-safe non-blocking sync
  }
}

async function deletePgRecord(slug: string, id: string): Promise<void> {
  if (!canSyncWithServer()) return;
  try {
    await fetch(`/api/${slug}/${encodeURIComponent(id)}?hard=true`, {
      method: 'DELETE',
      credentials: 'include',
    });
  } catch {
    // Offline-safe
  }
}

export async function syncKitchenItemToPostgres(item: KitchenItem): Promise<void> {
  await upsertPgRecord('kitchen', mapKitchenItemToPgPayload(item));
}

export async function syncKitchenLogToPostgres(log: KitchenLog): Promise<void> {
  await upsertPgRecord('kitchen-logs', mapKitchenLogToPgPayload(log));
}

export async function deleteKitchenLogFromPostgres(logId: string): Promise<void> {
  await deletePgRecord('kitchen-logs', logId);
}

export async function syncLpgEntryToPostgres(entry: LpgCylinderEntry): Promise<void> {
  await upsertPgRecord('kitchen-lpg', mapLpgEntryToPgPayload(entry));
}

export async function syncKitchenRecipeToPostgres(recipe: KitchenRecipe): Promise<void> {
  await upsertPgRecord('kitchen-recipes', mapKitchenRecipeToPgPayload(recipe));
}

async function fetchPgCollection(slug: string): Promise<Record<string, unknown>[] | null> {
  if (!canSyncWithServer()) return null;
  try {
    const res = await fetch(`/api/${slug}?limit=500&includeArchived=true`, {
      credentials: 'include',
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { items?: Record<string, unknown>[] };
    return Array.isArray(json.items) ? json.items : [];
  } catch {
    return null;
  }
}

export async function hydrateKitchenFromPostgres(): Promise<void> {
  if (!canSyncWithServer()) return;
  const [pgItems, pgLogs, pgLpg, pgRecipes] = await Promise.all([
    fetchPgCollection('kitchen'),
    fetchPgCollection('kitchen-logs'),
    fetchPgCollection('kitchen-lpg'),
    fetchPgCollection('kitchen-recipes'),
  ]);

  if (pgItems && pgItems.length > 0) {
    const mapped = pgItems.map(mapPgRowToKitchenItem);
    await db.kitchenItems.bulkPut(mapped);
  }
  if (pgLogs && pgLogs.length > 0) {
    const mapped = pgLogs.map(mapPgRowToKitchenLog);
    await db.kitchenLogs.bulkPut(mapped);
  }
  if (pgLpg && pgLpg.length > 0) {
    const mapped = pgLpg.map(mapPgRowToLpgEntry);
    await db.kitchenLpgEntries.bulkPut(mapped);
  }
  if (pgRecipes && pgRecipes.length > 0) {
    const mapped = pgRecipes.map(mapPgRowToKitchenRecipe);
    await db.kitchenRecipes.bulkPut(mapped);
  }
}
