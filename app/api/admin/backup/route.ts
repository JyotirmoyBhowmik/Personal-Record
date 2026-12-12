import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { getResolvedSiteBranding, wrapSecretValueForStorage } from '../../../../src/lib/admin-settings';
import { executeSql } from '../../../../src/db/index';
import { previewOrCommitLegacyImport } from '../../../../src/db/import-tool';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { listModuleRecordsServer } from '../../../../src/db/repository-server';
import { MODULE_TABLE_REGISTRY } from '../../../../src/db/schema';
import { BACKUP_SCHEMA_VERSION } from '../../../../src/core/backup';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { verifyAdminStepUp, writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import {
  getScheduledBackupStatusServer,
  runMonthlyBackupRestoreTestServer,
  runScheduledBackupServer,
} from '../../../../src/lib/scheduled-backups';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PBKDF2_ITERATIONS = 310_000;

export interface ServerEncryptedEnvelope {
  v: 1;
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iter: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

function pbkdf2Derive(passphrase: string, salt: Buffer, iterations: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(passphrase, salt, iterations, 32, 'sha256', (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

async function encryptBackupPayload(plaintextJson: string, passphrase: string): Promise<ServerEncryptedEnvelope> {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = await pbkdf2Derive(passphrase, salt, PBKDF2_ITERATIONS);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintextJson, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const combined = Buffer.concat([encrypted, tag]);
  return {
    v: 1,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iter: PBKDF2_ITERATIONS,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    ciphertext: combined.toString('base64'),
  };
}

async function decryptBackupEnvelope(
  envelope: ServerEncryptedEnvelope,
  passphrase: string,
): Promise<string> {
  if (
    !envelope ||
    envelope.v !== 1 ||
    envelope.alg !== 'AES-256-GCM' ||
    envelope.kdf !== 'PBKDF2-SHA256' ||
    !envelope.salt ||
    !envelope.iv ||
    !envelope.ciphertext
  ) {
    throw new Error('Unsupported or malformed encrypted backup envelope.');
  }
  const iter = Number(envelope.iter);
  if (!Number.isInteger(iter) || iter < 10_000 || iter > 2_000_000) {
    throw new Error('Invalid key derivation parameters.');
  }
  const salt = Buffer.from(envelope.salt, 'base64');
  const iv = Buffer.from(envelope.iv, 'base64');
  const combined = Buffer.from(envelope.ciphertext, 'base64');
  if (combined.length < 17) {
    throw new Error('Corrupted encrypted backup payload.');
  }
  const ciphertext = combined.subarray(0, combined.length - 16);
  const tag = combined.subarray(combined.length - 16);
  const key = await pbkdf2Derive(passphrase, salt, iter);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function getCanonicalModuleEntries() {
  const seenTables = new Set<string>();
  const list = [];
  for (const meta of Object.values(MODULE_TABLE_REGISTRY)) {
    if (seenTables.has(meta.tableName)) continue;
    seenTables.add(meta.tableName);
    list.push(meta);
  }
  return list;
}

function parseIncomingBackupObject(
  backupInput: unknown,
): { encrypted: boolean; envelope?: ServerEncryptedEnvelope; rawPayload?: Record<string, unknown> } {
  let obj: unknown = backupInput;
  if (typeof backupInput === 'string') {
    obj = JSON.parse(backupInput);
  }
  if (!obj || typeof obj !== 'object') {
    throw new Error('Backup payload must be a JSON object.');
  }
  const record = obj as Record<string, unknown>;
  if (record.encrypted === true && record.envelope && typeof record.envelope === 'object') {
    return {
      encrypted: true,
      envelope: record.envelope as ServerEncryptedEnvelope,
    };
  }
  if (record.payload && typeof record.payload === 'object') {
    return {
      encrypted: false,
      rawPayload: record.payload as Record<string, unknown>,
    };
  }
  return {
    encrypted: false,
    rawPayload: record,
  };
}

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: false,
    routeKey: 'admin-backup-get',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  const status = await getScheduledBackupStatusServer();
  return NextResponse.json(
    { ok: true, ...status },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: true,
    routeKey: 'admin-backup-post',
    maxPerMinute: 20,
  });
  if (!guard.ok) return guard.response;

  await ensureDatabaseMigrated();
  const ip = guard.ip;
  const sessionId = guard.session.sid;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const action = String(body.action || '');
  const stepUpPassword = typeof body.stepUpPassword === 'string' ? body.stepUpPassword : '';
  const passphrase = typeof body.passphrase === 'string' ? body.passphrase.trim() : '';

  if (action === 'update-schedule') {
    if (body.schedulePassphrase !== undefined) {
      const nextPass = String(body.schedulePassphrase || '').trim();
      if (nextPass && nextPass.length < 8) {
        return NextResponse.json(
          { error: 'Scheduled backup passphrase must be at least 8 characters.' },
          { status: 400 },
        );
      }
      if (nextPass) {
        const encrypted = wrapSecretValueForStorage(nextPass);
        await executeSql(
          `insert into app_settings (key, value, is_secret, updated_by, updated_at)
           values ('backup.schedule_passphrase', $1, true, 'admin', now())
           on conflict (key) do update set value = excluded.value, is_secret = true, updated_at = now()`,
          [encrypted],
        );
      }
    }
    if (body.neonProjectId !== undefined) {
      const nextProjectId = String(body.neonProjectId || '').trim();
      if (nextProjectId && !/^[a-z0-9_-]{4,64}$/i.test(nextProjectId)) {
        return NextResponse.json(
          { error: 'Neon project ID contains invalid characters.' },
          { status: 400 },
        );
      }
      await executeSql(
        `insert into app_settings (key, value, is_secret, updated_by, updated_at)
         values ('backup.neon_project_id', $1, false, 'admin', now())
         on conflict (key) do update set value = excluded.value, updated_at = now()`,
        [nextProjectId],
      );
    }
    const boolPairs: Array<[string, unknown]> = [
      ['backup.schedule_enabled', body.scheduleEnabled],
      ['backup.email_notify_enabled', body.emailNotifyEnabled],
      ['backup.monthly_restore_test_enabled', body.monthlyRestoreTestEnabled],
    ];
    for (const [key, val] of boolPairs) {
      if (val !== undefined) {
        await executeSql(
          `insert into app_settings (key, value, is_secret, updated_by, updated_at)
           values ($1, $2, false, 'admin', now())
           on conflict (key) do update set value = excluded.value, updated_at = now()`,
          [key, String(Boolean(val))],
        );
      }
    }
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'backup.schedule_updated',
      target: 'app_settings',
      ip,
    });
    const status = await getScheduledBackupStatusServer();
    return NextResponse.json({ ok: true, ...status }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (action === 'run-scheduled-now') {
    const run = await runScheduledBackupServer({ runType: 'manual', ip });
    const status = await getScheduledBackupStatusServer();
    return NextResponse.json(
      { ok: run.status === 'success', run, ...status },
      { status: run.status === 'success' ? 200 : 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (action === 'run-restore-test') {
    const testResult = await runMonthlyBackupRestoreTestServer({ actor: 'admin', ip });
    const status = await getScheduledBackupStatusServer();
    return NextResponse.json(
      { ok: testResult.status === 'passed', restoreTest: testResult, ...status },
      { status: testResult.status === 'passed' ? 200 : 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (action === 'export') {
    const stepUp = await verifyAdminStepUp({
      sessionId,
      password: stepUpPassword,
      rawIp: ip,
      userAgent: request.headers.get('user-agent'),
      action: 'admin.backup_export',
      target: 'full_encrypted_backup',
    });
    if (!stepUp.ok) {
      return NextResponse.json(
        {
          error: stepUp.error || 'Step-up re-authentication required for full backup export.',
          code: stepUp.code || 'STEP_UP_REQUIRED',
          requiresStepUp: true,
          isLocked: stepUp.isLocked,
          attemptsLeft: stepUp.attemptsLeft,
        },
        { status: stepUp.status ?? 403, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (passphrase.length < 8) {
      return NextResponse.json(
        { error: 'Export encryption passphrase must be at least 8 characters.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const tables: Record<string, unknown[]> = {};
    let totalRecords = 0;
    for (const meta of getCanonicalModuleEntries()) {
      try {
        const allItems: unknown[] = [];
        let page = 1;
        let totalPages = 1;
        while (page <= totalPages) {
          const res = await listModuleRecordsServer(meta.slug, {
            page,
            pageSize: 200,
            includeArchived: true,
            sortDir: 'desc',
          });
          allItems.push(...res.items);
          totalPages = res.totalPages;
          page++;
        }
        if (allItems.length > 0) {
          tables[meta.slug] = allItems;
          totalRecords += allItems.length;
        }
      } catch {
        // Ignore empty or unreadable table on partial migrations
      }
    }

    const branding = await getResolvedSiteBranding(request.headers);
    const exportedAt = new Date().toISOString();
    const plaintextPayload = {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      app: 'personal-record',
      origin: branding.siteDomain,
      exportedAt,
      tables,
    };

    const envelope = await encryptBackupPayload(JSON.stringify(plaintextPayload), passphrase);

    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ('backup.last_exported_at', $1, false, 'admin', now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [exportedAt],
    );

    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'admin.backup_exported',
      target: 'full_encrypted_backup',
      meta: {
        tablesCount: Object.keys(tables).length,
        totalRecords,
        encrypted: true,
        exportedAt,
      },
      ip,
    });

    return NextResponse.json(
      {
        ok: true,
        backup: {
          schemaVersion: BACKUP_SCHEMA_VERSION,
          format: 'personal-record-encrypted-backup',
          encrypted: true,
          exportedAt,
          tablesCount: Object.keys(tables).length,
          totalRecords,
          envelope,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (action === 'preview' || action === 'restore') {
    if (action === 'restore') {
      const stepUp = await verifyAdminStepUp({
        sessionId,
        password: stepUpPassword,
        rawIp: ip,
        userAgent: request.headers.get('user-agent'),
        action: 'admin.backup_restore',
        target: 'full_backup_restore',
      });
      if (!stepUp.ok) {
        return NextResponse.json(
          {
            error: stepUp.error || 'Step-up re-authentication required for backup restore.',
            code: stepUp.code || 'STEP_UP_REQUIRED',
            requiresStepUp: true,
            isLocked: stepUp.isLocked,
            attemptsLeft: stepUp.attemptsLeft,
          },
          { status: stepUp.status ?? 403, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    }

    const strategy = body.strategy === 'update_existing' ? 'update_existing' : 'skip_existing';
    let parsedBackup: ReturnType<typeof parseIncomingBackupObject>;
    try {
      parsedBackup = parseIncomingBackupObject(body.backup);
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Invalid backup payload.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    let resolvedRawPayload: Record<string, unknown>;
    if (parsedBackup.encrypted && parsedBackup.envelope) {
      if (!passphrase) {
        return NextResponse.json(
          { error: 'Passphrase required to decrypt backup.', code: 'PASSPHRASE_REQUIRED' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      try {
        const decryptedText = await decryptBackupEnvelope(parsedBackup.envelope, passphrase);
        const obj = JSON.parse(decryptedText);
        if (!obj || typeof obj !== 'object') {
          throw new Error('Decrypted backup payload is invalid.');
        }
        resolvedRawPayload = obj as Record<string, unknown>;
      } catch {
        return NextResponse.json(
          { error: 'Incorrect backup passphrase or corrupted encrypted payload.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    } else if (parsedBackup.rawPayload) {
      resolvedRawPayload = parsedBackup.rawPayload;
    } else {
      return NextResponse.json(
        { error: 'Invalid backup structure.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const report = await previewOrCommitLegacyImport({
      rawExport: resolvedRawPayload,
      mode: action === 'restore' ? 'commit' : 'preview',
      strategy,
    });

    await writeDatabaseAuditLog({
      actor: 'admin',
      action: action === 'restore' ? 'admin.backup_restored' : 'admin.backup_previewed',
      target: 'full_backup',
      meta: {
        strategy: report.strategy,
        totals: report.totals,
        modulesCount: report.byModule.length,
        encrypted: parsedBackup.encrypted,
      },
      ip,
    });

    return NextResponse.json(
      {
        ok: true,
        encrypted: parsedBackup.encrypted,
        ...report,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return NextResponse.json(
    { error: 'Unsupported backup action.' },
    { status: 400, headers: { 'Cache-Control': 'no-store' } },
  );
}
