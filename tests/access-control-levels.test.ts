import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as backupPost } from '../app/api/admin/backup/route';
import {
  DELETE as elevateDelete,
  GET as elevateGet,
  POST as elevatePost,
} from '../app/api/admin/elevate/route';
import {
  GET as overviewGet,
  POST as overviewPost,
} from '../app/api/admin/overview/route';
import {
  GET as securityGet,
  POST as securityPost,
} from '../app/api/admin/security/route';
import {
  GET as attachGet,
  POST as attachPost,
} from '../app/api/attachments/[[...id]]/route';
import { POST as loginPost } from '../app/api/auth/login/route';
import { POST as logoutPost } from '../app/api/auth/logout/route';
import {
  DELETE as sensitiveDelete,
  GET as sensitiveGet,
  POST as sensitivePost,
} from '../app/api/auth/sensitive/route';
import { GET as sessionGet } from '../app/api/auth/session/route';
import { POST as importPost } from '../app/api/import/route';
import {
  DELETE as moduleDelete,
  GET as moduleGet,
  PATCH as modulePatch,
  POST as modulePost,
  PUT as modulePut,
} from '../app/api/[module]/[[...rest]]/route';
import { GET as recordsGet, POST as recordsPost } from '../app/api/records/route';
import { GET as refDataGet } from '../app/api/reference-data/route';
import { proxy } from '../proxy';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated, unlockBlockedSubnet } from '../src/db/migrate';
import {
  ADMIN_ELEVATION_TTL_MS,
  SENSITIVE_UNLOCK_TTL_MS,
  hashPassword,
  verifyAdminElevation,
  verifyLevel2Access,
} from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME } from '../src/lib/auth-token';

const BASE = 'https://personal.jyotirmoyb.com';

describe('Three-Level Access Control, Step-Up Auth, CSRF & Route Protection', () => {
  const origEnv = {
    SITE_PASSWORD_HASH: process.env.SITE_PASSWORD_HASH,
    ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
    SESSION_SECRET: process.env.SESSION_SECRET,
    CONFIG_ENCRYPTION_KEY: process.env.CONFIG_ENCRYPTION_KEY,
    DATABASE_URL: process.env.DATABASE_URL,
    LOGIN_FIXED_DELAY_MS: process.env.LOGIN_FIXED_DELAY_MS,
  };

  const sitePass = 'SiteLevel1Pass!2026';
  const adminPass = 'AdminLevel3Pass!2026';
  const level2Code = '7391-Level2-Code';
  let validSiteHash = '';
  let validAdminHash = '';

  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.CONFIG_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    process.env.SESSION_SECRET = 'three_level_access_test_session_secret_32_bytes';
    await ensureDatabaseMigrated();
    validSiteHash = await hashPassword(sitePass);
    validAdminHash = await hashPassword(adminPass);
  }, 20_000);

  beforeEach(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.SITE_PASSWORD_HASH = validSiteHash;
    process.env.ADMIN_PASSWORD_HASH = validAdminHash;
    process.env.SESSION_SECRET = 'three_level_access_test_session_secret_32_bytes';
    process.env.LOGIN_FIXED_DELAY_MS = '1';

    await executeSql('delete from ip_failures');
    await executeSql('delete from ip_blocks');
    await executeSql('delete from auth_attempts');
    await executeSql('delete from audit_log');
    await executeSql('delete from app_settings');
    await executeSql('delete from sessions');
  });

  afterAll(() => {
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  async function loginLevel1(ip = '198.51.100.10', password = sitePass) {
    const res = await loginPost(
      new NextRequest(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: BASE,
          'x-vercel-forwarded-for': ip,
        },
        body: JSON.stringify({ password }),
      }),
    );
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie') || '';
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    const cookieToken = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`))![1];
    const data = (await res.json()) as { sessionId: string; csrfToken: string; role: string };
    expect(data.role).toBe('user');
    return {
      cookie: `${SESSION_COOKIE_NAME}=${cookieToken}`,
      cookieToken,
      sessionId: data.sessionId,
      csrfToken: data.csrfToken,
      ip,
    };
  }

  async function elevateLevel3(
    sess: { cookie: string; csrfToken: string; ip: string },
    password = adminPass,
  ) {
    return elevatePost(
      new NextRequest(`${BASE}/api/admin/elevate`, {
        method: 'POST',
        headers: {
          cookie: sess.cookie,
          origin: BASE,
          'x-csrf-token': sess.csrfToken,
          'content-type': 'application/json',
          'x-vercel-forwarded-for': sess.ip,
        },
        body: JSON.stringify({ password }),
      }),
    );
  }

  it('enforces Level 1 -> 401/403 -> Level 3 -> Expired 403 across all admin & bulk routes', async () => {
    const sess = await loginLevel1('198.51.100.11');
    const authHeaders = {
      cookie: sess.cookie,
      origin: BASE,
      'x-csrf-token': sess.csrfToken,
      'content-type': 'application/json',
      'x-vercel-forwarded-for': sess.ip,
    };

    const routes: Array<() => Promise<Response>> = [
      () => overviewGet(new NextRequest(`${BASE}/api/admin/overview`, { headers: { cookie: '' } })),
      () =>
        overviewPost(
          new NextRequest(`${BASE}/api/admin/overview`, {
            method: 'POST',
            headers: { origin: BASE, 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'save-settings', entries: [] }),
          }),
        ),
      () => securityGet(new NextRequest(`${BASE}/api/admin/security`)),
      () =>
        securityPost(
          new NextRequest(`${BASE}/api/admin/security`, {
            method: 'POST',
            headers: { origin: BASE, 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'update-config' }),
          }),
        ),
      () =>
        backupPost(
          new NextRequest(`${BASE}/api/admin/backup`, {
            method: 'POST',
            headers: { origin: BASE, 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'export' }),
          }),
        ),
      () => refDataGet(new NextRequest(`${BASE}/api/reference-data`)),
      () =>
        importPost(
          new NextRequest(`${BASE}/api/import`, {
            method: 'POST',
            headers: { origin: BASE, 'content-type': 'application/json' },
            body: JSON.stringify({ mode: 'preview', data: {} }),
          }),
        ),
      () => recordsGet(new NextRequest(`${BASE}/api/records`)),
      () =>
        moduleGet(new NextRequest(`${BASE}/api/bills/export`), {
          params: Promise.resolve({ module: 'bills', rest: ['export'] }),
        }),
      () =>
        modulePost(
          new NextRequest(`${BASE}/api/bills/import`, {
            method: 'POST',
            headers: { origin: BASE, 'content-type': 'application/json' },
            body: JSON.stringify({ mode: 'preview', records: [] }),
          }),
          { params: Promise.resolve({ module: 'bills', rest: ['import'] }) },
        ),
    ];

    // 1. No session -> ALL return 401
    for (const call of routes) {
      const res = await call();
      expect(res.status).toBe(401);
    }

    // Also Level 1 admin password cannot bypass Level 1 login gate
    const adminPassAtSiteGate = await loginPost(
      new NextRequest(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: BASE,
          'x-vercel-forwarded-for': '198.51.100.12',
        },
        body: JSON.stringify({ password: adminPass }),
      }),
    );
    expect(adminPassAtSiteGate.status).toBe(401);

    // 2. Level 1 session only -> ALL admin/bulk/reference routes return 403
    const level1Calls: Array<() => Promise<Response>> = [
      () =>
        overviewGet(
          new NextRequest(`${BASE}/api/admin/overview`, { headers: { cookie: sess.cookie } }),
        ),
      () =>
        overviewPost(
          new NextRequest(`${BASE}/api/admin/overview`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ action: 'save-settings', entries: [{ key: 'ai.daily_limit', value: '50' }] }),
          }),
        ),
      () =>
        securityGet(
          new NextRequest(`${BASE}/api/admin/security`, { headers: { cookie: sess.cookie } }),
        ),
      () =>
        securityPost(
          new NextRequest(`${BASE}/api/admin/security`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ action: 'update-config', lockoutHours: 12 }),
          }),
        ),
      () =>
        backupPost(
          new NextRequest(`${BASE}/api/admin/backup`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ action: 'preview', backup: { tables: {} } }),
          }),
        ),
      () => refDataGet(new NextRequest(`${BASE}/api/reference-data`, { headers: { cookie: sess.cookie } })),
      () =>
        importPost(
          new NextRequest(`${BASE}/api/import`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ mode: 'preview', data: { tables: {} } }),
          }),
        ),
      () => recordsGet(new NextRequest(`${BASE}/api/records`, { headers: { cookie: sess.cookie } })),
      () =>
        moduleGet(new NextRequest(`${BASE}/api/bills/export`, { headers: { cookie: sess.cookie } }), {
          params: Promise.resolve({ module: 'bills', rest: ['export'] }),
        }),
      () =>
        modulePost(
          new NextRequest(`${BASE}/api/bills/import`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ mode: 'preview', records: [] }),
          }),
          { params: Promise.resolve({ module: 'bills', rest: ['import'] }) },
        ),
    ];

    for (const call of level1Calls) {
      const res = await call();
      expect(res.status).toBe(403);
    }

    // 3. Elevate to Level 3 -> all non-step-up reads/writes succeed (200)
    const elevOk = await elevateLevel3(sess);
    expect(elevOk.status).toBe(200);

    for (const call of level1Calls) {
      const res = await call();
      expect(res.status).toBe(200);
    }

    // 4. Expired Level 3 elevation (after 15m inactivity) -> ALL return 403 again
    const pastMs = Date.now() - ADMIN_ELEVATION_TTL_MS - 5000;
    await executeSql(
      `update app_settings set value = $1 where key = $2`,
      [String(pastMs), `security.admin_elevation.${sess.sessionId}`],
    );
    await executeSql(
      `update sessions set admin_elevated_until = $2::timestamptz where id = $1::uuid`,
      [sess.sessionId, new Date(pastMs).toISOString()],
    );

    const elevStatusRes = await elevateGet(
      new NextRequest(`${BASE}/api/admin/elevate`, { headers: { cookie: sess.cookie } }),
    );
    const elevStatusJson = await elevStatusRes.json();
    expect(elevStatusJson.elevated).toBe(false);
    expect(elevStatusJson.expired).toBe(true);

    for (const call of level1Calls) {
      const res = await call();
      expect(res.status).toBe(403);
    }
  });

  it('enforces Step-Up re-authentication inside elevated sessions and increments subnet lockout on failures', async () => {
    const sess = await loginLevel1('198.51.100.30');
    expect((await elevateLevel3(sess)).status).toBe(200);

    const postHeaders = {
      cookie: sess.cookie,
      origin: BASE,
      'x-csrf-token': sess.csrfToken,
      'content-type': 'application/json',
      'x-vercel-forwarded-for': sess.ip,
    };

    // Without stepUpPassword, all 5 step-up classes reject (403 STEP_UP_REQUIRED) even while elevated
    const missingStepUpCalls = [
      () =>
        backupPost(
          new NextRequest(`${BASE}/api/admin/backup`, {
            method: 'POST',
            headers: postHeaders,
            body: JSON.stringify({ action: 'export', passphrase: 'ExportPassphrase!2026' }),
          }),
        ),
      () =>
        importPost(
          new NextRequest(`${BASE}/api/import`, {
            method: 'POST',
            headers: postHeaders,
            body: JSON.stringify({ mode: 'commit', strategy: 'skip_existing', data: { tables: {} } }),
          }),
        ),
      () =>
        securityPost(
          new NextRequest(`${BASE}/api/admin/security`, {
            method: 'POST',
            headers: postHeaders,
            body: JSON.stringify({ action: 'set-sensitive-unlock-code', newCode: level2Code }),
          }),
        ),
      () =>
        securityPost(
          new NextRequest(`${BASE}/api/admin/security`, {
            method: 'POST',
            headers: postHeaders,
            body: JSON.stringify({ action: 'set-site-password-hint', hint: 'My blue notebook' }),
          }),
        ),
      () =>
        securityPost(
          new NextRequest(`${BASE}/api/admin/security`, {
            method: 'POST',
            headers: postHeaders,
            body: JSON.stringify({ action: 'unlock-subnet', subnet: '203.0.119.0/24' }),
          }),
        ),
      () =>
        overviewPost(
          new NextRequest(`${BASE}/api/admin/overview`, {
            method: 'POST',
            headers: postHeaders,
            body: JSON.stringify({ action: 'delete-all-data', confirmText: 'DELETE ALL DATA' }),
          }),
        ),
    ];

    for (const call of missingStepUpCalls) {
      const res = await call();
      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.code).toBe('STEP_UP_REQUIRED');
    }

    // Wrong step-up passwords count toward the same /24 subnet lockout (3 strikes -> locked)
    for (let i = 1; i <= 3; i++) {
      const badStep = await securityPost(
        new NextRequest(`${BASE}/api/admin/security`, {
          method: 'POST',
          headers: postHeaders,
          body: JSON.stringify({
            action: 'set-site-password-hint',
            hint: 'Attempt',
            stepUpPassword: `WrongStepUp#${i}`,
          }),
        }),
      );
      expect(badStep.status).toBe(i === 3 ? 423 : 403);
    }

    // Sibling IP on locked /24 cannot log in either until unlocked
    const lockedSiteTry = await loginPost(
      new NextRequest(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: BASE,
          'x-vercel-forwarded-for': '198.51.100.99',
        },
        body: JSON.stringify({ password: sitePass }),
      }),
    );
    expect(lockedSiteTry.status).toBe(423);

    await unlockBlockedSubnet('198.51.100.0/24', 'test-unlock');

    // Separate Level 2 code from Site password & Admin password
    const sameAsSiteRes = await securityPost(
      new NextRequest(`${BASE}/api/admin/security`, {
        method: 'POST',
        headers: postHeaders,
        body: JSON.stringify({
          action: 'set-sensitive-unlock-code',
          newCode: sitePass,
          stepUpPassword: adminPass,
        }),
      }),
    );
    expect(sameAsSiteRes.status).toBe(400);

    // Succeed with valid stepUpPassword: set Level 2 unlock code + hint + encrypted backup + restore + delete-all
    const setCodeOk = await securityPost(
      new NextRequest(`${BASE}/api/admin/security`, {
        method: 'POST',
        headers: postHeaders,
        body: JSON.stringify({
          action: 'set-sensitive-unlock-code',
          newCode: level2Code,
          stepUpPassword: adminPass,
        }),
      }),
    );
    expect(setCodeOk.status).toBe(200);

    const setHintOk = await securityPost(
      new NextRequest(`${BASE}/api/admin/security`, {
        method: 'POST',
        headers: postHeaders,
        body: JSON.stringify({
          action: 'set-site-password-hint',
          hint: 'Home hub secret clue',
          stepUpPassword: adminPass,
        }),
      }),
    );
    expect(setHintOk.status).toBe(200);

    // Create a sample record before export/delete/restore
    await overviewPost(
      new NextRequest(`${BASE}/api/admin/overview`, {
        method: 'POST',
        headers: postHeaders,
        body: JSON.stringify({
          action: 'save-settings',
          entries: [{ key: 'ai.gemini_api_key', value: 'SecretGeminiKey99', isSecret: true }],
        }),
      }),
    );

    const ovData = await (
      await overviewGet(
        new NextRequest(`${BASE}/api/admin/overview`, { headers: { cookie: sess.cookie } }),
      )
    ).json();
    expect(ovData.settings['ai.gemini_api_key'].masked).toBe('set (••99)');
    expect(JSON.stringify(ovData)).not.toContain('SecretGeminiKey99');
    expect(ovData.envOnlyKeys.map((k: { key: string }) => k.key)).toContain('ADMIN_PASSWORD_HASH');

    const exportRes = await backupPost(
      new NextRequest(`${BASE}/api/admin/backup`, {
        method: 'POST',
        headers: postHeaders,
        body: JSON.stringify({
          action: 'export',
          passphrase: 'ExportPassphrase!2026',
          stepUpPassword: adminPass,
        }),
      }),
    );
    expect(exportRes.status).toBe(200);
    const exportedJson = await exportRes.json();
    expect(exportedJson.backup.encrypted).toBe(true);
    expect(exportedJson.backup.envelope.alg).toBe('AES-256-GCM');
    expect(exportedJson.backup.envelope.kdf).toBe('PBKDF2-SHA256');

    const previewRes = await backupPost(
      new NextRequest(`${BASE}/api/admin/backup`, {
        method: 'POST',
        headers: postHeaders,
        body: JSON.stringify({
          action: 'preview',
          backup: exportedJson.backup,
          passphrase: 'ExportPassphrase!2026',
        }),
      }),
    );
    expect(previewRes.status).toBe(200);

    const restoreRes = await backupPost(
      new NextRequest(`${BASE}/api/admin/backup`, {
        method: 'POST',
        headers: postHeaders,
        body: JSON.stringify({
          action: 'restore',
          backup: exportedJson.backup,
          passphrase: 'ExportPassphrase!2026',
          stepUpPassword: adminPass,
        }),
      }),
    );
    expect(restoreRes.status).toBe(200);

    const delAllRes = await overviewPost(
      new NextRequest(`${BASE}/api/admin/overview`, {
        method: 'POST',
        headers: postHeaders,
        body: JSON.stringify({
          action: 'delete-all-data',
          confirmText: 'DELETE ALL DATA',
          stepUpPassword: adminPass,
        }),
      }),
    );
    expect(delAllRes.status).toBe(200);
  });

  it('enforces Level 2 (5m idle) on Vault, Notes, Secrets, Attachments, aliases, and dynamic sensitive overrides', async () => {
    const sess = await loginLevel1('198.51.100.40');
    expect((await elevateLevel3(sess)).status).toBe(200);

    const adminHeaders = {
      cookie: sess.cookie,
      origin: BASE,
      'x-csrf-token': sess.csrfToken,
      'content-type': 'application/json',
      'x-vercel-forwarded-for': sess.ip,
    };

    // Configure Level 2 unlock code and dynamically mark 'kitchen' sensitive too
    await securityPost(
      new NextRequest(`${BASE}/api/admin/security`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          action: 'set-sensitive-unlock-code',
          newCode: level2Code,
          stepUpPassword: adminPass,
        }),
      }),
    );
    await overviewPost(
      new NextRequest(`${BASE}/api/admin/overview`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          action: 'save-module-overrides',
          overrides: { kitchen: { sensitive: true } },
        }),
      }),
    );

    // Drop Level 3 so we test pure Level 1 user
    await elevateDelete(
      new NextRequest(`${BASE}/api/admin/elevate`, {
        method: 'DELETE',
        headers: adminHeaders,
      }),
    );

    const sensitiveApis = [
      () =>
        moduleGet(new NextRequest(`${BASE}/api/document-vault`, { headers: { cookie: sess.cookie } }), {
          params: Promise.resolve({ module: 'document-vault', rest: [] }),
        }),
      () =>
        moduleGet(new NextRequest(`${BASE}/api/notes-vault`, { headers: { cookie: sess.cookie } }), {
          params: Promise.resolve({ module: 'notes-vault', rest: [] }),
        }),
      () =>
        moduleGet(new NextRequest(`${BASE}/api/notes`, { headers: { cookie: sess.cookie } }), {
          params: Promise.resolve({ module: 'notes', rest: [] }),
        }),
      () =>
        moduleGet(new NextRequest(`${BASE}/api/secrets-scanner`, { headers: { cookie: sess.cookie } }), {
          params: Promise.resolve({ module: 'secrets-scanner', rest: [] }),
        }),
      () =>
        moduleGet(new NextRequest(`${BASE}/api/file-attachments`, { headers: { cookie: sess.cookie } }), {
          params: Promise.resolve({ module: 'file-attachments', rest: [] }),
        }),
      () =>
        moduleGet(new NextRequest(`${BASE}/api/kitchen`, { headers: { cookie: sess.cookie } }), {
          params: Promise.resolve({ module: 'kitchen', rest: [] }),
        }),
      () =>
        recordsGet(
          new NextRequest(`${BASE}/api/records?collection=vaultItems`, { headers: { cookie: sess.cookie } }),
        ),
      () =>
        attachPost(
          new NextRequest(`${BASE}/api/attachments`, {
            method: 'POST',
            headers: adminHeaders,
            body: JSON.stringify({
              moduleId: 'document-vault',
              fileName: 'passport.enc',
              contentType: 'application/octet-stream',
              payloadBase64: Buffer.from('cipher').toString('base64'),
              isClientEncrypted: true,
              encryptionIv: 'aXY=',
              encryptionSalt: 'c2FsdA==',
            }),
          }),
        ),
    ];

    // Non-sensitive module ('bills') succeeds at Level 1
    const billsOk = await moduleGet(
      new NextRequest(`${BASE}/api/bills`, { headers: { cookie: sess.cookie } }),
      { params: Promise.resolve({ module: 'bills', rest: [] }) },
    );
    expect(billsOk.status).toBe(200);

    // All sensitive APIs MUST reject Level 1 with 403 until Level 2 unlock code is verified
    for (const call of sensitiveApis) {
      const res = await call();
      expect(res.status).toBe(403);
    }

    // Wrong Level 2 unlock code -> 401
    const wrongL2 = await sensitivePost(
      new NextRequest(`${BASE}/api/auth/sensitive`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ code: 'wrong-code' }),
      }),
    );
    expect(wrongL2.status).toBe(401);

    // Correct Level 2 unlock code -> 200 & sets 5-minute window
    const okL2 = await sensitivePost(
      new NextRequest(`${BASE}/api/auth/sensitive`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ code: level2Code }),
      }),
    );
    expect(okL2.status).toBe(200);
    const l2Body = await okL2.json();
    expect(l2Body.unlocked).toBe(true);
    expect(l2Body.remainingSeconds).toBe(300);

    // Sensitive APIs now succeed! Also Vault attachment upload + download works with Level 2
    const listVault = await moduleGet(
      new NextRequest(`${BASE}/api/document-vault`, { headers: { cookie: sess.cookie } }),
      { params: Promise.resolve({ module: 'document-vault', rest: [] }) },
    );
    expect(listVault.status).toBe(200);

    const listKitchenSensitive = await moduleGet(
      new NextRequest(`${BASE}/api/kitchen`, { headers: { cookie: sess.cookie } }),
      { params: Promise.resolve({ module: 'kitchen', rest: [] }) },
    );
    expect(listKitchenSensitive.status).toBe(200);

    const uploaded = await attachPost(
      new NextRequest(`${BASE}/api/attachments`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          moduleId: 'document-vault',
          fileName: 'passport.enc',
          contentType: 'application/octet-stream',
          payloadBase64: Buffer.from('ciphertext-blob').toString('base64'),
          isClientEncrypted: true,
          encryptionIv: 'aXY=',
          encryptionSalt: 'c2FsdA==',
        }),
      }),
    );
    expect(uploaded.status).toBe(201);
    const { id: attId, signedUrl } = await uploaded.json();
    const signedRes = await attachGet(
      new NextRequest(`${BASE}${signedUrl}`, { headers: { cookie: sess.cookie } }),
      { params: Promise.resolve({ id: [attId] }) },
    );
    expect(signedRes.status).toBe(200);

    // Simulate 5 minutes + 1s idle expiry
    const tExpired = Date.now() + SENSITIVE_UNLOCK_TTL_MS + 1000;
    const idleCheck = await verifyLevel2Access(sess.sessionId, { nowMs: tExpired, touchActivity: true });
    expect(idleCheck.unlocked).toBe(false);
    expect(idleCheck.expired).toBe(true);

    // After 5m idle expiry, sensitive module & attachment download return 403 again
    expect((await moduleGet(
      new NextRequest(`${BASE}/api/notes-vault`, { headers: { cookie: sess.cookie } }),
      { params: Promise.resolve({ module: 'notes-vault', rest: [] }) },
    )).status).toBe(403);
    expect((await attachGet(
      new NextRequest(`${BASE}${signedUrl}`, { headers: { cookie: sess.cookie } }),
      { params: Promise.resolve({ id: [attId] }) },
    )).status).toBe(403);

    // Re-unlock & explicit lock
    await sensitivePost(
      new NextRequest(`${BASE}/api/auth/sensitive`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ code: level2Code }),
      }),
    );
    expect((await sensitiveGet(new NextRequest(`${BASE}/api/auth/sensitive`, { headers: { cookie: sess.cookie } }))).status).toBe(200);
    await sensitiveDelete(
      new NextRequest(`${BASE}/api/auth/sensitive`, {
        method: 'DELETE',
        headers: adminHeaders,
      }),
    );
    expect((await moduleGet(
      new NextRequest(`${BASE}/api/secrets-scanner`, { headers: { cookie: sess.cookie } }),
      { params: Promise.resolve({ module: 'secrets-scanner', rest: [] }) },
    )).status).toBe(403);

    // Audit log recorded Level 2 and Level 3 events without secrets
    const audits = await executeSql<{ action: string; meta: Record<string, unknown> }>(
      'select action, meta from audit_log order by id desc',
    );
    const actions = audits.rows.map((r) => r.action);
    expect(actions).toContain('level2.unlocked');
    expect(actions).toContain('level2.unlock_failed');
    expect(actions).toContain('level2.locked');
    expect(actions).toContain('auth.admin_elevated');
    expect(JSON.stringify(audits.rows)).not.toContain(level2Code);
    expect(JSON.stringify(audits.rows)).not.toContain(adminPass);
  });

  it('rejects cross-origin, Origin-less, token-less, and wrong-CSRF-token mutations across verbs', async () => {
    const sess = await loginLevel1('198.51.100.50');
    expect((await elevateLevel3(sess)).status).toBe(200);

    // Verify /api/auth/session exposes csrfToken
    const sessionRes = await sessionGet(
      new NextRequest(`${BASE}/api/auth/session`, { headers: { cookie: sess.cookie } }),
    );
    const sessionJson = await sessionRes.json();
    expect(sessionJson.csrfToken).toBe(sess.csrfToken);

    const badVariants = [
      { label: 'missing-origin', headers: { cookie: sess.cookie, 'x-csrf-token': sess.csrfToken, 'content-type': 'application/json' } },
      { label: 'cross-origin', headers: { cookie: sess.cookie, origin: 'https://evil.example', 'x-csrf-token': sess.csrfToken, 'content-type': 'application/json' } },
      { label: 'null-origin', headers: { cookie: sess.cookie, origin: 'null', 'x-csrf-token': sess.csrfToken, 'content-type': 'application/json' } },
      { label: 'missing-csrf', headers: { cookie: sess.cookie, origin: BASE, 'content-type': 'application/json' } },
      { label: 'wrong-csrf', headers: { cookie: sess.cookie, origin: BASE, 'x-csrf-token': 'forged-csrf-token-value', 'content-type': 'application/json' } },
    ];

    for (const v of badVariants) {
      const h = new Headers(v.headers as Record<string, string>);
      expect(
        (await overviewPost(new NextRequest(`${BASE}/api/admin/overview`, { method: 'POST', headers: h, body: '{}' }))).status,
      ).toBe(403);
      expect(
        (await modulePost(new NextRequest(`${BASE}/api/bills`, { method: 'POST', headers: h, body: '{"title":"x"}' }), { params: Promise.resolve({ module: 'bills', rest: [] }) })).status,
      ).toBe(403);
      expect(
        (await modulePatch(new NextRequest(`${BASE}/api/bills/00000000-0000-4000-8000-000000000001`, { method: 'PATCH', headers: h, body: '{}' }), { params: Promise.resolve({ module: 'bills', rest: ['00000000-0000-4000-8000-000000000001'] }) })).status,
      ).toBe(403);
      expect(
        (await modulePut(new NextRequest(`${BASE}/api/bills/00000000-0000-4000-8000-000000000001`, { method: 'PUT', headers: h, body: '{}' }), { params: Promise.resolve({ module: 'bills', rest: ['00000000-0000-4000-8000-000000000001'] }) })).status,
      ).toBe(403);
      expect(
        (await moduleDelete(new NextRequest(`${BASE}/api/bills/00000000-0000-4000-8000-000000000001`, { method: 'DELETE', headers: h }), { params: Promise.resolve({ module: 'bills', rest: ['00000000-0000-4000-8000-000000000001'] }) })).status,
      ).toBe(403);
      expect(
        (await logoutPost(new NextRequest(`${BASE}/api/auth/logout`, { method: 'POST', headers: h }))).status,
      ).toBe(403);
    }
  });

  it('serves zero unauthenticated content on /settings, /settings/backup, old API paths, and admin routes, and redirects authenticated /settings -> /admin/settings', async () => {
    const protectedPages = [
      '/settings',
      '/settings/backup',
      '/admin',
      '/admin/settings',
      '/admin/backup',
      '/admin/security',
      '/admin/email',
      '/admin/modules',
      '/admin/data',
      '/admin/audit',
    ];
    for (const p of protectedPages) {
      const res = await proxy(new NextRequest(`${BASE}${p}`));
      expect(res.status).toBe(307);
      expect(res.headers.get('location')).toContain('/lock');
    }

    const oldAndProtectedApis = [
      '/api/settings',
      '/api/settings/backup',
      '/api/backup',
      '/api/admin/overview',
      '/api/admin/security',
      '/api/admin/backup',
      '/api/reference-data',
    ];
    for (const apiPath of oldAndProtectedApis) {
      const res = await proxy(new NextRequest(`${BASE}${apiPath}`));
      expect(res.status).toBe(401);
    }

    // Authenticated Level 1 /settings & /settings/backup redirect to /admin/settings & /admin/backup
    const sess = await loginLevel1('198.51.100.60');
    const authSettingsRes = await proxy(
      new NextRequest(`${BASE}/settings`, { headers: { cookie: sess.cookie } }),
    );
    expect(authSettingsRes.status).toBe(307);
    expect(authSettingsRes.headers.get('location')).toBe(`${BASE}/admin/settings`);

    const authBackupRes = await proxy(
      new NextRequest(`${BASE}/settings/backup`, { headers: { cookie: sess.cookie } }),
    );
    expect(authBackupRes.status).toBe(307);
    expect(authBackupRes.headers.get('location')).toBe(`${BASE}/admin/backup`);

    // Sidebar / layout removes Settings & Backup link and browser pinConfig
    const appLayoutSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/layout/AppLayout.tsx'),
      'utf8',
    );
    expect(appLayoutSrc).not.toContain('Settings &amp; Backup');
    expect(appLayoutSrc).not.toContain('to="/settings"');
    expect(appLayoutSrc).toContain('to="/admin"');

    const appContextSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/context/AppContext.tsx'),
      'utf8',
    );
    expect(appContextSrc).not.toContain("setSetting('pinConfig'");
  });
});
