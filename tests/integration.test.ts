import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, saveModuleData, setSetting, toggleFavoriteModule, recordModuleVisit } from '../src/lib/db';
import { encryptString } from '../src/lib/crypto';
import { sanitizeExternalUrl } from '../src/lib/sanitize';
import {
  EXISTING_MODULES,
  MODULE_GROUPS,
  MODULE_REGISTRY,
  PLANNED_MODULES,
  getModulesByGroup,
  getNeedsAttentionItems,
  getRecentRecords,
  recordRecentRecord,
} from '../src/core/moduleRegistry';
import { buildIndexedDocuments, createLiveSearchEngine } from '../src/core/search';
import {
  applyBackupImport,
  exportVersionedBackup,
  previewBackupImport,
} from '../src/core/backup';
import { createNoteEntry } from '../src/modules/notes-vault/storage';
import { addToShopping } from '../src/core/shoppingIntegration';
import { createKitchenItem, addKitchenItemsToShopping } from '../src/modules/kitchen/storage';
import {
  createWardrobeItem,
  createWardrobeWishlistItem,
  sendWardrobeWishToShopping,
} from '../src/modules/wardrobe/storage';
import {
  createLendRecord,
  createPersonalThing,
  createPersonalThingWishlistItem,
  sendPersonalThingWishToShopping,
} from '../src/modules/personal-things/storage';
import {
  createHomeItem,
  createHomeMaintenanceTask,
  createHomeWishlistItem,
  encryptNetworkSecureNote,
  ensureDefaultHomeRooms,
  sendHomeWishToShopping,
} from '../src/modules/home-inventory/storage';

async function wipeAllTables() {
  await Promise.all([
    db.moduleStates.clear(),
    db.settings.clear(),
    db.favorites.clear(),
    db.recents.clear(),
    db.vaultItems.clear(),
    db.notesEntries.clear(),
    db.shoppingLists.clear(),
    db.shoppingItems.clear(),
    db.shoppingCatalogue.clear(),
    db.shoppingTrips.clear(),
    db.shoppingWishlist.clear(),
    db.wardrobeItems.clear(),
    db.wardrobeOutfits.clear(),
    db.wardrobeWearLogs.clear(),
    db.wardrobeWishlist.clear(),
    db.wardrobePhotos.clear(),
    db.kitchenItems.clear(),
    db.kitchenLogs.clear(),
    db.kitchenLpgEntries.clear(),
    db.kitchenRecipes.clear(),
    db.personalThings.clear(),
    db.personalThingLends.clear(),
    db.personalThingChecklists.clear(),
    db.personalThingWishlist.clear(),
    db.personalThingAttachments.clear(),
    db.homeRooms.clear(),
    db.homeItems.clear(),
    db.homeMaintenanceTasks.clear(),
    db.homeMoveLogs.clear(),
    db.homeWishlists.clear(),
    db.homeAttachments.clear(),
  ]);
}

function isoDateDaysFromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

beforeEach(async () => {
  await wipeAllTables();
});

describe('Final Integration Pass — Cross-Module Coverage', () => {
  it('registers all 33 legacy entries plus restructured canonical entries across home groups, global search, command palette, and recent records', async () => {
    expect(EXISTING_MODULES).toHaveLength(33);
    expect(PLANNED_MODULES).toHaveLength(0);
    expect(MODULE_REGISTRY.length).toBeGreaterThanOrEqual(50);

    // Every legacy-grouped module still appears in at least one group cleanly
    const groupedIds = MODULE_GROUPS.flatMap((g) => getModulesByGroup(g.id).map((m) => m.id));
    expect(new Set(groupedIds).size).toBe(MODULE_REGISTRY.length);

    // Every registered module appears in global search and command palette index
    const docs = buildIndexedDocuments({ moduleStates: [], vaultItems: [] });
    const indexedModuleIds = new Set(docs.filter((d) => d.kind === 'module').map((d) => d.moduleId));
    for (const mod of MODULE_REGISTRY) {
      expect(indexedModuleIds.has(mod.id)).toBe(true);
    }

    // Recent records captures entries across modules
    await recordRecentRecord({
      moduleId: 'home-inventory',
      recordId: 'demo-router',
      title: 'Core Fiber Router',
      subtitle: 'Study Room · Network and IT',
      route: '/personal/home-inventory?record=demo-router',
    });
    const recents = await getRecentRecords(6);
    expect(recents.some((r) => r.moduleId === 'home-inventory' && r.recordId === 'demo-router')).toBe(true);
  });

  it('addToShopping() works from Kitchen, Wardrobe, Personal Things, and Home Inventory without creating duplicates', async () => {
    // 1. Kitchen low-stock push (twice -> second run skipped, zero duplicates)
    const atta = await createKitchenItem({
      name: 'Chakki Atta',
      type: 'consumable',
      category: 'Flour and bakery',
      unit: 'kg',
      currentQuantity: 0,
      minimumQuantity: 2,
      typicalPurchaseQuantity: 5,
      storageLocation: 'pantry',
      perishable: false,
      tags: ['staple'],
    });
    const k1 = await addKitchenItemsToShopping([atta]);
    const k2 = await addKitchenItemsToShopping([atta]);
    expect(k1.added).toEqual(['Chakki Atta']);
    expect(k2.added).toEqual([]);
    expect(k2.skipped).toEqual(['Chakki Atta']);

    // 2. Wardrobe wishlist push (twice -> merges without duplicate rows)
    const wWish = await createWardrobeWishlistItem({
      name: 'Linen Kurta',
      category: 'Kurta',
      colorName: 'Ivory',
      targetPrice: 1800,
      tags: ['festive'],
    });
    const w1 = await sendWardrobeWishToShopping(wWish.id);
    const w2 = await sendWardrobeWishToShopping(wWish.id);
    expect(w1.duplicateMerged).toBe(false);
    expect(w2.duplicateMerged).toBe(true);

    // 3. Personal Things wishlist push (twice -> merges without duplicate rows)
    const ptWish = await createPersonalThingWishlistItem({
      name: 'GaN 100W Charger',
      category: 'Gadgets',
      targetPrice: 3200,
      tags: ['edc'],
    });
    const pt1 = await sendPersonalThingWishToShopping(ptWish.id);
    const pt2 = await sendPersonalThingWishToShopping(ptWish.id);
    expect(pt1.duplicateMerged).toBe(false);
    expect(pt2.duplicateMerged).toBe(true);

    // 4. Home Inventory needed item push (twice -> merges without duplicate rows)
    const rooms = await ensureDefaultHomeRooms();
    const study = rooms.find((r) => r.type === 'study')!;
    const hWish = await createHomeWishlistItem({
      roomId: study.id,
      name: 'Cat6A Patch Cables',
      category: 'Network and IT',
      estimatedPrice: 950,
      tags: ['lab'],
    });
    const h1 = await sendHomeWishToShopping(hWish.id);
    const h2 = await sendHomeWishToShopping(hWish.id);
    expect(h1.duplicateMerged).toBe(false);
    expect(h2.duplicateMerged).toBe(true);

    // 5. Direct wishlist mode deduplication
    const dw1 = await addToShopping({
      name: 'UPS Replacement Battery',
      source: 'home-wishlist',
      toWishlist: true,
      targetPrice: 2400,
    });
    const dw2 = await addToShopping({
      name: 'UPS Replacement Battery',
      source: 'home-wishlist',
      toWishlist: true,
      targetPrice: 2200,
    });
    expect(dw1.duplicateMerged).toBe(false);
    expect(dw2.duplicateMerged).toBe(true);

    const activeShoppingItems = (await db.shoppingItems.toArray()).filter((i) => !i.archived && !i.checked);
    expect(activeShoppingItems).toHaveLength(4);
    expect(new Set(activeShoppingItems.map((i) => i.name.toLowerCase())).size).toBe(4);

    const activeWishlistItems = (await db.shoppingWishlist.toArray()).filter((w) => !w.archived);
    expect(activeWishlistItems).toHaveLength(1);
  });

  it('Needs Attention aggregates alerts from Shopping, Kitchen, Wardrobe, Personal Things, and Home Inventory sorted by urgency', async () => {
    // Shopping urgent item
    await addToShopping({
      name: 'Drinking Water Can',
      quantity: 2,
      unit: 'pcs',
      priority: 'urgent',
      source: 'manual',
    });

    // Kitchen out-of-stock item
    await createKitchenItem({
      name: 'Basmati Rice',
      type: 'consumable',
      category: 'Grains and pulses',
      unit: 'kg',
      currentQuantity: 0,
      minimumQuantity: 2,
      typicalPurchaseQuantity: 5,
      storageLocation: 'pantry',
      perishable: false,
      tags: [],
    });

    // Wardrobe item needing repair
    await createWardrobeItem({
      name: 'Navy Blazer',
      category: 'Jacket',
      colorName: 'Navy',
      colorHex: '#1e3a8a',
      season: 'Winter',
      status: 'Needs repair',
      location: 'Almirah 1',
      occasions: ['Office'],
      tags: [],
    });

    // Personal Things overdue lend
    const thing = await createPersonalThing({
      name: 'Fluke Multimeter',
      category: 'Tools',
      currentLocation: 'Tool Case',
      status: 'Lent out',
      tags: [],
    });
    await createLendRecord({
      thingId: thing.id,
      direction: 'lent-out',
      person: 'Rohan',
      date: isoDateDaysFromNow(-14),
      expectedReturn: isoDateDaysFromNow(-3),
    });

    // Home Inventory overdue maintenance task
    const rooms = await ensureDefaultHomeRooms();
    const study = rooms.find((r) => r.type === 'study')!;
    const router = await createHomeItem({
      roomId: study.id,
      name: 'Edge Firewall',
      category: 'Network and IT',
      quantity: 1,
      condition: 'Good',
      status: 'In use',
      tags: [],
      itDetails: { deviceType: 'Router' },
    });
    await createHomeMaintenanceTask({
      itemId: router.id,
      title: 'Firmware security patch check',
      intervalDays: 90,
      nextDue: isoDateDaysFromNow(-2),
      tags: [],
    });

    const alerts = await getNeedsAttentionItems();
    const modules = new Set(alerts.map((a) => a.moduleId));

    expect(modules.has('shopping')).toBe(true);
    expect(modules.has('kitchen')).toBe(true);
    expect(modules.has('wardrobe')).toBe(true);
    expect(modules.has('personal-things')).toBe(true);
    expect(modules.has('home-inventory')).toBe(true);

    // Strictly ordered: high (0) <= medium (1) <= info (2)
    const weight = { high: 0, medium: 1, info: 2 } as const;
    for (let i = 1; i < alerts.length; i++) {
      expect(weight[alerts[i - 1].severity]).toBeLessThanOrEqual(weight[alerts[i].severity]);
    }
  });

  it('performs full export -> wipe -> import round-trip with exact equality across all modules and encrypted records', async () => {
    const NOTE_SECRET = 'X9Q7Z9988776';
    const VAULT_SECRET = 'H8K4W99441122';
    const SERIAL_SECRET = 'M5V2S44339911';
    const ROUTER_SECRET = 'R6P9N88776655';
    const PASS = 'vault-pass-2026';

    // Seed core & legacy module state
    await saveModuleData('subscriptions', [
      { id: 'sub-1', name: 'Fiber Broadband', amount: 1178, cycle: 'Monthly', nextBillingDate: isoDateDaysFromNow(5) },
    ]);
    await setSetting('theme', 'dark');
    await toggleFavoriteModule('notes-vault');
    await recordModuleVisit('home-inventory');

    // Seed Document Vault encrypted item
    const vaultEnv = await encryptString(JSON.stringify({ docNo: VAULT_SECRET }), PASS);
    await db.vaultItems.put({
      id: 'v-1',
      title: 'Health Insurance Policy',
      category: 'Insurance',
      expiryDate: isoDateDaysFromNow(25),
      reminderDays: 30,
      envelope: vaultEnv,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    });

    // Seed Notes Vault encrypted sensitive number
    await createNoteEntry(
      {
        type: 'number',
        title: 'Indian Passport',
        body: '',
        category: 'Identity',
        colorLabel: 'none',
        pinned: false,
        tags: ['travel'],
        sensitive: true,
        numberData: {
          label: 'Passport No',
          value: NOTE_SECRET,
          category: 'Identity',
          notes: 'Issued Kolkata',
        },
      },
      PASS,
    );

    // Seed Shopping, Wardrobe, Kitchen, Personal Things (encrypted serial), Home Inventory (encrypted secure note)
    await addToShopping({ name: 'Toor Dal', quantity: 2, unit: 'kg', category: 'Grocery', source: 'manual' });
    await createWardrobeItem({
      name: 'White Oxford Shirt',
      category: 'Shirt',
      colorName: 'White',
      colorHex: '#ffffff',
      season: 'All',
      status: 'In use',
      location: 'Almirah 1',
      occasions: ['Office'],
      tags: ['work'],
    });
    await createKitchenItem({
      name: 'Mustard Oil',
      type: 'consumable',
      category: 'Oils and ghee',
      unit: 'L',
      currentQuantity: 1,
      minimumQuantity: 1,
      typicalPurchaseQuantity: 2,
      storageLocation: 'pantry',
      perishable: false,
      tags: ['cooking'],
    });
    await createPersonalThing(
      {
        name: 'MacBook Pro 14',
        category: 'Gadgets',
        currentLocation: 'Everyday Backpack',
        serialNumber: SERIAL_SECRET,
        serialSensitive: true,
        carryItem: true,
        tags: ['work'],
      },
      { passphrase: PASS },
    );
    const rooms = await ensureDefaultHomeRooms();
    const study = rooms.find((r) => r.type === 'study')!;
    const encryptedSecureNote = await encryptNetworkSecureNote(ROUTER_SECRET, PASS);
    await createHomeItem({
      roomId: study.id,
      name: 'MikroTik RB5009',
      category: 'Network and IT',
      quantity: 1,
      condition: 'Good',
      status: 'In use',
      tags: ['core'],
      itDetails: {
        deviceType: 'Router',
        network: {
          lanIp: '192.168.10.1',
          role: 'Core Router',
          portMap: [],
          encryptedSecureNote,
        },
      },
    });

    // Capture full pre-export snapshot across all JSON-backed Dexie tables
    const snapshotDb = async () => ({
      moduleStates: await db.moduleStates.toArray(),
      settings: await db.settings.toArray(),
      favorites: await db.favorites.toArray(),
      recents: await db.recents.toArray(),
      vaultItems: await db.vaultItems.toArray(),
      notesEntries: await db.notesEntries.toArray(),
      shoppingLists: await db.shoppingLists.toArray(),
      shoppingItems: await db.shoppingItems.toArray(),
      shoppingCatalogue: await db.shoppingCatalogue.toArray(),
      shoppingTrips: await db.shoppingTrips.toArray(),
      shoppingWishlist: await db.shoppingWishlist.toArray(),
      wardrobeItems: await db.wardrobeItems.toArray(),
      wardrobeOutfits: await db.wardrobeOutfits.toArray(),
      wardrobeWearLogs: await db.wardrobeWearLogs.toArray(),
      wardrobeWishlist: await db.wardrobeWishlist.toArray(),
      kitchenItems: await db.kitchenItems.toArray(),
      kitchenLogs: await db.kitchenLogs.toArray(),
      kitchenLpgEntries: await db.kitchenLpgEntries.toArray(),
      kitchenRecipes: await db.kitchenRecipes.toArray(),
      personalThings: await db.personalThings.toArray(),
      personalThingLends: await db.personalThingLends.toArray(),
      personalThingChecklists: await db.personalThingChecklists.toArray(),
      personalThingWishlist: await db.personalThingWishlist.toArray(),
      homeRooms: await db.homeRooms.toArray(),
      homeItems: await db.homeItems.toArray(),
      homeMaintenanceTasks: await db.homeMaintenanceTasks.toArray(),
      homeMoveLogs: await db.homeMoveLogs.toArray(),
      homeWishlists: await db.homeWishlists.toArray(),
    });

    const before = await snapshotDb();

    // Verify encrypted secrets NEVER exist in plaintext in IndexedDB, plain export is blocked, and search index stays clean
    await expect(exportVersionedBackup()).rejects.toThrow(/passphrase/i);
    const encryptedExport = await exportVersionedBackup('backup-outer-pass-2026');
    const serializedDb = JSON.stringify(before);

    for (const secret of [NOTE_SECRET, VAULT_SECRET, SERIAL_SECRET, ROUTER_SECRET]) {
      expect(serializedDb).not.toContain(secret);
      expect(encryptedExport).not.toContain(secret);
    }

    const searchEngine = await createLiveSearchEngine();
    for (const secret of [NOTE_SECRET, VAULT_SECRET, SERIAL_SECRET, ROUTER_SECRET]) {
      expect(searchEngine.search(secret).totalHits).toBe(0);
    }
    // Non-sensitive titles remain searchable
    expect(searchEngine.search('MikroTik').totalHits).toBeGreaterThan(0);
    expect(searchEngine.search('MacBook').totalHits).toBeGreaterThan(0);

    // Wipe ALL IndexedDB tables and restore from encrypted export
    await wipeAllTables();
    expect(await db.homeItems.count()).toBe(0);
    expect(await db.notesEntries.count()).toBe(0);

    const preview = await previewBackupImport(encryptedExport, 'backup-outer-pass-2026');
    expect(preview.encrypted).toBe(true);
    expect(preview.totals.added).toBeGreaterThan(0);

    await applyBackupImport(preview, 'merge');
    const after = await snapshotDb();

    // Favorites & recents normalize old module IDs to canonical STEP 3 IDs (`notes-vault` -> `vault`, `home-inventory` -> `assets-items`)
    expect(after.favorites.map((f) => f.moduleId)).toEqual(['vault']);
    expect(after.recents.map((r) => r.moduleId)).toEqual(['assets-items']);

    // Deep equality check across every single data table!
    const stripUndef = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
    expect(stripUndef({ ...after, favorites: [], recents: [] })).toEqual(
      stripUndef({ ...before, favorites: [], recents: [] }),
    );
  });
});

describe('Security Invariants — External URL Sanitization', () => {
  it('allows only http and https URLs and blocks executable schemes', () => {
    expect(sanitizeExternalUrl('https://personal.jyotirmoyb.com/docs?q=1')).toBe(
      'https://personal.jyotirmoyb.com/docs?q=1',
    );
    expect(sanitizeExternalUrl('http://192.168.1.1/admin')).toBe('http://192.168.1.1/admin');

    expect(sanitizeExternalUrl('javascript:alert(1)')).toBeUndefined();
    expect(sanitizeExternalUrl('JAVASCRIPT:alert(document.cookie)')).toBeUndefined();
    expect(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(sanitizeExternalUrl('vbscript:msgbox(1)')).toBeUndefined();
    expect(sanitizeExternalUrl('file:///etc/passwd')).toBeUndefined();
    expect(sanitizeExternalUrl('https://example.com\njavascript:alert(1)')).toBeUndefined();
    expect(sanitizeExternalUrl('')).toBeUndefined();
  });
});
