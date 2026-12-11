import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { executeSql } from '../src/db/index';
import { createDatabaseSessionOnLogin } from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME, signSessionToken } from '../src/lib/auth-token';
import {
  extractSafeSqlOperation,
  getDbObservabilitySnapshot,
  recordDbQueryLatency,
  resetObservabilityMetricsForTests,
} from '../src/lib/observability';
import {
  sanitizeClientErrorPayload,
  shouldSampleClientError,
} from '../src/lib/client-error-reporter';
import { POST as clientErrorPost } from '../app/api/telemetry/client-error/route';
import { GET as healthGet } from '../app/api/health/route';

let userToken = '';
let userCsrf = '';

describe('Enhancement 12 — Observability, DB Latency Metrics & Sanitised Client Errors', () => {
  beforeAll(async () => {
    process.env.SESSION_SECRET = 'test-session-secret-enhancement-12-32chars!';
    process.env.SITE_PASSWORD = 'site-password-test-12';
    process.env.ADMIN_PASSWORD = 'admin-password-test-12';
    process.env.CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 12).toString('base64');
    delete process.env.POSTGRES_URL;
    delete process.env.DATABASE_URL;
    await ensureDatabaseMigrated();

    const userSess = await createDatabaseSessionOnLogin({
      role: 'user',
      rawIp: '203.0.113.20',
      userAgent: 'Vitest',
    });
    userToken = await signSessionToken('user', {
      sid: userSess.sid,
      maxAgeSeconds: userSess.maxAgeSeconds,
    });
    userCsrf = userSess.csrfToken;
  });

  it('tracks DB latency percentiles and slow queries without SQL parameter values', async () => {
    resetObservabilityMetricsForTests();
    expect(extractSafeSqlOperation(`select id from home_items where secret = 'super-private'`)).toBe(
      'SELECT home_items',
    );

    recordDbQueryLatency({ durationMs: 12, sqlText: 'select id from kitchen_items', ok: true });
    recordDbQueryLatency({ durationMs: 24, sqlText: 'update bills set amount = $1', ok: true });
    recordDbQueryLatency({ durationMs: 310, sqlText: 'select * from audit_log', ok: true });

    const snap = getDbObservabilitySnapshot();
    expect(snap.sampleCount).toBe(3);
    expect(snap.slowQueryCount).toBe(1);
    expect(snap.p50Ms).toBe(24);
    expect(snap.p99Ms).toBe(310);
    expect(snap.recentSlowQueries[0].operation).toBe('SELECT audit_log');

    const healthRes = await healthGet(
      new NextRequest('https://personal.jyotirmoyb.com/api/health', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${userToken}` },
      }),
    );
    expect(healthRes.status).toBe(200);
    const healthJson = await healthRes.json();
    expect(healthJson.latencyMetrics.sampleCount).toBeGreaterThanOrEqual(3);
  });

  it('strips field values, emails, tokens, and query params before writing client.error to audit_log', async () => {
    expect(shouldSampleClientError(0.25, () => 0.1)).toBe(true);
    expect(shouldSampleClientError(0.25, () => 0.9)).toBe(false);

    const sanitised = sanitizeClientErrorPayload({
      name: 'TypeError',
      message:
        'Failed saving password=SuperSecret123 for alice@example.com with "My Bank Account 9988" Bearer eyJhbGciOiJIUzI1NiJ9.aaa.bbb',
      route: '/personal/money/bills?token=secret123#section',
      stack: 'at saveBill (https://personal.jyotirmoyb.com/app/main.js?v=1:42:10)',
      source: 'window.error',
    });

    expect(sanitised.route).toBe('/personal/money/bills');
    expect(sanitised.message).not.toContain('SuperSecret123');
    expect(sanitised.message).not.toContain('alice@example.com');
    expect(sanitised.message).not.toContain('My Bank Account');
    expect(sanitised.message).not.toContain('eyJhbGciOiJIUzI1NiJ9');

    const unauth = await clientErrorPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/telemetry/client-error', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'test' }),
      }),
    );
    expect(unauth.status).toBe(401);

    const postRes = await clientErrorPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/telemetry/client-error', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://personal.jyotirmoyb.com',
          cookie: `${SESSION_COOKIE_NAME}=${userToken}`,
          'x-csrf-token': userCsrf,
        },
        body: JSON.stringify({
          name: 'RangeError',
          message: 'Crash reading pin=1234 for user@test.org with "Sensitive Title"',
          route: '/personal/vault/notes?secret=xyz',
          source: 'react.error_boundary',
        }),
      }),
    );
    expect(postRes.status).toBe(201);

    const auditRows = await executeSql<{ target: string; meta: Record<string, unknown> }>(
      `select target, meta from audit_log where action = 'client.error' order by id desc limit 1`,
    );
    expect(auditRows.rows[0].target).toBe('/personal/vault/notes');
    const serialized = JSON.stringify(auditRows.rows[0].meta);
    expect(serialized).not.toContain('1234');
    expect(serialized).not.toContain('user@test.org');
    expect(serialized).not.toContain('Sensitive Title');
    expect(serialized).not.toContain('secret=xyz');
  });
});
