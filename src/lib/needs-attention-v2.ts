import { executeSql } from '../db';
import { ensureDatabaseMigrated } from '../db/migrate';
import { aggregateReminders } from './reminder-sources';
import { isSensitiveModuleSlug } from './sensitive-modules';

/**
 * Needs Attention v2 Aggregator
 *
 * Combines:
 *  1. Every ReminderSource (overdue + upcoming within advance-notice window)
 *  2. Low stock (`kitchen_items` & `inventory_skus`)
 *  3. Unpaid / overdue GST invoices (`gst_invoices`)
 *  4. Failed / stale backups (`dr_services` + `backup.last_exported_at`)
 *  5. DB health (latency, schema version, connectivity)
 *
 * Respects Admin quiet hours (`alerts.quiet_hours_start`, `alerts.quiet_hours_end`,
 * `alerts.timezone`) and Level 2 sensitive-module locks.
 */

export type AttentionUrgency = 'critical' | 'soon' | 'attention';

export interface NeedsAttentionV2Item {
  id: string;
  category: 'reminder' | 'low_stock' | 'unpaid_invoice' | 'backup' | 'db_health';
  urgency: AttentionUrgency;
  sourceModule: string;
  sourceLabel: string;
  recordId: string;
  title: string;
  subtitle: string;
  date?: string;
  amountOptional?: number;
  deepLink: string;
  actionTarget?: string;
  canMarkDone: boolean;
  canSnooze: boolean;
  sensitive: boolean;
  locked: boolean;
}

export interface QuietHoursStatus {
  active: boolean;
  start: string;
  end: string;
  timezone: string;
  currentTimeLabel: string;
}

export interface DbHealthSummary {
  connected: boolean;
  latencyMs: number;
  schemaVersion: string;
  status: 'healthy' | 'degraded';
}

export interface NeedsAttentionV2Response {
  groups: {
    critical: NeedsAttentionV2Item[];
    soon: NeedsAttentionV2Item[];
    attention: NeedsAttentionV2Item[];
  };
  counts: {
    critical: number;
    soon: number;
    attention: number;
    total: number;
  };
  quietHours: QuietHoursStatus;
  dbHealth: DbHealthSummary;
  level2Unlocked: boolean;
  generatedAt: string;
}

function parseMinutesOfDay(hhmm: string, fallback: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return fallback;
  const h = Math.min(Math.max(Number(m[1]), 0), 23);
  const min = Math.min(Math.max(Number(m[2]), 0), 59);
  return h * 60 + min;
}

/**
 * Evaluates whether `now` falls inside the configured quiet hours window in the given timezone.
 * Correctly handles overnight spans such as `22:00` -> `07:00`.
 */
export function evaluateQuietHours(
  start: string,
  end: string,
  timezone = 'Asia/Kolkata',
  now = new Date(),
): QuietHoursStatus {
  const startMin = parseMinutesOfDay(start, 22 * 60);
  const endMin = parseMinutesOfDay(end, 7 * 60);

  let currentMin = now.getUTCHours() * 60 + now.getUTCMinutes();
  let currentTimeLabel = now.toISOString().slice(11, 16);

  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    if (Number.isFinite(h) && Number.isFinite(m)) {
      currentMin = (h % 24) * 60 + m;
      currentTimeLabel = `${String(h % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
  } catch {
    // Fallback to IST offset (+05:30)
    const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
    currentMin = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    currentTimeLabel = `${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')}`;
  }

  const active =
    startMin === endMin
      ? false
      : startMin > endMin
        ? currentMin >= startMin || currentMin < endMin
        : currentMin >= startMin && currentMin < endMin;

  return {
    active,
    start,
    end,
    timezone,
    currentTimeLabel,
  };
}

export async function buildNeedsAttentionV2(options: {
  level2Unlocked: boolean;
  now?: Date;
}): Promise<NeedsAttentionV2Response> {
  const now = options.now ?? new Date();
  const startedAt = Date.now();
  await ensureDatabaseMigrated();

  const from = now.toISOString().slice(0, 10);
  const to = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const [
    remindersRes,
    settingsRes,
    lowKitchenRes,
    lowSkuRes,
    unpaidInvoicesRes,
    failedDrRes,
    schemaRes,
  ] = await Promise.all([
    aggregateReminders({
      from,
      to,
      includeOverdue: true,
      page: 1,
      pageSize: 200,
      level2Unlocked: options.level2Unlocked,
      now,
    }),
    executeSql<{ key: string; value: string | null }>(
      `select key, value from app_settings
       where key in (
         'alerts.quiet_hours_start',
         'alerts.quiet_hours_end',
         'alerts.timezone',
         'backup.last_exported_at'
       )`,
    ),
    executeSql<{
      id: string;
      name: string;
      quantity: string;
      min_threshold: string;
      unit: string;
      storage_zone: string;
    }>(
      `select id::text, name, quantity::text, min_threshold::text, unit, storage_zone
       from kitchen_items
       where archived_at is null
         and (quantity <= min_threshold or stock_status in ('low', 'out', 'expired'))
       order by quantity asc
       limit 25`,
    ),
    executeSql<{
      id: string;
      sku_code: string;
      name: string;
      quantity_on_hand: string;
      reorder_point: string;
    }>(
      `select id::text, sku_code, name, quantity_on_hand::text, reorder_point::text
       from inventory_skus
       where archived_at is null
         and (quantity_on_hand <= reorder_point or stock_status in ('low_stock', 'out_of_stock'))
       order by quantity_on_hand asc
       limit 25`,
    ),
    executeSql<{
      id: string;
      invoice_number: string;
      buyer_name: string;
      due_date: string | null;
      total_amount: string;
      status: string;
    }>(
      `select id::text, invoice_number, buyer_name, due_date::text, total_amount::text, status
       from gst_invoices
       where archived_at is null
         and status not in ('paid', 'cancelled', 'void')
       order by due_date asc nulls last
       limit 25`,
    ),
    executeSql<{
      id: string;
      service_name: string;
      status: string;
      test_passed: boolean | null;
      last_drill_date: string | null;
    }>(
      `select id::text, service_name, status, test_passed, last_drill_date::text
       from dr_services
       where archived_at is null
         and (test_passed = false or status in ('breached', 'critical', 'degraded', 'failed'))
       limit 20`,
    ),
    executeSql<{ filename: string }>(
      `select filename from schema_migrations order by filename desc limit 1`,
    ),
  ]);

  const latencyMs = Math.max(1, Date.now() - startedAt);
  const settingsMap = new Map(settingsRes.rows.map((r) => [r.key, r.value ?? '']));
  const quietHours = evaluateQuietHours(
    settingsMap.get('alerts.quiet_hours_start') || '22:00',
    settingsMap.get('alerts.quiet_hours_end') || '07:00',
    settingsMap.get('alerts.timezone') || 'Asia/Kolkata',
    now,
  );

  const dbHealth: DbHealthSummary = {
    connected: true,
    latencyMs,
    schemaVersion: schemaRes.rows[0]?.filename || 'unknown',
    status: latencyMs > 1500 ? 'degraded' : 'healthy',
  };

  const items: NeedsAttentionV2Item[] = [];
  const seenInvoiceIds = new Set<string>();

  // 1. All 17 ReminderSources (only overdue or within advance-notice window)
  for (const r of remindersRes.items) {
    const lead = r.advanceNoticeDays ?? 7;
    const dUntil = r.daysUntil ?? 0;
    if (!r.overdue && dUntil > lead) continue;

    if (r.actionTarget === 'gst_invoices') {
      seenInvoiceIds.add(r.recordId);
    }

    const urgency: AttentionUrgency = r.overdue
      ? 'critical'
      : dUntil <= 3
        ? 'soon'
        : 'attention';

    const subtitle = r.overdue
      ? `${Math.abs(dUntil)}d overdue · ${r.sourceLabel || r.sourceModule}`
      : dUntil === 0
        ? `Due today · ${r.sourceLabel || r.sourceModule}`
        : `In ${dUntil}d (${r.date.slice(0, 10)}) · ${r.sourceLabel || r.sourceModule}`;

    items.push({
      id: `rem:${r.sourceId || r.sourceModule}:${r.recordId}`,
      category: 'reminder',
      urgency,
      sourceModule: r.sourceModule,
      sourceLabel: r.sourceLabel || r.sourceModule,
      recordId: r.recordId,
      title: r.title,
      subtitle,
      date: r.date,
      amountOptional: r.locked ? undefined : r.amountOptional,
      deepLink: r.deepLink,
      actionTarget: r.actionTarget,
      canMarkDone: Boolean(r.actionTarget) && !r.locked,
      canSnooze: Boolean(r.actionTarget) && !r.locked,
      sensitive: Boolean(r.sensitive),
      locked: Boolean(r.locked),
    });
  }

  // 2. Low Stock (Kitchen & Business Inventory)
  for (const k of lowKitchenRes.rows) {
    const qty = Number(k.quantity || 0);
    items.push({
      id: `stock:kitchen:${k.id}`,
      category: 'low_stock',
      urgency: qty <= 0 ? 'critical' : 'attention',
      sourceModule: 'kitchen',
      sourceLabel: 'Kitchen Pantry',
      recordId: k.id,
      title: `Low stock: ${k.name}`,
      subtitle: `${k.quantity} ${k.unit} left (min ${k.min_threshold}) · ${k.storage_zone}`,
      deepLink: `/personal/home/kitchen?record=${k.id}`,
      canMarkDone: false,
      canSnooze: false,
      sensitive: false,
      locked: false,
    });
  }

  for (const s of lowSkuRes.rows) {
    const qty = Number(s.quantity_on_hand || 0);
    items.push({
      id: `stock:sku:${s.id}`,
      category: 'low_stock',
      urgency: qty <= 0 ? 'critical' : 'soon',
      sourceModule: 'inventory',
      sourceLabel: 'Business Inventory',
      recordId: s.id,
      title: `Reorder SKU ${s.sku_code}: ${s.name}`,
      subtitle: `${s.quantity_on_hand} on hand (reorder at ${s.reorder_point})`,
      deepLink: `/professional/business/inventory?record=${s.id}`,
      canMarkDone: false,
      canSnooze: false,
      sensitive: false,
      locked: false,
    });
  }

  // 3. Unpaid invoices not already surfaced by reminder source
  for (const inv of unpaidInvoicesRes.rows) {
    if (seenInvoiceIds.has(inv.id)) continue;
    const dueMs = inv.due_date ? new Date(`${inv.due_date}T00:00:00Z`).getTime() : null;
    const overdue = dueMs !== null && dueMs < now.getTime();
    items.push({
      id: `invoice:${inv.id}`,
      category: 'unpaid_invoice',
      urgency: overdue ? 'critical' : 'soon',
      sourceModule: 'gst-invoices',
      sourceLabel: 'GST Invoices',
      recordId: inv.id,
      title: `Unpaid Invoice ${inv.invoice_number} (${inv.buyer_name})`,
      subtitle: inv.due_date ? `Due ${inv.due_date} · Status: ${inv.status}` : `Status: ${inv.status}`,
      date: inv.due_date ?? undefined,
      amountOptional: Number(inv.total_amount) || undefined,
      deepLink: `/professional/business/gst-invoices?record=${inv.id}`,
      actionTarget: 'gst_invoices',
      canMarkDone: true,
      canSnooze: true,
      sensitive: false,
      locked: false,
    });
  }

  // 4. Failed DR backups + Stale platform backup
  const opsSensitive = isSensitiveModuleSlug('operations');
  const opsLocked = opsSensitive && !options.level2Unlocked;

  for (const dr of failedDrRes.rows) {
    items.push({
      id: `backup:dr:${dr.id}`,
      category: 'backup',
      urgency: 'critical',
      sourceModule: 'operations',
      sourceLabel: 'DR & Backups',
      recordId: dr.id,
      title: opsLocked ? `DR / Backup Alert (${dr.service_name})` : `Failed DR / Backup: ${dr.service_name}`,
      subtitle: opsLocked
        ? 'Unlock Level 2 to inspect drill telemetry'
        : `Status: ${dr.status}${dr.last_drill_date ? ` · Last drill ${dr.last_drill_date}` : ''}`,
      deepLink: `/professional/ops/operations?tab=dr&record=${dr.id}`,
      canMarkDone: false,
      canSnooze: false,
      sensitive: opsSensitive,
      locked: opsLocked,
    });
  }

  const lastBackupIso = settingsMap.get('backup.last_exported_at') || null;
  const staleBackup =
    !lastBackupIso ||
    now.getTime() - new Date(lastBackupIso).getTime() > 14 * 24 * 60 * 60 * 1000;
  if (staleBackup) {
    items.push({
      id: 'backup:platform-export',
      category: 'backup',
      urgency: 'attention',
      sourceModule: 'admin',
      sourceLabel: 'Encrypted Backup',
      recordId: 'platform-backup',
      title: lastBackupIso ? 'Encrypted backup is older than 14 days' : 'No encrypted backup exported yet',
      subtitle: lastBackupIso
        ? `Last export: ${lastBackupIso.slice(0, 10)}`
        : 'Create a passphrase-encrypted backup in Admin -> Backup',
      deepLink: '/admin/backup',
      canMarkDone: false,
      canSnooze: false,
      sensitive: false,
      locked: false,
    });
  }

  // 5. DB Health Alert if degraded
  if (dbHealth.status === 'degraded') {
    items.push({
      id: 'db:health',
      category: 'db_health',
      urgency: 'critical',
      sourceModule: 'admin',
      sourceLabel: 'Database Health',
      recordId: 'db-latency',
      title: `Database query latency elevated (${dbHealth.latencyMs} ms)`,
      subtitle: `Schema ${dbHealth.schemaVersion}`,
      deepLink: '/admin/data',
      canMarkDone: false,
      canSnooze: false,
      sensitive: false,
      locked: false,
    });
  }

  const groups = {
    critical: items.filter((i) => i.urgency === 'critical'),
    soon: items.filter((i) => i.urgency === 'soon'),
    attention: items.filter((i) => i.urgency === 'attention'),
  };

  return {
    groups,
    counts: {
      critical: groups.critical.length,
      soon: groups.soon.length,
      attention: groups.attention.length,
      total: items.length,
    },
    quietHours,
    dbHealth,
    level2Unlocked: options.level2Unlocked,
    generatedAt: now.toISOString(),
  };
}
