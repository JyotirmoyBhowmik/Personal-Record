import {
  DEFAULT_SHOPPING_CATEGORIES,
  SHOPPING_SCHEMA_VERSION,
  SHOPPING_UNITS,
  storedCatalogueItemSchema,
  storedShoppingItemSchema,
  storedShoppingListSchema,
  storedShoppingTripSchema,
  storedWishlistItemSchema,
  type CatalogueItem,
  type CompletedTripItem,
  type ShoppingItem,
  type ShoppingItemDraft,
  type ShoppingList,
  type ShoppingPriority,
  type ShoppingTrip,
  type ShoppingUnit,
  type WishlistItem,
} from './types';

// ---------------------------------------------------------------------------
// Normalization & Formatting
// ---------------------------------------------------------------------------

export function normalizeItemNameKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function displayUnit(unit: ShoppingUnit, customUnit?: string): string {
  if (unit === 'custom') return (customUnit ?? '').trim() || 'unit';
  return unit;
}

export function formatInrAmount(amount: number): string {
  if (!Number.isFinite(amount)) return '₹0';
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function sanitizeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 1. Running Totals & Budget Logic
// ---------------------------------------------------------------------------

export interface ListTotalsSummary {
  totalItems: number;
  checkedItems: number;
  remainingItems: number;
  urgentUnchecked: number;
  estimatedTotal: number;
  actualTotal: number;
  checkedEstimatedTotal: number;
  budget: number | null;
  remainingBudget: number | null;
  isOverBudget: boolean;
  overBudgetBy: number;
}

export function calculateItemEstimatedLine(item: Pick<ShoppingItem, 'quantity' | 'estimatedPrice'>): number {
  const qty = Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 0;
  const unitPrice = item.estimatedPrice && Number.isFinite(item.estimatedPrice) ? item.estimatedPrice : 0;
  return Math.round(qty * unitPrice * 100) / 100;
}

export function calculateItemActualLine(
  item: Pick<ShoppingItem, 'quantity' | 'estimatedPrice' | 'actualPrice' | 'checked'>,
  useEstimateFallback = true,
): number {
  const qty = Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 0;
  if (item.actualPrice !== undefined && Number.isFinite(item.actualPrice)) {
    return Math.round(qty * item.actualPrice * 100) / 100;
  }
  if (useEstimateFallback && item.checked && item.estimatedPrice !== undefined && Number.isFinite(item.estimatedPrice)) {
    return Math.round(qty * item.estimatedPrice * 100) / 100;
  }
  return 0;
}

export function calculateListTotals(
  items: readonly ShoppingItem[],
  budget?: number,
): ListTotalsSummary {
  const active = items.filter((i) => !i.archived);
  let checkedItems = 0;
  let urgentUnchecked = 0;
  let estimatedTotal = 0;
  let actualTotal = 0;
  let checkedEstimatedTotal = 0;

  for (const item of active) {
    const estLine = calculateItemEstimatedLine(item);
    estimatedTotal += estLine;

    if (item.checked) {
      checkedItems += 1;
      checkedEstimatedTotal += estLine;
      actualTotal += calculateItemActualLine(item, true);
    } else {
      if (item.priority === 'urgent') urgentUnchecked += 1;
      // Include explicitly entered actualPrice on unchecked items if any
      if (item.actualPrice !== undefined && Number.isFinite(item.actualPrice)) {
        actualTotal += calculateItemActualLine(item, false);
      }
    }
  }

  estimatedTotal = Math.round(estimatedTotal * 100) / 100;
  actualTotal = Math.round(actualTotal * 100) / 100;
  checkedEstimatedTotal = Math.round(checkedEstimatedTotal * 100) / 100;

  const hasBudget = budget !== undefined && Number.isFinite(budget) && budget > 0;
  const effectiveBudget = hasBudget ? budget : null;
  const spentMetric = Math.max(estimatedTotal, actualTotal);
  const remainingBudget = effectiveBudget !== null ? Math.round((effectiveBudget - estimatedTotal) * 100) / 100 : null;
  const isOverBudget = effectiveBudget !== null && estimatedTotal > effectiveBudget;
  const overBudgetBy = effectiveBudget !== null && spentMetric > effectiveBudget
    ? Math.round((estimatedTotal - effectiveBudget) * 100) / 100
    : 0;

  return {
    totalItems: active.length,
    checkedItems,
    remainingItems: active.length - checkedItems,
    urgentUnchecked,
    estimatedTotal,
    actualTotal,
    checkedEstimatedTotal,
    budget: effectiveBudget,
    remainingBudget,
    isOverBudget,
    overBudgetBy: Math.max(0, overBudgetBy),
  };
}

// ---------------------------------------------------------------------------
// 2. Duplicate Detection
// ---------------------------------------------------------------------------

export function findDuplicateItem(
  existingItems: readonly ShoppingItem[],
  candidateName: string,
  listId: string,
): ShoppingItem | null {
  const key = normalizeItemNameKey(candidateName);
  if (!key) return null;

  // Prefer matching an unchecked item in the same list first; fall back to any non-archived item in the list
  const inList = existingItems.filter((i) => !i.archived && i.listId === listId);
  const uncheckedMatch = inList.find((i) => !i.checked && normalizeItemNameKey(i.name) === key);
  if (uncheckedMatch) return uncheckedMatch;
  return inList.find((i) => normalizeItemNameKey(i.name) === key) ?? null;
}

// ---------------------------------------------------------------------------
// 3. Category & Store Aisle Ordering
// ---------------------------------------------------------------------------

export interface GroupedShoppingItems {
  groups: { category: string; items: ShoppingItem[] }[];
  inCart: ShoppingItem[];
}

const PRIORITY_WEIGHT: Record<ShoppingPriority, number> = {
  urgent: 0,
  normal: 1,
  low: 2,
};

export function groupShoppingItems(
  items: readonly ShoppingItem[],
  mode: 'category' | 'aisle',
  aisleOrder: readonly string[] = DEFAULT_SHOPPING_CATEGORIES,
): GroupedShoppingItems {
  const active = items.filter((i) => !i.archived);
  const unchecked = active.filter((i) => !i.checked);
  const inCart = active
    .filter((i) => i.checked)
    .sort((a, b) => (b.boughtAt ?? b.updatedAt).localeCompare(a.boughtAt ?? a.updatedAt));

  const buckets = new Map<string, ShoppingItem[]>();
  for (const item of unchecked) {
    const cat = item.category.trim() || 'Other';
    const arr = buckets.get(cat) ?? [];
    arr.push(item);
    buckets.set(cat, arr);
  }

  for (const [, list] of buckets) {
    list.sort((a, b) => {
      const pw = PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];
      if (pw !== 0) return pw;
      return a.name.localeCompare(b.name);
    });
  }

  const categories = Array.from(buckets.keys());
  if (mode === 'aisle') {
    const orderMap = new Map(aisleOrder.map((c, idx) => [c.toLowerCase(), idx]));
    categories.sort((a, b) => {
      const idxA = orderMap.get(a.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
      const idxB = orderMap.get(b.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
      if (idxA !== idxB) return idxA - idxB;
      return a.localeCompare(b);
    });
  } else {
    categories.sort((a, b) => a.localeCompare(b));
  }

  return {
    groups: categories.map((category) => ({
      category,
      items: buckets.get(category) ?? [],
    })),
    inCart,
  };
}

// ---------------------------------------------------------------------------
// 4. Catalogue Learning & Completed Trip Builder
// ---------------------------------------------------------------------------

export function learnCatalogueFromItems(
  existingCatalogue: readonly CatalogueItem[],
  boughtItems: readonly ShoppingItem[],
  options?: { store?: string; completedAt?: string },
): CatalogueItem[] {
  const now = options?.completedAt ?? new Date().toISOString();
  const byKey = new Map<string, CatalogueItem>();
  for (const entry of existingCatalogue) {
    byKey.set(entry.nameKey, {
      ...entry,
      priceHistory: [...entry.priceHistory],
    });
  }

  for (const item of boughtItems) {
    if (item.archived) continue;
    const key = normalizeItemNameKey(item.name);
    if (!key) continue;

    const unitPrice =
      item.actualPrice !== undefined && Number.isFinite(item.actualPrice)
        ? item.actualPrice
        : item.estimatedPrice !== undefined && Number.isFinite(item.estimatedPrice)
          ? item.estimatedPrice
          : undefined;

    const prev = byKey.get(key);
    if (prev) {
      const nextHistory = [...prev.priceHistory];
      if (unitPrice !== undefined && unitPrice > 0) {
        nextHistory.push({
          date: now,
          price: unitPrice,
          ...(options?.store ? { store: options.store } : {}),
        });
      }
      byKey.set(key, {
        ...prev,
        name: item.name.trim(),
        usualUnit: item.unit,
        customUnit: item.unit === 'custom' ? item.customUnit : undefined,
        category: item.category.trim() || prev.category,
        lastPrice: unitPrice !== undefined && unitPrice > 0 ? unitPrice : prev.lastPrice,
        timesBought: prev.timesBought + 1,
        priceHistory: nextHistory.slice(-30),
        updatedAt: now,
      });
    } else {
      const id =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `cat-${Date.now()}-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
      byKey.set(key, {
        id,
        name: item.name.trim(),
        nameKey: key,
        usualUnit: item.unit,
        customUnit: item.unit === 'custom' ? item.customUnit : undefined,
        category: item.category.trim() || 'Grocery',
        lastPrice: unitPrice !== undefined && unitPrice > 0 ? unitPrice : undefined,
        timesBought: 1,
        priceHistory:
          unitPrice !== undefined && unitPrice > 0
            ? [{ date: now, price: unitPrice, ...(options?.store ? { store: options.store } : {}) }]
            : [],
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  return Array.from(byKey.values()).sort((a, b) => b.timesBought - a.timesBought || a.name.localeCompare(b.name));
}

export function buildCompletedTripRecord(
  list: ShoppingList,
  boughtItems: readonly ShoppingItem[],
  completedAt: string = new Date().toISOString(),
): ShoppingTrip {
  const tripItems: CompletedTripItem[] = boughtItems
    .filter((i) => !i.archived)
    .map((item) => {
      const est = item.estimatedPrice ?? 0;
      const act = item.actualPrice ?? est;
      const lineTotal = Math.round(item.quantity * act * 100) / 100;
      return {
        name: item.name,
        category: item.category,
        quantity: item.quantity,
        unit: displayUnit(item.unit, item.customUnit),
        estimatedPrice: est,
        actualPrice: act,
        lineTotal,
      };
    });

  const estimatedTotal = Math.round(
    boughtItems
      .filter((i) => !i.archived)
      .reduce((s, i) => s + calculateItemEstimatedLine(i), 0) * 100,
  ) / 100;

  const actualTotal = Math.round(tripItems.reduce((s, i) => s + i.lineTotal, 0) * 100) / 100;

  const id =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `trip-${Date.now()}-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('')}`;

  return {
    id,
    listId: list.id,
    listName: list.name,
    store: list.store || undefined,
    budget: list.budget,
    estimatedTotal,
    actualTotal,
    itemCount: tripItems.length,
    completedAt,
    items: tripItems,
  };
}

// ---------------------------------------------------------------------------
// 5. History & Insights Analytics
// ---------------------------------------------------------------------------

export interface ShoppingInsights {
  totalSpend: number;
  tripCount: number;
  averageTripSpend: number;
  monthlySpend: { month: string; spend: number; trips: number }[];
  categorySpend: { category: string; spend: number; sharePct: number }[];
  mostBought: { name: string; category: string; timesBought: number; lastPrice?: number; usualUnit: string }[];
  trackedItemsWithPriceHistory: {
    name: string;
    latestPrice: number;
    firstPrice: number;
    changePct: number;
    points: { date: string; price: number; store?: string }[];
  }[];
}

export function computeShoppingInsights(
  trips: readonly ShoppingTrip[],
  catalogue: readonly CatalogueItem[],
): ShoppingInsights {
  const totalSpend = Math.round(trips.reduce((s, t) => s + t.actualTotal, 0) * 100) / 100;
  const tripCount = trips.length;
  const averageTripSpend = tripCount > 0 ? Math.round((totalSpend / tripCount) * 100) / 100 : 0;

  // Monthly spend
  const monthMap = new Map<string, { spend: number; trips: number }>();
  const catMap = new Map<string, number>();

  for (const trip of trips) {
    const monthKey = trip.completedAt.slice(0, 7); // YYYY-MM
    const m = monthMap.get(monthKey) ?? { spend: 0, trips: 0 };
    m.spend = Math.round((m.spend + trip.actualTotal) * 100) / 100;
    m.trips += 1;
    monthMap.set(monthKey, m);

    for (const item of trip.items) {
      const cat = item.category || 'Other';
      catMap.set(cat, Math.round(((catMap.get(cat) ?? 0) + item.lineTotal) * 100) / 100);
    }
  }

  const monthlySpend = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, data]) => ({ month, spend: data.spend, trips: data.trips }));

  const totalCatSpend = Array.from(catMap.values()).reduce((s, v) => s + v, 0);
  const categorySpend = Array.from(catMap.entries())
    .sort(([, a], [, b]) => b - a)
    .map(([category, spend]) => ({
      category,
      spend,
      sharePct: totalCatSpend > 0 ? Math.round((spend / totalCatSpend) * 1000) / 10 : 0,
    }));

  const mostBought = [...catalogue]
    .sort((a, b) => b.timesBought - a.timesBought || a.name.localeCompare(b.name))
    .slice(0, 12)
    .map((c) => ({
      name: c.name,
      category: c.category,
      timesBought: c.timesBought,
      lastPrice: c.lastPrice,
      usualUnit: displayUnit(c.usualUnit, c.customUnit),
    }));

  const trackedItemsWithPriceHistory = catalogue
    .filter((c) => c.priceHistory.length >= 1)
    .map((c) => {
      const points = c.priceHistory.map((p) => ({
        date: p.date.slice(0, 10),
        price: p.price,
        store: p.store,
      }));
      const firstPrice = points[0].price;
      const latestPrice = points[points.length - 1].price;
      const changePct =
        firstPrice > 0 ? Math.round(((latestPrice - firstPrice) / firstPrice) * 1000) / 10 : 0;
      return {
        name: c.name,
        latestPrice,
        firstPrice,
        changePct,
        points,
      };
    })
    .sort((a, b) => b.points.length - a.points.length || a.name.localeCompare(b.name));

  return {
    totalSpend,
    tripCount,
    averageTripSpend,
    monthlySpend,
    categorySpend,
    mostBought,
    trackedItemsWithPriceHistory,
  };
}

// ---------------------------------------------------------------------------
// 6. Clean Emoji-Free Share Formatter (WhatsApp friendly)
// ---------------------------------------------------------------------------

export function formatListForShare(
  list: ShoppingList,
  items: readonly ShoppingItem[],
  options?: { groupMode?: 'category' | 'aisle'; aisleOrder?: readonly string[]; includeChecked?: boolean },
): string {
  const totals = calculateListTotals(items, list.budget);
  const grouped = groupShoppingItems(
    items,
    options?.groupMode ?? 'aisle',
    options?.aisleOrder ?? DEFAULT_SHOPPING_CATEGORIES,
  );

  const lines: string[] = [];
  lines.push(`*${list.name}*`);
  const meta: string[] = [];
  if (list.store) meta.push(`Store: ${list.store}`);
  if (list.plannedDate) meta.push(`Date: ${list.plannedDate}`);
  if (list.budget && list.budget > 0) meta.push(`Budget: INR ${Math.round(list.budget).toLocaleString('en-IN')}`);
  if (meta.length) lines.push(meta.join(' | '));
  lines.push('');

  for (const group of grouped.groups) {
    lines.push(`${group.category.toUpperCase()}`);
    for (const item of group.items) {
      const u = displayUnit(item.unit, item.customUnit);
      const qtyStr = `${item.quantity} ${u}`;
      const priceStr =
        item.estimatedPrice && item.estimatedPrice > 0
          ? ` (~INR ${Math.round(calculateItemEstimatedLine(item)).toLocaleString('en-IN')})`
          : '';
      const brandStr = item.brandPreference ? ` [${item.brandPreference}]` : '';
      const prioStr = item.priority === 'urgent' ? ' [URGENT]' : '';
      lines.push(`[ ] ${item.name} - ${qtyStr}${brandStr}${priceStr}${prioStr}`);
    }
    lines.push('');
  }

  if (options?.includeChecked && grouped.inCart.length > 0) {
    lines.push('IN CART');
    for (const item of grouped.inCart) {
      const u = displayUnit(item.unit, item.customUnit);
      lines.push(`[x] ${item.name} - ${item.quantity} ${u}`);
    }
    lines.push('');
  }

  lines.push(
    `Summary: ${totals.remainingItems} to buy, ${totals.checkedItems} in cart | Est. total: INR ${Math.round(totals.estimatedTotal).toLocaleString('en-IN')}`,
  );
  if (totals.isOverBudget) {
    lines.push(`Budget warning: Over budget by INR ${Math.round(totals.overBudgetBy).toLocaleString('en-IN')}`);
  }
  return lines.join('\n').trim();
}

// ---------------------------------------------------------------------------
// 7. Versioned JSON & CSV Export / Import
// ---------------------------------------------------------------------------

export interface ShoppingExportBundle {
  moduleId: 'shopping';
  schemaVersion: number;
  exportedAt: string;
  data: {
    lists: ShoppingList[];
    items: ShoppingItem[];
    catalogue: CatalogueItem[];
    trips: ShoppingTrip[];
    wishlist: WishlistItem[];
    categories?: string[];
    aisleOrder?: string[];
  };
}

export function exportShoppingAsJson(bundle: ShoppingExportBundle['data']): string {
  const payload: ShoppingExportBundle = {
    moduleId: 'shopping',
    schemaVersion: SHOPPING_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data: bundle,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseShoppingJsonImport(rawJson: string): ShoppingExportBundle['data'] {
  const parsed = JSON.parse(rawJson);
  const data = parsed?.moduleId === 'shopping' && parsed?.data ? parsed.data : parsed;

  if (!data || typeof data !== 'object') {
    throw new Error('Invalid Shopping JSON format.');
  }

  const lists: ShoppingList[] = [];
  for (const row of Array.isArray(data.lists) ? data.lists : []) {
    const r = storedShoppingListSchema.safeParse(row);
    if (r.success) lists.push(r.data as ShoppingList);
  }

  const items: ShoppingItem[] = [];
  for (const row of Array.isArray(data.items) ? data.items : []) {
    const r = storedShoppingItemSchema.safeParse(row);
    if (r.success) items.push(r.data as ShoppingItem);
  }

  const catalogue: CatalogueItem[] = [];
  for (const row of Array.isArray(data.catalogue) ? data.catalogue : []) {
    const r = storedCatalogueItemSchema.safeParse(row);
    if (r.success) catalogue.push(r.data as CatalogueItem);
  }

  const trips: ShoppingTrip[] = [];
  for (const row of Array.isArray(data.trips) ? data.trips : []) {
    const r = storedShoppingTripSchema.safeParse(row);
    if (r.success) trips.push(r.data as ShoppingTrip);
  }

  const wishlist: WishlistItem[] = [];
  for (const row of Array.isArray(data.wishlist) ? data.wishlist : []) {
    const r = storedWishlistItemSchema.safeParse(row);
    if (r.success) wishlist.push(r.data as WishlistItem);
  }

  const categories = Array.isArray(data.categories)
    ? data.categories.filter((c: unknown): c is string => typeof c === 'string' && c.trim().length > 0)
    : undefined;

  const aisleOrder = Array.isArray(data.aisleOrder)
    ? data.aisleOrder.filter((c: unknown): c is string => typeof c === 'string' && c.trim().length > 0)
    : undefined;

  if (lists.length === 0 && items.length === 0 && catalogue.length === 0 && trips.length === 0 && wishlist.length === 0) {
    throw new Error('No valid Shopping lists, items, catalogue, trips, or wishlist records found.');
  }

  return { lists, items, catalogue, trips, wishlist, categories, aisleOrder };
}

function csvCell(val: string): string {
  const safe = val.replace(/"/g, '""');
  return /[",\n\r]/.test(safe) ? `"${safe}"` : safe;
}

export function exportShoppingAsCsv(
  items: readonly ShoppingItem[],
  listsById: Record<string, ShoppingList>,
): string {
  const headers = [
    'listName',
    'name',
    'quantity',
    'unit',
    'category',
    'estimatedPrice',
    'actualPrice',
    'priority',
    'brandPreference',
    'checked',
    'source',
    'notes',
  ];

  const rows = items
    .filter((i) => !i.archived)
    .map((item) => {
      const listName = listsById[item.listId]?.name ?? 'Quick list';
      return [
        listName,
        item.name,
        String(item.quantity),
        displayUnit(item.unit, item.customUnit),
        item.category,
        item.estimatedPrice !== undefined ? String(item.estimatedPrice) : '',
        item.actualPrice !== undefined ? String(item.actualPrice) : '',
        item.priority,
        item.brandPreference ?? '',
        String(item.checked),
        item.source,
        item.notes ?? '',
      ]
        .map(csvCell)
        .join(',');
    });

  return [headers.join(','), ...rows].join('\n');
}

export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i];
    const next = csvText[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

export function parseShoppingCsvImport(
  csvText: string,
  targetListId: string,
): ShoppingItemDraft[] {
  const rows = parseCsvRows(csvText.trim());
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.toLowerCase().trim());
  const col = (r: string[], names: string[]): string => {
    for (const n of names) {
      const idx = headers.indexOf(n);
      if (idx >= 0 && r[idx] !== undefined) return r[idx].trim();
    }
    return '';
  };

  const drafts: ShoppingItemDraft[] = [];
  for (const r of rows.slice(1)) {
    const name = col(r, ['name', 'item', 'title']);
    if (!name) continue;

    const rawQty = Number(col(r, ['quantity', 'qty']));
    const quantity = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1;

    const rawUnit = col(r, ['unit']).toLowerCase();
    const matchedUnit = SHOPPING_UNITS.find((u) => u.toLowerCase() === rawUnit);
    const unit: ShoppingUnit = matchedUnit ?? (rawUnit ? 'custom' : 'pcs');
    const customUnit = matchedUnit ? '' : rawUnit;

    const category = col(r, ['category']) || 'Grocery';
    const rawEst = col(r, ['estimatedprice', 'price', 'estprice']);
    const estNum = rawEst ? Number(rawEst) : undefined;
    const rawAct = col(r, ['actualprice']);
    const actNum = rawAct ? Number(rawAct) : undefined;

    const rawPrio = col(r, ['priority']).toLowerCase();
    const priority: ShoppingPriority =
      rawPrio === 'urgent' || rawPrio === 'low' || rawPrio === 'normal' ? rawPrio : 'normal';

    const checked = col(r, ['checked', 'bought']).toLowerCase() === 'true';

    drafts.push({
      listId: targetListId,
      name,
      quantity,
      unit,
      customUnit,
      category,
      estimatedPrice: estNum !== undefined && Number.isFinite(estNum) && estNum >= 0 ? estNum : undefined,
      actualPrice: actNum !== undefined && Number.isFinite(actNum) && actNum >= 0 ? actNum : undefined,
      priority,
      brandPreference: col(r, ['brandpreference', 'brand']),
      checked,
      notes: col(r, ['notes', 'note']),
      source: 'manual',
    });
  }

  return drafts;
}
