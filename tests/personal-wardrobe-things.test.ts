import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  mapOutfitToPgPayload,
  mapPgRowToOutfit,
  mapPgRowToWardrobeItem,
  mapPgRowToWardrobeWishlist,
  mapPgRowToWearLog,
  mapWardrobeItemToPgPayload,
  mapWardrobeWishlistToPgPayload,
  mapWearLogToPgPayload,
} from '../src/modules/wardrobe/postgresSync';
import type {
  Outfit,
  WardrobeItem,
  WardrobeWishlistItem,
  WearLog,
} from '../src/modules/wardrobe/types';
import {
  mapCarryChecklistToPgPayload,
  mapLendRecordToPgPayload,
  mapPersonalThingToPgPayload,
  mapPersonalThingWishlistToPgPayload,
  mapPgRowToCarryChecklist,
  mapPgRowToLendRecord,
  mapPgRowToPersonalThing,
  mapPgRowToPersonalThingWishlist,
} from '../src/modules/personal-things/postgresSync';
import type {
  CarryChecklist,
  LendRecord,
  PersonalThing,
  PersonalThingWishlistItem,
} from '../src/modules/personal-things/types';
import {
  createWardrobeItem,
  exportWardrobeCsv,
  importWardrobeCsv,
} from '../src/modules/wardrobe/storage';
import {
  createPersonalThing,
  exportPersonalThingsCsv,
  importPersonalThingsCsv,
} from '../src/modules/personal-things/storage';
import { db } from '../src/lib/db';
import { executeSql } from '../src/db/index';
import { runDatabaseMigrations } from '../src/db/migrate';
import {
  createOrUpsertModuleRecordServer,
  getModuleRecordServer,
} from '../src/db/repository-server';
import { runDailyAlertScanAndDigest } from '../src/lib/outbox-worker';

describe('Personal Group 4: Wardrobe & Personal Things — Postgres Mappers & Security', () => {
  it('round-trips Wardrobe items, outfits, wear logs, and wishlist with CHECK-safe enums', () => {
    const itemId = '11111111-1111-4111-8111-111111111111';
    const outfitId = '22222222-2222-4222-8222-222222222222';
    const logId = '33333333-3333-4333-8333-333333333333';
    const wishId = '44444444-4444-4444-8444-444444444444';

    const item: WardrobeItem = {
      id: itemId,
      name: 'Fabindia Cotton Kurta',
      category: 'Kurta',
      colorName: 'Ivory',
      colorHex: '#F3ECE0',
      brand: 'Fabindia',
      size: 'L',
      season: 'Summer',
      occasions: ['Festive', 'Casual'],
      purchaseDate: '2026-03-10',
      purchasePrice: 2490,
      careInstructions: {
        wash: 'Hand wash cold',
        dryClean: true,
        ironTemp: 'Low',
        notes: 'Steam inside-out',
      },
      status: 'In laundry',
      location: 'Bedroom Almirah',
      wearCount: 6,
      lastWornAt: '2026-11-28T09:00:00.000Z',
      careReminderDate: '2026-12-12',
      careReminderNote: 'Dry clean before wedding',
      tags: ['ethnic', 'cotton'],
      archived: false,
      createdAt: '2026-03-10T10:00:00.000Z',
      updatedAt: '2026-11-28T09:00:00.000Z',
    };

    const pgItem = mapWardrobeItemToPgPayload(item);
    expect(pgItem.category).toBe('ethnic');
    expect(pgItem.season).toBe('summer');
    expect(pgItem.careStatus).toBe('laundry');

    const restoredItem = mapPgRowToWardrobeItem({
      ...pgItem,
      created_at: item.createdAt,
      updated_at: item.updatedAt,
    });
    expect(restoredItem.category).toBe('Kurta');
    expect(restoredItem.season).toBe('Summer');
    expect(restoredItem.status).toBe('In laundry');
    expect(restoredItem.careReminderDate).toBe('2026-12-12');
    expect(restoredItem.purchasePrice).toBe(2490);

    const outfit: Outfit = {
      id: outfitId,
      name: 'Diwali Evening',
      items: [itemId],
      occasion: 'Festive',
      season: 'Winter',
      wearCount: 2,
      lastWornAt: '2026-11-01T18:00:00.000Z',
      notes: 'Pair with tan mojaris',
      tags: ['festive'],
      archived: false,
      createdAt: '2026-10-15T10:00:00.000Z',
      updatedAt: '2026-11-01T18:00:00.000Z',
    };
    const pgOutfit = mapOutfitToPgPayload(outfit);
    expect(pgOutfit.season).toBe('winter');
    expect(pgOutfit.wearCount).toBe(2);
    const restoredOutfit = mapPgRowToOutfit({
      ...pgOutfit,
      created_at: outfit.createdAt,
      updated_at: outfit.updatedAt,
    });
    expect(restoredOutfit.occasion).toBe('Festive');
    expect(restoredOutfit.items).toEqual([itemId]);

    const wearLog: WearLog = {
      id: logId,
      itemId,
      outfitId,
      date: '2026-11-01T18:00:00.000Z',
      notes: 'Family dinner',
      createdAt: '2026-11-01T18:00:00.000Z',
    };
    const restoredLog = mapPgRowToWearLog({
      ...mapWearLogToPgPayload(wearLog),
      created_at: wearLog.createdAt,
    });
    expect(restoredLog.itemId).toBe(itemId);
    expect(restoredLog.outfitId).toBe(outfitId);

    const wish: WardrobeWishlistItem = {
      id: wishId,
      name: 'Tan Leather Loafers',
      category: 'Footwear',
      colorName: 'Brown',
      colorHex: '#78350F',
      brand: 'Clarks',
      targetPrice: 4500,
      tags: ['office'],
      archived: false,
      createdAt: '2026-11-10T10:00:00.000Z',
      updatedAt: '2026-11-10T10:00:00.000Z',
    };
    const restoredWish = mapPgRowToWardrobeWishlist({
      ...mapWardrobeWishlistToPgPayload(wish),
      created_at: wish.createdAt,
      updated_at: wish.updatedAt,
    });
    expect(restoredWish.targetPrice).toBe(4500);
    expect(restoredWish.brand).toBe('Clarks');
  });

  it('never leaks plaintext sensitive serial numbers to Postgres payloads', () => {
    const thingId = '55555555-5555-4555-8555-555555555555';
    const sensitiveThing: PersonalThing = {
      id: thingId,
      name: 'MacBook Pro 14',
      category: 'Gadgets',
      brand: 'Apple',
      model: 'M3 Pro',
      serialNumber: 'SHOULD_NEVER_BE_SENT_IN_PLAINTEXT',
      serialSensitive: true,
      encryptedSerial: {
        v: 1,
        alg: 'AES-256-GCM',
        kdf: 'PBKDF2-SHA256',
        iter: 310_000,
        salt: 'c2FsdC1ieXRlcy0xMjM0NTY=',
        iv: 'aXYtYnl0ZXMtMTIzNA==',
        ciphertext: 'Y2lwaGVydGV4dC1wYXlsb2Fk',
      },
      purchaseDate: '2025-12-20',
      purchasePrice: 189900,
      warrantyExpiry: '2026-12-20',
      currentLocation: 'Study Desk',
      condition: 'Excellent',
      status: 'In use',
      carryItem: true,
      photoIds: [],
      maintenanceTasks: [
        {
          id: 'mt-1',
          title: 'Fan & vent cleaning',
          intervalMonths: 6,
          nextDueDate: '2026-12-13',
        },
      ],
      maintenanceLogs: [],
      tags: ['work', 'laptop'],
      archived: false,
      createdAt: '2025-12-20T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    };

    const pgPayload = mapPersonalThingToPgPayload(sensitiveThing);
    const serialized = JSON.stringify(pgPayload);
    expect(serialized).not.toContain('SHOULD_NEVER_BE_SENT_IN_PLAINTEXT');
    expect(pgPayload.serialEncrypted).toBe('Y2lwaGVydGV4dC1wYXlsb2Fk');
    expect(pgPayload.serialIv).toBe('aXYtYnl0ZXMtMTIzNA==');
    expect(pgPayload.serialSalt).toBe('c2FsdC1ieXRlcy0xMjM0NTY=');

    const restored = mapPgRowToPersonalThing({
      ...pgPayload,
      created_at: sensitiveThing.createdAt,
      updated_at: sensitiveThing.updatedAt,
    });
    expect(restored.serialSensitive).toBe(true);
    expect(restored.serialNumber).toBeUndefined();
    expect(restored.encryptedSerial?.ciphertext).toBe('Y2lwaGVydGV4dC1wYXlsb2Fk');
    expect(restored.maintenanceTasks).toHaveLength(1);
    expect(restored.maintenanceTasks[0].title).toBe('Fan & vent cleaning');

    const lend: LendRecord = {
      id: '66666666-6666-4666-8666-666666666666',
      thingId,
      direction: 'lent-out',
      person: 'Rohan Sharma',
      date: '2026-11-20',
      expectedReturn: '2026-12-05',
      returnedOn: null,
      notes: 'For Bengaluru conference',
      tags: ['work'],
      archived: false,
      createdAt: '2026-11-20T09:00:00.000Z',
      updatedAt: '2026-11-20T09:00:00.000Z',
    };
    const restoredLend = mapPgRowToLendRecord({
      ...mapLendRecordToPgPayload(lend, sensitiveThing.name),
      created_at: lend.createdAt,
      updated_at: lend.updatedAt,
    });
    expect(restoredLend.person).toBe('Rohan Sharma');
    expect(restoredLend.expectedReturn).toBe('2026-12-05');

    const checklist: CarryChecklist = {
      id: '77777777-7777-4777-8777-777777777777',
      name: 'Office Bag',
      items: [{ id: 'c1', kind: 'thing', thingId, label: 'MacBook Pro 14', checked: true }],
      tags: ['carry'],
      archived: false,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
    };
    const restoredChecklist = mapPgRowToCarryChecklist({
      ...mapCarryChecklistToPgPayload(checklist),
      created_at: checklist.createdAt,
      updated_at: checklist.updatedAt,
    });
    expect(restoredChecklist.items[0].checked).toBe(true);

    const wish: PersonalThingWishlistItem = {
      id: '88888888-8888-4888-8888-888888888888',
      name: 'Sony WH-1000XM5',
      category: 'Gadgets',
      brand: 'Sony',
      targetPrice: 26990,
      tags: ['audio'],
      archived: false,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
    };
    const restoredWish = mapPgRowToPersonalThingWishlist({
      ...mapPersonalThingWishlistToPgPayload(wish),
      created_at: wish.createdAt,
      updated_at: wish.updatedAt,
    });
    expect(restoredWish.targetPrice).toBe(26990);
  });

  it('exports and re-imports Wardrobe & Personal Things CSV cleanly while redacting sensitive serials', async () => {
    await db.wardrobeItems.clear();
    await db.personalThings.clear();

    await createWardrobeItem({
      name: 'Navy Linen Shirt',
      category: 'Shirt',
      colorName: 'Navy',
      colorHex: '#1E3A5F',
      season: 'Summer',
      occasions: ['Office', 'Casual'],
      purchasePrice: 1899,
      location: 'Top Shelf',
    });
    const wCsv = await exportWardrobeCsv();
    expect(wCsv).toContain('Navy Linen Shirt');
    await db.wardrobeItems.clear();
    const wImport = await importWardrobeCsv(wCsv);
    expect(wImport.items).toBe(1);
    const reimportedGarment = (await db.wardrobeItems.toArray())[0];
    expect(reimportedGarment.name).toBe('Navy Linen Shirt');
    expect(reimportedGarment.purchasePrice).toBe(1899);

    await createPersonalThing(
      {
        name: 'iPhone 16 Pro',
        category: 'Gadgets',
        brand: 'Apple',
        serialNumber: 'IMEI-998877665544',
        serialSensitive: true,
        currentLocation: 'Pocket',
        purchasePrice: 119900,
      },
      { passphrase: 'strong-vault-passphrase' },
    );
    const ptCsv = await exportPersonalThingsCsv();
    expect(ptCsv).toContain('iPhone 16 Pro');
    expect(ptCsv).toContain('[encrypted]');
    expect(ptCsv).not.toContain('IMEI-998877665544');

    await db.personalThings.clear();
    const ptImport = await importPersonalThingsCsv(ptCsv);
    expect(ptImport.things).toBe(1);
    const reimportedThing = (await db.personalThings.toArray())[0];
    expect(reimportedThing.name).toBe('iPhone 16 Pro');
    expect(reimportedThing.serialNumber).toBeUndefined();
  });
});

describe('Personal Group 4: Postgres Migration 0017 & Daily Outbox Reminders', () => {
  beforeAll(async () => {
    await runDatabaseMigrations();
  }, 25_000);

  it('persists Wardrobe & Personal Things records in Postgres and triggers all four outbox alerts', async () => {
    const garmentId = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
    const outfitId = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
    const wearLogId = 'cccccccc-3333-4333-8333-cccccccccccc';
    const wWishId = 'dddddddd-4444-4444-8444-dddddddddddd';
    const thingId = 'eeeeeeee-5555-4555-8555-eeeeeeeeeeee';
    const lendId = 'ffffffff-6666-4666-8666-ffffffffffff';
    const checklistId = '99999999-7777-4777-8777-999999999999';
    const ptWishId = '88888888-9999-4999-8999-888888888888';

    await createOrUpsertModuleRecordServer('wardrobe', {
      id: garmentId,
      name: 'Bandhgala Silk Jacket',
      category: 'ethnic',
      color: 'Maroon',
      season: 'winter',
      purchasePrice: 8500,
      wearCount: 3,
      careStatus: 'clean',
      meta: {
        category: 'Ethnic wear',
        careReminderDate: '2026-12-12',
        careReminderNote: 'Dry clean before reception',
      },
    });

    await createOrUpsertModuleRecordServer('wardrobe-outfits', {
      id: outfitId,
      name: 'Winter Reception Look',
      occasion: 'wedding',
      season: 'winter',
      wearCount: 1,
      itemIds: [garmentId],
      meta: { occasion: 'Wedding', legacyItemIds: [garmentId] },
    });

    await createOrUpsertModuleRecordServer('wardrobe-wear-logs', {
      id: wearLogId,
      itemId: garmentId,
      outfitId,
      wornDate: '2026-12-01T18:00:00.000Z',
      notes: 'Jaipur wedding',
    });

    await createOrUpsertModuleRecordServer('wardrobe-wishlist', {
      id: wWishId,
      name: 'Cashmere Shawl',
      category: 'Accessories',
      targetPrice: 6000,
    });

    await createOrUpsertModuleRecordServer('personal-things', {
      id: thingId,
      name: 'Garmin Forerunner 265',
      category: 'Gadgets',
      brand: 'Garmin',
      purchasePrice: 46990,
      currentValue: 46990,
      warrantyExpiryDate: '2026-12-25',
      locationLabel: 'Nightstand',
      status: 'lent',
      meta: {
        condition: 'Excellent',
        status: 'Lent out',
        maintenanceTasks: [
          {
            id: 't-strap',
            title: 'Clean optical sensor & strap',
            intervalMonths: 3,
            nextDueDate: '2026-12-13',
          },
        ],
      },
    });

    await createOrUpsertModuleRecordServer('personal-thing-lends', {
      id: lendId,
      thingId,
      direction: 'lent-out',
      person: 'Ananya Verma',
      lendDate: '2026-11-25',
      expectedReturnDate: '2026-12-06',
      returnedOn: null,
      meta: { thingName: 'Garmin Forerunner 265' },
    });

    await createOrUpsertModuleRecordServer('personal-thing-checklists', {
      id: checklistId,
      name: 'Half Marathon Kit',
      items: [{ id: 'ci1', kind: 'thing', thingId, label: 'Garmin Forerunner 265', checked: false }],
    });

    await createOrUpsertModuleRecordServer('personal-thing-wishlist', {
      id: ptWishId,
      name: 'Anker 65W GaN Charger',
      category: 'Gadgets',
      brand: 'Anker',
      targetPrice: 3499,
    });

    const fetchedThing = await getModuleRecordServer('personal-things', thingId);
    expect(fetchedThing?.name).toBe('Garmin Forerunner 265');

    const fetchedOutfit = await getModuleRecordServer('wardrobe-outfits', outfitId);
    expect(fetchedOutfit?.season).toBe('winter');
    expect(Number(fetchedOutfit?.wearCount ?? fetchedOutfit?.wear_count)).toBe(1);

    // Run daily outbox scan anchored on 2026-12-10
    const anchorMs = new Date('2026-12-10T08:00:00.000Z').getTime();
    const digest = await runDailyAlertScanAndDigest({
      nowMs: anchorMs,
    });

    const categories = digest.alerts.map((a) => a.category);
    expect(categories).toContain('Personal Asset Warranty');
    expect(categories).toContain('Overdue Lend / Borrow');
    expect(categories).toContain('Personal Asset Maintenance');
    expect(categories).toContain('Wardrobe Care Reminder');

    const overdueAlert = digest.alerts.find((a) => a.category === 'Overdue Lend / Borrow');
    expect(overdueAlert?.title).toBe('Garmin Forerunner 265');
    expect(overdueAlert?.detail).toContain('Ananya Verma');

    const careAlert = digest.alerts.find((a) => a.category === 'Wardrobe Care Reminder');
    expect(careAlert?.title).toBe('Bandhgala Silk Jacket');
    expect(careAlert?.detail).toContain('Dry clean before reception');

    // Cleanup seeded rows so other test suites stay isolated
    await executeSql(`delete from personal_thing_lends where id = $1`, [lendId]);
    await executeSql(`delete from personal_thing_checklists where id = $1`, [checklistId]);
    await executeSql(`delete from personal_thing_wishlist where id = $1`, [ptWishId]);
    await executeSql(`delete from personal_things where id = $1`, [thingId]);
    await executeSql(`delete from wardrobe_wear_logs where id = $1`, [wearLogId]);
    await executeSql(`delete from wardrobe_wishlist where id = $1`, [wWishId]);
    await executeSql(`delete from wardrobe_outfits where id = $1`, [outfitId]);
    await executeSql(`delete from wardrobe_items where id = $1`, [garmentId]);
  });
});
