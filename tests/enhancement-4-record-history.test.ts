import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { executeSql } from '../src/db/index';
import {
  createOrUpsertModuleRecordServer,
  getModuleRecordServer,
  updateModuleRecordServer,
} from '../src/db/repository-server';
import {
  captureRecordVersionServer,
  listRecordVersionsServer,
  purgeRecordVersionsServer,
  restoreRecordVersionServer,
} from '../src/lib/record-history';

describe('Enhancement 4 — Record History and Undo (record_versions, Restore & 90-Day Purge)', () => {
  beforeAll(async () => {
    await ensureDatabaseMigrated();
  });

  it('ships idempotent migration 0043_record_versions.sql with ROLLBACK block', async () => {
    const sqlPath = path.join(process.cwd(), 'db', 'migrations', '0043_record_versions.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    expect(sql).toContain('create table if not exists record_versions');
    expect(sql).toContain('-- ROLLBACK');

    const statements = sql
      .split('-- ROLLBACK')[0]
      .split(/;\s*\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      await executeSql(stmt);
    }
  });

  it('captures previous JSON snapshot, restores prior version cleanly, and supports 90-day retention purge', async () => {
    const created = await createOrUpsertModuleRecordServer('bills', {
      name: 'Fiber Broadband Plan',
      provider: 'ACT Fibernet',
      category: 'utilities',
      amount: '1299',
      currency: 'INR',
      billingCycle: 'monthly',
      nextDueDate: '2026-12-25',
      status: 'active',
    });
    const recordId = String(created.id);

    // Snapshot before updating
    const snapshot = await captureRecordVersionServer({
      moduleSlug: 'bills',
      tableName: 'subscriptions',
      recordId,
      action: 'update',
      previousJson: created,
      changedBy: 'admin',
    });

    await updateModuleRecordServer('bills', recordId, {
      name: 'Fiber Broadband Plan (Changed Accidentally)',
      amount: '9999',
    });

    const modified = await getModuleRecordServer('bills', recordId);
    expect(modified?.name).toBe('Fiber Broadband Plan (Changed Accidentally)');

    // Restore from record_versions
    const restoreRes = await restoreRecordVersionServer({
      versionId: snapshot.id,
      actor: 'admin',
    });
    expect(restoreRes.ok).toBe(true);

    const afterRestore = await getModuleRecordServer('bills', recordId);
    expect(afterRestore?.name).toBe('Fiber Broadband Plan');
    expect(Number(afterRestore?.amount)).toBe(1299);

    // Listing should now contain both the update snapshot and the reversible restore snapshot
    const list = await listRecordVersionsServer({ moduleSlug: 'bills', recordId });
    expect(list.versions.length).toBeGreaterThanOrEqual(2);
    expect(list.versions.some((v) => v.action === 'restore')).toBe(true);

    // Age one snapshot to 120 days ago and verify 90-day retention purge deletes only the aged row
    await executeSql(
      `update record_versions set changed_at = now() - interval '120 days' where id = $1::uuid`,
      [snapshot.id],
    );

    const purge = await purgeRecordVersionsServer({ olderThanDays: 90 });
    expect(purge.deletedCount).toBeGreaterThanOrEqual(1);
    expect(purge.remainingCount).toBeGreaterThanOrEqual(1);
  });
});
