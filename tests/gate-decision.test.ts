import { NextRequest } from 'next/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as loginPost } from '../app/api/auth/login/route';
import { proxy } from '../proxy';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { hashPassword } from '../src/lib/auth-server';
import {
  SESSION_COOKIE_NAME,
  signSessionToken,
} from '../src/lib/auth-token';
import {
  checkGateEnvironmentConfig,
  evaluateGateDecision,
  isLocalDevNoGateAllowed,
} from '../src/lib/gate-decision';

describe('STEP 3: Fail-Closed Gate Decision Engine & Form Login Verification', () => {
  let validSiteHash = '';
  let validAdminHash = '';
  const validSessionSecret = 'unit_test_session_secret_at_least_32_bytes_long';
  const validConfigEncryptionKey = Buffer.alloc(32, 0x42).toString('base64');
  const validDatabaseUrl = 'postgresql://pglite@pglite.local:5432/personal_record';

  const makeValidEnv = (overrides: Record<string, string | undefined> = {}) => ({
    NODE_ENV: 'production',
    SESSION_SECRET: validSessionSecret,
    SITE_PASSWORD_HASH: validSiteHash,
    ADMIN_PASSWORD_HASH: validAdminHash,
    CONFIG_ENCRYPTION_KEY: validConfigEncryptionKey,
    DATABASE_URL: validDatabaseUrl,
    SESSION_VERSION: '1',
    CRON_SECRET: 'cron_secret_test_value_1234567890',
    ...overrides,
  });

  beforeAll(async () => {
    await ensureDatabaseMigrated();
    validSiteHash = await hashPassword('GateUnitSitePass!2026');
    validAdminHash = await hashPassword('GateUnitAdminPass!2026');
  });

  it('1. No cookie: redirects HTML pages (307 -> /lock) and returns 401 for /api/*, /_next/static/*, /manifest.webmanifest, /sw.js, and *.map', async () => {
    const env = makeValidEnv();

    const pageDecision = await evaluateGateDecision(
      {
        pathname: '/personal/money/bills',
        search: '?tab=dues',
        method: 'GET',
        headers: new Headers(),
        cookieToken: undefined,
      },
      { env },
    );
    expect(pageDecision.action).toBe('redirect_lock');
    if (pageDecision.action === 'redirect_lock') {
      expect(pageDecision.status).toBe(307);
      expect(pageDecision.location).toBe('/lock?next=%2Fpersonal%2Fmoney%2Fbills%3Ftab%3Ddues');
    }

    for (const protectedPath of [
      '/api/records',
      '/api/health',
      '/_next/static/chunks/main-app.js',
      '/_next/data/build-id/index.json',
      '/_next/image?url=%2Ficon.svg&w=64&q=75',
      '/manifest.webmanifest',
      '/sw.js',
      '/chunks/bundle.js.map',
      '/icon.svg',
    ]) {
      const decision = await evaluateGateDecision(
        {
          pathname: protectedPath,
          search: '',
          method: 'GET',
          headers: new Headers(),
          cookieToken: undefined,
        },
        { env },
      );
      expect(decision.action).toBe('unauthorized_401');
      if (decision.action === 'unauthorized_401') {
        expect(decision.status).toBe(401);
      }
    }
  });

  it('2. Bad signature: rejects forged or tampered JWT cookies with 307 / 401', async () => {
    const env = makeValidEnv();
    const validToken = await signSessionToken('admin', {
      secret: validSessionSecret,
      sid: '11111111-1111-4111-8111-111111111111',
      sessionVersion: '1',
    });
    const forgedToken = await signSessionToken('admin', {
      secret: 'attacker_different_secret_key_32_bytes_long',
      sid: '11111111-1111-4111-8111-111111111111',
      sessionVersion: '1',
    });
    const parts = validToken.split('.');
    const corruptedToken = `${parts[0]}.${parts[1]}.badSignatureBytes123`;

    for (const badCookie of [forgedToken, corruptedToken]) {
      const htmlDecision = await evaluateGateDecision(
        {
          pathname: '/settings',
          search: '',
          method: 'GET',
          headers: new Headers(),
          cookieToken: badCookie,
        },
        {
          env,
          isSessionActiveInDb: async () => true,
        },
      );
      expect(htmlDecision.action).toBe('redirect_lock');

      const apiDecision = await evaluateGateDecision(
        {
          pathname: '/api/health',
          search: '',
          method: 'GET',
          headers: new Headers(),
          cookieToken: badCookie,
        },
        {
          env,
          isSessionActiveInDb: async () => true,
        },
      );
      expect(apiDecision.action).toBe('unauthorized_401');
    }
  });

  it('3. Expired token: rejects expired JWT cookies even if DB session row is still marked active', async () => {
    const env = makeValidEnv();
    const expiredToken = await signSessionToken('admin', {
      secret: validSessionSecret,
      sid: '22222222-2222-4222-8222-222222222222',
      sessionVersion: '1',
      nowSeconds: Math.floor(Date.now() / 1000) - 90_000,
      maxAgeSeconds: 3600, // expired 86,400 seconds ago
    });

    const decision = await evaluateGateDecision(
      {
        pathname: '/',
        search: '',
        method: 'GET',
        headers: new Headers(),
        cookieToken: expiredToken,
      },
      {
        env,
        isSessionActiveInDb: async () => true,
      },
    );
    expect(decision.action).toBe('redirect_lock');
  });

  it('4. Wrong SESSION_VERSION: bumping SESSION_VERSION immediately invalidates existing tokens', async () => {
    const tokenV1 = await signSessionToken('admin', {
      secret: validSessionSecret,
      sid: '33333333-3333-4333-8333-333333333333',
      sessionVersion: '1',
    });

    // Env now expects SESSION_VERSION = '2'
    const envV2 = makeValidEnv({ SESSION_VERSION: '2' });

    const pageDecision = await evaluateGateDecision(
      {
        pathname: '/admin',
        search: '',
        method: 'GET',
        headers: new Headers(),
        cookieToken: tokenV1,
      },
      {
        env: envV2,
        isSessionActiveInDb: async () => true,
      },
    );
    expect(pageDecision.action).toBe('redirect_lock');

    const staticDecision = await evaluateGateDecision(
      {
        pathname: '/_next/static/chunks/app.js',
        search: '',
        method: 'GET',
        headers: new Headers(),
        cookieToken: tokenV1,
      },
      {
        env: envV2,
        isSessionActiveInDb: async () => true,
      },
    );
    expect(staticDecision.action).toBe('unauthorized_401');
  });

  it('5. Revoked session: rejects valid JWT when sessions row in Postgres is revoked or missing', async () => {
    const env = makeValidEnv();
    const validToken = await signSessionToken('admin', {
      secret: validSessionSecret,
      sid: '44444444-4444-4444-8444-444444444444',
      sessionVersion: '1',
    });

    const revokedDecision = await evaluateGateDecision(
      {
        pathname: '/personal/vault/documents',
        search: '',
        method: 'GET',
        headers: new Headers(),
        cookieToken: validToken,
      },
      {
        env,
        isSessionActiveInDb: async () => false, // Revoked in DB!
      },
    );
    expect(revokedDecision.action).toBe('redirect_lock');

    const activeDecision = await evaluateGateDecision(
      {
        pathname: '/personal/vault/documents',
        search: '',
        method: 'GET',
        headers: new Headers(),
        cookieToken: validToken,
      },
      {
        env,
        isSessionActiveInDb: async () => true, // Active in DB
      },
    );
    expect(activeDecision.action).toBe('allow');
  });

  it('6. Missing or malformed env: returns 503 "Service not configured" for every request and logs variable NAMES only (never values)', async () => {
    const requiredKeys = [
      'SESSION_SECRET',
      'SITE_PASSWORD_HASH',
      'ADMIN_PASSWORD_HASH',
      'CONFIG_ENCRYPTION_KEY',
      'DATABASE_URL',
    ] as const;

    for (const missingKey of requiredKeys) {
      const errorSpy = vi.fn();
      const brokenEnv = makeValidEnv({ [missingKey]: '' });

      for (const path of ['/', '/lock', '/api/health', '/_next/static/chunks/main.js']) {
        const decision = await evaluateGateDecision(
          {
            pathname: path,
            search: '',
            method: 'GET',
            headers: new Headers(),
            cookieToken: undefined,
          },
          {
            env: brokenEnv,
            logger: { error: errorSpy },
          },
        );

        expect(decision.action).toBe('service_unconfigured_503');
        if (decision.action === 'service_unconfigured_503') {
          expect(decision.status).toBe(503);
          expect(decision.missingEnvNames).toContain(missingKey);
          expect(decision.html).toContain('Service not configured');
          expect(decision.html).toContain(missingKey);
          // Must never leak any secret values in 503 HTML
          expect(decision.html).not.toContain(validSessionSecret);
          expect(decision.html).not.toContain(validSiteHash);
        }
      }

      expect(errorSpy).toHaveBeenCalled();
      const loggedOutput = errorSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(loggedOutput).toContain(missingKey);
      expect(loggedOutput).not.toContain(validSessionSecret);
      expect(loggedOutput).not.toContain(validSiteHash);
    }

    // Also verify malformed scrypt hash (e.g., corrupted by double-quoted shell expansion `scrypt$8192...` -> `scrypt`) produces 503
    const corruptedHashEnv = makeValidEnv({ SITE_PASSWORD_HASH: 'scrypt$corrupted' });
    const check = checkGateEnvironmentConfig(corruptedHashEnv);
    expect(check.ok).toBe(false);
    expect(check.missingOrMalformed).toContain('SITE_PASSWORD_HASH');
  });

  it('7. Thrown exception: any runtime error inside gate dependencies fails closed with 503 and NEVER allows', async () => {
    const env = makeValidEnv();
    const validToken = await signSessionToken('admin', {
      secret: validSessionSecret,
      sid: '55555555-5555-4555-8555-555555555555',
      sessionVersion: '1',
    });

    const dbThrowDecision = await evaluateGateDecision(
      {
        pathname: '/personal/money/bills',
        search: '',
        method: 'GET',
        headers: new Headers(),
        cookieToken: validToken,
      },
      {
        env,
        logger: { error: () => {} },
        isSessionActiveInDb: async () => {
          throw new Error('Simulated Neon connection failure');
        },
      },
    );
    expect(dbThrowDecision.action).toBe('service_unconfigured_503');
    expect(dbThrowDecision.action).not.toBe('allow');

    const verifyThrowDecision = await evaluateGateDecision(
      {
        pathname: '/api/records',
        search: '',
        method: 'GET',
        headers: new Headers(),
        cookieToken: validToken,
      },
      {
        env,
        logger: { error: () => {} },
        verifyToken: async () => {
          throw new Error('Simulated crypto failure');
        },
      },
    );
    expect(verifyThrowDecision.action).toBe('service_unconfigured_503');
    expect(verifyThrowDecision.action).not.toBe('allow');
  });

  it('8. LOCAL_DEV_NO_GATE=1 is honored ONLY in local development and strictly ignored on Vercel', () => {
    expect(
      isLocalDevNoGateAllowed({
        NODE_ENV: 'development',
        LOCAL_DEV_NO_GATE: '1',
      }),
    ).toBe(true);

    // Ignored in production
    expect(
      isLocalDevNoGateAllowed({
        NODE_ENV: 'production',
        LOCAL_DEV_NO_GATE: '1',
      }),
    ).toBe(false);

    // Ignored on Vercel even if NODE_ENV=development
    expect(
      isLocalDevNoGateAllowed({
        NODE_ENV: 'development',
        LOCAL_DEV_NO_GATE: '1',
        VERCEL: '1',
      }),
    ).toBe(false);

    expect(
      isLocalDevNoGateAllowed({
        NODE_ENV: 'development',
        LOCAL_DEV_NO_GATE: '1',
        VERCEL_ENV: 'preview',
      }),
    ).toBe(false);
  });

  describe('Standalone HTML /lock & Form POST /api/auth/login', () => {
    const origSiteHash = process.env.SITE_PASSWORD_HASH;
    const origAdminHash = process.env.ADMIN_PASSWORD_HASH;
    const origSessionSecret = process.env.SESSION_SECRET;
    const origConfigEncKey = process.env.CONFIG_ENCRYPTION_KEY;
    const origDatabaseUrl = process.env.DATABASE_URL;
    const origDelay = process.env.LOGIN_FIXED_DELAY_MS;

    beforeEach(async () => {
      process.env.SITE_PASSWORD_HASH = validSiteHash;
      process.env.ADMIN_PASSWORD_HASH = validAdminHash;
      process.env.SESSION_SECRET = validSessionSecret;
      process.env.CONFIG_ENCRYPTION_KEY = validConfigEncryptionKey;
      process.env.DATABASE_URL = validDatabaseUrl;
      process.env.LOGIN_FIXED_DELAY_MS = '5';
      await executeSql('delete from ip_failures');
      await executeSql('delete from ip_blocks');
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
    });

    it('GET /lock returns self-contained HTML with inline CSS, standard <form method="POST" action="/api/auth/login">, and zero /_next/static references', async () => {
      const res = await proxy(new NextRequest('https://personal.jyotirmoyb.com/lock?next=%2Fsettings'));
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/html');
      const html = await res.text();
      expect(html).toContain('<form method="POST" action="/api/auth/login"');
      expect(html).toContain('name="password"');
      expect(html).toContain('value="/settings"');
      expect(html).not.toContain('/_next/static');
    });

    it('POST /api/auth/login accepts application/x-www-form-urlencoded and returns 303 redirect to /lock on wrong password and 303 redirect with __Host-session cookie on right password', async () => {
      const badFormBody = new URLSearchParams({
        password: 'WrongFormPassword',
        next: '/personal/money/bills',
        scope: 'site',
      }).toString();

      const badRes = await loginPost(
        new NextRequest('https://personal.jyotirmoyb.com/api/auth/login', {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            origin: 'https://personal.jyotirmoyb.com',
            'x-vercel-forwarded-for': '198.51.100.88',
          },
          body: badFormBody,
        }),
      );
      expect(badRes.status).toBe(303);
      expect(badRes.headers.get('location')).toContain('/lock?error=invalid');

      const goodFormBody = new URLSearchParams({
        password: 'GateUnitSitePass!2026',
        next: '/personal/money/bills',
        scope: 'site',
      }).toString();

      const goodRes = await loginPost(
        new NextRequest('https://personal.jyotirmoyb.com/api/auth/login', {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            origin: 'https://personal.jyotirmoyb.com',
            'x-vercel-forwarded-for': '198.51.100.88',
          },
          body: goodFormBody,
        }),
      );
      expect(goodRes.status).toBe(303);
      expect(goodRes.headers.get('location')).toBe(
        'https://personal.jyotirmoyb.com/personal/money/bills',
      );
      const setCookie = goodRes.headers.get('set-cookie') || '';
      expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Strict');
    });
  });
});
