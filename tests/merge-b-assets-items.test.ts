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
import { MODULE_REGISTRY_BY_ID } from '../src/core/moduleRegistry';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { listModuleRecordsServer } from '../src/db/repository-server';
import { runDailyAlertScanAndDigest } from '../src/lib/outbox-worker';

describe('Merge B — Assets & Items (Rooms + Personal Things + Maintenance)', () => {
  it('migrates home_items, personal_things, lends, checklists, and maintenance preserving source IDs and IT device fields', async () => {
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

    const roomId = crypto.randomUUID();
    const homeItId = crypto.randomUUID();
    const thingId = crypto.randomUUID();
    const maintId = crypto.randomUUID();
    const lendId = crypto.randomUUID();
    const chkId = crypto.randomUUID();

    await pg.query(`insert into home_rooms (id, name) values ($1, 'Study Closet')`, [roomId]);
    await pg.query(
      `insert into home_items (id, room_id, name, category, purchase_price, meta)
       values ($1, $2, 'MikroTik RB5009', 'Network and IT', 19500, $3::jsonb)`,
      [
        homeItId,
        roomId,
        JSON.stringify({
          zoneName: 'Rack Top',
          networkMeta: { lanIp: '10.10.1.1', vlan: '10', firmware: '7.16', portMap: 'ether1->WAN' },
        }),
      ],
    );
    await pg.query(
      `insert into personal_things (id, name, category, location_label, status, meta)
       values ($1, 'YubiKey 5C NFC', 'Gadgets', 'Keychain', 'active', '{"carryItem": true}'::jsonb)`,
      [thingId],
    );
    await pg.query(
      `insert into home_maintenance_tasks (id, room_id, item_id, title, frequency_days, next_due_date)
       values ($1, $2, $3, 'UPS Battery Check', 90, '2026-12-01')`,
      [maintId, roomId, homeItId],
    );
    await pg.query(
      `insert into personal_thing_lends (id, thing_id, direction, person, expected_return_date)
       values ($1, $2, 'lent-out', 'Arjun', '2026-12-05')`,
      [lendId, thingId],
    );
    await pg.query(
      `insert into personal_thing_checklists (id, name, items)
       values ($1, 'EDC Tech', '["YubiKey","Adapter"]'::jsonb)`,
      [chkId],
    );

    const m24 = await fs.readFile(path.join(migrationsDir, '0024_merge_personal_domain.sql'), 'utf8');
    const m29 = await fs.readFile(path.join(migrationsDir, '0029_merge_assets_items_unified.sql'), 'utf8');
    await pg.exec(m24);
    await pg.exec(m29);
    await pg.exec(m29); // Idempotency re-run

    const oldCount =
      Number((await pg.query<{ c: string }>('select count(*)::text as c from home_items')).rows[0].c) +
      Number((await pg.query<{ c: string }>('select count(*)::text as c from personal_things')).rows[0].c);
    const newCount = Number((await pg.query<{ c: string }>('select count(*)::text as c from asset_items')).rows[0].c);
    expect(oldCount).toBe(2);
    expect(newCount).toBe(2);

    const devRes = await pg.query<{ id: string; zone: string; is_device: boolean; lan_ip: string; vlan: string }>(
      `select id::text, zone, is_device, lan_ip, vlan from asset_items where id = $1::uuid`,
      [homeItId],
    );
    expect(devRes.rows[0].is_device).toBe(true);
    expect(devRes.rows[0].zone).toBe('Rack Top');
    expect(devRes.rows[0].lan_ip).toBe('10.10.1.1');
    expect(devRes.rows[0].vlan).toBe('10');

    expect(
      Number((await pg.query<{ c: string }>('select count(*)::text as c from asset_maintenance_tasks where item_id = $1::uuid', [homeItId])).rows[0].c),
    ).toBe(1);
    expect(
      Number((await pg.query<{ c: string }>('select count(*)::text as c from asset_lends where id = $1::uuid', [lendId])).rows[0].c),
    ).toBe(1);
    expect(
      Number((await pg.query<{ c: string }>('select count(*)::text as c from asset_carry_checklists where id = $1::uuid', [chkId])).rows[0].c),
    ).toBe(1);

    await pg.close();
  }, 45_000);

  it('exposes 6 views, 60-day warranty Needs Attention, alias IDs, and 1-hop redirects', () => {
    const entry = REGISTRY_BY_ID['assets-items'];
    expect(entry.subItems.map((s) => s.id)).toEqual([
      'rooms',
      'categories',
      'carry',
      'maintenance',
      'lending',
      'wishlist',
    ]);
    expect(resolveCanonicalModuleId('home-inventory')).toBe('assets-items');
    expect(resolveCanonicalModuleId('home-maintenance')).toBe('assets-items');
    expect(resolveCanonicalModuleId('personal-things')).toBe('assets-items');
    expect(resolveLegacyRedirect('/personal/home-maintenance')).toBe('/personal/home-things/assets-items?tab=maintenance');

    const catalogEntry = MODULE_REGISTRY_BY_ID['assets-items'];
    const now = new Date();
    const in45d = new Date(now.getTime() + 45 * 86_400_000).toISOString().slice(0, 10);
    const attention = catalogEntry.getAttentionItems?.([{ id: 'a1', name: 'MacBook Pro', warrantyExpiryDate: in45d }]) ?? [];
    expect(attention).toHaveLength(1);
    expect(attention[0].title).toContain('MacBook Pro');
  });

  describe('Device filter query & Outbox Needs Attention hooks', () => {
    const origDb = process.env.DATABASE_URL;
    beforeAll(async () => {
      process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
      await ensureDatabaseMigrated();
    }, 45_000);
    afterAll(() => {
      if (origDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = origDb;
    });

    it('filters is_device=true for Homelab/IPAM and emits warranty/maintenance/lend alerts', async () => {
      await executeSql('delete from asset_maintenance_tasks');
      await executeSql('delete from asset_lends');
      await executeSql('delete from asset_items');

      const devId = crypto.randomUUID();
      await executeSql(
        `insert into asset_items (id, scope, name, category, is_device, lan_ip, vlan, warranty_expiry_date, status)
         values ($1::uuid, 'home', 'Proxmox Node', 'Network and IT', true, '10.10.20.11', '20', '2026-12-25', 'active')`,
        [devId],
      );
      await executeSql(
        `insert into asset_maintenance_tasks (item_id, title, next_due_date, status)
         values ($1::uuid, 'Check NVMe SMART', '2026-12-01', 'scheduled')`,
        [devId],
      );
      await executeSql(
        `insert into asset_lends (item_id, direction, person, expected_return_date)
         values ($1::uuid, 'lent-out', 'Vikram', '2026-12-02')`,
        [devId],
      );

      const list = await listModuleRecordsServer('assets-items', {
        filters: { is_device: 'true' },
      });
      expect(list.items.some((r) => r.id === devId && r.lanIp === '10.10.20.11')).toBe(true);

      const digest = await runDailyAlertScanAndDigest({ nowMs: Date.UTC(2026, 11, 11, 10, 0, 0) });
      const cats = digest.alerts.map((a) => a.category);
      expect(cats).toContain('Warranty Expiry');
      expect(cats).toContain('Maintenance Due');
      expect(cats).toContain('Overdue Lend / Borrow');
    });
  });
});
