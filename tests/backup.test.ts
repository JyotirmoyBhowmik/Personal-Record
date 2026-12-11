import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, saveModuleData, setSetting } from '../src/lib/db';
import {
  BACKUP_SCHEMA_VERSION,
  applyBackupImport,
  exportVersionedBackup,
  previewBackupImport,
} from '../src/core/backup';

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

describe('Versioned Backup Export & Non-Destructive Import Preview', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('blocks plain JSON export when vault items exist and exports schemaVersion 2 encrypted payload', async () => {
    await saveModuleData('subscriptions', [{ id: '1', name: 'Netflix', amount: 649 }]);
    await setSetting('theme', 'dark');
    await db.vaultItems.put({
      id: 'v-1',
      title: 'Passport',
      category: 'Passport',
      expiryDate: '2027-01-15',
      reminderDays: 60,
      envelope: {
        v: 1,
        alg: 'AES-256-GCM',
        kdf: 'PBKDF2-SHA256',
        iter: 210000,
        salt: 'c2FsdA==',
        iv: 'aXY=',
        ciphertext: 'Y2lwaGVy',
      },
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    await expect(exportVersionedBackup()).rejects.toThrow(/passphrase/i);

    const raw = await exportVersionedBackup('vault-export-passphrase');
    const parsed = JSON.parse(raw);

    expect(parsed.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(parsed.encrypted).toBe(true);
    expect(parsed.envelope?.alg).toBe('AES-256-GCM');
    expect(raw).not.toContain('Netflix');

    await db.vaultItems.clear();
    const preview = await previewBackupImport(raw, 'vault-export-passphrase');
    expect(preview.encrypted).toBe(true);
    expect(preview.vaultItems).toHaveLength(1);
    expect(preview.vaultItems[0].status).toBe('added');
  });

  it('encrypts and decrypts backups with AES-256-GCM passphrase', async () => {
    await saveModuleData('tax-tds', { basicSalary: 1200000 });
    const encryptedRaw = await exportVersionedBackup('super-secret-pass');
    expect(encryptedRaw).not.toContain('1200000');

    await expect(previewBackupImport(encryptedRaw)).rejects.toThrow(/encrypted/i);
    await expect(previewBackupImport(encryptedRaw, 'wrong-pass')).rejects.toThrow(/decrypt/i);

    const preview = await previewBackupImport(encryptedRaw, 'super-secret-pass');
    expect(preview.encrypted).toBe(true);
    expect(preview.modules).toHaveLength(1);
  });

  it('previews added, updated, and skipped items WITHOUT modifying local IndexedDB', async () => {
    // Seed non-sensitive backup source
    await saveModuleData('subscriptions', [{ id: '1', name: 'Netflix', amount: 649 }]);
    await saveModuleData('kitchen', [{ id: 'a1', name: 'Basmati Rice' }]);
    await saveModuleData('expense-splitter', [{ id: 'exp1', title: 'Goa Trip' }]);
    const backupJson = await exportVersionedBackup();

    // Mutate local state so we have:
    // - subscriptions: identical -> skipped
    // - kitchen: different -> updated
    // - expense-splitter: missing locally -> added
    await db.moduleStates.delete('expense-splitter');
    await saveModuleData('kitchen', [{ id: 'a1', name: 'Basmati Rice (Local Edit)' }]);

    const preview = await previewBackupImport(backupJson);

    const byId = Object.fromEntries(preview.modules.map((m) => [m.id, m.status]));
    expect(byId['subscriptions']).toBe('skipped');
    expect(byId['kitchen']).toBe('updated');
    expect(byId['expense-splitter']).toBe('added');

    // Confirm preview did NOT overwrite local data silently
    const localKitchen = await db.moduleStates.get('kitchen');
    expect((localKitchen?.data as Array<{ name: string }>)[0].name).toBe('Basmati Rice (Local Edit)');
    expect(await db.moduleStates.get('expense-splitter')).toBeUndefined();
  });

  it('respects add-only vs merge strategies on confirmed import and blocks plain JSON for investments', async () => {
    await saveModuleData('kitchen', [{ id: 'a1', name: 'From Backup' }]);
    await saveModuleData('expense-splitter', [{ id: 'exp1', title: 'Rent Split' }]);
    const backupJson = await exportVersionedBackup();

    await db.moduleStates.delete('expense-splitter');
    await saveModuleData('kitchen', [{ id: 'a1', name: 'Keep Local' }]);

    const preview = await previewBackupImport(backupJson);

    // 1. Add-only strategy must add expense-splitter and preserve local kitchen
    const addOnlyRes = await applyBackupImport(preview, 'add-only');
    expect(addOnlyRes.added).toBeGreaterThanOrEqual(1);
    expect(addOnlyRes.updated).toBe(0);
    expect(await db.moduleStates.get('expense-splitter')).toBeDefined();
    expect(((await db.moduleStates.get('kitchen'))?.data as Array<{ name: string }>)[0].name).toBe('Keep Local');

    // Sensitive Level 2 investments require passphrase encryption on export
    await saveModuleData('fd-sip-ladder', [{ id: 'fd1', institution: 'HDFC' }]);
    await expect(exportVersionedBackup()).rejects.toThrow(/passphrase/i);

    // 2. Merge strategy updates changed datasets explicitly
    const preview2 = await previewBackupImport(backupJson);
    const mergeRes = await applyBackupImport(preview2, 'merge');
    expect(mergeRes.updated).toBeGreaterThanOrEqual(1);
    expect(((await db.moduleStates.get('kitchen'))?.data as Array<{ name: string }>)[0].name).toBe('From Backup');
  });

  it('includes Notes Vault entries in global backup keeping sensitive fields encrypted', async () => {
    await db.notesEntries.put({
      id: 'nv-1',
      type: 'number',
      title: 'Bank Locker Code',
      body: '',
      tags: ['bank'],
      category: 'Finance',
      colorLabel: 'rose',
      pinned: true,
      sensitive: true,
      numberData: { label: 'Bank Locker Code', value: '', category: 'Finance', notes: '' },
      encryptedPayload: {
        v: 1,
        alg: 'AES-256-GCM',
        kdf: 'PBKDF2-SHA256',
        iter: 310000,
        salt: 'c2FsdA==',
        iv: 'aXY=',
        ciphertext: 'ZW5jcnlwdGVkLWxvY2tlcg==',
      },
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      archived: false,
      deletedAt: null,
    });

    await expect(exportVersionedBackup()).rejects.toThrow(/passphrase/i);
    const raw = await exportVersionedBackup('notes-backup-pass');
    const parsed = JSON.parse(raw);
    expect(parsed.encrypted).toBe(true);
    expect(raw).not.toContain('ZW5jcnlwdGVkLWxvY2tlcg==');

    await db.notesEntries.clear();
    const preview = await previewBackupImport(raw, 'notes-backup-pass');
    expect(preview.notesEntries).toHaveLength(1);
    expect(preview.notesEntries[0].status).toBe('added');

    const imported = await applyBackupImport(preview, 'merge');
    expect(imported.added).toBeGreaterThanOrEqual(1);
    const restored = await db.notesEntries.get('nv-1');
    expect(restored?.encryptedPayload?.ciphertext).toBe('ZW5jcnlwdGVkLWxvY2tlcg==');
  });

  it('includes Shopping lists, items, catalogue, trips, and wishlist in global backup and restore', async () => {
    const now = '2026-12-01T10:00:00.000Z';
    await db.shoppingLists.put({
      id: 'quick-list',
      name: 'Quick list',
      color: 'emerald',
      status: 'active',
      isQuickList: true,
      tags: [],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.shoppingItems.put({
      id: 'shop-item-1',
      listId: 'quick-list',
      name: 'Olive Oil',
      quantity: 1,
      unit: 'L',
      category: 'Grocery',
      estimatedPrice: 850,
      priority: 'urgent',
      checked: false,
      boughtAt: null,
      source: 'manual',
      tags: [],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.shoppingCatalogue.put({
      id: 'cat-1',
      name: 'Olive Oil',
      nameKey: 'olive oil',
      usualUnit: 'L',
      category: 'Grocery',
      lastPrice: 850,
      timesBought: 3,
      priceHistory: [{ date: now, price: 850 }],
      createdAt: now,
      updatedAt: now,
    });
    await db.shoppingTrips.put({
      id: 'trip-1',
      listId: 'quick-list',
      listName: 'Quick list',
      estimatedTotal: 850,
      actualTotal: 840,
      itemCount: 1,
      completedAt: now,
      items: [
        {
          name: 'Olive Oil',
          category: 'Grocery',
          quantity: 1,
          unit: 'L',
          estimatedPrice: 850,
          actualPrice: 840,
          lineTotal: 840,
        },
      ],
    });
    await db.shoppingWishlist.put({
      id: 'wish-1',
      name: 'Cast Iron Pan',
      category: 'Household',
      targetPrice: 1800,
      source: 'home-wishlist',
      priceHistory: [{ date: now, price: 2100 }],
      tags: [],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });

    const raw = await exportVersionedBackup();
    const parsed = JSON.parse(raw);
    expect(parsed.payload.shoppingLists).toHaveLength(1);
    expect(parsed.payload.shoppingItems).toHaveLength(1);
    expect(parsed.payload.shoppingCatalogue).toHaveLength(1);
    expect(parsed.payload.shoppingTrips).toHaveLength(1);
    expect(parsed.payload.shoppingWishlist).toHaveLength(1);

    await resetDb();
    const preview = await previewBackupImport(raw);
    expect(preview.shoppingRecords).toHaveLength(5);
    expect(preview.shoppingRecords.every((r) => r.status === 'added')).toBe(true);

    const res = await applyBackupImport(preview, 'merge');
    expect(res.added).toBeGreaterThanOrEqual(5);
    expect((await db.shoppingItems.get('shop-item-1'))?.name).toBe('Olive Oil');
    expect((await db.shoppingWishlist.get('wish-1'))?.name).toBe('Cast Iron Pan');
  });

  it('includes Wardrobe items, outfits, wear logs, and wishlist in global backup and restore', async () => {
    const now = '2026-12-05T10:00:00.000Z';
    await db.wardrobeItems.put({
      id: 'w-item-1',
      name: 'Indigo Linen Shirt',
      category: 'Shirt',
      colorName: 'Indigo',
      colorHex: '#3730A3',
      brand: 'Fabindia',
      season: 'Summer',
      occasions: ['Casual', 'Office'],
      purchasePrice: 2190,
      careInstructions: { wash: 'Hand wash cold', dryClean: false, ironTemp: 'Medium', notes: '' },
      status: 'In use',
      location: 'Almirah 1 · Shelf 2',
      wearCount: 4,
      lastWornAt: now,
      lastDryCleanedAt: null,
      tags: ['linen'],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.wardrobeOutfits.put({
      id: 'w-outfit-1',
      name: 'Summer Office',
      items: ['w-item-1'],
      occasion: 'Office',
      season: 'Summer',
      wearCount: 2,
      lastWornAt: now,
      tags: [],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.wardrobeWearLogs.put({
      id: 'w-log-1',
      itemId: 'w-item-1',
      date: now,
      createdAt: now,
    });
    await db.wardrobeWishlist.put({
      id: 'w-wish-1',
      name: 'Tan Loafers',
      category: 'Footwear',
      targetPrice: 4200,
      tags: [],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });

    const raw = await exportVersionedBackup();
    const parsed = JSON.parse(raw);
    expect(parsed.payload.wardrobeItems).toHaveLength(1);
    expect(parsed.payload.wardrobeOutfits).toHaveLength(1);
    expect(parsed.payload.wardrobeWearLogs).toHaveLength(1);
    expect(parsed.payload.wardrobeWishlist).toHaveLength(1);

    await resetDb();
    const preview = await previewBackupImport(raw);
    expect(preview.wardrobeRecords).toHaveLength(4);
    expect(preview.wardrobeRecords.every((r) => r.status === 'added')).toBe(true);

    const res = await applyBackupImport(preview, 'merge');
    expect(res.added).toBeGreaterThanOrEqual(4);
    expect((await db.wardrobeItems.get('w-item-1'))?.brand).toBe('Fabindia');
    expect((await db.wardrobeOutfits.get('w-outfit-1'))?.name).toBe('Summer Office');
  });

  it('includes Kitchen items, logs, LPG entries, and recipes in global backup and restore', async () => {
    const now = '2026-12-08T09:00:00.000Z';
    await db.kitchenItems.put({
      id: 'k-item-1',
      type: 'consumable',
      name: 'Desi Ghee',
      category: 'Oils and ghee',
      unit: 'ml',
      currentQuantity: 500,
      baselineQuantity: 500,
      minimumQuantity: 100,
      typicalPurchaseQuantity: 500,
      storageLocation: 'cabinet',
      brand: 'Amul',
      lastPrice: 360,
      perishable: false,
      tags: ['staple'],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.kitchenLogs.put({
      id: 'k-log-1',
      itemId: 'k-item-1',
      change: 500,
      reason: 'purchased',
      date: now,
      price: 360,
    });
    await db.kitchenLpgEntries.put({
      id: 'k-lpg-1',
      changedDate: '2026-11-20',
      price: 903,
      provider: 'Indane',
      cylinderWeightKg: 14.2,
      tags: [],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.kitchenRecipes.put({
      id: 'k-rec-1',
      name: 'Dal Tadka',
      servings: 3,
      ingredients: [{ name: 'Desi Ghee', quantity: 20, unit: 'ml' }],
      tags: [],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });

    const raw = await exportVersionedBackup();
    const parsed = JSON.parse(raw);
    expect(parsed.payload.kitchenItems).toHaveLength(1);
    expect(parsed.payload.kitchenLogs).toHaveLength(1);
    expect(parsed.payload.kitchenLpgEntries).toHaveLength(1);
    expect(parsed.payload.kitchenRecipes).toHaveLength(1);

    await resetDb();
    const preview = await previewBackupImport(raw);
    expect(preview.kitchenRecords).toHaveLength(4);
    expect(preview.kitchenRecords.every((r) => r.status === 'added')).toBe(true);

    const res = await applyBackupImport(preview, 'merge');
    expect(res.added).toBeGreaterThanOrEqual(4);
    expect((await db.kitchenItems.get('k-item-1'))?.brand).toBe('Amul');
    expect((await db.kitchenLpgEntries.get('k-lpg-1'))?.provider).toBe('Indane');
    expect((await db.kitchenRecipes.get('k-rec-1'))?.name).toBe('Dal Tadka');
  });

  it('includes Personal Things, lends, checklists, and wishlist in global backup keeping encrypted serials intact', async () => {
    const now = '2026-12-09T09:00:00.000Z';
    await db.personalThings.put({
      id: 'pt-item-1',
      name: 'Garmin Fenix 7',
      category: 'Jewellery and watches',
      brand: 'Garmin',
      purchasePrice: 68990,
      warrantyExpiry: '2027-06-01',
      currentLocation: 'Bedside tray',
      condition: 'Good',
      status: 'In use',
      carryItem: true,
      serialSensitive: true,
      encryptedSerial: {
        v: 1,
        alg: 'AES-256-GCM',
        kdf: 'PBKDF2-SHA256',
        iter: 310000,
        salt: 'c2FsdA==',
        iv: 'aXY=',
        ciphertext: 'Z2FybWluLXNlY3JldA==',
      },
      photoIds: [],
      maintenanceTasks: [],
      maintenanceLogs: [],
      tags: ['edc'],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.personalThingLends.put({
      id: 'pt-lend-1',
      thingId: 'pt-item-1',
      direction: 'lent-out',
      person: 'Kabir',
      date: '2026-12-02',
      expectedReturn: '2026-12-12',
      returnedOn: null,
      tags: [],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.personalThingChecklists.put({
      id: 'pt-chk-1',
      name: 'Office bag',
      items: [{ id: 'ci-1', kind: 'thing', thingId: 'pt-item-1', label: 'Garmin Fenix 7', checked: false }],
      tags: ['office'],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.personalThingWishlist.put({
      id: 'pt-wish-1',
      name: 'Peak Design Tech Pouch',
      category: 'Bags',
      targetPrice: 5500,
      tags: ['travel'],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });

    const raw = await exportVersionedBackup();
    const parsed = JSON.parse(raw);
    expect(parsed.payload.personalThings).toHaveLength(1);
    expect(parsed.payload.personalThings[0].encryptedSerial.ciphertext).toBe('Z2FybWluLXNlY3JldA==');
    expect(parsed.payload.personalThingLends).toHaveLength(1);
    expect(parsed.payload.personalThingChecklists).toHaveLength(1);
    expect(parsed.payload.personalThingWishlist).toHaveLength(1);

    await resetDb();
    const preview = await previewBackupImport(raw);
    expect(preview.personalThingsRecords).toHaveLength(4);
    expect(preview.personalThingsRecords.every((r) => r.status === 'added')).toBe(true);

    const res = await applyBackupImport(preview, 'merge');
    expect(res.added).toBeGreaterThanOrEqual(4);
    const restored = await db.personalThings.get('pt-item-1');
    expect(restored?.brand).toBe('Garmin');
    expect(restored?.encryptedSerial?.ciphertext).toBe('Z2FybWluLXNlY3JldA==');
    expect((await db.personalThingLends.get('pt-lend-1'))?.person).toBe('Kabir');
    expect((await db.personalThingChecklists.get('pt-chk-1'))?.name).toBe('Office bag');
    expect((await db.personalThingWishlist.get('pt-wish-1'))?.name).toBe('Peak Design Tech Pouch');
  });

  it('includes Home Inventory rooms, items, maintenance tasks, move logs, and wishlists preserving encrypted secure notes', async () => {
    const now = '2026-12-09T10:00:00.000Z';
    await db.homeRooms.put({
      id: 'hi-room-1',
      name: 'Study Room',
      type: 'study',
      order: 1,
      zones: [{ id: 'z1', name: 'Wall Rack' }],
      tags: [],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.homeItems.put({
      id: 'hi-item-1',
      roomId: 'hi-room-1',
      zoneId: 'z1',
      name: 'MikroTik RB5009',
      category: 'Network and IT',
      brand: 'MikroTik',
      quantity: 1,
      purchasePrice: 22500,
      condition: 'New',
      status: 'In use',
      photoIds: [],
      itDetails: {
        deviceType: 'Router',
        estimatedWatts: 20,
        network: {
          lanIp: '192.168.88.1',
          encryptedSecureNote: {
            v: 1,
            alg: 'AES-256-GCM',
            kdf: 'PBKDF2-SHA256',
            iter: 310000,
            salt: 'c2FsdA==',
            iv: 'aXY=',
            ciphertext: 'bWlrcm90aWstc2VjcmV0',
          },
          portMap: [],
        },
      },
      tags: ['router'],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.homeMaintenanceTasks.put({
      id: 'hi-task-1',
      itemId: 'hi-item-1',
      title: 'Firmware check',
      intervalDays: 90,
      nextDue: '2027-03-01',
      history: [],
      tags: [],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.homeMoveLogs.put({
      id: 'hi-move-1',
      itemId: 'hi-item-1',
      itemName: 'MikroTik RB5009',
      fromRoomId: 'room-drawing',
      fromRoomName: 'Drawing Room',
      toRoomId: 'hi-room-1',
      toRoomName: 'Study Room',
      movedAt: now,
    });
    await db.homeWishlists.put({
      id: 'hi-wish-1',
      roomId: 'hi-room-1',
      name: '1U Brush Cable Panel',
      category: 'Network and IT',
      estimatedPrice: 1400,
      tags: [],
      archived: false,
      createdAt: now,
      updatedAt: now,
    });

    const raw = await exportVersionedBackup();
    const parsed = JSON.parse(raw);
    expect(parsed.payload.homeRooms).toHaveLength(1);
    expect(parsed.payload.homeItems).toHaveLength(1);
    expect(parsed.payload.homeItems[0].itDetails.network.encryptedSecureNote.ciphertext).toBe(
      'bWlrcm90aWstc2VjcmV0',
    );
    expect(parsed.payload.homeMaintenanceTasks).toHaveLength(1);
    expect(parsed.payload.homeMoveLogs).toHaveLength(1);
    expect(parsed.payload.homeWishlists).toHaveLength(1);

    await resetDb();
    const preview = await previewBackupImport(raw);
    expect(preview.homeInventoryRecords).toHaveLength(5);
    expect(preview.homeInventoryRecords.every((r) => r.status === 'added')).toBe(true);

    const res = await applyBackupImport(preview, 'merge');
    expect(res.added).toBeGreaterThanOrEqual(5);
    const restored = await db.homeItems.get('hi-item-1');
    expect(restored?.itDetails?.network?.lanIp).toBe('192.168.88.1');
    expect(restored?.itDetails?.network?.encryptedSecureNote?.ciphertext).toBe(
      'bWlrcm90aWstc2VjcmV0',
    );
    expect((await db.homeMaintenanceTasks.get('hi-task-1'))?.title).toBe('Firmware check');
    expect((await db.homeMoveLogs.get('hi-move-1'))?.toRoomName).toBe('Study Room');
    expect((await db.homeWishlists.get('hi-wish-1'))?.name).toBe('1U Brush Cable Panel');
  });
});
