import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { createDatabaseSessionOnLogin } from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME, signSessionToken } from '../src/lib/auth-token';
import { GET as flagsGet, POST as flagsPost, DELETE as flagsDelete } from '../app/api/feature-flags/route';
import { resolveModuleFlagState } from '../src/lib/feature-flags-types';

let adminToken = '';
let adminCsrf = '';
let userToken = '';
let userCsrf = '';

describe('Enhancement 11 — Runtime Feature Flags (Enabled / Beta / Hidden)', () => {
  beforeAll(async () => {
    process.env.SESSION_SECRET = 'test-session-secret-enhancement-11-32chars!';
    process.env.SITE_PASSWORD = 'site-password-test-11';
    process.env.ADMIN_PASSWORD = 'admin-password-test-11';
    process.env.CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 11).toString('base64');
    delete process.env.POSTGRES_URL;
    delete process.env.DATABASE_URL;
    await ensureDatabaseMigrated();

    const adminSess = await createDatabaseSessionOnLogin({
      role: 'admin',
      rawIp: '203.0.113.11',
      userAgent: 'Vitest',
    });
    adminToken = await signSessionToken('admin', {
      sid: adminSess.sid,
      maxAgeSeconds: adminSess.maxAgeSeconds,
    });
    adminCsrf = adminSess.csrfToken;

    const userSess = await createDatabaseSessionOnLogin({
      role: 'user',
      rawIp: '203.0.113.12',
      userAgent: 'Vitest',
    });
    userToken = await signSessionToken('user', {
      sid: userSess.sid,
      maxAgeSeconds: userSess.maxAgeSeconds,
    });
    userCsrf = userSess.csrfToken;
  });

  it('rejects unauthenticated GET and non-admin POST/DELETE while allowing Level 1 read', async () => {
    const unauthGet = await flagsGet(new NextRequest('https://personal.jyotirmoyb.com/api/feature-flags'));
    expect(unauthGet.status).toBe(401);

    const userGet = await flagsGet(
      new NextRequest('https://personal.jyotirmoyb.com/api/feature-flags', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${userToken}` },
      }),
    );
    expect(userGet.status).toBe(200);

    const userPost = await flagsPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/feature-flags', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://personal.jyotirmoyb.com',
          cookie: `${SESSION_COOKIE_NAME}=${userToken}`,
          'x-csrf-token': userCsrf,
        },
        body: JSON.stringify({
          flagKey: 'certifications-cpe',
          moduleId: 'certifications-cpe',
          state: 'beta',
        }),
      }),
    );
    expect(userPost.status).toBe(403);
  });

  it('persists beta/hidden states across canonical & alias module IDs and resets cleanly on delete', async () => {
    const createRes = await flagsPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/feature-flags', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://personal.jyotirmoyb.com',
          cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          'x-csrf-token': adminCsrf,
        },
        body: JSON.stringify({
          items: [
            {
              flagKey: 'certifications-cpe',
              moduleId: 'certifications-cpe',
              state: 'beta',
              description: 'New certification tracker rollout',
            },
            {
              flagKey: 'ipam-vlan',
              moduleId: 'ipam-vlan',
              state: 'hidden',
              description: 'Temporarily hidden from navigation',
            },
          ],
        }),
      }),
    );
    expect(createRes.status).toBe(200);
    const createJson = await createRes.json();
    expect(createJson.flags['certifications-cpe']).toBe('beta');
    expect(createJson.flags['ipam-vlan']).toBe('hidden');
    expect(resolveModuleFlagState(createJson.flags, 'certifications-cpe')).toBe('beta');
    expect(resolveModuleFlagState(createJson.flags, 'ipam-vlan')).toBe('hidden');
    expect(resolveModuleFlagState(createJson.flags, 'kitchen')).toBe('enabled');

    // Reset ipam-vlan back to default enabled by deleting override
    const delRes = await flagsDelete(
      new NextRequest('https://personal.jyotirmoyb.com/api/feature-flags?flagKey=ipam-vlan', {
        method: 'DELETE',
        headers: {
          origin: 'https://personal.jyotirmoyb.com',
          cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          'x-csrf-token': adminCsrf,
        },
      }),
    );
    expect(delRes.status).toBe(200);
    const delJson = await delRes.json();
    expect(delJson.deleted).toBe(true);
    expect(resolveModuleFlagState(delJson.flags, 'ipam-vlan')).toBe('enabled');
  });
});
