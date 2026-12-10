import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import {
  DEFAULT_REFERENCE_DATA,
  EmailAlertsWriteSchema,
  loadAllResolvedSettings,
  saveAdminSettingsBatch,
  type ReferenceDataConfig,
} from '../../../../src/lib/admin-settings';
import { getNextClientIp } from '../../../../src/lib/api-guard';
import {
  verifyAdminElevation,
  verifyDatabaseSession,
  verifySameOriginRequest,
  writeDatabaseAuditLog,
} from '../../../../src/lib/auth-server';
import {
  processNotificationsOutbox,
  runDailyAlertScanAndDigest,
  sendTestAlertEmail,
} from '../../../../src/lib/outbox-worker';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DOMAIN_TABLES_WITH_ARCHIVE = [
  'file_attachments',
  'tax_profiles',
  'tax_tds_entries',
  'fd_sip_instruments',
  'portfolio_holdings',
  'credit_cards',
  'subscriptions',
  'utility_meter_readings',
  'expense_groups',
  'expense_entries',
  'home_rooms',
  'home_items',
  'home_maintenance_tasks',
  'kitchen_items',
  'kitchen_recipes',
  'kitchen_lpg_logs',
  'meal_plans',
  'shopping_lists',
  'shopping_items',
  'wardrobe_items',
  'wardrobe_outfits',
  'personal_things',
  'vault_documents',
  'vault_notes',
  'language_flashcards',
  'inbox_triage_items',
  'firewall_reviews',
  'tracked_certificates',
  'network_changes',
  'phishing_inspections',
  'secret_scan_audits',
  'log_analyses',
  'iac_resources',
  'sre_runbooks',
  'dr_services',
  'homelab_nodes',
  'meeting_records',
  'meeting_action_items',
  'cert_prep_tracks',
  'cert_prep_flashcards',
  'gst_invoices',
  'appointments',
  'inventory_skus',
  'inventory_movements',
] as const;

export async function GET(request: NextRequest) {
  const ip = getNextClientIp(request);
  const session = await verifyDatabaseSession(request.headers, ip);
  if (!session) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const pingStart = Date.now();
  await ensureDatabaseMigrated();
  const elevation = await verifyAdminElevation(session.id, { touchActivity: true });
  const dbLatencyMs = Date.now() - pingStart;
  const driverType =
    process.env.DATABASE_URL?.trim() || process.env.POSTGRES_URL?.trim() ? 'neon-postgres' : 'pglite-embedded';

  const url = new URL(request.url);
  const filterActor = url.searchParams.get('actor')?.trim() || '';
  const filterAction = url.searchParams.get('action')?.trim() || '';
  const filterFrom = url.searchParams.get('from')?.trim() || '';
  const filterTo = url.searchParams.get('to')?.trim() || '';

  const [
    resolvedSettings,
    outboxCountsRes,
    outboxListRes,
    activeBlocksRes,
    activeSessionsRes,
    migrationsRes,
    metaSettingsRes,
  ] = await Promise.all([
    loadAllResolvedSettings(),
    executeSql<{ status: string; cnt: number }>(
      `select status, count(*)::int as cnt
       from notifications_outbox
       group by status`,
    ),
    executeSql<{
      id: number;
      channel: string;
      recipient: string;
      subject: string | null;
      status: string;
      attempts: number;
      last_error: string | null;
      scheduled_for: string;
      sent_at: string | null;
      created_at: string;
    }>(
      `select id, channel, coalesce(to_addr, '') as recipient, subject, status, attempts, last_error, created_at as scheduled_for, sent_at, created_at
       from notifications_outbox
       order by created_at desc
       limit 25`,
    ),
    executeSql<{ cnt: number }>(
      `select count(*)::int as cnt
       from ip_blocks
       where released_at is null and (blocked_until is null or blocked_until > now())`,
    ),
    executeSql<{ cnt: number }>(
      `select count(*)::int as cnt
       from sessions
       where revoked_at is null and expires_at > now()`,
    ),
    executeSql<{ version: string; applied_at: string }>(
      `select version, applied_at
       from schema_migrations
       order by version asc`,
    ),
    executeSql<{ key: string; value: string | null }>(
      `select key, value
       from app_settings
       where key in ('cron.last_daily_run', 'backup.last_exported_at', 'registry.module_overrides')`,
    ),
  ]);

  // Query audit_log with optional actor / action / date filters
  const auditWhere: string[] = [];
  const auditParams: unknown[] = [];
  if (filterActor) {
    auditParams.push(`%${filterActor}%`);
    auditWhere.push(`actor ilike $${auditParams.length}`);
  }
  if (filterAction) {
    auditParams.push(`%${filterAction}%`);
    auditWhere.push(`action ilike $${auditParams.length}`);
  }
  if (filterFrom) {
    auditParams.push(filterFrom);
    auditWhere.push(`created_at >= $${auditParams.length}::timestamptz`);
  }
  if (filterTo) {
    auditParams.push(`${filterTo}T23:59:59.999Z`);
    auditWhere.push(`created_at <= $${auditParams.length}::timestamptz`);
  }

  const auditSql = `
    select id, actor, action, target, meta, ip::text as ip, created_at
    from audit_log
    ${auditWhere.length > 0 ? `where ${auditWhere.join(' and ')}` : ''}
    order by created_at desc
    limit 200
  `;
  const auditRes = await executeSql<{
    id: number;
    actor: string;
    action: string;
    target: string | null;
    meta: Record<string, unknown> | null;
    ip: string | null;
    created_at: string;
  }>(auditSql, auditParams);

  // Per-table row counts (active + soft-deleted trash)
  const tableStats: Array<{ table: string; activeCount: number; trashCount: number }> = [];
  for (const tbl of DOMAIN_TABLES_WITH_ARCHIVE) {
    try {
      const cntRes = await executeSql<{ active_cnt: number; trash_cnt: number }>(
        `select
           count(*) filter (where archived_at is null)::int as active_cnt,
           count(*) filter (where archived_at is not null)::int as trash_cnt
         from ${tbl}`,
      );
      tableStats.push({
        table: tbl,
        activeCount: Number(cntRes.rows[0]?.active_cnt ?? 0),
        trashCount: Number(cntRes.rows[0]?.trash_cnt ?? 0),
      });
    } catch {
      tableStats.push({ table: tbl, activeCount: 0, trashCount: 0 });
    }
  }

  const outboxCountMap = new Map(outboxCountsRes.rows.map((r) => [r.status, Number(r.cnt)]));
  const metaMap = new Map(metaSettingsRes.rows.map((r) => [r.key, r.value ?? null]));

  let lastCronRun: {
    ranAt: string | null;
    alertsFound?: number;
    outboxQueued?: number;
    sent?: number;
    failed?: number;
  } = { ranAt: null };
  try {
    const rawCron = metaMap.get('cron.last_daily_run');
    if (rawCron) {
      lastCronRun = JSON.parse(rawCron);
    }
  } catch {
    lastCronRun = { ranAt: null };
  }

  let moduleOverrides: Record<string, unknown> = {};
  try {
    const rawMod = metaMap.get('registry.module_overrides');
    if (rawMod) {
      moduleOverrides = JSON.parse(rawMod);
    }
  } catch {
    moduleOverrides = {};
  }

  const migrations = migrationsRes.rows;
  const latestMigration = migrations[migrations.length - 1]?.version || '0011_professional_business.sql';

  return NextResponse.json(
    {
      ok: true,
      elevation,
      dashboard: {
        dbConnected: true,
        dbDriver: driverType,
        dbLatencyMs,
        lastCronRun,
        pendingOutboxCount: (outboxCountMap.get('pending') ?? 0) + (outboxCountMap.get('sending') ?? 0),
        failedOutboxCount: outboxCountMap.get('failed') ?? 0,
        sentOutboxCount: outboxCountMap.get('sent') ?? 0,
        activeIpBlocksCount: Number(activeBlocksRes.rows[0]?.cnt ?? 0),
        activeSessionsCount: Number(activeSessionsRes.rows[0]?.cnt ?? 0),
        lastBackupAt: metaMap.get('backup.last_exported_at') ?? null,
        appVersion: '2.4.0-postgres',
        schemaVersion: latestMigration,
      },
      settings: resolvedSettings.clientMap,
      alertRules: resolvedSettings.alertRules,
      referenceData: resolvedSettings.referenceData,
      envOnlyKeys: resolvedSettings.envOnlyKeys,
      outboxItems: outboxListRes.rows,
      tableStats,
      migrations,
      auditLogs: auditRes.rows,
      moduleOverrides,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

const ModuleOverrideEntrySchema = z.object({
  enabled: z.boolean().optional(),
  order: z.number().int().min(1).max(999).optional(),
  group: z.string().trim().min(1).max(60).optional(),
  pinned: z.boolean().optional(),
  sensitive: z.boolean().optional(),
});

export async function POST(request: NextRequest) {
  if (!verifySameOriginRequest(request.headers)) {
    return NextResponse.json(
      { error: 'Cross-origin request blocked.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const ip = getNextClientIp(request);
  const session = await verifyDatabaseSession(request.headers, ip);
  if (!session) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const elevation = await verifyAdminElevation(session.id, { touchActivity: true });
  if (!elevation.elevated) {
    return NextResponse.json(
      {
        error: elevation.expired
          ? 'Your 15-minute admin elevation expired due to inactivity. Re-enter the admin password.'
          : 'Admin password elevation required (15-minute session).',
        requiresElevation: true,
      },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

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

  if (action === 'save-email-alerts') {
    const parsed = EmailAlertsWriteSchema.safeParse(body.payload ?? body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Validation failed for email & alert settings.' },
        { status: 400 },
      );
    }

    const data = parsed.data;
    const entries: Array<{ key: string; value: string; isSecret?: boolean; clearIfEmpty?: boolean }> = [];

    if (data.provider !== undefined) entries.push({ key: 'alerts.provider', value: data.provider });
    if (data.smtpHost !== undefined) entries.push({ key: 'alerts.smtp.host', value: data.smtpHost });
    if (data.smtpPort !== undefined) entries.push({ key: 'alerts.smtp.port', value: String(data.smtpPort) });
    if (data.smtpSecurity !== undefined) entries.push({ key: 'alerts.smtp.security', value: data.smtpSecurity });
    if (data.smtpUsername !== undefined) entries.push({ key: 'alerts.smtp.username', value: data.smtpUsername });
    if (data.smtpPassword !== undefined && data.smtpPassword.trim() !== '') {
      entries.push({ key: 'alerts.smtp.password', value: data.smtpPassword, isSecret: true });
    }
    if (data.resendApiKey !== undefined && data.resendApiKey.trim() !== '') {
      entries.push({ key: 'alerts.resend.api_key', value: data.resendApiKey, isSecret: true });
    }
    if (data.fromName !== undefined) entries.push({ key: 'alerts.from_name', value: data.fromName });
    if (data.emailFrom !== undefined) entries.push({ key: 'alerts.email_from', value: data.emailFrom });
    if (data.replyTo !== undefined) entries.push({ key: 'alerts.reply_to', value: data.replyTo });
    if (data.emailTo !== undefined) entries.push({ key: 'alerts.email_to', value: data.emailTo });
    if (data.emailChannelEnabled !== undefined) {
      entries.push({ key: 'alerts.channels.email_enabled', value: String(data.emailChannelEnabled) });
    }
    if (data.telegramChannelEnabled !== undefined) {
      entries.push({ key: 'alerts.channels.telegram_enabled', value: String(data.telegramChannelEnabled) });
    }
    if (data.telegramBotToken !== undefined && data.telegramBotToken.trim() !== '') {
      entries.push({ key: 'alerts.telegram.bot_token', value: data.telegramBotToken, isSecret: true });
    }
    if (data.telegramChatId !== undefined) {
      entries.push({ key: 'alerts.telegram.chat_id', value: data.telegramChatId });
    }
    if (data.webPushChannelEnabled !== undefined) {
      entries.push({ key: 'alerts.channels.web_push_enabled', value: String(data.webPushChannelEnabled) });
    }
    if (data.quietHoursStart !== undefined) {
      entries.push({ key: 'alerts.quiet_hours_start', value: data.quietHoursStart });
    }
    if (data.quietHoursEnd !== undefined) {
      entries.push({ key: 'alerts.quiet_hours_end', value: data.quietHoursEnd });
    }
    if (data.timezone !== undefined) {
      entries.push({ key: 'alerts.timezone', value: data.timezone });
    }
    if (data.dailyDigestTime !== undefined) {
      entries.push({ key: 'alerts.daily_digest_time', value: data.dailyDigestTime });
    }
    if (data.alertRules !== undefined) {
      entries.push({ key: 'alerts.rules_json', value: JSON.stringify(data.alertRules) });
    }

    try {
      const saved = await saveAdminSettingsBatch({
        entries,
        actor: 'admin',
        ip,
      });
      const refreshed = await loadAllResolvedSettings();
      return NextResponse.json({
        ok: true,
        updatedKeys: saved.updatedKeys,
        settings: refreshed.clientMap,
        alertRules: refreshed.alertRules,
      });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Failed to save settings.' },
        { status: 400 },
      );
    }
  }

  if (action === 'send-test-email') {
    const recipient = typeof body.recipient === 'string' ? body.recipient.trim() : undefined;
    const result = await sendTestAlertEmail({
      overrideRecipient: recipient,
      actor: 'admin',
      ip,
    });
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  }

  if (action === 'run-outbox-worker') {
    const res = await processNotificationsOutbox({ forceRetryAll: true });
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'alerts.outbox_manual_flush',
      target: 'notifications_outbox',
      meta: res,
      ip,
    });
    return NextResponse.json({ ok: true, ...res });
  }

  if (action === 'run-daily-digest-now') {
    const res = await runDailyAlertScanAndDigest({ ip });
    return NextResponse.json({ ok: true, ...res });
  }

  if (action === 'save-module-overrides') {
    const schema = z.record(z.string(), ModuleOverrideEntrySchema);
    const parsed = schema.safeParse(body.overrides ?? {});
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid module overrides payload.' },
        { status: 400 },
      );
    }

    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ('registry.module_overrides', $1, false, 'admin', now())
       on conflict (key) do update set value = excluded.value, updated_by = 'admin', updated_at = now()`,
      [JSON.stringify(parsed.data)],
    );

    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'admin.modules_updated',
      target: 'registry.module_overrides',
      meta: { moduleCount: Object.keys(parsed.data).length },
      ip,
    });

    return NextResponse.json({ ok: true, moduleOverrides: parsed.data });
  }

  if (action === 'save-reference-data') {
    const current = (await loadAllResolvedSettings()).referenceData;
    const section = String(body.section || 'reference_data').slice(0, 60);
    const summary = String(body.summary || `Updated ${section}`).slice(0, 200);
    const incoming = (body.referenceData ?? {}) as Partial<ReferenceDataConfig>;

    const nextHistory = [
      {
        id: crypto.randomUUID(),
        section,
        actor: 'admin',
        summary,
        changedAt: new Date().toISOString(),
      },
      ...(current.changeHistory || DEFAULT_REFERENCE_DATA.changeHistory),
    ].slice(0, 50);

    const merged: ReferenceDataConfig = {
      taxSlabs: Array.isArray(incoming.taxSlabs) ? incoming.taxSlabs : current.taxSlabs,
      cessAndRebate: incoming.cessAndRebate
        ? { ...current.cessAndRebate, ...incoming.cessAndRebate }
        : current.cessAndRebate,
      gstRates: Array.isArray(incoming.gstRates) ? incoming.gstRates : current.gstRates,
      cloudPricing: Array.isArray(incoming.cloudPricing)
        ? incoming.cloudPricing
        : current.cloudPricing,
      patternLibraries: incoming.patternLibraries
        ? {
            secretPatterns: Array.isArray(incoming.patternLibraries.secretPatterns)
              ? incoming.patternLibraries.secretPatterns
              : current.patternLibraries.secretPatterns,
            phishingPatterns: Array.isArray(incoming.patternLibraries.phishingPatterns)
              ? incoming.patternLibraries.phishingPatterns
              : current.patternLibraries.phishingPatterns,
          }
        : current.patternLibraries,
      changeHistory: nextHistory,
    };

    await saveAdminSettingsBatch({
      entries: [{ key: 'reference.data_json', value: JSON.stringify(merged), isSecret: false }],
      actor: 'admin',
      ip,
    });

    return NextResponse.json({ ok: true, referenceData: merged });
  }

  if (action === 'purge-trash') {
    const rawDays = Number(body.olderThanDays);
    const olderThanDays = Number.isFinite(rawDays) && rawDays >= 0 ? Math.min(rawDays, 3650) : 30;
    const cutoffIso = new Date(Date.now() - olderThanDays * 24 * 3600 * 1000).toISOString();

    let totalPurged = 0;
    const perTablePurged: Record<string, number> = {};

    for (const tbl of DOMAIN_TABLES_WITH_ARCHIVE) {
      try {
        const delRes = await executeSql(
          `delete from ${tbl}
           where archived_at is not null
             and archived_at <= $1::timestamptz`,
          [cutoffIso],
        );
        if (delRes.rowCount > 0) {
          totalPurged += delRes.rowCount;
          perTablePurged[tbl] = delRes.rowCount;
        }
      } catch {
        // Ignore individual table errors
      }
    }

    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'data.purge_trash',
      target: 'database',
      meta: { olderThanDays, totalPurged, tablesAffected: Object.keys(perTablePurged).length },
      ip,
    });

    return NextResponse.json({
      ok: true,
      olderThanDays,
      totalPurged,
      perTablePurged,
    });
  }

  if (action === 'record-backup-timestamp') {
    const nowIso = new Date().toISOString();
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ('backup.last_exported_at', $1, false, 'admin', now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [nowIso],
    );
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'data.backup_exported',
      target: 'backup.last_exported_at',
      meta: { exportedAt: nowIso },
      ip,
    });
    return NextResponse.json({ ok: true, lastBackupAt: nowIso });
  }

  return NextResponse.json({ error: 'Unsupported admin action.' }, { status: 400 });
}
