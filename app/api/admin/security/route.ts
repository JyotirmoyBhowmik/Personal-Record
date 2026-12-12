import { NextResponse, type NextRequest } from 'next/server';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated, unlockBlockedSubnet } from '../../../../src/db/migrate';
import { getEnvOnlyKeysStatus } from '../../../../src/lib/admin-settings';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import {
  clearAllCachedSessions,
  getSecurityGateConfig,
  invalidateCachedSession,
  isSensitiveUnlockCodeConfigured,
  setSensitiveUnlockCode,
  verifyAdminStepUp,
  writeDatabaseAuditLog,
} from '../../../../src/lib/auth-server';
import {
  mintIngestTokenServer,
  revokeIngestTokenById,
  type IngestEndpointScope,
} from '../../../../src/lib/ingest-tokens';
import {
  getActiveIcsFeedTokenMeta,
  mintOrRotateIcsFeedToken,
  revokeAllIcsFeedTokens,
} from '../../../../src/lib/ics-feed-tokens';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: false,
    routeKey: 'admin-security-get',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  const session = guard.session;

  await ensureDatabaseMigrated();
  const [
    config,
    sensitiveUnlockConfigured,
    allowlistRes,
    blocksRes,
    failuresRes,
    attemptsRes,
    sessionsRes,
    devicesRes,
    migratedRes,
    icsFeedToken,
  ] =
    await Promise.all([
      getSecurityGateConfig(),
      isSensitiveUnlockCodeConfigured(),
      executeSql<{ subnet: string; label: string | null; created_at: string }>(
        'select subnet::text as subnet, label, created_at from ip_allowlist order by created_at desc',
      ),
      executeSql<{
        subnet: string;
        reason: string;
        blocked_at: string;
        blocked_until: string | null;
        strike_count: number;
        released_at: string | null;
        released_by: string | null;
      }>(
        `select subnet::text as subnet, reason, blocked_at, blocked_until, strike_count, released_at, released_by
         from ip_blocks
         order by blocked_at desc
         limit 50`,
      ),
      executeSql<{ subnet: string; fail_count: number; last_fail_at: string }>(
        'select subnet::text as subnet, fail_count, last_fail_at from ip_failures order by last_fail_at desc limit 50',
      ),
      executeSql<{
        id: number;
        ip: string;
        subnet: string;
        success: boolean;
        scope: string;
        created_at: string;
      }>(
        'select id, ip::text as ip, subnet::text as subnet, success, scope, created_at from auth_attempts order by created_at desc limit 40',
      ),
      executeSql<{
        id: string;
        is_admin: boolean;
        ip: string | null;
        user_agent: string | null;
        device_label: string | null;
        last_seen_at: string | null;
        created_at: string;
        expires_at: string;
        revoked_at: string | null;
      }>(
        `select id, is_admin, ip::text as ip, user_agent, device_label, last_seen_at, created_at, expires_at, revoked_at
         from sessions
         order by coalesce(last_seen_at, created_at) desc, created_at desc
         limit 30`,
      ),
      executeSql<{
        token_id: string;
        label: string;
        endpoint: string;
        created_at: string;
      }>(
        `select token_id::text as token_id, label, endpoint, created_at
         from ingest_tokens
         where revoked_at is null
         order by created_at desc`,
      ),
      executeSql<{ value: string | null }>(
        `select value from app_settings where key = 'security.migrated_ingest_tokens_once' limit 1`,
      ),
      getActiveIcsFeedTokenMeta(),
    ]);

  const ingestDevices = devicesRes.rows.map((d) => ({
    id: d.token_id,
    label: d.label,
    endpoint: d.endpoint,
    createdAt: d.created_at,
  }));

  let migratedIngestTokens: unknown[] = [];
  const migratedRaw = migratedRes.rows[0]?.value;
  if (migratedRaw) {
    try {
      const parsed = JSON.parse(migratedRaw);
      if (Array.isArray(parsed)) migratedIngestTokens = parsed;
    } catch {
      migratedIngestTokens = [];
    }
    await executeSql(`delete from app_settings where key = 'security.migrated_ingest_tokens_once'`);
  }

  return NextResponse.json(
    {
      ok: true,
      currentSessionId: session.sid,
      config,
      sensitiveUnlockConfigured,
      envOnlyKeys: getEnvOnlyKeysStatus(),
      ipAllowlist: allowlistRes.rows,
      ipBlocks: blocksRes.rows,
      ipFailures: failuresRes.rows,
      recentAttempts: attemptsRes.rows,
      activeSessions: sessionsRes.rows,
      ingestDevices,
      icsFeedToken,
      ...(migratedIngestTokens.length > 0 ? { migratedIngestTokens } : {}),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: true,
    routeKey: 'admin-security-post',
    maxPerMinute: 30,
  });
  if (!guard.ok) return guard.response;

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

  await ensureDatabaseMigrated();
  const action = String(body.action || '');
  const stepUpPassword = typeof body.stepUpPassword === 'string' ? body.stepUpPassword : '';

  if (action === 'add-allowlist') {
    const subnet = String(body.subnet || '').trim();
    const label = String(body.label || 'Trusted network').trim().slice(0, 120);
    if (!subnet) {
      return NextResponse.json({ error: 'CIDR subnet is required.' }, { status: 400 });
    }
    await executeSql(
      `insert into ip_allowlist (subnet, label)
       values ($1::cidr, $2)
       on conflict (subnet) do update set label = excluded.label`,
      [subnet, label],
    );
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'security.allowlist_add',
      target: subnet,
      meta: { label },
      ip,
    });
    return NextResponse.json({ ok: true, subnet });
  }

  if (action === 'remove-allowlist') {
    const subnet = String(body.subnet || '').trim();
    await executeSql('delete from ip_allowlist where subnet = $1::cidr', [subnet]);
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'security.allowlist_remove',
      target: subnet,
      ip,
    });
    return NextResponse.json({ ok: true, subnet });
  }

  if (action === 'unlock-subnet') {
    const subnet = String(body.subnet || '').trim();
    const stepUp = await verifyAdminStepUp({
      sessionId,
      password: stepUpPassword,
      rawIp: ip,
      userAgent: request.headers.get('user-agent'),
      action: 'security.subnet_unlock',
      target: subnet || 'subnet',
    });
    if (!stepUp.ok) {
      return NextResponse.json(
        {
          error: stepUp.error || 'Step-up re-authentication required to unlock subnet.',
          code: stepUp.code || 'STEP_UP_REQUIRED',
          requiresStepUp: true,
          isLocked: stepUp.isLocked,
          attemptsLeft: stepUp.attemptsLeft,
        },
        { status: stepUp.status ?? 403, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const result = await unlockBlockedSubnet(subnet, 'admin-security-ui');
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'security.subnet_unlock',
      target: subnet,
      meta: { released: result.released },
      ip,
    });
    return NextResponse.json({ ok: true, ...result });
  }

  if (action === 'set-sensitive-unlock-code') {
    const newCode = typeof body.newCode === 'string' ? body.newCode : '';
    const stepUp = await verifyAdminStepUp({
      sessionId,
      password: stepUpPassword,
      rawIp: ip,
      userAgent: request.headers.get('user-agent'),
      action: 'security.set_sensitive_unlock_code',
      target: 'sensitive_unlock_code',
    });
    if (!stepUp.ok) {
      return NextResponse.json(
        {
          error: stepUp.error || 'Step-up re-authentication required to change Level 2 unlock code.',
          code: stepUp.code || 'STEP_UP_REQUIRED',
          requiresStepUp: true,
          isLocked: stepUp.isLocked,
          attemptsLeft: stepUp.attemptsLeft,
        },
        { status: stepUp.status ?? 403, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const updated = await setSensitiveUnlockCode({ newCode, ip, sessionId });
    if (!updated.ok) {
      return NextResponse.json({ error: updated.error }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
    }
    return NextResponse.json({ ok: true, sensitiveUnlockConfigured: true });
  }

  if (action === 'revoke-session') {
    const targetSessionId = String(body.sessionId || '').trim();
    if (!targetSessionId) {
      return NextResponse.json({ error: 'Session ID is required.' }, { status: 400 });
    }
    invalidateCachedSession(targetSessionId);
    await executeSql(
      'update sessions set revoked_at = now(), sensitive_unlocked_until = null, admin_elevated_until = null where id = $1::uuid and revoked_at is null',
      [targetSessionId],
    );
    await executeSql('delete from app_settings where key = $1 or key = $2', [
      `security.admin_elevation.${targetSessionId}`,
      `security.level2_unlock.${targetSessionId}`,
    ]);
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'security.session_revoked',
      target: targetSessionId,
      ip,
    });
    return NextResponse.json({ ok: true, sessionId: targetSessionId });
  }

  if (action === 'revoke-all-sessions') {
    clearAllCachedSessions();
    const res = await executeSql(
      'update sessions set revoked_at = now(), sensitive_unlocked_until = null, admin_elevated_until = null where revoked_at is null',
    );
    await executeSql(
      `delete from app_settings where key like 'security.admin_elevation.%' or key like 'security.level2_unlock.%'`,
    );
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'security.sign_out_everywhere',
      target: 'sessions',
      meta: { revokedCount: res.rowCount },
      ip,
    });
    return NextResponse.json({ ok: true, revokedCount: res.rowCount });
  }

  if (action === 'update-config') {
    const updates: Array<[string, string]> = [];
    if (body.maxLoginAttempts !== undefined) {
      updates.push([
        'security.max_login_attempts',
        String(Math.min(Math.max(Number(body.maxLoginAttempts) || 3, 1), 20)),
      ]);
    }
    if (body.failureWindowMinutes !== undefined) {
      updates.push([
        'security.failure_window_minutes',
        String(Math.min(Math.max(Number(body.failureWindowMinutes) || 60, 1), 1440)),
      ]);
    }
    if (body.lockoutHours !== undefined) {
      updates.push([
        'security.lockout_hours',
        String(Math.min(Math.max(Number(body.lockoutHours) || 24, 1), 168)),
      ]);
    }
    if (body.sessionLifetimeHours !== undefined) {
      updates.push([
        'security.session_lifetime_hours',
        String(Math.min(Math.max(Number(body.sessionLifetimeHours) || 12, 1), 720)),
      ]);
    }
    if (body.idleLockMinutes !== undefined) {
      const rawIdle = Number(body.idleLockMinutes);
      const clampedIdle = Number.isFinite(rawIdle) ? Math.min(Math.max(Math.round(rawIdle), 0), 1440) : 30;
      updates.push(['security.idle_lock_minutes', String(clampedIdle)]);
    }
    if (body.cronExceptionEnabled !== undefined) {
      updates.push(['security.exception_cron_enabled', String(Boolean(body.cronExceptionEnabled))]);
    }
    if (body.ingestExceptionEnabled !== undefined) {
      updates.push([
        'security.exception_ingest_enabled',
        String(Boolean(body.ingestExceptionEnabled)),
      ]);
    }
    if (body.publicBookingExceptionEnabled !== undefined) {
      updates.push([
        'security.exception_booking_enabled',
        String(Boolean(body.publicBookingExceptionEnabled)),
      ]);
    }
    if (body.icsFeedExceptionEnabled !== undefined) {
      updates.push([
        'security.exception_ics_feed_enabled',
        String(Boolean(body.icsFeedExceptionEnabled)),
      ]);
    }

    for (const [key, value] of updates) {
      await executeSql(
        `insert into app_settings (key, value, is_secret, updated_by, updated_at)
         values ($1, $2, false, 'admin', now())
         on conflict (key) do update set
           value = excluded.value,
           updated_by = excluded.updated_by,
           updated_at = now()`,
        [key, value],
      );
    }

    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'security.update_config',
      target: 'app_settings',
      meta: { keys: updates.map(([k]) => k) },
      ip,
    });

    return NextResponse.json({ ok: true, config: await getSecurityGateConfig() });
  }

  if (action === 'create-device-token') {
    const label = String(body.label || 'Homelab Agent').trim().slice(0, 80);
    const endpointRaw = String(body.endpoint || 'homelab-heartbeat');
    const endpoint: IngestEndpointScope =
      endpointRaw === 'dr-readiness' || endpointRaw === 'all'
        ? endpointRaw
        : 'homelab-heartbeat';

    const minted = await mintIngestTokenServer({ label, endpoint });

    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'security.device_token_create',
      target: minted.tokenId,
      meta: { label, endpoint },
      ip,
    });

    return NextResponse.json({
      ok: true,
      device: {
        id: minted.tokenId,
        label,
        endpoint,
        createdAt: minted.createdAt,
      },
      plaintextToken: minted.plaintextToken,
    });
  }

  if (action === 'revoke-device-token') {
    const deviceId = String(body.deviceId || '').trim();
    await revokeIngestTokenById(deviceId);
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'security.device_token_revoke',
      target: deviceId,
      ip,
    });
    return NextResponse.json({ ok: true, deviceId });
  }

  if (action === 'rotate-ics-feed-token') {
    const label = String(body.label || 'Calendar Subscription Feed').trim().slice(0, 100);
    const minted = await mintOrRotateIcsFeedToken(label);
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'security.ics_feed_token_rotate',
      target: minted.record.id,
      meta: { label: minted.record.label, tokenPrefix: minted.record.tokenPrefix },
      ip,
    });
    return NextResponse.json(
      {
        ok: true,
        token: minted.record,
        plaintextToken: minted.plaintextToken,
        feedPath: `/api/calendar/feed/${minted.plaintextToken}.ics`,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (action === 'revoke-ics-feed-token') {
    const revokedCount = await revokeAllIcsFeedTokens();
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ('security.exception_ics_feed_enabled', 'false', false, 'admin', now())
       on conflict (key) do update set value = 'false', updated_by = 'admin', updated_at = now()`,
    );
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'security.ics_feed_token_revoke',
      target: 'calendar_feed_tokens',
      meta: { revokedCount },
      ip,
    });
    return NextResponse.json(
      { ok: true, revokedCount, config: await getSecurityGateConfig() },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return NextResponse.json({ error: 'Unsupported security action.' }, { status: 400 });
}
