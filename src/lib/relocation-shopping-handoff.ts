/**
 * Relocation Move & Transport -> Shopping hand-off via `addToShopping()`.
 *
 * Maps items marked "Buy new at destination" (`decision === 'buy_new'`) into
 * Shopping list entries through the shared `addToShopping()` integration.
 */

import {
  addToShopping,
  type AddToShoppingInput,
  type AddToShoppingResult,
} from '../core/shoppingIntegration';
import type { MoveItemDecision, MoveItemSourceModule } from './relocation-move-engine';

export interface BuyNewMoveItemForShopping {
  id: string;
  name: string;
  category: string;
  sourceModule: MoveItemSourceModule;
  quantity: number;
  replacementCost: number;
  decision: MoveItemDecision;
  notes?: string;
}

export interface RelocationShoppingHandoffEntry {
  moveItemId: string;
  name: string;
  shoppingItemId: string;
  listId?: string;
  listName?: string;
  duplicateMerged: boolean;
}

export interface RelocationShoppingHandoffSummary {
  sentCount: number;
  mergedCount: number;
  skippedCount: number;
  entries: RelocationShoppingHandoffEntry[];
}

export function mapMoveItemCategoryToShopping(
  sourceModule: MoveItemSourceModule,
  category: string,
): string {
  const lower = category.trim().toLowerCase();
  if (sourceModule === 'wardrobe' || /cloth|shirt|shoe|jacket|apparel|wear/.test(lower)) {
    return 'Clothing';
  }
  if (sourceModule === 'kitchen' || /grocery|spice|staple|pantry|food/.test(lower)) {
    return 'Grocery';
  }
  if (/laptop|monitor|router|tv|electronic|phone|audio|ups|nas|it|network/.test(lower)) {
    return 'Electronics';
  }
  return 'Household';
}

/**
 * Hands off all `buy_new` items to the Shopping module via `addToShopping()`.
 * Supports an optional injectable `addFn` for deterministic unit testing.
 */
export async function handOffBuyNewItemsToShopping(
  items: readonly BuyNewMoveItemForShopping[],
  options: {
    planTitle?: string;
    destCity?: string;
    listId?: string;
    addFn?: (input: AddToShoppingInput) => Promise<AddToShoppingResult>;
  } = {},
): Promise<RelocationShoppingHandoffSummary> {
  const addFn = options.addFn ?? addToShopping;
  const buyNewItems = items.filter((i) => i.decision === 'buy_new' && i.name.trim().length > 0);
  const skippedCount = items.length - buyNewItems.length;

  const entries: RelocationShoppingHandoffEntry[] = [];
  let sentCount = 0;
  let mergedCount = 0;

  const destSuffix = options.destCity?.trim() ? ` (${options.destCity.trim()})` : '';
  const baseTag = options.planTitle?.trim()
    ? `Relocation buy-new${destSuffix}: ${options.planTitle.trim()}`
    : `Relocation buy-new${destSuffix}`;

  for (const item of buyNewItems) {
    const qty = Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 1;
    const estPrice =
      Number.isFinite(item.replacementCost) && item.replacementCost > 0
        ? Math.round((item.replacementCost / qty) * 100) / 100
        : undefined;
    const noteParts = [baseTag, item.notes?.trim()].filter(Boolean);

    const res = await addFn({
      name: item.name.trim(),
      quantity: qty,
      unit: 'pcs',
      category: mapMoveItemCategoryToShopping(item.sourceModule, item.category),
      estimatedPrice: estPrice,
      priority: 'normal',
      notes: noteParts.join(' · '),
      source: 'relocation-move',
      listId: options.listId,
      mergeDuplicate: true,
      tags: ['relocation', 'buy-new'],
    });

    const shoppingItemId = res.item?.id ?? res.wishlistItem?.id ?? '';
    entries.push({
      moveItemId: item.id,
      name: item.name.trim(),
      shoppingItemId,
      listId: res.listId,
      listName: res.listName,
      duplicateMerged: res.duplicateMerged,
    });
    if (res.duplicateMerged) mergedCount += 1;
    else sentCount += 1;
  }

  return {
    sentCount,
    mergedCount,
    skippedCount,
    entries,
  };
}
