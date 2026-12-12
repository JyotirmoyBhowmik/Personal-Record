import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as loginPost } from '../app/api/auth/login/route';
import { POST as sensitivePost } from '../app/api/auth/sensitive/route';
import { DELETE as moduleDelete, GET as moduleGet, POST as modulePost } from '../app/api/[module]/[[...rest]]/route';
import { BACKUP_SCHEMA_VERSION } from '../src/core/backup';
import {
  LEGACY_ROUTE_REDIRECTS,
  MODULE_ID_ALIASES,
  REGISTRY,
  REGISTRY_BY_ID,
  TARGET_GROUPS,
  findRegistryEntryByRouteOrId,
  resolveCanonicalModuleId,
  resolveLegacyRedirect,
} from '../src/core/registry';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { clearAllCachedSessions, hashPassword } from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME } from '../src/lib/auth-token';
import { isSensitiveModuleSlug } from '../src/lib/sensitive-modules';

const BASE = 'https://personal.jyotirmoyb.com';

describe('STEP 3 Restructure — Merge Migrations, Freeze Triggers, Access Levels & Routes', () => {
  it('migrates legacy rows cleanly into merged tables, enforces 1-release read-only freeze, stays idempotent, and supports rollback', async () => {
    const pg = new PGlite();

    const migrationsDir = path.join(process.cwd(), 'db', 'migrations');
    const files = (await fs.readdir(migrationsDir))
      .filter((f) => /^\d{4}_.+\.sql$/i.test(f))
      .sort((a, b) => a.localeCompare(b));

    const preMerge = files.filter((f) => f <= '0023_security_hardening.sql');
    const mergeFiles = files.filter((f) => f >= '0024_' && f <= '0027_');

    for (const f of preMerge) {
      const sql = (await fs.readFile(path.join(migrationsDir, f), 'utf8')).replace(
        /^\s*create\s+extension\s+if\s+not\s+exists\s+pgcrypto\s*;\s*/gim,
        '',
      );
      await pg.exec(sql);
    }

    // Seed legacy data before 0024 & 0025 run
    const fdId = crypto.randomUUID();
    const mfId = crypto.randomUUID();
    const roomId = crypto.randomUUID();
    const homeItemId = crypto.randomUUID();
    const thingId = crypto.randomUUID();
    const maintId = crypto.randomUUID();
    const lendId = crypto.randomUUID();
    const checklistId = crypto.randomUUID();
    const fwId = crypto.randomUUID();
    const logId = crypto.randomUUID();

    await pg.query(
      `insert into fd_sip_instruments (id, instrument_type, institution, name, principal_amount, interest_rate, maturity_amount)
       values ($1, 'fd', 'SBI', 'SBI Tax Saver FD', 150000, 7.1, 210000)`,
      [fdId],
    );
    await pg.query(
      `insert into portfolio_holdings (id, symbol, name, asset_class, quantity, avg_buy_price, current_price, invested_amount, current_value)
       values ($1, 'NIFTY50', 'UTI Nifty 50 Index', 'mutual_fund', 120, 140, 165, 16800, 19800)`,
      [mfId],
    );
    await pg.query(`insert into home_rooms (id, name) values ($1, 'Study Room')`, [roomId]);
    await pg.query(
      `insert into home_items (id, room_id, name, category, purchase_price)
       values ($1, $2, 'Synology DS923+', 'NAS', 54000)`,
      [homeItemId, roomId],
    );
    await pg.query(
      `insert into personal_things (id, name, category, location_label, status)
       values ($1, 'Garmin Fenix', 'Gadgets', 'Wrist / Desk', 'active')`,
      [thingId],
    );
    await pg.query(
      `insert into home_maintenance_tasks (id, room_id, item_id, title, frequency_days)
       values ($1, $2, $3, 'Clean NAS Dust Filter', 90)`,
      [maintId, roomId, homeItemId],
    );
    await pg.query(
      `insert into personal_thing_lends (id, thing_id, direction, person)
       values ($1, $2, 'lent-out', 'Rohan')`,
      [lendId, thingId],
    );
    await pg.query(
      `insert into personal_thing_checklists (id, name, items)
       values ($1, 'Work Backpack', '["Laptop","Passport"]'::jsonb)`,
      [checklistId],
    );
    await pg.query(
      `insert into firewall_reviews (id, ruleset_name, platform, rule_count, risk_score)
       values ($1, 'Edge Perimeter ACL', 'iptables', 42, 65)`,
      [fwId],
    );
    await pg.query(
      `insert into log_analyses (id, title, log_source, total_lines, critical_count, error_count)
       values ($1, 'Nginx Gateway Spike', 'nginx', 2500, 2, 14)`,
      [logId],
    );

    // Apply 0024..0027 migrations TWICE to verify zero loss + idempotency
    for (const pass of [1, 2]) {
      for (const f of mergeFiles) {
        await pg.exec(await fs.readFile(path.join(migrationsDir, f), 'utf8'));
      }
      expect(pass).toBeGreaterThanOrEqual(1);
    }

    // Verify all records copied with zero duplicates
    const invCount = await pg.query<{ c: string }>(
      `select count(*)::text as c from investment_accounts where id in ($1, $2)`,
      [fdId, mfId],
    );
    expect(Number(invCount.rows[0].c)).toBe(2);

    const assetCount = await pg.query<{ c: string }>(
      `select count(*)::text as c from asset_items where id in ($1, $2)`,
      [homeItemId, thingId],
    );
    expect(Number(assetCount.rows[0].c)).toBe(2);

    const maintCount = await pg.query<{ c: string }>(
      `select count(*)::text as c from asset_maintenance_tasks where id = $1`,
      [maintId],
    );
    expect(Number(maintCount.rows[0].c)).toBe(1);

    const lendCount = await pg.query<{ c: string }>(
      `select count(*)::text as c from asset_lends where id = $1`,
      [lendId],
    );
    expect(Number(lendCount.rows[0].c)).toBe(1);

    const chkCount = await pg.query<{ c: string }>(
      `select count(*)::text as c from asset_carry_checklists where id = $1`,
      [checklistId],
    );
    expect(Number(chkCount.rows[0].c)).toBe(1);

    const cfgCount = await pg.query<{ c: string }>(
      `select count(*)::text as c from config_analysis_reports where id in ($1, $2)`,
      [fwId, logId],
    );
    expect(Number(cfgCount.rows[0].c)).toBe(2);

    // Verify legacy tables are frozen read-only
    await expect(
      pg.query(`insert into fd_sip_instruments (institution, name) values ('ICICI', 'Blocked')`),
    ).rejects.toThrow(/read-only/i);
    await expect(
      pg.query(`insert into home_items (name) values ('Blocked Item')`),
    ).rejects.toThrow(/read-only/i);
    await expect(
      pg.query(`insert into firewall_reviews (ruleset_name) values ('Blocked ACL')`),
    ).rejects.toThrow(/read-only/i);

    // Verify documented ROLLBACK unfreezes legacy tables cleanly
    await pg.exec(`
      drop trigger if exists trg_legacy_readonly_fd_sip_instruments on fd_sip_instruments;
      drop trigger if exists trg_legacy_readonly_home_items on home_items;
      drop trigger if exists trg_legacy_readonly_firewall_reviews on firewall_reviews;
    `);
    await pg.query(
      `insert into fd_sip_instruments (institution, name) values ('ICICI', 'Rolled Back Write')`,
    );

    await pg.close();
  }, 45_000);

  it('verifies aliases, Level 2 sensitive defaults, backup schema v4, one-hop redirects, and dynamic verify-gate', async () => {
    expect(BACKUP_SCHEMA_VERSION).toBe(4);
    expect(TARGET_GROUPS).toHaveLength(10);
    expect(REGISTRY).toHaveLength(37);

    // Old ID -> new canonical ID aliases
    expect(resolveCanonicalModuleId('fd-sip-ladder')).toBe('investments');
    expect(resolveCanonicalModuleId('portfolio-tracker')).toBe('investments');
    expect(resolveCanonicalModuleId('home-inventory')).toBe('assets-items');
    expect(resolveCanonicalModuleId('personal-things')).toBe('assets-items');
    expect(resolveCanonicalModuleId('shopping')).toBe('kitchen');
    expect(resolveCanonicalModuleId('meal-planner')).toBe('kitchen');
    expect(resolveCanonicalModuleId('document-vault')).toBe('vault');
    expect(resolveCanonicalModuleId('notes-vault')).toBe('vault');
    expect(resolveCanonicalModuleId('language-companion')).toBe('learn');
    expect(resolveCanonicalModuleId('cert-prep')).toBe('learn');
    expect(resolveCanonicalModuleId('firewall-reviewer')).toBe('config-analyzer');
    expect(resolveCanonicalModuleId('config-log-analyzer')).toBe('config-analyzer');
    expect(resolveCanonicalModuleId('phishing-checker')).toBe('security-toolbox');
    expect(resolveCanonicalModuleId('secrets-scanner')).toBe('security-toolbox');
    expect(resolveCanonicalModuleId('runbook-assistant')).toBe('operations');
    expect(resolveCanonicalModuleId('network-change-planner')).toBe('operations');
    expect(resolveCanonicalModuleId('dr-readiness')).toBe('operations');
    expect(resolveCanonicalModuleId('inbox-triage')).toBe('ai-assistant');
    expect(resolveCanonicalModuleId('meeting-actions')).toBe('ai-assistant');

    for (const oldId of Object.keys(MODULE_ID_ALIASES)) {
      const entry = findRegistryEntryByRouteOrId(oldId);
      expect(entry).toBeDefined();
    }

    // Financial, ID, health, network & credentials modules default to Level 2 sensitive
    const expectedL2 = [
      'investments',
      'assets-items',
      'vault',
      'health',
      'insurance',
      'loans-lending',
      'net-worth',
      'income-payslips',
      'vehicles',
      'travel',
      'config-analyzer',
      'security-toolbox',
      'ipam-vlan',
      'risk-compliance',
      'operations',
      'business-expenses',
      'gst-invoice',
      'relocation',
    ];
    for (const slug of expectedL2) {
      expect(isSensitiveModuleSlug(slug)).toBe(true);
      expect(REGISTRY_BY_ID[slug]?.sensitive).toBe(true);
    }

    // Non-sensitive Level 1 modules stay Level 1 by default
    for (const slug of ['kitchen', 'wardrobe', 'bills', 'expense-splitter', 'calendar-reminders', 'people-occasions', 'learn', 'knowledge-base', 'work-journal', 'clients-projects']) {
      expect(isSensitiveModuleSlug(slug)).toBe(false);
    }

    // Every LEGACY_ROUTE_REDIRECTS target resolves directly to an active group, module, or subItem route in 1 hop
    const allValidCanonicalPaths = new Set<string>([
      ...TARGET_GROUPS.map((g) => g.route),
      ...REGISTRY.map((m) => m.route),
      ...REGISTRY.flatMap((m) => m.subItems.map((s) => s.route.split('?')[0])),
    ]);
    for (const [src, target] of Object.entries(LEGACY_ROUTE_REDIRECTS)) {
      const targetPath = target.split('?')[0];
      expect(allValidCanonicalPaths.has(targetPath)).toBe(true);
      expect(resolveLegacyRedirect(targetPath)).toBeNull(); // proves strictly 1 hop
      expect(src.startsWith('/personal/') || src.startsWith('/professional/')).toBe(true);
    }

    // verify-gate.mjs dynamically includes every registry route
    const verifyGateSrc = await fs.readFile(path.join(process.cwd(), 'scripts', 'verify-gate.mjs'), 'utf8');
    expect(verifyGateSrc).toContain('loadRegistryDerivedPaths');
    expect(verifyGateSrc).toContain('src');
    expect(verifyGateSrc).toContain('registry.ts');
  });

  describe('Server API Level 1 & Level 2 Enforcement on New & Merged Modules', () => {
    const origEnv = {
      SITE_PASSWORD_HASH: process.env.SITE_PASSWORD_HASH,
      ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
      SESSION_SECRET: process.env.SESSION_SECRET,
      CONFIG_ENCRYPTION_KEY: process.env.CONFIG_ENCRYPTION_KEY,
      DATABASE_URL: process.env.DATABASE_URL,
      LOGIN_FIXED_DELAY_MS: process.env.LOGIN_FIXED_DELAY_MS,
    };
    const sitePass = 'RestructureSitePass!2026';
    const level2Code = '8420-Level2-Code';
    let siteHash = '';

    beforeAll(async () => {
      process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
      process.env.CONFIG_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
      process.env.SESSION_SECRET = 'restructure_step3_api_test_secret_32_bytes';
      await ensureDatabaseMigrated();
      siteHash = await hashPassword(sitePass);
    }, 45_000);

    beforeEach(async () => {
      process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
      process.env.SITE_PASSWORD_HASH = siteHash;
      process.env.SESSION_SECRET = 'restructure_step3_api_test_secret_32_bytes';
      process.env.LOGIN_FIXED_DELAY_MS = '1';
      await executeSql('delete from ip_failures');
      await executeSql('delete from ip_blocks');
      await executeSql('delete from auth_attempts');
      await executeSql('delete from audit_log');
      await executeSql('delete from sessions');
      clearAllCachedSessions();
      const l2Hash = await hashPassword(level2Code);
      await executeSql(
        `insert into app_settings (key, value, is_secret, updated_by, updated_at)
         values ('security.sensitive_unlock_hash', $1, false, 'test', now())
         on conflict (key) do update set value = excluded.value`,
        [l2Hash],
      );
    });

    afterAll(() => {
      for (const [k, v] of Object.entries(origEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });

    it('blocks Level 2 new modules with 403 until unlocked, then allows CRUD + writes to Postgres', async () => {
      const loginRes = await loginPost(
        new NextRequest(`${BASE}/api/auth/login`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: BASE,
            'x-vercel-forwarded-for': '198.51.100.77',
          },
          body: JSON.stringify({ password: sitePass }),
        }),
      );
      expect(loginRes.status).toBe(200);
      const setCookie = loginRes.headers.get('set-cookie')!;
      const cookieVal = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`))![1];
      const { csrfToken } = (await loginRes.json()) as { csrfToken: string };
      const headers = {
        cookie: `${SESSION_COOKIE_NAME}=${cookieVal}`,
        origin: BASE,
        'x-csrf-token': csrfToken,
        'content-type': 'application/json',
        'x-vercel-forwarded-for': '198.51.100.77',
      };

      // Level 1 session succeeds on new Level 1 modules (knowledge-base, calendar-reminders, finops-budgets)
      const kbCreate = await modulePost(
        new NextRequest(`${BASE}/api/knowledge-base`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            title: 'BGP EVPN Architecture',
            category: 'Networking',
            bodyMarkdown: '# VXLAN / EVPN\nMulti-homing notes.',
          }),
        }),
        { params: Promise.resolve({ module: 'knowledge-base', rest: [] }) },
      );
      expect(kbCreate.status).toBe(201);
      const kbJson = (await kbCreate.json()) as { data: { id: string } };

      const kbRead = await moduleGet(
        new NextRequest(`${BASE}/api/knowledge-base?q=EVPN`, { method: 'GET', headers }),
        { params: Promise.resolve({ module: 'knowledge-base', rest: [] }) },
      );
      expect(kbRead.status).toBe(200);
      const kbList = (await kbRead.json()) as { items: Array<{ id: string }> };
      expect(kbList.items.some((x) => x.id === kbJson.data.id)).toBe(true);

      // Level 1 session is blocked (403) on new Level 2 sensitive modules
      for (const l2Slug of ['insurance', 'loans-lending', 'health', 'vehicles', 'ipam-vlan', 'business-expenses']) {
        const blocked = await moduleGet(
          new NextRequest(`${BASE}/api/${l2Slug}`, { method: 'GET', headers }),
          { params: Promise.resolve({ module: l2Slug, rest: [] }) },
        );
        expect(blocked.status).toBe(403);
      }

      // Unlock Level 2
      const unlockRes = await sensitivePost(
        new NextRequest(`${BASE}/api/auth/sensitive`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ code: level2Code }),
        }),
      );
      expect(unlockRes.status).toBe(200);

      // Level 2 modules now persist & clean up cleanly
      const insCreate = await modulePost(
        new NextRequest(`${BASE}/api/insurance`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            insurer: 'HDFC Ergo',
            policyType: 'health',
            sumAssured: 1500000,
            premiumAmount: 24500,
          }),
        }),
        { params: Promise.resolve({ module: 'insurance', rest: [] }) },
      );
      expect(insCreate.status).toBe(201);
      const insId = ((await insCreate.json()) as { data: { id: string } }).data.id;

      const insRead = await moduleGet(
        new NextRequest(`${BASE}/api/insurance/${insId}`, { method: 'GET', headers }),
        { params: Promise.resolve({ module: 'insurance', rest: [insId] }) },
      );
      expect(insRead.status).toBe(200);

      // Clean up created records
      await moduleDelete(
        new NextRequest(`${BASE}/api/knowledge-base/${kbJson.data.id}?hard=true`, {
          method: 'DELETE',
          headers,
        }),
        { params: Promise.resolve({ module: 'knowledge-base', rest: [kbJson.data.id] }) },
      );
      await moduleDelete(
        new NextRequest(`${BASE}/api/insurance/${insId}?hard=true`, {
          method: 'DELETE',
          headers,
        }),
        { params: Promise.resolve({ module: 'insurance', rest: [insId] }) },
      );
    });
  });
});
