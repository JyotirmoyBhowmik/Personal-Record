import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, saveModuleData } from '../src/lib/db';
import {
  EXISTING_MODULES,
  HOME_QUICK_ADD_ACTIONS,
  MODULE_GROUPS,
  MODULE_REGISTRY,
  PLANNED_MODULES,
  getAllModuleSummaries,
  getModulesByGroup,
  getNeedsAttentionItems,
  getRecentRecords,
  recordRecentRecord,
} from '../src/core/moduleRegistry';
import { QUICK_LIST_ID } from '../src/modules/shopping/types';

async function resetDb() {
  await db.moduleStates.clear();
  await db.settings.clear();
  await db.favorites.clear();
  await db.recents.clear();
  await db.vaultItems.clear();
  await db.notesEntries.clear();
  await db.shoppingLists.clear();
  await db.shoppingItems.clear();
  await db.shoppingCatalogue.clear();
  await db.shoppingTrips.clear();
  await db.shoppingWishlist.clear();
  await db.wardrobeItems.clear();
  await db.wardrobeOutfits.clear();
  await db.wardrobeWearLogs.clear();
  await db.wardrobeWishlist.clear();
  await db.wardrobePhotos.clear();
  await db.kitchenItems.clear();
  await db.kitchenLogs.clear();
  await db.kitchenLpgEntries.clear();
  await db.kitchenRecipes.clear();
  await db.personalThings.clear();
  await db.personalThingLends.clear();
  await db.personalThingChecklists.clear();
  await db.personalThingWishlist.clear();
  await db.personalThingAttachments.clear();
  await db.homeRooms.clear();
  await db.homeItems.clear();
  await db.homeMaintenanceTasks.clear();
  await db.homeMoveLogs.clear();
  await db.homeWishlists.clear();
  await db.homeAttachments.clear();
}

describe('Module Registry & Live Summaries', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('registers all 33 legacy entries plus restructured canonical entries with 0 remaining planned slots and unique IDs and routes', () => {
    expect(EXISTING_MODULES).toHaveLength(33);
    expect(PLANNED_MODULES).toHaveLength(0);
    expect(MODULE_REGISTRY.length).toBeGreaterThanOrEqual(50);

    const ids = new Set(MODULE_REGISTRY.map((m) => m.id));
    const routes = new Set(MODULE_REGISTRY.map((m) => m.route));
    expect(ids.size).toBe(MODULE_REGISTRY.length);
    expect(routes.size).toBe(MODULE_REGISTRY.length);
  });

  it('orders Daily and Home and Things groups first and supports data-driven grouping', () => {
    expect(MODULE_GROUPS[0].id).toBe('daily');
    expect(MODULE_GROUPS[1].id).toBe('home-and-things');

    const dailyIds = getModulesByGroup('daily').map((m) => m.id);
    expect(dailyIds).toContain('notes-vault');
    expect(dailyIds).toContain('shopping');
    expect(dailyIds).toContain('kitchen');

    const homeIds = getModulesByGroup('home-and-things').map((m) => m.id);
    expect(homeIds).toContain('home-inventory');
    expect(homeIds).toContain('wardrobe');
    expect(homeIds).toContain('personal-things');

    const activeOnlyDaily = getModulesByGroup('daily', { includePlanned: false });
    expect(activeOnlyDaily.every((m) => !m.planned)).toBe(true);
    expect(activeOnlyDaily.map((m) => m.id)).toContain('shopping');
  });

  it('exposes the 5 featured Quick Add actions in expected order', () => {
    expect(HOME_QUICK_ADD_ACTIONS.map((a) => a.label)).toEqual([
      'Add Note',
      'Add to Shopping List',
      'Add Item to Kitchen List',
      'Add Wardrobe Item',
      'Add Home Item',
    ]);
  });

  it('computes live async summaries from IndexedDB records including Shopping', async () => {
    await saveModuleData('subscriptions', [
      { id: 's1', name: 'Netflix', amount: 649, cycle: 'Monthly', paymentMethod: 'UPI AutoPay', nextBillingDate: '2026-12-20' },
      { id: 's2', name: 'Spotify', amount: 119, cycle: 'Monthly', paymentMethod: 'UPI AutoPay', nextBillingDate: '2026-12-25' },
    ]);
    await saveModuleData('home-maintenance', [
      { id: 'h1', name: 'Daikin Split AC', category: 'HVAC', vendorName: 'CoolCare', warrantyUntil: '2027-01-10', lastServiced: '2026-09-01', intervalMonths: 6 },
    ]);

    await db.notesEntries.put({
      id: 'n1',
      type: 'word',
      title: 'Serendipity',
      body: 'Happy accident',
      tags: ['english'],
      category: 'Learning',
      colorLabel: 'none',
      pinned: true,
      sensitive: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      archived: false,
      deletedAt: null,
    });

    await db.shoppingLists.put({
      id: QUICK_LIST_ID,
      name: 'Quick list',
      color: 'emerald',
      status: 'active',
      isQuickList: true,
      tags: [],
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    await db.shoppingItems.bulkPut([
      {
        id: 'si-1',
        listId: QUICK_LIST_ID,
        name: 'Toned Milk',
        quantity: 2,
        unit: 'L',
        category: 'Dairy',
        priority: 'urgent',
        checked: false,
        boughtAt: null,
        source: 'manual',
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'si-2',
        listId: QUICK_LIST_ID,
        name: 'Brown Bread',
        quantity: 1,
        unit: 'pack',
        category: 'Grocery',
        priority: 'normal',
        checked: false,
        boughtAt: null,
        source: 'manual',
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ]);

    await db.wardrobeItems.bulkPut([
      {
        id: 'wi-1',
        name: 'Oxford Blue Shirt',
        category: 'Shirt',
        colorName: 'Navy',
        colorHex: '#1E3A5F',
        season: 'All',
        occasions: ['Office'],
        careInstructions: { wash: 'Machine wash cold', dryClean: false, ironTemp: 'Medium', notes: '' },
        status: 'In use',
        wearCount: 5,
        lastWornAt: '2026-12-01T00:00:00.000Z',
        lastDryCleanedAt: null,
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'wi-2',
        name: 'White Linen Kurta',
        category: 'Kurta',
        colorName: 'White',
        colorHex: '#F8FAFC',
        season: 'Summer',
        occasions: ['Festive'],
        careInstructions: { wash: 'Hand wash', dryClean: false, ironTemp: 'Medium', notes: '' },
        status: 'In laundry',
        wearCount: 2,
        lastWornAt: '2026-12-05T00:00:00.000Z',
        lastDryCleanedAt: null,
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-05T00:00:00.000Z',
      },
    ]);

    await db.kitchenItems.bulkPut([
      {
        id: 'ki-1',
        type: 'consumable',
        name: 'Toor Dal',
        category: 'Grains and pulses',
        unit: 'kg',
        currentQuantity: 2,
        baselineQuantity: 2,
        minimumQuantity: 0.5,
        typicalPurchaseQuantity: 1,
        storageLocation: 'pantry',
        perishable: false,
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'ki-2',
        type: 'consumable',
        name: 'Mustard Oil',
        category: 'Oils and ghee',
        unit: 'L',
        currentQuantity: 0,
        baselineQuantity: 0,
        minimumQuantity: 0.5,
        typicalPurchaseQuantity: 1,
        storageLocation: 'cabinet',
        perishable: false,
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ]);

    await db.personalThings.put({
      id: 'pt-1',
      name: 'Sony WH-1000XM5',
      category: 'Gadgets',
      brand: 'Sony',
      currentLocation: 'Black backpack',
      condition: 'Good',
      status: 'Lent out',
      carryItem: true,
      serialSensitive: false,
      photoIds: [],
      maintenanceTasks: [],
      maintenanceLogs: [],
      tags: [],
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    await db.homeRooms.put({
      id: 'room-study',
      name: 'Study Room',
      type: 'study',
      order: 1,
      zones: [],
      tags: [],
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    await db.homeItems.put({
      id: 'hi-1',
      roomId: 'room-study',
      name: 'APC UPS 1100VA',
      category: 'Network and IT',
      quantity: 1,
      condition: 'Good',
      status: 'Needs repair',
      photoIds: [],
      tags: [],
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const summaries = await getAllModuleSummaries();
    expect(summaries['subscriptions']).toBe('2 active bills');
    expect(summaries['home-maintenance']).toBe('1 appliance');
    expect(summaries['document-vault']).toBe('Vault empty');
    expect(summaries['notes-vault']).toBe('1 note');
    expect(summaries['shopping']).toBe('2 to buy · 1 urgent');
    expect(summaries['wardrobe']).toBe('2 pieces · 1 laundry');
    expect(summaries['kitchen']).toBe('2 items · 1 needed');
    expect(summaries['personal-things']).toBe('1 item · 1 lent');
    expect(summaries['home-inventory']).toBe('1 item · 1 attention');
  });

  it('surfaces Needs Attention items for expiring warranties, urgent unchecked shopping items, low kitchen stock, and wardrobe care', async () => {
    const in20Days = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    await saveModuleData('home-maintenance', [
      { id: 'ac-1', name: 'Bedroom AC', category: 'HVAC', warrantyUntil: in20Days, lastServiced: '2026-12-01', intervalMonths: 12 },
    ]);
    await db.shoppingLists.put({
      id: QUICK_LIST_ID,
      name: 'Quick list',
      color: 'emerald',
      status: 'active',
      isQuickList: true,
      tags: [],
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    await db.shoppingItems.bulkPut([
      {
        id: 'sh-urgent',
        listId: QUICK_LIST_ID,
        name: 'Baby Paracetamol',
        quantity: 1,
        unit: 'pack',
        category: 'Medicine',
        priority: 'urgent',
        checked: false,
        boughtAt: null,
        source: 'manual',
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'sh-normal',
        listId: QUICK_LIST_ID,
        name: 'Biscuits',
        quantity: 2,
        unit: 'pack',
        category: 'Grocery',
        priority: 'normal',
        checked: false,
        boughtAt: null,
        source: 'manual',
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ]);
    const in3Days = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await db.kitchenItems.bulkPut([
      {
        id: 'ki-out',
        type: 'consumable',
        name: 'Basmati Rice',
        category: 'Grains and pulses',
        unit: 'kg',
        currentQuantity: 0,
        baselineQuantity: 0,
        minimumQuantity: 1,
        typicalPurchaseQuantity: 5,
        storageLocation: 'pantry',
        perishable: false,
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'ki-low',
        type: 'consumable',
        name: 'Haldi',
        category: 'Spices and masala',
        unit: 'g',
        currentQuantity: 50,
        baselineQuantity: 50,
        minimumQuantity: 100,
        typicalPurchaseQuantity: 200,
        storageLocation: 'shelf',
        perishable: false,
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'ki-exp',
        type: 'consumable',
        name: 'Curd',
        category: 'Dairy',
        unit: 'g',
        currentQuantity: 400,
        baselineQuantity: 400,
        minimumQuantity: 200,
        typicalPurchaseQuantity: 400,
        storageLocation: 'fridge',
        expiryDate: in3Days,
        perishable: true,
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ]);
    await db.wardrobeItems.put({
      id: 'wa-1',
      name: 'Navy Blazer',
      category: 'Formal',
      colorName: 'Navy',
      colorHex: '#1E3A5F',
      season: 'All',
      occasions: ['Office'],
      careInstructions: { wash: 'Dry clean only', dryClean: true, ironTemp: 'Low', notes: '' },
      status: 'Needs repair',
      statusNote: 'Button loose',
      wearCount: 2,
      lastWornAt: '2026-12-01T00:00:00.000Z',
      lastDryCleanedAt: null,
      tags: [],
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const yesterday = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await db.personalThings.put({
      id: 'pt-cam-1',
      name: 'Sony A7 IV',
      category: 'Hobby and sports',
      brand: 'Sony',
      warrantyExpiry: in20Days,
      currentLocation: 'Dry box',
      condition: 'Good',
      status: 'Lent out',
      carryItem: false,
      serialSensitive: false,
      photoIds: [],
      maintenanceTasks: [],
      maintenanceLogs: [],
      tags: [],
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    await db.personalThingLends.put({
      id: 'pt-lend-1',
      thingId: 'pt-cam-1',
      direction: 'lent-out',
      person: 'Rohan',
      date: '2026-11-20',
      expectedReturn: yesterday,
      returnedOn: null,
      tags: [],
      archived: false,
      createdAt: '2026-11-20T00:00:00.000Z',
      updatedAt: '2026-11-20T00:00:00.000Z',
    });

    await db.homeRooms.put({
      id: 'room-study',
      name: 'Study Room',
      type: 'study',
      order: 1,
      zones: [],
      tags: [],
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    await db.homeItems.put({
      id: 'hi-rtr-1',
      roomId: 'room-study',
      name: 'Core Router',
      category: 'Network and IT',
      warrantyExpiry: in20Days,
      quantity: 1,
      condition: 'Good',
      status: 'In use',
      photoIds: [],
      tags: [],
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    await db.homeMaintenanceTasks.put({
      id: 'hi-task-1',
      itemId: 'hi-rtr-1',
      title: 'Firmware check',
      intervalDays: 90,
      nextDue: yesterday,
      history: [],
      tags: [],
      archived: false,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });

    const alerts = await getNeedsAttentionItems();
    const ids = alerts.map((a) => a.moduleId);
    expect(ids).toContain('home-maintenance');
    expect(ids).toContain('shopping');
    expect(ids).toContain('kitchen');
    expect(ids).toContain('wardrobe');
    expect(ids).toContain('personal-things');
    expect(ids).toContain('home-inventory');
    expect(alerts.every((a) => a.route.includes('?'))).toBe(true);

    const hiAlerts = alerts.filter((a) => a.moduleId === 'home-inventory');
    expect(hiAlerts.some((a) => a.id === 'hi-maint-hi-task-1' && a.severity === 'high')).toBe(true);
    expect(hiAlerts.some((a) => a.id === 'hi-war-hi-rtr-1')).toBe(true);

    const ptAlerts = alerts.filter((a) => a.moduleId === 'personal-things');
    expect(ptAlerts.some((a) => a.id === 'pt-lend-pt-lend-1' && a.severity === 'high')).toBe(true);
    expect(ptAlerts.some((a) => a.id === 'pt-warranty-pt-cam-1')).toBe(true);

    const kitchenAlerts = alerts.filter((a) => a.moduleId === 'kitchen');
    expect(kitchenAlerts.some((a) => a.route === '/personal/kitchen?tab=needed&filter=Out')).toBe(true);
    expect(kitchenAlerts.some((a) => a.route === '/personal/kitchen?tab=needed&filter=Low')).toBe(true);
    expect(kitchenAlerts.some((a) => a.route === '/personal/kitchen?tab=needed&filter=Expiring')).toBe(true);

    const shoppingAlerts = alerts.filter((a) => a.moduleId === 'shopping');
    expect(shoppingAlerts).toHaveLength(1);
    expect(shoppingAlerts[0].title).toBe('Baby Paracetamol');
    expect(shoppingAlerts[0].severity).toBe('high');
  });

  it('tracks and returns up to 6 recent records across modules', async () => {
    for (let i = 1; i <= 8; i += 1) {
      await recordRecentRecord({
        moduleId: 'home-maintenance',
        recordId: `rec-${i}`,
        title: `Appliance ${i}`,
        route: `/personal/home-maintenance?record=rec-${i}`,
      });
    }
    const recent = await getRecentRecords(6);
    expect(recent).toHaveLength(6);
    expect(recent[0].recordId).toBe('rec-8');
  });
});
