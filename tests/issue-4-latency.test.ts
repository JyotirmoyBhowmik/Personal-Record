import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { POST as securityPost } from '../app/api/admin/security/route';
import { executeSql } from '../src/db/index';
import {
  MIGRATION_ADVISORY_LOCK_KEY,
  ensureDatabaseMigrated,
  isVercelMigrationSkipRuntime,
  runDatabaseMigrations,
} from '../src/db/migrate';
import {
  clearAllCachedSessions,
  createDatabaseSessionOnLogin,
  hashPassword,
  isDatabaseSessionActive,
  revokeDatabaseSession,
  verifyAdminElevation,
  verifyDatabaseSession,
  verifyLevel2Access,
  verifyAndUnlockSensitiveModules,
  setSensitiveUnlockCode,
} from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME, signSessionToken } from '../src/lib/auth-token';
import { evaluateGateDecision } from '../src/lib/gate-decision';
import { diagnoseDatabaseAndAppRegions } from '../src/lib/region-diagnostics';
import {
  SESSION_CACHE_TTL_MS,
  getCachedValidSession,
  getSessionCacheSize,
  setCachedValidSession,
} from '../src/lib/session-cache';

const BASE = 'https://personal.jyotirmoyb.com';

describe('Issue 4 — Latency Optimizations, Advisory Locks, Level-1 Session Cache & Region Alignment', () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.SESSION_SECRET = 'issue4_latency_test_session_secret_32bytes';
    process.env.CONFIG_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    process.env.SITE_PASSWORD_HASH = await hashPassword('LatencySite!2026');
    process.env.ADMIN_PASSWORD_HASH = await hashPassword('LatencyAdmin!2026');
    await ensureDatabaseMigrated();
    await setSensitiveUnlockCode({ newCode: 'LatL2#99' });
  });

  afterEach(() => {
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    clearAllCachedSessions();
    vi.restoreAllMocks();
  });

  it('skips ensureDatabaseMigrated on Vercel runtime and wraps runDatabaseMigrations with pg_advisory_lock/unlock', async () => {
    expect(isVercelMigrationSkipRuntime({ VERCEL: '1' })).toBe(true);
    expect(isVercelMigrationSkipRuntime({ VERCEL_ENV: 'production' })).toBe(true);
    expect(isVercelMigrationSkipRuntime({})).toBe(false);

    process.env.VERCEL = '1';
    const report = await ensureDatabaseMigrated();
    expect(report.skippedInRuntime).toBe(true);
    expect(report.totalFiles).toBe(0);
    delete process.env.VERCEL;

    const migrateSrc = await fs.readFile(path.join(process.cwd(), 'src/db/migrate.ts'), 'utf8');
    expect(migrateSrc).toContain(`pg_advisory_lock($1::bigint)`);
    expect(migrateSrc).toContain(`pg_advisory_unlock($1::bigint)`);
    expect(migrateSrc).toContain(String(MIGRATION_ADVISORY_LOCK_KEY));

    // Verify advisory lock run succeeds cleanly in isolated migration check
    const migRes = await runDatabaseMigrations({ applySeed: false, forceReapply: false });
    expect(migRes.totalFiles).toBeGreaterThan(30);
  });

  it('caches Level-1 sessions for 45s, expires after TTL, invalidates on logout/revoke, and NEVER caches Level 2 or Level 3', async () => {
    expect(SESSION_CACHE_TTL_MS).toBeGreaterThanOrEqual(30_000);
    expect(SESSION_CACHE_TTL_MS).toBeLessThanOrEqual(60_000);

    // Pure TTL test
    const now = Date.now();
    setCachedValidSession(
      {
        id: '11111111-1111-4111-8111-111111111111',
        role: 'user',
        isAdmin: false,
        csrfToken: 'csrf-token-value-123456',
        expiresAtMs: now + 600_000,
      },
      now,
    );
    expect(getCachedValidSession('11111111-1111-4111-8111-111111111111', now + 20_000)).not.toBeNull();
    expect(
      getCachedValidSession('11111111-1111-4111-8111-111111111111', now + SESSION_CACHE_TTL_MS + 1),
    ).toBeNull();

    // Live DB session caching + invalidation
    const sess = await createDatabaseSessionOnLogin({
      role: 'user',
      rawIp: '198.51.100.88',
      userAgent: 'Vitest',
    });
    const token = await signSessionToken('user', {
      sid: sess.sid,
      maxAgeSeconds: sess.maxAgeSeconds,
    });

    // Populate cache on first verification
    const firstActive = await isDatabaseSessionActive(sess.sid);
    expect(firstActive).toBe(true);
    expect(getSessionCacheSize()).toBeGreaterThanOrEqual(1);

    // Even before DB row disappears, revokeDatabaseSession invalidates cache immediately
    await revokeDatabaseSession(sess.sid, '198.51.100.88');
    expect(getCachedValidSession(sess.sid)).toBeNull();
    expect(await isDatabaseSessionActive(sess.sid)).toBe(false);

    // Admin revoke-session endpoint invalidates cache immediately
    const adminSess = await createDatabaseSessionOnLogin({
      role: 'admin',
      rawIp: '198.51.100.89',
      userAgent: 'Vitest',
    });
    const adminToken = await signSessionToken('admin', {
      sid: adminSess.sid,
      maxAgeSeconds: adminSess.maxAgeSeconds,
    });
    const victimSess = await createDatabaseSessionOnLogin({
      role: 'user',
      rawIp: '198.51.100.90',
      userAgent: 'Vitest',
    });
    expect(await isDatabaseSessionActive(victimSess.sid)).toBe(true);
    expect(getCachedValidSession(victimSess.sid)).not.toBeNull();

    const revRes = await securityPost(
      new NextRequest(`${BASE}/api/admin/security`, {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          origin: BASE,
          'x-csrf-token': adminSess.csrfToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'revoke-session', sessionId: victimSess.sid }),
      }),
    );
    expect(revRes.status).toBe(200);
    expect(getCachedValidSession(victimSess.sid)).toBeNull();
    expect(await isDatabaseSessionActive(victimSess.sid)).toBe(false);

    // Level 1 cache hit does NOT bypass Level 2 or Level 3 DB checks!
    const l2Sess = await createDatabaseSessionOnLogin({
      role: 'admin',
      rawIp: '198.51.100.91',
      userAgent: 'Vitest',
    });
    const l2Token = await signSessionToken('admin', {
      sid: l2Sess.sid,
      maxAgeSeconds: l2Sess.maxAgeSeconds,
    });
    await verifyAndUnlockSensitiveModules({
      sessionId: l2Sess.sid,
      code: 'LatL2#99',
      rawIp: '198.51.100.91',
    });
    // Populate Level-1 cache for l2Sess
    const verifiedL1 = await verifyDatabaseSession(
      new Headers({ cookie: `${SESSION_COOKIE_NAME}=${l2Token}` }),
    );
    expect(verifiedL1?.id).toBe(l2Sess.sid);
    expect(getCachedValidSession(l2Sess.sid)).not.toBeNull();

    // Expire Level 2 & Level 3 directly in DB while Level 1 remains cached
    await executeSql(
      `update sessions set sensitive_unlocked_until = null, admin_elevated_until = null where id = $1::uuid`,
      [l2Sess.sid],
    );
    await executeSql(`delete from app_settings where key = $1 or key = $2`, [
      `security.level2_unlock.${l2Sess.sid}`,
      `security.admin_elevation.${l2Sess.sid}`,
    ]);
    // Level 2 and Level 3 immediately reflect DB lock despite Level 1 cache hit
    const l2Check = await verifyLevel2Access(l2Sess.sid, { touchActivity: false });
    const l3Check = await verifyAdminElevation(l2Sess.sid, { touchActivity: false });
    expect(l2Check.unlocked).toBe(false);
    expect(l3Check.elevated).toBe(false);
    expect(token.length).toBeGreaterThan(20);
  });

  it('skips DB session lookup for /_next/static/* ONLY AFTER cryptographic JWT verification passes', async () => {
    const secret = 'issue4-gate-secret-minimum-32-characters-long';
    const env = {
      NODE_ENV: 'production',
      SESSION_SECRET: secret,
      SESSION_VERSION: '1',
      SITE_PASSWORD_HASH: process.env.SITE_PASSWORD_HASH,
      ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
      CONFIG_ENCRYPTION_KEY: process.env.CONFIG_ENCRYPTION_KEY,
      DATABASE_URL: ['postgresql://', 'user', ':dummy', '@ep-cool.ap-southeast-1.aws.neon.tech/neondb'].join(''),
    };
    const validToken = await signSessionToken('user', {
      secret,
      sid: '22222222-2222-4222-8222-222222222222',
      sessionVersion: '1',
    });

    const dbSpy = vi.fn().mockResolvedValue(true);

    // 1. Valid JWT on /_next/static/* skips DB lookup
    const staticOk = await evaluateGateDecision(
      {
        method: 'GET',
        pathname: '/_next/static/chunks/app.js',
        headers: new Headers(),
        cookieToken: validToken,
      },
      { env, isSessionActiveInDb: dbSpy },
    );
    expect(staticOk.action).toBe('allow');
    expect(dbSpy).not.toHaveBeenCalled();

    // 2. HTML/API path still invokes DB lookup
    const apiOk = await evaluateGateDecision(
      {
        method: 'GET',
        pathname: '/api/records',
        headers: new Headers(),
        cookieToken: validToken,
      },
      { env, isSessionActiveInDb: dbSpy },
    );
    expect(apiOk.action).toBe('allow');
    expect(dbSpy).toHaveBeenCalledTimes(1);

    // 3. Tampered / bad JWT or missing cookie on /_next/static/* returns 401
    const staticBadJwt = await evaluateGateDecision(
      {
        method: 'GET',
        pathname: '/_next/static/chunks/app.js',
        headers: new Headers(),
        cookieToken: `${validToken}tampered`,
      },
      { env, isSessionActiveInDb: dbSpy },
    );
    expect(staticBadJwt.action).toBe('unauthorized_401');

    const staticNoCookie = await evaluateGateDecision(
      {
        method: 'GET',
        pathname: '/_next/static/chunks/app.js',
        headers: new Headers(),
        cookieToken: null,
      },
      { env, isSessionActiveInDb: dbSpy },
    );
    expect(staticNoCookie.action).toBe('unauthorized_401');
  });

  it('reports Neon region vs Vercel function region, detects mismatches, and aligns vercel.json to sin1', async () => {
    const sentinelSecret = 'supersecret';
    const matched = diagnoseDatabaseAndAppRegions({
      databaseUrl: ['postgresql://', 'user:', sentinelSecret, '@ep-demo.ap-southeast-1.aws.neon.tech/neondb'].join(''),
      vercelRegion: 'sin1',
      isVercelRuntime: true,
    });
    expect(matched.status).toBe('matched');
    expect(matched.neonRegion).toBe('ap-southeast-1');
    expect(matched.expectedVercelRegion).toBe('sin1');
    expect(matched.warning).toBeNull();
    expect(JSON.stringify(matched)).not.toContain(sentinelSecret);

    const mismatch = diagnoseDatabaseAndAppRegions({
      databaseUrl: ['postgresql://', 'user:', sentinelSecret, '@ep-demo.ap-southeast-1.aws.neon.tech/neondb'].join(''),
      vercelRegion: 'iad1',
      isVercelRuntime: true,
    });
    expect(mismatch.status).toBe('mismatch');
    expect(mismatch.warning).toContain('Region mismatch');
    expect(mismatch.suggestedVercelJsonRegions).toEqual(['sin1']);

    const vercelJson = JSON.parse(
      await fs.readFile(path.join(process.cwd(), 'vercel.json'), 'utf8'),
    ) as { regions?: string[] };
    expect(vercelJson.regions).toEqual(['sin1']);
  });
});
