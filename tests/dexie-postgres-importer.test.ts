import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../src/lib/db';
import { clearClientCsrfToken, clearClientDbError } from '../src/lib/csrf-client';
import {
  __resetDexieImporterLockForTests,
  runDexieToPostgresImport,
  toDeterministicUuidClient,
} from '../src/lib/dexie-postgres-importer';
import { clearOfflineCacheOnLogout } from '../src/core/repository';
import { createKitchenItem } from '../src/modules/kitchen/storage';
import { createShoppingItem } from '../src/modules/shopping/storage';
import { createWardrobeItem } from '../src/modules/wardrobe/storage';
import { createNoteEntry } from '../src/modules/notes-vault/storage';
import { createPersonalThing } from '../src/modules/personal-things/storage';
import { createHomeItem } from '../src/modules/home-inventory/storage';

const SENSITIVE_SLUGS = new Set([
  'notes-vault',
  'notes-vault-meta',
  'personal-things',
  'personal-things-meta',
  'personal-thing-lends',
  'personal-thing-checklists',
  'personal-thing-wishlist',
  'home-rooms',
  'home-items',
  'home-maintenance',
  'home-inventory-meta',
]);

interface MockServerState {
  records: Map<string, Map<string, Record<string, unknown>>>;
  moduleState: Map<string, Record<string, unknown>>;
  level2Unlocked: boolean;
  failWritesOnSlugs: Set<string>;
  failWriteIds: Set<string>;
  forceAll503: boolean;
  postCalls: Array<{ slug: string; id: string }>;
}

function createMockFetch(state: MockServerState) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input.toString();
    const url = new URL(urlStr, 'http://localhost:3000');
    const method = (init?.method ?? 'GET').toUpperCase();

    const jsonRes = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    if (url.pathname === '/api/auth/session') {
      if (state.forceAll503) {
        return jsonRes({ error: 'Database unreachable' }, 503);
      }
      return jsonRes({ csrfToken: 'test-csrf-token-123', dbConnected: true }, 200);
    }

    if (state.forceAll503) {
      return jsonRes({ error: 'Database connection unavailable', code: 'DB_UNAVAILABLE' }, 503);
    }

    // Require CSRF token on mutating requests
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      const headers = new Headers(init?.headers);
      if (headers.get('X-CSRF-Token') !== 'test-csrf-token-123') {
        return jsonRes({ error: 'CSRF validation failed' }, 403);
      }
    }

    if (url.pathname.startsWith('/api/module-state/')) {
      const modSlug = decodeURIComponent(url.pathname.replace('/api/module-state/', ''));
      if (SENSITIVE_SLUGS.has(modSlug) && !state.level2Unlocked) {
        return jsonRes({ error: 'Level 2 sensitive unlock required', levelRequired: 2 }, 403);
      }
      if (method === 'GET') {
        const current = state.moduleState.get(modSlug);
        return jsonRes({ hasState: Boolean(current), data: current ?? null }, 200);
      }
      if (method === 'PATCH' || method === 'PUT') {
        if (state.failWritesOnSlugs.has(modSlug)) {
          return jsonRes({ error: 'Simulated 503 on meta write' }, 503);
        }
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { data?: Record<string, unknown> };
        const merged = {
          ...(state.moduleState.get(modSlug) ?? {}),
          ...(parsed.data ?? {}),
        };
        state.moduleState.set(modSlug, merged);
        return jsonRes({ ok: true, data: merged }, 200);
      }
    }

    if (url.pathname.startsWith('/api/')) {
      const parts = url.pathname.replace('/api/', '').split('/').filter(Boolean);
      const slug = decodeURIComponent(parts[0] ?? '');
      if (!slug) return jsonRes({ error: 'Not found' }, 404);

      if (SENSITIVE_SLUGS.has(slug) && !state.level2Unlocked) {
        return jsonRes({ error: 'Level 2 sensitive unlock required', levelRequired: 2 }, 403);
      }

      if (!state.records.has(slug)) {
        state.records.set(slug, new Map());
      }
      const bucket = state.records.get(slug)!;

      if (method === 'GET') {
        return jsonRes({ items: Array.from(bucket.values()) }, 200);
      }

      if (method === 'POST' || method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        const bodyMeta =
          body.meta && typeof body.meta === 'object' && !Array.isArray(body.meta)
            ? (body.meta as Record<string, unknown>)
            : null;
        const targetPart = parts[1] ? decodeURIComponent(parts[1]) : '';
        const rawId = String(
          body.id ?? body.legacyId ?? bodyMeta?.legacyId ?? targetPart ?? '',
        ).trim();
        if (state.failWritesOnSlugs.has(slug) || (rawId && state.failWriteIds.has(rawId))) {
          return jsonRes({ error: 'Simulated transient database failure' }, 503);
        }
        const uuid = (await toDeterministicUuidClient(rawId)) ?? rawId;
        if (method === 'PATCH' && !bucket.has(uuid)) {
          return jsonRes({ error: 'Not found' }, 404);
        }
        state.postCalls.push({ slug, id: rawId });
        const saved: Record<string, unknown> = {
          ...body,
          id: uuid,
          legacyId: rawId || uuid,
          updatedAt: body.updatedAt ?? body.updated_at ?? new Date().toISOString(),
        };
        bucket.set(uuid, saved);
        return jsonRes({ ok: true, id: uuid, data: saved }, 200);
      }
    }

    return jsonRes({ error: 'Unhandled mock route' }, 404);
  };
}

async function clearAllDexieTables() {
  for (const tbl of db.tables) {
    await tbl.clear();
  }
}

describe('Dexie -> Postgres Idempotent Importer & Server-First Failure Handling', () => {
  let mockState: MockServerState;
  const origWindow = globalThis.window;

  beforeEach(async () => {
    await clearAllDexieTables();
    clearClientCsrfToken();
    clearClientDbError();
    __resetDexieImporterLockForTests();

    mockState = {
      records: new Map(),
      moduleState: new Map(),
      level2Unlocked: false,
      failWritesOnSlugs: new Set(),
      failWriteIds: new Set(),
      forceAll503: false,
      postCalls: [],
    };

    const fakeWin = globalThis as unknown as Window & typeof globalThis;
    if (typeof fakeWin.dispatchEvent !== 'function') {
      fakeWin.dispatchEvent = () => true;
    }
    vi.stubGlobal('window', fakeWin);
    vi.stubGlobal('fetch', createMockFetch(mockState));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (origWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      vi.stubGlobal('window', origWindow);
    }
    clearClientCsrfToken();
    clearClientDbError();
    __resetDexieImporterLockForTests();
  });

  it('performs one-time idempotent diffing by id + updated_at without duplicate writes', async () => {
    // Seed server with one older record and one newer record
    const olderId = 'kitem-local-newer';
    const olderUuid = (await toDeterministicUuidClient(olderId))!;
    const newerServerId = 'kitem-server-newer';
    const newerServerUuid = (await toDeterministicUuidClient(newerServerId))!;

    mockState.records.set(
      'kitchen',
      new Map([
        [
          olderUuid,
          {
            id: olderUuid,
            legacyId: olderId,
            name: 'Old Dal',
            updatedAt: '2026-12-10T01:00:00.000Z',
          },
        ],
        [
          newerServerUuid,
          {
            id: newerServerUuid,
            legacyId: newerServerId,
            name: 'Server Fresh Ghee',
            updatedAt: '2026-12-11T04:00:00.000Z',
          },
        ],
      ]),
    );

    await db.kitchenItems.bulkPut([
      {
        id: 'kitem-missing-server',
        name: 'Basmati Rice',
        type: 'consumable',
        category: 'Grains',
        currentQuantity: 2,
        baselineQuantity: 2,
        typicalPurchaseQuantity: 2,
        perishable: false,
        unit: 'kg',
        minimumQuantity: 1,
        storageLocation: 'shelf',
        notes: '',
        tags: [],
        archived: false,
        createdAt: '2026-12-11T02:00:00.000Z',
        updatedAt: '2026-12-11T02:00:00.000Z',
      },
      {
        id: olderId,
        name: 'Toor Dal (Updated Locally)',
        type: 'consumable',
        category: 'Grains',
        currentQuantity: 1.5,
        baselineQuantity: 2,
        typicalPurchaseQuantity: 1,
        perishable: false,
        unit: 'kg',
        minimumQuantity: 0.5,
        storageLocation: 'shelf',
        notes: '',
        tags: [],
        archived: false,
        createdAt: '2026-12-10T01:00:00.000Z',
        updatedAt: '2026-12-11T03:00:00.000Z',
      },
      {
        id: newerServerId,
        name: 'Stale Local Ghee',
        type: 'consumable',
        category: 'Oils',
        currentQuantity: 1,
        baselineQuantity: 1,
        typicalPurchaseQuantity: 1,
        perishable: false,
        unit: 'litre',
        minimumQuantity: 0.5,
        storageLocation: 'shelf',
        notes: '',
        tags: [],
        archived: false,
        createdAt: '2026-12-09T01:00:00.000Z',
        updatedAt: '2026-12-10T01:00:00.000Z',
      },
    ]);

    await db.shoppingItems.put({
      id: 'sitem-missing',
      listId: 'quick-list',
      name: 'Filter Coffee',
      quantity: 1,
      unit: 'pack',
      category: 'Grocery',
      priority: 'normal',
      checked: false,
      boughtAt: null,
      source: 'manual',
      tags: [],
      archived: false,
      createdAt: '2026-12-11T02:00:00.000Z',
      updatedAt: '2026-12-11T02:00:00.000Z',
    });

    await db.wardrobeItems.put({
      id: 'witem-missing',
      name: 'Linen Kurta',
      category: 'Ethnic',
      colorName: 'White',
      colorHex: '#FFFFFF',
      season: 'Summer',
      occasions: ['Casual'],
      careInstructions: { wash: 'Hand wash', dryClean: false, ironTemp: 'Low', notes: '' },
      status: 'In use',
      wearCount: 0,
      lastWornAt: null,
      lastDryCleanedAt: null,
      tags: [],
      archived: false,
      createdAt: '2026-12-11T02:00:00.000Z',
      updatedAt: '2026-12-11T02:00:00.000Z',
    });

    const first = await runDexieToPostgresImport({ includeSensitive: false });
    expect(first.totalUploaded).toBe(3); // kitem-missing-server, sitem-missing, witem-missing
    expect(first.totalUpdated).toBe(1); // kitem-local-newer
    expect(first.totalSkipped).toBe(1); // kitem-server-newer preserved!
    expect(first.totalFailed).toBe(0);
    expect(first.hasChangesOrErrors).toBe(true);

    // Server kept fresher version of kitem-server-newer and took newer local Toor Dal
    expect(mockState.records.get('kitchen')?.get(newerServerUuid)?.name).toBe('Server Fresh Ghee');
    expect(mockState.records.get('kitchen')?.get(olderUuid)?.name).toBe(
      'Toor Dal (Updated Locally)',
    );

    // Reset stale local kitem-server-newer timestamps aside — re-run skips uploaded/updated rows
    mockState.postCalls = [];
    // Simulate local read cache reflecting server timestamp on kitem-server-newer or untouched equal rows
    await db.kitchenItems.update(newerServerId, { updatedAt: '2026-12-11T04:00:00.000Z' });
    const second = await runDexieToPostgresImport({ includeSensitive: false });
    expect(second.totalUploaded).toBe(0);
    expect(second.totalUpdated).toBe(0);
    expect(second.totalSkipped).toBe(5);
    expect(mockState.postCalls).toHaveLength(0);
  });

  it('protects Level 2 sensitive records until unlocked, then syncs & purges local sensitive copies', async () => {
    await db.notesEntries.put({
      id: 'note-l2-1',
      type: 'mixed',
      title: 'Passport Backup Note',
      body: 'Stored in locker',
      tags: ['identity'],
      category: 'Personal',
      colorLabel: 'none',
      pinned: true,
      sensitive: false,
      sortOrder: 1,
      deletedAt: null,
      archived: false,
      createdAt: '2026-12-11T02:00:00.000Z',
      updatedAt: '2026-12-11T02:00:00.000Z',
    });

    await db.personalThings.put({
      id: 'pt-l2-1',
      name: 'MacBook Pro 14',
      category: 'Gadgets',
      serialSensitive: false,
      currentLocation: 'Desk',
      condition: 'Good',
      status: 'In use',
      carryItem: false,
      photoIds: [],
      maintenanceTasks: [],
      maintenanceLogs: [],
      tags: [],
      archived: false,
      createdAt: '2026-12-11T08:00:00.000Z',
      updatedAt: '2026-12-11T08:00:00.000Z',
    });

    // 1. Before Level 2 unlock (includeSensitive = false): skips safely without data loss
    const lockedSummary = await runDexieToPostgresImport({ includeSensitive: false });
    expect(lockedSummary.lockedCollections).toEqual(['notesEntries', 'personalThings']);
    expect(lockedSummary.totalUploaded).toBe(0);
    expect(await db.notesEntries.get('note-l2-1')).toBeDefined();
    expect(await db.personalThings.get('pt-l2-1')).toBeDefined();

    // 2. Even if client requests includeSensitive=true while server session is locked (403): still retains local data
    mockState.level2Unlocked = false;
    const serverLockedSummary = await runDexieToPostgresImport({ includeSensitive: true });
    expect(serverLockedSummary.lockedCollections).toEqual(['notesEntries', 'personalThings']);
    expect(serverLockedSummary.totalFailed).toBe(0);
    expect(await db.notesEntries.get('note-l2-1')).toBeDefined();
    expect(await db.personalThings.get('pt-l2-1')).toBeDefined();

    // 3. After Level 2 unlock: uploads to Postgres AND deletes sensitive local Dexie copies
    mockState.level2Unlocked = true;
    const unlockedSummary = await runDexieToPostgresImport({ includeSensitive: true });
    expect(unlockedSummary.lockedCollections).toEqual([]);
    expect(unlockedSummary.totalUploaded).toBe(2);
    expect(unlockedSummary.totalFailed).toBe(0);
    expect(await db.notesEntries.get('note-l2-1')).toBeUndefined();
    expect(await db.personalThings.get('pt-l2-1')).toBeUndefined();
    expect(mockState.records.get('notes-vault')?.size).toBe(1);
    expect(mockState.records.get('personal-things')?.size).toBe(1);
  });

  it('retains unconfirmed local records on write failure and recovers cleanly on retry', async () => {
    mockState.level2Unlocked = true;
    mockState.failWriteIds.add('note-fail-1');
    mockState.failWritesOnSlugs.add('kitchen');

    await db.notesEntries.bulkPut([
      {
        id: 'note-fail-1',
        type: 'mixed',
        title: 'Must Not Lose On 503',
        body: 'Important local note',
        tags: [],
        category: 'General',
        colorLabel: 'none',
        pinned: false,
        sensitive: false,
        sortOrder: 1,
        deletedAt: null,
        archived: false,
        createdAt: '2026-12-11T02:00:00.000Z',
        updatedAt: '2026-12-11T02:00:00.000Z',
      },
      {
        id: 'note-ok-2',
        type: 'mixed',
        title: 'Confirmed Note',
        body: 'Synced first try',
        tags: [],
        category: 'General',
        colorLabel: 'none',
        pinned: false,
        sensitive: false,
        sortOrder: 2,
        deletedAt: null,
        archived: false,
        createdAt: '2026-12-11T02:01:00.000Z',
        updatedAt: '2026-12-11T02:01:00.000Z',
      },
    ]);

    await db.kitchenItems.put({
      id: 'kitem-fail-1',
      name: 'Filter Jug',
      type: 'equipment',
      category: 'Appliances',
      currentQuantity: 1,
      baselineQuantity: 1,
      typicalPurchaseQuantity: 1,
      perishable: false,
      unit: 'unit',
      minimumQuantity: 1,
      storageLocation: 'shelf',
      notes: '',
      tags: [],
      archived: false,
      createdAt: '2026-12-11T02:00:00.000Z',
      updatedAt: '2026-12-11T02:00:00.000Z',
    });

    const partialFail = await runDexieToPostgresImport({ includeSensitive: true });
    expect(partialFail.totalUploaded).toBe(1); // note-ok-2
    expect(partialFail.totalFailed).toBe(2); // kitem-fail-1 + note-fail-1
    // Confirmed sensitive note was cleaned up; failed records stayed intact in Dexie
    expect(await db.notesEntries.get('note-ok-2')).toBeUndefined();
    expect(await db.notesEntries.get('note-fail-1')).toBeDefined();
    expect(await db.kitchenItems.get('kitem-fail-1')).toBeDefined();

    // Recover server availability & retry
    mockState.failWriteIds.clear();
    mockState.failWritesOnSlugs.clear();

    const recovered = await runDexieToPostgresImport({ includeSensitive: true });
    expect(recovered.totalFailed).toBe(0);
    expect(recovered.totalUploaded).toBe(2);
    expect(await db.notesEntries.get('note-fail-1')).toBeUndefined();
    expect(mockState.records.get('notes-vault')?.size).toBe(2);
    expect(mockState.records.get('kitchen')?.size).toBe(1);
  });

  it('refuses writes in all 6 local-first modules when server/DB returns 503 and clears cache on logout', async () => {
    mockState.forceAll503 = true;

    await expect(
      createKitchenItem({
        name: 'Blocked Rice',
        type: 'consumable',
        category: 'Grains',
        currentQuantity: 1,
        unit: 'kg',
        minimumQuantity: 1,
        storageLocation: 'shelf',
        notes: '',
        tags: [],
      }),
    ).rejects.toThrow();

    await expect(
      createShoppingItem({
        listId: 'quick-list',
        name: 'Blocked Milk',
        quantity: 1,
        unit: 'L',
        category: 'Grocery',
        priority: 'normal',
        source: 'manual',
        tags: [],
      }),
    ).rejects.toThrow();

    await expect(
      createWardrobeItem({
        name: 'Blocked Shirt',
        category: 'Shirt',
        colorName: 'Blue',
        colorHex: '#2563EB',
        season: 'All',
        occasions: ['Casual'],
        status: 'In use',
        careInstructions: { wash: 'Cold wash', dryClean: false, ironTemp: 'Low', notes: '' },
        tags: [],
      }),
    ).rejects.toThrow();

    await expect(
      createNoteEntry({
        type: 'mixed',
        title: 'Blocked Note',
        body: 'Should never hit Dexie',
        tags: [],
        category: 'General',
        colorLabel: 'none',
        pinned: false,
        sensitive: false,
      }),
    ).rejects.toThrow();

    await expect(
      createPersonalThing({
        name: 'Blocked Gadget',
        category: 'Gadgets',
        currentLocation: 'Desk',
        condition: 'Good',
        status: 'In use',
        serialSensitive: false,
        carryItem: false,
        tags: [],
      }),
    ).rejects.toThrow();

    await expect(
      createHomeItem({
        roomId: 'room-1',
        name: 'Blocked Chair',
        category: 'Furniture',
        quantity: 1,
        condition: 'Good',
        status: 'In use',
        tags: [],
      }),
    ).rejects.toThrow();

    expect(await db.kitchenItems.count()).toBe(0);
    expect(await db.shoppingItems.count()).toBe(0);
    expect(await db.wardrobeItems.count()).toBe(0);
    expect(await db.notesEntries.count()).toBe(0);
    expect(await db.personalThings.count()).toBe(0);
    expect(await db.homeItems.count()).toBe(0);

    // Populate non-sensitive read caches, then verify logout purge removes everything
    await db.kitchenItems.put({
      id: 'cache-k-1',
      name: 'Cached Sugar',
      type: 'consumable',
      category: 'Pantry',
      currentQuantity: 1,
      baselineQuantity: 1,
      typicalPurchaseQuantity: 1,
      perishable: false,
      unit: 'kg',
      minimumQuantity: 1,
      storageLocation: 'shelf',
      notes: '',
      tags: [],
      archived: false,
      createdAt: '2026-12-11T02:00:00.000Z',
      updatedAt: '2026-12-11T02:00:00.000Z',
    });
    await clearOfflineCacheOnLogout();
    expect(await db.kitchenItems.count()).toBe(0);
  });
});
