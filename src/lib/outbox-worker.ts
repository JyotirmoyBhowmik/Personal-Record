import nodemailer from 'nodemailer';
import { executeSql } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';
import {
  DEFAULT_ALERT_RULES,
  loadAllResolvedSettings,
  type AlertRulesConfig,
} from './admin-settings';
import { writeDatabaseAuditLog } from './auth-server';
import { purgeExpiredRateLimits } from './rate-limit';

export interface OutboxEmailMessage {
  provider: 'smtp' | 'resend';
  from: string;
  to: string[];
  replyTo?: string;
  subject: string;
  text: string;
  html?: string;
}

export interface OutboxTelegramMessage {
  chatId: string;
  text: string;
}

export interface OutboxTransportAdapter {
  sendEmail(
    msg: OutboxEmailMessage,
    credentials: {
      smtpHost: string;
      smtpPort: number;
      smtpSecurity: 'tls' | 'starttls' | 'none';
      smtpUsername: string;
      smtpPassword: string;
      resendApiKey: string;
    },
  ): Promise<{ messageId: string }>;
  sendTelegram?(
    msg: OutboxTelegramMessage,
    credentials: { botToken: string },
  ): Promise<{ messageId: string }>;
}

let customOutboxTransport: OutboxTransportAdapter | null = null;

/**
 * Allows tests to inject a mock email/telegram transport without making network calls.
 */
export function setMockOutboxTransport(transport: OutboxTransportAdapter | null): void {
  customOutboxTransport = transport;
}

/**
 * Sanitizes any transport error so secrets, passwords, API keys, or stack traces
 * are NEVER logged or stored in `notifications_outbox.last_error`.
 */
export function sanitizeTransportError(
  err: unknown,
  secretsToStrip: Array<string | null | undefined> = [],
): string {
  const raw = err instanceof Error ? err.message : String(err || 'Transport dispatch failed');
  let sanitized = raw.split('\n')[0].slice(0, 280);

  for (const secret of secretsToStrip) {
    const clean = typeof secret === 'string' ? secret.trim() : '';
    if (clean.length >= 3) {
      sanitized = sanitized.split(clean).join('[REDACTED]');
    }
  }

  // Strip common token / password patterns
  sanitized = sanitized
    .replace(/re_[A-Za-z0-9_]{8,}/g, '[REDACTED_RESEND_KEY]')
    .replace(/\b\d{8,12}:[A-Za-z0-9_-]{25,}\b/g, '[REDACTED_BOT_TOKEN]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');

  return sanitized || 'Transport dispatch failed.';
}

/**
 * Calculates exponential backoff delay in seconds based on attempt count:
 * Attempt 1 -> 60s (1m), Attempt 2 -> 300s (5m), Attempt 3 -> 900s (15m), Attempt 4+ -> 3600s (1h)
 */
export function computeOutboxBackoffSeconds(attempts: number): number {
  if (attempts <= 0) return 0;
  if (attempts === 1) return 60;
  if (attempts === 2) return 300;
  if (attempts === 3) return 900;
  return 3600;
}

const defaultProductionTransport: OutboxTransportAdapter = {
  async sendEmail(msg, creds) {
    if (msg.provider === 'resend') {
      if (!creds.resendApiKey) {
        throw new Error('Resend API key is not configured.');
      }
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: msg.from,
          to: msg.to,
          ...(msg.replyTo ? { reply_to: msg.replyTo } : {}),
          subject: msg.subject,
          text: msg.text,
          ...(msg.html ? { html: msg.html } : {}),
        }),
      });
      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        throw new Error(`Resend HTTP ${response.status}: ${errBody.slice(0, 140)}`);
      }
      const data = (await response.json().catch(() => ({}))) as { id?: string };
      return { messageId: data.id || `resend-${Date.now()}` };
    }

    // SMTP transport via nodemailer
    if (!creds.smtpHost) {
      throw new Error('SMTP host is not configured.');
    }
    const isImplicitTls = creds.smtpSecurity === 'tls' || creds.smtpPort === 465;
    const requireStartTls = creds.smtpSecurity === 'starttls';

    const transporter = nodemailer.createTransport({
      host: creds.smtpHost,
      port: creds.smtpPort || 587,
      secure: isImplicitTls,
      requireTLS: requireStartTls,
      auth:
        creds.smtpUsername && creds.smtpPassword
          ? {
              user: creds.smtpUsername,
              pass: creds.smtpPassword,
            }
          : undefined,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });

    const info = await transporter.sendMail({
      from: msg.from,
      to: msg.to.join(', '),
      ...(msg.replyTo ? { replyTo: msg.replyTo } : {}),
      subject: msg.subject,
      text: msg.text,
      ...(msg.html ? { html: msg.html } : {}),
    });

    return { messageId: info.messageId || `smtp-${Date.now()}` };
  },

  async sendTelegram(msg, creds) {
    if (!creds.botToken || !msg.chatId) {
      throw new Error('Telegram bot token or chat ID is not configured.');
    }
    const response = await fetch(
      `https://api.telegram.org/bot${creds.botToken}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: msg.chatId,
          text: msg.text,
          disable_web_page_preview: true,
        }),
      },
    );
    if (!response.ok) {
      throw new Error(`Telegram HTTP ${response.status}`);
    }
    return { messageId: `tg-${Date.now()}` };
  },
};

function getActiveTransport(): OutboxTransportAdapter {
  return customOutboxTransport ?? defaultProductionTransport;
}

export async function loadTransportConfiguration() {
  const { rawMap, alertRules } = await loadAllResolvedSettings();
  const getVal = (k: string) => (rawMap.get(k)?.value || '').trim();

  const provider: 'smtp' | 'resend' =
    getVal('alerts.provider').toLowerCase() === 'resend' ? 'resend' : 'smtp';
  const smtpHost = getVal('alerts.smtp.host') || 'smtp.gmail.com';
  const smtpPort = Number(getVal('alerts.smtp.port')) || 587;
  const secRaw = getVal('alerts.smtp.security').toLowerCase();
  const smtpSecurity: 'tls' | 'starttls' | 'none' =
    secRaw === 'tls' || secRaw === 'none' ? secRaw : 'starttls';
  const smtpUsername = getVal('alerts.smtp.username');
  const smtpPassword = getVal('alerts.smtp.password');
  const resendApiKey = getVal('alerts.resend.api_key');
  const fromName = getVal('alerts.from_name') || getVal('app.site_name') || 'Personal Hub';
  const siteDomain = getVal('app.site_domain') || 'localhost';
  const emailFrom = getVal('alerts.email_from') || smtpUsername || `alerts@${siteDomain}`;
  const replyTo = getVal('alerts.reply_to');
  const recipients = getVal('alerts.email_to')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const emailEnabled = getVal('alerts.channels.email_enabled') !== 'false';
  const telegramEnabled = getVal('alerts.channels.telegram_enabled') === 'true';
  const telegramBotToken = getVal('alerts.telegram.bot_token');
  const telegramChatId = getVal('alerts.telegram.chat_id');

  return {
    provider,
    smtpHost,
    smtpPort,
    smtpSecurity,
    smtpUsername,
    smtpPassword,
    resendApiKey,
    fromName,
    emailFrom,
    formattedFrom: fromName ? `"${fromName.replace(/"/g, '')}" <${emailFrom}>` : emailFrom,
    replyTo,
    recipients,
    emailEnabled,
    telegramEnabled,
    telegramBotToken,
    telegramChatId,
    alertRules,
  };
}

/**
 * Dispatches an immediate test email using current resolved settings (DB > Env > Default)
 * and records the result in `notifications_outbox` + `audit_log` without logging secrets or body.
 */
export async function sendTestAlertEmail(params?: {
  overrideRecipient?: string;
  actor?: string;
  ip?: string | null;
}): Promise<{
  ok: boolean;
  provider: 'smtp' | 'resend';
  recipient: string;
  messageId?: string;
  outboxId?: string;
  error?: string;
}> {
  await ensureDatabaseMigrated();
  const cfg = await loadTransportConfiguration();
  const recipient = (params?.overrideRecipient || cfg.recipients[0] || cfg.smtpUsername || '').trim();

  if (!recipient) {
    return {
      ok: false,
      provider: cfg.provider,
      recipient: '',
      error: 'No recipient email address is configured. Add a recipient in Email & Alerts first.',
    };
  }

  const subject = `[Personal-Record] Test Alert Verification (${cfg.provider.toUpperCase()})`;
  const text = [
    'Personal-Record Admin Alert Verification',
    `Transport Provider: ${cfg.provider.toUpperCase()}`,
    `Dispatched At: ${new Date().toISOString()}`,
    'If you received this message, your alert & daily digest delivery pipeline is healthy.',
  ].join('\n\n');

  const outboxInsert = await executeSql<{ id: number }>(
    `insert into notifications_outbox (channel, to_addr, subject, body, status, attempts)
     values ('email', $1, $2, $3, 'sending', 1)
     returning id`,
    [recipient, subject, text],
  );
  const outboxId = outboxInsert.rows[0]?.id !== undefined ? String(outboxInsert.rows[0].id) : undefined;

  try {
    const transport = getActiveTransport();
    const res = await transport.sendEmail(
      {
        provider: cfg.provider,
        from: cfg.formattedFrom,
        to: [recipient],
        replyTo: cfg.replyTo || undefined,
        subject,
        text,
      },
      {
        smtpHost: cfg.smtpHost,
        smtpPort: cfg.smtpPort,
        smtpSecurity: cfg.smtpSecurity,
        smtpUsername: cfg.smtpUsername,
        smtpPassword: cfg.smtpPassword,
        resendApiKey: cfg.resendApiKey,
      },
    );

    if (outboxId) {
      await executeSql(
        `update notifications_outbox
         set status = 'sent', sent_at = now(), last_error = null
         where id = $1::bigint`,
        [outboxId],
      );
    }

    await writeDatabaseAuditLog({
      actor: params?.actor || 'admin',
      action: 'alerts.test_email_sent',
      target: outboxId ?? 'test-email',
      meta: { provider: cfg.provider },
      ip: params?.ip ?? null,
    });

    return {
      ok: true,
      provider: cfg.provider,
      recipient,
      messageId: res.messageId,
      outboxId,
    };
  } catch (err) {
    const sanitizedError = sanitizeTransportError(err, [
      cfg.smtpPassword,
      cfg.resendApiKey,
      cfg.telegramBotToken,
    ]);

    if (outboxId) {
      await executeSql(
        `update notifications_outbox
         set status = 'failed', last_error = $2
         where id = $1::bigint`,
        [outboxId, sanitizedError],
      );
    }

    await writeDatabaseAuditLog({
      actor: params?.actor || 'admin',
      action: 'alerts.test_email_failed',
      target: outboxId ?? 'test-email',
      meta: { provider: cfg.provider, error: sanitizedError },
      ip: params?.ip ?? null,
    });

    return {
      ok: false,
      provider: cfg.provider,
      recipient,
      outboxId,
      error: sanitizedError,
    };
  }
}

export interface QueuedAlertItem {
  category: string;
  title: string;
  detail: string;
  daysRemaining?: number;
}

/**
 * Enqueues a notification record in `notifications_outbox`.
 */
export async function enqueueOutboxNotification(params: {
  channel: 'email' | 'telegram';
  recipient: string;
  subject: string;
  body: string;
  scheduledFor?: Date;
}): Promise<{ id: string }> {
  await ensureDatabaseMigrated();
  const res = await executeSql<{ id: number }>(
    `insert into notifications_outbox (channel, to_addr, subject, body, status, attempts)
     values ($1, $2, $3, $4, 'pending', 0)
     returning id`,
    [params.channel, params.recipient, params.subject, params.body],
  );
  return { id: res.rows[0]?.id !== undefined ? String(res.rows[0].id) : '' };
}

/**
 * Resilient outbox worker: processes `pending` and eligible `failed` items
 * respecting exponential backoff, updating `status`, `attempts`, and sanitized `last_error`.
 * Never logs message bodies or secrets.
 */
export async function processNotificationsOutbox(options?: {
  limit?: number;
  nowMs?: number;
  forceRetryAll?: boolean;
}): Promise<{
  processed: number;
  sent: number;
  failed: number;
  skippedBackoff: number;
}> {
  await ensureDatabaseMigrated();
  const limit = options?.limit ?? 25;
  const nowMs = options?.nowMs ?? Date.now();
  const cfg = await loadTransportConfiguration();
  const transport = getActiveTransport();

  const rowsRes = await executeSql<{
    id: number;
    channel: string;
    to_addr: string | null;
    subject: string | null;
    body: string;
    status: string;
    attempts: number;
    created_at: string;
  }>(
    `select id, channel, to_addr, subject, body, status, attempts, created_at
     from notifications_outbox
     where status in ('pending', 'failed')
       and attempts < 5
     order by created_at asc
     limit $1`,
    [limit],
  );

  let processed = 0;
  let sent = 0;
  let failed = 0;
  let skippedBackoff = 0;

  for (const row of rowsRes.rows) {
    if (!options?.forceRetryAll && row.status === 'failed' && row.attempts > 0) {
      const backoffSec = computeOutboxBackoffSeconds(row.attempts);
      const createdMs = new Date(row.created_at).getTime();
      if (Number.isFinite(createdMs) && nowMs < createdMs + backoffSec * 1000) {
        skippedBackoff++;
        continue;
      }
    }

    processed++;
    const nextAttempt = row.attempts + 1;

    await executeSql(
      `update notifications_outbox
       set status = 'sending', attempts = $2
       where id = $1::bigint`,
      [row.id, nextAttempt],
    );

    try {
      const targetAddr = row.to_addr || '';
      if (row.channel === 'telegram') {
        if (!cfg.telegramEnabled) {
          throw new Error('Telegram channel is disabled.');
        }
        if (!transport.sendTelegram) {
          throw new Error('Telegram transport adapter not available.');
        }
        await transport.sendTelegram(
          {
            chatId: targetAddr || cfg.telegramChatId,
            text: `${row.subject ? `${row.subject}\n\n` : ''}${row.body}`,
          },
          { botToken: cfg.telegramBotToken },
        );
      } else {
        const recipients = targetAddr
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (recipients.length === 0) {
          throw new Error('No recipient configured for outbox item.');
        }
        await transport.sendEmail(
          {
            provider: cfg.provider,
            from: cfg.formattedFrom,
            to: recipients,
            replyTo: cfg.replyTo || undefined,
            subject: row.subject || '[Personal-Record] Alert Digest',
            text: row.body,
          },
          {
            smtpHost: cfg.smtpHost,
            smtpPort: cfg.smtpPort,
            smtpSecurity: cfg.smtpSecurity,
            smtpUsername: cfg.smtpUsername,
            smtpPassword: cfg.smtpPassword,
            resendApiKey: cfg.resendApiKey,
          },
        );
      }

      await executeSql(
        `update notifications_outbox
         set status = 'sent', sent_at = now(), last_error = null
         where id = $1::bigint`,
        [row.id],
      );
      sent++;
    } catch (err) {
      const sanitized = sanitizeTransportError(err, [
        cfg.smtpPassword,
        cfg.resendApiKey,
        cfg.telegramBotToken,
      ]);

      await executeSql(
        `update notifications_outbox
         set status = 'failed', last_error = $2
         where id = $1::bigint`,
        [row.id, sanitized],
      );
      failed++;
    }
  }

  return { processed, sent, failed, skippedBackoff };
}

function shouldTriggerForDaysLeft(daysLeft: number, leadDays: number[]): boolean {
  if (daysLeft < 0) return true; // Already overdue/expired
  if (leadDays.includes(daysLeft)) return true;
  const maxLead = leadDays.length > 0 ? Math.max(...leadDays) : 30;
  return daysLeft <= maxLead;
}

function daysBetween(nowMs: number, targetDateStr: string | null | undefined): number | null {
  if (!targetDateStr) return null;
  const targetMs = new Date(targetDateStr).getTime();
  if (!Number.isFinite(targetMs)) return null;
  return Math.ceil((targetMs - nowMs) / (24 * 3600 * 1000));
}

/**
 * Scans all domain tables for expiring certificates, domains, documents, warranties,
 * subscriptions, credit card due dates, overdue maintenance, DR tests, appointments,
 * and low stock according to the configured Alert Rules, writes the daily digest to
 * `notifications_outbox`, and dispatches pending outbox messages.
 */
export async function runDailyAlertScanAndDigest(options?: {
  nowMs?: number;
  ip?: string | null;
}): Promise<{
  scannedAt: string;
  alertsFound: number;
  alerts: QueuedAlertItem[];
  outboxQueued: number;
  workerResult: Awaited<ReturnType<typeof processNotificationsOutbox>>;
}> {
  await ensureDatabaseMigrated();
  const nowMs = options?.nowMs ?? Date.now();
  const cfg = await loadTransportConfiguration();
  const rules: AlertRulesConfig = { ...DEFAULT_ALERT_RULES, ...cfg.alertRules };
  const alerts: QueuedAlertItem[] = [];

  // 1. Certificate & Domain Expiry (`tracked_certificates`)
  try {
    const certsRes = await executeSql<{
      hostname: string;
      port: number | null;
      valid_to: string | null;
      domain_expiry: string | null;
      dns_changed: boolean | null;
    }>(
      `select hostname,
              port,
              valid_to::text as valid_to,
              meta->>'domainExpiry' as domain_expiry,
              coalesce((meta->'lastDnsDiff'->>'changed')::boolean, false) as dns_changed
       from tracked_certificates
       where archived_at is null`,
    );
    for (const row of certsRes.rows) {
      const targetLabel = row.port && row.port !== 443 ? `${row.hostname}:${row.port}` : row.hostname;
      if (row.valid_to && rules.certificateExpiry.enabled) {
        const sslDays = daysBetween(nowMs, row.valid_to);
        if (sslDays !== null && shouldTriggerForDaysLeft(sslDays, rules.certificateExpiry.leadDays)) {
          alerts.push({
            category: 'Certificate Expiry',
            title: targetLabel,
            detail: `TLS certificate expires in ${sslDays} day(s) (${row.valid_to.slice(0, 10)})`,
            daysRemaining: sslDays,
          });
        }
      }
      if (row.domain_expiry && rules.domainExpiry.enabled) {
        const domDays = daysBetween(nowMs, row.domain_expiry);
        if (domDays !== null && shouldTriggerForDaysLeft(domDays, rules.domainExpiry.leadDays)) {
          alerts.push({
            category: 'Domain Expiry',
            title: row.hostname,
            detail: `Domain expires in ${domDays} day(s) (${row.domain_expiry.slice(0, 10)})`,
            daysRemaining: domDays,
          });
        }
      }
      if (row.dns_changed) {
        alerts.push({
          category: 'DNS Change Detected',
          title: row.hostname,
          detail: 'DNS snapshot records changed on the latest live check.',
        });
      }
    }
  } catch {
    // Table may be empty
  }

  // 1b. Upcoming Network Changes (`network_changes` scheduled within 24h)
  try {
    const chgRes = await executeSql<{
      rfc_number: string;
      title: string;
      scheduled_start: string | null;
      risk_level: string;
    }>(
      `select rfc_number, title, scheduled_start::text as scheduled_start, risk_level
       from network_changes
       where archived_at is null
         and status in ('approved', 'cab_review', 'in_progress')
         and scheduled_start is not null`,
    );
    for (const row of chgRes.rows) {
      const days = daysBetween(nowMs, row.scheduled_start);
      if (days !== null && days >= 0 && days <= 1) {
        alerts.push({
          category: 'Network Change Window',
          title: `${row.rfc_number}: ${row.title}`,
          detail: `Scheduled (${row.risk_level} risk) starting ${row.scheduled_start?.slice(0, 16)}`,
          daysRemaining: days,
        });
      }
    }
  } catch {
    // Ignore
  }

  // 2. Document Expiry (`vault_documents`) — honors Admin leadDays (e.g. 90/30/7) and per-document reminder_days
  if (rules.documentExpiry.enabled) {
    try {
      const docsRes = await executeSql<{
        title: string;
        doc_category: string;
        expiry_date: string | null;
        reminder_days: number | null;
      }>(
        `select title, doc_category, expiry_date::text as expiry_date, reminder_days
         from vault_documents
         where archived_at is null
           and status <> 'revoked'
           and expiry_date is not null`,
      );
      for (const row of docsRes.rows) {
        const days = daysBetween(nowMs, row.expiry_date);
        const mergedLeadDays = Array.from(
          new Set([
            ...rules.documentExpiry.leadDays,
            ...(row.reminder_days && row.reminder_days > 0 ? [row.reminder_days] : []),
          ]),
        );
        if (days !== null && shouldTriggerForDaysLeft(days, mergedLeadDays)) {
          alerts.push({
            category: 'Document Expiry',
            title: row.title,
            detail:
              days < 0
                ? `Document expired ${Math.abs(days)} day(s) ago (${row.expiry_date})`
                : days === 0
                  ? `Document expires today (${row.expiry_date})`
                  : `Document expires in ${days} day(s) (${row.expiry_date})`,
            daysRemaining: days,
          });
        }
      }
    } catch {
      // Ignore
    }
  }

  // 3. Warranty Expiry (`asset_items` & `asset_maintenance_tasks`) & Maintenance Due
  if (rules.warrantyExpiry.enabled) {
    try {
      const assetsRes = await executeSql<{
        name: string;
        scope: string;
        warranty_expiry_date: string | null;
      }>(
        `select name, scope, warranty_expiry_date::text as warranty_expiry_date
         from asset_items
         where archived_at is null
           and is_wishlist = false
           and status not in ('lost', 'retired')
           and warranty_expiry_date is not null`,
      );
      for (const row of assetsRes.rows) {
        const days = daysBetween(nowMs, row.warranty_expiry_date);
        if (days !== null && shouldTriggerForDaysLeft(days, rules.warrantyExpiry.leadDays)) {
          alerts.push({
            category: row.scope === 'personal' ? 'Personal Asset Warranty' : 'Warranty Expiry',
            title: row.name,
            detail:
              days < 0
                ? `Warranty expired ${Math.abs(days)} day(s) ago (${row.warranty_expiry_date})`
                : `Warranty expires in ${days} day(s) (${row.warranty_expiry_date})`,
            daysRemaining: days,
          });
        }
      }
    } catch {
      // Ignore
    }

    try {
      const amcRes = await executeSql<{ title: string; warranty_expiry_date: string | null }>(
        `select title, warranty_expiry_date::text as warranty_expiry_date
         from asset_maintenance_tasks
         where archived_at is null and warranty_expiry_date is not null`,
      );
      for (const row of amcRes.rows) {
        const days = daysBetween(nowMs, row.warranty_expiry_date);
        if (days !== null && shouldTriggerForDaysLeft(days, rules.warrantyExpiry.leadDays)) {
          alerts.push({
            category: 'Warranty / AMC Expiry',
            title: row.title,
            detail:
              days < 0
                ? `Warranty/AMC expired ${Math.abs(days)} day(s) ago (${row.warranty_expiry_date})`
                : `Warranty/AMC expires in ${days} day(s) (${row.warranty_expiry_date})`,
            daysRemaining: days,
          });
        }
      }
    } catch {
      // Ignore
    }
  }

  if (rules.maintenanceDue.enabled) {
    try {
      const maintRes = await executeSql<{ title: string; next_due_date: string | null }>(
        `select title, next_due_date::text as next_due_date
         from asset_maintenance_tasks
         where archived_at is null
           and status not in ('paused', 'completed')
           and next_due_date is not null`,
      );
      for (const row of maintRes.rows) {
        const days = daysBetween(nowMs, row.next_due_date);
        if (days !== null && shouldTriggerForDaysLeft(days, rules.maintenanceDue.leadDays)) {
          alerts.push({
            category: 'Maintenance Due',
            title: row.title,
            detail:
              days < 0
                ? `Maintenance overdue by ${Math.abs(days)} day(s) (${row.next_due_date})`
                : `Maintenance due in ${days} day(s) (${row.next_due_date})`,
            daysRemaining: days,
          });
        }
      }
    } catch {
      // Ignore
    }
  }

  // 3b. Kitchen Pantry Expiry, Low Stock & LPG Refill Due (`kitchen_items`, `kitchen_lpg_logs`)
  try {
    const pantryRes = await executeSql<{
      name: string;
      quantity: string;
      min_threshold: string;
      unit: string;
      expiry_date: string | null;
      stock_status: string;
    }>(
      `select name,
              quantity::text as quantity,
              min_threshold::text as min_threshold,
              unit,
              expiry_date::text as expiry_date,
              stock_status
       from kitchen_items
       where archived_at is null`,
    );

    const lowItems: string[] = [];
    const outItems: string[] = [];
    for (const row of pantryRes.rows) {
      const qty = Number(row.quantity ?? 0);
      const minT = Number(row.min_threshold ?? 0);
      if (row.expiry_date) {
        const expDays = daysBetween(nowMs, row.expiry_date);
        if (expDays !== null && expDays <= 7) {
          alerts.push({
            category: 'Pantry Expiry',
            title: row.name,
            detail:
              expDays < 0
                ? `Expired ${Math.abs(expDays)} day(s) ago (${row.expiry_date})`
                : expDays === 0
                  ? `Expires today (${row.expiry_date})`
                  : `Expires in ${expDays} day(s) (${row.expiry_date})`,
            daysRemaining: expDays,
          });
        }
      }
      if (qty <= 0 || row.stock_status === 'out') {
        outItems.push(row.name);
      } else if (minT > 0 && qty <= minT) {
        lowItems.push(`${row.name} (${qty} ${row.unit})`);
      }
    }

    if (outItems.length > 0) {
      alerts.push({
        category: 'Pantry Low Stock',
        title: `${outItems.length} pantry item${outItems.length === 1 ? '' : 's'} out of stock`,
        detail: outItems.slice(0, 8).join(', ') + (outItems.length > 8 ? ` (+${outItems.length - 8} more)` : ''),
        daysRemaining: 0,
      });
    }
    if (lowItems.length > 0) {
      alerts.push({
        category: 'Pantry Low Stock',
        title: `${lowItems.length} pantry item${lowItems.length === 1 ? '' : 's'} running low`,
        detail: lowItems.slice(0, 8).join(', ') + (lowItems.length > 8 ? ` (+${lowItems.length - 8} more)` : ''),
        daysRemaining: 3,
      });
    }
  } catch {
    // Ignore
  }

  try {
    const lpgRes = await executeSql<{
      connected_date: string;
      provider: string | null;
      cylinder_label: string | null;
    }>(
      `select connected_date::text as connected_date, provider, cylinder_label
       from kitchen_lpg_logs
       where archived_at is null
       order by connected_date desc
       limit 6`,
    );
    if (lpgRes.rows.length > 0) {
      const dates = lpgRes.rows
        .map((r) => new Date(r.connected_date).getTime())
        .filter((ms) => Number.isFinite(ms))
        .sort((a, b) => b - a);
      if (dates.length > 0) {
        let avgDays = 45;
        if (dates.length >= 2) {
          const diffs: number[] = [];
          for (let i = 0; i < dates.length - 1; i++) {
            const d = Math.round((dates[i] - dates[i + 1]) / (24 * 3600 * 1000));
            if (d > 5 && d < 180) diffs.push(d);
          }
          if (diffs.length > 0) {
            avgDays = Math.round(diffs.reduce((a, b) => a + b, 0) / diffs.length);
          }
        }
        const elapsed = Math.floor((nowMs - dates[0]) / (24 * 3600 * 1000));
        const daysLeft = avgDays - elapsed;
        if (daysLeft <= 5) {
          const label = lpgRes.rows[0].provider || lpgRes.rows[0].cylinder_label || 'Kitchen LPG';
          alerts.push({
            category: 'LPG Refill Due',
            title: `${label} Cylinder`,
            detail:
              daysLeft <= 0
                ? `Estimated empty (${elapsed}d since last change; avg ${avgDays}d)`
                : `Estimated ${daysLeft} day(s) remaining (${elapsed}d used of ~${avgDays}d avg)`,
            daysRemaining: daysLeft,
          });
        }
      }
    }
  } catch {
    // Ignore
  }

  // 3c. Personal Things Warranty, Overdue Lends, Maintenance & Wardrobe Care
  try {
    const lendsRes = await executeSql<{
      direction: string;
      person: string;
      expected_return_date: string | null;
      thing_name: string | null;
    }>(
      `select l.direction,
              l.person,
              l.expected_return_date::text as expected_return_date,
              coalesce(t.name, l.meta->>'thingName', 'Personal Item') as thing_name
       from asset_lends l
       left join asset_items t on t.id = l.item_id
       where l.archived_at is null
         and l.returned_on is null
         and l.expected_return_date is not null`,
    );
    for (const row of lendsRes.rows) {
      const days = daysBetween(nowMs, row.expected_return_date);
      if (days !== null && days <= 0) {
        const verb = row.direction === 'borrowed' ? `Borrowed from ${row.person}` : `Lent to ${row.person}`;
        alerts.push({
          category: 'Overdue Lend / Borrow',
          title: row.thing_name || 'Personal Item',
          detail:
            days === 0
              ? `${verb} — due back today (${row.expected_return_date})`
              : `${verb} — overdue by ${Math.abs(days)} day(s) (due ${row.expected_return_date})`,
          daysRemaining: days,
        });
      }
    }
  } catch {
    // Ignore
  }

  if (rules.maintenanceDue.enabled) {
    try {
      const ptMaintRes = await executeSql<{ name: string; meta: Record<string, unknown> | null }>(
        `select name, meta
         from asset_items
         where archived_at is null
           and scope = 'personal'
           and status not in ('lost', 'retired')`,
      );
      for (const row of ptMaintRes.rows) {
        const tasks = Array.isArray(row.meta?.maintenanceTasks)
          ? (row.meta?.maintenanceTasks as Array<Record<string, unknown>>)
          : [];
        for (const t of tasks) {
          const nextDue = typeof t.nextDueDate === 'string' ? t.nextDueDate : null;
          const title = typeof t.title === 'string' && t.title.trim() ? t.title.trim() : 'Maintenance';
          const days = daysBetween(nowMs, nextDue);
          if (days !== null && shouldTriggerForDaysLeft(days, rules.maintenanceDue.leadDays)) {
            alerts.push({
              category: 'Personal Asset Maintenance',
              title: `${row.name} — ${title}`,
              detail:
                days < 0
                  ? `Overdue by ${Math.abs(days)} day(s) (${nextDue})`
                  : `Due in ${days} day(s) (${nextDue})`,
              daysRemaining: days,
            });
          }
        }
      }
    } catch {
      // Ignore
    }
  }

  try {
    const careRes = await executeSql<{
      name: string;
      care_reminder_date: string | null;
      care_reminder_note: string | null;
    }>(
      `select name,
              meta->>'careReminderDate' as care_reminder_date,
              meta->>'careReminderNote' as care_reminder_note
       from wardrobe_items
       where archived_at is null
         and care_status <> 'archived'
         and meta->>'careReminderDate' is not null
         and meta->>'careReminderDate' <> ''`,
    );
    for (const row of careRes.rows) {
      const days = daysBetween(nowMs, row.care_reminder_date);
      if (days !== null && days <= 7) {
        const noteSuffix = row.care_reminder_note ? ` — ${row.care_reminder_note}` : '';
        alerts.push({
          category: 'Wardrobe Care Reminder',
          title: row.name,
          detail:
            days < 0
              ? `Care overdue by ${Math.abs(days)} day(s) (${row.care_reminder_date})${noteSuffix}`
              : days === 0
                ? `Care due today (${row.care_reminder_date})${noteSuffix}`
                : `Care due in ${days} day(s) (${row.care_reminder_date})${noteSuffix}`,
          daysRemaining: days,
        });
      }
    }
  } catch {
    // Ignore
  }

  // 3d. Personal Learn & AI (`inbox_triage_items` deadlines & `language_flashcards` due reviews)
  try {
    const triageRes = await executeSql<{
      subject: string;
      urgency: string | null;
      due_date: string | null;
    }>(
      `select subject, urgency, due_date::text as due_date
       from inbox_triage_items
       where archived_at is null
         and status not in ('replied', 'done')
         and due_date is not null`,
    );
    for (const row of triageRes.rows) {
      const days = daysBetween(nowMs, row.due_date);
      if (days !== null && days <= 3) {
        const urgencyTag = row.urgency ? `[${row.urgency.toUpperCase()}] ` : '';
        alerts.push({
          category: 'Inbox Triage Deadline',
          title: row.subject,
          detail:
            days < 0
              ? `${urgencyTag}Reply/action overdue by ${Math.abs(days)} day(s) (${row.due_date})`
              : days === 0
                ? `${urgencyTag}Reply/action due today (${row.due_date})`
                : `${urgencyTag}Reply/action due in ${days} day(s) (${row.due_date})`,
          daysRemaining: days,
        });
      }
    }
  } catch {
    // Ignore
  }

  try {
    const todayIso = new Date(nowMs).toISOString().slice(0, 10);
    const dueCardsRes = await executeSql<{ language_code: string | null; due_count: string }>(
      `select coalesce(language_code, 'hi') as language_code, count(*)::text as due_count
       from learn_custom_cards
       where archived_at is null
         and deck_type = 'language'
         and status in ('active', 'learning')
         and next_review_date <= $1::date
       group by coalesce(language_code, 'hi')`,
      [todayIso],
    );
    const totalDue = dueCardsRes.rows.reduce((acc, r) => acc + Number(r.due_count || 0), 0);
    if (totalDue > 0) {
      const langSummary = dueCardsRes.rows
        .map((r) => `${r.language_code === 'bn' ? 'Bengali' : 'Hindi'}: ${r.due_count}`)
        .join(', ');
      alerts.push({
        category: 'Language Review Due',
        title: `${totalDue} flashcard${totalDue === 1 ? '' : 's'} due for review`,
        detail: `Leitner spaced-repetition deck ready (${langSummary})`,
        daysRemaining: 0,
      });
    }
  } catch {
    // Ignore
  }

  // 4. Subscription Renewal (`subscriptions`)
  if (rules.subscriptionRenewal.enabled) {
    try {
      const subRes = await executeSql<{ name: string; next_due_date: string | null }>(
        `select name, next_due_date::text as next_due_date
         from subscriptions
         where archived_at is null and status = 'active' and next_due_date is not null`,
      );
      for (const row of subRes.rows) {
        const days = daysBetween(nowMs, row.next_due_date);
        if (days !== null && shouldTriggerForDaysLeft(days, rules.subscriptionRenewal.leadDays)) {
          alerts.push({
            category: 'Subscription Renewal',
            title: row.name,
            detail: `Renews in ${days} day(s) (${row.next_due_date})`,
            daysRemaining: days,
          });
        }
      }
    } catch {
      // Ignore
    }
  }

  // 5. Credit Card Due Date (`credit_cards`)
  if (rules.creditCardDue.enabled) {
    try {
      const ccRes = await executeSql<{ card_name: string; due_day: number | null }>(
        `select card_name, due_day
         from credit_cards
         where archived_at is null and due_day is not null`,
      );
      const nowDate = new Date(nowMs);
      for (const row of ccRes.rows) {
        if (!row.due_day) continue;
        const target = new Date(nowDate.getFullYear(), nowDate.getMonth(), row.due_day);
        if (target.getTime() < nowMs - 24 * 3600 * 1000) {
          target.setMonth(target.getMonth() + 1);
        }
        const days = Math.ceil((target.getTime() - nowMs) / (24 * 3600 * 1000));
        if (shouldTriggerForDaysLeft(days, rules.creditCardDue.leadDays)) {
          alerts.push({
            category: 'Credit Card Due',
            title: row.card_name,
            detail: `Bill due in ${days} day(s) (Day ${row.due_day})`,
            daysRemaining: days,
          });
        }
      }
    } catch {
      // Ignore
    }
  }

  // 5b. FD / RD Maturity Reminders (`investment_accounts`, 30 & 7 days before maturity)
  const fdRule = rules.fdMaturity ?? { enabled: true, leadDays: [30, 7] };
  if (fdRule.enabled) {
    try {
      const fdRes = await executeSql<{
        institution: string;
        name: string;
        kind: string;
        maturity_date: string | null;
        maturity_amount: string | null;
      }>(
        `select institution, name, kind, maturity_date::text as maturity_date, maturity_amount::text as maturity_amount
         from investment_accounts
         where archived_at is null and status = 'active' and maturity_date is not null`,
      );
      for (const row of fdRes.rows) {
        const days = daysBetween(nowMs, row.maturity_date);
        if (days !== null && shouldTriggerForDaysLeft(days, fdRule.leadDays)) {
          alerts.push({
            category: 'FD / RD Maturity',
            title: `${row.institution || 'Investment'} · ${row.name || row.kind.toUpperCase()}`,
            detail: `Matures in ${days} day(s) (${row.maturity_date})${row.maturity_amount ? ` · ₹${Number(row.maturity_amount).toLocaleString('en-IN')}` : ''}`,
            daysRemaining: days,
          });
        }
      }
    } catch {
      // Ignore
    }
  }

  // 5c. Insurance Renewal, Vehicle Expiry, Recurring Reminders & Compliance Reviews (0026/0027)
  try {
    const insRes = await executeSql<{ insurer: string; policy_type: string; renewal_date: string | null }>(
      `select insurer, policy_type, renewal_date::text as renewal_date
       from insurance_policies
       where archived_at is null and status = 'active' and renewal_date is not null`,
    );
    for (const row of insRes.rows) {
      const days = daysBetween(nowMs, row.renewal_date);
      if (days !== null && shouldTriggerForDaysLeft(days, [60, 30, 7])) {
        alerts.push({
          category: 'Insurance Renewal',
          title: `${row.insurer} (${row.policy_type})`,
          detail:
            days < 0
              ? `Policy renewal overdue by ${Math.abs(days)} day(s) (${row.renewal_date})`
              : `Policy renews in ${days} day(s) (${row.renewal_date})`,
          daysRemaining: days,
        });
      }
    }
  } catch {
    // Ignore
  }

  try {
    const vehRes = await executeSql<{
      name: string;
      insurance_expiry_date: string | null;
      puc_expiry_date: string | null;
    }>(
      `select name, insurance_expiry_date::text as insurance_expiry_date, puc_expiry_date::text as puc_expiry_date
       from vehicles
       where archived_at is null and status = 'active'`,
    );
    for (const row of vehRes.rows) {
      const insDays = daysBetween(nowMs, row.insurance_expiry_date);
      if (insDays !== null && shouldTriggerForDaysLeft(insDays, [30, 7])) {
        alerts.push({
          category: 'Vehicle Insurance Expiry',
          title: row.name,
          detail: `Vehicle insurance due in ${insDays} day(s) (${row.insurance_expiry_date})`,
          daysRemaining: insDays,
        });
      }
      const pucDays = daysBetween(nowMs, row.puc_expiry_date);
      if (pucDays !== null && shouldTriggerForDaysLeft(pucDays, [14, 3])) {
        alerts.push({
          category: 'Vehicle PUC Expiry',
          title: row.name,
          detail: `PUC certificate due in ${pucDays} day(s) (${row.puc_expiry_date})`,
          daysRemaining: pucDays,
        });
      }
    }
  } catch {
    // Ignore
  }

  // 5d. People & Occasions (7 & 1 day ahead) and Health Medicine/Vaccination reminders
  try {
    const occRes = await executeSql<{ title: string; occasion_date: string }>(
      `select title, occasion_date::text as occasion_date
       from occasion_reminders
       where archived_at is null and gift_status not in ('gifted', 'na')`,
    );
    for (const row of occRes.rows) {
      const days = daysBetween(nowMs, row.occasion_date);
      if (days !== null && shouldTriggerForDaysLeft(days, [7, 1])) {
        alerts.push({
          category: 'Upcoming Occasion',
          title: row.title,
          detail: days === 1 ? `Tomorrow (${row.occasion_date})` : `In ${days} day(s) (${row.occasion_date})`,
          daysRemaining: days,
        });
      }
    }
  } catch {
    // Ignore
  }

  try {
    const medRes = await executeSql<{ medication_name: string; next_refill_date: string | null }>(
      `select medication_name, next_refill_date::text as next_refill_date
       from health_prescriptions
       where archived_at is null and status = 'active' and next_refill_date is not null`,
    );
    for (const row of medRes.rows) {
      const days = daysBetween(nowMs, row.next_refill_date);
      if (days !== null && shouldTriggerForDaysLeft(days, [7, 1])) {
        alerts.push({
          category: 'Medicine Refill',
          title: row.medication_name,
          detail: `Refill due in ${days} day(s) (${row.next_refill_date})`,
          daysRemaining: days,
        });
      }
    }
  } catch {
    // Ignore
  }

  // 6. DR Test Overdue / Breached (`dr_services`)
  if (rules.drTestOverdue.enabled) {
    try {
      const drRes = await executeSql<{
        service_name: string;
        next_drill_date: string | null;
        last_drill_date: string | null;
        status: string;
      }>(
        `select service_name,
                next_drill_date::text as next_drill_date,
                last_drill_date::text as last_drill_date,
                status
         from dr_services
         where archived_at is null`,
      );
      for (const row of drRes.rows) {
        if (row.status === 'breached') {
          alerts.push({
            category: 'DR Readiness Breached',
            title: row.service_name,
            detail: 'RTO/RPO target or backup health is in breached state.',
            daysRemaining: 0,
          });
          continue;
        }
        if (row.next_drill_date) {
          const days = daysBetween(nowMs, row.next_drill_date);
          if (days !== null && shouldTriggerForDaysLeft(days, rules.drTestOverdue.leadDays)) {
            alerts.push({
              category: 'DR Test Overdue',
              title: row.service_name,
              detail: days < 0 ? `DR drill overdue by ${Math.abs(days)} day(s)` : `DR drill due in ${days} day(s)`,
              daysRemaining: days,
            });
            continue;
          }
        }
        if (row.last_drill_date) {
          const ageDays = Math.floor((nowMs - new Date(row.last_drill_date).getTime()) / (24 * 3600 * 1000));
          if (Number.isFinite(ageDays) && ageDays > 180) {
            alerts.push({
              category: 'DR Test Overdue',
              title: row.service_name,
              detail: `Last failover drill was ${ageDays} day(s) ago (>180d policy).`,
              daysRemaining: 180 - ageDays,
            });
          }
        }
      }
    } catch {
      // Ignore
    }
  }

  // 6b. Stale SRE Runbooks (`sre_runbooks` > 180 days since last review)
  try {
    const rbRes = await executeSql<{
      title: string;
      service_name: string;
      last_reviewed_at: string | null;
    }>(
      `select title, service_name, last_reviewed_at::text as last_reviewed_at
       from sre_runbooks
       where archived_at is null and status = 'active'`,
    );
    for (const row of rbRes.rows) {
      if (!row.last_reviewed_at) continue;
      const ageDays = Math.floor((nowMs - new Date(row.last_reviewed_at).getTime()) / (24 * 3600 * 1000));
      if (Number.isFinite(ageDays) && ageDays > 180) {
        alerts.push({
          category: 'Stale Runbook Review',
          title: row.title,
          detail: `${row.service_name} runbook last reviewed ${ageDays} day(s) ago (>180d threshold).`,
          daysRemaining: 180 - ageDays,
        });
      }
    }
  } catch {
    // Ignore
  }

  // 6c. Homelab Offline / Missed Heartbeat (`homelab_nodes`)
  try {
    const hlRes = await executeSql<{
      node_name: string;
      status: string;
      last_heartbeat_at: string | null;
      heartbeat_interval_min: string | null;
    }>(
      `select node_name,
              status,
              last_heartbeat_at::text as last_heartbeat_at,
              meta->>'heartbeatIntervalMin' as heartbeat_interval_min
       from homelab_nodes
       where archived_at is null`,
    );
    for (const row of hlRes.rows) {
      if (row.status === 'offline') {
        alerts.push({
          category: 'Homelab Node Offline',
          title: row.node_name,
          detail: 'Node status is offline.',
        });
        continue;
      }
      if (row.last_heartbeat_at) {
        const minsAgo = Math.floor((nowMs - new Date(row.last_heartbeat_at).getTime()) / 60_000);
        const threshold = Math.max(5, Number(row.heartbeat_interval_min) || 15);
        if (Number.isFinite(minsAgo) && minsAgo > threshold) {
          alerts.push({
            category: 'Homelab Missed Heartbeat',
            title: row.node_name,
            detail: `No heartbeat received for ${minsAgo} minute(s) (threshold ${threshold}m).`,
          });
        }
      }
    }
  } catch {
    // Ignore
  }

  // 6d. Overdue & Due-Soon Meeting Action Items (`meeting_action_items`)
  try {
    const actRes = await executeSql<{
      title: string;
      owner_name: string;
      due_date: string | null;
      priority: string;
      status: string;
    }>(
      `select title, owner_name, due_date::text as due_date, priority, status
       from meeting_action_items
       where archived_at is null
         and status in ('open', 'in_progress', 'blocked')
         and due_date is not null`,
    );
    for (const row of actRes.rows) {
      const days = daysBetween(nowMs, row.due_date);
      if (days !== null && days <= 2) {
        alerts.push({
          category: days < 0 ? 'Overdue Meeting Action' : 'Meeting Action Due Soon',
          title: `${row.title} (${row.owner_name})`,
          detail:
            days < 0
              ? `Overdue by ${Math.abs(days)} day(s) · Priority: ${row.priority} (${row.due_date})`
              : `Due in ${days} day(s) · Priority: ${row.priority} (${row.due_date})`,
          daysRemaining: days,
        });
      }
    }
  } catch {
    // Ignore
  }

  // 6e. Certification Exam Countdown (`learn_custom_decks`) & Due Flashcards (`learn_custom_cards`)
  try {
    const certRes = await executeSql<{
      exam_code: string | null;
      exam_title: string;
      target_exam_date: string | null;
      readiness_pct: string | null;
    }>(
      `select exam_code, title as exam_title, target_exam_date::text as target_exam_date, readiness_pct::text as readiness_pct
       from learn_custom_decks
       where archived_at is null
         and deck_type = 'certification'
         and status in ('studying', 'scheduled', 'active')
         and target_exam_date is not null`,
    );
    for (const row of certRes.rows) {
      const days = daysBetween(nowMs, row.target_exam_date);
      if (days !== null && days <= 14) {
        const readiness = Math.round(Number(row.readiness_pct || 0));
        alerts.push({
          category: 'Certification Exam Countdown',
          title: `${row.exam_code || 'CERT'} — ${row.exam_title}`,
          detail:
            days < 0
              ? `Target exam date passed ${Math.abs(days)} day(s) ago (${row.target_exam_date}) · Readiness ${readiness}%`
              : days === 0
                ? `Exam is TODAY (${row.target_exam_date}) · Readiness ${readiness}%`
                : `Exam in ${days} day(s) (${row.target_exam_date}) · Readiness ${readiness}%`,
          daysRemaining: days,
        });
      }
    }

    const todayIso = new Date(nowMs).toISOString().slice(0, 10);
    const dueCardsRes = await executeSql<{ due_count: string }>(
      `select count(*)::text as due_count
       from learn_custom_cards
       where archived_at is null
         and deck_type = 'certification'
         and status <> 'mastered'
         and next_review_date <= $1::date`,
      [todayIso],
    );
    const dueCount = Number(dueCardsRes.rows[0]?.due_count || 0);
    if (dueCount > 0) {
      alerts.push({
        category: 'Certification Study Queue',
        title: `${dueCount} flashcard${dueCount === 1 ? '' : 's'} due for spaced repetition`,
        detail: 'Complete today’s Leitner / SM-2 review queue in Certification Prep Companion.',
        daysRemaining: 0,
      });
    }
  } catch {
    // Ignore
  }

  // 7. Appointment Reminders (`appointments`)
  if (rules.appointmentReminders.enabled) {
    try {
      const apptRes = await executeSql<{ client_name: string; starts_at: string | null }>(
        `select client_name, starts_at::text as starts_at
         from appointments
         where archived_at is null and status in ('scheduled', 'confirmed') and starts_at is not null`,
      );
      for (const row of apptRes.rows) {
        const days = daysBetween(nowMs, row.starts_at);
        if (days !== null && days >= 0 && shouldTriggerForDaysLeft(days, rules.appointmentReminders.leadDays)) {
          alerts.push({
            category: 'Appointment Reminder',
            title: row.client_name,
            detail: `Scheduled in ${days} day(s) (${row.starts_at})`,
            daysRemaining: days,
          });
        }
      }
    } catch {
      // Ignore
    }
  }

  // 7b. Overdue & Due-Soon GST Invoices (`gst_invoices`)
  try {
    const invDueRes = await executeSql<{
      invoice_number: string;
      buyer_name: string;
      due_date: string | null;
      total_amount: number;
      status: string;
    }>(
      `select invoice_number, buyer_name, due_date::text as due_date, total_amount::float as total_amount, status
       from gst_invoices
       where archived_at is null
         and doc_type = 'tax_invoice'
         and status in ('sent', 'overdue')
         and due_date is not null`,
    );
    for (const row of invDueRes.rows) {
      const days = daysBetween(nowMs, row.due_date);
      if (days !== null && days <= 7) {
        alerts.push({
          category: 'GST Invoice Due',
          title: `${row.invoice_number} — ${row.buyer_name}`,
          detail:
            days < 0
              ? `Overdue by ${Math.abs(days)} day(s) (₹${row.total_amount.toLocaleString('en-IN')}, due ${row.due_date})`
              : `Due in ${days} day(s) (₹${row.total_amount.toLocaleString('en-IN')}, due ${row.due_date})`,
          daysRemaining: days,
        });
      }
    }
  } catch {
    // Ignore
  }

  // 8. Low Stock (`kitchen_items` & `inventory_skus`)
  if (rules.lowStock.enabled) {
    try {
      const kitchenRes = await executeSql<{
        name: string;
        quantity: number;
        min_threshold: number;
      }>(
        `select name, quantity::float as quantity, min_threshold::float as min_threshold
         from kitchen_items
         where archived_at is null and quantity <= min_threshold`,
      );
      for (const row of kitchenRes.rows) {
        alerts.push({
          category: 'Low Stock (Kitchen)',
          title: row.name,
          detail: `Qty ${row.quantity} <= Reorder threshold ${row.min_threshold}`,
        });
      }
    } catch {
      // Ignore
    }

    try {
      const invRes = await executeSql<{
        name: string;
        quantity_on_hand: number;
        reorder_point: number;
      }>(
        `select name, quantity_on_hand::float as quantity_on_hand, reorder_point::float as reorder_point
         from inventory_skus
         where archived_at is null and quantity_on_hand <= reorder_point`,
      );
      for (const row of invRes.rows) {
        alerts.push({
          category: 'Low Stock (Inventory)',
          title: row.name,
          detail: `On hand ${row.quantity_on_hand} <= Reorder point ${row.reorder_point}`,
        });
      }
    } catch {
      // Ignore
    }
  }

  let outboxQueued = 0;
  if (alerts.length > 0) {
    const digestSubject = `[Personal-Record] Daily Alert Digest (${alerts.length} item${alerts.length === 1 ? '' : 's'})`;
    const digestBody = [
      `Personal-Record Daily Alert Digest — ${new Date(nowMs).toISOString().slice(0, 10)}`,
      '',
      ...alerts.map((a, idx) => `${idx + 1}. [${a.category}] ${a.title} — ${a.detail}`),
    ].join('\n');

    if (cfg.emailEnabled && cfg.recipients.length > 0) {
      await enqueueOutboxNotification({
        channel: 'email',
        recipient: cfg.recipients.join(', '),
        subject: digestSubject,
        body: digestBody,
      });
      outboxQueued++;
    }

    if (cfg.telegramEnabled && cfg.telegramChatId) {
      await enqueueOutboxNotification({
        channel: 'telegram',
        recipient: cfg.telegramChatId,
        subject: digestSubject,
        body: digestBody,
      });
      outboxQueued++;
    }
  }

  const workerResult = await processNotificationsOutbox({ nowMs });
  await purgeExpiredRateLimits(120).catch(() => 0);
  const scannedAt = new Date(nowMs).toISOString();

  await executeSql(
    `insert into app_settings (key, value, is_secret, updated_by, updated_at)
     values ('cron.last_daily_run', $1, false, 'cron', now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [
      JSON.stringify({
        ranAt: scannedAt,
        alertsFound: alerts.length,
        outboxQueued,
        sent: workerResult.sent,
        failed: workerResult.failed,
      }),
    ],
  );

  await writeDatabaseAuditLog({
    actor: 'cron',
    action: 'cron.daily_digest',
    target: 'notifications_outbox',
    meta: {
      alertsFound: alerts.length,
      outboxQueued,
      sent: workerResult.sent,
      failed: workerResult.failed,
    },
    ip: options?.ip ?? null,
  });

  return {
    scannedAt,
    alertsFound: alerts.length,
    alerts,
    outboxQueued,
    workerResult,
  };
}
