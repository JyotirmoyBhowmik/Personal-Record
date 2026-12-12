import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const blobStore = new Map<string, string>();
let corruptNextRead = false;

vi.mock('@vercel/blob', () => ({
  put: vi.fn(async (key: string, body: string, opts?: { access?: string }) => {
    if (opts?.access !== 'private') {
      throw new Error(`Expected private access, got ${opts?.access}`);
    }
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
    const payload = corruptNextRead ? `${content}::tampered` : content;
    corruptNextRead = false;
    return {
      statusCode: 200,
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(payload));
          controller.close();
        },
      }),
    };
  }),
  del: vi.fn(async (key: string) => {
    blobStore.delete(key);
  }),
}));

const branchSqlMock = vi.fn(async (queryText: string) => {
  if (queryText.includes('select count(*)::int as cnt')) {
    return [{ cnt: 1 }];
  }
  return [];
});

vi.mock('@neondatabase/serverless', () => ({
  neon: vi.fn(() => ({
    query: (...args: unknown[]) => branchSqlMock(String(args[0] ?? '')),
  })),
}));

import { POST as cronPost } from '../app/api/cron/[[...task]]/route';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { createOrUpsertModuleRecordServer } from '../src/db/repository-server';
import {
  checkBackupFreshnessAndAlertServer,
  runMonthlyBackupRestoreTestServer,
  runScheduledBackupServer,
} from '../src/lib/scheduled-backups';

describe('Issue 3 — Scheduled Backups Hardening, SHA-256 Read-Back, Neon Branch Restore & 8-Day Alert', () => {
  const localDir = path.join(process.cwd(), '.backups-private');

  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.SESSION_SECRET = 'issue3_backups_test_session_secret_32bytes';
    process.env.CONFIG_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    process.env.CRON_SECRET = 'issue3-cron-secret-32-chars-minimum-123';
    process.env.BACKUP_ENCRYPTION_PASSPHRASE = 'issue3-strong-backup-passphrase-99';
    await ensureDatabaseMigrated();
  });

  afterEach(() => {
    blobStore.clear();
    corruptNextRead = false;
    delete process.env.BLOB_READ_WRITE_TOKEN;
    delete process.env.NEON_API_KEY;
    delete process.env.NEON_PROJECT_ID;
    branchSqlMock.mockClear();
    vi.restoreAllMocks();
  });

  it('refuses scheduled backups without BLOB_READ_WRITE_TOKEN and never writes to local disk', async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await fs.rm(localDir, { recursive: true, force: true });

    const res = await cronPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/cron/backup-scheduled', {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
      }),
      { params: Promise.resolve({ task: ['backup-scheduled'] }) },
    );

    expect(res.status).toBe(500);
    const json = (await res.json()) as {
      ok: boolean;
      run: {
        status: string;
        storageBackend: string;
        encrypted: boolean;
        errorMessage: string | null;
      };
    };
    expect(json.ok).toBe(false);
    expect(json.run.status).toBe('failed');
    expect(json.run.storageBackend).toBe('none');
    expect(json.run.encrypted).toBe(false);
    expect(json.run.errorMessage).toContain('BLOB_READ_WRITE_TOKEN');

    // Assert local disk directory was NOT created
    const exists = await fs
      .access(localDir)
      .then(() => true)
      .catch(() => false);
    expect(exists).toBe(false);
  });

  it('fails backup and marks encrypted=false when read-back SHA-256 verification mismatches', async () => {
    process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_issue3_test';
    corruptNextRead = true;

    const run = await runScheduledBackupServer({ runType: 'scheduled' });
    expect(run.status).toBe('failed');
    expect(run.encrypted).toBe(false);
    expect(run.errorMessage).toContain('SHA-256 mismatch');
  });

  it('uses a temporary Neon branch for restore tests when NEON_API_KEY + project ID exist and deletes it in finally', async () => {
    process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_issue3_test';
    process.env.NEON_API_KEY = 'napi_issue3_test_key';

    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ('backup.neon_project_id', 'proj-issue3-neon', false, 'admin', now())
       on conflict (key) do update set value = excluded.value`,
    );

    const rec = await createOrUpsertModuleRecordServer('kitchen', {
      id: 'issue3-neon-restore-item',
      name: 'Issue 3 Cardamom',
      category: 'Spices',
      quantity: 2,
      minQuantity: 1,
      unit: 'jar',
    });

    const backupRun = await runScheduledBackupServer({ runType: 'scheduled' });
    expect(backupRun.status).toBe('success');
    expect(backupRun.encrypted).toBe(true);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/branches') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            branch: { id: 'br-temp-issue3-99' },
            connection_uris: [
              {
                connection_uri: ['postgresql://', 'testuser', ':dummy', '@ep-temp-issue3.ap-southeast-1.aws.neon.tech/neondb'].join(''),
              },
            ],
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/branches/br-temp-issue3-99') && init?.method === 'DELETE') {
        return new Response(JSON.stringify({ branch: { id: 'br-temp-issue3-99' } }), { status: 200 });
      }
      return new Response('unexpected', { status: 500 });
    });

    const restoreResult = await runMonthlyBackupRestoreTestServer({ actor: 'test' });
    expect(restoreResult.targetMode).toBe('neon-branch');
    expect(restoreResult.branchId).toBe('br-temp-issue3-99');
    expect(restoreResult.branchDeleted).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/projects/proj-issue3-neon/branches/br-temp-issue3-99'),
      expect.objectContaining({ method: 'DELETE' }),
    );

    await executeSql(`delete from kitchen_items where id = $1::uuid`, [rec.id]);
    await executeSql(`delete from app_settings where key = 'backup.neon_project_id'`);
  });

  it('queues a link-less alert email when no verified backup exists in the last 8 days and skips when fresh', async () => {
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ('alerts.email_to', 'owner@example.com', false, 'test', now()),
              ('alerts.channels.email_enabled', 'true', false, 'test', now())
       on conflict (key) do update set value = excluded.value`,
    );
    await executeSql(`delete from app_settings where key = 'backup.stale_alert_last_sent_at'`);
    await executeSql(`delete from backup_runs`);
    await executeSql(`delete from notifications_outbox where subject like '%No verified backup%'`);

    // No verified backup -> stale alert queued
    const staleRes = await checkBackupFreshnessAndAlertServer({ nowMs: Date.now() });
    expect(staleRes.stale).toBe(true);
    expect(staleRes.alertQueued).toBe(true);

    // Dedup within 24h prevents repeat spam
    const dedupRes = await checkBackupFreshnessAndAlertServer({ nowMs: Date.now() + 60_000 });
    expect(dedupRes.stale).toBe(true);
    expect(dedupRes.alertQueued).toBe(false);

    // Recent verified backup clears stale status
    await executeSql(
      `insert into backup_runs (
         run_type, status, storage_backend, storage_key, encrypted, checksum_sha256, created_at
       ) values ('scheduled', 'success', 'vercel-blob-private', 'backups/fresh.enc.json', true, 'abc123', now())`,
    );
    const freshRes = await checkBackupFreshnessAndAlertServer({ nowMs: Date.now() });
    expect(freshRes.stale).toBe(false);
    expect(freshRes.alertQueued).toBe(false);
  });
});
