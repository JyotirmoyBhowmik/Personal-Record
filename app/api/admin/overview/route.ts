import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { executeSql, isNeonConfigured } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import {
  DEFAULT_REFERENCE_DATA,
  EmailAlertsWriteSchema,
  ENV_ONLY_KEYS,
  loadAllResolvedSettings,
  saveAdminSettingsBatch,
  type ReferenceDataConfig,
} from '../../../../src/lib/admin-settings';
import {
  auditRelocationReferenceTables,
  DEFAULT_RELOCATION_REFERENCE_TABLES,
} from '../../../../src/lib/relocation-reference-data';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import {
  isSensitiveUnlockCodeConfigured,
  verifyAdminStepUp,
  writeDatabaseAuditLog,
} from '../../../../src/lib/auth-server';
import { DEFAULT_SENSITIVE_MODULE_IDS } from '../../../../src/lib/sensitive-modules';
import { MODULE_TABLE_REGISTRY } from '../../../../src/db/schema';
import {
  processNotificationsOutbox,
  runDailyAlertScanAndDigest,
  sendTestAlertEmail,
} from '../../../../src/lib/outbox-worker';
import { getDbObservabilitySnapshot } from '../../../../src/lib/observability';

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

const ALL_DOMAIN_TABLES = Array.from(
  new Set([
    ...DOMAIN_TABLES_WITH_ARCHIVE,
    ...Object.values(MODULE_TABLE_REGISTRY).map((m) => m.tableName),
  ]),
);

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: false,
    routeKey: 'admin-overview-get',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  const ip = guard.ip;
  const sessionId = guard.session.sid;

  const pingStart = Date.now();
  await ensureDatabaseMigrated();
  const dbLatencyMs = Date.now() - pingStart;
  const driverType = isNeonConfigured() ? 'neon-postgres' : 'pglite-embedded';

  const url = new URL(request.url);
  const filterActor = url.searchParams.get('actor')?.trim() || '';
  const filterAction = url.searchParams.get('action')?.trim() || '';
  const filterFrom = url.searchParams.get('from')?.trim() || '';
  const filterTo = url.searchParams.get('to')?.trim() || '';

  const [
    resolvedSettings,
    sensitiveUnlockConfigured,
    outboxCountsRes,
    outboxListRes,
    activeBlocksRes,
    activeSessionsRes,
    migrationsRes,
    metaSettingsRes,
  ] = await Promise.all([
    loadAllResolvedSettings(),
    isSensitiveUnlockCodeConfigured(),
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
      `select filename as version, applied_at
       from schema_migrations
       order by filename asc`,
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
  const latestMigration =
    migrations[migrations.length - 1]?.version || '0022_module_states_and_site_config.sql';

  return NextResponse.json(
    {
      ok: true,
      elevation: {
        elevated: true,
        expired: false,
        sessionId,
      },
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
        appVersion: '2.5.0-postgres',
        schemaVersion: latestMigration,
      },
      sensitiveUnlockConfigured,
      settings: resolvedSettings.clientMap,
      alertRules: resolvedSettings.alertRules,
      referenceData: resolvedSettings.referenceData,
      envOnlyKeys: resolvedSettings.envOnlyKeys,
      outboxItems: outboxListRes.rows,
      tableStats,
      migrations,
      auditLogs: auditRes.rows,
      moduleOverrides,
      observability: getDbObservabilitySnapshot(),
      clientErrors: auditRes.rows.filter((a) => a.action === 'client.error').slice(0, 25),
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
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: true,
    routeKey: 'admin-overview-post',
    maxPerMinute: 30,
  });
  if (!guard.ok) return guard.response;

  const ip = guard.ip;
  const session = guard.session;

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

  if (action === 'save-settings') {
    const entries = Array.isArray(body.entries)
      ? (body.entries as Array<{ key?: unknown; value?: unknown; isSecret?: unknown; clearIfEmpty?: unknown }>)
      : [];
    if (entries.length === 0) {
      return NextResponse.json({ error: 'At least one setting entry is required.' }, { status: 400 });
    }
    const cleanEntries: Array<{ key: string; value: string; isSecret?: boolean; clearIfEmpty?: boolean }> = [];
    for (const item of entries) {
      const key = typeof item?.key === 'string' ? item.key.trim() : '';
      const value = typeof item?.value === 'string' ? item.value : String(item?.value ?? '');
      if (!key) continue;
      if (
        (ENV_ONLY_KEYS as readonly string[]).includes(key.toUpperCase()) ||
        key.startsWith('security.admin_elevation.') ||
        key.startsWith('security.level2_') ||
        key === 'security.sensitive_unlock_hash'
      ) {
        return NextResponse.json(
          { error: `Key "${key}" cannot be modified via save-settings.` },
          { status: 403, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      cleanEntries.push({
        key,
        value,
        isSecret: Boolean(item?.isSecret),
        clearIfEmpty: Boolean(item?.clearIfEmpty),
      });
    }
    try {
      const saved = await saveAdminSettingsBatch({
        entries: cleanEntries,
        actor: 'admin',
        ip,
      });
      const refreshed = await loadAllResolvedSettings();
      return NextResponse.json({
        ok: true,
        updatedKeys: saved.updatedKeys,
        settings: refreshed.clientMap,
      });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Failed to save settings.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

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
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'alerts.daily_digest_manual',
      target: 'notifications_outbox',
      meta: {
        alertsFound: res.alertsFound,
        sent: res.workerResult.sent,
        failed: res.workerResult.failed,
      },
      ip,
    });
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

    const sanitized: Record<string, z.infer<typeof ModuleOverrideEntrySchema>> = {};
    for (const [slug, entry] of Object.entries(parsed.data)) {
      sanitized[slug] = DEFAULT_SENSITIVE_MODULE_IDS.has(slug)
        ? { ...entry, sensitive: true }
        : entry;
    }

    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ('registry.module_overrides', $1, false, 'admin', now())
       on conflict (key) do update set value = excluded.value, updated_by = 'admin', updated_at = now()`,
      [JSON.stringify(sanitized)],
    );

    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'admin.modules_updated',
      target: 'registry.module_overrides',
      meta: { moduleCount: Object.keys(sanitized).length },
      ip,
    });

    return NextResponse.json({ ok: true, moduleOverrides: sanitized });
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

    const nextRelocTables = incoming.relocationReferenceTables
      ? {
          ...(current.relocationReferenceTables || DEFAULT_RELOCATION_REFERENCE_TABLES),
          ...incoming.relocationReferenceTables,
        }
      : current.relocationReferenceTables || DEFAULT_RELOCATION_REFERENCE_TABLES;

    const urlAudit = auditRelocationReferenceTables(nextRelocTables);
    if (urlAudit.invalidUrls.length > 0) {
      const first = urlAudit.invalidUrls[0];
      return NextResponse.json(
        {
          error: `Invalid official source_url in ${first.table} (${first.id}): ${first.reason}`,
          invalidUrls: urlAudit.invalidUrls,
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const merged: ReferenceDataConfig = {
      verificationNotice:
        typeof incoming.verificationNotice === 'string' && incoming.verificationNotice.trim()
          ? incoming.verificationNotice.trim()
          : current.verificationNotice ?? DEFAULT_REFERENCE_DATA.verificationNotice,
      taxFramework: incoming.taxFramework
        ? { ...(current.taxFramework || DEFAULT_REFERENCE_DATA.taxFramework!), ...incoming.taxFramework }
        : current.taxFramework ?? DEFAULT_REFERENCE_DATA.taxFramework,
      hraCityClassification: incoming.hraCityClassification
        ? {
            ...(current.hraCityClassification || DEFAULT_REFERENCE_DATA.hraCityClassification!),
            ...incoming.hraCityClassification,
          }
        : current.hraCityClassification ?? DEFAULT_REFERENCE_DATA.hraCityClassification,
      statePayrollDeductions: Array.isArray(incoming.statePayrollDeductions)
        ? incoming.statePayrollDeductions
        : current.statePayrollDeductions ?? DEFAULT_REFERENCE_DATA.statePayrollDeductions,
      stateStampDutyRegistration: Array.isArray(incoming.stateStampDutyRegistration)
        ? incoming.stateStampDutyRegistration
        : current.stateStampDutyRegistration ?? DEFAULT_REFERENCE_DATA.stateStampDutyRegistration,
      stateLocalRules: Array.isArray(incoming.stateLocalRules)
        ? incoming.stateLocalRules
        : current.stateLocalRules ?? DEFAULT_REFERENCE_DATA.stateLocalRules,
      exitSettlement: incoming.exitSettlement
        ? { ...(current.exitSettlement || DEFAULT_REFERENCE_DATA.exitSettlement!), ...incoming.exitSettlement }
        : current.exitSettlement ?? DEFAULT_REFERENCE_DATA.exitSettlement,
      relocationReferenceTables: nextRelocTables,
      taxSlabs: Array.isArray(incoming.taxSlabs) ? incoming.taxSlabs : current.taxSlabs,
      surchargeSlabs: Array.isArray(incoming.surchargeSlabs)
        ? incoming.surchargeSlabs
        : current.surchargeSlabs ?? DEFAULT_REFERENCE_DATA.surchargeSlabs,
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

    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'admin.reference_data_updated',
      target: section,
      meta: {
        summary,
        verifiedRows: urlAudit.verifiedRows,
        unverifiedRows: urlAudit.unverifiedRows,
        staleRows: urlAudit.staleRows,
      },
      ip,
    });

    return NextResponse.json({ ok: true, referenceData: merged, relocationAudit: urlAudit });
  }

  if (action === 'purge-trash') {
    const stepUp = await verifyAdminStepUp({
      sessionId: session.sid,
      password: stepUpPassword,
      rawIp: ip,
      userAgent: request.headers.get('user-agent'),
      action: 'admin.purge_trash',
      target: 'database_trash',
    });
    if (!stepUp.ok) {
      return NextResponse.json(
        {
          error: stepUp.error || 'Step-up re-authentication required to purge trash.',
          code: stepUp.code || 'STEP_UP_REQUIRED',
          requiresStepUp: true,
          isLocked: stepUp.isLocked,
          attemptsLeft: stepUp.attemptsLeft,
        },
        { status: stepUp.status ?? 403, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const rawDays = Number(body.olderThanDays);
    const olderThanDays = Number.isFinite(rawDays) && rawDays >= 0 ? Math.min(rawDays, 3650) : 30;
    const cutoffIso = new Date(Date.now() - olderThanDays * 24 * 3600 * 1000).toISOString();

    let totalPurged = 0;
    const perTablePurged: Record<string, number> = {};

    for (const tbl of ALL_DOMAIN_TABLES) {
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

  if (action === 'delete-all-data') {
    const stepUp = await verifyAdminStepUp({
      sessionId: session.sid,
      password: stepUpPassword,
      rawIp: ip,
      userAgent: request.headers.get('user-agent'),
      action: 'admin.delete_all_data',
      target: 'all_domain_tables',
    });
    if (!stepUp.ok) {
      return NextResponse.json(
        {
          error: stepUp.error || 'Step-up re-authentication required to delete all data.',
          code: stepUp.code || 'STEP_UP_REQUIRED',
          requiresStepUp: true,
          isLocked: stepUp.isLocked,
          attemptsLeft: stepUp.attemptsLeft,
        },
        { status: stepUp.status ?? 403, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (String(body.confirmText || '').trim() !== 'DELETE ALL DATA') {
      return NextResponse.json(
        { error: 'Confirmation text must be exactly "DELETE ALL DATA".' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    let totalDeleted = 0;
    const perTableDeleted: Record<string, number> = {};
    // Delete dependent child rows cleanly before parents
    for (const tbl of [...ALL_DOMAIN_TABLES].reverse()) {
      try {
        const delRes = await executeSql(`delete from ${tbl}`);
        if (delRes.rowCount > 0) {
          totalDeleted += delRes.rowCount;
          perTableDeleted[tbl] = delRes.rowCount;
        }
      } catch {
        // Ignore constraint-ordered retries on first pass
      }
    }
    await executeSql('delete from notifications_outbox').catch(() => undefined);

    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'data.delete_all_data',
      target: 'all_domain_tables',
      meta: { totalDeleted, tablesCleared: Object.keys(perTableDeleted).length },
      ip,
    });

    return NextResponse.json({
      ok: true,
      totalDeleted,
      perTableDeleted,
    });
  }

  if (action === 'record-backup-timestamp') {
    const stepUp = await verifyAdminStepUp({
      sessionId: session.sid,
      password: stepUpPassword,
      rawIp: ip,
      userAgent: request.headers.get('user-agent'),
      action: 'admin.record_backup_timestamp',
      target: 'backup.last_exported_at',
    });
    if (!stepUp.ok) {
      return NextResponse.json(
        {
          error: stepUp.error || 'Step-up re-authentication required to log backup export.',
          code: stepUp.code || 'STEP_UP_REQUIRED',
          requiresStepUp: true,
          isLocked: stepUp.isLocked,
          attemptsLeft: stepUp.attemptsLeft,
        },
        { status: stepUp.status ?? 403, headers: { 'Cache-Control': 'no-store' } },
      );
    }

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
