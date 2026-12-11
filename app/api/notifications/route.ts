import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireApiAccess } from '../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../src/lib/auth-server';
import {
  countWebPushSubscriptionsServer,
  enqueueDigestEmailServer,
  getNotificationPreferencesServer,
  getPublicVapidKeyServer,
  listInAppNotificationsServer,
  markNotificationReadServer,
  removeWebPushSubscriptionServer,
  saveNotificationPreferencesServer,
  saveWebPushSubscriptionServer,
  snoozeNotificationServer,
  syncInAppNotificationsFromRemindersServer,
} from '../../../src/lib/notifications-centre';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PostActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('mark_read'), id: z.string().uuid() }),
  z.object({ action: z.literal('mark_all_read') }),
  z.object({
    action: z.literal('snooze'),
    id: z.string().uuid(),
    hours: z.number().int().min(1).max(720),
  }),
  z.object({ action: z.literal('sync_now') }),
  z.object({
    action: z.literal('subscribe_push'),
    endpoint: z.string().url().max(2000),
    p256dh: z.string().min(10).max(512),
    auth: z.string().min(10).max(512),
  }),
  z.object({
    action: z.literal('unsubscribe_push'),
    endpoint: z.string().url().max(2000),
  }),
]);

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: false,
    routeKey: 'notifications-read',
    maxPerMinute: 90,
  });
  if (!guard.ok) return guard.response;

  const sp = request.nextUrl.searchParams;
  const includeRead = sp.get('includeRead') === '1';
  const doSync = sp.get('sync') === '1';

  try {
    if (doSync) {
      await syncInAppNotificationsFromRemindersServer();
    }
    const [list, preferences, pushSubscriptionCount] = await Promise.all([
      listInAppNotificationsServer({ includeRead, limit: 50 }),
      getNotificationPreferencesServer(),
      countWebPushSubscriptionsServer(),
    ]);

    return NextResponse.json(
      {
        ok: true,
        ...list,
        preferences,
        vapidPublicKey: getPublicVapidKeyServer(),
        pushSubscriptionCount,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Could not load notifications.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'notifications-action',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Invalid JSON body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const parsed = PostActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: 'Invalid notification action payload.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const data = parsed.data;
  if (data.action === 'mark_read') {
    const out = await markNotificationReadServer(data.id);
    return NextResponse.json({ ok: true, ...out }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (data.action === 'mark_all_read') {
    const out = await markNotificationReadServer('all');
    return NextResponse.json({ ok: true, ...out }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (data.action === 'snooze') {
    const out = await snoozeNotificationServer(data.id, data.hours);
    return NextResponse.json({ ok: out.ok, snoozedUntil: out.snoozedUntil }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (data.action === 'sync_now') {
    const out = await syncInAppNotificationsFromRemindersServer();
    return NextResponse.json({ ok: true, ...out }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (data.action === 'subscribe_push') {
    const out = await saveWebPushSubscriptionServer({
      endpoint: data.endpoint,
      p256dh: data.p256dh,
      auth: data.auth,
      userAgent: request.headers.get('user-agent'),
    });
    return NextResponse.json({ ok: true, id: out.id }, { headers: { 'Cache-Control': 'no-store' } });
  }
  await removeWebPushSubscriptionServer(data.endpoint);
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function PUT(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: true,
    routeKey: 'notifications-admin-prefs',
    maxPerMinute: 30,
  });
  if (!guard.ok) return guard.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Invalid JSON body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (body.action === 'enqueue_digest') {
    const frequency = body.frequency === 'weekly' ? 'weekly' : 'daily';
    const out = await enqueueDigestEmailServer({
      frequency,
      ignoreQuietHours: true,
    });
    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: `admin.notifications.digest.${frequency}`,
      target: 'notifications_outbox',
      meta: { ...out, sessionId: guard.session.sid },
      ip: guard.ip,
    });
    return NextResponse.json({ ok: true, ...out }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const saved = await saveNotificationPreferencesServer(body.preferences ?? body);
  await writeDatabaseAuditLog({
    actor: guard.session.role,
    action: 'admin.notifications.preferences.update',
    target: 'app_settings:notifications_preferences_v2',
    meta: {
      dailyDigestEnabled: saved.dailyDigestEnabled,
      weeklyDigestEnabled: saved.weeklyDigestEnabled,
      webPushEnabled: saved.webPushEnabled,
      telegramEnabled: saved.telegramEnabled,
      quietHoursEnabled: saved.quietHours.enabled,
      sessionId: guard.session.sid,
    },
    ip: guard.ip,
  });

  return NextResponse.json(
    { ok: true, preferences: saved },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
