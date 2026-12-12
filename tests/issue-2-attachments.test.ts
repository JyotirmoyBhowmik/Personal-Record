import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const blobPutMock = vi.fn();
vi.mock('@vercel/blob', () => ({
  put: (...args: unknown[]) => blobPutMock(...args),
  del: vi.fn(),
  get: vi.fn(),
}));

import { POST as attachPost } from '../app/api/attachments/[[...id]]/route';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import {
  createDatabaseSessionOnLogin,
  hashPassword,
  setSensitiveUnlockCode,
  verifyAndUnlockSensitiveModules,
} from '../src/lib/auth-server';
import { runBlobPrivacyProbe } from '../src/lib/blob-privacy';
import { SESSION_COOKIE_NAME, signSessionToken } from '../src/lib/auth-token';

const BASE = 'https://personal.jyotirmoyb.com';

describe('Issue 2 — Attachments Private Blob Enforcement, Level-2 Encryption & Privacy Probe', () => {
  const level2Code = 'AttachLevel2Code#99';

  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.SESSION_SECRET = 'issue2_attachments_test_session_secret_32_bytes';
    process.env.CONFIG_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    process.env.SITE_PASSWORD_HASH = await hashPassword('AttachSitePass!2026');
    process.env.ADMIN_PASSWORD_HASH = await hashPassword('AttachAdminPass!2026');
    await ensureDatabaseMigrated();
    await setSensitiveUnlockCode({ newCode: level2Code });
  });

  afterEach(() => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    blobPutMock.mockReset();
  });

  async function loginAndUnlockLevel2() {
    const sess = await createDatabaseSessionOnLogin({
      role: 'user',
      rawIp: '198.51.100.77',
      userAgent: 'Vitest',
    });
    const token = await signSessionToken('user', {
      sid: sess.sid,
      maxAgeSeconds: sess.maxAgeSeconds,
    });
    await verifyAndUnlockSensitiveModules({
      sessionId: sess.sid,
      code: level2Code,
      rawIp: '198.51.100.77',
    });
    return {
      cookie: `${SESSION_COOKIE_NAME}=${token}`,
      csrfToken: sess.csrfToken,
    };
  }

  it('rejects plaintext uploads for ALL Level-2 sensitive modules while allowing non-sensitive plaintext uploads', async () => {
    const auth = await loginAndUnlockLevel2();
    const sensitiveModules = [
      'insurance',
      'loans-lending',
      'health',
      'assets-items',
      'income-payslips',
      'document-vault',
      'notes-vault',
      'secrets-scanner',
      'business-expenses',
    ];

    for (const moduleId of sensitiveModules) {
      const res = await attachPost(
        new NextRequest(`${BASE}/api/attachments`, {
          method: 'POST',
          headers: {
            cookie: auth.cookie,
            origin: BASE,
            'x-csrf-token': auth.csrfToken,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            moduleId,
            fileName: 'unencrypted.pdf',
            contentType: 'application/pdf',
            payloadBase64: Buffer.from('plaintext-sensitive').toString('base64'),
            isClientEncrypted: false,
          }),
        }),
      );
      expect(res.status, `Expected 400 ENCRYPTION_REQUIRED for ${moduleId}`).toBe(400);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe('ENCRYPTION_REQUIRED');
    }

    // Encrypted upload succeeds for sensitive modules
    const encRes = await attachPost(
      new NextRequest(`${BASE}/api/attachments`, {
        method: 'POST',
        headers: {
          cookie: auth.cookie,
          origin: BASE,
          'x-csrf-token': auth.csrfToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          moduleId: 'insurance',
          fileName: 'policy.enc',
          contentType: 'application/octet-stream',
          payloadBase64: Buffer.from('ciphertext-bytes').toString('base64'),
          isClientEncrypted: true,
          encryptionIv: 'aXYxMjM=',
          encryptionSalt: 'c2FsdDEyMw==',
        }),
      }),
    );
    expect(encRes.status).toBe(201);

    // Non-sensitive module ('kitchen') allows unencrypted recipe/attachment
    const nonSensitiveRes = await attachPost(
      new NextRequest(`${BASE}/api/attachments`, {
        method: 'POST',
        headers: {
          cookie: auth.cookie,
          origin: BASE,
          'x-csrf-token': auth.csrfToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          moduleId: 'kitchen',
          fileName: 'recipe.jpg',
          contentType: 'image/jpeg',
          payloadBase64: Buffer.from('jpg-bytes').toString('base64'),
          isClientEncrypted: false,
        }),
      }),
    );
    expect(nonSensitiveRes.status).toBe(201);
  });

  it('never falls back to access: public when private Blob upload fails — returns 502 and logs failure', async () => {
    const routeSrc = fs.readFileSync(
      path.join(process.cwd(), 'app/api/attachments/[[...id]]/route.ts'),
      'utf8',
    );
    expect(routeSrc).not.toContain("access: 'public'");
    expect(routeSrc).not.toContain('access: "public"');

    const auth = await loginAndUnlockLevel2();
    process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_secret_token_do_not_leak';
    blobPutMock.mockRejectedValueOnce(new Error('Store requires public access only'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const res = await attachPost(
        new NextRequest(`${BASE}/api/attachments`, {
          method: 'POST',
          headers: {
            cookie: auth.cookie,
            origin: BASE,
            'x-csrf-token': auth.csrfToken,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            moduleId: 'insurance',
            fileName: 'policy.enc',
            contentType: 'application/octet-stream',
            payloadBase64: Buffer.from('cipher-data').toString('base64'),
            isClientEncrypted: true,
            encryptionIv: 'aXY=',
            encryptionSalt: 'c2FsdA==',
          }),
        }),
      );

      expect(res.status).toBe(502);
      const data = (await res.json()) as { error: { code: string; message: string } };
      expect(data.error.code).toBe('BLOB_UPLOAD_FAILED');
      expect(blobPutMock).toHaveBeenCalledTimes(1);
      expect(errSpy).toHaveBeenCalled();

      const auditRes = await executeSql<{ action: string }>(
        `select action from audit_log where action = 'attachments.blob_upload_failed' order by id desc limit 1`,
      );
      expect(auditRes.rows.length).toBe(1);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('proves Blob store privacy by uploading private probe, expecting unauthenticated fetch rejection, and always deleting probe', async () => {
    const putMock = vi.fn().mockResolvedValue({
      url: 'https://private.blob.vercel-storage.com/__probes/probe.txt',
      pathname: '__probes/probe.txt',
    });
    const delMock = vi.fn().mockResolvedValue(undefined);

    // Case 1: unauthenticated GET returns 403 -> private verified & probe deleted
    const passResult = await runBlobPrivacyProbe({
      token: 'vercel_blob_rw_test_token',
      putFn: putMock as never,
      delFn: delMock as never,
      fetchFn: vi.fn().mockResolvedValue(new Response('Forbidden', { status: 403 })) as never,
    });
    expect(passResult.status).toBe('passed');
    expect(passResult.isPrivate).toBe(true);
    expect(passResult.httpStatus).toBe(403);
    expect(passResult.probeDeleted).toBe(true);
    expect(putMock).toHaveBeenCalledWith(
      expect.stringMatching(/^__probes\/privacy-check-/),
      expect.any(String),
      expect.objectContaining({ access: 'private' }),
    );
    expect(delMock).toHaveBeenCalledWith(
      'https://private.blob.vercel-storage.com/__probes/probe.txt',
      expect.objectContaining({ token: 'vercel_blob_rw_test_token' }),
    );

    // Case 2: unauthenticated GET unexpectedly returns 200 -> fails check & still deletes probe
    delMock.mockClear();
    const failPublicResult = await runBlobPrivacyProbe({
      token: 'vercel_blob_rw_test_token',
      putFn: putMock as never,
      delFn: delMock as never,
      fetchFn: vi.fn().mockResolvedValue(new Response('leaked', { status: 200 })) as never,
    });
    expect(failPublicResult.status).toBe('failed');
    expect(failPublicResult.isPrivate).toBe(false);
    expect(failPublicResult.httpStatus).toBe(200);
    expect(failPublicResult.probeDeleted).toBe(true);
    expect(delMock).toHaveBeenCalledTimes(1);

    // Case 3: unconfigured token
    const unconfigured = await runBlobPrivacyProbe({ token: '' });
    expect(unconfigured.status).toBe('unconfigured');
    expect(unconfigured.checked).toBe(false);
  });
});
