import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import {
  ADMIN_NAV_ITEMS,
  REGISTRY,
  REGISTRY_BY_ID,
  TARGET_GROUPS,
  findRegistryEntryByRouteOrId,
  getRegistryModulesByGroup,
  getRegistrySections,
  setModuleEnabledState,
} from '../src/core/registry';
import {
  LEGACY_ROUTE_REDIRECTS,
  canonicalizeRoute,
  resolveLegacyRedirect,
} from '../src/core/redirects';
import {
  createDexieTableRepository,
  createModuleStateRepository,
  type BaseEntity,
} from '../src/core/repository';
import {
  advanceLeitnerBox,
  applyStockDelta,
  collectDueReminders,
  computeDueReminder,
  computeStockStatus,
  createVersionedEnvelope,
  isLeitnerCardDue,
  parseVersionedEnvelope,
  restoreSoftDeletedEntity,
  softDeleteEntity,
} from '../src/core/engines';
import { createLiveSearchEngine } from '../src/core/search';
import {
  clearAuditEvents,
  getStorageDiagnostics,
  listAuditEvents,
  recordAuditEvent,
} from '../src/core/audit';
import { db } from '../src/lib/db';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { invalidateCachedSession } from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME, signSessionToken } from '../src/lib/auth-token';
import { isPasswordGateEnforced, proxy } from '../proxy';

describe('Target IA Central Registry (src/core/registry.ts)', () => {
  it('defines the 10 target groups across Personal (6) and Professional (4) sections', () => {
    expect(TARGET_GROUPS).toHaveLength(10);
    const personalGroups = TARGET_GROUPS.filter((g) => g.section === 'personal').map((g) => g.id);
    const professionalGroups = TARGET_GROUPS.filter((g) => g.section === 'professional').map(
      (g) => g.id,
    );

    expect(personalGroups).toEqual([
      'money',
      'home-things',
      'kitchen-food',
      'vault-health',
      'plan-learn',
      'life-events',
    ]);
    expect(professionalGroups).toEqual([
      'network-security',
      'cloud-platform',
      'productivity-knowledge',
      'business',
    ]);
  });

  it('registers all 37 target modules with required fields, unique routes, and merged Bills sub-items', async () => {
    expect(REGISTRY).toHaveLength(37);

    const seenIds = new Set<string>();
    const seenRoutes = new Set<string>();
    const seenOrders = new Set<number>();

    for (const entry of REGISTRY) {
      expect(entry.id).toBeTruthy();
      expect(entry.title).toBeTruthy();
      expect(entry.group).toBeTruthy();
      expect(Array.isArray(entry.subItems)).toBe(true);
      expect(entry.icon).toBeDefined();
      expect(entry.route.startsWith(`/${entry.section}/`)).toBe(true);
      expect(entry.description.length).toBeGreaterThan(10);
      expect(entry.keywords.length).toBeGreaterThan(2);
      expect(typeof entry.enabled).toBe('boolean');
      expect(typeof entry.order).toBe('number');
      expect(typeof entry.sensitive).toBe('boolean');
      expect(typeof entry.getSummary).toBe('function');

      const summary = await entry.getSummary();
      expect(typeof summary).toBe('string');
      expect(summary.length).toBeGreaterThan(0);

      expect(seenIds.has(entry.id)).toBe(false);
      expect(seenRoutes.has(entry.route)).toBe(false);
      expect(seenOrders.has(entry.order)).toBe(false);
      seenIds.add(entry.id);
      seenRoutes.add(entry.route);
      seenOrders.add(entry.order);
    }

    // Verify merged Bills module has Subscriptions, Utilities & Meters, and Dues Calendar sub-items
    const bills = REGISTRY_BY_ID['bills'];
    expect(bills).toBeDefined();
    expect(bills.group).toBe('money');
    expect(bills.route).toBe('/personal/money/bills');
    expect(bills.subItems.map((s) => s.id)).toEqual(['subscriptions', 'utilities', 'dues']);
    expect(bills.subItems.map((s) => s.route)).toEqual([
      '/personal/money/bills/subscriptions',
      '/personal/money/bills/utilities',
      '/personal/money/bills/dues',
    ]);

    // Verify hidden Admin nav items exist and are separate from REGISTRY
    expect(ADMIN_NAV_ITEMS.map((i) => i.title)).toEqual([
      'Dashboard',
      'Settings',
      'Backup & Restore',
      'Security',
      'Email & Alerts',
      'Modules',
      'Data',
      'Audit Log',
      'Reference Data',
      'Go-Live',
    ]);
  });

  it('groups modules into Personal then Professional top-level sections and supports enabling/disabling modules', async () => {
    const sections = getRegistrySections();
    expect(sections).toHaveLength(2);
    expect(sections[0].section).toBe('personal');
    expect(sections[0].groups).toHaveLength(6);
    expect(sections[1].section).toBe('professional');
    expect(sections[1].groups).toHaveLength(4);

    const disabledAfterHide = await setModuleEnabledState('tax-tds', false);
    expect(disabledAfterHide.has('tax-tds')).toBe(true);
    const moneyGroupHidden = getRegistryModulesByGroup(disabledAfterHide).find(
      (g) => g.group.id === 'money',
    );
    expect(moneyGroupHidden?.modules.some((m) => m.id === 'tax-tds')).toBe(false);

    const disabledAfterRestore = await setModuleEnabledState('tax-tds', true);
    expect(disabledAfterRestore.has('tax-tds')).toBe(false);
  });
});

describe('One-Hop 301 Permanent Redirects for Legacy & Superseded Routes', () => {
  it('maps every legacy and pre-merge route directly in 1 hop to its canonical STEP 3 URL', () => {
    expect(Object.keys(LEGACY_ROUTE_REDIRECTS).length).toBeGreaterThanOrEqual(50);

    // Zero chaining: no target path appears as a redirect source key
    for (const [src, target] of Object.entries(LEGACY_ROUTE_REDIRECTS)) {
      const targetPath = target.split('?')[0];
      expect(targetPath).not.toBe(src);
      expect(LEGACY_ROUTE_REDIRECTS[targetPath]).toBeUndefined();
    }

    // Explicit redirect checks:
    expect(resolveLegacyRedirect('/personal/subscriptions')).toBe(
      '/personal/money/bills/subscriptions',
    );
    expect(resolveLegacyRedirect('/personal/utility-meters')).toBe(
      '/personal/money/bills/utilities',
    );
    expect(resolveLegacyRedirect('/professional/config-log-analyzer')).toBe(
      '/professional/network-security/config-analyzer?tab=logs',
    );
    expect(resolveLegacyRedirect('/personal/money/fd-sip-ladder')).toBe(
      '/personal/money/investments?tab=fds-rds',
    );

    // Preserve query strings cleanly without double `?`
    expect(resolveLegacyRedirect('/personal/kitchen/', '?tab=needed&recordId=abc')).toBe(
      '/personal/kitchen-food/kitchen?tab=pantry&recordId=abc',
    );
    expect(canonicalizeRoute('/personal/notes-vault?recordId=n1')).toBe(
      '/personal/vault-health/vault?tab=notes&recordId=n1',
    );

    // Non-legacy canonical routes return null from resolveLegacyRedirect
    expect(resolveLegacyRedirect('/personal/money/tax-tds')).toBeNull();
  });

  it('blocks unauthenticated legacy routes to /lock (307) and emits 301 one-hop redirects once authenticated', async () => {
    const origSiteHash = process.env.SITE_PASSWORD_HASH;
    const origAdminHash = process.env.ADMIN_PASSWORD_HASH;
    const origSessionSecret = process.env.SESSION_SECRET;
    const origConfigEncKey = process.env.CONFIG_ENCRYPTION_KEY;
    const origDatabaseUrl = process.env.DATABASE_URL;
    try {
      const validSalt = Buffer.alloc(16, 1).toString('base64');
      const validDerived = Buffer.alloc(32, 2).toString('base64');
      const validDerivedAdmin = Buffer.alloc(32, 3).toString('base64');
      process.env.SITE_PASSWORD_HASH = `scrypt$16384$8$1$${validSalt}$${validDerived}`;
      process.env.ADMIN_PASSWORD_HASH = `scrypt$16384$8$1$${validSalt}$${validDerivedAdmin}`;
      process.env.SESSION_SECRET = 'restructure_test_session_secret_32_chars';
      process.env.CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 4).toString('base64');
      process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';

      await ensureDatabaseMigrated();
      const sid = crypto.randomUUID();
      await executeSql(
        `insert into sessions (id, is_admin, expires_at) values ($1, false, now() + interval '1 hour')`,
        [sid],
      );
      const token = await signSessionToken('user', {
        secret: process.env.SESSION_SECRET,
        sid,
        sessionVersion: '1',
      });
      const authCookie = `${SESSION_COOKIE_NAME}=${token}`;

      // Unauthenticated request to legacy route is gated to /lock (zero route leak)
      const anonReq = new NextRequest('https://personal.jyotirmoyb.com/personal/subscriptions?new=1');
      const anonRes = await proxy(anonReq);
      expect(anonRes.status).toBe(307);
      expect(anonRes.headers.get('location')).toContain('/lock');

      const req1 = new NextRequest('https://personal.jyotirmoyb.com/personal/subscriptions?new=1', {
        headers: { cookie: authCookie },
      });
      const res1 = await proxy(req1);
      expect(res1.status).toBe(301);
      expect(res1.headers.get('location')).toBe(
        'https://personal.jyotirmoyb.com/personal/money/bills/subscriptions?new=1',
      );

      const req2 = new NextRequest('https://personal.jyotirmoyb.com/personal/utility-meters', {
        headers: { cookie: authCookie },
      });
      const res2 = await proxy(req2);
      expect(res2.status).toBe(301);
      expect(res2.headers.get('location')).toBe(
        'https://personal.jyotirmoyb.com/personal/money/bills/utilities',
      );

      const req3 = new NextRequest(
        'https://personal.jyotirmoyb.com/professional/config-log-analyzer',
        { headers: { cookie: authCookie } },
      );
      const res3 = await proxy(req3);
      expect(res3.status).toBe(301);
      expect(res3.headers.get('location')).toBe(
        'https://personal.jyotirmoyb.com/professional/network-security/config-analyzer?tab=logs',
      );

      await executeSql(`delete from sessions where id = $1`, [sid]);
      invalidateCachedSession(sid);
    } finally {
      if (origSiteHash === undefined) delete process.env.SITE_PASSWORD_HASH;
      else process.env.SITE_PASSWORD_HASH = origSiteHash;
      if (origAdminHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
      else process.env.ADMIN_PASSWORD_HASH = origAdminHash;
      if (origSessionSecret === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = origSessionSecret;
      if (origConfigEncKey === undefined) delete process.env.CONFIG_ENCRYPTION_KEY;
      else process.env.CONFIG_ENCRYPTION_KEY = origConfigEncKey;
      if (origDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = origDatabaseUrl;
    }
  });
});

describe('Storage Repository Interface (src/core/repository.ts)', () => {
  beforeEach(async () => {
    await db.notesEntries.clear();
    await db.moduleStates.clear();
  });

  it('supports list, get, create, update, archive, soft/hard delete, and search on Dexie tables', async () => {
    interface TestNote extends BaseEntity {
      title: string;
      content: string;
    }

    const repo = createDexieTableRepository<TestNote>(
      'notes',
      db.notesEntries as unknown as import('dexie').Table<TestNote, string>,
    );

    const created = await repo.create({
      id: 'note-1',
      title: 'Passport Reference',
      content: 'Z9988776',
    });
    expect(created.id).toBe('note-1');

    const fetched = await repo.get('note-1');
    expect(fetched?.title).toBe('Passport Reference');

    await repo.update('note-1', { content: 'Z9988776-UPDATED' });
    const hits = await repo.search('updated');
    expect(hits).toHaveLength(1);

    await repo.archive('note-1', true);
    expect(await repo.list()).toHaveLength(0);
    expect(await repo.list({ includeArchived: true })).toHaveLength(1);

    await repo.delete('note-1'); // soft delete
    expect(await repo.list({ includeArchived: true })).toHaveLength(0);
    expect(await repo.list({ includeArchived: true, includeDeleted: true })).toHaveLength(1);

    await repo.delete('note-1', { hard: true });
    expect(await repo.get('note-1')).toBeNull();
  });

  it('supports CRUD, archive, soft delete, and search on moduleStates JSON collections', async () => {
    interface SubRecord extends BaseEntity {
      name: string;
      category: string;
    }

    const repo = createModuleStateRepository<SubRecord>('subscriptions', []);

    await repo.create({ id: 'sub-1', name: 'Cloudflare Pro', category: 'Cloud' });
    await repo.create({ id: 'sub-2', name: 'Netflix 4K', category: 'OTT' });

    expect(await repo.list()).toHaveLength(2);
    const searchHits = await repo.search('cloudflare');
    expect(searchHits).toHaveLength(1);
    expect(searchHits[0].id).toBe('sub-1');

    await repo.delete('sub-2');
    expect(await repo.list()).toHaveLength(1);
  });
});

describe('Shared Engines (src/core/engines.ts) & Global Search', () => {
  it('computes due reminders with configurable offsets, Leitner boxes, stock statuses, and versioned envelopes', () => {
    const refDate = new Date('2026-05-10T00:00:00');
    const dueSoon = computeDueReminder(
      {
        id: 'r1',
        title: 'SSL Renew',
        moduleId: 'cert-domain-tracker',
        route: '/professional/network-security/cert-domain-tracker',
        dueDate: '2026-05-15',
        offsets: [30, 14, 7, 1],
      },
      refDate,
    );
    expect(dueSoon?.daysRemaining).toBe(5);
    expect(dueSoon?.matchedOffset).toBe(7);
    expect(dueSoon?.severity).toBe('warning');

    const alerts = collectDueReminders(
      [
        {
          id: 'r2',
          title: 'Overdue Task',
          moduleId: 'home-maintenance',
          route: '/personal/home/maintenance',
          dueDate: '2026-05-01',
        },
      ],
      refDate,
    );
    expect(alerts[0].matchedOffset).toBe('overdue');
    expect(alerts[0].severity).toBe('danger');

    // Leitner flashcards
    const promoted = advanceLeitnerBox(2, true, 3, refDate);
    expect(promoted.box).toBe(3);
    expect(promoted.streak).toBe(4);
    expect(promoted.nextReviewDate).toBe('2026-05-17');
    expect(isLeitnerCardDue('2026-05-10', refDate)).toBe(true);

    // Stock ledger
    expect(computeStockStatus({ quantity: 0, lowThreshold: 2 })).toBe('out');
    const restocked = applyStockDelta({ quantity: 1, lowThreshold: 2 }, 5);
    expect(restocked.quantity).toBe(6);
    expect(restocked.status).toBe('in_stock');

    // Versioned schema envelope
    const env = createVersionedEnvelope('tax-tds', { regime: 'new' }, 2);
    const parsed = parseVersionedEnvelope<{ regime: string }>(JSON.stringify(env), 'tax-tds');
    expect(parsed.data.regime).toBe('new');

    // Soft delete helpers
    const deleted = softDeleteEntity({ id: 'x1', deletedAt: null });
    expect(Boolean(deleted.deletedAt)).toBe(true);
    const restored = restoreSoftDeletedEntity(deleted);
    expect(restored.deletedAt).toBeNull();
  });

  it('indexes modules and records in GlobalSearchEngine and maps results to canonical routes', async () => {
    const engine = await createLiveSearchEngine();
    const res = engine.search('Firewall');
    expect(res.totalHits).toBeGreaterThan(0);
    const firstHit = res.groups[0]?.hits[0];
    expect(firstHit).toBeDefined();
    const entry = findRegistryEntryByRouteOrId(firstHit.moduleId);
    expect(entry?.route).toBe('/professional/network-security/config-analyzer');
    expect(canonicalizeRoute(firstHit.route)).toBe(
      '/professional/network-security/config-analyzer?tab=firewall',
    );
  });

  it('records and queries Admin Audit Log events and storage diagnostics, and enforces password gate when SITE_PASSWORD_HASH is set', { timeout: 20_000 }, async () => {
    await clearAuditEvents();
    await recordAuditEvent({
      category: 'module',
      action: 'Module Enabled',
      detail: 'Bills (bills)',
    });
    const events = await listAuditEvents(10);
    expect(events).toHaveLength(1);
    expect(events[0].action).toBe('Module Enabled');

    const diag = await getStorageDiagnostics();
    expect(diag.totalTables).toBe(13);

    const origSiteHash = process.env.SITE_PASSWORD_HASH;
    const origAdminHash = process.env.ADMIN_PASSWORD_HASH;
    const origSessionSecret = process.env.SESSION_SECRET;
    const origConfigEncKey = process.env.CONFIG_ENCRYPTION_KEY;
    const origDatabaseUrl = process.env.DATABASE_URL;
    try {
      const validSalt = Buffer.alloc(16, 1).toString('base64');
      const validDerived = Buffer.alloc(32, 2).toString('base64');
      const validDerivedAdmin = Buffer.alloc(32, 3).toString('base64');
      process.env.SITE_PASSWORD_HASH = `scrypt$16384$8$1$${validSalt}$${validDerived}`;
      process.env.ADMIN_PASSWORD_HASH = `scrypt$16384$8$1$${validSalt}$${validDerivedAdmin}`;
      process.env.SESSION_SECRET = 'restructure_test_session_secret_32_chars';
      process.env.CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 4).toString('base64');
      process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';

      expect(isPasswordGateEnforced()).toBe(true);

      const pageReq = new NextRequest('https://personal.jyotirmoyb.com/personal/money/bills');
      const pageRes = await proxy(pageReq);
      expect(pageRes.status).toBe(307);
      expect(pageRes.headers.get('location')).toContain('/lock?next=%2Fpersonal%2Fmoney%2Fbills');

      const apiReq = new NextRequest('https://personal.jyotirmoyb.com/api/ai');
      const apiRes = await proxy(apiReq);
      expect(apiRes.status).toBe(401);
    } finally {
      if (origSiteHash === undefined) delete process.env.SITE_PASSWORD_HASH;
      else process.env.SITE_PASSWORD_HASH = origSiteHash;
      if (origAdminHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
      else process.env.ADMIN_PASSWORD_HASH = origAdminHash;
      if (origSessionSecret === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = origSessionSecret;
      if (origConfigEncKey === undefined) delete process.env.CONFIG_ENCRYPTION_KEY;
      else process.env.CONFIG_ENCRYPTION_KEY = origConfigEncKey;
      if (origDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = origDatabaseUrl;
    }
  });
});
