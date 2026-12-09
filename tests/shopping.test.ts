import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import { addToShopping } from '../src/core/shoppingIntegration';
import {
  calculateListTotals,
  computeShoppingInsights,
  findDuplicateItem,
  formatListForShare,
  groupShoppingItems,
  learnCatalogueFromItems,
  sanitizeExternalUrl,
} from '../src/modules/shopping/engine';
import {
  completeShoppingList,
  createListFromLastCompleted,
  createListFromTemplate,
  createShoppingItem,
  createShoppingList,
  ensureQuickList,
  exportFullShoppingJson,
  exportShoppingListCsv,
  importShoppingCsv,
  importShoppingJson,
  moveWishlistItemToList,
} from '../src/modules/shopping/storage';
import { QUICK_LIST_ID, type ShoppingItem, type ShoppingList } from '../src/modules/shopping/types';

async function resetShoppingDb() {
  await db.shoppingLists.clear();
  await db.shoppingItems.clear();
  await db.shoppingCatalogue.clear();
  await db.shoppingTrips.clear();
  await db.shoppingWishlist.clear();
  await db.settings.clear();
  await db.recents.clear();
}

function makeItem(overrides: Partial<ShoppingItem> = {}): ShoppingItem {
  const now = '2026-12-01T10:00:00.000Z';
  return {
    id: overrides.id ?? 'item-1',
    listId: overrides.listId ?? QUICK_LIST_ID,
    name: overrides.name ?? 'Basmati Rice',
    quantity: overrides.quantity ?? 1,
    unit: overrides.unit ?? 'kg',
    category: overrides.category ?? 'Grocery',
    estimatedPrice: overrides.estimatedPrice ?? 150,
    actualPrice: overrides.actualPrice,
    priority: overrides.priority ?? 'normal',
    brandPreference: overrides.brandPreference,
    checked: overrides.checked ?? false,
    boughtAt: overrides.boughtAt ?? null,
    notes: overrides.notes,
    source: overrides.source ?? 'manual',
    tags: overrides.tags ?? [],
    archived: overrides.archived ?? false,
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
}

describe('Shopping Engine & Totals / Budget Logic', () => {
  it('computes estimated total, actual total, remaining budget, and over-budget warnings', () => {
    const items: ShoppingItem[] = [
      makeItem({ id: '1', name: 'Atta', quantity: 2, estimatedPrice: 400, actualPrice: 410, checked: true }),
      makeItem({ id: '2', name: 'Milk', quantity: 3, estimatedPrice: 60, checked: true }), // falls back to estimated 180
      makeItem({ id: '3', name: 'Oil', quantity: 1, estimatedPrice: 250, checked: false, priority: 'urgent' }),
      makeItem({ id: '4', name: 'Archived item', quantity: 10, estimatedPrice: 999, archived: true }),
    ];

    // Estimated: 2*400 + 3*60 + 1*250 = 1230
    // Actual: 2*410 + 3*60 = 1000
    const within = calculateListTotals(items, 1500);
    expect(within.totalItems).toBe(3);
    expect(within.checkedItems).toBe(2);
    expect(within.remainingItems).toBe(1);
    expect(within.urgentUnchecked).toBe(1);
    expect(within.estimatedTotal).toBe(1230);
    expect(within.actualTotal).toBe(1000);
    expect(within.remainingBudget).toBe(270);
    expect(within.isOverBudget).toBe(false);
    expect(within.overBudgetBy).toBe(0);

    const over = calculateListTotals(items, 1000);
    expect(over.isOverBudget).toBe(true);
    expect(over.remainingBudget).toBe(-230);
    expect(over.overBudgetBy).toBe(230);
  });

  it('detects duplicate items case-insensitively and prefers unchecked items in the same list', () => {
    const existing: ShoppingItem[] = [
      makeItem({ id: 'a', listId: 'list-1', name: 'Toned Milk', checked: true }),
      makeItem({ id: 'b', listId: 'list-1', name: 'toned   milk', checked: false }),
      makeItem({ id: 'c', listId: 'list-2', name: 'Toned Milk', checked: false }),
    ];

    const match = findDuplicateItem(existing, '  TONED MILK ', 'list-1');
    expect(match?.id).toBe('b');

    const noMatch = findDuplicateItem(existing, 'Paneer', 'list-1');
    expect(noMatch).toBeNull();
  });

  it('groups items by custom store aisle order vs alphabetical category order and isolates in-cart items', () => {
    const items: ShoppingItem[] = [
      makeItem({ id: '1', name: 'Shampoo', category: 'Personal care', priority: 'normal' }),
      makeItem({ id: '2', name: 'Tomatoes', category: 'Vegetables and fruit', priority: 'urgent' }),
      makeItem({ id: '3', name: 'Milk', category: 'Dairy', priority: 'normal' }),
      makeItem({ id: '4', name: 'Curd', category: 'Dairy', checked: true, boughtAt: '2026-12-01T12:00:00.000Z' }),
    ];

    const customAisle = ['Dairy', 'Personal care', 'Vegetables and fruit'];
    const byAisle = groupShoppingItems(items, 'aisle', customAisle);
    expect(byAisle.groups.map((g) => g.category)).toEqual(['Dairy', 'Personal care', 'Vegetables and fruit']);
    expect(byAisle.inCart.map((i) => i.id)).toEqual(['4']);

    const byCat = groupShoppingItems(items, 'category', customAisle);
    expect(byCat.groups.map((g) => g.category)).toEqual(['Dairy', 'Personal care', 'Vegetables and fruit'].sort());
  });

  it('learns and updates Catalogue prices, units, timesBought, and priceHistory across trips', () => {
    const trip1Items = [
      makeItem({ id: '1', name: 'Toor Dal', unit: 'kg', category: 'Grocery', actualPrice: 170, checked: true }),
    ];
    const cat1 = learnCatalogueFromItems([], trip1Items, {
      store: 'DMart',
      completedAt: '2026-11-01T10:00:00.000Z',
    });
    expect(cat1).toHaveLength(1);
    expect(cat1[0].timesBought).toBe(1);
    expect(cat1[0].lastPrice).toBe(170);
    expect(cat1[0].priceHistory).toHaveLength(1);

    const trip2Items = [
      makeItem({ id: '2', name: 'toor dal', unit: 'kg', category: 'Grocery', actualPrice: 185, checked: true }),
    ];
    const cat2 = learnCatalogueFromItems(cat1, trip2Items, {
      store: 'Blinkit',
      completedAt: '2026-12-01T10:00:00.000Z',
    });
    expect(cat2).toHaveLength(1);
    expect(cat2[0].timesBought).toBe(2);
    expect(cat2[0].lastPrice).toBe(185);
    expect(cat2[0].priceHistory.map((p) => p.price)).toEqual([170, 185]);
  });

  it('formats a clean emoji-free WhatsApp share summary and validates external URLs', () => {
    const list: ShoppingList = {
      id: 'l1',
      name: 'Sunday Market',
      store: 'DMart',
      budget: 500,
      color: 'emerald',
      status: 'active',
      tags: [],
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const text = formatListForShare(list, [
      makeItem({ id: '1', listId: 'l1', name: 'Mustard Oil', quantity: 2, unit: 'L', estimatedPrice: 300, priority: 'urgent' }),
    ]);

    expect(text).toContain('*Sunday Market*');
    expect(text).toContain('[ ] Mustard Oil - 2 L (~INR 600) [URGENT]');
    expect(text).toContain('Budget warning: Over budget by INR 100');
    // Ensure no emoji surrogate pairs appear
    expect(/[\u{1F300}-\u{1FAFF}]/u.test(text)).toBe(false);

    expect(sanitizeExternalUrl('https://amazon.in/dp/B001')).toBe('https://amazon.in/dp/B001');
    expect(sanitizeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeExternalUrl('data:text/html,hi')).toBeNull();
  });
});

describe('Shopping Storage, List Completion, Templates, Integration & Import/Export', () => {
  beforeEach(async () => {
    await resetShoppingDb();
  });

  it('completes a shopping list, saves actual prices, updates Catalogue, logs trip history, and supports Repeat Last Completed', async () => {
    const list = await createShoppingList({
      name: 'Weekly Bazaar',
      store: 'Reliance Fresh',
      budget: 1000,
      color: 'teal',
    });

    const item1 = await createShoppingItem({
      listId: list.id,
      name: 'Onions',
      quantity: 2,
      unit: 'kg',
      category: 'Vegetables and fruit',
      estimatedPrice: 40,
      priority: 'normal',
      source: 'manual',
    });
    const item2 = await createShoppingItem({
      listId: list.id,
      name: 'Paneer',
      quantity: 1,
      unit: 'pack',
      category: 'Dairy',
      estimatedPrice: 95,
      priority: 'urgent',
      source: 'manual',
    });

    const { trip, updatedCatalogueCount } = await completeShoppingList(list.id, [
      { id: item1.id, checked: true, actualPrice: 45 },
      { id: item2.id, checked: true, actualPrice: 100 },
    ]);

    expect(updatedCatalogueCount).toBe(2);
    expect(trip.actualTotal).toBe(190); // 2*45 + 1*100
    expect(trip.estimatedTotal).toBe(175); // 2*40 + 1*95

    const updatedList = await db.shoppingLists.get(list.id);
    expect(updatedList?.status).toBe('done');

    const catEntries = await db.shoppingCatalogue.toArray();
    expect(catEntries).toHaveLength(2);
    expect(catEntries.find((c) => c.nameKey === 'onions')?.lastPrice).toBe(45);

    const insights = computeShoppingInsights(await db.shoppingTrips.toArray(), catEntries);
    expect(insights.totalSpend).toBe(190);
    expect(insights.tripCount).toBe(1);

    // Repeat last completed list uses learned prices
    const repeated = await createListFromLastCompleted();
    expect(repeated.name).toContain('Weekly Bazaar');
    const repeatedItems = await db.shoppingItems.where('listId').equals(repeated.id).toArray();
    expect(repeatedItems).toHaveLength(2);
    expect(repeatedItems.find((i) => i.name === 'Onions')?.estimatedPrice).toBe(45);
  });

  it('keeps Quick list active when completing a trip on it and archives bought items', async () => {
    const quick = await ensureQuickList();
    const bought = await createShoppingItem({
      listId: quick.id,
      name: 'Curd',
      quantity: 1,
      unit: 'pack',
      category: 'Dairy',
      estimatedPrice: 40,
      source: 'manual',
    });
    const remaining = await createShoppingItem({
      listId: quick.id,
      name: 'Coffee Powder',
      quantity: 1,
      unit: 'pack',
      category: 'Grocery',
      estimatedPrice: 220,
      source: 'manual',
    });

    await completeShoppingList(quick.id, [
      { id: bought.id, checked: true, actualPrice: 42 },
      { id: remaining.id, checked: false },
    ]);

    const afterList = await db.shoppingLists.get(QUICK_LIST_ID);
    expect(afterList?.status).toBe('active');
    expect((await db.shoppingItems.get(bought.id))?.archived).toBe(true);
    expect((await db.shoppingItems.get(remaining.id))?.archived).toBe(false);
  });

  it('creates lists from built-in Indian templates', async () => {
    const list = await createListFromTemplate('weekly-groceries');
    expect(list.name).toBe('Weekly groceries');
    const items = await db.shoppingItems.where('listId').equals(list.id).toArray();
    expect(items.length).toBeGreaterThanOrEqual(8);
  });

  it('supports shared addToShopping() integration with Catalogue recall, duplicate merging, and Wishlist routing', async () => {
    // Seed Catalogue so addToShopping recalls unit & last price automatically
    await db.shoppingCatalogue.put({
      id: 'cat-1',
      name: 'Mustard Oil',
      nameKey: 'mustard oil',
      usualUnit: 'L',
      category: 'Grocery',
      lastPrice: 185,
      timesBought: 4,
      priceHistory: [{ date: '2026-11-10T00:00:00.000Z', price: 185 }],
      createdAt: '2026-11-10T00:00:00.000Z',
      updatedAt: '2026-11-10T00:00:00.000Z',
    });

    // 1. Kitchen low-stock adds urgently with learned unit/price
    const res1 = await addToShopping({
      name: 'Mustard Oil',
      source: 'kitchen-low-stock',
    });
    expect(res1.kind).toBe('shopping-item');
    expect(res1.duplicateMerged).toBe(false);
    expect(res1.item?.unit).toBe('L');
    expect(res1.item?.estimatedPrice).toBe(185);
    expect(res1.item?.priority).toBe('urgent');
    expect(res1.item?.source).toBe('kitchen-low-stock');

    // 2. Calling again merges quantity instead of creating a duplicate
    const res2 = await addToShopping({
      name: 'mustard oil',
      quantity: 2,
      source: 'kitchen-low-stock',
    });
    expect(res2.duplicateMerged).toBe(true);
    expect(res2.item?.quantity).toBe(3);

    // 3. Wardrobe wishlist routing + Move to list
    const wishRes = await addToShopping({
      name: 'Linen Shirt',
      targetPrice: 1800,
      source: 'wardrobe-wishlist',
      toWishlist: true,
    });
    expect(wishRes.kind).toBe('wishlist-item');
    expect(wishRes.wishlistItem?.category).toBe('Clothing');

    const moved = await moveWishlistItemToList(wishRes.wishlistItem!.id, QUICK_LIST_ID);
    expect(moved.name).toBe('Linen Shirt');
    expect(moved.source).toBe('wardrobe-wishlist');
    expect((await db.shoppingWishlist.get(wishRes.wishlistItem!.id))?.archived).toBe(true);

    // 4. Home wishlist direct list add
    const homeRes = await addToShopping({
      name: 'Extension Board',
      source: 'home-wishlist',
    });
    expect(homeRes.item?.category).toBe('Household');
    expect(homeRes.item?.source).toBe('home-wishlist');
  });

  it('round-trips Shopping data via versioned JSON and CSV export/import', async () => {
    const quick = await ensureQuickList();
    await createShoppingItem({
      listId: quick.id,
      name: 'Almonds, California',
      quantity: 500,
      unit: 'g',
      category: 'Grocery',
      estimatedPrice: 1.2,
      priority: 'normal',
      notes: 'Unsalted, raw',
      source: 'manual',
    });
    await addToShopping({
      name: 'Electric Kettle',
      targetPrice: 1200,
      source: 'home-wishlist',
      toWishlist: true,
    });

    // JSON round-trip
    const json = await exportFullShoppingJson();
    await resetShoppingDb();
    const jsonResult = await importShoppingJson(json);
    expect(jsonResult.lists).toBe(1);
    expect(jsonResult.items).toBe(1);
    expect(jsonResult.wishlist).toBe(1);

    // CSV round-trip
    const csv = await exportShoppingListCsv(QUICK_LIST_ID);
    expect(csv).toContain('"Almonds, California"');
    const newList = await createShoppingList({ name: 'CSV Import Target', color: 'blue' });
    const importedCount = await importShoppingCsv(csv, newList.id);
    expect(importedCount).toBe(1);
    const csvItems = await db.shoppingItems.where('listId').equals(newList.id).toArray();
    expect(csvItems[0].name).toBe('Almonds, California');
    expect(csvItems[0].quantity).toBe(500);
    expect(csvItems[0].unit).toBe('g');
  });
});
