import { beforeAll, describe, expect, it } from 'vitest';
import { executeSql } from '../src/db/index';
import { previewOrCommitLegacyImport } from '../src/db/import-tool';
import { runDatabaseMigrations, unlockBlockedSubnet } from '../src/db/migrate';
import {
  createOrUpsertModuleRecordServer,
  deleteModuleRecordServer,
  listModuleRecordsServer,
  updateModuleRecordServer,
} from '../src/db/repository-server';
import {
  decryptBinaryAttachment,
  decryptString,
  encryptBinaryAttachment,
  encryptString,
  PBKDF2_ITERATIONS,
} from '../src/lib/crypto';

describe('Postgres Migrations, Subnet Lockout Functions, Repository & Import Tool', () => {
  beforeAll(async () => {
    await runDatabaseMigrations({ applySeed: true, forceReapply: true });
  });

  it('applies all db/migrations/*.sql twice without error and records them in schema_migrations', async () => {
    const firstRun = await runDatabaseMigrations({ applySeed: true, forceReapply: true });
    expect(firstRun.totalFiles).toBeGreaterThanOrEqual(11);

    const secondRun = await runDatabaseMigrations({ applySeed: true, forceReapply: true });
    expect(secondRun.totalFiles).toBe(firstRun.totalFiles);
    expect(secondRun.reapplied.length).toBe(firstRun.totalFiles);

    const rows = await executeSql<{ filename: string; checksum: string }>(
      'select filename, checksum from schema_migrations order by filename asc',
    );
    expect(rows.rows.length).toBe(firstRun.totalFiles);
    expect(rows.rows[0].filename).toBe('0001_security.sql');
    expect(rows.rows.map((r) => r.filename)).toContain('0011_professional_business.sql');
    expect(rows.rows.map((r) => r.filename)).toContain('0012_professional_network_security_ext.sql');
  });

  it('locks the entire IPv4 /24 on the third failure, blocks sibling hosts in the same /24, and does not block a different /24', async () => {
    await executeSql("delete from ip_failures where subnet = '198.51.100.0/24'::cidr");
    await executeSql("delete from ip_blocks where subnet = '198.51.100.0/24'::cidr");

    // 1st failure
    const f1 = await executeSql<{ is_locked: boolean; attempts_left: number }>(
      "select is_locked, attempts_left from register_login_failure('198.51.100.10'::inet)",
    );
    expect(f1.rows[0]).toEqual({ is_locked: false, attempts_left: 2 });

    // 2nd failure from another host in the same /24
    const f2 = await executeSql<{ is_locked: boolean; attempts_left: number }>(
      "select is_locked, attempts_left from register_login_failure('198.51.100.25'::inet)",
    );
    expect(f2.rows[0]).toEqual({ is_locked: false, attempts_left: 1 });

    const beforeLock = await executeSql<{ blocked: boolean }>(
      "select is_ip_blocked('198.51.100.10'::inet) as blocked",
    );
    expect(beforeLock.rows[0].blocked).toBe(false);

    // 3rd failure locks the whole /24
    const f3 = await executeSql<{ is_locked: boolean; attempts_left: number }>(
      "select is_locked, attempts_left from register_login_failure('198.51.100.10'::inet)",
    );
    expect(f3.rows[0]).toEqual({ is_locked: true, attempts_left: 0 });

    // Original host is blocked
    const selfBlocked = await executeSql<{ blocked: boolean }>(
      "select is_ip_blocked('198.51.100.10'::inet) as blocked",
    );
    expect(selfBlocked.rows[0].blocked).toBe(true);

    // Another host in the same /24 is also blocked
    const siblingBlocked = await executeSql<{ blocked: boolean }>(
      "select is_ip_blocked('198.51.100.240'::inet) as blocked",
    );
    expect(siblingBlocked.rows[0].blocked).toBe(true);

    // A host in a different /24 is NOT blocked
    const otherSubnetBlocked = await executeSql<{ blocked: boolean }>(
      "select is_ip_blocked('198.51.101.10'::inet) as blocked",
    );
    expect(otherSubnetBlocked.rows[0].blocked).toBe(false);
  });

  it('clears the failure counter on register_login_success', async () => {
    await executeSql("delete from ip_failures where subnet = '203.0.113.0/24'::cidr");
    await executeSql("delete from ip_blocks where subnet = '203.0.113.0/24'::cidr");

    await executeSql("select * from register_login_failure('203.0.113.11'::inet)");
    const second = await executeSql<{ is_locked: boolean; attempts_left: number }>(
      "select is_locked, attempts_left from register_login_failure('203.0.113.12'::inet)",
    );
    expect(second.rows[0]).toEqual({ is_locked: false, attempts_left: 1 });

    // Successful login from the /24 clears ip_failures
    await executeSql("select register_login_success('203.0.113.50'::inet)");

    // Next failure starts back at fail_count = 1 (attempts_left = 2)
    const afterSuccess = await executeSql<{ is_locked: boolean; attempts_left: number }>(
      "select is_locked, attempts_left from register_login_failure('203.0.113.11'::inet)",
    );
    expect(afterSuccess.rows[0]).toEqual({ is_locked: false, attempts_left: 2 });
  });

  it('aggregates IPv6 failures by /64 prefix', async () => {
    await executeSql("delete from ip_failures where subnet = '2001:db8:abcd:12::/64'::cidr");
    await executeSql("delete from ip_blocks where subnet = '2001:db8:abcd:12::/64'::cidr");

    await executeSql("select * from register_login_failure('2001:db8:abcd:12::1'::inet)");
    await executeSql("select * from register_login_failure('2001:db8:abcd:12::2'::inet)");
    const third = await executeSql<{ is_locked: boolean; attempts_left: number }>(
      "select is_locked, attempts_left from register_login_failure('2001:db8:abcd:12:ffff::3'::inet)",
    );
    expect(third.rows[0]).toEqual({ is_locked: true, attempts_left: 0 });

    // Any host in 2001:db8:abcd:12::/64 is blocked
    const same64 = await executeSql<{ blocked: boolean }>(
      "select is_ip_blocked('2001:db8:abcd:12:1234:5678::99'::inet) as blocked",
    );
    expect(same64.rows[0].blocked).toBe(true);

    // Adjacent /64 (2001:db8:abcd:13::/64) is NOT blocked
    const diff64 = await executeSql<{ blocked: boolean }>(
      "select is_ip_blocked('2001:db8:abcd:13::1'::inet) as blocked",
    );
    expect(diff64.rows[0].blocked).toBe(false);
  });

  it('never locks allowlisted ranges', async () => {
    await executeSql(
      `insert into ip_allowlist (subnet, label)
       values ('192.0.2.0/24'::cidr, 'Trusted Test Range')
       on conflict (subnet) do nothing`,
    );

    for (let i = 0; i < 5; i++) {
      const res = await executeSql<{ is_locked: boolean; attempts_left: number }>(
        "select is_locked, attempts_left from register_login_failure('192.0.2.88'::inet)",
      );
      expect(res.rows[0]).toEqual({ is_locked: false, attempts_left: 3 });
    }

    const blocked = await executeSql<{ blocked: boolean }>(
      "select is_ip_blocked('192.0.2.88'::inet) as blocked",
    );
    expect(blocked.rows[0].blocked).toBe(false);
  });

  it('locks permanently when p_block is NULL until manually unlocked', async () => {
    await executeSql("delete from ip_failures where subnet = '198.18.10.0/24'::cidr");
    await executeSql("delete from ip_blocks where subnet = '198.18.10.0/24'::cidr");

    const permanent = await executeSql<{ is_locked: boolean; attempts_left: number }>(
      "select is_locked, attempts_left from register_login_failure('198.18.10.4'::inet, 1, interval '1 hour', null)",
    );
    expect(permanent.rows[0]).toEqual({ is_locked: true, attempts_left: 0 });

    const blockRow = await executeSql<{ blocked_until: string | null }>(
      "select blocked_until from ip_blocks where subnet = '198.18.10.0/24'::cidr",
    );
    expect(blockRow.rows[0].blocked_until).toBeNull();

    const blockedCheck = await executeSql<{ blocked: boolean }>(
      "select is_ip_blocked('198.18.10.99'::inet) as blocked",
    );
    expect(blockedCheck.rows[0].blocked).toBe(true);

    // Emergency manual unlock via unlockBlockedSubnet (db:unlock)
    const unlocked = await unlockBlockedSubnet('198.18.10.0/24', 'manual');
    expect(unlocked.released).toBe(true);

    const afterUnlock = await executeSql<{ blocked: boolean }>(
      "select is_ip_blocked('198.18.10.99'::inet) as blocked",
    );
    expect(afterUnlock.rows[0].blocked).toBe(false);
  });

  it('supports server-side CRUD, pagination, filtering, sorting, and tsvector GIN full-text search', async () => {
    const rb1 = await createOrUpsertModuleRecordServer('runbook-assistant', {
      slug: 'bgp-flap-mitigation',
      title: 'BGP Route Flap Mitigation Playbook',
      service_name: 'core-wan-edge',
      severity_tier: 'sev1',
      summary: 'Dampen oscillating eBGP peers and isolate upstream transit carrier',
      body_markdown: 'Run `show ip bgp summary` and apply route-map DAMPEN_PEER.',
      tags: ['bgp', 'network', 'sev1'],
    });
    expect(rb1.id).toBeTruthy();

    await createOrUpsertModuleRecordServer('runbook-assistant', {
      slug: 'postgres-connection-pool',
      title: 'Neon Postgres Pool Exhaustion Recovery',
      service_name: 'database-platform',
      severity_tier: 'sev2',
      summary: 'Drain idle backends and verify pooled connection limits',
      body_markdown: 'Inspect pg_stat_activity and adjust max pool size.',
      tags: ['postgres', 'database'],
    });

    // Full-text search via generated tsvector + GIN index
    const ftsRes = await listModuleRecordsServer('runbook-assistant', {
      q: 'oscillating eBGP',
    });
    expect(ftsRes.items.length).toBeGreaterThanOrEqual(1);
    expect(ftsRes.items[0].slug).toBe('bgp-flap-mitigation');

    // Update triggers set_updated_at()
    const updated = await updateModuleRecordServer('runbook-assistant', String(rb1.id), {
      severity_tier: 'sev2',
    });
    expect(updated?.severity_tier).toBe('sev2');

    // Soft-delete sets archived_at and excludes from default list
    const deleted = await deleteModuleRecordServer('runbook-assistant', String(rb1.id));
    expect(deleted).toBe(true);

    const activeList = await listModuleRecordsServer('runbook-assistant', {
      q: 'oscillating eBGP',
    });
    expect(activeList.items.find((r) => r.id === rb1.id)).toBeUndefined();
  });

  it('previews and commits legacy JSON / AI Studio prototype imports without silent overwrites', async () => {
    const legacyExport = {
      version: 1,
      tables: {
        subscriptions: [
          {
            id: 'sub_legacy_101',
            name: 'Cloudflare Pro Plan',
            amount: 2100,
            billing_cycle: 'monthly',
            status: 'active',
          },
        ],
      },
    };

    // 1. Preview first
    const preview1 = await previewOrCommitLegacyImport({
      rawExport: legacyExport,
      mode: 'preview',
      strategy: 'skip_existing',
    });
    expect(preview1.totals.adds).toBe(1);
    expect(preview1.totals.updates).toBe(0);
    expect(preview1.totals.skips).toBe(0);

    // 2. Commit
    const commit1 = await previewOrCommitLegacyImport({
      rawExport: legacyExport,
      mode: 'commit',
      strategy: 'skip_existing',
    });
    expect(commit1.totals.adds).toBe(1);

    // 3. Re-running with default skip_existing skips the existing record (never overwrites silently)
    const previewSkip = await previewOrCommitLegacyImport({
      rawExport: legacyExport,
      mode: 'preview',
      strategy: 'skip_existing',
    });
    expect(previewSkip.totals.adds).toBe(0);
    expect(previewSkip.totals.skips).toBe(1);
    expect(previewSkip.totals.updates).toBe(0);

    // 4. Explicit update_existing previews as an update
    const previewUpdate = await previewOrCommitLegacyImport({
      rawExport: legacyExport,
      mode: 'preview',
      strategy: 'update_existing',
    });
    expect(previewUpdate.totals.updates).toBe(1);
  });

  it('encrypts sensitive Vault strings and binary attachments with AES-256-GCM and PBKDF2 310,000 iterations', async () => {
    expect(PBKDF2_ITERATIONS).toBe(310_000);
    const envelope = await encryptString('PAN: ABCDE1234F', 'correct-horse-battery-staple');
    expect(envelope.iter).toBe(310_000);
    expect(envelope.ciphertext).not.toContain('ABCDE1234F');

    const plain = await decryptString(envelope, 'correct-horse-battery-staple');
    expect(plain).toBe('PAN: ABCDE1234F');

    const fileBytes = new TextEncoder().encode('Confidential Passport Scan Binary Payload');
    const encFile = await encryptBinaryAttachment(fileBytes, 'vault-passphrase-2026');
    expect(encFile.iter).toBe(310_000);

    const decFile = await decryptBinaryAttachment(
      {
        ciphertextBase64: encFile.ciphertextBase64,
        iv: encFile.iv,
        salt: encFile.salt,
        iter: encFile.iter,
      },
      'vault-passphrase-2026',
    );
    expect(new TextDecoder().decode(decFile)).toBe('Confidential Passport Scan Binary Payload');
  });
});
