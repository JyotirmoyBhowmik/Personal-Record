import fs from 'node:fs/promises';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as loginPost } from '../app/api/auth/login/route';
import { POST as logoutPost } from '../app/api/auth/logout/route';
import { GET as cronGet } from '../app/api/cron/[[...task]]/route';
import { POST as ingestPost } from '../app/api/ingest/[endpoint]/route';
import { GET as bookGet, POST as bookPost } from '../app/api/book/[slug]/route';
import { proxy } from '../proxy';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated, unlockBlockedSubnet } from '../src/db/migrate';
import { hashPassword } from '../src/lib/auth-server';
import {
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifySessionToken,
} from '../src/lib/auth-token';
import { deriveClientSubnet, getTrustedClientIp } from '../src/lib/ip-subnet';

describe('Site-Wide Password Gate, Subnet Lockout & Security Exceptions', () => {
  const origSiteHash = process.env.SITE_PASSWORD_HASH;
  const origAdminHash = process.env.ADMIN_PASSWORD_HASH;
  const origSessionSecret = process.env.SESSION_SECRET;
  const origConfigEncKey = process.env.CONFIG_ENCRYPTION_KEY;
  const origDatabaseUrl = process.env.DATABASE_URL;
  const origDelay = process.env.LOGIN_FIXED_DELAY_MS;
  const origCronSecret = process.env.CRON_SECRET;

  let validSiteHash = '';
  let validAdminHash = '';

  beforeAll(async () => {
    await ensureDatabaseMigrated();
    validSiteHash = await hashPassword('CorrectSitePass!2026');
    validAdminHash = await hashPassword('CorrectAdminPass!2026');
  });

  beforeEach(async () => {
    process.env.SITE_PASSWORD_HASH = validSiteHash;
    process.env.ADMIN_PASSWORD_HASH = validAdminHash;
    process.env.SESSION_SECRET = 'test_session_secret_32_characters_minimum_ok';
    process.env.CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.LOGIN_FIXED_DELAY_MS = '10'; // fast deterministic test execution
    process.env.CRON_SECRET = 'cron_secret_test_token_1234567890';

    await executeSql('delete from ip_failures');
    await executeSql('delete from ip_blocks');
    await executeSql("delete from ip_allowlist where subnet <> '127.0.0.1/32'::cidr");
    await executeSql('delete from auth_attempts');
  });

  afterEach(() => {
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
    if (origDelay === undefined) delete process.env.LOGIN_FIXED_DELAY_MS;
    else process.env.LOGIN_FIXED_DELAY_MS = origDelay;
    if (origCronSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = origCronSecret;
  });

  it('derives canonical /24 subnets for IPv4 and /64 subnets for IPv6', () => {
    expect(deriveClientSubnet('203.0.113.5')).toBe('203.0.113.0/24');
    expect(deriveClientSubnet('203.0.113.99')).toBe('203.0.113.0/24');
    expect(deriveClientSubnet('203.0.114.5')).toBe('203.0.114.0/24');
    expect(deriveClientSubnet('::ffff:198.51.100.42')).toBe('198.51.100.0/24');
    expect(deriveClientSubnet('2001:0db8:abcd:0012:1111:2222:3333:4444')).toBe(
      '2001:db8:abcd:12::/64',
    );
    expect(deriveClientSubnet('2001:db8:abcd:12::99')).toBe('2001:db8:abcd:12::/64');
  });

  it('locks 203.0.113.0/24 after 3 wrong passwords from 203.0.113.5, refuses correct password from 203.0.113.99, allows 203.0.114.5, and supports expiry & unlock', async () => {
    const makeLoginRequest = (ip: string, password: string) =>
      new NextRequest('https://personal.jyotirmoyb.com/api/auth/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://personal.jyotirmoyb.com',
          'x-requested-with': 'fetch',
          'x-vercel-forwarded-for': ip,
        },
        body: JSON.stringify({ password }),
      });

    // Attempt 1 & 2 from 203.0.113.5 fail with 401
    const res1 = await loginPost(makeLoginRequest('203.0.113.5', 'WrongPass#1'));
    expect(res1.status).toBe(401);
    const body1 = (await res1.json()) as { locked?: boolean };
    expect(body1.locked).toBe(false);

    const res2 = await loginPost(makeLoginRequest('203.0.113.5', 'WrongPass#2'));
    expect(res2.status).toBe(401);

    // Attempt 3 from 203.0.113.5 locks the whole 203.0.113.0/24 subnet (423 Locked)
    const res3 = await loginPost(makeLoginRequest('203.0.113.5', 'WrongPass#3'));
    expect(res3.status).toBe(423);
    const body3 = (await res3.json()) as { locked?: boolean };
    expect(body3.locked).toBe(true);

    // Sibling host 203.0.113.99 with the CORRECT password is now refused!
    const siblingRes = await loginPost(
      makeLoginRequest('203.0.113.99', 'CorrectSitePass!2026'),
    );
    expect(siblingRes.status).toBe(423);

    // Proxy also returns a minimal 403 page for 203.0.113.99
    const proxyBlockedRes = await proxy(
      new NextRequest('https://personal.jyotirmoyb.com/personal/money/bills', {
        headers: { 'x-vercel-forwarded-for': '203.0.113.99' },
      }),
    );
    expect(proxyBlockedRes.status).toBe(403);

    // Different /24 subnet 203.0.114.5 succeeds with correct password!
    const otherSubnetRes = await loginPost(
      makeLoginRequest('203.0.114.5', 'CorrectSitePass!2026'),
    );
    expect(otherSubnetRes.status).toBe(200);
    const setCookie = otherSubnetRes.headers.get('set-cookie') || '';
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Strict');

    // Success resets the failure counter: 1 failure on 203.0.114.5 followed by success clears ip_failures
    await loginPost(makeLoginRequest('203.0.114.5', 'WrongOnce'));
    await loginPost(makeLoginRequest('203.0.114.5', 'CorrectSitePass!2026'));
    const failCheck = await executeSql<{ fail_count: number }>(
      "select fail_count from ip_failures where subnet = '203.0.114.0/24'::cidr",
    );
    expect(failCheck.rowCount).toBe(0);

    // Lock expiry: when blocked_until is in the past, 203.0.113.99 is no longer blocked
    await executeSql(
      "update ip_blocks set blocked_until = now() - interval '1 minute' where subnet = '203.0.113.0/24'::cidr",
    );
    const afterExpiryRes = await loginPost(
      makeLoginRequest('203.0.113.99', 'CorrectSitePass!2026'),
    );
    expect(afterExpiryRes.status).toBe(200);

    // Re-lock and verify emergency unlock script (unlockBlockedSubnet) works
    await loginPost(makeLoginRequest('203.0.113.5', 'WrongA'));
    await loginPost(makeLoginRequest('203.0.113.5', 'WrongB'));
    const relockRes = await loginPost(makeLoginRequest('203.0.113.5', 'WrongC'));
    expect(relockRes.status).toBe(423);

    const unlocked = await unlockBlockedSubnet('203.0.113.0/24', 'test');
    expect(unlocked.released).toBe(true);

    const afterManualUnlockRes = await loginPost(
      makeLoginRequest('203.0.113.99', 'CorrectSitePass!2026'),
    );
    expect(afterManualUnlockRes.status).toBe(200);
  });

  it('prevents spoofed X-Forwarded-For headers from bypassing subnet lockout and rejects tampered JWT cookies', async () => {
    // Lock 203.0.113.0/24
    for (let i = 0; i < 3; i++) {
      await loginPost(
        new NextRequest('https://personal.jyotirmoyb.com/api/auth/login', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'https://personal.jyotirmoyb.com',
            'x-requested-with': 'fetch',
            'x-vercel-forwarded-for': '203.0.113.5',
          },
          body: JSON.stringify({ password: `bad-${i}` }),
        }),
      );
    }

    // Attacker on 203.0.113.5 spoofs X-Forwarded-For: 198.51.100.1
    const spoofedHeaders1 = new Headers({
      'x-forwarded-for': '198.51.100.1',
      'x-vercel-forwarded-for': '203.0.113.5',
    });
    expect(getTrustedClientIp(spoofedHeaders1)).toBe('203.0.113.5');

    const spoofedHeaders2 = new Headers({
      'x-forwarded-for': '198.51.100.1, 203.0.113.5',
    });
    expect(getTrustedClientIp(spoofedHeaders2)).toBe('203.0.113.5');

    const spoofedLoginRes = await loginPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/auth/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://personal.jyotirmoyb.com',
          'x-requested-with': 'fetch',
          'x-forwarded-for': '198.51.100.1',
          'x-vercel-forwarded-for': '203.0.113.5',
        },
        body: JSON.stringify({ password: 'CorrectSitePass!2026' }),
      }),
    );
    expect(spoofedLoginRes.status).toBe(423);

    // Issue a valid JWT and verify cookie tampering fails
    const validJwt = await signSessionToken('admin', { sid: '00000000-0000-4000-8000-000000000001' });
    expect(validJwt.split('.')).toHaveLength(3);
    expect(await verifySessionToken(validJwt)).not.toBeNull();

    const parts = validJwt.split('.');
    const tamperedJwt = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -3)}XYZ`;
    expect(await verifySessionToken(tamperedJwt)).toBeNull();

    const proxyWithTamperedCookie = await proxy(
      new NextRequest('https://personal.jyotirmoyb.com/personal/money/bills', {
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${tamperedJwt}`,
          'x-vercel-forwarded-for': '203.0.114.10',
        },
      }),
    );
    expect(proxyWithTamperedCookie.status).toBe(307);
    expect(proxyWithTamperedCookie.headers.get('location')).toContain('/lock');

    // Manifest and service worker are also blocked with 401 when unauthenticated
    const swRes = await proxy(
      new NextRequest('https://personal.jyotirmoyb.com/sw.js', {
        headers: { 'x-vercel-forwarded-for': '203.0.114.10' },
      }),
    );
    expect(swRes.status).toBe(401);

    const manifestRes = await proxy(
      new NextRequest('https://personal.jyotirmoyb.com/manifest.webmanifest', {
        headers: { 'x-vercel-forwarded-for': '203.0.114.10' },
      }),
    );
    expect(manifestRes.status).toBe(401);
  });

  it('enforces explicit exception routes (/api/cron/*, /api/ingest/*, /book/<slug>) and their toggles', async () => {
    // 1. /api/cron/* is enabled by default and requires CRON_SECRET bearer header
    const unauthCron = await cronGet(
      new NextRequest('https://personal.jyotirmoyb.com/api/cron/cleanup'),
      { params: Promise.resolve({ task: ['cleanup'] }) },
    );
    expect(unauthCron.status).toBe(401);

    const authCron = await cronGet(
      new NextRequest('https://personal.jyotirmoyb.com/api/cron/cleanup', {
        headers: { authorization: 'Bearer cron_secret_test_token_1234567890' },
      }),
      { params: Promise.resolve({ task: ['cleanup'] }) },
    );
    expect(authCron.status).toBe(200);

    // 2. /api/ingest/* is disabled by default (403), and works when enabled with a hashed device token
    const disabledIngest = await ingestPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/ingest/homelab-heartbeat', {
        method: 'POST',
        body: JSON.stringify({ node_name: 'pve-01' }),
      }),
      { params: Promise.resolve({ endpoint: 'homelab-heartbeat' }) },
    );
    expect(disabledIngest.status).toBe(403);

    const deviceToken = 'pr_dev_test_token_secret_987654321';
    const tokenHash = await hashPassword(deviceToken);
    await executeSql(
      `insert into app_settings (key, value, is_secret)
       values ('security.exception_ingest_enabled', 'true', false),
              ('security.ingest_device_tokens', $1, true)
       on conflict (key) do update set value = excluded.value`,
      [
        JSON.stringify([
          {
            id: 'dev-1',
            label: 'pve-01',
            endpoint: 'homelab-heartbeat',
            tokenHash,
            createdAt: new Date().toISOString(),
          },
        ]),
      ],
    );

    const enabledIngest = await ingestPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/ingest/homelab-heartbeat', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-device-token': deviceToken,
        },
        body: JSON.stringify({ node_name: 'pve-01', cpu_usage_pct: 22 }),
      }),
      { params: Promise.resolve({ endpoint: 'homelab-heartbeat' }) },
    );
    expect(enabledIngest.status).toBe(200);

    // 3. /book/<slug> is disabled by default (403), and works with CAPTCHA when enabled even from a locked subnet
    const disabledBook = await bookGet(
      new NextRequest('https://personal.jyotirmoyb.com/api/book/consultation'),
      { params: Promise.resolve({ slug: 'consultation' }) },
    );
    expect(disabledBook.status).toBe(403);

    await executeSql(
      `insert into app_settings (key, value, is_secret)
       values ('security.exception_booking_enabled', 'true', false)
       on conflict (key) do update set value = excluded.value`,
    );

    const crossOriginBookPost = await bookPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/book/consultation', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.example',
        },
        body: JSON.stringify({
          clientName: 'Aarav Mehta',
          clientEmail: 'aarav@example.com',
          startsAt: '2026-12-15T10:00:00.000Z',
          captchaToken: 'turnstile_valid_test_token_12345',
        }),
      }),
      { params: Promise.resolve({ slug: 'consultation' }) },
    );
    expect(crossOriginBookPost.status).toBe(403);

    const enabledBookPost = await bookPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/book/consultation', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://personal.jyotirmoyb.com',
        },
        body: JSON.stringify({
          clientName: 'Aarav Mehta',
          clientEmail: 'aarav@example.com',
          startsAt: '2026-12-15T10:00:00.000Z',
          captchaToken: 'turnstile_valid_test_token_12345',
        }),
      }),
      { params: Promise.resolve({ slug: 'consultation' }) },
    );
    expect(enabledBookPost.status).toBe(201);
  });

  it('verifies service worker never caches private content when logged out and /lock meets mobile & accessibility checks', async () => {
    const swCode = await fs.readFile(path.join(process.cwd(), 'public', 'sw.js'), 'utf8');
    // Must not precache during install
    expect(swCode).toContain('let isSessionAuthenticated = false');
    expect(swCode).toContain("type === 'SESSION_AUTHENTICATED'");
    expect(swCode).toContain("type === 'LOGOUT_PURGE'");
    expect(swCode).toContain('response.status === 401');
    expect(swCode).toContain('if (!isSessionAuthenticated || !ALLOWED_STATIC_ASSETS.includes(url.pathname))');

    const lockCode = await fs.readFile(
      path.join(process.cwd(), 'app', 'lock', 'LockClient.tsx'),
      'utf8',
    );
    // Mobile-first and Lighthouse accessibility requirements
    expect(lockCode).toContain('current-password');
    expect(lockCode).toContain('autoCapitalize="none"');
    expect(lockCode).toContain('text-base'); // >= 16px prevents iOS zoom on focus
    expect(lockCode).toContain('safe-area-inset-top');
    expect(lockCode).toContain('safe-area-inset-bottom');
    expect(lockCode).toContain('role="alert"');
    expect(lockCode).toContain('aria-live="assertive"');
    expect(lockCode).toContain("e.key === 'Escape'");

    const robotsCode = await fs.readFile(path.join(process.cwd(), 'public', 'robots.txt'), 'utf8');
    expect(robotsCode).toContain('User-agent: *');
    expect(robotsCode).toContain('Disallow: /');
  });
});
