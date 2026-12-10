import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated, unlockBlockedSubnet } from '../src/db/migrate';
import {
  getEnvOnlyKeysStatus,
  loadAllResolvedSettings,
  maskSecretValue,
  resolveSettingWithPrecedence,
  saveAdminSettingsBatch,
  serializeResolvedSettingForClient,
} from '../src/lib/admin-settings';
import {
  ADMIN_ELEVATION_TTL_MS,
  createDatabaseSessionOnLogin,
  decryptServerConfig,
  elevateSessionToAdmin,
  encryptServerConfig,
  hashPassword,
  isDatabaseIpBlocked,
  verifyAdminElevation,
} from '../src/lib/auth-server';
import {
  computeOutboxBackoffSeconds,
  enqueueOutboxNotification,
  processNotificationsOutbox,
  runDailyAlertScanAndDigest,
  sanitizeTransportError,
  sendTestAlertEmail,
  setMockOutboxTransport,
  type OutboxEmailMessage,
} from '../src/lib/outbox-worker';

describe('Admin Area (/admin): Settings Model, Encryption, Masking, Outbox Worker & 15m Elevation', () => {
  beforeAll(async () => {
    process.env.CONFIG_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    await ensureDatabaseMigrated();
  });

  it('encrypts and decrypts app_settings secrets in v1:iv:tag:ciphertext AES-256-GCM format', () => {
    const plaintext = 'gmail-app-password-abcd-efgh-ijkl-mn79';
    const encrypted = encryptServerConfig(plaintext);

    expect(encrypted.startsWith('v1:')).toBe(true);
    const segments = encrypted.split(':');
    expect(segments.length).toBe(4);
    expect(segments[0]).toBe('v1');
    expect(encrypted).not.toContain(plaintext);

    const decrypted = decryptServerConfig(encrypted);
    expect(decrypted).toBe(plaintext);
  });

  it('masks secrets as write-only ("set" / "not set" + last 2 chars) and never leaks plaintext', () => {
    expect(maskSecretValue('')).toEqual({
      isSet: false,
      last2: null,
      masked: 'not set',
    });
    expect(maskSecretValue(null)).toEqual({
      isSet: false,
      last2: null,
      masked: 'not set',
    });

    const masked = maskSecretValue('re_live_secret_token_9Z');
    expect(masked).toEqual({
      isSet: true,
      last2: '9Z',
      masked: 'set (••9Z)',
    });

    const dbMap = new Map<string, { value: string | null; isSecret?: boolean }>([
      [
        'alerts.resend.api_key',
        { value: encryptServerConfig('re_live_secret_token_9Z'), isSecret: true },
      ],
    ]);
    const resolved = resolveSettingWithPrecedence('alerts.resend.api_key', dbMap);
    const clientPayload = serializeResolvedSettingForClient(resolved);

    expect(clientPayload.isSecret).toBe(true);
    expect(clientPayload.isSet).toBe(true);
    expect(clientPayload.last2).toBe('9Z');
    expect(clientPayload.masked).toBe('set (••9Z)');
    expect(clientPayload.value).toBe('');
    expect(JSON.stringify(clientPayload)).not.toContain('re_live_secret_token_9Z');
  });

  it('resolves setting values in strict precedence order: db -> env -> default', () => {
    const mockEnv = {
      ...process.env,
      SMTP_HOST: 'smtp.env-override.internal',
    } as NodeJS.ProcessEnv;

    // 1. Default when neither DB nor Env has the value
    const emptyDb = new Map<string, { value: string | null }>();
    const fromDefault = resolveSettingWithPrecedence('alerts.smtp.port', emptyDb, mockEnv);
    expect(fromDefault.value).toBe('587');
    expect(fromDefault.source).toBe('default');

    // 2. Env when DB does not have the value
    const fromEnv = resolveSettingWithPrecedence('alerts.smtp.host', emptyDb, mockEnv);
    expect(fromEnv.value).toBe('smtp.env-override.internal');
    expect(fromEnv.source).toBe('env');

    // 3. DB overrides both Env and Default
    const dbWithHost = new Map<string, { value: string | null }>([
      ['alerts.smtp.host', { value: 'smtp.db-override.jyotirmoyb.com' }],
    ]);
    const fromDb = resolveSettingWithPrecedence('alerts.smtp.host', dbWithHost, mockEnv);
    expect(fromDb.value).toBe('smtp.db-override.jyotirmoyb.com');
    expect(fromDb.source).toBe('db');
  });

  it('rejects writing env-only keys to app_settings and logs only key names in audit_log', async () => {
    await expect(
      saveAdminSettingsBatch({
        entries: [{ key: 'DATABASE_URL', value: 'postgres://forbidden' }],
        actor: 'admin',
      }),
    ).rejects.toThrow(/environment-only/i);

    const superSecretSmtpPass = 'SuperSecretAppPass_XY';
    const saved = await saveAdminSettingsBatch({
      entries: [
        { key: 'alerts.smtp.host', value: 'smtp.gmail.com' },
        { key: 'alerts.smtp.password', value: superSecretSmtpPass, isSecret: true },
      ],
      actor: 'admin',
      ip: '198.51.100.10',
    });

    expect(saved.updatedKeys).toEqual(['alerts.smtp.host', 'alerts.smtp.password']);

    // Verify DB row is AES-256-GCM encrypted in v1:iv:tag:ciphertext format
    const dbRow = await executeSql<{ value: string; is_secret: boolean }>(
      `select value, is_secret from app_settings where key = 'alerts.smtp.password' limit 1`,
    );
    expect(dbRow.rows[0]?.is_secret).toBe(true);
    expect(dbRow.rows[0]?.value.startsWith('v1:')).toBe(true);
    expect(dbRow.rows[0]?.value).not.toContain(superSecretSmtpPass);

    // Verify audit_log contains key names only and NEVER the secret value
    const auditRes = await executeSql<{ meta: Record<string, unknown> }>(
      `select meta from audit_log where action = 'admin.settings_updated' order by id desc limit 1`,
    );
    const metaStr = JSON.stringify(auditRes.rows[0]?.meta ?? {});
    expect(metaStr).toContain('alerts.smtp.password');
    expect(metaStr).not.toContain(superSecretSmtpPass);

    const envOnly = getEnvOnlyKeysStatus();
    expect(envOnly.map((e) => e.key)).toEqual([
      'DATABASE_URL',
      'SESSION_SECRET',
      'SITE_PASSWORD_HASH',
      'ADMIN_PASSWORD_HASH',
      'CONFIG_ENCRYPTION_KEY',
      'CRON_SECRET',
    ]);
  });

  it('dispatches test emails and processes outbox notifications via a mocked transport without leaking secrets', async () => {
    const capturedEmails: OutboxEmailMessage[] = [];

    setMockOutboxTransport({
      async sendEmail(msg) {
        capturedEmails.push(msg);
        return { messageId: 'mock-msg-001' };
      },
    });

    await saveAdminSettingsBatch({
      entries: [
        { key: 'alerts.provider', value: 'smtp' },
        { key: 'alerts.email_to', value: 'admin-test@jyotirmoyb.com' },
        { key: 'alerts.smtp.password', value: 'SecretGmailPass88', isSecret: true },
      ],
      actor: 'admin',
    });

    const testResult = await sendTestAlertEmail({
      overrideRecipient: 'verify@jyotirmoyb.com',
      actor: 'admin',
    });

    expect(testResult.ok).toBe(true);
    expect(testResult.recipient).toBe('verify@jyotirmoyb.com');
    expect(testResult.messageId).toBe('mock-msg-001');
    expect(capturedEmails.length).toBe(1);
    expect(capturedEmails[0]?.to).toEqual(['verify@jyotirmoyb.com']);

    // Test outbox failure sanitization (ensuring password/API key is stripped from last_error)
    setMockOutboxTransport({
      async sendEmail() {
        throw new Error('SMTP auth failed for password SecretGmailPass88 and key re_1234567890abcdef');
      },
    });

    const failedTest = await sendTestAlertEmail({
      overrideRecipient: 'fail@jyotirmoyb.com',
      actor: 'admin',
    });
    expect(failedTest.ok).toBe(false);
    expect(failedTest.error).not.toContain('SecretGmailPass88');
    expect(failedTest.error).not.toContain('re_1234567890abcdef');
    expect(failedTest.error).toContain('[REDACTED]');

    // Restore working mock transport and test processNotificationsOutbox & daily digest
    setMockOutboxTransport({
      async sendEmail(msg) {
        capturedEmails.push(msg);
        return { messageId: `mock-outbox-${capturedEmails.length}` };
      },
    });

    const queued = await enqueueOutboxNotification({
      channel: 'email',
      recipient: 'digest@jyotirmoyb.com',
      subject: 'Queued Alert',
      body: 'Certificate expiring soon',
    });
    expect(queued.id).toBeTruthy();

    const workerRes = await processNotificationsOutbox({ forceRetryAll: true });
    expect(workerRes.sent).toBeGreaterThanOrEqual(1);

    const dailyRes = await runDailyAlertScanAndDigest();
    expect(dailyRes.scannedAt).toBeTruthy();
    expect(computeOutboxBackoffSeconds(1)).toBe(60);
    expect(computeOutboxBackoffSeconds(2)).toBe(300);
    expect(computeOutboxBackoffSeconds(3)).toBe(900);

    const sanitized = sanitizeTransportError(
      new Error('Auth failed with token MySuperSecretToken99'),
      ['MySuperSecretToken99'],
    );
    expect(sanitized).not.toContain('MySuperSecretToken99');
    expect(sanitized).toContain('[REDACTED]');

    setMockOutboxTransport(null);
  });

  it('enforces 15-minute admin elevation expiry and counts failed admin attempts toward subnet lockout', async () => {
    const adminPlain = 'AdminElevationPass#2026!';
    process.env.ADMIN_PASSWORD_HASH = await hashPassword(adminPlain);

    const testIp = '198.51.100.77';
    await unlockBlockedSubnet('198.51.100.0/24', 'test-setup');

    const { sid } = await createDatabaseSessionOnLogin({
      role: 'user',
      rawIp: testIp,
      userAgent: 'vitest-admin-agent',
    });

    // Initially a regular user session is NOT admin-elevated when ADMIN_PASSWORD_HASH is set
    const initialStatus = await verifyAdminElevation(sid);
    expect(initialStatus.elevated).toBe(false);

    // Elevate with valid ADMIN_PASSWORD_HASH at t = 1,000,000
    const t0 = 1_000_000;
    const elevRes = await elevateSessionToAdmin({
      sessionId: sid,
      password: adminPlain,
      rawIp: testIp,
      nowMs: t0,
    });
    expect(elevRes.ok).toBe(true);

    // At t0 + 5 minutes, elevation is active and slides forward by 15 minutes
    const t5m = t0 + 5 * 60 * 1000;
    const activeStatus = await verifyAdminElevation(sid, { nowMs: t5m, touchActivity: true });
    expect(activeStatus.elevated).toBe(true);
    expect(activeStatus.expired).toBe(false);

    // At t5m + 15 minutes + 1 second of inactivity, elevation expires automatically
    const tExpired = t5m + ADMIN_ELEVATION_TTL_MS + 1000;
    const expiredStatus = await verifyAdminElevation(sid, {
      nowMs: tExpired,
      touchActivity: true,
    });
    expect(expiredStatus.elevated).toBe(false);
    expect(expiredStatus.expired).toBe(true);

    // Verify 3 failed admin elevation attempts lock the /24 subnet
    const lockIp = '198.51.100.88';
    await unlockBlockedSubnet('198.51.100.0/24', 'test-reset');

    const f1 = await elevateSessionToAdmin({
      sessionId: sid,
      password: 'WrongAdminPassword1',
      rawIp: lockIp,
    });
    expect(f1.ok).toBe(false);
    expect(f1.isLocked).toBe(false);

    const f2 = await elevateSessionToAdmin({
      sessionId: sid,
      password: 'WrongAdminPassword2',
      rawIp: lockIp,
    });
    expect(f2.ok).toBe(false);
    expect(f2.isLocked).toBe(false);

    const f3 = await elevateSessionToAdmin({
      sessionId: sid,
      password: 'WrongAdminPassword3',
      rawIp: lockIp,
    });
    expect(f3.ok).toBe(false);
    expect(f3.isLocked).toBe(true);
    expect(await isDatabaseIpBlocked('198.51.100.200')).toBe(true);

    await unlockBlockedSubnet('198.51.100.0/24', 'test-cleanup');
    const allSettings = await loadAllResolvedSettings();
    expect(allSettings.referenceData.taxSlabs.length).toBeGreaterThan(0);
  });
});
