import { z } from 'zod';
import {
  KITCHEN_SCHEMA_VERSION,
  storedKitchenItemSchema,
  storedKitchenLogSchema,
  storedKitchenRecipeSchema,
  storedLpgEntrySchema,
  type KitchenItem,
  type KitchenLog,
  type KitchenRecipe,
  type KitchenStatus,
  type KitchenStorageLocation,
  type LpgCylinderEntry,
} from './types';
import type { ShoppingUnit } from '../shopping/types';

// ---------------------------------------------------------------------------
// Formatting & Numeric Helpers
// ---------------------------------------------------------------------------

export function roundQty(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1000) / 1000;
}

export function formatQty(n: number): string {
  const r = roundQty(n);
  return Number.isInteger(r) ? String(r) : String(Number(r.toFixed(2)));
}

export function formatInr(amount: number): string {
  if (!Number.isFinite(amount)) return '₹0';
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function normalizeKitchenKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function daysUntilDate(dateStr?: string, now: Date = new Date()): number | null {
  if (!dateStr || !dateStr.trim()) return null;
  const parsed = new Date(dateStr.length === 10 ? `${dateStr}T00:00:00` : dateStr);
  if (Number.isNaN(parsed.getTime())) return null;
  const startNow = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startTarget = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()).getTime();
  return Math.round((startTarget - startNow) / (1000 * 60 * 60 * 24));
}

export function daysBetweenDateStrings(fromDate: string, toDate: string): number | null {
  const a = new Date(fromDate.length === 10 ? `${fromDate}T00:00:00` : fromDate);
  const b = new Date(toDate.length === 10 ? `${toDate}T00:00:00` : toDate);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  const startA = new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime();
  const startB = new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime();
  return Math.round((startB - startA) / (1000 * 60 * 60 * 24));
}

// ---------------------------------------------------------------------------
// Status Computation (OK | Low | Out | Expiring | Expired)
// ---------------------------------------------------------------------------

export interface KitchenStatusInfo {
  status: KitchenStatus;
  daysUntilExpiry: number | null;
  detail: string;
  needsAction: boolean;
}

/**
 * Deterministic status computation for KitchenItem:
 * - Equipment:
 *   - currentQuantity <= 0 -> Out
 *   - condition === 'Needs replacing' -> Low (surfaces in Needed)
 *   - otherwise -> OK
 * - Consumable:
 *   - currentQuantity <= 0 -> Out
 *   - expiryDate < today -> Expired
 *   - expiryDate within 0..7 days -> Expiring
 *   - currentQuantity <= minimumQuantity -> Low
 *   - otherwise -> OK
 */
export function computeKitchenStatus(
  item: Pick<
    KitchenItem,
    'type' | 'currentQuantity' | 'minimumQuantity' | 'expiryDate' | 'condition' | 'unit'
  >,
  now: Date = new Date(),
): KitchenStatusInfo {
  if (item.type === 'equipment') {
    if (item.currentQuantity <= 0) {
      return {
        status: 'Out',
        daysUntilExpiry: null,
        detail: 'None available',
        needsAction: true,
      };
    }
    if (item.condition === 'Needs replacing') {
      return {
        status: 'Low',
        daysUntilExpiry: null,
        detail: 'Needs replacing',
        needsAction: true,
      };
    }
    return {
      status: 'OK',
      daysUntilExpiry: null,
      detail: item.condition ?? 'Good',
      needsAction: false,
    };
  }

  const expiryDays = daysUntilDate(item.expiryDate, now);

  if (item.currentQuantity <= 0) {
    return {
      status: 'Out',
      daysUntilExpiry: expiryDays,
      detail: `0 ${item.unit} left`,
      needsAction: true,
    };
  }

  if (expiryDays !== null && expiryDays < 0) {
    return {
      status: 'Expired',
      daysUntilExpiry: expiryDays,
      detail: `Expired ${Math.abs(expiryDays)}d ago`,
      needsAction: true,
    };
  }

  if (expiryDays !== null && expiryDays <= 7) {
    return {
      status: 'Expiring',
      daysUntilExpiry: expiryDays,
      detail: expiryDays === 0 ? 'Expires today' : `Expires in ${expiryDays}d`,
      needsAction: true,
    };
  }

  if (item.currentQuantity <= item.minimumQuantity) {
    return {
      status: 'Low',
      daysUntilExpiry: expiryDays,
      detail: `${formatQty(item.currentQuantity)} / min ${formatQty(item.minimumQuantity)} ${item.unit}`,
      needsAction: true,
    };
  }

  return {
    status: 'OK',
    daysUntilExpiry: expiryDays,
    detail: `${formatQty(item.currentQuantity)} ${item.unit} in stock`,
    needsAction: false,
  };
}

/**
 * Step size for fast +/- buttons based on unit so tapping feels natural
 * (e.g., 250g, 250ml, 0.5kg/L, or 1 pcs/pack).
 */
export function getStepAmountForUnit(unit: string): number {
  const u = unit.trim().toLowerCase();
  if (u === 'g' || u === 'ml') return 100;
  if (u === 'kg' || u === 'l') return 0.5;
  return 1;
}

// ---------------------------------------------------------------------------
// Log Consistency Verification
// ---------------------------------------------------------------------------

export function computeQuantityFromLogs(
  baselineQuantity: number,
  logs: readonly Pick<KitchenLog, 'change'>[],
): number {
  const sum = logs.reduce((acc, log) => acc + (Number.isFinite(log.change) ? log.change : 0), 0);
  return roundQty(Math.max(0, baselineQuantity + sum));
}

export function verifyLogConsistency(
  item: Pick<KitchenItem, 'id' | 'baselineQuantity' | 'currentQuantity'>,
  allLogs: readonly KitchenLog[],
): { consistent: boolean; expectedQuantity: number; actualQuantity: number; delta: number } {
  const itemLogs = allLogs.filter((l) => l.itemId === item.id);
  const expectedQuantity = computeQuantityFromLogs(item.baselineQuantity, itemLogs);
  const actualQuantity = roundQty(item.currentQuantity);
  const delta = roundQty(actualQuantity - expectedQuantity);
  return {
    consistent: Math.abs(delta) < 0.001,
    expectedQuantity,
    actualQuantity,
    delta,
  };
}

// ---------------------------------------------------------------------------
// Needed List, Filtering & Expiry Helpers
// ---------------------------------------------------------------------------

export interface KitchenStatusCounts {
  out: number;
  low: number;
  expiring: number;
  expired: number;
  ok: number;
  needed: number;
}

export function countKitchenStatuses(
  items: readonly KitchenItem[],
  now: Date = new Date(),
): KitchenStatusCounts {
  const counts: KitchenStatusCounts = { out: 0, low: 0, expiring: 0, expired: 0, ok: 0, needed: 0 };
  for (const item of items) {
    if (item.archived) continue;
    const { status } = computeKitchenStatus(item, now);
    if (status === 'Out') counts.out += 1;
    else if (status === 'Low') counts.low += 1;
    else if (status === 'Expiring') counts.expiring += 1;
    else if (status === 'Expired') counts.expired += 1;
    else counts.ok += 1;
  }
  counts.needed = counts.out + counts.low + counts.expiring + counts.expired;
  return counts;
}

export interface NeededKitchenEntry {
  item: KitchenItem;
  statusInfo: KitchenStatusInfo;
}

const NEEDED_SEVERITY_ORDER: Record<KitchenStatus, number> = {
  Out: 0,
  Expired: 1,
  Expiring: 2,
  Low: 3,
  OK: 4,
};

export function getNeededKitchenItems(
  items: readonly KitchenItem[],
  now: Date = new Date(),
  filterStatus: KitchenStatus | 'all' = 'all',
): NeededKitchenEntry[] {
  const out: NeededKitchenEntry[] = [];
  for (const item of items) {
    if (item.archived) continue;
    const statusInfo = computeKitchenStatus(item, now);
    if (!statusInfo.needsAction) continue;
    if (filterStatus !== 'all' && statusInfo.status !== filterStatus) continue;
    out.push({ item, statusInfo });
  }
  return out.sort((a, b) => {
    const sev = NEEDED_SEVERITY_ORDER[a.statusInfo.status] - NEEDED_SEVERITY_ORDER[b.statusInfo.status];
    if (sev !== 0) return sev;
    return a.item.name.localeCompare(b.item.name);
  });
}

export function groupNeededByCategory(
  entries: readonly NeededKitchenEntry[],
): { category: string; entries: NeededKitchenEntry[] }[] {
  const map = new Map<string, NeededKitchenEntry[]>();
  for (const entry of entries) {
    const cat = entry.item.category || 'Other';
    const list = map.get(cat) ?? [];
    list.push(entry);
    map.set(cat, list);
  }
  return Array.from(map.entries())
    .map(([category, list]) => ({ category, entries: list }))
    .sort((a, b) => a.category.localeCompare(b.category));
}

export interface KitchenFilterState {
  query?: string;
  category?: string;
  location?: KitchenStorageLocation | 'all';
  status?: KitchenStatus | 'all';
  type?: 'all' | 'consumable' | 'equipment';
  includeArchived?: boolean;
}

export function filterKitchenItems(
  items: readonly KitchenItem[],
  filter: KitchenFilterState,
  now: Date = new Date(),
): { item: KitchenItem; statusInfo: KitchenStatusInfo }[] {
  const q = (filter.query ?? '').trim().toLowerCase();
  const results: { item: KitchenItem; statusInfo: KitchenStatusInfo }[] = [];

  for (const item of items) {
    if (!filter.includeArchived && item.archived) continue;
    if (filter.type && filter.type !== 'all' && item.type !== filter.type) continue;
    if (filter.category && filter.category !== 'all' && item.category !== filter.category) continue;
    if (filter.location && filter.location !== 'all' && item.storageLocation !== filter.location) {
      continue;
    }

    const statusInfo = computeKitchenStatus(item, now);
    if (filter.status && filter.status !== 'all' && statusInfo.status !== filter.status) {
      continue;
    }

    if (q) {
      const hay = [
        item.name,
        item.category,
        item.storageLocation,
        item.brand ?? '',
        item.preferredShop ?? '',
        item.notes ?? '',
        ...item.tags,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) continue;
    }

    results.push({ item, statusInfo });
  }

  return results.sort((a, b) => {
    const sev = NEEDED_SEVERITY_ORDER[a.statusInfo.status] - NEEDED_SEVERITY_ORDER[b.statusInfo.status];
    if (sev !== 0) return sev;
    return a.item.name.localeCompare(b.item.name);
  });
}

export interface ExpiringEntry {
  item: KitchenItem;
  daysUntilExpiry: number;
  status: KitchenStatus;
  useFirstTip: string;
}

export function getExpiringSoonItems(
  items: readonly KitchenItem[],
  now: Date = new Date(),
  withinDays = 30,
): ExpiringEntry[] {
  const results: ExpiringEntry[] = [];
  for (const item of items) {
    if (item.archived || item.type === 'equipment' || item.currentQuantity <= 0) continue;
    const days = daysUntilDate(item.expiryDate, now);
    if (days === null || days > withinDays) continue;

    const { status } = computeKitchenStatus(item, now);
    let useFirstTip = 'Plan into upcoming meals';
    if (days < 0) {
      useFirstTip = 'Inspect & discard if spoiled (log as expired)';
    } else if (days <= 2) {
      useFirstTip = 'Use today or tomorrow to avoid waste';
    } else if (days <= 7) {
      useFirstTip = item.perishable
        ? 'Priority use-first this week (perishable)'
        : 'Move to front of shelf & use this week';
    } else if (item.openedOn) {
      useFirstTip = `Opened on ${item.openedOn} — finish before opening a fresh pack`;
    }

    results.push({ item, daysUntilExpiry: days, status, useFirstTip });
  }

  return results.sort((a, b) => a.daysUntilExpiry - b.daysUntilExpiry);
}

// ---------------------------------------------------------------------------
// Shopping Category & Unit Mapping
// ---------------------------------------------------------------------------

export function mapKitchenCategoryToShopping(category: string): string {
  const c = category.toLowerCase();
  if (c.includes('dairy')) return 'Dairy';
  if (c.includes('vegetable') || c.includes('fruit')) return 'Vegetables and fruit';
  if (c.includes('cleaning') || c.includes('disposable') || c.includes('utensil') || c.includes('gas')) {
    return 'Household';
  }
  return 'Grocery';
}

export function mapKitchenUnitToShopping(unit: string): {
  unit: ShoppingUnit;
  customUnit?: string;
} {
  const u = unit.trim();
  const standard: readonly ShoppingUnit[] = ['pcs', 'kg', 'g', 'L', 'ml', 'pack', 'dozen'];
  if ((standard as readonly string[]).includes(u)) {
    return { unit: u as ShoppingUnit };
  }
  if (u.toLowerCase() === 'l') return { unit: 'L' };
  return { unit: 'custom', customUnit: u };
}

// ---------------------------------------------------------------------------
// LPG Cylinder Tracker (Duration Learned from Past Entries)
// ---------------------------------------------------------------------------

export const DEFAULT_LPG_DURATION_DAYS = 45;

export interface LpgEstimate {
  lastEntry: LpgCylinderEntry | null;
  entryCount: number;
  intervalsDays: number[];
  expectedDurationDays: number;
  learnedFromHistory: boolean;
  daysSinceLastChange: number | null;
  daysUntilDue: number | null;
  nextDueDate: string | null;
  status: 'none' | 'ok' | 'due-soon' | 'overdue';
  averagePrice: number | null;
  estimatedMonthlyCost: number | null;
}

export function estimateLpgCylinder(
  entries: readonly LpgCylinderEntry[],
  now: Date = new Date(),
  rebookLeadDays = 7,
): LpgEstimate {
  const active = entries
    .filter((e) => !e.archived && e.changedDate)
    .sort((a, b) => a.changedDate.localeCompare(b.changedDate));

  if (active.length === 0) {
    return {
      lastEntry: null,
      entryCount: 0,
      intervalsDays: [],
      expectedDurationDays: DEFAULT_LPG_DURATION_DAYS,
      learnedFromHistory: false,
      daysSinceLastChange: null,
      daysUntilDue: null,
      nextDueDate: null,
      status: 'none',
      averagePrice: null,
      estimatedMonthlyCost: null,
    };
  }

  const intervalsDays: number[] = [];
  for (let i = 1; i < active.length; i += 1) {
    const diff = daysBetweenDateStrings(active[i - 1].changedDate, active[i].changedDate);
    if (diff !== null && diff > 0) {
      intervalsDays.push(diff);
    }
  }

  const learnedFromHistory = intervalsDays.length > 0;
  // Weighted slightly toward more recent cycles when >= 3 intervals exist
  let expectedDurationDays = DEFAULT_LPG_DURATION_DAYS;
  if (intervalsDays.length > 0) {
    const mean = intervalsDays.reduce((s, d) => s + d, 0) / intervalsDays.length;
    expectedDurationDays = Math.max(7, Math.round(mean));
  }

  const lastEntry = active[active.length - 1];
  const lastDate = new Date(`${lastEntry.changedDate}T00:00:00`);
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const daysSinceLastChange = daysBetweenDateStrings(lastEntry.changedDate, todayIso) ?? 0;

  const dueDateObj = new Date(lastDate.getTime() + expectedDurationDays * 24 * 60 * 60 * 1000);
  const nextDueDate = `${dueDateObj.getFullYear()}-${String(dueDateObj.getMonth() + 1).padStart(2, '0')}-${String(dueDateObj.getDate()).padStart(2, '0')}`;
  const daysUntilDue = expectedDurationDays - daysSinceLastChange;

  let status: LpgEstimate['status'] = 'ok';
  if (daysUntilDue < 0) status = 'overdue';
  else if (daysUntilDue <= rebookLeadDays) status = 'due-soon';

  const priced = active.filter((e) => typeof e.price === 'number' && e.price > 0);
  const averagePrice =
    priced.length > 0
      ? Math.round(priced.reduce((s, e) => s + (e.price ?? 0), 0) / priced.length)
      : null;
  const estimatedMonthlyCost =
    averagePrice !== null && expectedDurationDays > 0
      ? Math.round((averagePrice / expectedDurationDays) * 30)
      : null;

  return {
    lastEntry,
    entryCount: active.length,
    intervalsDays,
    expectedDurationDays,
    learnedFromHistory,
    daysSinceLastChange,
    daysUntilDue,
    nextDueDate,
    status,
    averagePrice,
    estimatedMonthlyCost,
  };
}

// ---------------------------------------------------------------------------
// Simple Recipe Check ("Can I cook this?")
// ---------------------------------------------------------------------------

function normalizeUnitAndAmount(qty: number, unit: string): { baseQty: number; family: string } {
  const u = unit.trim().toLowerCase();
  if (u === 'kg') return { baseQty: qty * 1000, family: 'mass' };
  if (u === 'g' || u === 'gm' || u === 'grams') return { baseQty: qty, family: 'mass' };
  if (u === 'l' || u === 'litre' || u === 'liter') return { baseQty: qty * 1000, family: 'volume' };
  if (u === 'ml') return { baseQty: qty, family: 'volume' };
  if (u === 'dozen') return { baseQty: qty * 12, family: 'count' };
  if (u === 'pcs' || u === 'pc' || u === 'piece' || u === 'pieces') return { baseQty: qty, family: 'count' };
  return { baseQty: qty, family: u };
}

function convertBaseToUnit(baseQty: number, targetUnit: string): number {
  const u = targetUnit.trim().toLowerCase();
  if (u === 'kg' || u === 'l' || u === 'litre' || u === 'liter') return roundQty(baseQty / 1000);
  if (u === 'dozen') return roundQty(baseQty / 12);
  return roundQty(baseQty);
}

export interface RecipeIngredientCheck {
  ingredientName: string;
  requiredQuantity: number;
  requiredUnit: string;
  matchedItem?: KitchenItem;
  availableQuantity: number;
  availableUnit?: string;
  state: 'have' | 'partial' | 'missing';
  shortfallQuantity: number;
  reason?: string;
}

export interface RecipeCheckResult {
  recipe: KitchenRecipe;
  canCook: boolean;
  haveCount: number;
  missingCount: number;
  ingredients: RecipeIngredientCheck[];
}

export function evaluateRecipeReadiness(
  recipe: KitchenRecipe,
  kitchenItems: readonly KitchenItem[],
  now: Date = new Date(),
): RecipeCheckResult {
  const active = kitchenItems.filter((i) => !i.archived && i.type === 'consumable');
  const byId = new Map(active.map((i) => [i.id, i]));
  const byKey = new Map(active.map((i) => [normalizeKitchenKey(i.name), i]));

  const checks: RecipeIngredientCheck[] = recipe.ingredients.map((ing) => {
    const key = normalizeKitchenKey(ing.name);
    let matched = ing.kitchenItemId ? byId.get(ing.kitchenItemId) : undefined;
    if (!matched) {
      matched =
        byKey.get(key) ??
        active.find((item) => {
          const itemKey = normalizeKitchenKey(item.name);
          return itemKey.includes(key) || key.includes(itemKey);
        });
    }

    if (!matched) {
      return {
        ingredientName: ing.name,
        requiredQuantity: ing.quantity,
        requiredUnit: ing.unit,
        availableQuantity: 0,
        state: 'missing',
        shortfallQuantity: ing.quantity,
        reason: 'Not in kitchen inventory',
      };
    }

    const st = computeKitchenStatus(matched, now);
    if (st.status === 'Expired') {
      return {
        ingredientName: ing.name,
        requiredQuantity: ing.quantity,
        requiredUnit: ing.unit,
        matchedItem: matched,
        availableQuantity: 0,
        availableUnit: matched.unit,
        state: 'missing',
        shortfallQuantity: ing.quantity,
        reason: 'In stock but expired',
      };
    }

    if (matched.currentQuantity <= 0) {
      return {
        ingredientName: ing.name,
        requiredQuantity: ing.quantity,
        requiredUnit: ing.unit,
        matchedItem: matched,
        availableQuantity: 0,
        availableUnit: matched.unit,
        state: 'missing',
        shortfallQuantity: ing.quantity,
        reason: 'Out of stock',
      };
    }

    const reqNorm = normalizeUnitAndAmount(ing.quantity, ing.unit);
    const availNorm = normalizeUnitAndAmount(matched.currentQuantity, matched.unit);

    if (reqNorm.family === availNorm.family) {
      if (availNorm.baseQty >= reqNorm.baseQty) {
        return {
          ingredientName: ing.name,
          requiredQuantity: ing.quantity,
          requiredUnit: ing.unit,
          matchedItem: matched,
          availableQuantity: matched.currentQuantity,
          availableUnit: matched.unit,
          state: 'have',
          shortfallQuantity: 0,
        };
      }
      const shortBase = reqNorm.baseQty - availNorm.baseQty;
      return {
        ingredientName: ing.name,
        requiredQuantity: ing.quantity,
        requiredUnit: ing.unit,
        matchedItem: matched,
        availableQuantity: matched.currentQuantity,
        availableUnit: matched.unit,
        state: 'partial',
        shortfallQuantity: convertBaseToUnit(shortBase, ing.unit),
        reason: `Have ${formatQty(matched.currentQuantity)} ${matched.unit}`,
      };
    }

    // Incompatible unit families (e.g., recipe asks "2 tbsp" vs stock in "kg"):
    // If item has positive stock, treat as available with a note.
    return {
      ingredientName: ing.name,
      requiredQuantity: ing.quantity,
      requiredUnit: ing.unit,
      matchedItem: matched,
      availableQuantity: matched.currentQuantity,
      availableUnit: matched.unit,
      state: 'have',
      shortfallQuantity: 0,
      reason: `Stock: ${formatQty(matched.currentQuantity)} ${matched.unit}`,
    };
  });

  const haveCount = checks.filter((c) => c.state === 'have').length;
  const missingCount = checks.length - haveCount;

  return {
    recipe,
    canCook: missingCount === 0 && checks.length > 0,
    haveCount,
    missingCount,
    ingredients: checks,
  };
}

// ---------------------------------------------------------------------------
// Consumption, Spend & Waste Insights
// ---------------------------------------------------------------------------

export interface ItemMonthlyUsage {
  itemId: string;
  itemName: string;
  category: string;
  unit: string;
  totalUsed: number;
  avgMonthlyUse: number;
}

export interface CategoryMonthlySpend {
  category: string;
  spend: number;
  purchaseCount: number;
}

export interface MonthlyWastePoint {
  month: string; // YYYY-MM
  wastedCount: number;
  expiredCount: number;
  estimatedLossInr: number;
}

export interface KitchenInsights {
  totalActiveItems: number;
  equipmentCount: number;
  statusCounts: KitchenStatusCounts;
  monthlySpendThisMonth: number;
  totalSpendLogged: number;
  spendByCategory: CategoryMonthlySpend[];
  topMonthlyUse: ItemMonthlyUsage[];
  wasteByMonth: MonthlyWastePoint[];
  totalWasteEvents: number;
  totalWasteLossInr: number;
}

export function computeKitchenInsights(
  items: readonly KitchenItem[],
  logs: readonly KitchenLog[],
  now: Date = new Date(),
): KitchenInsights {
  const active = items.filter((i) => !i.archived);
  const itemMap = new Map(items.map((i) => [i.id, i]));
  const statusCounts = countKitchenStatuses(active, now);
  const equipmentCount = active.filter((i) => i.type === 'equipment').length;

  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  let monthlySpendThisMonth = 0;
  let totalSpendLogged = 0;

  const spendByCatMap = new Map<string, { spend: number; count: number }>();
  const useByItemMap = new Map<string, { totalUsed: number; months: Set<string> }>();
  const wasteByMonthMap = new Map<string, MonthlyWastePoint>();
  let totalWasteEvents = 0;
  let totalWasteLossInr = 0;

  for (const log of logs) {
    const item = itemMap.get(log.itemId);
    const month = (log.date || '').slice(0, 7) || currentMonth;

    if (log.reason === 'purchased') {
      const price =
        typeof log.price === 'number' && Number.isFinite(log.price) && log.price > 0
          ? log.price
          : item?.lastPrice && log.change > 0
            ? Math.round(item.lastPrice * (log.change / Math.max(1, item.typicalPurchaseQuantity)))
            : 0;

      if (price > 0) {
        totalSpendLogged += price;
        if (month === currentMonth) monthlySpendThisMonth += price;
        const cat = item?.category ?? 'Other';
        const cur = spendByCatMap.get(cat) ?? { spend: 0, count: 0 };
        cur.spend += price;
        cur.count += 1;
        spendByCatMap.set(cat, cur);
      }
    }

    if (log.reason === 'used' && log.change < 0) {
      const entry = useByItemMap.get(log.itemId) ?? { totalUsed: 0, months: new Set<string>() };
      entry.totalUsed = roundQty(entry.totalUsed + Math.abs(log.change));
      entry.months.add(month);
      useByItemMap.set(log.itemId, entry);
    }

    if (log.reason === 'wasted' || log.reason === 'expired') {
      totalWasteEvents += 1;
      const point = wasteByMonthMap.get(month) ?? {
        month,
        wastedCount: 0,
        expiredCount: 0,
        estimatedLossInr: 0,
      };
      if (log.reason === 'wasted') point.wastedCount += 1;
      else point.expiredCount += 1;

      const loss =
        typeof log.price === 'number' && log.price > 0
          ? log.price
          : item?.lastPrice && log.change < 0
            ? Math.round(item.lastPrice * (Math.abs(log.change) / Math.max(1, item.typicalPurchaseQuantity)))
            : 0;
      point.estimatedLossInr += loss;
      totalWasteLossInr += loss;
      wasteByMonthMap.set(month, point);
    }
  }

  const spendByCategory: CategoryMonthlySpend[] = Array.from(spendByCatMap.entries())
    .map(([category, v]) => ({ category, spend: Math.round(v.spend), purchaseCount: v.count }))
    .sort((a, b) => b.spend - a.spend);

  const topMonthlyUse: ItemMonthlyUsage[] = Array.from(useByItemMap.entries())
    .map(([itemId, v]) => {
      const item = itemMap.get(itemId);
      const monthsCount = Math.max(1, v.months.size);
      return {
        itemId,
        itemName: item?.name ?? 'Unknown item',
        category: item?.category ?? 'Other',
        unit: item?.unit ?? 'pcs',
        totalUsed: roundQty(v.totalUsed),
        avgMonthlyUse: roundQty(v.totalUsed / monthsCount),
      };
    })
    .sort((a, b) => b.avgMonthlyUse - a.avgMonthlyUse)
    .slice(0, 10);

  const wasteByMonth = Array.from(wasteByMonthMap.values()).sort((a, b) =>
    a.month.localeCompare(b.month),
  );

  return {
    totalActiveItems: active.length,
    equipmentCount,
    statusCounts,
    monthlySpendThisMonth: Math.round(monthlySpendThisMonth),
    totalSpendLogged: Math.round(totalSpendLogged),
    spendByCategory,
    topMonthlyUse,
    wasteByMonth,
    totalWasteEvents,
    totalWasteLossInr: Math.round(totalWasteLossInr),
  };
}

// ---------------------------------------------------------------------------
// Versioned JSON & CSV Export / Import Serialization
// ---------------------------------------------------------------------------

export interface KitchenExportBundle {
  moduleId: 'kitchen';
  schemaVersion: number;
  exportedAt: string;
  data: {
    items: KitchenItem[];
    logs: KitchenLog[];
    lpgEntries: LpgCylinderEntry[];
    recipes: KitchenRecipe[];
    categories?: string[];
  };
}

const kitchenExportBundleSchema = z.object({
  moduleId: z.literal('kitchen').optional(),
  schemaVersion: z.number().int().min(1).max(KITCHEN_SCHEMA_VERSION).optional().default(1),
  exportedAt: z.string().optional(),
  data: z.object({
    items: z.array(storedKitchenItemSchema).optional().default([]),
    logs: z.array(storedKitchenLogSchema).optional().default([]),
    lpgEntries: z.array(storedLpgEntrySchema).optional().default([]),
    recipes: z.array(storedKitchenRecipeSchema).optional().default([]),
    categories: z.array(z.string()).optional(),
  }),
});

export function serializeKitchenJson(data: KitchenExportBundle['data']): string {
  const bundle: KitchenExportBundle = {
    moduleId: 'kitchen',
    schemaVersion: KITCHEN_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data,
  };
  return JSON.stringify(bundle, null, 2);
}

export function parseKitchenJson(rawJson: string): KitchenExportBundle['data'] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Invalid JSON file. Please choose a valid Kitchen export.');
  }

  const candidate =
    parsed && typeof parsed === 'object' && 'data' in parsed
      ? parsed
      : { moduleId: 'kitchen', schemaVersion: 1, data: parsed };

  const validated = kitchenExportBundleSchema.safeParse(candidate);
  if (!validated.success) {
    throw new Error('Kitchen backup format is invalid or unsupported.');
  }

  const normalizedItems: KitchenItem[] = validated.data.data.items.map((item) => ({
    ...item,
    baselineQuantity:
      item.baselineQuantity !== undefined ? item.baselineQuantity : item.currentQuantity,
  }));

  return {
    items: normalizedItems,
    logs: validated.data.data.logs,
    lpgEntries: validated.data.data.lpgEntries,
    recipes: validated.data.data.recipes,
    categories: validated.data.data.categories,
  };
}

function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  const str = value === undefined || value === null ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportKitchenItemsToCsv(
  items: readonly KitchenItem[],
  now: Date = new Date(),
): string {
  const headers = [
    'Name',
    'Type',
    'Category',
    'Status',
    'Current Quantity',
    'Minimum Quantity',
    'Typical Purchase Qty',
    'Unit',
    'Storage Location',
    'Brand',
    'Preferred Shop',
    'Last Price (INR)',
    'Expiry Date',
    'Opened On',
    'Perishable',
    'Condition',
    'Warranty Expiry',
    'Notes',
  ];

  const rows = items
    .filter((i) => !i.archived)
    .map((item) => {
      const { status } = computeKitchenStatus(item, now);
      return [
        item.name,
        item.type,
        item.category,
        status,
        item.currentQuantity,
        item.minimumQuantity,
        item.typicalPurchaseQuantity,
        item.unit,
        item.storageLocation,
        item.brand ?? '',
        item.preferredShop ?? '',
        item.lastPrice ?? '',
        item.expiryDate ?? '',
        item.openedOn ?? '',
        item.perishable ? 'yes' : 'no',
        item.condition ?? '',
        item.warrantyExpiry ?? '',
        item.notes ?? '',
      ]
        .map(escapeCsvCell)
        .join(',');
    });

  return [headers.join(','), ...rows].join('\n');
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseKitchenItemsFromCsv(rawCsv: string): Omit<KitchenItem, 'id' | 'createdAt' | 'updatedAt' | 'archived' | 'tags'>[] {
  const lines = rawCsv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error('CSV must include a header row and at least one item row.');
  }

  const headerCells = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idx = (names: string[]) => headerCells.findIndex((h) => names.some((n) => h.includes(n)));

  const nameIdx = idx(['name', 'item']);
  if (nameIdx < 0) {
    throw new Error('CSV header must include a "Name" column.');
  }

  const typeIdx = idx(['type']);
  const catIdx = idx(['category']);
  const qtyIdx = idx(['current', 'qty', 'quantity']);
  const minIdx = idx(['minimum', 'min', 'reorder']);
  const buyIdx = idx(['typical', 'purchase']);
  const unitIdx = idx(['unit']);
  const locIdx = idx(['location', 'storage']);
  const brandIdx = idx(['brand']);
  const shopIdx = idx(['shop', 'store']);
  const priceIdx = idx(['price', 'inr']);
  const expIdx = idx(['expiry']);
  const openIdx = idx(['opened']);
  const perishIdx = idx(['perishable']);
  const condIdx = idx(['condition']);
  const warrIdx = idx(['warranty']);
  const notesIdx = idx(['note']);

  const parsedRows: Omit<KitchenItem, 'id' | 'createdAt' | 'updatedAt' | 'archived' | 'tags'>[] = [];

  for (let r = 1; r < lines.length; r += 1) {
    const cells = parseCsvLine(lines[r]);
    const name = cells[nameIdx]?.trim();
    if (!name) continue;

    const numVal = (i: number, fallback: number): number => {
      if (i < 0 || !cells[i]) return fallback;
      const n = Number(cells[i]);
      return Number.isFinite(n) && n >= 0 ? n : fallback;
    };

    const optNum = (i: number): number | undefined => {
      if (i < 0 || !cells[i]) return undefined;
      const n = Number(cells[i]);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };

    const rawLoc = (locIdx >= 0 ? cells[locIdx] : '').toLowerCase();
    const validLocs: readonly KitchenStorageLocation[] = ['shelf', 'cabinet', 'fridge', 'freezer', 'pantry'];
    const storageLocation: KitchenStorageLocation = (validLocs as readonly string[]).includes(rawLoc)
      ? (rawLoc as KitchenStorageLocation)
      : 'pantry';

    const rawType = (typeIdx >= 0 ? cells[typeIdx] : '').toLowerCase();
    const type = rawType === 'equipment' ? 'equipment' : 'consumable';

    const currentQuantity = numVal(qtyIdx, 1);
    const minimumQuantity = numVal(minIdx, 1);
    const typicalPurchaseQuantity = Math.max(0.1, numVal(buyIdx, 1));

    const rawCond = condIdx >= 0 ? cells[condIdx] : '';
    const condition =
      rawCond === 'Good' || rawCond === 'Worn' || rawCond === 'Needs replacing'
        ? rawCond
        : type === 'equipment'
          ? 'Good'
          : undefined;

    parsedRows.push({
      type,
      name,
      category: (catIdx >= 0 && cells[catIdx]) || (type === 'equipment' ? 'Utensils and appliances' : 'Other'),
      unit: (unitIdx >= 0 && cells[unitIdx]) || 'pcs',
      currentQuantity,
      baselineQuantity: currentQuantity,
      minimumQuantity,
      typicalPurchaseQuantity,
      storageLocation,
      brand: brandIdx >= 0 && cells[brandIdx] ? cells[brandIdx] : undefined,
      preferredShop: shopIdx >= 0 && cells[shopIdx] ? cells[shopIdx] : undefined,
      lastPrice: optNum(priceIdx),
      expiryDate: expIdx >= 0 && cells[expIdx] ? cells[expIdx] : undefined,
      openedOn: openIdx >= 0 && cells[openIdx] ? cells[openIdx] : undefined,
      perishable: perishIdx >= 0 ? ['yes', 'true', '1'].includes(cells[perishIdx].toLowerCase()) : false,
      condition,
      warrantyExpiry: warrIdx >= 0 && cells[warrIdx] ? cells[warrIdx] : undefined,
      notes: notesIdx >= 0 && cells[notesIdx] ? cells[notesIdx] : undefined,
    });
  }

  return parsedRows;
}
