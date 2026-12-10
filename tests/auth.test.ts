import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildClearSessionCookieHeader,
  buildSessionSetCookieHeader,
  sanitizeRedirectPath,
  signSessionToken,
  verifySessionToken,
} from '../src/lib/auth-token';
import {
  authenticateGatePassword,
  claimFirstRunPassword,
  decryptServerConfig,
  encryptServerConfig,
  getPasswordGateStatus,
  hashPassword,
  verifyPassword,
  verifySameOriginRequest,
} from '../src/lib/auth-server';

describe('Server-Side Password Gate & Session Security', () => {
  const originalSiteHash = process.env.SITE_PASSWORD_HASH;
  const originalAdminHash = process.env.ADMIN_PASSWORD_HASH;
  const originalConfigKey = process.env.CONFIG_ENCRYPTION_KEY;

  afterEach(() => {
    if (originalSiteHash === undefined) delete process.env.SITE_PASSWORD_HASH;
    else process.env.SITE_PASSWORD_HASH = originalSiteHash;
    if (originalAdminHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
    else process.env.ADMIN_PASSWORD_HASH = originalAdminHash;
    if (originalConfigKey === undefined) delete process.env.CONFIG_ENCRYPTION_KEY;
    else process.env.CONFIG_ENCRYPTION_KEY = originalConfigKey;
    const g = globalThis as { __PR_CLAIMED_PASSWORD_HASH__?: string | null };
    g.__PR_CLAIMED_PASSWORD_HASH__ = null;
  });

  it('hashes and verifies passwords via salted scrypt and rejects invalid inputs', async () => {
    const hash1 = await hashPassword('Architect!2026');
    const hash2 = await hashPassword('Architect!2026');
    expect(hash1.startsWith('scrypt$16384$8$1$')).toBe(true);
    expect(hash1).not.toBe(hash2); // unique random salt per hash

    expect(await verifyPassword('Architect!2026', hash1)).toBe(true);
    expect(await verifyPassword('wrong-password', hash1)).toBe(false);
    expect(await verifyPassword('Architect!2026', 'invalid-format')).toBe(false);
    await expect(hashPassword('short')).rejects.toThrow(/at least|between 8/i);
  });

  it('signs and verifies HMAC-SHA256 session tokens and enforces SESSION_VERSION and expiry', async () => {
    const secret = crypto.randomBytes(32).toString('base64');
    const now = 1_750_000_000;

    const token = await signSessionToken('admin', {
      secret,
      sessionVersion: '1',
      maxAgeSeconds: 3600,
      nowSeconds: now,
    });

    const verified = await verifySessionToken(token, {
      secret,
      expectedVersion: '1',
      nowSeconds: now + 60,
    });
    expect(verified).toEqual({
      role: 'admin',
      v: '1',
      iat: now,
      exp: now + 3600,
    });

    // Bumping SESSION_VERSION immediately revokes all older tokens
    expect(
      await verifySessionToken(token, {
        secret,
        expectedVersion: '2',
        nowSeconds: now + 60,
      }),
    ).toBeNull();

    // Expired tokens are rejected
    expect(
      await verifySessionToken(token, {
        secret,
        expectedVersion: '1',
        nowSeconds: now + 3601,
      }),
    ).toBeNull();

    // Tampered token or wrong secret is rejected
    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(await verifySessionToken(tampered, { secret, expectedVersion: '1', nowSeconds: now + 60 })).toBeNull();
    expect(
      await verifySessionToken(token, {
        secret: crypto.randomBytes(32).toString('base64'),
        expectedVersion: '1',
        nowSeconds: now + 60,
      }),
    ).toBeNull();
  });

  it('sanitizes post-login redirect paths and blocks open redirects', () => {
    expect(sanitizeRedirectPath('/personal/notes-vault?tab=all')).toBe('/personal/notes-vault?tab=all');
    expect(sanitizeRedirectPath('/settings')).toBe('/settings');
    expect(sanitizeRedirectPath('//evil.example/steal')).toBe('/');
    expect(sanitizeRedirectPath('/\\evil.example')).toBe('/');
    expect(sanitizeRedirectPath('https://evil.example/phish')).toBe('/');
    expect(sanitizeRedirectPath('javascript:alert(1)')).toBe('/');
    expect(sanitizeRedirectPath('/login?next=/')).toBe('/');
    expect(sanitizeRedirectPath('/ok\r\nSet-Cookie: bad=1')).toBe('/');
  });

  it('enforces one-time first-run claim and gives env password hashes strict precedence', async () => {
    delete process.env.SITE_PASSWORD_HASH;
    delete process.env.ADMIN_PASSWORD_HASH;

    const before = await getPasswordGateStatus();
    expect(before.needsFirstRunSetup).toBe(true);

    const firstClaim = await claimFirstRunPassword('FirstRun#Pass99');
    expect(firstClaim.ok).toBe(true);

    // Second claim must fail once locked
    const secondClaim = await claimFirstRunPassword('Another#Pass99');
    expect(secondClaim.ok).toBe(false);

    expect(await authenticateGatePassword('FirstRun#Pass99')).toEqual({ ok: true, role: 'admin' });
    expect(await authenticateGatePassword('wrong')).toEqual({ ok: false });

    // Configured env SITE_PASSWORD_HASH / ADMIN_PASSWORD_HASH always overrides claimed hash
    process.env.SITE_PASSWORD_HASH = await hashPassword('EnvSite#Pass2026');
    process.env.ADMIN_PASSWORD_HASH = await hashPassword('EnvAdmin#Pass2026');

    expect(await authenticateGatePassword('FirstRun#Pass99')).toEqual({ ok: false });
    expect(await authenticateGatePassword('EnvSite#Pass2026')).toEqual({ ok: true, role: 'user' });
    expect(await authenticateGatePassword('EnvAdmin#Pass2026')).toEqual({ ok: true, role: 'admin' });
  });

  it('validates strict Origin match and per-session CSRF headers and emits secure cookie attributes', () => {
    const sameOrigin = new Headers({
      host: 'personal.jyotirmoyb.com',
      origin: 'https://personal.jyotirmoyb.com',
    });
    expect(verifySameOriginRequest(sameOrigin)).toBe(true);

    const crossOrigin = new Headers({
      host: 'personal.jyotirmoyb.com',
      origin: 'https://attacker.example',
    });
    expect(verifySameOriginRequest(crossOrigin)).toBe(false);

    const nullOrigin = new Headers({
      host: 'personal.jyotirmoyb.com',
      origin: 'null',
    });
    expect(verifySameOriginRequest(nullOrigin)).toBe(false);

    const withoutOrigin = new Headers({
      host: 'personal.jyotirmoyb.com',
      'x-requested-with': 'fetch',
    });
    expect(verifySameOriginRequest(withoutOrigin)).toBe(false);

    const httpsCookie = buildSessionSetCookieHeader('tok.sig', { secure: true });
    expect(httpsCookie).toContain('__Host-session=tok.sig');
    expect(httpsCookie).toContain('HttpOnly');
    expect(httpsCookie).toContain('Secure');
    expect(httpsCookie).toContain('SameSite=Strict');
    expect(httpsCookie).toContain('Path=/');

    const cleared = buildClearSessionCookieHeader(true);
    expect(cleared).toContain('__Host-session=');
    expect(cleared).toContain('Max-Age=0');
  });

  it('encrypts and decrypts server configuration using AES-256-GCM and rejects tampering', () => {
    process.env.CONFIG_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    const ciphertext = encryptServerConfig('telegram-secret-config');
    expect(ciphertext).not.toContain('telegram-secret-config');
    expect(decryptServerConfig(ciphertext)).toBe('telegram-secret-config');

    const tampered = `${ciphertext.slice(0, -2)}zz`;
    expect(() => decryptServerConfig(tampered)).toThrow();
  });
});
