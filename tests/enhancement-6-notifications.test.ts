import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { executeSql } from '../src/db/index';
import {
  DEFAULT_NOTIFICATION_PREFS_V2,
  countWebPushSubscriptionsServer,
  enqueueDigestEmailServer,
  getNotificationPreferencesServer,
  isWithinQuietHours,
  listInAppNotificationsServer,
  markNotificationReadServer,
  removeWebPushSubscriptionServer,
  saveNotificationPreferencesServer,
  saveWebPushSubscriptionServer,
  snoozeNotificationServer,
  syncInAppNotificationsFromRemindersServer,
} from '../src/lib/notifications-centre';

describe('Enhancement 6 — Notifications Centre, Digests, Quiet Hours, Per-Module Rules & Web Push', () => {
  beforeAll(async () => {
    await ensureDatabaseMigrated();
  });

  it('ships idempotent migration 0044_notifications_centre.sql with ROLLBACK block', async () => {
    const sqlPath = path.join(process.cwd(), 'db', 'migrations', '0044_notifications_centre.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    expect(sql).toContain('create table if not exists in_app_notifications');
    expect(sql).toContain('create table if not exists web_push_subscriptions');
    expect(sql).toContain('-- ROLLBACK');

    const statements = sql
      .split('-- ROLLBACK')[0]
      .split(/;\s*\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      await executeSql(stmt);
    }
  });

  it('keeps Telegram off by default and enforces overnight quiet hours accurately', () => {
    expect(DEFAULT_NOTIFICATION_PREFS_V2.telegramEnabled).toBe(false);
    expect(DEFAULT_NOTIFICATION_PREFS_V2.dailyDigestEnabled).toBe(true);
    expect(DEFAULT_NOTIFICATION_PREFS_V2.weeklyDigestEnabled).toBe(true);

    // 23:30 IST = 18:00 UTC -> inside 22:00-07:00 IST quiet hours
    expect(
      isWithinQuietHours(
        { enabled: true, start: '22:00', end: '07:00', timezone: 'Asia/Kolkata' },
        new Date('2026-12-11T18:00:00Z'),
      ),
    ).toBe(true);

    // 11:30 IST = 06:00 UTC -> outside 22:00-07:00 IST quiet hours
    expect(
      isWithinQuietHours(
        { enabled: true, start: '22:00', end: '07:00', timezone: 'Asia/Kolkata' },
        new Date('2026-12-11T06:00:00Z'),
      ),
    ).toBe(false);
  });

  it('syncs reminders into in-app notifications, supports read/snooze, enforces quiet hours on digests, and persists Web Push subscriptions', async () => {
    const prefs = await getNotificationPreferencesServer();
    expect(prefs.telegramEnabled).toBe(false);

    // Seed a bill due in 2 days and a sensitive vault doc expiring in 3 days
    await executeSql(
      `insert into subscriptions (name, amount, billing_cycle, next_due_date, status)
       values ('Notification Test Fiber Bill', 999, 'monthly', '2026-12-13', 'active')`,
    );
    await executeSql(
      `insert into vault_documents (title, doc_category, expiry_date, encrypted_payload, iv, salt)
       values ('Top Secret Passport Title', 'passport', '2026-12-14', 'enc', 'iv', 'salt')`,
    );

    const nowDaytime = new Date('2026-12-11T06:00:00Z'); // 11:30 IST
    const nowNight = new Date('2026-12-11T18:00:00Z'); // 23:30 IST

    const syncRes = await syncInAppNotificationsFromRemindersServer({ now: nowDaytime });
    expect(syncRes.syncedCount).toBeGreaterThanOrEqual(2);

    const list = await listInAppNotificationsServer({ now: nowDaytime });
    expect(list.unreadCount).toBeGreaterThanOrEqual(2);
    expect(list.items.some((i) => i.title.includes('Notification Test Fiber Bill'))).toBe(true);
    // Sensitive vault document title must never be stored in plaintext inside notifications
    expect(list.items.some((i) => i.title.includes('Top Secret Passport Title'))).toBe(false);

    // Snooze first item and verify unread count drops
    const first = list.items[0];
    const snooze = await snoozeNotificationServer(first.id, 48, nowDaytime);
    expect(snooze.ok).toBe(true);
    const afterSnooze = await listInAppNotificationsServer({ now: nowDaytime });
    expect(afterSnooze.snoozedCount).toBeGreaterThanOrEqual(1);
    expect(afterSnooze.items.some((i) => i.id === first.id)).toBe(false);

    // Mark remaining read
    const readRes = await markNotificationReadServer('all');
    expect(readRes.updatedCount).toBeGreaterThanOrEqual(1);

    // Quiet hours suppresses digest at night, allows during daytime
    const nightDigest = await enqueueDigestEmailServer({ frequency: 'daily', now: nowNight });
    expect(nightDigest.enqueued).toBe(false);
    expect(nightDigest.skippedReason).toBe('quiet_hours');

    const dayDigest = await enqueueDigestEmailServer({ frequency: 'weekly', now: nowDaytime });
    expect(dayDigest.enqueued).toBe(true);
    expect(dayDigest.itemCount).toBeGreaterThanOrEqual(1);

    // Persist preferences cleanly
    const savedPrefs = await saveNotificationPreferencesServer({
      ...prefs,
      webPushEnabled: true,
    });
    expect(savedPrefs.webPushEnabled).toBe(true);
    expect(savedPrefs.telegramEnabled).toBe(false);

    // Web Push subscription lifecycle
    const ep = 'https://push.example.invalid/sub/test-1';
    await saveWebPushSubscriptionServer({
      endpoint: ep,
      p256dh: 'BTestKey12345678901234567890',
      auth: 'AuthSecret123456',
      userAgent: 'Vitest',
    });
    expect(await countWebPushSubscriptionsServer()).toBeGreaterThanOrEqual(1);
    await removeWebPushSubscriptionServer(ep);
  });
});
