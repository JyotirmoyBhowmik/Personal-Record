import Decimal from 'decimal.js';

export type StockMovementType = 'stock_in' | 'stock_out' | 'adjustment' | 'return' | 'damage';

export interface StockItem {
  id: string;
  pgId?: string;
  sku: string;
  barcode: string;
  name: string;
  category?: string;
  supplierName?: string;
  supplierContact?: string;
  locationBin?: string;
  stock: number;
  reorderLevel: number;
  unitCostInr?: number;
  unitPriceInr: number;
  unitsSold: number;
}

export interface StockMovementRecord {
  id: string;
  pgId?: string;
  skuId: string;
  skuCode: string;
  itemName: string;
  movementType: StockMovementType;
  quantityDelta: number;
  unitCostInr: number;
  referenceNote: string;
  occurredAt: string;
}

export interface InventoryValuationStats {
  totalSkus: number;
  lowStockCount: number;
  outOfStockCount: number;
  retailValuationInr: number;
  costValuationInr: number;
  recordedRevenueInr: number;
  estimatedMarginInr: number;
}

export function deriveStockStatus(
  stock: number,
  reorderLevel: number,
): 'in_stock' | 'low_stock' | 'out_of_stock' {
  if (stock <= 0) return 'out_of_stock';
  if (stock <= reorderLevel) return 'low_stock';
  return 'in_stock';
}

export function computeInventoryValuation(items: StockItem[]): InventoryValuationStats {
  let retailValDec = new Decimal(0);
  let costValDec = new Decimal(0);
  let revenueDec = new Decimal(0);
  let marginDec = new Decimal(0);
  let lowStockCount = 0;
  let outOfStockCount = 0;

  for (const item of items) {
    const qty = new Decimal(Number.isFinite(item.stock) ? Math.max(0, item.stock) : 0);
    const retail = new Decimal(Number.isFinite(item.unitPriceInr) ? Math.max(0, item.unitPriceInr) : 0);
    const cost = new Decimal(
      Number.isFinite(item.unitCostInr) && item.unitCostInr! > 0
        ? item.unitCostInr!
        : retail.mul('0.7').toDecimalPlaces(2),
    );
    const sold = new Decimal(Number.isFinite(item.unitsSold) ? Math.max(0, item.unitsSold) : 0);

    retailValDec = retailValDec.plus(qty.mul(retail));
    costValDec = costValDec.plus(qty.mul(cost));
    revenueDec = revenueDec.plus(sold.mul(retail));
    marginDec = marginDec.plus(sold.mul(retail.minus(cost)));

    if (item.stock <= 0) outOfStockCount++;
    if (item.stock <= item.reorderLevel) lowStockCount++;
  }

  return {
    totalSkus: items.length,
    lowStockCount,
    outOfStockCount,
    retailValuationInr: retailValDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    costValuationInr: costValDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    recordedRevenueInr: revenueDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    estimatedMarginInr: marginDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
  };
}

export function applyStockMovement(
  item: StockItem,
  movementType: StockMovementType,
  quantityAbs: number,
  referenceNote = '',
): { updatedItem: StockItem; movement: StockMovementRecord } {
  const cleanQty = Math.max(1, Math.round(Math.abs(quantityAbs)));
  let signedDelta = cleanQty;
  if (movementType === 'stock_out' || movementType === 'damage') {
    signedDelta = -cleanQty;
  } else if (movementType === 'adjustment') {
    signedDelta = quantityAbs >= 0 ? cleanQty : -cleanQty;
  }

  const nextStock = Math.max(0, item.stock + signedDelta);
  const actualDelta = nextStock - item.stock;
  const soldIncrement = movementType === 'stock_out' && actualDelta < 0 ? Math.abs(actualDelta) : 0;

  const updatedItem: StockItem = {
    ...item,
    stock: nextStock,
    unitsSold: item.unitsSold + soldIncrement,
  };

  const movement: StockMovementRecord = {
    id: `mv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    skuId: item.pgId || item.id,
    skuCode: item.sku,
    itemName: item.name,
    movementType,
    quantityDelta: actualDelta,
    unitCostInr: item.unitCostInr ?? item.unitPriceInr,
    referenceNote:
      referenceNote ||
      (movementType === 'stock_out'
        ? 'Sale / Dispatch'
        : movementType === 'stock_in'
          ? 'Restock / Purchase'
          : movementType),
    occurredAt: new Date().toISOString(),
  };

  return { updatedItem, movement };
}

function escapeCsvCell(val: string | number | undefined | null): string {
  const raw = String(val ?? '');
  const formulaSafe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(formulaSafe)) {
    return `"${formulaSafe.replace(/"/g, '""')}"`;
  }
  return formulaSafe;
}

function unescapeCsvFormula(val: string): string {
  const trimmed = val.trim();
  if (trimmed.length >= 2 && trimmed.startsWith("'") && /^[=+\-@]/.test(trimmed.slice(1))) {
    return trimmed.slice(1);
  }
  return trimmed;
}

function parseCsvRow(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

export function exportStockItemsToCsv(items: StockItem[]): string {
  const header = [
    'sku',
    'barcode',
    'name',
    'category',
    'supplierName',
    'locationBin',
    'stock',
    'reorderLevel',
    'unitCostInr',
    'unitPriceInr',
    'unitsSold',
  ].join(',');

  const rows = items.map((i) =>
    [
      escapeCsvCell(i.sku),
      escapeCsvCell(i.barcode),
      escapeCsvCell(i.name),
      escapeCsvCell(i.category ?? 'networking'),
      escapeCsvCell(i.supplierName ?? ''),
      escapeCsvCell(i.locationBin ?? ''),
      escapeCsvCell(i.stock),
      escapeCsvCell(i.reorderLevel),
      escapeCsvCell(i.unitCostInr ?? i.unitPriceInr),
      escapeCsvCell(i.unitPriceInr),
      escapeCsvCell(i.unitsSold),
    ].join(','),
  );
  return [header, ...rows].join('\n');
}

export function parseStockItemsCsv(csvText: string): StockItem[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const result: StockItem[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvRow(lines[i]);
    if (cols.length < 5) continue;
    const sku = unescapeCsvFormula(cols[0]) || `SKU-${i}`;
    const barcode = unescapeCsvFormula(cols[1]) || '';
    const name = unescapeCsvFormula(cols[2]) || `Item ${i}`;
    const category = unescapeCsvFormula(cols[3] || 'networking');
    const supplierName = unescapeCsvFormula(cols[4] || '');
    const locationBin = unescapeCsvFormula(cols[5] || '');
    const stock = Number(unescapeCsvFormula(cols[6] || '0')) || 0;
    const reorderLevel = Number(unescapeCsvFormula(cols[7] || '5')) || 5;
    const unitCostInr = Number(unescapeCsvFormula(cols[8] || '0')) || 0;
    const unitPriceInr = Number(unescapeCsvFormula(cols[9] || String(unitCostInr))) || 0;
    const unitsSold = Number(unescapeCsvFormula(cols[10] || '0')) || 0;

    result.push({
      id: `st-csv-${i}-${Date.now().toString(36)}`,
      sku,
      barcode,
      name,
      category,
      supplierName,
      locationBin,
      stock,
      reorderLevel,
      unitCostInr,
      unitPriceInr,
      unitsSold,
    });
  }
  return result;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function mapStockItemToPgPayload(item: StockItem): Record<string, unknown> {
  const status = deriveStockStatus(item.stock, item.reorderLevel);
  const payload: Record<string, unknown> = {
    skuCode: item.sku,
    name: item.name,
    category: item.category || 'networking',
    supplierName: item.supplierName || null,
    supplierContact: item.supplierContact || null,
    quantityOnHand: Number(item.stock || 0).toFixed(2),
    reorderPoint: Number(item.reorderLevel || 5).toFixed(2),
    unitCost: Number(item.unitCostInr ?? item.unitPriceInr ?? 0).toFixed(2),
    retailPrice: Number(item.unitPriceInr || 0).toFixed(2),
    stockStatus: status,
    locationBin: item.locationBin || null,
    meta: {
      legacyId: item.id,
      barcode: item.barcode || '',
      unitsSold: item.unitsSold || 0,
    },
  };
  const candidateId = item.pgId || (UUID_RE.test(item.id) ? item.id : undefined);
  if (candidateId) {
    payload.id = candidateId;
  }
  return payload;
}

export function mapPgRowToStockItem(row: Record<string, unknown>): StockItem {
  const meta =
    row.meta && typeof row.meta === 'object' ? (row.meta as Record<string, unknown>) : {};
  const pgId = String(row.id ?? '');
  return {
    id: typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : pgId,
    pgId,
    sku: String(row.skuCode ?? 'SKU-001'),
    barcode: typeof meta.barcode === 'string' ? meta.barcode : '',
    name: String(row.name ?? 'Item'),
    category: typeof row.category === 'string' ? row.category : 'networking',
    supplierName: typeof row.supplierName === 'string' ? row.supplierName : '',
    supplierContact: typeof row.supplierContact === 'string' ? row.supplierContact : '',
    locationBin: typeof row.locationBin === 'string' ? row.locationBin : '',
    stock: Number(row.quantityOnHand ?? 0),
    reorderLevel: Number(row.reorderPoint ?? 5),
    unitCostInr: Number(row.unitCost ?? 0),
    unitPriceInr: Number(row.retailPrice ?? 0),
    unitsSold: Number(meta.unitsSold ?? 0),
  };
}

export async function hydrateStockItemsFromPg(): Promise<StockItem[] | null> {
  if (typeof window === 'undefined') return null;
  try {
    const res = await fetch('/api/inventory-tracker', { credentials: 'include' });
    if (!res.ok) return null;
    const body = (await res.json()) as { rows?: Array<Record<string, unknown>> };
    if (!Array.isArray(body.rows) || body.rows.length === 0) return [];
    return body.rows.map(mapPgRowToStockItem);
  } catch {
    return null;
  }
}

export async function syncStockItemToPg(item: StockItem): Promise<StockItem | null> {
  if (typeof window === 'undefined') return null;
  try {
    const payload = mapStockItemToPgPayload(item);
    const hasUuid = Boolean(payload.id);
    const res = await fetch('/api/inventory-tracker', {
      method: hasUuid ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
    if (!res.ok && hasUuid && res.status === 404) {
      const retry = await fetch('/api/inventory-tracker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      if (!retry.ok) return null;
      const retryBody = (await retry.json()) as { row?: Record<string, unknown> };
      return retryBody.row ? mapPgRowToStockItem(retryBody.row) : null;
    }
    if (!res.ok) return null;
    const body = (await res.json()) as { row?: Record<string, unknown> };
    return body.row ? mapPgRowToStockItem(body.row) : null;
  } catch {
    return null;
  }
}

export async function deleteStockItemFromPg(item: Pick<StockItem, 'id' | 'pgId'>): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const targetId = item.pgId || (UUID_RE.test(item.id) ? item.id : '');
  if (!targetId) return false;
  try {
    const res = await fetch(`/api/inventory-tracker?id=${encodeURIComponent(targetId)}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function recordMovementInPg(
  skuPgId: string,
  movement: StockMovementRecord,
): Promise<boolean> {
  if (typeof window === 'undefined' || !UUID_RE.test(skuPgId)) return false;
  try {
    const res = await fetch('/api/inventory-movements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        skuId: skuPgId,
        movementType: movement.movementType,
        quantityDelta: movement.quantityDelta.toFixed(2),
        unitCost: Number(movement.unitCostInr || 0).toFixed(2),
        referenceNote: `${movement.skuCode}: ${movement.referenceNote}`,
        occurredAt: movement.occurredAt,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
