import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { proxy } from '../proxy';
import { executeSql } from '../src/db/index';
import { runDatabaseMigrations } from '../src/db/migrate';
import { POST as ingestPost } from '../app/api/ingest/[endpoint]/route';
import { POST as loginPost } from '../app/api/auth/login/route';
import {
  hashPassword,
  verifyDatabaseSession,
} from '../src/lib/auth-server';
import { signSessionToken, verifySessionToken } from '../src/lib/auth-token';
import { renderStandaloneLockHtml } from '../src/lib/gate-decision';
import {
  mintIngestTokenServer,
  parseIngestToken,
  verifyIngestTokenServer,
} from '../src/lib/ingest-tokens';
import {
  checkDatabaseRateLimit,
  clearDatabaseRateLimitsForTests,
  purgeExpiredRateLimits,
} from '../src/lib/rate-limit';
import {
  DEFAULT_SENSITIVE_MODULE_IDS,
  isSensitiveModuleSlug,
} from '../src/lib/sensitive-modules';

describe('Security Hardening Verification (Findings 1-10)', () => {
  const origEnv = {
    SESSION_SECRET: process.env.SESSION_SECRET,
    SITE_PASSWORD_HASH: process.env.SITE_PASSWORD_HASH,
    ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
    CONFIG_ENCRYPTION_KEY: process.env.CONFIG_ENCRYPTION_KEY,
    DATABASE_URL: process.env.DATABASE_URL,
    LOCAL_DEV_NO_GATE: process.env.LOCAL_DEV_NO_GATE,
    VERCEL: process.env.VERCEL,
  };

  let sitePass = 'Site#Hardening2026!';
  let adminPass = 'Admin#Hardening2026!';

  beforeAll(async () => {
    process.env.SESSION_SECRET = 'hardening_test_session_secret_32_bytes_minimum_ok';
    process.env.CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 11).toString('base64');
    process.env.SITE_PASSWORD_HASH = await hashPassword(sitePass);
    process.env.ADMIN_PASSWORD_HASH = await hashPassword(adminPass);
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/hardening_test';
    delete process.env.LOCAL_DEV_NO_GATE;
    delete process.env.VERCEL;
    await runDatabaseMigrations({ applySeed: true, forceReapply: true });
  }, 25_000);

  afterAll(() => {
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('1. Never creates a session without a valid password (no open-preview fallback, no /api/auth/setup)', async () => {
    const beforeCountRes = await executeSql<{ cnt: number }>('select count(*)::int as cnt from sessions');
    const beforeCount = beforeCountRes.rows[0]?.cnt ?? 0;

    // Unauthenticated call returns null and inserts 0 rows
    expect(await verifyDatabaseSession(new Headers(), '198.51.100.5')).toBeNull();

    // Even with LOCAL_DEV_NO_GATE=1 locally, verifyDatabaseSession returns null and inserts 0 rows
    process.env.LOCAL_DEV_NO_GATE = '1';
    expect(await verifyDatabaseSession(new Headers(), '198.51.100.5')).toBeNull();
    delete process.env.LOCAL_DEV_NO_GATE;

    // Even with a forged/nonexistent sid JWT, verifyDatabaseSession returns null
    const forgedToken = await signSessionToken('admin', { sid: crypto.randomUUID() });
    expect(
      await verifyDatabaseSession(
        new Headers({ cookie: `__Host-session=${forgedToken}` }),
        '198.51.100.5',
      ),
    ).toBeNull();

    const afterCountRes = await executeSql<{ cnt: number }>('select count(*)::int as cnt from sessions');
    expect(afterCountRes.rows[0]?.cnt ?? 0).toBe(beforeCount);

    // /api/auth/setup route must not exist
    expect(fs.existsSync(path.join(process.cwd(), 'app/api/auth/setup/route.ts'))).toBe(false);
  });

  it('2. 503 HTML & JSON never leak missing env variable names, and password hints are removed', async () => {
    const prevSiteHash = process.env.SITE_PASSWORD_HASH;
    delete process.env.SITE_PASSWORD_HASH;
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const apiRes = await proxy(new NextRequest('https://example.com/api/health'));
      expect(apiRes.status).toBe(503);
      const apiText = await apiRes.text();
      expect(apiText).not.toContain('SITE_PASSWORD_HASH');
      expect(apiText).not.toContain('ADMIN_PASSWORD_HASH');
      expect(apiText).not.toContain('missingEnvNames');

      const pageRes = await proxy(new NextRequest('https://example.com/'));
      expect(pageRes.status).toBe(503);
      const pageHtml = await pageRes.text();
      expect(pageHtml).toContain('Service not configured');
      expect(pageHtml).not.toContain('SITE_PASSWORD_HASH');
      expect(pageHtml).not.toContain('ADMIN_PASSWORD_HASH');

      expect(errSpy).toHaveBeenCalled();
    } finally {
      errSpy.mockRestore();
      process.env.SITE_PASSWORD_HASH = prevSiteHash;
    }

    const hintRow = await executeSql(
      `select key from app_settings where key in ('security.site_password_hint', 'security.claimed_password_hash')`,
    );
    expect(hintRow.rowCount).toBe(0);
    expect(renderStandaloneLockHtml({})).not.toContain('Password hint');
  });

  it('3. Ingest tokens use <tokenId>.<secret> with O(1) lookup and reject malformed/unknown with 401 and 0 hashes', async () => {
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by)
       values ('security.exception_ingest_enabled', 'true', false, 'test')
       on conflict (key) do update set value = 'true'`,
    );

    const minted = await mintIngestTokenServer({
      label: 'test-probe',
      endpoint: 'homelab-heartbeat',
    });
    expect(parseIngestToken(minted.plaintextToken)?.tokenId).toBe(minted.tokenId);

    // Malformed / unknown tokens must return null without calling sha256/scrypt verification
    const timingSpy = vi.spyOn(crypto, 'timingSafeEqual');
    expect(await verifyIngestTokenServer('malformed-no-dot', 'homelab-heartbeat')).toBeNull();
    expect(await verifyIngestTokenServer(`${crypto.randomUUID()}.valid_length_secret_123456`, 'homelab-heartbeat')).toBeNull();
    expect(timingSpy).not.toHaveBeenCalled();
    timingSpy.mockRestore();

    // Unknown token via HTTP endpoint returns 401
    const badRes = await ingestPost(
      new NextRequest('https://example.com/api/ingest/homelab', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${crypto.randomUUID()}.unknown_secret_value_1234`,
        },
        body: JSON.stringify({ node_name: 'pve-01' }),
      }),
      { params: Promise.resolve({ endpoint: 'homelab' }) },
    );
    expect(badRes.status).toBe(401);

    // Valid token succeeds via O(1) PK lookup
    const okRes = await ingestPost(
      new NextRequest('https://example.com/api/ingest/homelab', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${minted.plaintextToken}`,
        },
        body: JSON.stringify({ node_name: 'e2e-ingest-node', cpu_usage_pct: 12 }),
      }),
      { params: Promise.resolve({ endpoint: 'homelab' }) },
    );
    expect(okRes.status).toBe(200);
  });

  it('4. DB-backed rate_limits table enforces atomic limits and purges expired rows', async () => {
    await clearDatabaseRateLimitsForTests();

    expect((await checkDatabaseRateLimit('203.0.113.55', 'auth-login-test', 2, 60_000)).allowed).toBe(true);
    expect((await checkDatabaseRateLimit('203.0.113.55', 'auth-login-test', 2, 60_000)).allowed).toBe(true);
    const blocked = await checkDatabaseRateLimit('203.0.113.55', 'auth-login-test', 2, 60_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.count).toBe(3);

    // Purge old rows
    await executeSql(
      `insert into rate_limits (key, subnet, window_start, count)
       values ('old-key', '203.0.113.0/24'::cidr, now() - interval '5 hours', 1)`,
    );
    const deleted = await purgeExpiredRateLimits(120);
    expect(deleted).toBeGreaterThanOrEqual(1);
  });

  it('5. Response CSP issues per-request nonce and forbids unsafe-inline in script-src', async () => {
    const res1 = await proxy(new NextRequest('https://example.com/lock'));
    const res2 = await proxy(new NextRequest('https://example.com/lock'));
    const csp1 = res1.headers.get('Content-Security-Policy') || '';
    const csp2 = res2.headers.get('Content-Security-Policy') || '';

    expect(csp1).toContain('script-src');
    const scriptSrc1 = csp1.split(';').find((d) => d.trim().startsWith('script-src')) || '';
    expect(scriptSrc1).not.toContain("'unsafe-inline'");
    expect(scriptSrc1).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
    expect(csp1).not.toBe(csp2);

    const html1 = await res1.text();
    const nonceMatch = scriptSrc1.match(/'nonce-([^']+)'/);
    expect(nonceMatch).not.toBeNull();
    expect(html1).toContain(`nonce="${nonceMatch![1]}"`);
  });

  it('6. Rejects legacy pr_session cookie and legacy 2-part tokens', async () => {
    const validJwt = await signSessionToken('user', { sid: crypto.randomUUID() });
    const [, payloadPart, sigPart] = validJwt.split('.');
    const legacyTwoPart = `${payloadPart}.${sigPart}`;

    expect(await verifySessionToken(legacyTwoPart)).toBeNull();
    expect(await verifySessionToken(validJwt)).not.toBeNull();

    // pr_session cookie with valid JWT must NOT authenticate
    const res = await proxy(
      new NextRequest('https://example.com/api/health', {
        headers: { cookie: `pr_session=${validJwt}` },
      }),
    );
    expect(res.status).toBe(401);
  });

  it('7. Sensitive module defaults cover IDs, financial, network, health, and respect admin overrides', () => {
    for (const slug of [
      'personal-things',
      'home-inventory',
      'tax-tds',
      'portfolio-tracker',
      'card-optimizer',
      'homelab-dashboard',
      'dr-readiness',
    ]) {
      expect(DEFAULT_SENSITIVE_MODULE_IDS.has(slug)).toBe(true);
      expect(isSensitiveModuleSlug(slug)).toBe(true);
    }

    // Future domain modules
    expect(isSensitiveModuleSlug('health-records')).toBe(true);
    expect(isSensitiveModuleSlug('bank-accounts')).toBe(true);

    // Admin override works
    expect(isSensitiveModuleSlug('kitchen', { kitchen: { sensitive: true } })).toBe(true);
    expect(isSensitiveModuleSlug('home-inventory', { 'home-inventory': { sensitive: false } })).toBe(false);
  });

  it('8 & 9. Legacy Vite/Express files & bun.lock are removed, package is personal-record, and ENFORCE_PASSWORD_GATE is absent', () => {
    for (const removed of ['server.ts', 'vite.config.ts', 'index.html', 'src/App.tsx', 'src/main.tsx', 'bun.lock']) {
      expect(fs.existsSync(path.join(process.cwd(), removed))).toBe(false);
    }
    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
    expect(pkg.name).toBe('personal-record');
    expect(pkg.dependencies?.express).toBeUndefined();
    expect(pkg.dependencies?.vite).toBeUndefined();

    for (const file of ['README.md', 'docs/RUNBOOK.md', 'scripts/e2e-server.mjs']) {
      expect(fs.readFileSync(path.join(process.cwd(), file), 'utf8')).not.toContain('ENFORCE_PASSWORD_GATE');
    }
  });
});
