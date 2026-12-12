import fs from 'node:fs/promises';
import path from 'node:path';
import { executeSql } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';
import { runBlobPrivacyProbe, type BlobPrivacyCheckResult } from './blob-privacy';
import { checkGateEnvironmentConfig } from './gate-decision';
import { sendTestAlertEmail } from './outbox-worker';
import { diagnoseDatabaseAndAppRegions } from './region-diagnostics';
import { runScheduledBackupServer } from './scheduled-backups';

export type GoLiveCheckStatus = 'pass' | 'warn' | 'fail';

export interface GoLiveCheckItem {
  id:
    | 'env_vars'
    | 'region_alignment'
    | 'blob_privacy'
    | 'backup_freshness'
    | 'vapid_keys'
    | 'test_email'
    | 'cron_last_run'
    | 'db_size'
    | 'table_counts';
  title: string;
  status: GoLiveCheckStatus;
  summary: string;
  details: Record<string, unknown>;
  testAction: string | null;
  testLabel: string | null;
}

export interface GoLiveDiagnosticsReport {
  checkedAt: string;
  overallStatus: GoLiveCheckStatus;
  passedCount: number;
  failedCount: number;
  warnCount: number;
  checks: GoLiveCheckItem[];
}

async function readConfiguredVercelRegionsFromDisk(): Promise<string[] | undefined> {
  try {
    const raw = await fs.readFile(path.join(process.cwd(), 'vercel.json'), 'utf8');
    const parsed = JSON.parse(raw) as { regions?: unknown };
    if (Array.isArray(parsed.regions)) {
      return parsed.regions.filter((r): r is string => typeof r === 'string');
    }
  } catch {
    // ignore
  }
  return undefined;
}

export async function getGoLiveDiagnosticsReport(): Promise<GoLiveDiagnosticsReport> {
  await ensureDatabaseMigrated();
  const checkedAt = new Date().toISOString();

  // 1. Required Environment Variables (names only — never return secret values)
  const gateCheck = checkGateEnvironmentConfig();
  const requiredExtraNames = ['CRON_SECRET', 'BLOB_READ_WRITE_TOKEN'];
  const missingExtra = requiredExtraNames.filter((k) => {
    if (k === 'BLOB_READ_WRITE_TOKEN') {
      return !(
        process.env.BLOB_READ_WRITE_TOKEN?.trim() ||
        process.env.BLOB_READ_WRITE_TOKEN_READ_WRITE_TOKEN?.trim()
      );
    }
    return !process.env[k]?.trim();
  });
  const missingAll = Array.from(new Set([...gateCheck.missingOrMalformed, ...missingExtra]));
  const envCheckItem: GoLiveCheckItem = {
    id: 'env_vars',
    title: 'Required Server Environment Variables',
    status:
      gateCheck.missingOrMalformed.length > 0
        ? 'fail'
        : missingExtra.length > 0
          ? 'warn'
          : 'pass',
    summary:
      missingAll.length === 0
        ? 'All core security, database, cron, and Blob environment variables are present.'
        : `Missing or malformed: ${missingAll.join(', ')}`,
    details: {
      present: [
        'SESSION_SECRET',
        'SITE_PASSWORD_HASH',
        'ADMIN_PASSWORD_HASH',
        'CONFIG_ENCRYPTION_KEY',
        'DATABASE_URL',
        'CRON_SECRET',
        'BLOB_READ_WRITE_TOKEN',
      ].filter((k) => !missingAll.includes(k)),
      missingOrMalformed: missingAll,
    },
    testAction: 'refresh_all',
    testLabel: 'Re-check Env',
  };

  // 2. Neon Region vs Vercel Function Region
  const configuredVercelRegions = await readConfiguredVercelRegionsFromDisk();
  const regionDiag = diagnoseDatabaseAndAppRegions({ configuredVercelRegions });
  const regionItem: GoLiveCheckItem = {
    id: 'region_alignment',
    title: 'Neon DB vs Vercel Region Alignment',
    status:
      regionDiag.status === 'matched' || regionDiag.status === 'local'
        ? 'pass'
        : regionDiag.status === 'mismatch'
          ? 'fail'
          : 'warn',
    summary:
      regionDiag.warning ||
      `App region "${regionDiag.appRegion}" aligned with Neon region "${regionDiag.neonRegion ?? 'local'}"${configuredVercelRegions ? ` (vercel.json: ${configuredVercelRegions.join(', ')})` : ''}.`,
    details: {
      neonRegion: regionDiag.neonRegion,
      expectedVercelRegion: regionDiag.expectedVercelRegion,
      appRegion: regionDiag.appRegion,
      configuredVercelRegions: configuredVercelRegions ?? null,
      suggestedVercelJson: regionDiag.suggestedVercelJsonRegions
        ? JSON.stringify({ regions: regionDiag.suggestedVercelJsonRegions }, null, 2)
        : null,
    },
    testAction: 'check_region',
    testLabel: 'Test now',
  };

  // Query DB metrics in parallel
  const [settingsRes, latestBackupRes, rateCountsRes, auditCountRes, dbSizeRes] =
    await Promise.all([
      executeSql<{ key: string; value: string | null }>(
        `select key, value from app_settings
         where key in (
           'cron.last_daily_run',
           'golive.last_blob_probe',
           'golive.last_test_email',
           'alerts.provider',
           'alerts.email_to'
         )`,
      ),
      executeSql<{ created_at: string; checksum_sha256: string | null; storage_backend: string }>(
        `select created_at, checksum_sha256, storage_backend
         from backup_runs
         where status = 'success'
           and encrypted = true
           and checksum_sha256 is not null
           and length(trim(checksum_sha256)) > 0
         order by created_at desc
         limit 1`,
      ),
      executeSql<{ total: number; expired: number }>(
        `select
           count(*)::int as total,
           count(*) filter (where window_start < now() - interval '1 hour')::int as expired
         from rate_limits`,
      ),
      executeSql<{ total: number }>(`select count(*)::int as total from audit_log`),
      executeSql<{ size_bytes: string | number }>(
        `select pg_database_size(current_database())::bigint as size_bytes`,
      ).catch(() => ({ rows: [{ size_bytes: 0 }] })),
    ]);

  const settingsMap = new Map(settingsRes.rows.map((r) => [r.key, r.value]));

  // 3. Blob Store Private Probe
  let lastBlobProbe: BlobPrivacyCheckResult | null = null;
  try {
    const raw = settingsMap.get('golive.last_blob_probe');
    if (raw) lastBlobProbe = JSON.parse(raw) as BlobPrivacyCheckResult;
  } catch {
    lastBlobProbe = null;
  }
  const blobConfigured = Boolean(
    process.env.BLOB_READ_WRITE_TOKEN?.trim() ||
      process.env.BLOB_READ_WRITE_TOKEN_READ_WRITE_TOKEN?.trim(),
  );
  const blobItem: GoLiveCheckItem = {
    id: 'blob_privacy',
    title: 'Private Vercel Blob Store Probe',
    status: !blobConfigured
      ? 'fail'
      : lastBlobProbe?.isPrivate
        ? 'pass'
        : lastBlobProbe?.status === 'failed'
          ? 'fail'
          : 'warn',
    summary: !blobConfigured
      ? 'BLOB_READ_WRITE_TOKEN is missing.'
      : lastBlobProbe
        ? lastBlobProbe.reason
        : 'Blob token is present; click "Test now" to run a live unauthenticated access probe.',
    details: {
      blobConfigured,
      lastProbe: lastBlobProbe,
    },
    testAction: 'run_blob_privacy_probe',
    testLabel: 'Test now',
  };

  // 4. Last Verified Backup Age (<= 8 days)
  const lastBackupRow = latestBackupRes.rows[0];
  const lastBackupAt = lastBackupRow?.created_at ?? null;
  const backupAgeDays = lastBackupAt
    ? Math.max(0, Number(((Date.now() - Date.parse(lastBackupAt)) / (24 * 60 * 60 * 1000)).toFixed(2)))
    : null;
  const backupOk = backupAgeDays !== null && backupAgeDays <= 8;
  const backupItem: GoLiveCheckItem = {
    id: 'backup_freshness',
    title: 'Last Verified Encrypted Backup Age (≤ 8 Days)',
    status: backupOk ? 'pass' : 'fail',
    summary: lastBackupAt
      ? backupOk
        ? `Latest verified encrypted backup (${lastBackupRow.storage_backend}) ran ${backupAgeDays} day(s) ago.`
        : `Latest verified encrypted backup is ${backupAgeDays} days old (> 8-day SLA).`
      : 'No verified encrypted backup recorded yet.',
    details: {
      lastVerifiedAt: lastBackupAt,
      ageDays: backupAgeDays,
      maxAgeDays: 8,
      storageBackend: lastBackupRow?.storage_backend ?? null,
    },
    testAction: 'run_backup_now',
    testLabel: 'Test now',
  };

  // 5. VAPID Keys Present (names only)
  const vapidVars = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'] as const;
  const vapidMissing = vapidVars.filter((k) => !process.env[k]?.trim());
  const vapidItem: GoLiveCheckItem = {
    id: 'vapid_keys',
    title: 'Web Push VAPID Keys',
    status: vapidMissing.length === 0 ? 'pass' : 'warn',
    summary:
      vapidMissing.length === 0
        ? 'VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT are configured.'
        : `Unset optional Web Push keys: ${vapidMissing.join(', ')}`,
    details: {
      configured: vapidVars.filter((k) => !vapidMissing.includes(k)),
      missing: vapidMissing,
    },
    testAction: null,
    testLabel: null,
  };

  // 6. Test Email Result
  interface LastEmailTestSummary {
    ok?: boolean;
    message?: string;
    testedAt?: string;
    provider?: string;
  }
  const parseJsonSetting = <T,>(raw: string | null | undefined): T | null => {
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  };
  const lastEmailTest = parseJsonSetting<LastEmailTestSummary>(
    settingsMap.get('golive.last_test_email'),
  );
  const recipientConfigured = Boolean(settingsMap.get('alerts.email_to')?.trim());
  const emailItem: GoLiveCheckItem = {
    id: 'test_email',
    title: 'Alert Email Delivery Verification',
    status: lastEmailTest?.ok ? 'pass' : lastEmailTest?.ok === false ? 'fail' : 'warn',
    summary: lastEmailTest
      ? `${lastEmailTest.ok ? 'Passed' : 'Failed'} (${lastEmailTest.testedAt ?? 'unknown'}): ${lastEmailTest.message ?? ''}`
      : recipientConfigured
        ? 'Alert recipient configured; click "Test now" to send a live test alert email.'
        : 'Configure alerts.email_to in Admin → Email & Alerts, then click "Test now".',
    details: {
      recipientConfigured,
      provider: settingsMap.get('alerts.provider') || 'smtp',
      lastResult: lastEmailTest,
    },
    testAction: 'send_test_email',
    testLabel: 'Test now',
  };

  // 7. Cron Last Run
  interface LastCronRunSummary {
    ranAt?: string | null;
    alertsFound?: number;
    sent?: number;
    failed?: number;
  }
  const cronRun = parseJsonSetting<LastCronRunSummary>(settingsMap.get('cron.last_daily_run'));
  const cronRanAt = cronRun?.ranAt ?? null;
  const cronAgeHours = cronRanAt
    ? Math.max(0, Number(((Date.now() - Date.parse(cronRanAt)) / (60 * 60 * 1000)).toFixed(1)))
    : null;
  const cronOk = cronAgeHours !== null && cronAgeHours <= 36;
  const cronItem: GoLiveCheckItem = {
    id: 'cron_last_run',
    title: 'Daily Cron Last Run (/api/cron/daily)',
    status: cronOk ? 'pass' : cronRanAt ? 'warn' : 'fail',
    summary: cronRanAt
      ? `Last daily cron ran ${cronAgeHours}h ago (${cronRanAt}). Alerts found: ${cronRun?.alertsFound ?? 0}, sent: ${cronRun?.sent ?? 0}.`
      : 'Daily cron has not recorded a run yet.',
    details: {
      ranAt: cronRanAt,
      ageHours: cronAgeHours,
      alertsFound: cronRun?.alertsFound ?? null,
      sent: cronRun?.sent ?? null,
      failed: cronRun?.failed ?? null,
    },
    testAction: null,
    testLabel: null,
  };

  // 8. Database Size vs Limit
  const sizeBytes = Number(dbSizeRes.rows[0]?.size_bytes ?? 0);
  const sizeMb = Number((sizeBytes / (1024 * 1024)).toFixed(2));
  const limitMb = Math.max(100, Number(process.env.NEON_STORAGE_LIMIT_MB || 512) || 512);
  const pctUsed = Number(((sizeMb / limitMb) * 100).toFixed(1));
  const dbSizeItem: GoLiveCheckItem = {
    id: 'db_size',
    title: 'Database Size vs Neon Storage Limit',
    status: pctUsed >= 95 ? 'fail' : pctUsed >= 80 ? 'warn' : 'pass',
    summary: `${sizeMb} MB used of ${limitMb} MB limit (${pctUsed}%).`,
    details: {
      sizeBytes,
      sizeMb,
      limitMb,
      percentUsed: pctUsed,
    },
    testAction: null,
    testLabel: null,
  };

  // 9. rate_limits and audit_log row counts
  const rateTotal = Number(rateCountsRes.rows[0]?.total ?? 0);
  const rateExpired = Number(rateCountsRes.rows[0]?.expired ?? 0);
  const auditTotal = Number(auditCountRes.rows[0]?.total ?? 0);
  const tableCountsItem: GoLiveCheckItem = {
    id: 'table_counts',
    title: 'Rate Limits & Audit Log Row Counts',
    status: rateExpired > 5000 ? 'warn' : 'pass',
    summary: `rate_limits: ${rateTotal.toLocaleString('en-IN')} rows (${rateExpired} expired >1h) · audit_log: ${auditTotal.toLocaleString('en-IN')} rows.`,
    details: {
      rateLimitsTotal: rateTotal,
      rateLimitsExpired: rateExpired,
      auditLogTotal: auditTotal,
    },
    testAction: 'purge_expired_rate_limits',
    testLabel: 'Purge Expired',
  };

  const checks: GoLiveCheckItem[] = [
    envCheckItem,
    regionItem,
    blobItem,
    backupItem,
    vapidItem,
    emailItem,
    cronItem,
    dbSizeItem,
    tableCountsItem,
  ];

  const failedCount = checks.filter((c) => c.status === 'fail').length;
  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const passedCount = checks.filter((c) => c.status === 'pass').length;
  const overallStatus: GoLiveCheckStatus =
    failedCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass';

  return {
    checkedAt,
    overallStatus,
    passedCount,
    failedCount,
    warnCount,
    checks,
  };
}

export async function runGoLiveDiagnosticAction(params: {
  action: string;
  ip?: string | null;
}): Promise<{ ok: boolean; action: string; result: Record<string, unknown>; report: GoLiveDiagnosticsReport }> {
  await ensureDatabaseMigrated();
  const action = params.action;
  let ok = true;
  let result: Record<string, unknown> = {};

  if (action === 'run_blob_privacy_probe') {
    const probe = await runBlobPrivacyProbe();
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ('golive.last_blob_probe', $1, false, 'admin', now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [JSON.stringify(probe)],
    );
    ok = probe.isPrivate;
    result = { ...probe };
  } else if (action === 'run_backup_now') {
    const run = await runScheduledBackupServer({ runType: 'manual', ip: params.ip });
    ok = run.status === 'success';
    result = {
      id: run.id,
      status: run.status,
      storageBackend: run.storageBackend,
      encrypted: run.encrypted,
      totalRecords: run.totalRecords,
      errorMessage: run.errorMessage,
    };
  } else if (action === 'send_test_email') {
    const emailRes = await sendTestAlertEmail({ actor: 'admin', ip: params.ip ?? null });
    const summaryRecord = {
      ok: emailRes.ok,
      provider: emailRes.provider,
      message: emailRes.ok
        ? `Delivered to ${emailRes.recipient} (${emailRes.messageId || 'ok'})`
        : emailRes.error || 'Failed to send test alert email.',
      testedAt: new Date().toISOString(),
    };
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ('golive.last_test_email', $1, false, 'admin', now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [JSON.stringify(summaryRecord)],
    );
    ok = emailRes.ok;
    result = summaryRecord;
  } else if (action === 'check_region') {
    const configuredVercelRegions = await readConfiguredVercelRegionsFromDisk();
    const diag = diagnoseDatabaseAndAppRegions({ configuredVercelRegions });
    ok = diag.status !== 'mismatch';
    result = { ...diag };
  } else if (action === 'purge_expired_rate_limits') {
    const delRes = await executeSql(
      `delete from rate_limits where window_start < now() - interval '1 hour'`,
    );
    ok = true;
    result = { deletedCount: delRes.rowCount };
  } else if (action === 'refresh_all') {
    ok = true;
    result = { refreshed: true };
  } else {
    throw new Error(`Unsupported go-live diagnostic action: ${action}`);
  }

  const report = await getGoLiveDiagnosticsReport();
  return { ok, action, result, report };
}
