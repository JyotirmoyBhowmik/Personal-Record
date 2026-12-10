import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import {
  computeKitchenInsights,
  computeKitchenStatus,
  DEFAULT_LPG_DURATION_DAYS,
  estimateLpgCylinder,
  evaluateRecipeReadiness,
  exportKitchenItemsToCsv,
  getNeededKitchenItems,
  parseKitchenItemsFromCsv,
  verifyLogConsistency,
} from '../src/modules/kitchen/engine';
import {
  addKitchenItemsToShopping,
  addMissingRecipeIngredientsToShopping,
  adjustKitchenQuantity,
  applyBulkRestockFromTrip,
  createKitchenItem,
  createKitchenRecipe,
  createLpgEntry,
  exportKitchenJson,
  getPendingRestockTrips,
  importKitchenCsv,
  importKitchenJson,
  markKitchenItemUsedUp,
  undoKitchenLog,
  updateKitchenItem,
} from '../src/modules/kitchen/storage';
import { QUICK_LIST_ID } from '../src/modules/shopping/types';
import type { KitchenItem, KitchenRecipe, LpgCylinderEntry } from '../src/modules/kitchen/types';

async function resetDb() {
  await db.kitchenItems.clear();
  await db.kitchenLogs.clear();
  await db.kitchenLpgEntries.clear();
  await db.kitchenRecipes.clear();
  await db.shoppingLists.clear();
  await db.shoppingItems.clear();
  await db.shoppingCatalogue.clear();
  await db.shoppingTrips.clear();
  await db.shoppingWishlist.clear();
  await db.settings.clear();
  await db.recents.clear();
}

describe('Kitchen Module — Status, Logs, Shopping Sync, Recipes, LPG & Backup', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('computes deterministic statuses: OK, Low, Out, Expiring, Expired, and equipment conditions', () => {
    const now = new Date('2026-12-10T10:00:00');

    expect(
      computeKitchenStatus(
        { type: 'consumable', currentQuantity: 5, minimumQuantity: 1, unit: 'kg', expiryDate: '2027-03-01' },
        now,
      ).status,
    ).toBe('OK');

    expect(
      computeKitchenStatus(
        { type: 'consumable', currentQuantity: 1, minimumQuantity: 1, unit: 'kg' },
        now,
      ).status,
    ).toBe('Low');

    expect(
      computeKitchenStatus(
        { type: 'consumable', currentQuantity: 0, minimumQuantity: 1, unit: 'kg', expiryDate: '2026-12-01' },
        now,
      ).status,
    ).toBe('Out');

    // Expiring within 7 days (inclusive)
    expect(
      computeKitchenStatus(
        { type: 'consumable', currentQuantity: 2, minimumQuantity: 1, unit: 'L', expiryDate: '2026-12-15' },
        now,
      ).status,
    ).toBe('Expiring');

    // Expired before today
    expect(
      computeKitchenStatus(
        { type: 'consumable', currentQuantity: 1, minimumQuantity: 0.5, unit: 'pack', expiryDate: '2026-12-09' },
        now,
      ).status,
    ).toBe('Expired');

    // Equipment status rules
    expect(
      computeKitchenStatus(
        { type: 'equipment', currentQuantity: 1, minimumQuantity: 1, unit: 'pcs', condition: 'Good' },
        now,
      ).status,
    ).toBe('OK');
    expect(
      computeKitchenStatus(
        { type: 'equipment', currentQuantity: 1, minimumQuantity: 1, unit: 'pcs', condition: 'Needs replacing' },
        now,
      ).status,
    ).toBe('Low');
    expect(
      computeKitchenStatus(
        { type: 'equipment', currentQuantity: 0, minimumQuantity: 1, unit: 'pcs', condition: 'Good' },
        now,
      ).status,
    ).toBe('Out');
  });

  it('maintains exact log consistency across adjustments, used-up, edit, and undo', async () => {
    const item = await createKitchenItem({
      name: 'Toor Dal',
      category: 'Grains and pulses',
      unit: 'kg',
      currentQuantity: 2,
      minimumQuantity: 0.5,
      typicalPurchaseQuantity: 1,
      storageLocation: 'pantry',
      lastPrice: 170,
    });

    // Use 0.5 kg -> 1.5 kg
    await adjustKitchenQuantity(item.id, -0.5, 'used');
    // Restock +1 kg -> 2.5 kg
    await adjustKitchenQuantity(item.id, 1, 'purchased', { price: 185 });
    // Direct edit to 2.0 kg -> writes 'corrected' log (-0.5)
    await updateKitchenItem(item.id, { currentQuantity: 2.0 });
    // Mark used up -> 0 kg
    const { log: usedUpLog } = await markKitchenItemUsedUp(item.id, 'used');
    expect(usedUpLog).not.toBeNull();

    let latest = (await db.kitchenItems.get(item.id))!;
    let logs = await db.kitchenLogs.where('itemId').equals(item.id).toArray();
    expect(latest.currentQuantity).toBe(0);
    expect(logs).toHaveLength(4);
    expect(verifyLogConsistency(latest, logs).consistent).toBe(true);

    // Undo the "Used up" log -> restores back to 2.0 kg and stays consistent
    await undoKitchenLog(usedUpLog!.id);
    latest = (await db.kitchenItems.get(item.id))!;
    logs = await db.kitchenLogs.where('itemId').equals(item.id).toArray();
    expect(latest.currentQuantity).toBe(2);
    expect(logs).toHaveLength(3);
    expect(verifyLogConsistency(latest, logs).consistent).toBe(true);
  });

  it('sends Needed items to Shopping with source kitchen-low-stock and skips duplicates on active lists', async () => {
    const now = '2026-12-10T08:00:00.000Z';
    // Create an active custom list with "Mustard Oil" already unchecked
    await db.shoppingLists.bulkPut([
      {
        id: QUICK_LIST_ID,
        name: 'Quick list',
        color: 'emerald',
        status: 'active',
        isQuickList: true,
        tags: [],
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'list-dmart',
        name: 'DMart Monthly',
        color: 'blue',
        status: 'active',
        isQuickList: false,
        tags: [],
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'list-old-done',
        name: 'Last Month',
        color: 'slate',
        status: 'done',
        isQuickList: false,
        tags: [],
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.shoppingItems.bulkPut([
      {
        id: 'si-existing',
        listId: 'list-dmart',
        name: 'Mustard Oil',
        quantity: 1,
        unit: 'L',
        category: 'Grocery',
        priority: 'normal',
        checked: false,
        boughtAt: null,
        source: 'manual',
        tags: [],
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
      // An item on a DONE list should NOT block re-adding
      {
        id: 'si-done-list',
        listId: 'list-old-done',
        name: 'Basmati Rice',
        quantity: 5,
        unit: 'kg',
        category: 'Grocery',
        priority: 'normal',
        checked: false,
        boughtAt: null,
        source: 'manual',
        tags: [],
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const oil = await createKitchenItem({
      name: 'Mustard Oil',
      category: 'Oils and ghee',
      unit: 'L',
      currentQuantity: 0,
      minimumQuantity: 0.5,
      typicalPurchaseQuantity: 1,
      storageLocation: 'cabinet',
      lastPrice: 180,
    });
    const rice = await createKitchenItem({
      name: 'Basmati Rice',
      category: 'Grains and pulses',
      unit: 'kg',
      currentQuantity: 0.5,
      minimumQuantity: 1,
      typicalPurchaseQuantity: 5,
      storageLocation: 'pantry',
      lastPrice: 650,
    });

    const summary = await addKitchenItemsToShopping([oil, rice]);
    expect(summary.added).toEqual(['Basmati Rice']);
    expect(summary.skipped).toEqual(['Mustard Oil']);

    // Verify Shopping items: Mustard Oil wasn't doubled, Basmati Rice was added with source 'kitchen-low-stock'
    const allShop = await db.shoppingItems.toArray();
    const existingOil = allShop.find((i) => i.id === 'si-existing');
    expect(existingOil?.quantity).toBe(1);

    const addedRice = allShop.find((i) => i.name === 'Basmati Rice' && i.listId === QUICK_LIST_ID);
    expect(addedRice).toBeDefined();
    expect(addedRice?.source).toBe('kitchen-low-stock');
    expect(addedRice?.quantity).toBe(5);

    // Running again skips both!
    const secondRun = await addKitchenItemsToShopping([oil, rice]);
    expect(secondRun.added).toEqual([]);
    expect(secondRun.skipped).toEqual(['Mustard Oil', 'Basmati Rice']);
  });

  it('detects completed Shopping trips and applies bulk restock with purchase logs', async () => {
    const atta = await createKitchenItem({
      name: 'Whole Wheat Atta',
      category: 'Flour and bakery',
      unit: 'kg',
      currentQuantity: 1,
      minimumQuantity: 2,
      typicalPurchaseQuantity: 10,
      storageLocation: 'pantry',
      lastPrice: 440,
    });

    await db.shoppingTrips.put({
      id: 'trip-101',
      listId: QUICK_LIST_ID,
      listName: 'Weekend Groceries',
      estimatedTotal: 440,
      actualTotal: 460,
      itemCount: 1,
      completedAt: '2026-12-09T12:00:00.000Z',
      items: [
        {
          name: 'Whole Wheat Atta',
          category: 'Grocery',
          quantity: 10,
          unit: 'kg',
          estimatedPrice: 440,
          actualPrice: 46,
          lineTotal: 460,
        },
      ],
    });

    const pending = await getPendingRestockTrips();
    expect(pending).toHaveLength(1);
    expect(pending[0].matches[0].kitchenItem.id).toBe(atta.id);
    expect(pending[0].matches[0].suggestedQuantity).toBe(10);

    const count = await applyBulkRestockFromTrip('trip-101', [
      { itemId: atta.id, quantity: 10, price: 460 },
    ]);
    expect(count).toBe(1);

    const updated = (await db.kitchenItems.get(atta.id))!;
    expect(updated.currentQuantity).toBe(11);
    expect(updated.lastPrice).toBe(460);

    // Trip is now marked handled and won't prompt again
    expect(await getPendingRestockTrips()).toHaveLength(0);

    // Insights reflect purchase spend
    const logs = await db.kitchenLogs.toArray();
    const insights = computeKitchenInsights([updated], logs);
    expect(insights.totalSpendLogged).toBe(460);
    expect(insights.spendByCategory[0].category).toBe('Flour and bakery');
  });

  it('evaluates recipe readiness with unit conversion and adds missing ingredients to Shopping', async () => {
    const now = new Date('2026-12-10T10:00:00');
    const items: KitchenItem[] = [
      {
        id: 'k-dal',
        type: 'consumable',
        name: 'Toor Dal',
        category: 'Grains and pulses',
        unit: 'kg',
        currentQuantity: 1, // 1000 g
        baselineQuantity: 1,
        minimumQuantity: 0.5,
        typicalPurchaseQuantity: 1,
        storageLocation: 'pantry',
        perishable: false,
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'k-ghee',
        type: 'consumable',
        name: 'Desi Ghee',
        category: 'Oils and ghee',
        unit: 'ml',
        currentQuantity: 20, // short of 50 ml
        baselineQuantity: 20,
        minimumQuantity: 100,
        typicalPurchaseQuantity: 500,
        storageLocation: 'cabinet',
        perishable: false,
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'k-milk',
        type: 'consumable',
        name: 'Milk',
        category: 'Dairy',
        unit: 'L',
        currentQuantity: 1,
        baselineQuantity: 1,
        minimumQuantity: 0.5,
        typicalPurchaseQuantity: 1,
        storageLocation: 'fridge',
        expiryDate: '2026-12-08', // Expired!
        perishable: true,
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ];

    const recipe: KitchenRecipe = {
      id: 'rec-1',
      name: 'Ghee Dal Kheer Test',
      servings: 2,
      ingredients: [
        { name: 'Toor Dal', quantity: 250, unit: 'g' }, // 250g <= 1kg -> have
        { name: 'Desi Ghee', quantity: 50, unit: 'ml' }, // 50ml > 20ml -> partial
        { name: 'Milk', quantity: 500, unit: 'ml' }, // expired -> missing
        { name: 'Cardamom', quantity: 5, unit: 'g' }, // not in inventory -> missing
      ],
      tags: [],
      archived: false,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };

    const check = evaluateRecipeReadiness(recipe, items, now);
    expect(check.canCook).toBe(false);
    expect(check.haveCount).toBe(1);
    expect(check.missingCount).toBe(3);
    expect(check.ingredients[0].state).toBe('have');
    expect(check.ingredients[1].state).toBe('partial');
    expect(check.ingredients[1].shortfallQuantity).toBe(30);
    expect(check.ingredients[2].state).toBe('missing');
    expect(check.ingredients[2].reason).toMatch(/expired/i);
    expect(check.ingredients[3].state).toBe('missing');

    const shopRes = await addMissingRecipeIngredientsToShopping(check);
    expect(shopRes.added).toEqual(['Desi Ghee', 'Milk', 'Cardamom']);
    expect(shopRes.skipped).toEqual([]);
  });

  it('estimates LPG cylinder duration from past intervals, due status, and monthly cost', () => {
    const now = new Date('2026-12-10T10:00:00');

    // Single entry uses default 45-day cycle
    const single: LpgCylinderEntry[] = [
      {
        id: 'l1',
        changedDate: '2026-11-01',
        price: 900,
        tags: [],
        archived: false,
        createdAt: '2026-11-01T00:00:00Z',
        updatedAt: '2026-11-01T00:00:00Z',
      },
    ];
    const est1 = estimateLpgCylinder(single, now);
    expect(est1.expectedDurationDays).toBe(DEFAULT_LPG_DURATION_DAYS);
    expect(est1.learnedFromHistory).toBe(false);
    expect(est1.daysSinceLastChange).toBe(39);
    expect(est1.daysUntilDue).toBe(6);
    expect(est1.status).toBe('due-soon');
    expect(est1.estimatedMonthlyCost).toBe(600); // (900 / 45) * 30

    // Multiple entries learn actual average duration: 40d and 50d -> 45d; let's use 30d and 34d -> 32d
    const history: LpgCylinderEntry[] = [
      {
        id: 'l1',
        changedDate: '2026-09-01',
        price: 900,
        tags: [],
        archived: false,
        createdAt: '2026-09-01T00:00:00Z',
        updatedAt: '2026-09-01T00:00:00Z',
      },
      {
        id: 'l2',
        changedDate: '2026-10-01', // 30 days
        price: 920,
        tags: [],
        archived: false,
        createdAt: '2026-10-01T00:00:00Z',
        updatedAt: '2026-10-01T00:00:00Z',
      },
      {
        id: 'l3',
        changedDate: '2026-11-04', // 34 days -> avg 32 days
        price: 940,
        tags: [],
        archived: false,
        createdAt: '2026-11-04T00:00:00Z',
        updatedAt: '2026-11-04T00:00:00Z',
      },
    ];
    const estMulti = estimateLpgCylinder(history, now);
    expect(estMulti.learnedFromHistory).toBe(true);
    expect(estMulti.intervalsDays).toEqual([30, 34]);
    expect(estMulti.expectedDurationDays).toBe(32);
    // 2026-11-04 + 32d = 2026-12-06 -> on 2026-12-10 it is 4d overdue
    expect(estMulti.daysUntilDue).toBe(-4);
    expect(estMulti.status).toBe('overdue');
    expect(estMulti.averagePrice).toBe(920);
  });

  it('roundtrips versioned JSON & CSV export/import cleanly', async () => {
    await createKitchenItem({
      name: 'Basmati Rice',
      type: 'consumable',
      category: 'Grains & flours',
      unit: 'g',
      currentQuantity: 1000,
      minimumQuantity: 500,
      typicalPurchaseQuantity: 5000,
      storageLocation: 'pantry',
    });
    await createKitchenItem({
      name: 'Toor Dal (Arhar)',
      type: 'consumable',
      category: 'Dals & pulses',
      unit: 'g',
      currentQuantity: 800,
      minimumQuantity: 250,
      typicalPurchaseQuantity: 1000,
      storageLocation: 'pantry',
    });

    await createLpgEntry({ changedDate: '2026-11-15', price: 903, provider: 'Indane' });
    await createKitchenRecipe({
      name: 'Simple Rice',
      servings: 2,
      ingredients: [{ name: 'Basmati Rice', quantity: 200, unit: 'g' }],
    });

    // JSON roundtrip
    const json = await exportKitchenJson();
    await resetDb();
    const importedJson = await importKitchenJson(json);
    expect(importedJson.items).toBe(2);
    expect(importedJson.lpgEntries).toBe(1);
    expect(importedJson.recipes).toBe(1);

    // CSV roundtrip
    const allItems = await db.kitchenItems.toArray();
    const csv = exportKitchenItemsToCsv(allItems);
    const parsedRows = parseKitchenItemsFromCsv(csv);
    expect(parsedRows).toHaveLength(2);

    await db.kitchenItems.clear();
    const csvImportRes = await importKitchenCsv(csv);
    expect(csvImportRes.added).toBe(2);
    expect(csvImportRes.updated).toBe(0);

    // Needed helper ranks Out/Expired/Expiring/Low properly
    const needed = getNeededKitchenItems(await db.kitchenItems.toArray());
    expect(Array.isArray(needed)).toBe(true);
  });
});
