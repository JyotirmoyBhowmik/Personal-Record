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

async function resetDb() {
  await db.moduleStates.clear();
  await db.settings.clear();
  await db.favorites.clear();
  await db.recents.clear();
  await db.vaultItems.clear();
}

describe('Module Registry & Live Summaries', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('registers all 27 existing modules first plus 6 planned slots with unique IDs and routes', () => {
    expect(EXISTING_MODULES).toHaveLength(27);
    expect(PLANNED_MODULES).toHaveLength(6);
    expect(MODULE_REGISTRY).toHaveLength(33);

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

  it('computes live async summaries from IndexedDB records', async () => {
    await saveModuleData('subscriptions', [
      { id: 's1', name: 'Netflix', amount: 649, cycle: 'Monthly', paymentMethod: 'UPI AutoPay', nextBillingDate: '2026-12-20' },
      { id: 's2', name: 'Spotify', amount: 119, cycle: 'Monthly', paymentMethod: 'UPI AutoPay', nextBillingDate: '2026-12-25' },
    ]);
    await saveModuleData('home-maintenance', [
      { id: 'h1', name: 'Daikin Split AC', category: 'HVAC', vendorName: 'CoolCare', warrantyUntil: '2027-01-10', lastServiced: '2026-09-01', intervalMonths: 6 },
    ]);

    const summaries = await getAllModuleSummaries();
    expect(summaries['subscriptions']).toBe('2 active bills');
    expect(summaries['home-maintenance']).toBe('1 appliance');
    expect(summaries['document-vault']).toBe('Vault empty');
  });

  it('surfaces Needs Attention items for expiring warranties, unchecked shopping, low kitchen stock, and wardrobe care', async () => {
    const in20Days = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    await saveModuleData('home-maintenance', [
      { id: 'ac-1', name: 'Bedroom AC', category: 'HVAC', warrantyUntil: in20Days, lastServiced: '2026-12-01', intervalMonths: 12 },
    ]);
    await saveModuleData('shopping', [
      { id: 'sh-1', name: 'Olive Oil', store: 'Blinkit', checked: false, archived: false },
    ]);
    await saveModuleData('kitchen', [
      { id: 'ki-1', name: 'Basmati Rice', quantity: 1, minQuantity: 2, archived: false },
    ]);
    await saveModuleData('wardrobe', [
      { id: 'wa-1', name: 'Navy Blazer', status: 'repair', archived: false },
    ]);

    const alerts = await getNeedsAttentionItems();
    const ids = alerts.map((a) => a.moduleId);
    expect(ids).toContain('home-maintenance');
    expect(ids).toContain('shopping');
    expect(ids).toContain('kitchen');
    expect(ids).toContain('wardrobe');
    expect(alerts.every((a) => a.route.includes('?record='))).toBe(true);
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
