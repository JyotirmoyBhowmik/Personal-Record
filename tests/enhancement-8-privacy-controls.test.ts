import { beforeAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import {
  createDatabaseSessionOnLogin,
  getSecurityGateConfig,
  parseDeviceLabelFromUserAgent,
  verifyDatabaseSession,
} from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME, signSessionToken } from '../src/lib/auth-token';
import { POST as logoutPost } from '../app/api/auth/logout/route';
import { GET as sessionsGet, POST as sessionsPost } from '../app/api/auth/sessions/route';
import { GET as sessionGet } from '../app/api/auth/session/route';
import { POST as adminSecurityPost } from '../app/api/admin/security/route';

beforeAll(async () => {
  process.env.SESSION_SECRET = 'test-session-secret-32-chars-minimum-12345';
  process.env.SITE_PASSWORD = 'site-password-test';
  process.env.ADMIN_PASSWORD = 'admin-password-test';
  delete process.env.LOCAL_DEV_NO_GATE;
  await ensureDatabaseMigrated();
});

describe('Enhancement 8 — Privacy Controls', () => {
  it('parses human-readable device labels from User-Agent headers', () => {
    expect(
      parseDeviceLabelFromUserAgent(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      ),
    ).toBe('Chrome on macOS');
    expect(
      parseDeviceLabelFromUserAgent(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      ),
    ).toBe('Safari on iPhone');
    expect(parseDeviceLabelFromUserAgent('Playwright/1.50 HeadlessChrome/131.0')).toBe(
      'Automated Browser',
    );
  });

  it('tracks device_label and last_seen_at, lists active sessions, and revokes single or other sessions', async () => {
    const s1 = await createDatabaseSessionOnLogin({
      role: 'user',
      rawIp: '203.0.113.10',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0 Safari/537.36',
    });
    const s2 = await createDatabaseSessionOnLogin({
      role: 'user',
      rawIp: '203.0.113.20',
      userAgent: 'Mozilla/5.0 (Linux; Android 14) Firefox/130.0',
    });

    const token1 = await signSessionToken('user', {
      sid: s1.sid,
      maxAgeSeconds: s1.maxAgeSeconds,
    });

    // Unauthenticated access to /api/auth/sessions must fail with 401
    const unauthRes = await sessionsGet(
      new NextRequest('https://personal.jyotirmoyb.com/api/auth/sessions'),
    );
    expect(unauthRes.status).toBe(401);

    // List active sessions as s1
    const listRes = await sessionsGet(
      new NextRequest('https://personal.jyotirmoyb.com/api/auth/sessions', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token1}` },
      }),
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      ok: boolean;
      idleLockMinutes: number;
      sessions: Array<{
        id: string;
        deviceLabel: string;
        lastSeenAt: string;
        isCurrent: boolean;
      }>;
    };
    expect(listJson.ok).toBe(true);
    expect(listJson.idleLockMinutes).toBeGreaterThanOrEqual(0);
    const row1 = listJson.sessions.find((s) => s.id === s1.sid);
    const row2 = listJson.sessions.find((s) => s.id === s2.sid);
    expect(row1?.deviceLabel).toBe('Chrome on macOS');
    expect(row1?.isCurrent).toBe(true);
    expect(row2?.deviceLabel).toBe('Firefox on Android');
    expect(row2?.isCurrent).toBe(false);
    expect(typeof row1?.lastSeenAt).toBe('string');

    // Revoke s2 from s1
    const revokeRes = await sessionsPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/auth/sessions', {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${token1}`,
          origin: 'https://personal.jyotirmoyb.com',
          'x-csrf-token': s1.csrfToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'revoke-session', sessionId: s2.sid }),
      }),
    );
    expect(revokeRes.status).toBe(200);

    const token2 = await signSessionToken('user', {
      sid: s2.sid,
      maxAgeSeconds: s2.maxAgeSeconds,
    });
    const verified2 = await verifyDatabaseSession(
      new Headers({ cookie: `${SESSION_COOKIE_NAME}=${token2}` }),
    );
    expect(verified2).toBeNull();
  });

  it('supports Lock Now (revokeAll: true) revoking all sessions and emitting Clear-Site-Data', async () => {
    const sA = await createDatabaseSessionOnLogin({
      role: 'user',
      rawIp: '203.0.113.30',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0) Edg/131.0',
    });
    const sB = await createDatabaseSessionOnLogin({
      role: 'admin',
      rawIp: '203.0.113.31',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605.1.15',
    });
    const tokenA = await signSessionToken('user', {
      sid: sA.sid,
      maxAgeSeconds: sA.maxAgeSeconds,
    });
    const tokenB = await signSessionToken('admin', {
      sid: sB.sid,
      maxAgeSeconds: sB.maxAgeSeconds,
    });

    const lockRes = await logoutPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/auth/logout', {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${tokenA}`,
          origin: 'https://personal.jyotirmoyb.com',
          'x-csrf-token': sA.csrfToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ revokeAll: true }),
      }),
    );
    expect(lockRes.status).toBe(200);
    expect(lockRes.headers.get('clear-site-data')).toContain('"storage"');
    const lockJson = (await lockRes.json()) as { revokedAll?: boolean; clearLocalCache?: boolean };
    expect(lockJson.revokedAll).toBe(true);
    expect(lockJson.clearLocalCache).toBe(true);

    const checkA = await verifyDatabaseSession(
      new Headers({ cookie: `${SESSION_COOKIE_NAME}=${tokenA}` }),
    );
    const checkB = await verifyDatabaseSession(
      new Headers({ cookie: `${SESSION_COOKIE_NAME}=${tokenB}` }),
    );
    expect(checkA).toBeNull();
    expect(checkB).toBeNull();
  });

  it('persists configurable idleLockMinutes via Admin Security and exposes it in /api/auth/session', async () => {
    const adminSess = await createDatabaseSessionOnLogin({
      role: 'admin',
      rawIp: '203.0.113.40',
      userAgent: 'Mozilla/5.0 Chrome/131.0',
    });
    const adminToken = await signSessionToken('admin', {
      sid: adminSess.sid,
      maxAgeSeconds: adminSess.maxAgeSeconds,
    });

    const updateRes = await adminSecurityPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/admin/security', {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          origin: 'https://personal.jyotirmoyb.com',
          'x-csrf-token': adminSess.csrfToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'update-config', idleLockMinutes: 15 }),
      }),
    );
    expect(updateRes.status).toBe(200);

    const cfg = await getSecurityGateConfig();
    expect(cfg.idleLockMinutes).toBe(15);

    const sessionRes = await sessionGet(
      new NextRequest('https://personal.jyotirmoyb.com/api/auth/session', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      }),
    );
    expect(sessionRes.status).toBe(200);
    const sessionJson = (await sessionRes.json()) as { idleLockMinutes?: number };
    expect(sessionJson.idleLockMinutes).toBe(15);

    // Restore default 30m
    await executeSql(
      `update app_settings set value = '30' where key = 'security.idle_lock_minutes'`,
    );
  });
});
