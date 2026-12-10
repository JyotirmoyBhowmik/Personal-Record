import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildMealPlanCsvRows,
  buildRepeatWeekSlots,
  computePantrySubtractedGroceryList,
  convertQuantityUnit,
  getMondayOfWeek,
  parseIngredientLine,
  parseMealPlanCsvRow,
  shiftWeekStart,
  type MealPlanSlotRecord,
  type MealRecipeRecord,
  type PantryStockSnapshot,
} from '../src/lib/engines/mealPlannerEngine';
import {
  mapKitchenItemToPgPayload,
  mapKitchenLogToPgPayload,
  mapKitchenRecipeToPgPayload,
  mapLpgEntryToPgPayload,
  mapPgRowToKitchenItem,
  mapPgRowToKitchenLog,
  mapPgRowToKitchenRecipe,
  mapPgRowToLpgEntry,
} from '../src/modules/kitchen/postgresSync';
import type {
  KitchenItem,
  KitchenLog,
  KitchenRecipe,
  LpgCylinderEntry,
} from '../src/modules/kitchen/types';
import {
  mapCatalogueItemToPgPayload,
  mapPgRowToCatalogueItem,
  mapPgRowToShoppingItem,
  mapPgRowToShoppingList,
  mapPgRowToShoppingTrip,
  mapPgRowToWishlistItem,
  mapShoppingItemToPgPayload,
  mapShoppingListToPgPayload,
  mapShoppingTripToPgPayload,
  mapWishlistItemToPgPayload,
} from '../src/modules/shopping/postgresSync';
import type {
  CatalogueItem,
  ShoppingItem,
  ShoppingList,
  ShoppingTrip,
  WishlistItem,
} from '../src/modules/shopping/types';
import { executeSql } from '../src/db/index';
import { runDatabaseMigrations } from '../src/db/migrate';
import { createOrUpsertModuleRecordServer, getModuleRecordServer } from '../src/db/repository-server';
import { runDailyAlertScanAndDigest } from '../src/lib/outbox-worker';

describe('Personal Group 3: Kitchen & Food — Meal Planner Engine & Pantry Subtraction', () => {
  it('converts metric units accurately and subtracts Pantry stock with exact Decimal arithmetic', () => {
    expect(convertQuantityUnit(500, 'g', 'kg')).toBe(0.5);
    expect(convertQuantityUnit(1.25, 'L', 'ml')).toBe(1250);
    expect(convertQuantityUnit(2, 'pcs', 'kg')).toBeNull();

    const parsed = parseIngredientLine('Toor dal 250 g', 'Grains');
    expect(parsed).toEqual({ name: 'Toor dal', quantity: 250, unit: 'g', category: 'Grains' });

    const recipes: MealRecipeRecord[] = [
      {
        id: 'rec-dal',
        title: 'Dal Tadka & Rice',
        cuisine: 'Indian',
        prepMinutes: 30,
        servings: 2,
        isFavourite: true,
        ingredients: [
          { name: 'Toor Dal', quantity: 400, unit: 'g', category: 'Grains' },
          { name: 'Basmati Rice', quantity: 600, unit: 'g', category: 'Grains' },
          { name: 'Tomatoes', quantity: 300, unit: 'g', category: 'Produce' },
        ],
      },
    ];

    const slots: MealPlanSlotRecord[] = [
      {
        id: 's1',
        weekStartDate: '2026-12-07',
        dayOfWeek: 'monday',
        mealSlot: 'lunch',
        recipeId: 'rec-dal',
        dishName: 'Dal Tadka & Rice',
        status: 'planned',
      },
      {
        id: 's2',
        weekStartDate: '2026-12-07',
        dayOfWeek: 'wednesday',
        mealSlot: 'lunch',
        recipeId: 'rec-dal',
        dishName: 'Dal Tadka & Rice',
        status: 'planned',
      },
    ];

    // Total needed across 2 meals:
    // Toor Dal: 800 g (Pantry has 1 kg => covered!)
    // Basmati Rice: 1200 g -> promoted to 1.2 kg (Pantry has 0.5 kg => buy 0.7 kg!)
    // Tomatoes: 600 g (Not in pantry => buy 600 g!)
    const pantry: PantryStockSnapshot[] = [
      { id: 'p1', name: 'Toor Dal', quantity: 1, unit: 'kg' },
      { id: 'p2', name: 'Basmati Rice', quantity: 0.5, unit: 'kg' },
    ];

    const summary = computePantrySubtractedGroceryList(slots, recipes, pantry);
    expect(summary.coveredByPantryCount).toBe(1);
    expect(summary.covered[0].name).toBe('Toor Dal');
    expect(summary.toBuyCount).toBe(2);

    const riceNeed = summary.needed.find((i) => i.name === 'Basmati Rice');
    expect(riceNeed).toBeDefined();
    expect(riceNeed?.unit).toBe('kg');
    expect(riceNeed?.requiredQty).toBe(1.2);
    expect(riceNeed?.inPantryQty).toBe(0.5);
    expect(riceNeed?.toBuyQty).toBe(0.7);

    const tomatoNeed = summary.needed.find((i) => i.name === 'Tomatoes');
    expect(tomatoNeed?.toBuyQty).toBe(600);
    expect(tomatoNeed?.unit).toBe('g');
  });

  it('supports Repeat Last Week slot cloning and CSV export/import round-trip', () => {
    const mon = getMondayOfWeek(new Date('2026-12-10T00:00:00Z'));
    expect(mon).toBe('2026-12-07');
    const nextWeek = shiftWeekStart(mon, 1);
    expect(nextWeek).toBe('2026-12-14');

    const prevSlots: MealPlanSlotRecord[] = [
      {
        id: 's1',
        weekStartDate: mon,
        dayOfWeek: 'monday',
        mealSlot: 'breakfast',
        recipeId: 'rec-poha',
        dishName: 'Poha with Peanuts',
        status: 'planned',
      },
      {
        id: 's2',
        weekStartDate: mon,
        dayOfWeek: 'tuesday',
        mealSlot: 'dinner',
        recipeId: 'rec-skip',
        dishName: 'Skipped',
        status: 'skipped',
      },
    ];

    const cloned = buildRepeatWeekSlots(prevSlots, nextWeek);
    expect(cloned).toHaveLength(1);
    expect(cloned[0].weekStartDate).toBe('2026-12-14');
    expect(cloned[0].dishName).toBe('Poha with Peanuts');

    const csvRows = buildMealPlanCsvRows(prevSlots);
    expect(csvRows).toHaveLength(2);
    const parsedBack = parseMealPlanCsvRow(
      Object.fromEntries(Object.entries(csvRows[0]).map(([k, v]) => [k, String(v)])),
    );
    expect(parsedBack?.dishName).toBe('Poha with Peanuts');
    expect(parsedBack?.dayOfWeek).toBe('monday');
  });
});

describe('Personal Group 3: Kitchen & Shopping — Postgres Sync Mappers', () => {
  it('round-trips KitchenItem, KitchenLog, LpgCylinderEntry, and KitchenRecipe cleanly', () => {
    const item: KitchenItem = {
      id: 'kitem-atta',
      type: 'consumable',
      name: 'Whole Wheat Atta',
      category: 'Flour and bakery',
      unit: 'kg',
      currentQuantity: 4.5,
      baselineQuantity: 5,
      minimumQuantity: 2,
      typicalPurchaseQuantity: 10,
      storageLocation: 'cabinet',
      brand: 'Aashirvaad',
      preferredShop: 'DMart',
      lastPrice: 480,
      expiryDate: '2027-02-15',
      perishable: false,
      tags: ['staple'],
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const itemRound = mapPgRowToKitchenItem(mapKitchenItemToPgPayload(item));
    expect(itemRound.id).toBe('kitem-atta');
    expect(itemRound.storageLocation).toBe('cabinet');
    expect(itemRound.typicalPurchaseQuantity).toBe(10);
    expect(itemRound.lastPrice).toBe(480);

    const log: KitchenLog = {
      id: 'klog-1',
      itemId: 'kitem-atta',
      change: -0.5,
      reason: 'used',
      date: '2026-12-05T10:00:00.000Z',
      note: 'Roti prep',
    };
    const logRound = mapPgRowToKitchenLog(mapKitchenLogToPgPayload(log));
    expect(logRound.id).toBe('klog-1');
    expect(logRound.itemId).toBe('kitem-atta');
    expect(logRound.change).toBe(-0.5);

    const lpg: LpgCylinderEntry = {
      id: 'klpg-1',
      changedDate: '2026-11-01',
      price: 903,
      provider: 'Indane',
      cylinderWeightKg: 14.2,
      notes: 'Regular refill',
      tags: ['gas'],
      archived: false,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    };
    const lpgRound = mapPgRowToLpgEntry(mapLpgEntryToPgPayload(lpg));
    expect(lpgRound.provider).toBe('Indane');
    expect(lpgRound.price).toBe(903);

    const recipe: KitchenRecipe = {
      id: 'krec-1',
      name: 'Poha',
      servings: 2,
      ingredients: [{ name: 'Poha', quantity: 200, unit: 'g' }],
      tags: ['breakfast'],
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const recRound = mapPgRowToKitchenRecipe(mapKitchenRecipeToPgPayload(recipe));
    expect(recRound.name).toBe('Poha');
    expect(recRound.ingredients).toHaveLength(1);
  });

  it('round-trips ShoppingList, ShoppingItem, WishlistItem, CatalogueItem, and ShoppingTrip cleanly', () => {
    const list: ShoppingList = {
      id: 'quick-list',
      name: 'Quick list',
      store: 'Blinkit',
      color: 'emerald',
      status: 'active',
      budget: 2500,
      isQuickList: true,
      tags: [],
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const listRound = mapPgRowToShoppingList(mapShoppingListToPgPayload(list));
    expect(listRound.id).toBe('quick-list');
    expect(listRound.isQuickList).toBe(true);
    expect(listRound.budget).toBe(2500);

    const item: ShoppingItem = {
      id: 'sitem-1',
      listId: 'quick-list',
      name: 'Amul Toned Milk',
      quantity: 2,
      unit: 'L',
      category: 'Dairy',
      estimatedPrice: 66,
      priority: 'urgent',
      checked: false,
      source: 'kitchen-low-stock',
      tags: ['dairy'],
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const itemRound = mapPgRowToShoppingItem(mapShoppingItemToPgPayload(item));
    expect(itemRound.id).toBe('sitem-1');
    expect(itemRound.source).toBe('kitchen-low-stock');
    expect(itemRound.priority).toBe('urgent');

    const wish: WishlistItem = {
      id: 'wish-1',
      name: 'Cast Iron Tawa',
      category: 'Household',
      targetPrice: 1200,
      currentPrice: 1450,
      source: 'manual',
      priceHistory: [{ date: '2026-12-01T00:00:00.000Z', price: 1450 }],
      tags: ['kitchen'],
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const wishRound = mapPgRowToWishlistItem(mapWishlistItemToPgPayload(wish));
    expect(wishRound.targetPrice).toBe(1200);
    expect(wishRound.currentPrice).toBe(1450);

    const cat: CatalogueItem = {
      id: 'cat-1',
      name: 'Basmati Rice',
      nameKey: 'basmati rice',
      usualUnit: 'kg',
      category: 'Grocery',
      lastPrice: 115,
      timesBought: 4,
      priceHistory: [{ date: '2026-12-01T00:00:00.000Z', price: 115, store: 'DMart' }],
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const catRound = mapPgRowToCatalogueItem(mapCatalogueItemToPgPayload(cat));
    expect(catRound.timesBought).toBe(4);
    expect(catRound.lastPrice).toBe(115);

    const trip: ShoppingTrip = {
      id: 'trip-1',
      listId: 'quick-list',
      listName: 'Quick list',
      store: 'DMart',
      budget: 2500,
      estimatedTotal: 1950,
      actualTotal: 1890,
      itemCount: 3,
      completedAt: '2026-12-09T12:00:00.000Z',
      items: [],
    };
    const tripRound = mapPgRowToShoppingTrip(mapShoppingTripToPgPayload(trip));
    expect(tripRound.actualTotal).toBe(1890);
    expect(tripRound.itemCount).toBe(3);
  });
});

describe('Personal Group 3: Kitchen & Food — Postgres Persistence & Outbox Alerts', () => {
  beforeAll(async () => {
    await runDatabaseMigrations({ forceReapply: false });
  });

  it('persists migration 0016 tables/columns and triggers Pantry Expiry, Low Stock, and LPG Refill alerts', async () => {
    const pantryItem = await createOrUpsertModuleRecordServer('kitchen', {
      name: 'Fresh Paneer Test',
      category: 'Dairy',
      storageZone: 'fridge',
      quantity: 0.2,
      unit: 'kg',
      minThreshold: 0.5,
      unitPrice: 110,
      expiryDate: '2026-12-13', // expiring in 3 days at 2026-12-10
      stockStatus: 'low',
    });

    const stockLog = await createOrUpsertModuleRecordServer('kitchen-logs', {
      itemId: pantryItem.id,
      changeQty: -0.3,
      reason: 'used',
      note: 'Paneer Bhurji dinner',
    });

    const lpgOld = await createOrUpsertModuleRecordServer('kitchen-lpg', {
      cylinderLabel: 'Indane Test',
      provider: 'Indane',
      connectedDate: '2026-09-20',
      refillCost: 903,
      status: 'empty',
    });
    const lpgLatest = await createOrUpsertModuleRecordServer('kitchen-lpg', {
      cylinderLabel: 'Indane Test',
      provider: 'Indane',
      connectedDate: '2026-10-30', // 40d interval, 41d elapsed at 2026-12-10 => due!
      refillCost: 903,
      status: 'active',
    });

    const recipe = await createOrUpsertModuleRecordServer('kitchen-recipes', {
      title: 'Test Rajma Chawal',
      cuisine: 'Indian',
      isFavourite: true,
      servings: 2,
      ingredients: [{ name: 'Rajma', quantity: 250, unit: 'g', category: 'Grains' }],
    });

    const meal = await createOrUpsertModuleRecordServer('meal-planner', {
      weekStartDate: '2026-12-07',
      dayOfWeek: 'thursday',
      mealSlot: 'lunch',
      recipeId: recipe.id,
      dishName: 'Test Rajma Chawal',
      status: 'planned',
    });

    const sList = await createOrUpsertModuleRecordServer('shopping-lists', {
      name: 'Test DMart List',
      storeName: 'DMart',
      budgetAmount: 3000,
      status: 'active',
    });

    const sWish = await createOrUpsertModuleRecordServer('shopping-items', {
      name: 'Test Pressure Cooker',
      category: 'Household',
      estimatedPrice: 2200,
      actualPrice: 2450,
      isWishlist: true,
    });

    const cat = await createOrUpsertModuleRecordServer('shopping-catalogue', {
      name: 'Test Mustard Oil',
      nameKey: 'test mustard oil',
      usualUnit: 'L',
      category: 'Grocery',
      lastPrice: 190,
      timesBought: 3,
    });

    const trip = await createOrUpsertModuleRecordServer('shopping-trips', {
      listId: sList.id,
      listName: 'Test DMart List',
      estimatedTotal: 1500,
      actualTotal: 1420,
      itemCount: 4,
    });

    const fetchedRecipe = await getModuleRecordServer('kitchen-recipes', String(recipe.id));
    expect(fetchedRecipe?.isFavourite).toBe(true);
    const fetchedWish = await getModuleRecordServer('shopping-items', String(sWish.id));
    expect(fetchedWish?.isWishlist).toBe(true);
    const fetchedLog = await getModuleRecordServer('kitchen-logs', String(stockLog.id));
    expect(Number(fetchedLog?.changeQty)).toBe(-0.3);

    const digest = await runDailyAlertScanAndDigest({
      nowMs: new Date('2026-12-10T08:00:00Z').getTime(),
    });
    const categories = digest.alerts.map((a) => a.category);
    expect(categories).toContain('Pantry Expiry');
    expect(categories).toContain('Pantry Low Stock');
    expect(categories).toContain('LPG Refill Due');

    // Cleanup test rows
    await executeSql(`delete from shopping_trips where id = $1::uuid`, [trip.id]);
    await executeSql(`delete from shopping_catalogue where id = $1::uuid`, [cat.id]);
    await executeSql(`delete from shopping_items where id = $1::uuid`, [sWish.id]);
    await executeSql(`delete from shopping_lists where id = $1::uuid`, [sList.id]);
    await executeSql(`delete from meal_plans where id = $1::uuid`, [meal.id]);
    await executeSql(`delete from kitchen_recipes where id = $1::uuid`, [recipe.id]);
    await executeSql(`delete from kitchen_lpg_logs where id in ($1::uuid, $2::uuid)`, [lpgOld.id, lpgLatest.id]);
    await executeSql(`delete from kitchen_stock_logs where id = $1::uuid`, [stockLog.id]);
    await executeSql(`delete from kitchen_items where id = $1::uuid`, [pantryItem.id]);
  });
});
