import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import {
  computeValueSummary,
  computeWarrantyStatus,
  duplicateChecklistDraft,
  exportInsuranceCsv,
  generateWarrantyIcs,
  getDueMaintenanceAlerts,
  getLendOverdueDays,
  getOverdueLends,
  getWarrantyBuckets,
  isLendOverdue,
  resetChecklistItems,
  searchWhereIsIt,
} from '../src/modules/personal-things/engine';
import {
  addMaintenanceTask,
  completeMaintenanceTask,
  createCarryChecklist,
  createLendRecord,
  createPersonalThing,
  createPersonalThingWishlistItem,
  decryptSerialNumber,
  duplicateCarryChecklist,
  exportPersonalThingsJson,
  exportPersonalThingsZip,
  importPersonalThingsZip,
  markLendReturned,
  resetCarryChecklist,
  sendPersonalThingWishToShopping,
  toggleCarryChecklistItem,
  undoMarkLendReturned,
} from '../src/modules/personal-things/storage';
import type { PersonalThing } from '../src/modules/personal-things/types';

async function resetDb() {
  await db.personalThings.clear();
  await db.personalThingLends.clear();
  await db.personalThingChecklists.clear();
  await db.personalThingWishlist.clear();
  await db.personalThingAttachments.clear();
  await db.shoppingLists.clear();
  await db.shoppingItems.clear();
  await db.shoppingWishlist.clear();
  await db.settings.clear();
  await db.recents.clear();
}

function makeThing(overrides: Partial<PersonalThing> = {}): PersonalThing {
  const now = '2026-12-01T10:00:00.000Z';
  return {
    id: overrides.id ?? 'pt-1',
    name: overrides.name ?? 'Sony WH-1000XM5',
    category: overrides.category ?? 'Gadgets',
    brand: overrides.brand ?? 'Sony',
    model: overrides.model ?? 'WH-1000XM5',
    serialNumber: overrides.serialNumber,
    serialSensitive: overrides.serialSensitive ?? false,
    encryptedSerial: overrides.encryptedSerial,
    purchaseDate: overrides.purchaseDate ?? '2025-12-01',
    purchasePrice: overrides.purchasePrice ?? 26990,
    purchasedFrom: overrides.purchasedFrom ?? 'Amazon India',
    warrantyExpiry: overrides.warrantyExpiry,
    invoiceAttachmentId: overrides.invoiceAttachmentId,
    currentLocation: overrides.currentLocation ?? 'Black backpack',
    condition: overrides.condition ?? 'Good',
    status: overrides.status ?? 'In use',
    carryItem: overrides.carryItem ?? true,
    photoIds: overrides.photoIds ?? [],
    maintenanceTasks: overrides.maintenanceTasks ?? [],
    maintenanceLogs: overrides.maintenanceLogs ?? [],
    notes: overrides.notes,
    tags: overrides.tags ?? [],
    archived: overrides.archived ?? false,
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
}

describe('Personal Things Module', () => {
  beforeEach(async () => {
    await resetDb();
  });

  // -------------------------------------------------------------------------
  // 1. Warranty date logic
  // -------------------------------------------------------------------------
  describe('Warranty date logic', () => {
    const refDate = new Date(2026, 11, 9); // 2026-12-09

    it('classifies expiring (<=60d), expired (<0d), active (>60d), and none accurately', () => {
      expect(computeWarrantyStatus(undefined, refDate)).toEqual({
        state: 'none',
        daysRemaining: null,
      });
      expect(computeWarrantyStatus('2026-12-09', refDate)).toEqual({
        state: 'expiring',
        daysRemaining: 0,
      });
      expect(computeWarrantyStatus('2027-02-07', refDate)).toEqual({
        state: 'expiring',
        daysRemaining: 60,
      });
      expect(computeWarrantyStatus('2027-02-08', refDate)).toEqual({
        state: 'active',
        daysRemaining: 61,
      });
      expect(computeWarrantyStatus('2026-12-01', refDate)).toEqual({
        state: 'expired',
        daysRemaining: -8,
      });
    });

    it('buckets active items and tracks invoice presence while excluding sold/archived items', () => {
      const things = [
        makeThing({
          id: 'exp-soon',
          name: 'ThinkPad X1',
          warrantyExpiry: '2027-01-10',
          invoiceAttachmentId: 'inv-1',
        }),
        makeThing({
          id: 'exp-past',
          name: 'Kindle Paperwhite',
          warrantyExpiry: '2026-10-01',
        }),
        makeThing({
          id: 'active-long',
          name: 'Seiko Presage',
          warrantyExpiry: '2028-06-01',
        }),
        makeThing({
          id: 'no-war',
          name: 'Leather Wallet',
          warrantyExpiry: undefined,
        }),
        makeThing({
          id: 'sold-item',
          name: 'Old Pixel',
          status: 'Sold',
          warrantyExpiry: '2027-01-05',
        }),
        makeThing({
          id: 'archived-item',
          name: 'Archived Charger',
          archived: true,
          warrantyExpiry: '2027-01-05',
        }),
      ];

      const buckets = getWarrantyBuckets(things, refDate);
      expect(buckets.expiringSoon).toHaveLength(1);
      expect(buckets.expiringSoon[0].thing.id).toBe('exp-soon');
      expect(buckets.expiringSoon[0].hasInvoice).toBe(true);
      expect(buckets.expired).toHaveLength(1);
      expect(buckets.expired[0].thing.id).toBe('exp-past');
      expect(buckets.expired[0].hasInvoice).toBe(false);
      expect(buckets.active).toHaveLength(1);
      expect(buckets.withoutWarranty).toHaveLength(1);
    });
  });

  // -------------------------------------------------------------------------
  // 2. Overdue lending & return status sync
  // -------------------------------------------------------------------------
  describe('Overdue lending logic', () => {
    it('syncs PersonalThing status on lend/borrow, detects overdue days, and restores status on return + undo', async () => {
      const thing = await createPersonalThing({
        name: 'Bosch Cordless Drill',
        category: 'Tools',
        currentLocation: 'Utility shelf 2',
        condition: 'Good',
        status: 'In use',
        carryItem: false,
        serialSensitive: false,
        tags: ['diy'],
      });

      const lend = await createLendRecord({
        thingId: thing.id,
        direction: 'lent-out',
        person: 'Arjun',
        date: '2026-11-20',
        expectedReturn: '2026-12-01',
        notes: 'For bookshelf assembly',
        tags: [],
      });

      const updatedThing = await db.personalThings.get(thing.id);
      expect(updatedThing?.status).toBe('Lent out');

      const refDate = new Date(2026, 11, 9); // 2026-12-09 (8 days overdue)
      expect(isLendOverdue(lend, refDate)).toBe(true);
      expect(getLendOverdueDays(lend, refDate)).toBe(8);
      expect(getOverdueLends([lend], refDate)).toHaveLength(1);

      // Before expected return is not overdue
      expect(isLendOverdue(lend, new Date(2026, 10, 28))).toBe(false);
      expect(getLendOverdueDays(lend, new Date(2026, 10, 28))).toBe(0);

      // Where-is-it search surfaces location AND active lend
      const found = searchWhereIsIt([updatedThing!], [lend], 'bosch');
      expect(found).toHaveLength(1);
      expect(found[0].location).toBe('Utility shelf 2');
      expect(found[0].activeLend?.person).toBe('Arjun');

      // Mark returned clears overdue state & restores status
      const returned = await markLendReturned(lend.id, '2026-12-09', 'In use');
      expect(returned.returnedOn).toBe('2026-12-09');
      expect(isLendOverdue(returned, refDate)).toBe(false);
      expect((await db.personalThings.get(thing.id))?.status).toBe('In use');

      // Undo return reverts both lend record and item status
      const undone = await undoMarkLendReturned(lend.id);
      expect(undone.returnedOn).toBeNull();
      expect((await db.personalThings.get(thing.id))?.status).toBe('Lent out');
    });
  });

  // -------------------------------------------------------------------------
  // 3. Carry checklist reset & duplicate logic
  // -------------------------------------------------------------------------
  describe('Carry checklist reset and duplicate logic', () => {
    it('resets all checkboxes while preserving links and duplicates unchecked with fresh item IDs', async () => {
      const checklist = await createCarryChecklist({
        name: 'Office bag',
        notes: 'Mon-Fri commute',
        tags: ['office'],
        items: [
          { id: 'i1', kind: 'thing', thingId: 'pt-laptop', label: 'ThinkPad X1', checked: true },
          { id: 'i2', kind: 'text', label: 'Office access card', checked: true },
          { id: 'i3', kind: 'text', label: 'USB-C 65W charger', checked: false },
        ],
      });

      // Pure reset helper
      const pureReset = resetChecklistItems(checklist.items);
      expect(pureReset.every((i) => !i.checked)).toBe(true);
      expect(pureReset[0].thingId).toBe('pt-laptop');

      // Toggle & persistent reset
      await toggleCarryChecklistItem(checklist.id, 'i3');
      const afterToggle = await db.personalThingChecklists.get(checklist.id);
      expect(afterToggle?.items.every((i) => i.checked)).toBe(true);

      const afterReset = await resetCarryChecklist(checklist.id);
      expect(afterReset.items.every((i) => !i.checked)).toBe(true);
      expect(afterReset.lastResetAt).toBeTruthy();

      // Re-check one item then duplicate for a trip
      await toggleCarryChecklistItem(checklist.id, 'i1');
      const beforeDup = (await db.personalThingChecklists.get(checklist.id))!;
      const draft = duplicateChecklistDraft(beforeDup, 'Bengaluru Work Trip');
      expect(draft.name).toBe('Bengaluru Work Trip');
      expect(draft.items).toHaveLength(3);
      expect(draft.items.every((i) => !i.checked)).toBe(true);
      expect(draft.items[0].id).not.toBe('i1');
      expect(draft.items[0].thingId).toBe('pt-laptop');

      const duplicated = await duplicateCarryChecklist(checklist.id, 'Bengaluru Work Trip');
      expect(duplicated.id).not.toBe(checklist.id);
      expect(duplicated.items.every((i) => !i.checked)).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // 4. RFC 5545 .ics calendar file generation
  // -------------------------------------------------------------------------
  describe('.ics warranty calendar export', () => {
    it('generates valid RFC 5545 VCALENDAR with DATE boundaries, 30d/7d VALARMs, escaping, and never leaks encrypted serials', () => {
      const things = [
        makeThing({
          id: 'mac-1',
          name: 'MacBook Pro, 14-inch; M4',
          brand: 'Apple',
          model: 'A3112',
          serialNumber: 'C02XYZ999',
          serialSensitive: false,
          warrantyExpiry: '2027-01-31',
          purchasePrice: 169900,
          invoiceAttachmentId: 'inv-mac',
          currentLocation: 'Study desk',
        }),
        makeThing({
          id: 'vault-watch',
          name: 'Omega Speedmaster',
          serialNumber: undefined,
          serialSensitive: true,
          encryptedSerial: {
            v: 1,
            alg: 'AES-256-GCM',
            kdf: 'PBKDF2-SHA256',
            iter: 310000,
            salt: 'c2FsdA==',
            iv: 'aXY=',
            ciphertext: 'U0VDUkVUX0NJUEhFUg==',
          },
          warrantyExpiry: '2027-03-15',
          currentLocation: 'Bedroom locker',
        }),
        makeThing({
          id: 'no-expiry',
          name: 'Canvas Tote',
          warrantyExpiry: undefined,
        }),
      ];

      const ics = generateWarrantyIcs(things, new Date('2026-12-09T08:00:00.000Z'));

      expect(ics).toContain('BEGIN:VCALENDAR\r\n');
      expect(ics).toContain('VERSION:2.0\r\n');
      expect(ics).toContain('END:VCALENDAR\r\n');

      // Only 2 events (item without warrantyExpiry omitted)
      const eventMatches = ics.match(/BEGIN:VEVENT/g) ?? [];
      expect(eventMatches).toHaveLength(2);

      // Month-end rollover check: 2027-01-31 -> DTEND 20270201
      expect(ics).toContain('DTSTART;VALUE=DATE:20270131\r\n');
      expect(ics).toContain('DTEND;VALUE=DATE:20270201\r\n');

      // Escaped comma & semicolon in SUMMARY
      expect(ics).toContain('SUMMARY:Warranty expires: MacBook Pro\\, 14-inch\\; M4\r\n');

      // Non-sensitive serial included; encrypted serial ciphertext never included
      expect(ics).toContain('Serial: C02XYZ999');
      expect(ics).not.toContain('U0VDUkVUX0NJUEhFUg==');

      // Advance reminders: 30 days and 7 days
      expect(ics).toContain('TRIGGER:-P30D\r\n');
      expect(ics).toContain('TRIGGER:-P7D\r\n');
    });
  });

  // -------------------------------------------------------------------------
  // 5. Value summary, insurance CSV & maintenance reminders
  // -------------------------------------------------------------------------
  describe('Value summary, insurance CSV, and maintenance reminders', () => {
    it('totals INR value by category, flags missing photo/invoice, and masks sensitive serials in CSV', async () => {
      const things = [
        makeThing({
          id: 'v1',
          name: 'Sony A7 IV',
          category: 'Hobby and sports',
          purchasePrice: 215000,
          photoIds: ['p1'],
          invoiceAttachmentId: 'inv-1',
          serialSensitive: true,
          serialNumber: undefined,
        }),
        makeThing({
          id: 'v2',
          name: 'AirPods Pro',
          category: 'Gadgets',
          purchasePrice: 24900,
          photoIds: [],
          invoiceAttachmentId: undefined,
          serialSensitive: false,
          serialNumber: 'H123456',
        }),
        makeThing({
          id: 'v3',
          name: 'Borrowed Lens',
          category: 'Hobby and sports',
          status: 'Borrowed',
          purchasePrice: 80000,
        }),
        makeThing({
          id: 'v4',
          name: 'Sold Watch',
          category: 'Jewellery and watches',
          status: 'Sold',
          purchasePrice: 35000,
        }),
      ];

      const summary = computeValueSummary(things);
      expect(summary.totalItemCount).toBe(2);
      expect(summary.totalValueInr).toBe(239900);
      expect(summary.byCategory[0]).toMatchObject({
        category: 'Hobby and sports',
        totalValueInr: 215000,
        count: 1,
      });
      expect(summary.missingPhoto.map((t) => t.id)).toEqual(['v2']);
      expect(summary.missingInvoice.map((t) => t.id)).toEqual(['v2']);

      const csv = exportInsuranceCsv(things);
      expect(csv).toContain('Sony A7 IV,Hobby and sports,Sony,WH-1000XM5,[Encrypted]');
      expect(csv).toContain('AirPods Pro,Gadgets,Sony,WH-1000XM5,H123456');
      expect(csv).not.toContain('Borrowed Lens');

      // Maintenance reminder + completion advances next due date
      const watch = await createPersonalThing({
        name: 'Tissot Gentleman',
        category: 'Jewellery and watches',
        currentLocation: 'Watch box',
        condition: 'Good',
        status: 'In use',
        carryItem: false,
        serialSensitive: false,
        tags: [],
      });
      const withTask = await addMaintenanceTask(watch.id, {
        title: 'Battery & seal check',
        intervalMonths: 12,
        nextDueDate: '2026-12-05',
      });
      const alerts = getDueMaintenanceAlerts([withTask], new Date(2026, 11, 9));
      expect(alerts).toHaveLength(1);
      expect(alerts[0].state).toBe('overdue');

      const done = await completeMaintenanceTask(watch.id, withTask.maintenanceTasks[0].id, '2026-12-09');
      expect(done.maintenanceTasks[0].nextDueDate).toBe('2027-12-09');
      expect(done.maintenanceLogs).toHaveLength(1);
    });
  });

  // -------------------------------------------------------------------------
  // 6. Encrypted serial number roundtrip (PBKDF2 310k + AES-256-GCM)
  // -------------------------------------------------------------------------
  describe('Encrypted serial number roundtrip', () => {
    it('encrypts sensitive serial numbers without storing plaintext and decrypts only with correct passphrase', async () => {
      const secretSerial = 'SN-INDIA-9876-XYZ';
      const passphrase = 'correct-horse-battery';

      const created = await createPersonalThing(
        {
          name: 'Gold Coin 10g',
          category: 'Valuables',
          serialNumber: secretSerial,
          serialSensitive: true,
          currentLocation: 'Home safe top tray',
          condition: 'New',
          status: 'Stored',
          carryItem: false,
          tags: ['gold'],
        },
        { passphrase },
      );

      // Plaintext must never be persisted on the record or in JSON export
      expect(created.serialSensitive).toBe(true);
      expect(created.serialNumber).toBeUndefined();
      expect(created.encryptedSerial).toBeDefined();
      expect(created.encryptedSerial?.alg).toBe('AES-256-GCM');
      expect(created.encryptedSerial?.iter).toBe(310000);

      const stored = await db.personalThings.get(created.id);
      expect(stored?.serialNumber).toBeUndefined();
      expect(JSON.stringify(stored)).not.toContain(secretSerial);

      const exportedJson = await exportPersonalThingsJson();
      expect(exportedJson).not.toContain(secretSerial);

      // Decrypt with correct passphrase succeeds; wrong passphrase fails
      const decrypted = await decryptSerialNumber(stored!.encryptedSerial!, passphrase);
      expect(decrypted).toBe(secretSerial);

      await expect(
        decryptSerialNumber(stored!.encryptedSerial!, 'wrong-passphrase'),
      ).rejects.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 7. ZIP import & export with photo & PDF invoice attachments + Shopping hook
  // -------------------------------------------------------------------------
  describe('Import & export with attachments (ZIP roundtrip) & Wishlist Shopping bridge', () => {
    it('roundtrips things, lends, checklists, wishlist, photo Blob, and PDF invoice Blob via ZIP', async () => {
      const photoBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
      const photoBlob = new Blob([photoBytes], { type: 'image/png' });
      const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);
      const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });

      const thing = await createPersonalThing(
        {
          name: 'iPad Air M2',
          category: 'Gadgets',
          brand: 'Apple',
          purchasePrice: 59900,
          warrantyExpiry: '2027-05-10',
          currentLocation: 'Study drawer 1',
          condition: 'New',
          status: 'In use',
          carryItem: true,
          serialSensitive: false,
          tags: ['tablet'],
        },
        {
          photoFiles: [{ blob: photoBlob, name: 'ipad.png' }],
          invoiceFile: { blob: pdfBlob, name: 'ipad-invoice.pdf' },
        },
      );

      const lend = await createLendRecord({
        thingId: thing.id,
        direction: 'lent-out',
        person: 'Meera',
        date: '2026-12-01',
        expectedReturn: '2026-12-15',
        tags: [],
      });

      const checklist = await createCarryChecklist({
        name: 'Travel bag',
        tags: ['travel'],
        items: [{ id: 'c1', kind: 'thing', thingId: thing.id, label: 'iPad Air M2', checked: true }],
      });

      const wish = await createPersonalThingWishlistItem({
        name: 'Anker 100W GaN Charger',
        category: 'Gadgets',
        brand: 'Anker',
        targetPrice: 4499,
        tags: ['travel'],
      });

      // Verify one-tap Shopping wishlist bridge
      await sendPersonalThingWishToShopping(wish.id);
      const shopItems = await db.shoppingItems.toArray();
      expect(shopItems.some((s) => s.name === 'Anker 100W GaN Charger' && s.source === 'home-wishlist')).toBe(true);

      // Export ZIP containing JSON + photo + PDF invoice
      const zipBlob = await exportPersonalThingsZip();
      expect(zipBlob.type).toBe('application/zip');
      expect(zipBlob.size).toBeGreaterThan(100);

      // Wipe all Personal Things tables
      await resetDb();
      expect(await db.personalThings.count()).toBe(0);
      expect(await db.personalThingAttachments.count()).toBe(0);

      // Re-import ZIP
      const result = await importPersonalThingsZip(zipBlob);
      expect(result).toEqual({
        things: 1,
        lends: 1,
        checklists: 1,
        wishlist: 1,
        attachments: 2,
      });

      const restoredThing = await db.personalThings.get(thing.id);
      expect(restoredThing?.name).toBe('iPad Air M2');
      expect(restoredThing?.photoIds).toHaveLength(1);
      expect(restoredThing?.invoiceAttachmentId).toBeTruthy();

      const restoredPhoto = await db.personalThingAttachments.get(restoredThing!.photoIds[0]);
      expect(restoredPhoto?.kind).toBe('photo');
      expect(restoredPhoto?.mimeType).toBe('image/png');
      expect(new Uint8Array(await restoredPhoto!.blob.arrayBuffer())).toEqual(photoBytes);

      const restoredInvoice = await db.personalThingAttachments.get(restoredThing!.invoiceAttachmentId!);
      expect(restoredInvoice?.kind).toBe('invoice');
      expect(restoredInvoice?.mimeType).toBe('application/pdf');
      expect(new Uint8Array(await restoredInvoice!.blob.arrayBuffer())).toEqual(pdfBytes);

      expect((await db.personalThingLends.get(lend.id))?.person).toBe('Meera');
      expect((await db.personalThingChecklists.get(checklist.id))?.name).toBe('Travel bag');
      expect((await db.personalThingWishlist.get(wish.id))?.name).toBe('Anker 100W GaN Charger');
    });
  });
});
