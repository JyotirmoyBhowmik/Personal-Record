import { NextRequest } from 'next/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const blobStore = new Map<string, string>();

vi.mock('@vercel/blob', () => ({
  put: vi.fn(async (key: string, body: string) => {
    blobStore.set(key, body);
    return {
      url: `https://private.blob.vercel-storage.com/${key}`,
      pathname: key,
    };
  }),
  get: vi.fn(async (key: string) => {
    const content = blobStore.get(key);
    if (!content) {
      return { statusCode: 404, stream: null };
    }
    return {
      statusCode: 200,
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(content));
          controller.close();
        },
      }),
    };
  }),
  del: vi.fn(async (urlOrKey: string) => {
    blobStore.delete(urlOrKey);
  }),
}));

import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { createOrUpsertModuleRecordServer } from '../src/db/repository-server';
import { createDatabaseSessionOnLogin } from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME, signSessionToken } from '../src/lib/auth-token';
import { GET as backupGet, POST as backupPost } from '../app/api/admin/backup/route';
import { POST as cronPost } from '../app/api/cron/[[...task]]/route';

beforeAll(async () => {
  process.env.SESSION_SECRET = 'test-session-secret-32-chars-minimum-12345';
  process.env.SITE_PASSWORD = 'site-password-test';
  process.env.ADMIN_PASSWORD = 'admin-password-test';
  process.env.CRON_SECRET = 'cron-secret-32-chars-minimum-12345';
  process.env.CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  process.env.BACKUP_ENCRYPTION_PASSPHRASE = 'test-backup-passphrase-strong-99';
  process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_test_token_enh9';
  delete process.env.NEON_API_KEY;
  delete process.env.NEON_PROJECT_ID;
  await ensureDatabaseMigrated();
});

afterEach(() => {
  blobStore.clear();
  process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_test_token_enh9';
});

describe('Enhancement 9 — Scheduled Encrypted Backups & Restore Verification', () => {
  it('writes encrypted backup to private Vercel Blob storage, verifies SHA-256 read-back, queues link-less email notification, and passes monthly restore verification', async () => {
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ('alerts.email_to', 'owner@example.com', false, 'test', now()),
              ('alerts.channels.email_enabled', 'true', false, 'test', now()),
              ('backup.email_notify_enabled', 'true', false, 'test', now())
       on conflict (key) do update set value = excluded.value`,
    );

    const rec = await createOrUpsertModuleRecordServer('kitchen', {
      id: 'enh9-backup-pantry-item',
      name: 'Assam CTC Backup Test',
      category: 'Beverages',
      quantity: 3,
      minQuantity: 1,
      unit: 'pack',
    });

    // 1. Run scheduled backup via cron route (backed by private Vercel Blob)
    const cronBackupRes = await cronPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/cron/backup-scheduled', {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
      }),
      { params: Promise.resolve({ task: ['backup-scheduled'] }) },
    );
    expect(cronBackupRes.status).toBe(200);
    const cronBackupJson = (await cronBackupRes.json()) as {
      ok: boolean;
      run: {
        id: string;
        status: string;
        encrypted: boolean;
        storageBackend: string;
        storageKey: string;
        totalRecords: number;
        emailNotified: boolean;
      };
    };
    expect(cronBackupJson.ok).toBe(true);
    expect(cronBackupJson.run.status).toBe('success');
    expect(cronBackupJson.run.encrypted).toBe(true);
    expect(cronBackupJson.run.storageBackend).toBe('vercel-blob-private');
    expect(cronBackupJson.run.totalRecords).toBeGreaterThanOrEqual(1);
    expect(cronBackupJson.run.emailNotified).toBe(true);

    // Verify stored object in Blob store is encrypted envelope (contains no plaintext domain string)
    const storedRaw = blobStore.get(cronBackupJson.run.storageKey) || '';
    expect(storedRaw).toContain('"encrypted":true');
    expect(storedRaw).toContain('"AES-256-GCM"');
    expect(storedRaw).not.toContain('Assam CTC Backup Test');

    // Verify queued email notification is strictly link-less (zero http/https URLs)
    const outboxRes = await executeSql<{ subject: string; body: string }>(
      `select subject, body from notifications_outbox where subject like '%Encrypted Backup Succeeded%' order by id desc limit 1`,
    );
    expect(outboxRes.rows.length).toBe(1);
    expect(outboxRes.rows[0].subject).toContain('Succeeded');
    expect(outboxRes.rows[0].body).not.toMatch(/https?:\/\//i);

    // 2. Run monthly restore verification via cron route
    const cronRestoreRes = await cronPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/cron/backup-restore-test', {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
      }),
      { params: Promise.resolve({ task: ['backup-restore-test'] }) },
    );
    expect(cronRestoreRes.status).toBe(200);
    const restoreJson = (await cronRestoreRes.json()) as {
      ok: boolean;
      restoreTest: {
        status: string;
        targetMode: string;
        expectedTotal: number;
        restoredTotal: number;
        mismatchesCount: number;
        branchDeleted: boolean;
      };
    };
    expect(restoreJson.ok).toBe(true);
    expect(restoreJson.restoreTest.status).toBe('passed');
    expect(restoreJson.restoreTest.targetMode).toBe('isolated-pglite');
    expect(restoreJson.restoreTest.mismatchesCount).toBe(0);
    expect(restoreJson.restoreTest.restoredTotal).toBe(restoreJson.restoreTest.expectedTotal);
    expect(restoreJson.restoreTest.branchDeleted).toBe(true);

    // 3. Verify Level 3 Admin Backup GET & write-only passphrase storage
    const adminSess = await createDatabaseSessionOnLogin({
      role: 'admin',
      rawIp: '203.0.113.55',
      userAgent: 'Vitest',
    });
    const adminToken = await signSessionToken('admin', {
      sid: adminSess.sid,
      maxAgeSeconds: adminSess.maxAgeSeconds,
    });

    const updateSchedRes = await backupPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/admin/backup', {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          origin: 'https://personal.jyotirmoyb.com',
          'x-csrf-token': adminSess.csrfToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          action: 'update-schedule',
          schedulePassphrase: 'rotated-passphrase-1234',
          scheduleEnabled: true,
        }),
      }),
    );
    expect(updateSchedRes.status).toBe(200);

    const statusRes = await backupGet(
      new NextRequest('https://personal.jyotirmoyb.com/api/admin/backup', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      }),
    );
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      config: { passphraseConfigured: boolean; passphraseMasked: string };
      runs: Array<{ id: string }>;
      restoreTests: Array<{ status: string }>;
    };
    expect(statusJson.config.passphraseConfigured).toBe(true);
    expect(statusJson.config.passphraseMasked).not.toContain('rotated-passphrase');
    expect(statusJson.runs.length).toBeGreaterThanOrEqual(1);
    expect(statusJson.restoreTests.some((t) => t.status === 'passed')).toBe(true);

    // Cleanup test domain record
    await executeSql(`delete from kitchen_items where id = $1::uuid`, [rec.id]);
  });
});
