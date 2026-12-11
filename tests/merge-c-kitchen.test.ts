import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  REGISTRY_BY_ID,
  resolveCanonicalModuleId,
  resolveLegacyRedirect,
} from '../src/core/registry';
import { restockPantryFromShoppingItems } from '../src/core/shoppingIntegration';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import {
  createOrUpsertModuleRecordServer,
  listModuleRecordsServer,
  updateModuleRecordServer,
} from '../src/db/repository-server';
import { computePantrySubtractedGroceryList } from '../src/lib/engines/mealPlannerEngine';

describe('Merge C — Kitchen (Pantry + Meal Plan + Shopping + LPG)', () => {
  it('applies migration 0030 idempotently with kitchen/shopping tracking columns', async () => {
    const pg = new PGlite();
    const migrationsDir = path.join(process.cwd(), 'db', 'migrations');
    const files = (await fs.readdir(migrationsDir))
      .filter((f) => /^\d{4}_.+\.sql$/i.test(f))
      .sort((a, b) => a.localeCompare(b));

    for (const f of files.filter((f) => f <= '0023_security_hardening.sql')) {
      const sql = (await fs.readFile(path.join(migrationsDir, f), 'utf8')).replace(
        /^\s*create\s+extension\s+if\s+not\s+exists\s+pgcrypto\s*;\s*/gim,
        '',
      );
      await pg.exec(sql);
    }

    await pg.query(
      `insert into kitchen_items (id, name, category, quantity, unit)
       values ($1, 'Toor Dal', 'Lentils & Pulses', 500, 'g')`,
      [crypto.randomUUID()],
    );
    await pg.query(
      `insert into shopping_trips (id, list_name, actual_total, item_count)
       values ($1, 'Weekly Basket', 850, 4)`,
      [crypto.randomUUID()],
    );

    const m30 = await fs.readFile(path.join(migrationsDir, '0030_merge_kitchen_unified.sql'), 'utf8');
    await pg.exec(m30);
    await pg.exec(m30); // Re-run idempotently

    const kCount = Number((await pg.query<{ c: string }>('select count(*)::text as c from kitchen_items')).rows[0].c);
    const tCount = Number((await pg.query<{ c: string }>('select count(*)::text as c from shopping_trips')).rows[0].c);
    expect(kCount).toBe(1);
    expect(tCount).toBe(1);

    await pg.close();
  }, 45_000);

  it('subtracts Pantry stock cleanly when generating Meal Plan grocery list', () => {
    const recipeId = 'rec-dal';
    const summary = computePantrySubtractedGroceryList(
      [
        {
          id: 's1',
          weekStartDate: '2026-12-07',
          dayOfWeek: 'monday',
          mealSlot: 'lunch',
          recipeId,
          dishName: 'Dal Fry',
          status: 'planned',
          archived: false,
        },
      ],
      [
        {
          id: recipeId,
          title: 'Dal Fry',
          cuisine: 'Indian',
          prepMinutes: 25,
          servings: 2,
          isFavourite: true,
          ingredients: [
            { name: 'Toor Dal', quantity: 500, unit: 'g', category: 'Lentils' },
            { name: 'Tomatoes', quantity: 300, unit: 'g', category: 'Produce' },
          ],
          tags: [],
          archived: false,
        },
      ],
      [
        { id: 'k1', name: 'Toor Dal', quantity: 200, unit: 'g', archived: false },
        { id: 'k2', name: 'Tomatoes', quantity: 500, unit: 'g', archived: false },
      ],
    );

    const dal = summary.needed.find((i) => i.name === 'Toor Dal');
    expect(dal).toBeDefined();
    expect(dal!.inPantryQty).toBe(200);
    expect(dal!.toBuyQty).toBe(300);
    expect(summary.covered.some((i) => i.name === 'Tomatoes')).toBe(true);
  });

  it('exposes 4 tabs, alias IDs, and 1-hop redirects for kitchen', () => {
    const entry = REGISTRY_BY_ID['kitchen'];
    expect(entry.subItems.map((s) => s.id)).toEqual(['pantry', 'meals', 'shopping', 'lpg']);
    expect(resolveCanonicalModuleId('shopping')).toBe('kitchen');
    expect(resolveCanonicalModuleId('meal-planner')).toBe('kitchen');
    expect(resolveLegacyRedirect('/personal/meal-planner')).toBe('/personal/kitchen-food/kitchen?tab=meals');
    expect(resolveLegacyRedirect('/personal/shopping')).toBe('/personal/kitchen-food/kitchen?tab=shopping');
  });

  describe('Restock pantry helper (Shopping -> Kitchen Postgres persistence)', () => {
    const origDb = process.env.DATABASE_URL;
    beforeAll(async () => {
      process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
      await ensureDatabaseMigrated();
    }, 45_000);
    afterAll(() => {
      if (origDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = origDb;
    });

    it('restocks existing and new Pantry rows in kitchen_items cleanly', async () => {
      await executeSql('delete from kitchen_items');
      const existing = await createOrUpsertModuleRecordServer('kitchen', {
        name: 'Basmati Rice',
        category: 'Grains',
        quantity: 1,
        unit: 'kg',
        minThreshold: 2,
        stockStatus: 'low',
      });
      expect(existing.id).toBeDefined();

      // Verify repository list reads cleanly before/after updates
      const origFetch = globalThis.fetch;
      const origWindow = (globalThis as Record<string, unknown>).window;
      (globalThis as Record<string, unknown>).window = {
        location: { origin: 'https://personal.jyotirmoyb.com' },
        dispatchEvent: () => true,
      };
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (u.startsWith('/api/auth/session')) {
          return new Response(JSON.stringify({ authenticated: true, csrfToken: 'test-csrf-token' }), { status: 200 });
        }
        if (u.startsWith('/api/kitchen') && (!init?.method || init.method === 'GET')) {
          const list = await listModuleRecordsServer('kitchen');
          return new Response(JSON.stringify({ items: list.items }), { status: 200 });
        }
        if (u.startsWith('/api/kitchen/') && init?.method === 'PATCH') {
          const id = u.split('/').pop()!;
          const body = JSON.parse(String(init.body || '{}')) as Record<string, unknown>;
          const saved = await updateModuleRecordServer('kitchen', id, body);
          return new Response(JSON.stringify({ data: saved }), { status: 200 });
        }
        if (u.startsWith('/api/kitchen') && (init?.method === 'POST' || init?.method === 'PATCH')) {
          const body = JSON.parse(String(init.body || '{}')) as Record<string, unknown>;
          const saved = await createOrUpsertModuleRecordServer('kitchen', body);
          return new Response(JSON.stringify({ data: saved }), { status: 200 });
        }
        return origFetch(url as RequestInfo, init);
      }) as typeof fetch;

      try {
        const summary = await restockPantryFromShoppingItems([
          { name: 'Basmati Rice', quantity: 5, unit: 'kg', category: 'Grains', actualPrice: 650 },
          { name: 'Olive Oil', quantity: 1, unit: 'L', category: 'Oil', actualPrice: 900 },
        ]);
        expect(summary).toEqual({ updated: 1, created: 1 });

        const rows = await listModuleRecordsServer('kitchen');
        const rice = rows.items.find((r) => r.name === 'Basmati Rice');
        const oil = rows.items.find((r) => r.name === 'Olive Oil');
        expect(Number(rice?.quantity)).toBe(6);
        expect(Number(oil?.quantity)).toBe(1);
      } finally {
        globalThis.fetch = origFetch;
        if (origWindow === undefined) delete (globalThis as Record<string, unknown>).window;
        else (globalThis as Record<string, unknown>).window = origWindow;
      }
    });
  });
});
