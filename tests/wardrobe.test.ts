import 'fake-indexeddb/auto';
import JSZip from 'jszip';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import {
  calculateCostPerWear,
  computeCareReminders,
  computeWardrobeInsights,
  filterAndSortWardrobeItems,
  generatePackingChecklist,
  getDeclutterSuggestions,
  getUnwornItems,
  validateOutfitAvailability,
} from '../src/modules/wardrobe/engine';
import { calculateScaledDimensions, compressImageToBlob } from '../src/modules/wardrobe/imageUtils';
import {
  bulkUpdateWardrobeStatus,
  createOutfit,
  createWardrobeItem,
  createWardrobeWishlistItem,
  donateOrDiscardItem,
  exportWardrobeJson,
  exportWardrobeZip,
  importWardrobeJson,
  importWardrobeZip,
  markItemDryCleaned,
  markItemWornToday,
  markLaundryItemsBack,
  markOutfitWornToday,
  restoreWardrobeStatuses,
  savePackingChecklistToNotesVault,
  sendWardrobeWishToShopping,
} from '../src/modules/wardrobe/storage';
import type { WardrobeItem } from '../src/modules/wardrobe/types';

async function resetDb() {
  await db.wardrobeItems.clear();
  await db.wardrobeOutfits.clear();
  await db.wardrobeWearLogs.clear();
  await db.wardrobeWishlist.clear();
  await db.wardrobePhotos.clear();
  await db.notesEntries.clear();
  await db.shoppingLists.clear();
  await db.shoppingItems.clear();
  await db.shoppingWishlist.clear();
  await db.settings.clear();
}

function makeItem(overrides: Partial<WardrobeItem> = {}): WardrobeItem {
  const now = '2026-12-09T00:00:00.000Z';
  return {
    id: overrides.id ?? 'item-1',
    name: overrides.name ?? 'Oxford Blue Shirt',
    category: overrides.category ?? 'Shirt',
    colorName: overrides.colorName ?? 'Navy',
    colorHex: overrides.colorHex ?? '#1E3A5F',
    season: overrides.season ?? 'All',
    occasions: overrides.occasions ?? ['Office', 'Casual'],
    careInstructions: overrides.careInstructions ?? {
      wash: 'Machine wash cold',
      dryClean: false,
      ironTemp: 'Medium',
      notes: '',
    },
    status: overrides.status ?? 'In use',
    wearCount: overrides.wearCount ?? 0,
    lastWornAt: overrides.lastWornAt ?? null,
    lastDryCleanedAt: overrides.lastDryCleanedAt ?? null,
    tags: overrides.tags ?? [],
    archived: overrides.archived ?? false,
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
    ...overrides,
  };
}

describe('Wardrobe Module — Engine, Storage, Compression, Packing & ZIP Backup', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('computes cost-per-wear accurately and handles zero wears or missing price', () => {
    expect(calculateCostPerWear({ purchasePrice: 2400, wearCount: 12 })).toBe(200);
    expect(calculateCostPerWear({ purchasePrice: 1000, wearCount: 3 })).toBe(333.33);
    expect(calculateCostPerWear({ purchasePrice: 2400, wearCount: 0 })).toBeNull();
    expect(calculateCostPerWear({ purchasePrice: undefined, wearCount: 10 })).toBeNull();
  });

  it('identifies unworn 90+ days items and 12+ month declutter candidates while preserving Donate/Discard records', async () => {
    const now = new Date('2026-12-09T12:00:00.000Z');
    const items = [
      makeItem({
        id: 'recent',
        name: 'Daily Tee',
        wearCount: 15,
        lastWornAt: '2026-12-01T00:00:00.000Z',
        purchasePrice: 750,
      }),
      makeItem({
        id: 'stale-120',
        name: 'Monsoon Windbreaker',
        wearCount: 4,
        lastWornAt: '2026-07-15T00:00:00.000Z',
        purchasePrice: 2800,
      }),
      makeItem({
        id: 'declutter-400',
        name: 'Old Party Blazer',
        wearCount: 1,
        lastWornAt: '2025-10-01T00:00:00.000Z',
        purchasePrice: 6500,
      }),
    ];

    const unworn90 = getUnwornItems(items, 90, now);
    expect(unworn90.map((u) => u.item.id)).toEqual(['declutter-400', 'stale-120']);

    const declutter = getDeclutterSuggestions(items, now);
    expect(declutter).toHaveLength(1);
    expect(declutter[0].item.id).toBe('declutter-400');

    // Donate keeps the record in IndexedDB with status = 'Donated'
    const stored = await createWardrobeItem({
      name: 'Old Party Blazer',
      category: 'Jacket',
      colorName: 'Charcoal',
      colorHex: '#334155',
      purchasePrice: 6500,
    });
    const donated = await donateOrDiscardItem(stored.id, 'Donated', 'Given to Goonj');
    expect(donated.status).toBe('Donated');
    expect(donated.statusNote).toBe('Given to Goonj');

    const inDb = await db.wardrobeItems.get(stored.id);
    expect(inDb).toBeDefined();
    expect(inDb?.status).toBe('Donated');

    const insights = computeWardrobeInsights([inDb!], now);
    expect(insights.activeCount).toBe(0);
    expect(insights.donatedOrDiscardedCount).toBe(1);
  });

  it('supports laundry queue bulk transitions and undo restoration', async () => {
    const shirt = await createWardrobeItem({
      name: 'Linen White Shirt',
      category: 'Shirt',
      colorName: 'White',
      colorHex: '#F8FAFC',
    });
    const kurta = await createWardrobeItem({
      name: 'Cotton Kurta',
      category: 'Kurta',
      colorName: 'Cream',
      colorHex: '#F5F0E6',
    });

    const sent = await bulkUpdateWardrobeStatus([shirt.id, kurta.id], 'In laundry');
    expect(sent.updated.every((i) => i.status === 'In laundry')).toBe(true);

    const back = await markLaundryItemsBack();
    expect(back.updated).toHaveLength(2);
    expect(back.updated.every((i) => i.status === 'In use')).toBe(true);

    // Undo brings them back to In laundry
    await restoreWardrobeStatuses(back.previousStatuses);
    const afterUndo = await db.wardrobeItems.bulkGet([shirt.id, kurta.id]);
    expect(afterUndo.every((i) => i?.status === 'In laundry')).toBe(true);
  });

  it('validates outfits for In laundry / Needs repair warnings and logs wears for outfits + items', async () => {
    const shirt = await createWardrobeItem({
      name: 'Navy Shirt',
      category: 'Shirt',
      colorName: 'Navy',
      colorHex: '#1E3A5F',
      status: 'In laundry',
    });
    const trousers = await createWardrobeItem({
      name: 'Beige Chinos',
      category: 'Trousers',
      colorName: 'Beige',
      colorHex: '#D6C7B2',
      status: 'Needs repair',
      statusNote: 'Hem loose',
    });
    const shoes = await createWardrobeItem({
      name: 'Brown Derbies',
      category: 'Footwear',
      colorName: 'Brown',
      colorHex: '#7C4A2D',
      status: 'In use',
    });

    const outfit = await createOutfit({
      name: 'Client Pitch Smart Casual',
      items: [shirt.id, trousers.id, shoes.id],
      occasion: 'Office',
      season: 'All',
    });

    const itemsById = new Map(
      (await db.wardrobeItems.toArray()).map((i) => [i.id, i]),
    );
    const validation = validateOutfitAvailability(outfit, itemsById);
    expect(validation.ready).toBe(false);
    expect(validation.warnings).toHaveLength(2);
    expect(validation.warnings.map((w) => w.status).sort()).toEqual(['In laundry', 'Needs repair']);

    // Mark outfit worn today updates outfit wearCount, all items' wearCount, and creates wear logs
    const res = await markOutfitWornToday(outfit.id, '2026-12-09T09:00:00.000Z');
    expect(res.outfit.wearCount).toBe(1);
    expect(res.updatedItems).toHaveLength(3);
    expect(res.updatedItems.every((i) => i.wearCount === 1)).toBe(true);

    const logs = await db.wardrobeWearLogs.toArray();
    expect(logs.length).toBe(4); // 1 outfit log + 3 item logs
  });

  it('scales image dimensions preserving aspect ratio without upscaling and compresses to <=1024px Blob', async () => {
    expect(calculateScaledDimensions(4032, 3024, 1024)).toEqual({
      width: 1024,
      height: 768,
      resized: true,
    });
    expect(calculateScaledDimensions(1500, 3000, 1024)).toEqual({
      width: 512,
      height: 1024,
      resized: true,
    });
    expect(calculateScaledDimensions(800, 600, 1024)).toEqual({
      width: 800,
      height: 600,
      resized: false,
    });

    let encodedDims: { w: number; h: number } | null = null;
    const rawBlob = new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: 'image/png' });
    const compressed = await compressImageToBlob(
      rawBlob,
      { maxDimension: 1024, quality: 0.82, mimeType: 'image/jpeg' },
      {
        decodeImage: async () => ({
          width: 2400,
          height: 1600,
          drawToCanvas: () => {},
        }),
        encodeCanvas: async (w, h, _draw, mimeType) => {
          encodedDims = { w, h };
          return new Blob([new Uint8Array([9, 8, 7])], { type: mimeType });
        },
      },
    );

    expect(encodedDims).toEqual({ w: 1024, h: 683 });
    expect(compressed.width).toBe(1024);
    expect(compressed.height).toBe(683);
    expect(compressed.mimeType).toBe('image/jpeg');
    expect(compressed.sizeBytes).toBe(3);
  });

  it('generates a rule-based packing checklist and saves it directly to Notes Vault', async () => {
    const items: WardrobeItem[] = [
      makeItem({ id: 's1', name: 'White Oxford', category: 'Shirt', occasions: ['Office'], season: 'All', location: 'Almirah 1' }),
      makeItem({ id: 's2', name: 'Sky Blue Shirt', category: 'Shirt', occasions: ['Office'], season: 'All', status: 'In laundry' }),
      makeItem({ id: 'j1', name: 'Wool Overcoat', category: 'Jacket', occasions: ['Office', 'Casual'], season: 'Winter' }),
      makeItem({ id: 'k1', name: 'Silk Kurta Set', category: 'Ethnic wear', occasions: ['Wedding', 'Festive'], season: 'All' }),
      makeItem({ id: 't1', name: 'Grey Wool Trousers', category: 'Trousers', occasions: ['Office'], season: 'Winter' }),
      makeItem({ id: 'f1', name: 'Black Oxfords', category: 'Footwear', occasions: ['Office', 'Wedding'], season: 'All' }),
    ];

    const checklist = generatePackingChecklist(items, {
      days: 4,
      weather: 'cold',
      occasions: ['Office', 'Wedding'],
    });

    expect(checklist.length).toBeGreaterThanOrEqual(6);
    // Should include Winter jacket for cold weather
    expect(checklist.some((c) => c.wardrobeItemId === 'j1')).toBe(true);
    // Should include Wedding ethnic wear
    expect(checklist.some((c) => c.wardrobeItemId === 'k1')).toBe(true);
    // Should include socks and innerwear basics
    expect(checklist.some((c) => c.category === 'Innerwear')).toBe(true);
    expect(checklist.some((c) => c.category === 'Socks')).toBe(true);

    const savedNote = await savePackingChecklistToNotesVault('Delhi Conference + Wedding', checklist);
    expect(savedNote.type).toBe('list');
    expect(savedNote.listData?.ordered).toBe(false);
    expect(savedNote.listData?.items.length).toBe(checklist.length);

    const noteInDb = await db.notesEntries.get(savedNote.id);
    expect(noteInDb?.title).toBe('Delhi Conference + Wedding');
    expect(noteInDb?.tags).toContain('packing');
  });

  it('sends wardrobe wishlist items to Shopping tagged with wardrobe-wishlist', async () => {
    const wish = await createWardrobeWishlistItem({
      name: 'Merino Crewneck Sweater',
      category: 'Sweater',
      colorName: 'Olive',
      colorHex: '#4D6B53',
      brand: 'Uniqlo',
      targetPrice: 2990,
    });

    const result = await sendWardrobeWishToShopping(wish.id, { toWishlist: false });
    expect(result.kind).toBe('shopping-item');
    expect(result.item?.source).toBe('wardrobe-wishlist');
    expect(result.item?.category).toBe('Clothing');
    expect(result.item?.estimatedPrice).toBe(2990);

    const updatedWish = await db.wardrobeWishlist.get(wish.id);
    expect(updatedWish?.addedToShoppingAt).toBeTruthy();
  });

  it('computes dry-clean, repair, laundry, and seasonal care reminders and clears dry-clean when serviced', async () => {
    const blazer = await createWardrobeItem({
      name: 'Charcoal Suit Jacket',
      category: 'Formal',
      colorName: 'Charcoal',
      colorHex: '#334155',
      careInstructions: { wash: 'Dry clean only', dryClean: true, ironTemp: 'Low', notes: '' },
    });

    await markItemWornToday(blazer.id, '2026-12-01T00:00:00.000Z');
    await markItemWornToday(blazer.id, '2026-12-03T00:00:00.000Z');
    await markItemWornToday(blazer.id, '2026-12-05T00:00:00.000Z');

    const before = computeCareReminders(await db.wardrobeItems.toArray(), new Date('2026-12-09T00:00:00.000Z'));
    expect(before.some((r) => r.kind === 'dry-clean' && r.itemId === blazer.id)).toBe(true);

    await markItemDryCleaned(blazer.id);
    const after = computeCareReminders(await db.wardrobeItems.toArray(), new Date('2026-12-10T00:00:00.000Z'));
    expect(after.some((r) => r.kind === 'dry-clean' && r.itemId === blazer.id)).toBe(false);
  });

  it('exports and imports JSON and ZIP archives preserving separate photo Blobs in photos/', async () => {
    const sampleBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 10, 20, 30, 40, 50]);
    const photoFile = new Blob([sampleBytes], { type: 'image/jpeg' });

    const item = await createWardrobeItem(
      {
        name: 'Indigo Selvedge Jeans',
        category: 'Jeans',
        colorName: 'Indigo',
        colorHex: '#3730A3',
        brand: 'Levi\'s',
        location: 'Almirah 2 · Shelf 1',
        purchasePrice: 4500,
        tags: ['denim', 'weekend'],
      },
      {
        photoFile,
        compressionDeps: {
          decodeImage: async () => ({ width: 800, height: 1000, drawToCanvas: () => {} }),
          encodeCanvas: async (_w, _h, _draw, mime) => new Blob([sampleBytes], { type: mime }),
        },
      },
    );
    await markItemWornToday(item.id, '2026-12-08T00:00:00.000Z');
    const outfit = await createOutfit({
      name: 'Weekend Indigo',
      items: [item.id],
      occasion: 'Casual',
      season: 'All',
    });
    await createWardrobeWishlistItem({ name: 'Leather Belt', category: 'Belt', targetPrice: 1500 });

    // 1. Verify JSON export/import roundtrip
    const jsonRaw = await exportWardrobeJson();
    await resetDb();
    const jsonStats = await importWardrobeJson(jsonRaw);
    expect(jsonStats.items).toBe(1);
    expect(jsonStats.outfits).toBe(1);
    expect(jsonStats.wearLogs).toBe(1);
    expect(jsonStats.wishlist).toBe(1);

    // 2. Re-attach photo, export ZIP, verify separate photo file inside archive, clear DB, import ZIP
    await resetDb();
    const itemWithPhoto = await createWardrobeItem(
      {
        name: 'Indigo Selvedge Jeans',
        category: 'Jeans',
        colorName: 'Indigo',
        colorHex: '#3730A3',
        brand: 'Levi\'s',
        purchasePrice: 4500,
      },
      {
        photoFile,
        compressionDeps: {
          decodeImage: async () => ({ width: 800, height: 1000, drawToCanvas: () => {} }),
          encodeCanvas: async (_w, _h, _draw, mime) => new Blob([sampleBytes], { type: mime }),
        },
      },
    );
    expect(itemWithPhoto.photoId).toBeTruthy();

    const zipBlob = await exportWardrobeZip();
    const inspectedZip = await JSZip.loadAsync(await zipBlob.arrayBuffer());
    expect(inspectedZip.file('wardrobe.json')).toBeTruthy();
    const expectedPhotoPath = `photos/${itemWithPhoto.photoId}.jpg`;
    expect(inspectedZip.file(expectedPhotoPath)).toBeTruthy();

    await resetDb();
    const zipStats = await importWardrobeZip(zipBlob);
    expect(zipStats.items).toBe(1);
    expect(zipStats.photos).toBe(1);

    const restoredItem = await db.wardrobeItems.get(itemWithPhoto.id);
    expect(restoredItem?.name).toBe('Indigo Selvedge Jeans');
    const restoredPhoto = await db.wardrobePhotos.get(itemWithPhoto.photoId!);
    expect(restoredPhoto).toBeDefined();
    const restoredBytes = new Uint8Array(await restoredPhoto!.blob.arrayBuffer());
    expect(Array.from(restoredBytes)).toEqual(Array.from(sampleBytes));

    // Also sanity check gallery filter & sort
    const filtered = filterAndSortWardrobeItems([restoredItem!], {
      query: 'indigo',
      category: 'Jeans',
      status: 'active',
      sort: 'price-desc',
    });
    expect(filtered).toHaveLength(1);
    expect(outfit.name).toBe('Weekend Indigo');
  });
});
