import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const blobPutMock = vi.fn();
const blobDelMock = vi.fn();

vi.mock('@vercel/blob', () => ({
  put: (...args: unknown[]) => blobPutMock(...args),
  del: (...args: unknown[]) => blobDelMock(...args),
  get: vi.fn(),
}));

import { GET as goliveGet, POST as golivePost } from '../app/api/admin/golive/route';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import {
  clearAllCachedSessions,
  createDatabaseSessionOnLogin,
  hashPassword,
} from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME, signSessionToken } from '../src/lib/auth-token';

const BASE = 'https://personal.jyotirmoyb.com';

const SENTINEL_SECRETS = {
  sessionSecret: 'issue5_golive_session_secret_minimum_32_bytes_secret',
  dbPassword: 'supersecret_pg_password_xyz',
  cronSecret: 'supersecret_cron_bearer_token_999',
  blobToken: 'vercel_blob_rw_secret_token_abcdef',
  vapidPrivate: 'vapid_private_key_do_not_expose_12345',
  configKey: crypto.randomBytes(32).toString('base64'),
};

describe('Issue 5 — Admin Go-Live Diagnostics (/admin/golive & /api/admin/golive)', () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.SESSION_SECRET = SENTINEL_SECRETS.sessionSecret;
    process.env.CONFIG_ENCRYPTION_KEY = SENTINEL_SECRETS.configKey;
    process.env.CRON_SECRET = SENTINEL_SECRETS.cronSecret;
    process.env.BLOB_READ_WRITE_TOKEN = SENTINEL_SECRETS.blobToken;
    process.env.VAPID_PUBLIC_KEY = 'BPublicKeyDemoValue';
    process.env.VAPID_PRIVATE_KEY = SENTINEL_SECRETS.vapidPrivate;
    process.env.VAPID_SUBJECT = 'mailto:alerts@example.com';
    process.env.SITE_PASSWORD_HASH = await hashPassword('GoLiveSite!2026');
    process.env.ADMIN_PASSWORD_HASH = await hashPassword('GoLiveAdmin!2026');
    await ensureDatabaseMigrated();
  });

  afterEach(() => {
    clearAllCachedSessions();
    blobPutMock.mockReset();
    blobDelMock.mockReset();
    vi.restoreAllMocks();
  });

  it('enforces Level 3 elevation and CSRF on /api/admin/golive', async () => {
    // 1. Unauthenticated -> 401
    const unauthRes = await goliveGet(new NextRequest(`${BASE}/api/admin/golive`));
    expect(unauthRes.status).toBe(401);

    // 2. Level 1 non-admin session -> 403
    const l1 = await createDatabaseSessionOnLogin({
      role: 'user',
      rawIp: '198.51.100.201',
      userAgent: 'Vitest',
    });
    const l1Token = await signSessionToken('user', {
      sid: l1.sid,
      maxAgeSeconds: l1.maxAgeSeconds,
    });
    const l1Get = await goliveGet(
      new NextRequest(`${BASE}/api/admin/golive`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${l1Token}` },
      }),
    );
    expect(l1Get.status).toBe(403);

    // 3. Level 3 admin POST without CSRF -> 403
    const admin = await createDatabaseSessionOnLogin({
      role: 'admin',
      rawIp: '198.51.100.202',
      userAgent: 'Vitest',
    });
    const adminToken = await signSessionToken('admin', {
      sid: admin.sid,
      maxAgeSeconds: admin.maxAgeSeconds,
    });
    const noCsrfPost = await golivePost(
      new NextRequest(`${BASE}/api/admin/golive`, {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          origin: BASE,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'refresh_all' }),
      }),
    );
    expect(noCsrfPost.status).toBe(403);
  });

  it('returns all 9 production checks for Level 3 admin with zero secret leakage', async () => {
    const admin = await createDatabaseSessionOnLogin({
      role: 'admin',
      rawIp: '198.51.100.203',
      userAgent: 'Vitest',
    });
    const adminToken = await signSessionToken('admin', {
      sid: admin.sid,
      maxAgeSeconds: admin.maxAgeSeconds,
    });

    const res = await goliveGet(
      new NextRequest(`${BASE}/api/admin/golive`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      report: {
        checks: Array<{ id: string; status: string; summary: string }>;
      };
    };
    expect(body.ok).toBe(true);
    const ids = body.report.checks.map((c) => c.id);
    expect(ids).toEqual([
      'env_vars',
      'region_alignment',
      'blob_privacy',
      'backup_freshness',
      'vapid_keys',
      'test_email',
      'cron_last_run',
      'db_size',
      'table_counts',
    ]);

    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain(SENTINEL_SECRETS.sessionSecret);
    expect(serialized).not.toContain(SENTINEL_SECRETS.cronSecret);
    expect(serialized).not.toContain(SENTINEL_SECRETS.blobToken);
    expect(serialized).not.toContain(SENTINEL_SECRETS.vapidPrivate);
    expect(serialized).not.toContain(SENTINEL_SECRETS.configKey);
    expect(serialized).toContain('CRON_SECRET');
    expect(serialized).toContain('VAPID_PRIVATE_KEY');
  });

  it('runs check_region, purge_expired_rate_limits, and run_blob_privacy_probe Test now actions', async () => {
    const admin = await createDatabaseSessionOnLogin({
      role: 'admin',
      rawIp: '198.51.100.204',
      userAgent: 'Vitest',
    });
    const adminToken = await signSessionToken('admin', {
      sid: admin.sid,
      maxAgeSeconds: admin.maxAgeSeconds,
    });

    // Seed an expired rate_limits row (> 1 hour old)
    await executeSql(`delete from rate_limits where key = 'golive-test-expired'`);
    await executeSql(
      `insert into rate_limits (key, subnet, window_start, count)
       values ('golive-test-expired', '198.51.100.0/24', now() - interval '2 hours', 3)`,
    );

    const purgeRes = await golivePost(
      new NextRequest(`${BASE}/api/admin/golive`, {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          origin: BASE,
          'x-csrf-token': admin.csrfToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'purge_expired_rate_limits' }),
      }),
    );
    expect(purgeRes.status).toBe(200);
    const purgeBody = (await purgeRes.json()) as {
      ok: boolean;
      result: { deletedCount: number };
    };
    expect(purgeBody.ok).toBe(true);
    expect(purgeBody.result.deletedCount).toBeGreaterThanOrEqual(1);

    // Mock private Blob store returning 403 to unauthenticated fetch
    blobPutMock.mockResolvedValue({
      url: 'https://private-store.blob.vercel-storage.com/_probe/probe.txt',
      pathname: '_probe/probe.txt',
    });
    blobDelMock.mockResolvedValue(undefined);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('Forbidden', { status: 403 }));

    const probeRes = await golivePost(
      new NextRequest(`${BASE}/api/admin/golive`, {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          origin: BASE,
          'x-csrf-token': admin.csrfToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'run_blob_privacy_probe' }),
      }),
    );
    expect(probeRes.status).toBe(200);
    const probeBody = (await probeRes.json()) as {
      ok: boolean;
      result: { isPrivate: boolean; status: string };
      report: { checks: Array<{ id: string; status: string }> };
    };
    expect(probeBody.ok).toBe(true);
    expect(probeBody.result.isPrivate).toBe(true);
    expect(probeBody.report.checks.find((c) => c.id === 'blob_privacy')?.status).toBe('pass');
    expect(blobDelMock).toHaveBeenCalledTimes(1);

    const regionRes = await golivePost(
      new NextRequest(`${BASE}/api/admin/golive`, {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          origin: BASE,
          'x-csrf-token': admin.csrfToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'check_region' }),
      }),
    );
    expect(regionRes.status).toBe(200);
    expect(((await regionRes.json()) as { ok: boolean }).ok).toBe(true);
  });
});
