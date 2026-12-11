import * as webpush from 'web-push';
import { executeSql } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';
import {
  aggregateReminders,
  ensureBuiltinReminderSourcesRegistered,
} from './reminder-sources';
import { isSensitiveModuleSlug } from './sensitive-modules';
import {
  DEFAULT_NOTIFICATION_PREFS_V2,
  isWithinQuietHours,
  normalizeNotificationPrefsV2,
  type InAppNotificationItem,
  type NotificationPreferencesV2,
} from './notifications-centre-shared';

export * from './notifications-centre-shared';

const PREFS_SETTING_KEY = 'notifications_preferences_v2';

export async function getNotificationPreferencesServer(): Promise<NotificationPreferencesV2> {
  await ensureDatabaseMigrated();
  const res = await executeSql<{ value: string | null }>(
    `select value from app_settings where key = $1 limit 1`,
    [PREFS_SETTING_KEY],
  );
  if (res.rows.length === 0 || !res.rows[0].value) {
    return structuredClone(DEFAULT_NOTIFICATION_PREFS_V2);
  }
  try {
    return normalizeNotificationPrefsV2(JSON.parse(res.rows[0].value));
  } catch {
    return structuredClone(DEFAULT_NOTIFICATION_PREFS_V2);
  }
}

export async function saveNotificationPreferencesServer(
  raw: unknown,
): Promise<NotificationPreferencesV2> {
  await ensureDatabaseMigrated();
  const normalized = normalizeNotificationPrefsV2(raw);
  await executeSql(
    `insert into app_settings (key, value, is_secret, updated_at)
     values ($1, $2, false, now())
     on conflict (key) do update set value = excluded.value, is_secret = false, updated_at = now()`,
    [PREFS_SETTING_KEY, JSON.stringify(normalized)],
  );
  return normalized;
}

export async function syncInAppNotificationsFromRemindersServer(params?: {
  now?: Date;
}): Promise<{ syncedCount: number }> {
  await ensureDatabaseMigrated();
  ensureBuiltinReminderSourcesRegistered();
  const now = params?.now ?? new Date();
  const prefs = await getNotificationPreferencesServer();

  const from = new Date(now.getTime() - 14 * 86_400_000).toISOString().slice(0, 10);
  const to = new Date(now.getTime() + 14 * 86_400_000).toISOString().slice(0, 10);

  const agg = await aggregateReminders({ from, to, page: 1, pageSize: 100 });
  let syncedCount = 0;

  for (const item of agg.items) {
    const rule = prefs.perModuleRules[item.sourceModule];
    if (rule && (!rule.enabled || !rule.inApp)) continue;

    const sensitive = isSensitiveModuleSlug(item.sourceModule);
    const sourceKey = `rem:${item.sourceModule}:${item.recordId}:${item.date}`;
    const safeTitle = sensitive
      ? `Sensitive ${item.kind} alert (${item.sourceModule})`
      : item.title;
    const safeBody = sensitive
      ? `Due ${item.date}. Unlock Level 2 to inspect sensitive record details.`
      : `${item.kind.toUpperCase()} · Due ${item.date}${
          typeof item.amountOptional === 'number' && item.amountOptional > 0
            ? ` · ₹${item.amountOptional.toLocaleString('en-IN')}`
            : ''
        }`;

    await executeSql(
      `insert into in_app_notifications (source_key, module_slug, record_id, title, body, severity, deep_link, sensitive)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (source_key) do update set
         title = excluded.title,
         body = excluded.body,
         severity = excluded.severity,
         deep_link = excluded.deep_link,
         updated_at = now()`,
      [
        sourceKey,
        item.sourceModule,
        item.recordId,
        safeTitle,
        safeBody,
        item.severity === 'critical' || item.severity === 'high'
          ? 'critical'
          : item.severity === 'medium'
            ? 'warning'
            : 'info',
        item.deepLink || '/',
        sensitive,
      ],
    );
    syncedCount += 1;
  }

  return { syncedCount };
}

export async function listInAppNotificationsServer(params?: {
  includeRead?: boolean;
  limit?: number;
  now?: Date;
}): Promise<{
  items: InAppNotificationItem[];
  unreadCount: number;
  snoozedCount: number;
}> {
  await ensureDatabaseMigrated();
  const limit = Math.min(Math.max(params?.limit ?? 40, 1), 100);
  const nowIso = (params?.now ?? new Date()).toISOString();

  const [rowsRes, countsRes] = await Promise.all([
    executeSql<{
      id: string;
      source_key: string;
      module_slug: string;
      record_id: string | null;
      title: string;
      body: string;
      severity: 'critical' | 'warning' | 'info';
      deep_link: string;
      sensitive: boolean;
      read_at: string | null;
      snoozed_until: string | null;
      created_at: string;
    }>(
      `select id::text, source_key, module_slug, record_id, title, body, severity, deep_link, sensitive,
              read_at::text, snoozed_until::text, created_at::text
       from in_app_notifications
       where (snoozed_until is null or snoozed_until <= $1::timestamptz)
         ${params?.includeRead ? '' : 'and read_at is null'}
       order by
         case severity when 'critical' then 0 when 'warning' then 1 else 2 end asc,
         created_at desc
       limit $2`,
      [nowIso, limit],
    ),
    executeSql<{ unread: string; snoozed: string }>(
      `select
         count(*) filter (where read_at is null and (snoozed_until is null or snoozed_until <= $1::timestamptz))::text as unread,
         count(*) filter (where snoozed_until is not null and snoozed_until > $1::timestamptz)::text as snoozed
       from in_app_notifications`,
      [nowIso],
    ),
  ]);

  return {
    items: rowsRes.rows.map((r) => ({
      id: r.id,
      sourceKey: r.source_key,
      moduleSlug: r.module_slug,
      recordId: r.record_id,
      title: r.title,
      body: r.body,
      severity: r.severity,
      deepLink: r.deep_link,
      sensitive: r.sensitive,
      readAt: r.read_at,
      snoozedUntil: r.snoozed_until,
      createdAt: r.created_at,
    })),
    unreadCount: Number(countsRes.rows[0]?.unread ?? 0),
    snoozedCount: Number(countsRes.rows[0]?.snoozed ?? 0),
  };
}

export async function markNotificationReadServer(idOrAll: string): Promise<{ updatedCount: number }> {
  await ensureDatabaseMigrated();
  if (idOrAll === 'all') {
    const res = await executeSql<{ id: string }>(
      `update in_app_notifications set read_at = now(), updated_at = now() where read_at is null returning id::text`,
    );
    return { updatedCount: res.rows.length };
  }
  const res = await executeSql<{ id: string }>(
    `update in_app_notifications set read_at = now(), updated_at = now() where id = $1::uuid returning id::text`,
    [idOrAll],
  );
  return { updatedCount: res.rows.length };
}

export async function snoozeNotificationServer(
  id: string,
  hours: number,
  now: Date = new Date(),
): Promise<{ ok: boolean; snoozedUntil: string }> {
  await ensureDatabaseMigrated();
  const safeHours = Math.max(1, Math.min(24 * 30, Math.round(hours)));
  const snoozedUntil = new Date(now.getTime() + safeHours * 3_600_000).toISOString();
  const res = await executeSql<{ id: string }>(
    `update in_app_notifications
     set snoozed_until = $2::timestamptz, updated_at = now()
     where id = $1::uuid
     returning id::text`,
    [id, snoozedUntil],
  );
  return { ok: res.rows.length > 0, snoozedUntil };
}

export async function enqueueDigestEmailServer(params: {
  frequency: 'daily' | 'weekly';
  now?: Date;
  ignoreQuietHours?: boolean;
}): Promise<{
  enqueued: boolean;
  skippedReason?: string;
  itemCount: number;
  outboxId?: string;
}> {
  await ensureDatabaseMigrated();
  ensureBuiltinReminderSourcesRegistered();
  const now = params.now ?? new Date();
  const prefs = await getNotificationPreferencesServer();

  if (params.frequency === 'daily' && !prefs.dailyDigestEnabled) {
    return { enqueued: false, skippedReason: 'daily_digest_disabled', itemCount: 0 };
  }
  if (params.frequency === 'weekly' && !prefs.weeklyDigestEnabled) {
    return { enqueued: false, skippedReason: 'weekly_digest_disabled', itemCount: 0 };
  }
  if (!params.ignoreQuietHours && isWithinQuietHours(prefs.quietHours, now)) {
    return { enqueued: false, skippedReason: 'quiet_hours', itemCount: 0 };
  }

  const horizonDays = params.frequency === 'weekly' ? 14 : 7;
  const from = new Date(now.getTime() - 14 * 86_400_000).toISOString().slice(0, 10);
  const to = new Date(now.getTime() + horizonDays * 86_400_000).toISOString().slice(0, 10);
  const agg = await aggregateReminders({ from, to, page: 1, pageSize: 80 });

  const eligible = agg.items.filter((item) => {
    const rule = prefs.perModuleRules[item.sourceModule];
    return !rule || (rule.enabled && rule.email);
  });

  if (eligible.length === 0) {
    return { enqueued: false, skippedReason: 'no_items', itemCount: 0 };
  }

  const lines = eligible.slice(0, 25).map((item) => {
    const sensitive = isSensitiveModuleSlug(item.sourceModule);
    const title = sensitive ? `[Sensitive] ${item.sourceModule} ${item.kind}` : item.title;
    return `- [${item.severity.toUpperCase()}] ${item.date} · ${title}`;
  });

  const subject =
    params.frequency === 'weekly'
      ? `Personal-Record Weekly Digest (${eligible.length} items)`
      : `Personal-Record Daily Digest (${eligible.length} items)`;

  const body = [
    `${params.frequency === 'weekly' ? 'Weekly' : 'Daily'} Summary (${now.toISOString().slice(0, 10)}):`,
    '',
    ...lines,
    '',
    'Sensitive titles are masked in email digests for privacy.',
  ].join('\n');

  const toAddr = process.env.ALERT_EMAIL_TO?.trim() || null;
  const ins = await executeSql<{ id: string }>(
    `insert into notifications_outbox (channel, to_addr, subject, body, status)
     values ('email', $1, $2, $3, 'pending')
     returning id::text`,
    [toAddr, subject, body],
  );

  return {
    enqueued: true,
    itemCount: eligible.length,
    outboxId: ins.rows[0]?.id,
  };
}

export async function saveWebPushSubscriptionServer(sub: {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
}): Promise<{ id: string }> {
  await ensureDatabaseMigrated();
  const res = await executeSql<{ id: string }>(
    `insert into web_push_subscriptions (endpoint, p256dh, auth, user_agent, last_used_at)
     values ($1, $2, $3, $4, now())
     on conflict (endpoint) do update set
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       user_agent = excluded.user_agent,
       last_used_at = now()
     returning id::text`,
    [sub.endpoint, sub.p256dh, sub.auth, sub.userAgent ?? null],
  );
  return { id: res.rows[0].id };
}

export async function removeWebPushSubscriptionServer(endpoint: string): Promise<void> {
  await ensureDatabaseMigrated();
  await executeSql(`delete from web_push_subscriptions where endpoint = $1`, [endpoint]);
}

export async function countWebPushSubscriptionsServer(): Promise<number> {
  await ensureDatabaseMigrated();
  const res = await executeSql<{ cnt: string }>(`select count(*)::text as cnt from web_push_subscriptions`);
  return Number(res.rows[0]?.cnt ?? 0);
}

export function getPublicVapidKeyServer(): string | null {
  const pub = process.env.VAPID_PUBLIC_KEY?.trim();
  const priv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!pub || !priv) return null;
  return pub;
}

export async function dispatchWebPushServer(params: {
  title: string;
  body: string;
  url?: string;
  now?: Date;
}): Promise<{ sent: number; removed: number; skippedReason?: string }> {
  await ensureDatabaseMigrated();
  const prefs = await getNotificationPreferencesServer();
  if (!prefs.webPushEnabled) {
    return { sent: 0, removed: 0, skippedReason: 'web_push_disabled' };
  }
  if (isWithinQuietHours(prefs.quietHours, params.now ?? new Date())) {
    return { sent: 0, removed: 0, skippedReason: 'quiet_hours' };
  }
  const pub = process.env.VAPID_PUBLIC_KEY?.trim();
  const priv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!pub || !priv) {
    return { sent: 0, removed: 0, skippedReason: 'vapid_not_configured' };
  }

  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT?.trim() || 'mailto:alerts@localhost',
    pub,
    priv,
  );

  const subs = await executeSql<{ id: string; endpoint: string; p256dh: string; auth: string }>(
    `select id::text, endpoint, p256dh, auth from web_push_subscriptions`,
  );

  let sent = 0;
  let removed = 0;
  const payload = JSON.stringify({
    title: params.title,
    body: params.body,
    url: params.url || '/',
  });

  for (const s of subs.rows) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
      );
      sent += 1;
    } catch (err: unknown) {
      const statusCode = (err as { statusCode?: number })?.statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await executeSql(`delete from web_push_subscriptions where id = $1::uuid`, [s.id]);
        removed += 1;
      }
    }
  }

  return { sent, removed };
}
