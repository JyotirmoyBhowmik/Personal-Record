import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { proxy } from '../proxy';
import { ADMIN_NAV_ITEMS, REGISTRY, TARGET_GROUPS } from '../src/core/registry';
import { LEGACY_ROUTE_REDIRECTS } from '../src/core/redirects';
import { MODULE_TABLE_REGISTRY } from '../src/db/schema';
import { isSensitiveModuleSlug } from '../src/lib/sensitive-modules';
import { verifyRouteRegistryAndAccess } from '../scripts/check-route-registry.mjs';

import { hashPassword } from '../src/lib/auth-server';

describe('Enhancement 13 — Full Registry Gate Coverage & Route/Access CI Checks', () => {
  beforeAll(async () => {
    process.env.SESSION_SECRET = 'test-session-secret-enhancement-13-32chars!';
    process.env.SITE_PASSWORD_HASH = await hashPassword('site-password-test-13');
    process.env.ADMIN_PASSWORD_HASH = await hashPassword('admin-password-test-13');
    process.env.CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 13).toString('base64');
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/enhancement_13';
    delete process.env.LOCAL_DEV_NO_GATE;
    delete process.env.VERCEL;
    delete process.env.POSTGRES_URL;
    await ensureDatabaseMigrated();
  });

  it('passes CI route-registry and access-level completeness audit', async () => {
    const result = await verifyRouteRegistryAndAccess(process.cwd());
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.checkedClientRoutes).toBeGreaterThanOrEqual(25);
    expect(result.checkedApiRoutes).toBeGreaterThanOrEqual(35);
  });

  it('gates EVERY HTML route in REGISTRY, TARGET_GROUPS, ADMIN_NAV_ITEMS, and LEGACY_ROUTE_REDIRECTS', async () => {
    const htmlRoutes = new Set<string>(['/']);
    for (const mod of REGISTRY) {
      htmlRoutes.add(mod.route);
      for (const sub of mod.subItems) {
        htmlRoutes.add(sub.route.split('?')[0]);
      }
      // Verify explicit access level classification matches sensitive-modules registry
      expect(typeof mod.sensitive).toBe('boolean');
      if (isSensitiveModuleSlug(mod.id)) {
        expect(mod.sensitive).toBe(true);
      }
    }
    for (const grp of TARGET_GROUPS) {
      htmlRoutes.add(grp.route);
    }
    for (const adm of ADMIN_NAV_ITEMS) {
      htmlRoutes.add(adm.route);
    }
    for (const legacy of Object.keys(LEGACY_ROUTE_REDIRECTS)) {
      htmlRoutes.add(legacy);
    }

    for (const routePath of htmlRoutes) {
      const req = new NextRequest(`https://personal.jyotirmoyb.com${routePath}`, {
        method: 'GET',
        headers: { accept: 'text/html' },
      });
      const res = await proxy(req);
      expect(res.status, `Route ${routePath} should redirect unauthenticated user`).toBeGreaterThanOrEqual(300);
      expect(res.status, `Route ${routePath} must not be 200`).not.toBe(200);
      const loc = res.headers.get('location') || '';
      expect(loc, `Route ${routePath} redirect location`).toContain('/lock');
    }
  });

  it('gates EVERY API slug in MODULE_TABLE_REGISTRY when unauthenticated', async () => {
    const slugs = Object.keys(MODULE_TABLE_REGISTRY).filter((s) => s !== 'file-attachments');
    expect(slugs.length).toBeGreaterThanOrEqual(30);

    for (const slug of slugs) {
      const req = new NextRequest(`https://personal.jyotirmoyb.com/api/${slug}`, {
        method: 'GET',
        headers: { accept: 'application/json' },
      });
      const res = await proxy(req);
      expect([401, 403]).toContain(res.status);
    }
  });
});
