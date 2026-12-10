import 'fake-indexeddb/auto';
import { NextRequest } from 'next/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handleAnalyzeUrlRequest } from '../api/_lib/handlers';
import { assertPublicHostname } from '../api/_lib/security';
import { POST as loginPost } from '../app/api/auth/login/route';
import { POST as logoutPost } from '../app/api/auth/logout/route';
import { GET as healthGet } from '../app/api/health/route';
import { proxy, isPasswordGateEnforced } from '../proxy';
import { runSecretScan } from '../scripts/scan-secrets.mjs';
import {
  validateScryptHashFormat,
  verifyEnvAndHashes,
} from '../scripts/verify-env-and-hashes.mjs';
import {
  applyBackupImport,
  exportVersionedBackup,
  previewBackupImport,
} from '../src/core/backup';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated, unlockBlockedSubnet } from '../src/db/migrate';
import {
  createOrUpsertModuleRecordServer,
  listModuleRecordsServer,
} from '../src/db/repository-server';
import { hashPassword } from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME } from '../src/lib/auth-token';
import { encryptString } from '../src/lib/crypto';
import { db, saveModuleData } from '../src/lib/db';

describe('Final Go-Live Pass: Security Review, SSRF, Ciphertext, Backup Restore & End-to-End Smoke Suite', () => {
  const origSiteHash = process.env.SITE_PASSWORD_HASH;
  const origAdminHash = process.env.ADMIN_PASSWORD_HASH;
  const origSessionSecret = process.env.SESSION_SECRET;
  const origConfigEncKey = process.env.CONFIG_ENCRYPTION_KEY;
  const origDatabaseUrl = process.env.DATABASE_URL;
  const origDelay = process.env.LOGIN_FIXED_DELAY_MS;

  let validSiteHash = '';
  let validAdminHash = '';

  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    process.env.SESSION_SECRET = 'golive_session_secret_32_characters_minimum';
    await ensureDatabaseMigrated();
    validSiteHash = await hashPassword('GoLiveSitePass!2026');
    validAdminHash = await hashPassword('GoLiveAdminPass!2026');
  }, 20_000);

  beforeEach(async () => {
    process.env.SITE_PASSWORD_HASH = validSiteHash;
    process.env.ADMIN_PASSWORD_HASH = validAdminHash;
    process.env.SESSION_SECRET = 'golive_session_secret_32_characters_minimum';
    process.env.CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.LOGIN_FIXED_DELAY_MS = '5';

    await executeSql('delete from ip_failures');
    await executeSql('delete from ip_blocks');
    await executeSql("delete from ip_allowlist where subnet <> '127.0.0.1/32'::cidr");
    await executeSql('delete from auth_attempts');
  });

  afterEach(() => {
    if (origSiteHash === undefined) delete process.env.SITE_PASSWORD_HASH;
    else process.env.SITE_PASSWORD_HASH = origSiteHash;
    if (origAdminHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
    else process.env.ADMIN_PASSWORD_HASH = origAdminHash;
    if (origSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = origSessionSecret;
    if (origConfigEncKey === undefined) delete process.env.CONFIG_ENCRYPTION_KEY;
    else process.env.CONFIG_ENCRYPTION_KEY = origConfigEncKey;
    if (origDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = origDatabaseUrl;
    if (origDelay === undefined) delete process.env.LOGIN_FIXED_DELAY_MS;
    else process.env.LOGIN_FIXED_DELAY_MS = origDelay;
  });

  it('1. Gate Verification: serves zero private content logged out (HTML, JSON, manifest, service worker, icons, source maps)', async () => {
    const htmlRoutes = [
      'https://personal.jyotirmoyb.com/',
      'https://personal.jyotirmoyb.com/personal/money/tax-tds',
      'https://personal.jyotirmoyb.com/professional/business/gst-invoice',
      'https://personal.jyotirmoyb.com/admin/overview',
    ];
    for (const url of htmlRoutes) {
      const res = await proxy(new NextRequest(url));
      expect(res.status).toBe(307);
      expect(res.headers.get('location')).toContain('/lock');
    }

    const protectedAssetsAndApis = [
      'https://personal.jyotirmoyb.com/api/health',
      'https://personal.jyotirmoyb.com/api/admin/overview',
      'https://personal.jyotirmoyb.com/manifest.webmanifest',
      'https://personal.jyotirmoyb.com/sw.js',
      'https://personal.jyotirmoyb.com/icon.svg',
      'https://personal.jyotirmoyb.com/_next/static/chunks/app-page.js.map',
      'https://personal.jyotirmoyb.com/static/bundle.js.map',
    ];
    for (const url of protectedAssetsAndApis) {
      const res = await proxy(new NextRequest(url));
      expect(res.status).toBe(401);
    }
  });

  it('2. SSRF Protections: blocks private IPs, redirects to private IPs, DNS rebinding, and non-HTTP schemes', async () => {
    // 2a. Direct private / loopback / metadata / link-local / numeric IPs
    const privateHostnames = [
      'localhost',
      '127.0.0.1',
      '10.0.0.1',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '0.0.0.0',
      '::1',
      'fc00::1',
      'fe80::1',
      '2130706433', // decimal for 127.0.0.1
    ];
    for (const host of privateHostnames) {
      await expect(assertPublicHostname(host)).rejects.toThrow();
    }

    // 2b. Non-HTTP schemes rejected by handleAnalyzeUrlRequest
    for (const badSchemeUrl of [
      'file:///etc/passwd',
      'ftp://internal.corp/secret.txt',
      'gopher://127.0.0.1:6379/_INFO',
      'javascript:alert(1)',
    ]) {
      const res = await handleAnalyzeUrlRequest({ url: badSchemeUrl });
      expect(res.status).toBe(400);
    }

    // 2c. Redirect from a public URL to a private metadata IP (169.254.169.254) is blocked
    const redirectToMetadataRes = await handleAnalyzeUrlRequest(
      { url: 'https://public.example.com/start' },
      {
        resolver: async (hostname) => {
          if (hostname === 'public.example.com') {
            return [{ address: '93.184.216.34', family: 4 }];
          }
          return [{ address: '169.254.169.254', family: 4 }];
        },
        headFetcher: async () => ({
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/iam' },
        }),
      },
    );
    expect(redirectToMetadataRes.status).toBe(400);
    expect((redirectToMetadataRes.json as { error?: string }).error).toMatch(
      /Blocked|private|reserved|internal|Redirect/i,
    );

    // 2d. DNS rebinding across redirect hop (first lookup public 93.184.216.34, second lookup rebounds to 127.0.0.1)
    let lookupCount = 0;
    const firstHop = await assertPublicHostname('rebind.attacker.example', async () => {
      lookupCount += 1;
      return lookupCount === 1
        ? [{ address: '93.184.216.34', family: 4 }]
        : [{ address: '127.0.0.1', family: 4 }];
    });
    expect(firstHop.addresses).toEqual(['93.184.216.34']);

    // Second hop / re-resolution immediately catches the rebound 127.0.0.1 address
    await expect(
      assertPublicHostname('rebind.attacker.example', async () => [
        { address: '127.0.0.1', family: 4 },
      ]),
    ).rejects.toThrow(/Blocked|private|reserved/i);
  });

  it('3. Ciphertext Verification & Daily Encrypted Backup Restore Test: sensitive fields stay ciphertext in Postgres, exports, and backups', async () => {
    const secretAadhaarNumber = '9999-8888-7777-SECRET-AADHAAR';
    const vaultPassphrase = 'VaultStrongPassphrase!2026';
    const envelope = await encryptString(secretAadhaarNumber, vaultPassphrase);

    // Save into PostgreSQL vault_documents & vault_notes
    const docRecord = await createOrUpsertModuleRecordServer('document-vault', {
      id: 'golive-doc-1',
      docCategory: 'identity',
      title: 'Primary Aadhaar Card',
      issuer: 'UIDAI',
      encryptedPayload: JSON.stringify(envelope),
      iv: envelope.iv,
      salt: envelope.salt,
    });
    expect(JSON.stringify(docRecord)).not.toContain(secretAadhaarNumber);
    expect(JSON.stringify(docRecord)).toContain(envelope.ciphertext);

    const rawDbRows = await executeSql<{ encrypted_payload: unknown }>(
      'select encrypted_payload from vault_documents where id = $1::uuid',
      [String(docRecord.id)],
    );
    expect(rawDbRows.rows.length).toBe(1);
    expect(JSON.stringify(rawDbRows.rows[0])).not.toContain(secretAadhaarNumber);
    expect(JSON.stringify(rawDbRows.rows[0])).toContain(envelope.ciphertext);

    const noteRecord = await createOrUpsertModuleRecordServer('notes-vault', {
      id: 'golive-note-1',
      title: 'Core Router Root Credential',
      entryType: 'number',
      isEncrypted: true,
      status: 'locked',
      plaintextBody: null,
      encryptedPayload: JSON.stringify(envelope),
      iv: envelope.iv,
      salt: envelope.salt,
    });
    expect(noteRecord.plaintextBody ?? noteRecord.plaintext_body).toBeNull();
    expect(JSON.stringify(noteRecord)).not.toContain(secretAadhaarNumber);

    // Verify Daily Encrypted Backup Export (.enc.json) & Restore
    await db.moduleStates.clear();
    await db.vaultItems.clear();
    await saveModuleData('tax-tds', [{ id: 'fy-2025-26', regime: 'new' }]);
    await db.vaultItems.put({
      id: 'golive-doc-1',
      title: 'Primary Aadhaar Card',
      category: 'Passport',
      expiryDate: '2030-01-01',
      reminderDays: 90,
      envelope,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const backupPassphrase = 'DailyAdminBackupPass!2026';
    const encryptedExportJson = await exportVersionedBackup(backupPassphrase);
    expect(encryptedExportJson).not.toContain(secretAadhaarNumber);
    expect(encryptedExportJson).not.toContain('Primary Aadhaar Card'); // outer container encrypts everything

    // Dry-run preview
    const preview = await previewBackupImport(encryptedExportJson, backupPassphrase);
    expect(preview.encrypted).toBe(true);
    expect(preview.vaultItems).toHaveLength(1);

    // Clear local store and restore from encrypted backup
    await db.moduleStates.clear();
    await db.vaultItems.clear();
    const previewForRestore = await previewBackupImport(encryptedExportJson, backupPassphrase);
    const restoreResult = await applyBackupImport(previewForRestore, 'merge');
    expect(restoreResult.added).toBeGreaterThanOrEqual(1);

    const restoredVaultItem = await db.vaultItems.get('golive-doc-1');
    expect(restoredVaultItem?.envelope.ciphertext).toBe(envelope.ciphertext);
    expect(JSON.stringify(restoredVaultItem)).not.toContain(secretAadhaarNumber);
  });

  it('4. Repository Secret Scan & Hash Validator: confirms zero tracked .env leaks and validates distinct scrypt hashes', () => {
    const scanResult = runSecretScan();
    expect(scanResult.scannedCount).toBeGreaterThan(250);
    expect(scanResult.violations).toEqual([]);

    // Valid distinct scrypt hashes pass
    expect(validateScryptHashFormat(validSiteHash).valid).toBe(true);
    expect(validateScryptHashFormat(validAdminHash).valid).toBe(true);

    // Shell-expanded/corrupted hash (missing $-delimited segments) fails
    expect(validateScryptHashFormat('scrypt6384').valid).toBe(false);

    // Identical SITE_PASSWORD_HASH and ADMIN_PASSWORD_HASH fail distinctness check
    const sameHashReport = verifyEnvAndHashes({
      DATABASE_URL: 'postgresql://neondb_owner:secret@ep-main.ap-southeast-1.aws.neon.tech/neondb',
      SITE_PASSWORD_HASH: validSiteHash,
      ADMIN_PASSWORD_HASH: validSiteHash,
      SESSION_SECRET: 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6',
      CONFIG_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      CRON_SECRET: 'cron_secret_32_chars_minimum_ok_12',
    });
    expect(sameHashReport.allValid).toBe(false);

    const distinctReport = verifyEnvAndHashes({
      DATABASE_URL: 'postgresql://neondb_owner:secret@ep-main.ap-southeast-1.aws.neon.tech/neondb',
      SITE_PASSWORD_HASH: validSiteHash,
      ADMIN_PASSWORD_HASH: validAdminHash,
      SESSION_SECRET: 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6',
      CONFIG_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      CRON_SECRET: 'cron_secret_32_chars_minimum_ok_12',
    });
    expect(distinctReport.allValid).toBe(true);
    expect(isPasswordGateEnforced()).toBe(true);
  });

  it('5. End-to-End Go-Live Smoke Flow: 3x wrong password subnet lockout -> unlock -> login -> gated health check -> record creation -> logout cache purge', async () => {
    const testIp = '198.51.100.14';
    const siblingIpInSame24 = '198.51.100.220';

    const makeLoginReq = (ip: string, password: string) =>
      new NextRequest('https://personal.jyotirmoyb.com/api/auth/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://personal.jyotirmoyb.com',
          'x-requested-with': 'fetch',
          'x-vercel-forwarded-for': ip,
        },
        body: JSON.stringify({ password }),
      });

    // 1. Wrong password 3 times from test subnet 198.51.100.14
    const attempt1 = await loginPost(makeLoginReq(testIp, 'WrongPass1'));
    expect(attempt1.status).toBe(401);
    const attempt2 = await loginPost(makeLoginReq(testIp, 'WrongPass2'));
    expect(attempt2.status).toBe(401);
    const attempt3 = await loginPost(makeLoginReq(testIp, 'WrongPass3'));
    expect(attempt3.status).toBe(423);

    // Sibling IP in 198.51.100.0/24 is locked out even with the correct password
    const blockedAttempt = await loginPost(makeLoginReq(siblingIpInSame24, 'GoLiveSitePass!2026'));
    expect(blockedAttempt.status).toBe(423);

    // 2. Unlock 198.51.100.0/24
    const unlockReport = await unlockBlockedSubnet('198.51.100.0/24');
    expect(unlockReport.released).toBe(true);
    expect(unlockReport.rowCount).toBeGreaterThanOrEqual(1);

    // 3. Correct login succeeds and sets session cookie + per-session CSRF token
    const loginRes = await loginPost(makeLoginReq(testIp, 'GoLiveSitePass!2026'));
    expect(loginRes.status).toBe(200);
    const loginJson = (await loginRes.json()) as { csrfToken?: string };
    expect(typeof loginJson.csrfToken).toBe('string');
    const csrfToken = loginJson.csrfToken || '';
    const setCookieHeader = loginRes.headers.get('set-cookie') || '';
    expect(setCookieHeader).toContain(`${SESSION_COOKIE_NAME}=`);
    const tokenMatch = setCookieHeader.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
    expect(tokenMatch).not.toBeNull();
    const sessionToken = tokenMatch![1];

    // 4. Health endpoint behind the gate returns 401 when logged out and 200 with DB diagnostics when logged in
    const unauthHealth = await healthGet(
      new NextRequest('https://personal.jyotirmoyb.com/api/health'),
    );
    expect(unauthHealth.status).toBe(401);

    const authHealth = await healthGet(
      new NextRequest('https://personal.jyotirmoyb.com/api/health', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
    );
    expect(authHealth.status).toBe(200);
    const healthJson = await authHealth.json();
    expect(healthJson.status).toBe('ok');
    expect(healthJson.dbConnected).toBe(true);
    expect(healthJson.schemaVersion).toBe('0022_module_states_and_site_config.sql');

    // 5. Create and read back a record in Postgres repository
    const createdItem = await createOrUpsertModuleRecordServer('kitchen', {
      id: 'golive-smoke-pantry-1',
      name: 'Darjeeling First Flush Tea',
      category: 'Beverages',
      quantity: 2,
      minQuantity: 1,
      unit: 'pack',
    });
    const pantryItems = await listModuleRecordsServer('kitchen');
    expect(pantryItems.items.some((item) => item.id === createdItem.id)).toBe(true);

    // 6. Logout revokes DB session and emits Clear-Site-Data header to purge caches
    const logoutRes = await logoutPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/auth/logout', {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
          origin: 'https://personal.jyotirmoyb.com',
          'x-csrf-token': csrfToken,
          'x-requested-with': 'fetch',
        },
      }),
    );
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('clear-site-data')).toContain('"cache"');
    expect(logoutRes.headers.get('clear-site-data')).toContain('"storage"');

    // Replaying the revoked session token against /api/health now returns 401
    const replayHealth = await healthGet(
      new NextRequest('https://personal.jyotirmoyb.com/api/health', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
    );
    expect(replayHealth.status).toBe(401);
  });
});
