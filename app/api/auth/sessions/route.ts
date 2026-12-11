import { NextResponse, type NextRequest } from 'next/server';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import {
  getSecurityGateConfig,
  listActiveSessionsForViewer,
  revokeDatabaseSession,
  writeDatabaseAuditLog,
} from '../../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: false,
    routeKey: 'auth-sessions-get',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  const [sessions, cfg] = await Promise.all([
    listActiveSessionsForViewer(guard.session.sid),
    getSecurityGateConfig(),
  ]);

  return NextResponse.json(
    {
      ok: true,
      currentSessionId: guard.session.sid,
      idleLockMinutes: cfg.idleLockMinutes,
      sessions,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'auth-sessions-post',
    maxPerMinute: 30,
  });
  if (!guard.ok) return guard.response;

  let body: { action?: string; sessionId?: string } = {};
  try {
    body = (await request.json()) as { action?: string; sessionId?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  await ensureDatabaseMigrated();
  const action = String(body.action || '');

  if (action === 'revoke-session') {
    const targetId = String(body.sessionId || '').trim();
    if (!targetId) {
      return NextResponse.json({ error: 'Session ID is required.' }, { status: 400 });
    }
    await revokeDatabaseSession(targetId, guard.ip);
    const sessions = await listActiveSessionsForViewer(guard.session.sid);
    return NextResponse.json(
      {
        ok: true,
        revokedSessionId: targetId,
        revokedCurrent: targetId === guard.session.sid,
        sessions,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (action === 'revoke-others') {
    const res = await executeSql(
      `update sessions
       set revoked_at = now(),
           sensitive_unlocked_until = null,
           admin_elevated_until = null
       where revoked_at is null
         and id <> $1::uuid`,
      [guard.session.sid],
    );
    await executeSql(
      `delete from app_settings
       where (key like 'security.admin_elevation.%' or key like 'security.level2_unlock.%' or key like 'security.level2_throttle.%')
         and key <> $1
         and key <> $2`,
      [
        `security.admin_elevation.${guard.session.sid}`,
        `security.level2_unlock.${guard.session.sid}`,
      ],
    );
    await writeDatabaseAuditLog({
      actor: 'user',
      action: 'auth.revoke_other_sessions',
      target: guard.session.sid,
      meta: { revokedCount: res.rowCount ?? 0 },
      ip: guard.ip,
    });
    const sessions = await listActiveSessionsForViewer(guard.session.sid);
    return NextResponse.json(
      { ok: true, revokedCount: res.rowCount ?? 0, sessions },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return NextResponse.json({ error: 'Unsupported session action.' }, { status: 400 });
}
